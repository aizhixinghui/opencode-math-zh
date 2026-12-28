import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, MAX_LIVE } from '../gui/renderer.js'
import { sequence, pure } from './examples.mjs'

function host() {
  const jobs = [], created = [], closed = [], copied = [], events = {}
  const signal = key => ({ Connect(fn) { events[key] = fn } })
  let spec, modal, data
  const dialog = {
    IsOpen: () => Boolean(data), Open: (_, value) => { data = value }, Close: () => { data = null },
  }
  const embeds = {
    Available: () => true,
    State: () => ({ status: 'ready' }),
    CreateAsync: async options => `id-${created.push(options.height)}`,
    Close: id => closed.push(id),
  }
  const services = {
    Dialog: dialog, Embeds: embeds, System: { Now: () => 10, CopyText: t => copied.push(t) },
    Toast: { Show() {} }, Sessions: { RoutedChanged: signal('route') },
    Theme: { Changed: signal('theme'), Resolve: () => '#111111ff' },
  }
  const ctx = {
    GetService: name => services[name], CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
    Disposing: signal('dispose'), AddCodeBlock: s => { spec = s }, AddDialog: s => { modal = s },
  }
  const ui = {
    text: text => ({ text }), embed: props => props, button: props => props,
    col: (_, children) => children, row: (_, children) => children,
  }
  setup(ctx, ui, { defer: fn => jobs.push(fn) })
  const render = (code = sequence, props = {}) => spec.render({ dark: false, Handler: f => f, Memo: (_, __, build) => build() },
    { code, language: 'math', sessionId: 'a', ...props })
  async function flush() { while (jobs.length) await jobs.shift()() }
  const details = () => modal.render({ Handler: fn => fn }, { data })
  return { render, flush, created, closed, copied, jobs, events, embeds, details }
}

test('keeps incomplete or native blocks untouched and lazily reuses completed previews', async () => {
  const h = host()
  assert.equal(h.render(pure), null)
  assert.equal(h.render(sequence, { streaming: true }), null)
  h.embeds.Available = () => false
  assert.equal(h.render(), null)
  assert.equal(h.jobs.length, 0)
  h.embeds.Available = () => true
  h.render(); h.render()
  await h.flush()
  assert.equal(h.render()[0].embed, 'id-1')
  assert.equal(h.created.length, 1)
  h.render()[1][0].onPress()
  assert.equal(h.details()[0].text, `$$\n${sequence}\n$$`)
  h.render()[1][1].onPress()
  assert.deepEqual(h.copied, [`$$\n${sequence}\n$$`])
  h.details()[1][0].onPress()
  assert.equal(h.details(), null)
  assert.equal(h.render()[0].embed, 'id-1')
  h.events.dispose()
  assert.deepEqual(h.closed, ['id-1'])
})

test('caps live pages, exposes source on overflow and supports manual preview', async () => {
  const h = host()
  for (let i = 0; i < MAX_LIVE; i++) h.render(sequence + i)
  await h.flush()
  const overflow = h.render()
  assert.equal(overflow[1][0].text, '预览')
  assert.equal(h.jobs.length, 0)
  await overflow[1][0].onPress()
  assert.ok(h.details()[0].embed)
  h.details()[1][0].onPress()
  assert.equal(h.created.length - h.closed.length, MAX_LIVE)
  h.events.route({ id: 'b' })
  await h.flush()
  assert.equal(h.closed.length, h.created.length)
})

test('discards late results after a session switch and releases previews on theme change', async () => {
  const h = host()
  h.render()
  const pending = h.jobs.shift()()
  h.events.route({ id: 'b' })
  await pending
  assert.deepEqual(h.closed, ['id-1'])
  h.render(); await h.flush()
  h.events.theme(); await h.flush()
  assert.deepEqual(h.closed, ['id-1', 'id-2'])
})

test('failed embeds preserve source and can be retried', async () => {
  const h = host()
  const create = h.embeds.CreateAsync
  h.embeds.CreateAsync = async () => { throw Error('not available') }
  h.render(); await h.flush()
  const failure = h.render()
  assert.ok(failure[0].text.includes(sequence))
  assert.equal(failure[1][0].text, '重试')
  h.embeds.CreateAsync = create
  await failure[1][0].onPress()
  assert.equal(h.details()[0].embed, 'id-1')
})

test('timed-out embeds fall back to source and close late ids', async () => {
  const jobs = [], timers = [], closed = []
  let spec, resolveCreate, fires = 0
  const signal = () => ({ Connect() {} })
  const embeds = {
    Available: () => true, State: () => ({ status: 'ready' }),
    CreateAsync: () => new Promise(r => { resolveCreate = r }),
    Close: id => closed.push(id),
  }
  const services = {
    Dialog: { IsOpen: () => false, Open() {}, Close() {} },
    Embeds: embeds, System: { Now: () => 10, CopyText() {} }, Toast: { Show() {} },
    Sessions: { RoutedChanged: signal() }, Theme: { Changed: signal(), Resolve: () => '#111111ff' },
  }
  const ctx = {
    GetService: n => services[n], CreateSignal: () => ({ Fire: () => fires++, Version: () => fires }),
    Disposing: signal(), AddCodeBlock: s => { spec = s }, AddDialog() {},
  }
  const ui = {
    text: text => ({ text }), embed: props => props, button: props => props,
    col: (_, c) => c, row: (_, c) => c,
  }
  setup(ctx, ui, {
    defer: fn => jobs.push(fn),
    delay: (_, fn) => { timers.push(fn); return timers.length },
    cancel() {},
  })
  const render = () => spec.render({ dark: false, Handler: f => f, Memo: (_, __, b) => b() },
    { code: sequence, language: 'math', sessionId: 'a' })
  assert.equal(render()[0].text, '正在排版…')
  const pending = jobs.shift()()
  timers.shift()()
  await pending
  assert.equal(fires, 1)
  assert.equal(render()[1][0].text, '重试')
  resolveCreate('late-id')
  await Promise.resolve()
  assert.deepEqual(closed, ['late-id'])
})
