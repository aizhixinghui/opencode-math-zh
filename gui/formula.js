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
  if (language !== 'math' && language !== 'latex' && language !== 'tex') return null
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

// Some older replies contain just a boxed conclusion without math delimiters.
// An escaped brace (e.g. \{b_n\}) is a glyph, not a grouping token.
function boxedEnd(line, start) {
  let depth = 1
  for (let i = start + '\\boxed{'.length; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '{') depth++
    else if (line[i] === '}' && --depth === 0) return i + 1
  }
  return -1
}

// Only standalone display math reaches AddCodeBlock. Look for the other
// formulas in the original turn, skipping Markdown code examples.
function inlineFormulas(text) {
  if (!text || !cjk.test(text)) return []
  const found = []
  let fence = '', skip = '', total = 0
  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !line.slice(marker[0].length).trim()) fence = ''
      continue
    }
    if (marker) { fence = marker[1]; continue }
    if (skip) {
      if (line.includes(skip) || !line.trim()) skip = ''
      continue
    }
    if (/^(?:    |\t)/.test(line)) continue
    for (let i = 0; i < line.length;) {
      if (line[i] === '`') {
        let end = i + 1
        while (line[end] === '`') end++
        const ticks = line.slice(i, end)
        const close = line.indexOf(ticks, end)
        i = close < 0 ? end : close + ticks.length
        continue
      }
      if (line[i] !== '\\' && line[i] !== '$') { i++; continue }
      const start = i
      let tex
      if (line.startsWith('\\boxed{', i)) {
        const end = boxedEnd(line, i)
        if (end < 0) break
        tex = line.slice(i, end)
        i = end
      } else {
        const pair = line.slice(i, i + 2)
        const display = pair === '$$' || pair === '\\['
        let close
        if (pair === '\\(') close = '\\)'
        else if (display) close = pair === '$$' ? '$$' : '\\]'
        else if (line[i] === '$' && !/\s/.test(line[i + 1] || ' ')) close = '$'
        else { i += line[i] === '\\' ? 2 : 1; continue }
        i += close.length
        const body = i
        while (i < line.length && !line.startsWith(close, i)) i += line[i] === '\\' ? 2 : 1
        if (i >= line.length) {
          if (display && !line.slice(0, start).trim()) skip = close
          break
        }
        tex = line.slice(body, i).trim()
        i += close.length
        if (display && !line.slice(0, start).trim() && !line.slice(i).trim()) continue
      }
      if (!formula('math', tex) || found.includes(tex)) continue
      if (found.length >= 24 || total + tex.length > 8192) return found
      found.push(tex)
      total += tex.length
    }
  }
  return found
}

// OpenCode can virtualize a long reply before dispatching its math blocks.
// Recover standalone displays from the same turn (also when written as \[...\]).
function displays(text) {
  const items = []
  if (!text || !cjk.test(text)) return items
  let end = '', language = '', body = [], total = 0
  function add(raw) {
    const tex = formula(language || 'math', raw)
    if (!tex || items.includes(tex) || total + tex.length > 16384) return
    total += tex.length
    items.push(tex)
  }
  for (const line of text.split(/\r?\n/)) {
    if (items.length >= 32) break
    const s = line.trim()
    if (end) {
      if (language) {
        if (s.startsWith(end) && s.split(end[0]).join('') === '') {
          if (language === 'math' || language === 'latex' || language === 'math-zh') add(body.join('\n'))
          end = language = ''
        } else body.push(line)
      } else if (s.endsWith(end)) {
        body.push(line.trimEnd().slice(0, -2))
        add(body.join('\n'))
        end = ''
      } else if (s) body.push(line)
      else end = ''
      continue
    }
    if (/^(?:    |\t)/.test(line)) continue
    const marker = /^(`{3,}|~{3,})\s*([^\s`]*)/.exec(s)
    if (marker) {
      end = marker[1]
      language = marker[2].toLowerCase() || 'code'
      body = []
      continue
    }
    if (!s.startsWith('$$') && !s.startsWith('\\[')) continue
    end = s.startsWith('$$') ? '$$' : '\\]'
    if (s.length >= 4 && s.endsWith(end)) {
      add(s.slice(2, -2))
      end = ''
    } else body = [s.slice(2)]
  }
  return items
}

module.exports = { formula, escapeHtml, height, inlineFormulas, displays }
