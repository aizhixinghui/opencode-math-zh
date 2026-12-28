// Optional integration test. Only use the desktop app's bundled demo data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { sequence, pure, tangent, flow } from '../test/examples.mjs'

const contents = process.env.OPENCODE_APP_CONTENTS || '/Applications/OpenCode.app/Contents'
mkdirSync('.tmp', { recursive: true })
const out = mkdtempSync(resolve('.tmp', 'desktop-'))
console.log(`Desktop test output: ${out}`)
const file = resolve(out, 'fixture.json')
const data = JSON.parse(readFileSync(resolve(contents, 'Resources/fixture.json'), 'utf8'))
const id = data.open
const history = data.tabs.find(tab => tab !== id && data.messages[tab]?.[1]?.finish === 'stop')
const [oldQuestion, oldAnswer] = data.messages[history]
const long = data.tabs.find(tab => tab !== id && tab !== history && data.messages[tab]?.[1]?.type === 'assistant')
assert.ok(long, 'Expected a third demo session for the long reply regression test')
const [longQuestion, longAnswer] = data.messages[long]
longQuestion.text = '如何求公切线？'
longAnswer.finish = 'stop'
longAnswer.content = [{ type: 'text', text: [
  ...Array.from({length: 42}, (_, i) => `第 ${i+1} 步。`),
  '公切线解题流程', `\\[\n${flow}\n\\]`,
].join('\n\n') }]
data.messages[long] = [longQuestion, longAnswer]
data.sessions.find(s => s.id === long).title = '长回复测试'
const historyName = '历史消息测试'
const inline = String.raw`\text{斜率}=k`
const plain = String.raw`\text{截距}=b`
oldQuestion.text = '请写出数列结论。'
oldAnswer.content = [{type: 'text', text: [
  '### 历史结论', `\\[\n${sequence}\n\\]`, `又有 \\(${inline}\\) 和 $${plain}$。`,
].join('\n\n')}]
data.messages[history] = [oldQuestion, oldAnswer]
data.sessions.find(s => s.id === history).title = historyName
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
data.tabs = [long, history, id]
data.running = []
data.stream.events = []
data.requests = Array.isArray(data.requests) ? [] : {}
writeFileSync(file, JSON.stringify(data))

async function run() {
  // Use the windowed runtime: --snap alone has no live embedded browser.
  const child = spawn(resolve(contents, 'MacOS/OpenCode'), [
    '--fixture', file, '--plugin-dir', resolve('gui'), '--inspect-socket', 'stdin',
    '--inspect-background', '--theme', 'light',
  ], { cwd: out, stdio: ['pipe', 'pipe', 'pipe'], timeout: 95000 })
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
  async function select(title, heading) {
    const { tree } = await rpc('tree')
    const tab = tree.elements.find(e => e.role === 'tab' && e.label === title)
    assert.ok(tab, `Missing session tab ${title}`)
    const [x, y, w, h] = tab.rect
    const click = await rpc('input', { type: 'click', x: x + w / 2, y: y + h / 2 })
    await rpc('wait', { text: heading, timeout: 6 })
    await rpc('wait', { frame: click.frame + 13, timeout: 10 })
  }
  async function checkHistory(stage) {
    await select(historyName, '历史结论')
    const { tree } = await rpc('tree')
    assert.ok(!tree.elements.some(e => e.text?.includes('正在排版')))
    assert.ok(tree.elements.some(e => e.text === '公式预览'))
    const pages = tree.elements.filter(e => e.key?.startsWith('plugin-embed-wrap-'))
    assert.deepEqual(pages.map(p => p.label), [sequence, `\\(${inline}\\)\n\\(${plain}\\)`])
    await rpc('snap', { path: resolve(out, stage + '.png') })
    console.log(`Verified ${stage} display math and inline previews`)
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
    await select('中文数学公式', '公切线的求法')
    await check('light')
    await checkHistory('history')
    await select('长回复测试', '公切线解题流程')
    const longReply = (await rpc('tree')).tree.elements
    assert.ok(longReply.some(e => e.path.includes('/vblocks/')), 'Expected virtualized Markdown')
    const rendered = longReply.filter(e => e.key?.startsWith('plugin-embed-wrap-') && e.label === flow)
    assert.equal(rendered.length, 1, 'Expected the multiline flow in chat without a preview click')
    assert.ok(!longReply.some(e => e.role === 'button' && e.label === '预览'))
    await rpc('snap', { path: resolve(out, 'long-reply.png') })
    console.log('Verified automatic multiline rendering in a long history reply')
    await select('中文数学公式', '公切线的求法')
    await check('dark')
    await checkHistory('history-return')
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
