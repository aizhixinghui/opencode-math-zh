const plugin = require('@opencode/plugin')
const ui = require('@opencode/ui')
const { setup } = require('./renderer.js')

module.exports = plugin.defineWindow(ctx => setup(ctx, ui, task))
