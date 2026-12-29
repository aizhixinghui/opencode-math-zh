# OpenCode Math ZH · 中文数学公式

让 OpenCode Desktop 在新旧会话中直接排版含中文的 LaTeX 公式（`\boxed`、`cases`、`aligned` 等），完全离线，不阻塞页面滑动。

## 效果对比

**安装前**（原生退化为源码框）：

![安装前：原生退化为源码框](docs/latex_ui_problem.png)

**安装后**（原位高清排版，点击可放大预览）：

![安装后：原位高清排版](docs/latex_ui_problem_fixed.png)

## 安装与启用

适用于 macOS 的 OpenCode Desktop 2.6.7+（终端与 Web 客户端不加载 GUI 插件）。

**1. 安装插件**（任选其一）：

```sh
# 方式一：CLI 一键安装（推荐）
opencode plugin add github:aizhixinghui/opencode-math-zh#main
```

或手动添加到 `~/.config/opencode/opencode.json(c)`：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:aizhixinghui/opencode-math-zh#main"]
  // 本地开发可替换为绝对路径："/absolute/path/to/opencode-math-zh"
}
```

**2. 启用插件**：打开 **设置 → 扩展 → 插件**，找到 **中文数学公式 · Math ZH**，确认 `embeds` 权限并开启（无需重启 OpenCode）。

## 使用

- **独立公式（原位显示）**：自动接管含中文的 `$$…$$`、`\[…\]` 以及 `math`、`latex`、`tex` 代码块；如需强制使用本插件排版纯英文公式，请用 `math-zh` 代码块。
- **行内公式（底部预览）**：段落内含中文的 `\(…\)`、`$…$` 与单行 `\boxed{…}` 自动汇总到该条回复下方的 **公式预览** 中。
- **快捷操作**：点击公式可放大查看；右下角支持 **源码** 与 **复制公式**；如需重建历史预览可执行 `/math-refresh`。更多示例见 [docs/examples.md](docs/examples.md)。

## 注意事项

- 回复流式结束后自动渲染；后台离屏生成 2x GPU 纹理图像并立即释放浏览器实例，不拦截滚轮/触控板滑动（每窗口跨会话缓存最多 64 张）。
- 支持 [KaTeX 命令](https://katex.org/docs/supported.html)，中文使用本机系统字体；单条公式上限 8192 字符。
- 超长回复在 OpenCode 2.6.7 中会被虚拟化渲染并跳过 `AddCodeBlock`，此时插件会自动将公式补显示在回复底部（原位置宿主卡片无法由插件移除）。
- 仅申请 `embeds` 权限，随包内置 KaTeX 与 20 个 WOFF2 字体，CSP 禁止外部请求，不上传任何数据。

## 开发与许可

需 Node.js 22.12+：

```sh
npm ci --ignore-scripts
npm run bundle:katex
npm test
```

相关文档：[OpenCode GUI 插件文档](https://opencode.ai/docs/build/plugins/gui/) · [插件安装说明](https://opencode.ai/docs/plugins/)

代码采用 [MIT](LICENSE) 许可，KaTeX 及字体许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
