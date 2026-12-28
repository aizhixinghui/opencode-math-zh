import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { formula, height, inlineFormulas, displays } from '../gui/formula.js'
import { parseDiagram } from '../gui/diagram.js'
import { page } from '../gui/page.js'
import assets from '../gui/katex-assets.js'
import { tangent, sequence, pure, flow, complex } from './examples.mjs'

test('recover standalone multilingual equations, excluding code examples and unfinished blocks', () => {
  for (const tex of [flow, sequence]) {
    assert.deepEqual(displays(`\\[\n${tex}\n\\]`), [tex])
    assert.deepEqual(displays(`$$\n${tex}\n$$`), [tex])
  }
  assert.deepEqual(displays(`段落中 \\(${sequence}\\) 与 $中文$`), [])
  assert.deepEqual(displays('```md\n$$中文$$\n```\n\n$$x+y$$\n\n\\[中文'), [])
  assert.deepEqual(displays('```latex\n' + flow + '\n```\n\n$$中文$$\n\n$$中文$$'), [flow, '中文'])
})

test('the native first frame only accepts supported notation', () => {
  assert.deepEqual(parseDiagram(flow), parseDiagram(tangent))
  assert.deepEqual(parseDiagram(sequence).parts, ['{bₙ}', '不一定是“K数列”'])
  assert.equal(parseDiagram(complex), null)
  assert.equal(parseDiagram(String.raw`\text{斜率}\unknown{x}`), null)
  assert.equal(parseDiagram(String.raw`\boxed{\text{未完成}`), null)
  assert.equal(parseDiagram(String.raw`\text{说明}\begin{cases}x\\\sqrt{y}\end{cases}`), null)
})

test('recognizes display equations and optional wrappers without changing TeX', () => {
  for (const language of ['math', 'latex', 'math-zh']) {
    for (const source of [tangent, `$$\n${tangent}\n$$`, `\\[${tangent}\\]`, `$${tangent}$`, `\\(${tangent}\\)`]) {
      assert.equal(formula(language, source), tangent)
    }
  }
  assert.equal(formula('math', sequence), sequence)
  assert.equal(formula('math-zh', pure), pure)
  assert.ok(height(tangent) > height(sequence))
  assert.ok(height('\\\\'.repeat(300)) <= 360)
})

test('leaves ordinary math, programming languages and full documents to the host', () => {
  for (const text of [pure, '', '  ', '$$$$', '\\documentclass{article}\n中文', '\\begin{document}中文', '字'.repeat(8193)]) {
    assert.equal(formula('math', text), null)
  }
  assert.equal(formula('js', '中文'), null)
})

test('offline bundle renders both examples using CJK fallback fonts', () => {
  const context = {}
  runInNewContext(assets.js, context, { timeout: 3000 })
  for (const example of [tangent, sequence]) {
    const markup = context.katex.renderToString(example, { displayMode: true, trust: false })
    assert.match(markup, /cjk_fallback/)
    assert.match(markup, /fbox/)
  }
  assert.match(context.katex.renderToString(tangent), /纵截距相等/)
  assert.doesNotMatch(assets.css, /url\((?!data:)/)
  assert.equal(assets.css.match(/data:font\/woff2/g).length, 20)
})

test('recovers inline Chinese TeX and bare boxed conclusions from older replies', () => {
  assert.deepEqual(inlineFormulas(String.raw`已知 \(\text{斜率}=k\)，所以 $\text{截距}=b$，另有 $x=2$。`),
    [String.raw`\text{斜率}=k`, String.raw`\text{截距}=b`])
  assert.deepEqual(inlineFormulas(`结论：${sequence}。\n${sequence}`), [sequence])
  assert.deepEqual(inlineFormulas(`结论：\\[${sequence}\\] 和 $$${tangent}$$。`), [sequence, tangent])
  assert.deepEqual(inlineFormulas(String.raw`\$100 以及 $\text{价格}\,\$8$`), [String.raw`\text{价格}\,\$8`])
})

test('does not repeat display blocks, code samples, or incomplete TeX in a footer', () => {
  const msg = [`\\[\n${sequence}\n\\]`, `$$${sequence}$$`, `$$\n${tangent}\n$$`, `\\[${tangent}\\]`,
    '```latex\n' + sequence + '\n```', '~~~text\n$中文$\n~~~', '行内代码 `$中文$` 与 ``\\(中文\\)``',
    '    $跳过$', '不完整 \\boxed{\\text{中文}', '中文正文 $abc'].join('\n\n')
  assert.deepEqual(inlineFormulas(msg), [])
  assert.deepEqual(inlineFormulas(['$a$', '文字', ''].join('\n')), [])
  assert.equal(inlineFormulas(Array.from({length: 40}, (_, i) => `$中文${i}$`).join(' ')).length, 24)
})

test('equations are escaped text, with no remote scripts or fonts', () => {
  const fake = '</pre><script>console.log("中文")</script> & <tag>'
  const html = page(fake, true, '#abcdef; color:red')
  assert.equal(html.includes(fake), false)
  assert.ok(html.includes('&lt;/pre&gt;&lt;script&gt;'))
  assert.ok(html.includes('&amp; &lt;tag&gt;'))
  assert.ok(!html.includes('#abcdef; color:red'))
  assert.ok(html.includes("default-src 'none'"))
  assert.ok(html.includes('trust: false'))
  assert.equal(html.match(/<script>/g).length, 2)
  assert.ok(!html.includes('<script src='))
  const group = page([sequence, fake], false)
  assert.equal(group.match(/<pre>/g).length, 2)
  assert.equal(group.includes(fake), false)
})

test('published UI entry and manifest stay in sync', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  const file = new URL('../' + pkg.exports['./gui-experimental'], import.meta.url)
  const manifest = readFileSync(file, 'utf8')
  assert.ok(manifest.includes(`version = "${pkg.version}"`))
  assert.ok(manifest.includes(`id = "${pkg.name}"`))
  assert.ok(manifest.includes('capabilities = ["embeds"]'))
  assert.ok(readFileSync(new URL('init.js', file), 'utf8').includes('plugin.defineWindow'))
})
