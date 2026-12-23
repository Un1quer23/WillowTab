# WillowTab

**语言:** [English](README.md) | 简体中文

WillowTab 是一款简洁优雅的新标签页扩展，提供干净的搜索入口、多搜索引擎切换、浅色/深色主题和个性化外观设置，让每次打开新标签页都更专注、更舒适。

![WillowTab 主界面](https://raw.githubusercontent.com/Un1quer23/WillowTab/main/docs/screenshots/en-main-page.png)

## 主要特性

### 简洁搜索入口 / 多引擎切换

你可以使用页面中央的搜索框快速开始搜索。WillowTab 支持多搜索引擎切换，你可以根据自己的习惯选择 Google、百度、Bing 或 DuckDuckGo；也可以开启搜索联想，让输入关键词更顺手。

### 个性化背景

支持纯色背景或壁纸背景：

- **纯色模式**提供 **6 套浅色预设**与 **4 套深色预设**，以分层语义令牌驱动界面；旧版自定义 HEX 会在加载时于 OKLCH 空间确定性地迁移至最近的浅色预设。
- **壁纸模式**按来源独立配置换图方式：**本地壁纸库**支持图片/文件夹导入、批量管理、拖拽排序与**固定壁纸 / 定时轮播**（30 分钟 / 1 小时 / 2 小时 / 24 小时，支持顺序与轮内不重复随机）；**必应壁纸**支持互斥的**每日一图 / 定时轮播（可选自动补充最新壁纸）/ 固定壁纸**三种方式，提供 8 天本地缓存（未收藏普通缓存 14 天清理，仅当前选中的必应壁纸例外）、出处角标与一键收藏到本地库。自动联网仅限当前展示必应且已授权的「每日一图」或开启补图的「定时轮播」（通用版仅全新安装默认开启，Chrome 商店版默认关闭、按需授权 `www.bing.com` / `cn.bing.com` 并在关闭时自动撤销）。同时根据当前壁纸自适应调整文字、控件与搜索框表面。

### 浅色 / 深色主题

支持浅色、深色以及跟随系统主题，在不同时间和使用环境下都保持舒适观感。

### 外观自定义

可通过**搜索引擎菜单 → 设置**或快捷键 **`Alt + ,`** 打开分屏实时预览设置面板（含首次新手引导），自定义：

- **3 种搜索框玻璃风格**（冰晶通透 / 经典光泽 / 清透极简）与阴影强度
- **3 种画布字体**（系统无衬线 / 衬线体 / 等宽体），与设置面板 UI 字体隔离
- **9 种时钟样式**（经典等宽 / 衬线 / 现代无衬线 / 双行大字 / 极简指针 / 翻页 / 经典表盘 / 极简点阵 / 刊物斜体）、**3 档时钟大小**（精巧 / 标准 / 大气）、12/24 小时制、秒数显示与搜索框标语自定义
- 自定义浏览器标签页名称

### 隐私友好

WillowTab 不收集、不追踪、不出售个人数据。搜索联想与必应每日壁纸等联网能力均受对应开关控制：通用版默认开启并可在设置中随时关闭；Chrome 商店版默认关闭，仅在主动开启并授予可选主机权限后才发起请求，关闭后自动撤销权限。

WillowTab 适合希望新标签页保持简洁、美观、高效，同时又不想被复杂信息打扰的用户。

## 技术实现

### 自适应色彩与最终表面分析

WillowTab 不在浅色与深色文字之间简单切换，而是结合语义角色与最终渲染表面求解对比度。

```mermaid
flowchart TD
    A["背景与展示状态"] --> B{"背景模式"}
    B -->|纯色| C["css/style.css<br/>分层 6 浅色 + 4 深色语义预设"]
    C --> D["color.js<br/>OKLCH 对比度求解与旧版 HEX 迁移"]
    B -->|壁纸| E["wallpaper-color.js<br/>按视口与 DPR 计算实际 cover 裁切"]
    E --> F["最终表面合成<br/>遮罩、可读性保护、毛玻璃与 SVG 蒙版"]
    D --> G["按语义角色执行 WCAG AA 校验"]
    F --> G
    H["按角色与模式设定目标（WCAG AA）<br/><br/>静态浅/深预设与面板<br/>正文、时钟与翻页：>= 4.5:1<br/>边框、控件、强调色与焦点环：>= 3.0:1<br/><br/>壁纸模式<br/>大号时钟与搜索控件：>= 3.0:1<br/>小字号时钟、搜索栏正文、菜单与联想：>= 4.5:1"] --> G
    G --> I["语义 CSS 变量"]
    I --> J["时钟、文字与搜索控件"]
    K["带版本的缓存键与递增令牌"] -. 防止过期分析覆盖 .-> E
```

- [`css/style.css`](css/style.css) 采用 `@layer reset, tokens, base, components, modes, states, utilities;` 分层架构，为 **6 套浅色预设**、**4 套深色预设**、UI 面板、3 种搜索框玻璃风格及壁纸毛玻璃定义语义令牌，组件统一消费语义角色而非共用固定色值。静态浅/深预设与面板遵循 WCAG AA 对比度下限：时钟、翻页卡片、搜索输入、常规画布与面板文字、占位符、标语、选中态与 Toast 满足 `>= 4.5:1`；边框、经典表盘秒针、搜索控件、强调色、滑块轨道与双层焦点环满足 `>= 3.0:1`。
- [`js/color.js`](js/color.js) 导出 `LIGHT_PRESETS` 与 `DARK_PRESETS` 预设表、OKLCH / WCAG 对比度求解工具（`readableColor`、`minimumContrast`），以及用于将旧版色板 ID 与历史自定义 HEX 确定性迁移至最近浅色预设的 `findNearestLightPalette`。
- [`js/wallpaper-color.js`](js/wallpaper-color.js) 按当前视口与 DPR 采样壁纸的实际 `cover` 裁切，合成全局遮罩与可读性保护层，复现毛玻璃模糊，并按 SVG 的真实形状建立控件蒙版。`solveControlPair` 在不注入局部 scrim（`scrimAlpha = 0`）的前提下评估 `#132336` 与 `#f4f8fc` 端点，选择能使左右搜索图标最低最终表面对比度最大的共享颜色（大号时钟与搜索控件目标 `3.0:1`，小字号时钟标注、搜索栏正文、引擎菜单与搜索联想目标 `4.5:1`），在 hover 状态锁定正常态极性，并在混合明暗表面无法达标时记录最佳努力诊断信息。
- 壁纸分析缓存键包含图片、视口、遮罩、可读性设置、模糊、求解器版本和元素几何信息；[`js/modules/wallpaper-view.js`](js/modules/wallpaper-view.js) 通过递增的 `wallpaperApplyToken` 与 `wallpaperSurfaceAnalysisToken` 防止较早完成的异步分析覆盖更新后的壁纸或视口结果。
- [`scripts/validate-colors.js`](scripts/validate-colors.js) 校验 `@layer` 级联架构、旧版自定义色输入与未消费非诊断 CSS 自定义属性清理、6 浅色 + 4 深色静态色板、浅/深面板与 Toast 及双层焦点环、明暗/分割/高复杂度壁纸求解、严格同色的双搜索控件与 hover 极性锁定及无 scrim 诊断，以及壁纸翻页时钟最坏情况对比度。

## 安装

### Microsoft Edge

Edge 用户建议直接从 Microsoft Edge 扩展商店安装：

[从 Microsoft Edge 扩展商店安装](https://microsoftedge.microsoft.com/addons/detail/willowtab/ljkgjcbecpanckomdgebinggfhpkmmph)

### Google Chrome

Google Chrome 用户建议直接从 Chrome Web Store 安装：

[从 Chrome Web Store 安装](https://chromewebstore.google.com/detail/willowtab/gfigaeaddejhmnlkeppgccklahgepapm)

### 其他 Chromium 浏览器

其他 Chromium 系浏览器用户，请从 GitHub Releases 手动安装：

[GitHub Releases](https://github.com/Un1quer23/WillowTab/releases/latest)

从该发布页下载 `WillowTab-v*.zip` 通用版。

手动安装步骤：

1. 下载通用版 ZIP。
2. 解压到本地文件夹。
3. 打开浏览器扩展管理页面，例如 `chrome://extensions`。
4. 启用“开发者模式”。
5. 点击“加载已解压的扩展”，选择解压后的文件夹。

### 构建产物

当前源码可构建适用于 Chromium 系浏览器的 `WillowTab-v2.0.0.zip`，以及用于 Chrome Web Store 提交和审核的 `WillowTab-for-Chrome-v2.0.0.zip`。

## 项目结构

```text
WillowTab/
├── manifest.json
├── newtab.html
├── privacy-policy.html
├── _locales/
│   ├── en/messages.json
│   └── zh_CN/messages.json
├── css/
│   └── style.css
├── js/
│   ├── assets.js
│   ├── clock-renderers.js
│   ├── color.js
│   ├── i18n.js
│   ├── main.js
│   ├── preferences.js
│   ├── theme.js
│   ├── wallpaper-color.js
│   ├── wallpaper-policy.js
│   └── modules/
│       ├── clock-renderers.js
│       ├── clock-settings.js
│       ├── clock.js
│       ├── modal.js
│       ├── onboarding.js
│       ├── search.js
│       ├── settings-panel.js
│       ├── theme-picker.js
│       ├── toast.js
│       ├── wallpaper-bing.js
│       ├── wallpaper-gallery.js
│       ├── wallpaper-view.js
│       └── wallpaper-providers/
│           └── bing.js
├── icons/
└── chrome-store/
```

Chrome Web Store 版本位于 `chrome-store/`。其中 `manifest.json`、`newtab.html`、`js/i18n.js`、`README.md` 是审核策略相关的覆盖文件。

## 隐私、安全与贡献

- [隐私政策](https://un1quer23.github.io/WillowTab/privacy-policy.html)
- [安全政策](SECURITY.md)
- [贡献指南](CONTRIBUTING.md)

## 开源协议

[GNU General Public License v3](LICENSE)

---

Think Different.
