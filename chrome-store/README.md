# WillowTab

一款支持多引擎搜索、本地壁纸、必应每日壁纸、主题和本地优先设置的 Chromium 新标签页扩展。

A Chromium new tab extension with multi-engine search, local and opt-in Bing wallpapers, themes, and local-first settings.

## 功能 / Features

- **多样式时钟** — 9 种时钟样式、3 档时钟大小、12/24 小时制与秒数显示
- **多引擎搜索** — 浏览器默认 / Google / Baidu / Bing / DuckDuckGo 一键切换，搜索联想按需申请权限（默认关闭）
- **壁纸模式** — 本地壁纸库（固定 / 定时轮播）与默认关闭的必应壁纸（每日一图 / 定时轮播 / 固定壁纸，按需授权并在关闭时撤销），支持批量管理与拖拽排序
- **自适应可读性** — 根据壁纸自动优化文字、控件和搜索框观感
- **浅色 / 深色主题与色板** — 跟随系统或手动切换，提供 6 套浅色与 4 套深色精选预设
- **分屏实时预览设置** — 从搜索引擎菜单或 `Alt + ,` 打开，含首次新手引导
- **玻璃质感与字体** — 3 种搜索框玻璃风格、可调阴影强度、3 种画布字体与搜索框标语自定义
- **标签页名称自定义** — 自定义浏览器标签页标题，留空使用默认
- **中英双语** — 根据浏览器语言自动切换
- **本地优先** — 个性化设置和壁纸数据保存在浏览器本地

> 9 clock styles & 3 clock sizes · Multi-engine search (Browser Default / Google / Baidu / Bing / DuckDuckGo) with opt-in suggestions · Local wallpaper gallery & opt-in Bing Daily Wallpapers · Adaptive readability · Light/dark themes with 6 light + 4 dark presets · Split-stage live preview settings (`Alt + ,`) & onboarding · 3 search glass styles, shadow strength & 3 canvas fonts · Custom tab title · i18n (zh-CN/en) · Local-first settings

## 安装 / Install

### Google Chrome

Google Chrome 用户建议直接从 Chrome Web Store 安装：

[从 Chrome Web Store 安装](https://chromewebstore.google.com/detail/willowtab/gfigaeaddejhmnlkeppgccklahgepapm)

> Google Chrome users should install WillowTab directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/willowtab/gfigaeaddejhmnlkeppgccklahgepapm).

### Microsoft Edge

Edge 用户建议直接从 Microsoft Edge 扩展商店安装：

[从 Microsoft Edge 扩展商店安装](https://microsoftedge.microsoft.com/addons/detail/willowtab/ljkgjcbecpanckomdgebinggfhpkmmph)

> Edge users should install WillowTab directly from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/willowtab/ljkgjcbecpanckomdgebinggfhpkmmph).

### 其他 Chromium 浏览器 / Other Chromium Browsers

1. 下载 [最新版本](https://github.com/Un1quer23/WillowTab/releases/latest) 的 `WillowTab-v*.zip`
2. 解压到本地文件夹
3. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），启用「开发者模式」
4. 点击「加载已解压的扩展」，选择解压后的文件夹

> Download the [latest release](https://github.com/Un1quer23/WillowTab/releases/latest), unzip, then load unpacked in `chrome://extensions` (or `edge://extensions`) with developer mode on.

## 项目结构 / Structure

```
WillowTab/
├── manifest.json              # 扩展配置（search + 可选主机权限）
├── newtab.html                # 新标签页（chrome-store 变体）
├── privacy-policy.html        # 隐私政策
├── _locales/                  # 扩展名称与描述多语言文件
├── css/
│   └── style.css
├── js/
│   ├── assets.js              # 壁纸、缩略图与首屏快照存储
│   ├── clock-renderers.js     # 9 套表盘共享渲染器（首屏预水合与运行期共用）
│   ├── color.js               # OKLCH 对比度求解与旧版色板迁移
│   ├── i18n.js                # 国际化（中/英）
│   ├── main.js                # ES Module 应用入口
│   ├── preferences.js         # 本地设置读写与多标签同步
│   ├── theme.js               # 主题、首屏背景与时钟水合初始化
│   ├── wallpaper-color.js     # 壁纸表面采样与控件对比度求解
│   ├── wallpaper-policy.js    # 壁纸导入校验与去重规则
│   └── modules/               # 时钟、搜索、设置面板、必应与壁纸视图等模块
│       └── wallpaper-providers/
│           └── bing.js        # 必应每日壁纸接口与 URL 安全校验
└── icons/
```

## 隐私政策 / Privacy Policy

[隐私政策](https://un1quer23.github.io/WillowTab/privacy-policy.html) · [Privacy Policy](https://un1quer23.github.io/WillowTab/privacy-policy.html)

## 开源协议 / License

[GNU General Public License v3](LICENSE)

---

Think Different.
