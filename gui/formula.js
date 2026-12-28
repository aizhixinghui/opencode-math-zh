// OpenCode labels standalone $$...$$ and \[...\] paragraphs as "math".
const cjk = /[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60\uac00-\ud7af]|[\ud840-\ud87f][\udc00-\udfff]/

function formula(language, code) {
  let tex = code.trim()
  for (const pair of [['$$', '$$'], ['\\[', '\\]'], ['\\(', '\\)'], ['$', '$']]) {
    if (tex.startsWith(pair[0]) && tex.endsWith(pair[1]) && tex.length >= pair[0].length + pair[1].length) {
      tex = tex.slice(pair[0].length, -pair[1].length).trim()
      break
    }
  }
  if (!tex || tex.length > 8192) return null
  if (language === 'math-zh') return tex
  if (language !== 'math' && language !== 'latex') return null
  if (/\\(?:documentclass|usepackage|begin\{document\})/.test(tex)) return null
  return cjk.test(tex) ? tex : null
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function height(tex) {
  const lines = 1 + (tex.match(/\\\\|\\cr\b/g) || []).length
  const tall = /\\(?:[dt]?frac|sum|int|prod|lim|binom)\b/.test(tex)
  return Math.min(360, 20 + lines * (tall ? 56 : 33) + (/\\boxed\b/.test(tex) ? 14 : 0))
}

module.exports = { formula, escapeHtml, height }
