// Optional integration test. Only use the desktop app's bundled demo data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { sequence, pure, tangent } from '../test/examples.mjs'

const contents = process.env.OPENCODE_APP_CONTENTS || '/Applications/OpenCode.app/Contents'
mkdirSync('.tmp', { recursive: true })
const out = mkdtempSync(resolve('.tmp', 'desktop-'))
console.log(`Desktop test output: ${out}`)
const file = resolve(out, 'fixture.json')
const data = JSON.parse(readFileSync(resolve(contents, 'Resources/fixture.json'), 'utf8'))
const id = data.open
const [question, answer] = data.messages[id]
assert.equal(question.type, 'user')
assert.equal(answer.type, 'assistant')
question.text = '请展示公切线的求法和数列题的结论。'
answer.finish = 'stop'
answer.content = [{ type: 'text', text: [
  '### 公切线的求法', `$$\n${tangent}\n$$`,
  '### 数列题的结论', `\\[\n${sequence}\n\\]`,
  '### 普通数学公式', `$$\n${pure}\n$$`,
].join('\n\n') }]
data.sessions.find(s => s.id === id).title = '中文数学公式'
data.messages[id] = [question, answer]
data.tabs = [id]
data.running = []
data.stream.events = []
data.requests = Array.isArray(data.requests) ? [] : {}
writeFileSync(file, JSON.stringify(data))

async function run() {
  // Use the windowed runtime: --snap alone has no live embedded browser.
  const child = spawn(resolve(contents, 'MacOS/OpenCode'), [
    '--fixture', file, '--plugin-dir', resolve('gui'), '--inspect-socket', 'stdin',
    '--inspect-background', '--theme', 'light',
  ], { cwd: out, stdio: ['pipe', 'pipe', 'pipe'], timeout: 45000 })
  child.stderr.on('data', msg => {
    if (/math-zh|plugin error/i.test(msg)) console.error(String(msg).slice(-500))
  })
  const exit = new Promise((done, reject) => {
    child.once('error', reject)
    child.once('close', done)
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let next = 0
  async function rpc(method, params = {}) {
    const id = ++next
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    const { value } = await lines.next()
    assert.ok(value, `Desktop closed during ${method}`)
    const response = JSON.parse(value)
    assert.equal(response.id, id)
    if (response.error) throw Error(`${method}: ${response.error.message}`)
    return response.result
  }
  async function check(scheme) {
    const appearance = await rpc('window.appearance', { scheme })
    await rpc('wait', { text: '复制公式', timeout: 10 })
    // Let Chromium paint its first frame; the native tree only exposes the
    // container, so the screenshot still needs a human glyph check.
    await rpc('wait', { frame: appearance.frame + 17, timeout: 12 })
    const { tree } = await rpc('tree')
    const path = resolve(out, `${scheme}.png`)
    await rpc('snap', { path })
    const pages = tree.elements.filter(e => e.key?.startsWith('plugin-embed-wrap-'))
    assert.deepEqual(pages.map(p => p.label), [tangent, sequence])
    const controls = tree.elements.filter(e => e.role === 'button' && e.label === '源码')
    assert.equal(controls.length, 2)
    assert.ok(!tree.elements.some(e => e.text?.includes('Browser engine failed')))
    const [x, y, w, h] = controls[0].rect
    const point = { x: x + w / 2, y: y + h / 2 }
    await rpc('input', { type: 'move', ...point })
    const click = await rpc('input', { type: 'click', ...point })
    await rpc('wait', { frame: click.frame + 5, timeout: 4 })
    await rpc('snap', { path: resolve(out, `${scheme}-source.png`) })
    const source = await rpc('tree')
    assert.ok(source.tree.elements.some(e => e.text?.includes(tangent)), 'Missing TeX in the source dialog')
    const dismiss = await rpc('input', { type: 'click', x: 180, y: 145 })
    await rpc('input', { type: 'move', x: 12, y: 12 })
    await rpc('wait', { frame: dismiss.frame + 6, timeout: 4 })
    console.log(`Verified ${scheme} embeds and source dialog. Check glyphs in ${path}`)
  }
  try {
    await check('light')
    await check('dark')
  } catch (error) {
    await rpc('snap', { path: resolve(out, 'failure.png') }).catch(() => {})
    throw error
  } finally {
    if (child.exitCode === null && !child.killed) {
      await rpc('quit', { confirm: true }).catch(() => child.kill())
    }
    child.stdin.end()
    await exit
  }
}

await run()
