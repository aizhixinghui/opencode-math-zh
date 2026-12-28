const { formula, height, inlineFormulas, displays } = require('./formula.js')
const { page } = require('./page.js')
const { diagram, parseDiagram } = require('./diagram.js')

// Each surface owns a private browser context. Limit memory use without
// cycling through every formula on each repaint of a long reply.
const MAX_LIVE = 10
const RECENT_MS = 2000

function dimensions(tex) {
  return Array.isArray(tex) ? Math.max(...tex.map(height)) : height(tex)
}

function sourceText(tex) {
  if (Array.isArray(tex)) return tex.map(t => '\\(' + t + '\\)').join('\n')
  return '$$\n' + tex + '\n$$'
}

function setup(ctx, ui, task) {
  const embeds = ctx.GetService('Embeds')
  const system = ctx.GetService('System')
  const toast = ctx.GetService('Toast')
  const theme = ctx.GetService('Theme')
  const dialog = ctx.GetService('Dialog')
  const timeline = ctx.GetService('Timeline')
  const changed = ctx.CreateSignal()
  const entries = []
  const drawn = new Set()
  let disposed = false
  let blocks, footer, refreshQueued = false
  let turns, turnSession

  // A completed history row can keep its first render across many window
  // repaints. Request a new render from the contribution as well as the window.
  function refresh() {
    if (disposed || refreshQueued) return
    refreshQueued = true
    task.defer(() => {
      refreshQueued = false
      if (disposed) return
      changed.Fire()
      if (blocks) blocks.Refresh()
      if (footer) footer.Refresh()
    })
  }

  function retire(entry) {
    if (entry.closed) return
    entry.closed = true
    const index = entries.indexOf(entry)
    if (index >= 0) entries.splice(index, 1)
    if (entry.id) task.defer(() => embeds.Close(entry.id))
  }

  function create(tex, dark, h) {
    const req = embeds.CreateAsync({
      html: page(tex, dark, theme.Resolve('text-strong')),
      width: 660, height: h, backgroundColor: 'surface-1',
    })
    if (!task.delay || !task.cancel) return req
    return new Promise((resolve, reject) => {
      let done = false
      const timer = task.delay(8, () => {
        if (done) return
        done = true
        reject(Error('timeout'))
      })
      req.then(id => {
        if (done) {
          if (id) embeds.Close(id)
          return
        }
        done = true
        task.cancel(timer)
        resolve(id)
      }, err => {
        if (done) return
        done = true
        task.cancel(timer)
        reject(err)
      })
    })
  }

  function get(tex, session, dark) {
    const now = system.Now()
    const key = Array.isArray(tex) ? JSON.stringify(tex) : tex
    const hit = entries.find(e => e.key === key && e.session === session && e.dark === dark)
    if (hit) {
      hit.last = now
      return hit
    }
    if (entries.length >= MAX_LIVE) {
      const oldest = entries.reduce((a, b) => a.last <= b.last ? a : b)
      if (now - oldest.last < RECENT_MS) return null
      retire(oldest)
    }
    const entry = { key, session, dark, last: now, height: dimensions(tex) }
    entries.push(entry)
    task.defer(async () => {
      if (disposed || entry.closed) return
      try {
        const id = await create(tex, dark, entry.height)
        if (disposed || entry.closed) {
          embeds.Close(id)
          return
        }
        if (id) entry.id = id
        else entry.error = true
      } catch {
        entry.error = true
      }
      if (!entry.closed) refresh()
    })
    return entry
  }

  function copy(source) {
    system.CopyText(source)
    toast.Show({ title: '已复制公式', variant: 'success', duration: 1.5 })
  }

  // The chat timeline may cache a completed code block. Show alternate
  // content in a native dialog so toggling it never invalidates that block.
  let extra
  let generation = 0
  function releaseDialog() {
    generation++
    if (extra) embeds.Close(extra)
    extra = undefined
  }
  async function preview(tex, dark) {
    releaseDialog()
    const current = generation
    try {
      const id = await create(tex, dark, dimensions(tex))
      if (!id) throw Error('No preview')
      if (disposed || current !== generation) return embeds.Close(id)
      extra = id
      dialog.Open('details', { tex, id })
    } catch {
      if (!disposed && current === generation) {
        releaseDialog()
        toast.Show({ title: '预览失败，请检查桌面浏览器引擎', variant: 'error' })
      }
    }
  }
  ctx.AddDialog({
    id: 'details', title: 'LaTeX 公式', onDismiss: releaseDialog,
    render(view, { data }) {
      if (!data) return null
      const source = sourceText(data.tex)
      return ui.col({ w: 'full', pad: 16, gap: 14 }, [
        data.id ? ui.embed({ embed: data.id, w: 'full', h: dimensions(data.tex), label: source })
          : ui.text(source, { mono: true, wrap: true, selectable: true }),
        ui.row({ w: 'full', justify: 'end', gap: 8 }, [
          ui.button({ text: '关闭', variant: 'ghost', onPress: view.Handler(() => {
            dialog.Close()
            releaseDialog()
          }) }),
          ui.button({ text: '复制公式', onPress: view.Handler(() => copy(source)) }),
        ]),
      ])
    },
  })

  ctx.GetService('Sessions').RoutedChanged.Connect(session => {
    drawn.clear()
    turns = undefined
    if (dialog.IsOpen('details')) dialog.Close()
    releaseDialog()
    for (const item of entries.slice()) {
      if (!session || (item.session && item.session !== session.id)) {
        retire(item)
      }
    }
    refresh()
  })
  if (embeds.Changed) {
    embeds.Changed.Connect(id => {
      const item = entries.find(e => e.id === id)
      if (!item) return
      if (!item.error && ['error', 'unavailable', 'closed'].includes(embeds.State(id).status)) {
        item.error = true
        refresh()
      }
    })
  }
  function rebuild() {
    drawn.clear()
    turns = undefined
    for (const item of entries.slice()) retire(item)
    refresh()
  }
  theme.Changed.Connect(rebuild)
  ctx.AddCommand({
    id: 'refresh', title: '重新排版中文公式', section: 'session', requiresSession: true,
    slash: { name: 'math-refresh' }, keywords: 'math zh latex',
    run: rebuild,
  })
  ctx.Disposing.Connect(() => {
    disposed = true
    releaseDialog()
    for (const item of entries) if (item.id) embeds.Close(item.id)
    entries.length = 0
  })

  function renderMath(view, session, tex, slot = 'equation') {
    const dark = view.dark
    const entry = get(tex, session, dark)
    const failed = entry && (entry.error || (entry.id && ['error', 'unavailable', 'closed'].includes(embeds.State(entry.id).status)))
    const show = entry && entry.id && !failed
    const inline = Array.isArray(tex)
    const source = sourceText(tex)
    const quick = !show && !inline && parseDiagram(tex)
    if (slot === 'equation' && (show || quick)) {
      if (drawn.size < 256) drawn.add(tex)
    }
    const version = `${changed.Version()}:${dark}:${entry && entry.id}:${failed}:${source}`
    return view.Memo(slot, version, () => {
      const ready = show || quick
      const body = show ? ui.embed({ embed: entry.id, w: 'full', h: entry.height, label: inline ? source : tex })
        : quick ? diagram(ui, quick) : ui.text(source, { mono: true, selectable: true, wrap: true })
      return ui.col({ w: 'full' }, [
        ...(inline ? [ui.text('公式预览', { color: 'text-weak', size: 12 })] : []),
        body,
        ui.row({ w: 'full', justify: 'end', align: 'center', gap: 4 }, [
          ui.button({ key: 'source', text: ready ? '源码' : failed ? '重试' : '预览', size: 'small', variant: 'ghost-muted',
            onPress: view.Handler(() => ready ? dialog.Open('details', { tex }) : preview(tex, dark)) }),
          ui.button({ key: 'copy', text: '复制公式', size: 'small', variant: 'ghost-muted',
            help: '复制 LaTeX 公式', onPress: view.Handler(() => copy(source)) }),
        ]),
      ])
    })
  }

  blocks = ctx.AddCodeBlock({
    id: 'equations',
    languages: ['math', 'latex', 'math-zh'],
    render(view, props) {
      if (disposed || props.streaming) return null
      const tex = formula(props.language, props.code)
      if (!tex || !embeds.Available()) return null
      return renderMath(view, props.sessionId, tex)
    },
  })

  // Windowed Markdown in Desktop 2.6.7 can skip AddCodeBlock entirely. Match
  // its displays against what was actually drawn, not what was scheduled.
  timeline.Changed.Connect(() => { turns = undefined })
  footer = ctx.AddSlot({
    id: 'inline', at: 'session.message.footer',
    render(view, props) {
      if (disposed || !props.completed || !embeds.Available()) return null
      if (!turns || turnSession !== props.sessionId) {
        turns = new Map()
        turnSession = props.sessionId
        for (const turn of timeline.Turns(turnSession)) {
          if (turn.role === 'assistant') turns.set(turn.messageId, { text: turn.text })
        }
      }
      const turn = turns.get(props.messageId)
      if (!turn) return null
      if (!turn.items) {
        turn.items = inlineFormulas(turn.text)
        turn.blocks = displays(turn.text)
      }
      const missing = turn.blocks.filter(tex => !drawn.has(tex))
      const parts = missing.map((tex, i) => renderMath(view, props.sessionId, tex, 'recovered' + i))
      if (turn.items.length) parts.push(renderMath(view, props.sessionId, turn.items, 'inline'))
      if (!parts.length) return null
      if (parts.length === 1) return parts[0]
      return ui.col({ w: 'full', gap: 8 }, parts)
    },
  })
}

module.exports = { setup, MAX_LIVE }
