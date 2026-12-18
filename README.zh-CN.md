[English](README.md) · **简体中文**　|　**[项目主页 ↗](https://bassshang.github.io/EventGuard/zh.html)** · [拦截实测](https://bassshang.github.io/EventGuard/test-zh.html) · [动图指南](https://bassshang.github.io/EventGuard/zh.html#watch)

<p align="center">
  <a href="#install"><img src=".github/badges/beta.svg" alt="测试版 v1.0.1" /></a>
  <a href="extension/manifest.json"><img src=".github/badges/chrome.svg" alt="Chrome Manifest V3" /></a>
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/rules.svg" alt="48 条预设规则" /></a>
  <a href="README.md"><img src=".github/badges/language.svg" alt="切换英文" /></a>
  <br />
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/block.svg" alt="拦截 6 条" /></a>
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/ask.svg" alt="询问 14 条" /></a>
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/allow.svg" alt="放行 28 条" /></a>
  <a href="CHECKS.zh-CN.md"><img src=".github/badges/test.svg" alt="本地测试：32/32 通过" /></a>
</p>

<div align="center">

**[下载 ZIP](https://bassshang.github.io/EventGuard/EventGuard-v1.0.1.zip)　·　[安装指南](#install)　·　[测试与已知问题](CHECKS.zh-CN.md)　·　[查看源码](extension/)**

</div>

# EventGuard

切换标签时，你可能希望阅读页继续播放音频。复制文字时，你也许希望编辑器能保留格式。EventGuard 让你按网址和事件类型做决定。

**当前为 v1.0.1 测试版。** 桌面 Chrome 扩展，使用 Manifest V3。建议先在独立的浏览器配置中试用。切回拦截后，新监听会立即按规则处理。若工具栏显示「待刷新」，请先保存网页上的工作，再刷新以接管原有监听。详见[修复记录与使用限制](CHECKS.zh-CN.md#known)。

![本地测试页：仅本次拦截复制监听](docs/assets/usage-zh.gif)

## 一次复制，三种选择

1. **选网址。** 开启总开关后，首次访问普通网页时选择「开启拦截并进入」或「直接放行进入」。可以记住精确网址。
2. **看目标。** 当网页请求注册 `copy` 监听时，浮窗显示事件名、目标和来源。红框帮助你判断是编辑器还是其他区域在监听。
3. **做决定。** 拦截监听或放行监听。可以选「仅本次」「本 URL 记住」或「全局记住」。「仅本次」针对当前这组监听请求，允许后只处理后续触发的事件。

| 默认动作 | 数量 | 常见事件 |
| --- | ---: | --- |
| 拦截 | 6 | 标签页可见性变化、窗口失焦、页面离开 |
| 询问 | 14 | 复制、粘贴、右键菜单、键盘按键 |
| 放行 | 28 | 点击、输入、滚动、窗口调整 |

[查看完整规则](extension/src/shared/event-catalog.js) · 默认允许输入框失焦，未配置的事件先询问。

<a id="install"></a>
## 安装

![在 Chrome 中加载已解压的插件](docs/assets/install-zh.gif)

1. 下载 [EventGuard-v1.0.1.zip](https://bassshang.github.io/EventGuard/EventGuard-v1.0.1.zip)（[备用下载](https://raw.githubusercontent.com/BassShang/EventGuard/main/docs/EventGuard-v1.0.1.zip)）并解压。也可以直接使用本仓库的 [extension](extension/) 目录。
2. 在 Chrome 地址栏输入 `chrome://extensions`，打开「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的文件夹。安装后保留该目录。
4. 点击工具栏里的黑猫图标，打开总开关，再访问要测试的页面。若影响网页功能，切换为放行并刷新。

**验证拦截**：进入[拦截实测页](https://bassshang.github.io/EventGuard/test-zh.html)时选择「开启拦截并进入」，再打开对照标签页，选择「直接放行进入」。在两页分别切换标签、粘贴非敏感文字、点击「刷新并检测」，对比回调次数。部分事件即使放行也可能不触发。v1.0.1 下载版默认询问是否允许监听粘贴，在拦截页请选择「拦截监听」。

**界面语言**：首次跟随 Chrome 界面语言（中文环境用中文，其他环境用英文）。在工具栏弹窗、门禁页或设置页点击 **中文 / English** 即可切换。选择保存在本地，已打开的审批浮窗和日志同步更新。Chrome 自己管理的扩展列表说明跟随浏览器语言。

## 权限与数据

- `<all_urls>`、`scripting` 用于在获准网页及子框架内处理监听。扩展需要广泛的网站访问权限。
- `declarativeNetRequest` 主要处理 HTTP(S) 顶层 GET 导航。文件访问走单独逻辑。浏览器内部页、表单提交和单页应用内部跳转不保证出现门禁。
- `tabs`、`webNavigation` 用于识别标签页、导航和分发设置。通过 `storage` 在本机保存偏好、网址策略和标签页会话。
- 已记住的网址保留非默认端口、路径和查询参数，忽略 `#` 后的片段。含有临时凭证或个人信息的链接请取消勾选「记住」。已有记录可在设置中删除。
- 默认启用「可见性状态伪装」，可能影响自动暂停等功能，可在设置中关闭。事件监听控制无法覆盖所有网页行为或网络请求。

## 本地使用与开发

[在线查看 48 条预设规则](https://bassshang.github.io/EventGuard/zh.html#demo)，无需安装扩展。也可以下载仓库，用浏览器直接打开 `docs/zh.html`。

基础测试与打包使用 Node.js 22.12+ 和 `zip`，无需安装 npm 依赖。

```sh
npm test
npm run test:known
npm run build
```

- `npm test` 运行完整的 Node 测试集。`npm run test:known` 单独运行[六项回归测试](CHECKS.zh-CN.md#known)。
- `npm run build` 从源码更新 `docs/catalog.js` 和主页下载包。包内只有扩展清单、图标和源码。
- `docs/` 可作为静态网站根目录，使用相对路径。公开实测页与[真实扩展的本地测试页](tests/lab/index.html)相互独立。

### 可选的浏览器回归测试

运行 `npm ci` 安装测试依赖，将 `CHROME_PATH` 设为 Chrome for Testing 的可执行文件路径，再运行 `npm run test:browser`。也可以用 `npx playwright-core install chromium` 安装测试浏览器并省略 `CHROME_PATH`。

用同一套浏览器环境运行 `npm run test:site` 可验证双语主页和拦截实测页。扩展测试只在本机临时端口提供示例页，使用单独的临时配置两次启动浏览器，验证进程重启后的策略恢复。默认等待扩展设置加载。使用 `EG_COLD_START=1 npm run test:browser` 可在重启后立即访问首个页面，输出是否需要手动刷新。测试会在出现「待刷新」时点击刷新按钮并重新验证。

## 目录

| 路径 | 内容 |
| --- | --- |
| [extension/src/background](extension/src/background/) | 扩展后台、导航规则和标签页策略 |
| [extension/src/content](extension/src/content/) | 事件监听处理、跨框架消息、浮窗与审批队列 |
| [extension/src/shared](extension/src/shared/) | 事件目录、网址规范化、设置与存储 |
| [docs](docs/) | 静态主页、拦截实测与测试版下载 |
| [tests](tests/) | 回归测试与 Chrome 实测页 |
