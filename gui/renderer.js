const { formula, height, inlineFormulas, displays } = require('./formula.js')
const { page } = require('./page.js')
const { diagram, parseDiagram } = require('./diagram.js')

// Allocate a GPU surface synchronously on the first frame so completed chat
// rows (whose first UiNode tree is cached by Desktop 2.6.7) update in place
// as soon as the offscreen embed finishes rendering KaTeX + WOFF2 fonts.
const MAX_CACHE = 64
const MAX_CONCURRENT = 2
const RECENT_MS = 2000
const RENDER_WIDTH = 660
const RENDER_DPR = 2

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function decodeBase64(b64) {
  const s = b64.replace(/[^A-Za-z0-9+/=]/g, '')
  if (!s || s.length % 4 !== 0) return null
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0
  const out = new Uint8Array((s.length * 3) / 4 - pad)
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    const a = B64.indexOf(s[i])
    const b = B64.indexOf(s[i + 1])
    const c = B64.indexOf(s[i + 2])
    const d = B64.indexOf(s[i + 3])
    out[o++] = (a << 2) | (b >> 4)
    if (o < out.length) out[o++] = ((b & 15) << 4) | (c >> 2)
    if (o < out.length) out[o++] = ((c & 3) << 6) | d
  }
  return out
}

function dimensions(tex) {
  return Array.isArray(tex) ? Math.max(...tex.map(height)) : height(tex)
}

function sourceText(tex) {
  if (Array.isArray(tex)) return tex.map(t => '\\(' + t + '\\)').join('\n')
  return '$$\n' + tex + '\n$$'
}

