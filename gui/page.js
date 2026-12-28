const { escapeHtml } = require('./formula.js')

let cachedCss
function getCss() {
  if (!cachedCss) {
    const assets = require('./katex-assets.js')
    // Replace font-display:block with swap so math glyphs never render as invisible FOIT blanks.
    cachedCss = assets.css.replace(/font-display\s*:\s*block/g, 'font-display:swap')
  }
  return cachedCss
}

function validColor(value, fallback) {
  return typeof value === 'string' && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value) ? value : fallback
}

// TeX only enters the DOM as escaped text, never as script or CSS.
function page(tex, dark, foreground, background) {
  const assets = require('./katex-assets.js')
  const ink = validColor(foreground, dark ? '#fafafa' : '#161616')
  const bg = validColor(background, dark ? '#161616' : '#ffffff')
  const items = Array.isArray(tex) ? tex : [tex]
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
<style>
${getCss()}
html { color-scheme:${dark ? 'dark' : 'light'}; overflow:hidden; }
body { margin:0; width:100vw; height:100vh; overflow:hidden; display:flex; align-items:center; justify-content:center;
  color:${ink}; background:${bg}; }
#formula { flex:none; padding:6px 10px; font-size:16px; display:flex; align-items:center; justify-content:center; gap:22px; }
.katex-display { margin:0; }
.katex .cjk_fallback { font-family:'Songti SC',STSong,'Noto Serif CJK SC',SimSun,serif; }
pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; font:13px/1.5 monospace; }
</style></head><body>
<div id="formula">${items.map(item => '<pre>' + escapeHtml(item) + '</pre>').join('')}</div>
<script>${assets.js}</script>
<script>
const out = document.getElementById('formula')
for (const source of out.querySelectorAll('pre')) {
  try {
    const node = document.createElement('div')
    katex.render(source.textContent, node, {
      displayMode: true, throwOnError: true, trust: false, maxSize: 24, maxExpand: 500
    })
    source.replaceWith(node)
  } catch {
    source.prepend('无法排版，请检查 LaTeX 语法。\\n')
  }
}
function fit() {
  out.style.zoom = 1
  const w = out.scrollWidth || out.offsetWidth || 1
  const h = out.scrollHeight || out.offsetHeight || 1
  out.style.zoom = Math.max(0.55, Math.min(1, (innerWidth - 4) / w, (innerHeight - 4) / h))
}
fit()
window.__mathReady = (async () => {
  await document.fonts.ready
  const used = new Set()
  for (const el of out.querySelectorAll('*')) {
    const fam = getComputedStyle(el).fontFamily
    if (fam && fam.includes('KaTeX')) used.add(fam.split(',')[0].replace(/['"]/g, '').trim())
  }
  await Promise.all(
    [...document.fonts]
      .filter(f => used.has(f.family.replace(/['"]/g, '')))
      .map(f => f.load().catch(() => {}))
  )
  await document.fonts.ready
  fit()
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
  fit()
  await new Promise(r => requestAnimationFrame(r))
  return true
})()
addEventListener('resize', fit)
</script></body></html>`
}

module.exports = { page }
