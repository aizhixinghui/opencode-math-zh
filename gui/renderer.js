const { formula, height } = require('./formula.js')
const { page } = require('./page.js')

// Each surface owns a private browser context. Limit memory use without
// cycling through every formula on each repaint of a long reply.
const MAX_LIVE = 10
const RECENT_MS = 2000

function setup(ctx, ui, task) {
  const embeds = ctx.GetService('Embeds')
  const system = ctx.GetService('System')
  const toast = ctx.GetService('Toast')
  const theme = ctx.GetService('Theme')
  const dialog = ctx.GetService('Dialog')
  const changed = ctx.CreateSignal()
  const entries = []
  let disposed = false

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
    const hit = entries.find(e => e.tex === tex && e.session === session && e.dark === dark)
    if (hit) {
      hit.last = now
      return hit
    }
    if (entries.length >= MAX_LIVE) {
      const oldest = entries.reduce((a, b) => a.last <= b.last ? a : b)
      if (now - oldest.last < RECENT_MS) return null
      retire(oldest)
    }
    const entry = { tex, session, dark, last: now, height: height(tex) }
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
      if (!disposed && !entry.closed) changed.Fire()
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
      const id = await create(tex, dark, height(tex))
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
      const source = '$$\n' + data.tex + '\n$$'
      return ui.col({ w: 'full', pad: 16, gap: 14 }, [
        data.id ? ui.embed({ embed: data.id, w: 'full', h: height(data.tex), label: data.tex })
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
    if (dialog.IsOpen('details')) dialog.Close()
    releaseDialog()
    let retired = false
    for (const item of entries.slice()) {
      if (!session || (item.session && item.session !== session.id)) {
        retire(item)
        retired = true
      }
    }
    if (retired) changed.Fire()
  })
  if (embeds.Changed) {
    embeds.Changed.Connect(id => {
      const item = entries.find(e => e.id === id)
      if (!item) return
      if (['error', 'unavailable', 'closed'].includes(embeds.State(id).status)) {
        item.error = true
        changed.Fire()
      }
    })
  }
  theme.Changed.Connect(() => {
    for (const item of entries.slice()) retire(item)
    changed.Fire()
  })
  ctx.Disposing.Connect(() => {
    disposed = true
    releaseDialog()
    for (const item of entries) if (item.id) embeds.Close(item.id)
    entries.length = 0
  })

  ctx.AddCodeBlock({
    id: 'formula',
    languages: ['math', 'latex', 'math-zh'],
    render(view, props) {
      if (disposed || props.streaming) return null
      const tex = formula(props.language, props.code)
      if (!tex || !embeds.Available()) return null
      const dark = view.dark
      const version = changed.Version()
      const entry = get(tex, props.sessionId, dark)
      const pending = Boolean(entry && !entry.id && !entry.error)
      const failed = Boolean(entry && !pending && (entry.error || ['error', 'unavailable', 'closed'].includes(embeds.State(entry.id).status)))
      const show = Boolean(entry && !pending && !failed)
      const source = '$$\n' + tex + '\n$$'
      return view.Memo('equation', `${version}:${dark}:${pending}:${entry && entry.id}:${show}:${tex}`, () => {
        if (pending) {
          return ui.row({ w: 'full', h: entry.height, align: 'center', justify: 'center' }, [
            ui.text('正在排版…', { color: 'text-weak', size: 12 }),
          ])
        }
        return ui.col({ w: 'full' }, [
          show ? ui.embed({ embed: entry.id, w: 'full', h: entry.height, label: tex })
            : ui.text(source, { mono: true, selectable: true, wrap: true }),
          ui.row({ w: 'full', justify: 'end', align: 'center', gap: 4 }, [
            ui.button({ key: 'source', text: failed ? '重试' : show ? '源码' : '预览', size: 'small', variant: 'ghost-muted',
              onPress: view.Handler(() => show ? dialog.Open('details', { tex }) : preview(tex, dark)) }),
            ui.button({ key: 'copy', text: '复制公式', size: 'small', variant: 'ghost-muted',
              help: '复制带 $$ 的 LaTeX，可直接粘贴到 Obsidian',
              onPress: view.Handler(() => copy(source)) }),
          ]),
        ])
      })
    },
  })
}

module.exports = { setup, MAX_LIVE }
