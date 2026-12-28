import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, MAX_LIVE } from '../gui/renderer.js'
import { sequence, pure, flow, complex } from './examples.mjs'

function host() {
  const jobs = [], created = [], closed = [], captured = [], released = [], copied = [], events = {}
  const signal = key => ({ Connect(fn) { events[key] = fn } })
  let spec, modal, data, footer, command, version = 0
  const turns = [], refreshes = []
  const dialog = {
    IsOpen: () => Boolean(data), Open: (_, value) => { data = value }, Close: () => { data = null },
  }
  const embeds = {
    Available: () => true,
    State: () => ({ status: 'ready', loading: false }),
    CreateAsync: async options => `id-${created.push(options.height)}`,
    EvalAsync: async () => true,
    CaptureAsync: async id => `img-${captured.push(id)}`,
    Close: id => closed.push(id),
  }
  const images = {
    State: () => ({ status: 'loaded' }),
    Release: id => released.push(id),
  }
  const services = {
    Dialog: dialog, Embeds: embeds, Images: images,
    System: { Now: () => 10, CopyText: t => copied.push(t) },
    Timeline: { Changed: signal('timeline'), Turns: () => turns },
    Toast: { Show() {} }, Sessions: { RoutedChanged: signal('route') },
    Theme: { Changed: signal('theme'), Resolve: () => '#111111ff' },
  }
  const ctx = {
    GetService: name => services[name], CreateSignal: () => ({ Fire: () => version++, Version: () => version }),
    Disposing: signal('dispose'), AddDialog: s => { modal = s },
    AddCommand(s) { command = s },
    AddCodeBlock(s) { spec = s; return { Refresh: () => refreshes.push('block') } },
    AddSlot(s) { footer = s; return { Refresh: () => refreshes.push('footer') } },
  }
  const ui = {
    canvas: props => props,
    text: text => ({ text }),
    embed: props => props,
    image: props => props,
    button: props => props,
    col: (_, children) => children,
    row: (_, children) => children,
  }
  const timers = []
  const spawned = []
  setup(ctx, ui, {
    defer: fn => jobs.push(fn),
    spawn: fn => { const p = Promise.resolve().then(fn); spawned.push(p); return p },
    wait: () => Promise.resolve(0),
    delay: (_, fn) => { timers.push(fn); return fn },
    cancel: fn => {
      const i = timers.indexOf(fn)
      if (i >= 0) timers.splice(i, 1)
    },
  })
  const view = { dark: false, Handler: f => f, Memo: (_, __, build) => build() }
  const render = (code = sequence, props = {}) => spec.render(view,
    { code, language: 'math', sessionId: 'a', ...props })
  const renderFooter = (props = {}) => footer.render(view, { messageId: 'old', sessionId: 'a', completed: true, ...props })
  async function flush() {
    while (jobs.length || spawned.length) {
      while (jobs.length) await jobs.shift()()
      while (spawned.length) await spawned.shift()
    }
  }
  const details = () => modal.render({ Handler: fn => fn }, { data })
  return {
    render, flush, created, closed, captured, released, copied, jobs, spawned,
    events, embeds, images, details, renderFooter, turns, refreshes, command, timers,
  }
}

test('keeps incomplete or native blocks untouched, captures to image, and closes embed immediately', async () => {
  const h = host()
  assert.equal(h.render(pure), null)
  assert.equal(h.render(sequence, { streaming: true }), null)
  h.embeds.Available = () => false
  assert.equal(h.render(), null)
  assert.equal(h.jobs.length, 0)
  h.embeds.Available = () => true
  h.render(); h.render()
  await h.flush()
  assert.equal(h.render()[0].image, 'img-1')
  assert.equal(h.created.length, 1)
  assert.deepEqual(h.closed, ['id-1'])
  h.render()[1][0].onPress()
  assert.equal(h.details()[0].text, `$$\n${sequence}\n$$`)
  h.render()[1][1].onPress()
  assert.deepEqual(h.copied, [`$$\n${sequence}\n$$`])
  h.details()[1][0].onPress()
  assert.equal(h.details(), null)
  assert.equal(h.render()[0].image, 'img-1')
  h.events.dispose()
  assert.deepEqual(h.released, ['img-1'])
})

test('caps cached images and releases images on theme change or manual refresh', async () => {
  const h = host()
  for (let i = 0; i < MAX_LIVE; i++) h.render(sequence + i)
  await h.flush()
  assert.equal(h.created.length, MAX_LIVE)
  assert.equal(h.closed.length, MAX_LIVE)
  const overflow = h.render(complex)
  assert.ok(overflow[0].text.includes(complex))
  assert.equal(h.created.length, MAX_LIVE)
  h.events.theme()
  await h.flush()
  assert.equal(h.released.length, MAX_LIVE)
})

