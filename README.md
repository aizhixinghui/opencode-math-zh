# OpenCode Math ZH · 中文数学公式

让 OpenCode Desktop 在新旧会话中排版含中文的 LaTeX 公式。中文和数学符号可以一起放在 `\boxed`、`cases`、`aligned` 中。历史回复保留原文，无需改写公式分隔符。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="OpenCode 测试会话中，公切线推导、中文数列结论与原生分式在同一条回复里显示。">
</picture>

## 安装

已在 macOS 的 OpenCode Desktop 2.6.7 测试。插件使用 GUI 实验接口 1.22 和桌面内置的浏览器引擎。终端与 Web 客户端不加载此 GUI 插件。

**本地目录**：下载仓库后，将仓库根目录的绝对路径加入全局 `~/.config/opencode/opencode.jsonc` 或项目的 `opencode.jsonc`。已有 `plugins` 时只追加一项，保留原有配置。仓库已包含离线资源，使用时无需 npm 或系统 TeX 环境。

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-math-zh"]
}
```

**GitHub 安装**：仓库公开后也可以用 `github:aizhixinghui/opencode-math-zh#main` 替换上面的本地路径。正式部署建议指定已检查的提交或版本标签。两种方式任选一种。

打开 OpenCode 的 **设置 → 扩展 → 插件**，找到 **中文数学公式 · Math ZH**，确认来源和 `embeds` 权限后启用。修改插件文件后可能需要再次确认。要停用，在此处关闭插件；要卸载，移除对应的配置条目。

## 使用

打开已有的数学会话，插件会自动识别助手回复中的中文公式。比如下面这段通常会在原位置显示（超长回复见下方限制说明）：

```tex
\[
\boxed{\{b_n\}\text{不一定是“K数列”}}
\]
```

支持单独成段的 `$$…$$`、`\[…\]` 和标记为 `math`、`latex` 的公式代码块。正常情况下只接管含中日韩文字或相关标点的公式。要明确选用本插件，可使用 `math-zh` 代码块：

````markdown
```math-zh
\begin{cases}
  k_1=k_2 & \text{斜率相等} \\
  b_1=b_2 & \text{纵截距相等}
\end{cases}
```
````

段落内的 `\(…\)`、`$…$` 以及单行、没有分隔符的 `\boxed{…}` 会在该条回复下方的 **公式预览** 中显示。桌面插件接口不能直接替换段落内的文字，原位置仍可能显示源码。预览跳过 Markdown 代码示例，合并重复公式，单条回复最多预览 24 个不同的行内式，合计不超过 8192 个 UTF-16 代码单元。

![模拟旧会话中的独立中文公式和行内公式预览](docs/history.png)

点击 **源码** 查看 LaTeX，点击 **复制公式** 复制独立公式或本条回复的行内公式。更多例子见 [示例](docs/examples.md)。

如旧会话没有刷新，在命令面板中选择 **重新排版中文公式** 或执行 `/math-refresh`。该操作只重建插件预览，不会重新发送消息。若还看到旧版的“正在排版…”，请在插件设置中核对来源和版本，重新加载本地插件，并按提示确认权限。

## 范围与限制

- 等回复结束后再渲染。分段公式可跨行，行内预览依赖 OpenCode 提供的回复文本，仅识别同一行内配对的分隔符。
- 使用 [KaTeX 支持的命令](https://katex.org/docs/supported.html)。完整 LaTeX 文档、额外宏包和 MathJax 专有命令不保证兼容。中文依赖本机字体；若显示方框，请检查系统中文字体。
- 每条公式上限为 8192 个 UTF-16 代码单元。过长的公式交还宿主，宽公式缩放后仍超出时可滚动。每个窗口保留至多 10 个不同的会话内预览；额外公式可能先显示源码，可点击“预览”单独查看。
- 如首次使用时还没有桌面浏览器引擎，请先让 OpenCode 完成引擎安装。引擎不可用时插件交还宿主。预览创建期间保留可复制的源码，创建失败或超过 8 秒时提供重试。
- `$$` 和 `\[` 的自动识别依赖 2.6.7 的桌面 Markdown 实现：这些块以 `math` 交给 `AddCodeBlock`。后续版本若有变化，请试 `math-zh`。若其他插件也接管 `math` 或 `latex`，请避免同时启用。
- 很长的回复会被 OpenCode 窗口化（虚拟化）渲染，此时 `AddCodeBlock` 可能不触发。独立公式会改在该条回复下方的公式预览中排版，而原位置仍可能显示 OpenCode 的源码卡片——这是宿主渲染器的限制，插件无法移除那张卡片。可用 `/math-refresh` 重建预览。

## 隐私与实现

插件只申请 `embeds` 权限。排版使用随包提供的 KaTeX、20 个 WOFF2 数学字体和系统中文字体。公式作为转义后的文本传给 KaTeX，`trust` 关闭，页面内容安全策略禁止外部资源。插件不会将公式上传到第三方、读剪贴板或改写会话。正常对话仍遵循 OpenCode 和模型提供商的配置。

## 开发

使用 Node.js 22.12+ 和 npm。在仓库根目录运行：

```sh
npm ci --ignore-scripts
npm run bundle:katex
npm test
npm pack --dry-run
```

`gui/init.js` 注册窗口插件，`gui/renderer.js` 管理宿主视图和生命周期，`gui/formula.js` 选择公式，`gui/page.js` 提供离线页面。`scripts/build.mjs` 从锁定版本的 KaTeX 生成 `gui/katex-assets.js`；请勿手改生成文件。升级依赖时同步检查第三方声明。

在安装了桌面版及浏览器引擎的 Mac 上还可运行 `npm run test:desktop`。脚本通过 `--fixture` 打开自带演示数据的独立窗口，使用 `--plugin-dir` 临时加载本地代码，验证切换会话、返回历史回复、查看源码、浅色与深色模式。截图写入 `.tmp/`，请目视核对中文、外框和箭头。非默认应用路径可设置 `OPENCODE_APP_CONTENTS` 指向 `.app/Contents`。测试依赖桌面开发工具接口，避免同时启动多个集成测试。

[OpenCode GUI 插件文档](https://opencode.ai/docs/build/plugins/gui/) · [插件安装说明](https://opencode.ai/docs/plugins/)

## 许可

本项目代码使用 [MIT](LICENSE) 许可证。KaTeX 和所附字体的版权与许可见 [第三方声明](THIRD_PARTY_NOTICES.md)。