function setup(ctx, ui, task) {
  const embeds = ctx.GetService('Embeds')
  const images = ctx.GetService('Images')
  const system = ctx.GetService('System')
  const toast = ctx.GetService('Toast')
  const theme = ctx.GetService('Theme')
  const dialog = ctx.GetService('Dialog')
  const timeline = ctx.GetService('Timeline')
  const changed = ctx.CreateSignal()
  const entries = []
  const queue = []
  const drawn = new Set()
  const pngMessages = new Map()
  let active = 0
  let disposed = false
  let blocks, footer, refreshQueued = false
  let turns, turnSession

  if (embeds.Message) {
    embeds.Message.Connect((embedId, payload) => {
      if (!payload || typeof payload !== 'object') return
      if (payload.type === 'math-png' && typeof payload.b64 === 'string') {
        pngMessages.set(embedId, { ok: true, b64: payload.b64 })
      } else if (payload.type === 'math-err') {
        pngMessages.set(embedId, { ok: false, error: payload.error || 'error' })
      }
    })
  }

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

  function withTimeout(promise, seconds, onLate) {
    if (!task.delay || !task.cancel) return promise
    return new Promise((resolve, reject) => {
      let done = false
      const timer = task.delay(seconds, () => {
        if (done) return
        done = true
        reject(Error('timeout'))
      })
      promise.then(value => {
        if (done) {
          if (onLate && value) onLate(value)
          return
        }
        done = true
        task.cancel(timer)
        resolve(value)
      }, err => {
        if (done) return
        done = true
        task.cancel(timer)
        reject(err)
      })
    })
  }

  function sleep(seconds) {
    return task.wait ? task.wait(seconds) : Promise.resolve()
  }

  function releaseEntryImages(entry) {
    if (entry.image) {
      const img = entry.image
      entry.image = undefined
      task.defer(() => images.Release(img))
    }
    if (entry.surface) {
      const surf = entry.surface
      entry.surface = undefined
      task.defer(() => images.Release(surf))
    }
  }

  function retire(entry) {
    if (entry.closed) return
    entry.closed = true
    const index = entries.indexOf(entry)
    if (index >= 0) entries.splice(index, 1)
    const qIndex = queue.indexOf(entry)
    if (qIndex >= 0) queue.splice(qIndex, 1)
    releaseEntryImages(entry)
  }

  async function waitReady(id) {
    const deadline = system.Now() + 6000
    while (!disposed) {
      const st = embeds.State(id)
      if (!st || st.status === 'error' || st.status === 'unavailable' || st.status === 'closed') {
        throw Error(st && st.error ? st.error : 'embed failed')
      }
      if (st.status === 'ready' && !st.loading) break
      if (system.Now() >= deadline) throw Error('embed load timeout')
      await sleep(0.05)
    }
    if (disposed) throw Error('disposed')
    if (embeds.EvalAsync) {
      try {
        await withTimeout(
          embeds.EvalAsync(
            id,
            '(async () => { if (window.__mathReady) await window.__mathReady; else await document.fonts.ready; return true; })()'
          ),
          6
        )
      } catch {
        await sleep(0.2)
      }
    }
    await sleep(0.08)
  }

  async function waitForPng(id) {
    const deadline = system.Now() + 6000
    while (!disposed) {
      const msg = pngMessages.get(id)
      if (msg) {
        pngMessages.delete(id)
        if (msg.ok && msg.b64) return msg.b64
        return ''
      }
      const st = embeds.State(id)
      if (!st || st.status === 'error' || st.status === 'unavailable' || st.status === 'closed') {
        throw Error(st && st.error ? st.error : 'embed failed')
      }
      if (st.status === 'ready' && !st.loading && embeds.EvalAsync) {
        try {
          const val = await withTimeout(
            embeds.EvalAsync(id, 'window.__mathResult || (window.__mathError ? "ERR:" + window.__mathError : "")'),
            2
          )
          if (typeof val === 'string' && val.length > 0) {
            return val.startsWith('ERR:') ? '' : val
          }
        } catch {
          // Keep polling until deadline.
        }
      }
      if (system.Now() >= deadline) return ''
      await sleep(0.05)
    }
    return ''
  }

  async function renderFormula(entry) {
    const fg = theme.Resolve('text-strong')
    const bg = theme.Resolve('bg-base')
    const id = await withTimeout(
      embeds.CreateAsync({
        html: page(entry.tex, entry.dark, fg, bg, RENDER_WIDTH, entry.height, RENDER_DPR),
        width: RENDER_WIDTH,
        height: entry.height,
        backgroundColor: 'bg-base',
      }),
      10,
      lateId => embeds.Close(lateId)
    )
    if (!id) throw Error('no embed')
    try {
      // Preferred path: receive 2x PNG bytes via postMessage or sync EvalAsync polling
      // and upload directly into the pre-allocated GPU surface so cached rows update in place.
      if (entry.surface && images.UpdateEncodedAsync) {
        try {
          const b64 = await waitForPng(id)
          if (!disposed && !entry.closed && typeof b64 === 'string' && b64.length > 0) {
            const bytes = decodeBase64(b64)
            let ok = false
            if (bytes && bytes.length > 0) {
              ok = await withTimeout(images.UpdateEncodedAsync(entry.surface, bytes), 5)
            }
            if (!ok && !disposed && !entry.closed) {
              ok = await withTimeout(images.UpdateEncodedAsync(entry.surface, b64), 5)
            }
            if (ok) {
              entry.ready = true
              return true
            }
          }
        } catch {
          // Fall through to CaptureAsync below.
        }
      } else {
        await waitReady(id)
      }

      if (disposed || entry.closed) return false
      const imageId = await withTimeout(
        embeds.CaptureAsync(id),
        5,
        lateImg => images.Release(lateImg)
      )
      if (!imageId) throw Error('capture failed')
      if (disposed || entry.closed) {
        images.Release(imageId)
        return false
      }
      entry.image = imageId
      entry.ready = true
      return true
    } finally {
      pngMessages.delete(id)
      embeds.Close(id)
    }
  }

  function pump() {
    const spawn = task.spawn || (fn => fn())
    while (!disposed && active < MAX_CONCURRENT && queue.length) {
      const entry = queue.shift()
      if (!entry || entry.closed) continue
      active++
      spawn(async () => {
        try {
          const ok = await renderFormula(entry)
          if (!ok && !disposed && !entry.closed) entry.error = true
        } catch {
          if (!disposed && !entry.closed) entry.error = true
        } finally {
          active--
          if (!disposed && !entry.closed) refresh()
          pump()
        }
      })
    }
  }

  function get(tex, dark) {
    const now = system.Now()
    const key = Array.isArray(tex) ? JSON.stringify(tex) : tex
    const hit = entries.find(e => e.key === key && e.dark === dark)
    if (hit) {
      hit.last = now
      return hit
    }
    if (entries.length >= MAX_CACHE) {
      const oldest = entries.reduce((a, b) => a.last <= b.last ? a : b)
      if (now - oldest.last < RECENT_MS) return null
      retire(oldest)
    }
    const h = dimensions(tex)
    const surface = images.CreateSurface && images.UpdateEncodedAsync
      ? images.CreateSurface(RENDER_WIDTH * RENDER_DPR, h * RENDER_DPR)
      : null
    const entry = { key, tex, dark, last: now, height: h, surface: surface || undefined }
    entries.push(entry)
    queue.push(entry)
    task.defer(pump)
    return entry
  }

  function retryEntry(tex, dark) {
    const key = Array.isArray(tex) ? JSON.stringify(tex) : tex
    const hit = entries.find(e => e.key === key && e.dark === dark)
    if (hit) retire(hit)
    refresh()
  }

  function copy(source) {
    system.CopyText(source)
    toast.Show({ title: '已复制公式', variant: 'success', duration: 1.5 })
  }

  ctx.AddDialog({
    id: 'details', title: 'LaTeX 公式',
    render(view, { data }) {
      if (!data) return null
      const source = sourceText(data.tex)
      return ui.col({ w: 'full', pad: 16, gap: 14 }, [
        ui.text(source, { mono: true, wrap: true, selectable: true }),
        ui.row({ w: 'full', justify: 'end', gap: 8 }, [
          ui.button({ text: '关闭', variant: 'ghost', onPress: view.Handler(() => dialog.Close()) }),
          ui.button({ text: '复制公式', onPress: view.Handler(() => copy(source)) }),
        ]),
      ])
    },
  })

  ctx.GetService('Sessions').RoutedChanged.Connect(() => {
    drawn.clear()
    turns = undefined
    if (dialog.IsOpen('details')) dialog.Close()
    refresh()
  })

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
    queue.length = 0
    for (const item of entries) {
      item.closed = true
      if (item.image) images.Release(item.image)
      if (item.surface) images.Release(item.surface)
    }
    entries.length = 0
  })

  function renderMath(view, tex, slot = 'equation') {
    const dark = view.dark
    const entry = get(tex, dark)
    const activeImage = entry ? (entry.image || entry.surface) : null
    const imgState = activeImage ? images.State(activeImage) : null
    const imgStatus = imgState ? imgState.status : ''
    const failed = Boolean(entry && (entry.error || imgStatus === 'failed'))
    const show = Boolean(activeImage && !failed)
    const inline = Array.isArray(tex)
    const source = sourceText(tex)
    const quick = !show && !inline && parseDiagram(tex)
    if (slot === 'equation' && !drawn.has(tex)) {
      if (drawn.size < 256) drawn.add(tex)
      refresh()
    }
    const version = `${changed.Version()}:${dark}:${activeImage}:${Boolean(entry && entry.ready)}:${imgStatus}:${failed}:${source}`
    return view.Memo(slot, version, () => {
      const body = show
        ? ui.image({
            image: activeImage,
            w: 'full',
            h: entry.height,
            fit: 'contain',
            label: inline ? source : tex,
            preview: true,
          })
        : quick
          ? diagram(ui, quick)
          : ui.text(source, { mono: true, selectable: true, wrap: true })
      return ui.col({ w: 'full' }, [
        ...(inline ? [ui.text('公式预览', { color: 'text-weak', size: 12 })] : []),
        body,
        ui.row({ w: 'full', justify: 'end', align: 'center', gap: 4 }, [
          ui.button({
            key: 'source',
            text: failed ? '重试' : '源码',
            size: 'small',
            variant: 'ghost-muted',
            onPress: view.Handler(() => (failed ? retryEntry(tex, dark) : dialog.Open('details', { tex }))),
          }),
          ui.button({
            key: 'copy',
            text: '复制公式',
            size: 'small',
            variant: 'ghost-muted',
            help: '复制 LaTeX 公式',
            onPress: view.Handler(() => copy(source)),
          }),
        ]),
      ])
    })
  }

  blocks = ctx.AddCodeBlock({
    id: 'equations',
    languages: ['math', 'latex', 'tex', 'math-zh'],
    render(view, props) {
      if (disposed || props.streaming) return null
      const tex = formula(props.language, props.code)
      if (!tex || !embeds.Available()) return null
      return renderMath(view, tex)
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
      const parts = missing.map((tex, i) => renderMath(view, tex, 'recovered' + i))
      if (turn.items.length) parts.push(renderMath(view, turn.items, 'inline'))
      if (!parts.length) return null
      if (parts.length === 1) return parts[0]
      return ui.col({ w: 'full', gap: 8 }, parts)
    },
  })
}

module.exports = { setup, MAX_LIVE: MAX_CACHE }