test('keeps image cache across session switches and invalidates on manual refresh', async () => {
  const h = host()
  h.render(); await h.flush()
  assert.equal(h.render()[0].image, 'img-1')
  h.events.route({ id: 'b' }); await h.flush()
  h.events.route({ id: 'a' }); await h.flush()
  assert.equal(h.render()[0].image, 'img-1')
  assert.equal(h.created.length, 1)
  h.command.run(); await h.flush()
  assert.deepEqual(h.released, ['img-1'])
  assert.deepEqual(h.refreshes.slice(-2), ['block', 'footer'])
  h.render(); await h.flush()
  assert.equal(h.render()[0].image, 'img-2')
  assert.deepEqual(h.timers, [])
})

test('failed captures preserve source and can be retried in place', async () => {
  const h = host()
  const create = h.embeds.CreateAsync
  h.embeds.CreateAsync = async () => { throw Error('not available') }
  h.render(complex); await h.flush()
  const failure = h.render(complex)
  assert.ok(failure[0].text.includes(complex))
  assert.equal(failure[1][0].text, '重试')
  h.embeds.CreateAsync = create
  failure[1][0].onPress()
  await h.flush()
  h.render(complex)
  await h.flush()
  assert.equal(h.render(complex)[0].image, 'img-1')
})

test('timeouts close late embed ids and expose retry', async () => {
  const h = host()
  let resolveCreate
  h.embeds.CreateAsync = () => new Promise(r => { resolveCreate = r })
  const first = h.render(complex)
  assert.ok(first[0].text.includes(complex))
  while (h.jobs.length) await h.jobs.shift()()
  await Promise.resolve()
  h.timers.shift()()
  await h.flush()
  assert.equal(h.render(complex)[1][0].text, '重试')
  resolveCreate('late-id')
  await Promise.resolve()
  assert.deepEqual(h.closed, ['late-id'])
})

test('a historical assistant turn gets one grouped preview only for inline formulas', async () => {
  const h = host()
  h.turns.push({ messageId: 'old', role: 'assistant', text: `\\[${sequence}\\]\n\n$中文$ 与 \\(斜率=k\\)` })
  assert.equal(h.renderFooter({ completed: false }), null)
  assert.equal(h.renderFooter({ messageId: 'other' }), null)
  h.render(sequence); await h.flush()
  h.renderFooter(); await h.flush()
  const footer = h.renderFooter()
  assert.equal(footer[1].image, 'img-2')
  footer[2][1].onPress()
  assert.deepEqual(h.copied, ['\\(中文\\)\n\\(斜率=k\\)'])
  h.turns[0].text = `\\[\n${sequence}\n\\]`
  h.events.timeline()
  assert.equal(h.renderFooter(), null)
  assert.equal(h.created.length, 2)
})

test('a cached first frame draws the flow with no async callback and upgrades to image', async () => {
  const h = host()
  const first = h.render(flow)
  const labels = first[0].flat(3).map(item => item.text).filter(Boolean)
  assert.deepEqual(labels, ['设两个切点', '⟶', '写两条切线方程', '⟶', '斜率相等', '纵截距相等', '⟶', '解方程组'])
  assert.equal(first[1][0].text, '源码')
  assert.equal(h.created.length, 0)
  await h.flush()
  assert.equal(h.render(flow)[0].image, 'img-1')
  assert.equal(h.details(), null)
})

test('long historical replies get automatic display math when AddCodeBlock never runs, and deduplicate once it does', async () => {
  const h = host()
  h.turns.push({ messageId: 'old', role: 'assistant', text: '一段推导。\n\n'.repeat(42) + `\\[\n${complex}\n\\]\n\n\\[\n${flow}\n\\]` })
  h.renderFooter(); await h.flush()
  assert.deepEqual(h.renderFooter().map(part => part[0].label), [complex, flow])
  assert.equal(h.details(), null)
  h.render(flow)
  assert.equal(h.renderFooter()[0].label, complex)
  h.render(complex)
  assert.equal(h.renderFooter(), null)
})

test('allocates GPU surface synchronously on first frame and updates in place via UpdateEncodedAsync', async () => {
  const h = host()
  const updated = []
  let surfCount = 0
  h.images.CreateSurface = () => `surf-${++surfCount}`
  h.images.UpdateEncodedAsync = async (id, bytes) => { updated.push({ id, len: bytes.length }); return true }
  h.embeds.EvalAsync = async (_, code) => (code.includes('__mathResult') ? 'iVBORw0KGgo=' : true)
  const first = h.render(complex)
  assert.equal(first[0].image, 'surf-1')
  assert.equal(h.created.length, 0)
  await h.flush()
  assert.deepEqual(updated, [{ id: 'surf-1', len: 8 }])
  assert.deepEqual(h.closed, ['id-1'])
  h.events.dispose()
  assert.deepEqual(h.released, ['surf-1'])
})
