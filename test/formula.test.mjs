import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { formula, height } from '../gui/formula.js'
import { page } from '../gui/page.js'
import assets from '../gui/katex-assets.js'
import { tangent, sequence, pure } from './examples.mjs'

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
