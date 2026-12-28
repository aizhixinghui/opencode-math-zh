const { escapeHtml } = require('./formula.js')

// TeX only enters the DOM as escaped text, never as script or CSS.
function page(tex, dark, foreground) {
  const assets = require('./katex-assets.js')
  const ink = /^#[0-9a-f]{8}$/i.test(foreground) ? foreground : dark ? '#fafafa' : '#161616'
  const items = Array.isArray(tex) ? tex : [tex]
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
<style>
${assets.css}
html { color-scheme:${dark ? 'dark' : 'light'}; scrollbar-width:thin; }
body { margin:0; min-height:100vh; display:flex; align-items:safe center; justify-content:safe center;
  color:${ink}; background:${dark ? '#161616' : '#fff'}; }
#formula { flex:none; padding:6px; font-size:16px; display:flex; align-items:center; gap:22px; }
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
  out.style.zoom = Math.max(0.74, Math.min(1, innerWidth / out.offsetWidth, innerHeight / out.offsetHeight))
}
fit()
document.fonts.ready.then(fit)
addEventListener('resize', fit)
</script></body></html>`
}

module.exports = { page }
