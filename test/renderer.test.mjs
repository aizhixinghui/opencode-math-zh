import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, MAX_LIVE } from '../gui/renderer.js'
import { sequence, pure, flow, complex } from './examples.mjs'

function host() {
  const jobs = [], created = [], closed = [], copied = [], events = {}
  const signal = key => ({ Connect(fn) { events[key] = fn } })
  let spec, modal, data, footer, command, version = 0
  const turns = [], refreshes = []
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
    text: text => ({ text }), embed: props => props, button: props => props,
    col: (_, children) => children, row: (_, children) => children,
  }
  const timers = []
  setup(ctx, ui, {
    defer: fn => jobs.push(fn),
    delay: (_, fn) => { timers.push(fn); return fn },
    cancel: fn => timers.splice(timers.indexOf(fn), 1),
  })
  const view = { dark: false, Handler: f => f, Memo: (_, __, build) => build() }
  const render = (code = sequence, props = {}) => spec.render(view,
    { code, language: 'math', sessionId: 'a', ...props })
  const renderFooter = (props = {}) => footer.render(view, { messageId: 'old', sessionId: 'a', completed: true, ...props })
  async function flush() { while (jobs.length) await jobs.shift()() }
  const details = () => modal.render({ Handler: fn => fn }, { data })
  return { render, flush, created, closed, copied, jobs, events, embeds, details,
    renderFooter, turns, refreshes, command, timers }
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
  const overflow = h.render(complex)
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
  h.render(complex); await h.flush()
  const failure = h.render(complex)
  assert.ok(failure[0].text.includes(complex))
  assert.equal(failure[1][0].text, '重试')
  h.embeds.CreateAsync = create
  await failure[1][0].onPress()
  assert.equal(h.details()[0].embed, 'id-1')
})

test('even the first cached frame has usable source and preview; timeouts close late ids', async () => {
  const h = host()
  let resolveCreate
  h.embeds.CreateAsync = () => new Promise(r => { resolveCreate = r })
  const first = h.render(complex)
  assert.ok(first[0].text.includes(complex))
  assert.equal(first[1][0].text, '预览')
  const pending = h.jobs.shift()()
  h.timers.shift()()
  await pending
  await h.flush()
  assert.deepEqual(h.refreshes, ['block', 'footer'])
  assert.equal(h.render(complex)[1][0].text, '重试')
  resolveCreate('late-id')
  await Promise.resolve()
  assert.deepEqual(h.closed, ['late-id'])
})

test('switching away, returning and a manual refresh invalidate historical rows', async () => {
  const h = host()
  h.render(); await h.flush()
  assert.equal(h.render()[0].embed, 'id-1')
  h.events.route({ id: 'b' }); await h.flush()
  h.events.route({ id: 'a' }); await h.flush()
  h.render(); await h.flush()
  assert.equal(h.render()[0].embed, 'id-2')
  h.command.run(); await h.flush()
  assert.deepEqual(h.closed, ['id-1', 'id-2'])
  assert.deepEqual(h.refreshes.slice(-2), ['block', 'footer'])
  h.render(); await h.flush()
  assert.equal(h.render()[0].embed, 'id-3')
  assert.deepEqual(h.timers, [])
})

test('a historical assistant turn gets one grouped preview only for inline formulas', async () => {
  const h = host()
  h.turns.push({messageId: 'old', role: 'assistant', text: `\\[${sequence}\\]\n\n$中文$ 与 \\(斜率=k\\)`})
  assert.equal(h.renderFooter({completed: false}), null)
  assert.equal(h.renderFooter({messageId: 'other'}), null)
  h.render(sequence); await h.flush()
  h.renderFooter(); await h.flush()
  const footer = h.renderFooter()
  assert.equal(footer[1].embed, 'id-2')
  footer[2][1].onPress()
  assert.deepEqual(h.copied, ['\\(中文\\)\n\\(斜率=k\\)'])
  h.turns[0].text = `\\[\n${sequence}\n\\]`
  h.events.timeline()
  assert.equal(h.renderFooter(), null)
  assert.equal(h.created.length, 2)
})

test('a cached first frame draws the flow with no async callback or preview click', async () => {
  const h = host()
  const first = h.render(flow)
  const labels = first[0].flat(3).map(item => item.text).filter(Boolean)
  assert.deepEqual(labels, ['设两个切点', '⟶', '写两条切线方程', '⟶', '斜率相等', '纵截距相等', '⟶', '解方程组'])
  assert.equal(first[1][0].text, '源码')
  assert.equal(h.created.length, 0)
  await h.flush()
  assert.equal(h.render(flow)[0].embed, 'id-1')
  assert.equal(h.details(), null)
})

test('the flow remains rendered after all live browser slots have been used', async () => {
  const h = host()
  for (let i = 0; i < MAX_LIVE; i++) h.render(complex + i)
  await h.flush()
  const first = h.render(flow)
  assert.equal(first[1][0].text, '源码')
  assert.ok(first[0].flat(3).some(s => s.text === '解方程组'))
  assert.equal(h.created.length, MAX_LIVE)
})

test('long historical replies get automatic display math when AddCodeBlock never runs', async () => {
  const h = host()
  h.turns.push({messageId: 'old', role: 'assistant', text: '一段推导。\n\n'.repeat(42) + `\\[\n${complex}\n\\]\n\n\\[\n${flow}\n\\]`})
  h.renderFooter(); await h.flush()
  assert.deepEqual(h.renderFooter().map(part => part[0].label), [complex, flow])
  assert.equal(h.details(), null)
  h.render(flow)
  assert.equal(h.renderFooter()[0].label, complex)
  h.render(complex)
  assert.equal(h.renderFooter(), null)
})
