// A history row can keep the first synchronous paint. Handle simple flows and
// labels with host widgets until KaTeX is ready. Fall back for unknown syntax.
const arrows = { longrightarrow: '⟶', rightarrow: '→', to: '→', Rightarrow: '⇒', Longrightarrow: '⟹' }
const subs = '0123456789in'
const glyphs = '₀₁₂₃₄₅₆₇₈₉ᵢₙ'

function label(src) {
  const text = /^\\text\{([^{}\\$%&#_^~\n]+)\}$/.exec(src)
  if (text) return text[1]
  if (!/^(?:[a-zA-Z0-9.,=+() -]|\\[{}]|_(?:[0-9in]|\{[0-9in]+\}))+$/.test(src)) return null
  return src.replace(/\\([{}])/g, '$1').replace(/_([0-9in])|_\{([0-9in]+)\}/g, (_, single, group) =>
    (single || group).split('').map(c => glyphs[subs.indexOf(c)]).join(''))
}

function parseDiagram(tex) {
  if (typeof tex !== 'string' || tex.length > 1500 || !tex.includes('\\text{')) return null
  const framed = tex.startsWith('\\boxed{') && tex.endsWith('}')
  let rest = (framed ? tex.slice('\\boxed{'.length, -1) : tex).trim()
  const parts = []
  while (rest) {
    if (parts.length >= 20) return null
    const cases = /^\\begin\{cases\}([\s\S]*?)\\end\{cases\}/.exec(rest)
    const arrow = /^\\(longrightarrow|rightarrow|to|Rightarrow|Longrightarrow|quad)(?![a-zA-Z])/.exec(rest)
    const atom = /^(?:\\text\{[^{}]*\}|(?:[a-zA-Z0-9.,=+() -]|\\[{}]|_(?:[0-9in]|\{[0-9in]+\}))+)/.exec(rest)
    if (cases) {
      const rows = cases[1].split(/\\\\/).map(s => label(s.trim()))
      if (rows.length < 2 || rows.length > 6 || rows.some(x => !x)) return null
      parts.push(rows)
    } else if (arrow) {
      parts.push(arrow[1] === 'quad' ? '　' : arrows[arrow[1]])
    } else if (atom) {
      const value = label(atom[0].trim())
      if (!value) return null
      parts.push(value)
    } else return null
    rest = rest.slice((cases || arrow || atom)[0].length).trim()
  }
  return { framed, parts }
}

function diagram(ui, parsed) {
  const text = value => ui.text(value, { size: 17, lineHeight: 26, noWrap: true, color: 'text-strong' })
  const children = []
  for (const part of parsed.parts) {
    if (typeof part === 'string') {
      children.push(text(part))
      continue
    }
    const h = part.length * 26
    const mid = h / 2
    children.push(ui.canvas({ w: 12, h, shapes: [{ kind: 'path', stroke: 'text-strong', strokeWidth: 1.5,
      d: `M11 1 Q6 1 6 8 L6 ${mid-6} Q6 ${mid} 1 ${mid} Q6 ${mid} 6 ${mid+6} L6 ${h-8} Q6 ${h-1} 11 ${h-1}` }] }))
    children.push(ui.col({}, part.map(text)))
  }
  const border = parsed.framed ? { border: 'text-strong', borderWidth: 1 } : {}
  return ui.row({ w: 'full', align: 'center', justify: 'center', scrollX: true, py: 8 }, [
    ui.row({ ...border, pad: 7, gap: 5, align: 'center', justify: 'center', shrink: false }, children),
  ])
}

module.exports = { diagram, parseDiagram }
