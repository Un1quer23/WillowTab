# WillowTab 问题记录

## 待处理（v1.7.10 审查）

审查基线为 v1.7.10，来源为 2026 年 11 月 19 日的前端代码审查与无界面 Chromium 复现。

| 优先级 | 问题 | 现象与位置 |
| --- | --- | --- |
| P2 | 批量删除壁纸后焦点丢失至 `<body>`，焦点陷阱无法兜底外部焦点 | `focusWhenAvailable` 未过滤 `disabled`，删除后尝试聚焦已禁用的删除按钮失败，焦点落回 `BODY`；`trapFocus` 未处理容器外或容器自身的焦点。[焦点陷阱](../js/settings.js#L178) · [焦点恢复](../js/settings.js#L201) |
| P2 | 壁纸零阴影时搜索框无焦点态；面板激活态焦点环对比度不足 | 壁纸模式下搜索框聚焦仅依赖 `--input-shadow-focus`，阴影为 `0` 时完全无视觉焦点指示；面板内嵌焦点环 `#8f5529` 落在激活分段/开关背景上对比度仅 `1.06:1–1.90:1`（低于 `3:1`）。[壁纸搜索聚焦](../css/style.css#L319) · [面板焦点环](../css/style.css#L2372) |
| P2 | 无障碍语义缺陷：已有壁纸仍播报「请先添加壁纸」等 | `[data-mode="wallpaper"]` 静态绑定 `aria-describedby="wallpaper-mode-hint"`，目标 `hidden` 后无障碍树仍保留该描述；`#engine-toggle` 未播报当前引擎名；`custom-color-hex` 重复 `<label>`；部分图标 `<svg>` 缺 `aria-hidden="true"`；`#overlay-slider` 缺 `aria-valuetext`。[引擎按钮](../newtab.html#L25) · [模式提示](../newtab.html#L89) · [HEX 标签](../newtab.html#L101) · [遮罩滑块](../newtab.html#L291) |
| P2 | 点击联想下拉框边缘内边距会关闭列表 | `suggestionsEl` 仅在命中 `.suggest-item` 时阻止 `mousedown` 默认行为，点击下拉框内边距/空白边缘会令搜索框失焦并立即收起列表。[联想点击防护](../js/search.js#L410) |
| P2 | 多标签页同步缺口与 `localStorage` 异常未捕获 | `theme` 与 `search-engine` 缺少 `storage` 跨标签监听且写入未加 `try/catch`；跨标签变更 `bgColor` 时未重置 `customColorSliderState`，导致滑块停留在旧色相。[主题存储](../js/theme.js#L31) · [引擎存储](../js/search.js#L158) · [滑块状态](../js/settings.js#L414) |
| P2 | 合法纯色下 `.toast` 对比度最低 `3.59:1`；深色壁纸模式面板突变为浅米色 | `.toast` 使用 `--bg-secondary` 配 `--search-text-color`（仅针对 `[input, tertiary]` 求解）；深色模式下 `body.has-wallpaper .settings-panel` 将面板强制重置为 `#F5F5DC`，与深色 `.toast` 割裂。[面板重置](../css/style.css#L2) · [Toast 样式](../css/style.css#L2325) · [文本求解](../js/color.js#L463) |
| P2 | 首屏同步计算阻塞与壁纸库反复重建/重复解码 | `createSolidPalette` 采用 2049 步线性扫描，单次 `37–54ms` 阻塞 `<head>` 首屏与滑块拖拽；`renderWallpaperGallery` 在管理态/全选/排序时重建全部 DOM 且无内存缩略图缓存；壁纸分析链路最多重复解码原图 4 次。[对比度扫描](../js/color.js#L193) · [图库渲染](../js/settings.js#L1723) · [缩略图读取](../js/assets.js#L429) |
| P3 | 自选 HEX 每次按键报错且非法状态跨开关残留 | `input` 阶段即报错并触发 `aria-live`；关闭重开面板后非法值与错误提示不复位；`maxlength="7"` 截断带空白粘贴值导致 `.trim()` 失效。[HEX 校验](../js/settings.js#L659) · [同步条件](../js/settings.js#L1619) · [输入框](../newtab.html#L105) |
| P3 | 窄屏英文壁纸栏截断与隐私政策页缺深色适配 | 340px 英文下 `0 wallpapers` 与 `Add Wallpaper` 均截断；`privacy-policy.html` 写死浅色文本且无 `color-scheme`/深色样式。[窄屏规则](../css/style.css#L1728) · [隐私页样式](../privacy-policy.html#L7) |
| P3 | 安全与边界防御不足 | `url(${source.data})` 未校验 `data:image/` 且未加引号；`compressImage` 未限制超高竖图；弹窗快速开关 `rAF` 竞态；零尺寸图片可能引起 `Infinity`/`NaN`；诊断字段 `hoverLowChannelAdjustment` 与实际传参不一致；空壁纸库时纯色模式下提示文案易引起误解。[壁纸应用](../js/settings.js#L842) · [图片压缩](../js/settings.js#L462) · [表面分析](../js/wallpaper-color.js#L280) |
| P3 | 死代码、冗余 DOM 重写与未使用 CSS 变量/选择器 | 存在 6 个未读取的 CSS 变量（`--accent-hover`、`--accent-text`、`--canvas-control-color`、`--panel-warning-text`、`--wallpaper-search-control-hover-color`、`--wallpaper-search-control-focus-color`）和 3 组死 CSS 规则；`settings.js` 启动时用 `innerHTML` 覆盖了 HTML 已写好的字体选项；`wallpaper-color.js` 每次模糊新建 canvas 探测 `ctx.filter`。[死规则](../css/style.css#L1133) · [重写字体选项](../js/settings.js#L2372) · [滤镜探测](../js/wallpaper-color.js#L67) |

## 已修复（Phase 0 / 待发版）

| 优先级 | 原问题 | 修复与回归 |
| --- | --- | --- |
| P1 | 壁纸模式下搜索联想与引擎菜单对比度回归 | 恢复 `body.has-wallpaper[data-wallpaper-surface]` 的独立高不透明度浅/深表面。通用版与商店版 Chromium 实测：上白下黑分屏下联想 `12.36:1`（高亮 `10.11:1`）、引擎菜单 `12.36:1`（选中 `5.65:1`）；上黑下白 `13.74:1`；深色表面全白底最坏情景 `13.41:1`（高亮 `9.21:1`、选中 `8.04:1`）。[输入框隔离](../css/style.css#L323) · [联想与菜单表面](../css/style.css#L442) |
| P1 | 壁纸模式下危险按钮悬停失效，禁用按钮悬停仍高亮浮起 | 将画布壁纸按钮样式收窄至 `.actions-section .action-btn`，为所有 `:hover`/`:active` 补齐 `:not(:disabled)` 且桌面悬浮重置排除 `.danger`。Chromium 实测禁用删除按钮悬停无样式或位移变化；管理栏与确认弹窗删除按钮悬停均命中危险红令牌。[壁纸按钮范围](../css/style.css#L376) · [基础状态](../css/style.css#L925) · [危险样式](../css/style.css#L1805) · [桌面位移](../css/style.css#L2404) |
| P1 | BFCache 返回后时钟停摆、轮播与引擎图标监听断开 | 为 `clock.js` 与 `settings.js` 补全 `pageshow (event.persisted)` 恢复路径，重排时钟与轮播定时器并重连 `engineIconObserver`。模拟与无界面 Chromium 测试均通过。[时钟恢复](../js/clock.js#L63) · [设置与轮播恢复](../js/settings.js#L2474) · [时钟校验](../scripts/validate-runtime.js#L258) |

## 已修复（v1.7.7）

审查基线为 v1.7.6，来源为 2026 年 11 月 17 日的代码审查、浏览器复现和用户反馈。以下修复收录于 v1.7.7。

| 优先级 | 原问题 | 修复与回归 |
| --- | --- | --- |
| P1 | 多标签页保存可导致壁纸永久丢失 | 设置按字段保存，图库操作在同一 IndexedDB 事务内提交。并行导入、修改标题、轮播和删除均通过。升级测试覆盖旧图片 ID、顺序、内联数据、未引用原图、迁移中止及旧连接释放后重试。[图库迁移](../js/assets.js#L192) · [事务保存](../js/assets.js#L252) |
| P1 | 关闭搜索联想后仍发起关键词请求 | 关闭会取消当前标签页和其他标签页的请求，发送前读取最新开关。商店版还检查当前主机的授权状态。实际扩展验证了缺少权限时的行为，撤权与迟到的授权结果通过模拟回归。[开关与权限](../js/search.js#L252) · [请求入口](../js/search.js#L305) |
| P2 | CRLF 检出时无法构建 Chrome 商店版 | 共享区块以单行标记收尾。LF 和 CRLF 的全新检出均通过构建和打包。[构建边界](../scripts/build-chrome-store.js#L41) |
| P2 | 联想响应与当前输入或焦点不同步 | 改写关键词后立即回车会提交新输入。打开引擎菜单后，晚到的响应保持失效。[取消旧请求](../js/search.js#L290) |
| P2 | 中文输入法组合阶段触发搜索联想 | 浏览器组合输入测试中，拼音阶段暂停请求和联想按键，确认中文后再查询。[输入处理](../js/search.js#L335) |
| P2 | 同名但内容不同的壁纸被跳过 | 同路径下比较最终图像的 SHA-256。回归覆盖同名异图、重复文件和旧图按需补算散列。[导入去重](../js/assets.js#L284) |
| P2 | 壁纸上的联想文字可能难以辨认 | 联想列表采用独立的浅色或深色表面。上白下黑壁纸下，普通、高亮与悬停文字在测试中均达到 4.5∶1，最低实测约 11.15∶1。[联想样式](../css/style.css#L403) |
| P3 | 透明壁纸的对比度估计偏高 | 采样先合成透明像素与页面底色。透明 PNG 的时钟分析值约 6.03∶1，截图实测约 6.08–6.12∶1，搜索控件的普通和悬停诊断值也达到 6∶1。[底色合成](../js/wallpaper-color.js#L116) |
| P3 | 键盘高亮的联想项可能在可视区外 | 480 × 365 的视口中，高亮第八项时联想列表跟随滚动。[高亮更新](../js/search.js#L458) |
| P3 | 打开设置主面板会重复读取图库原图 | 设置主面板对图库原图的额外读取为零。旧图滚入可视范围后才读取原图并生成缩略图，测试中该图只读了一次。[图库加载](../js/settings.js#L1911) |
| P3 | 发布校验会放行损坏的 ZIP 内容 | 校验逐条解压并检查实际内容、CRC 和路径。两个 ZIP 分别破坏 CSS 压缩数据并保留中央目录后，校验均拒绝。[ZIP 校验](../scripts/validate-release.js#L144) |
| P3 | 英文搜索按钮沿用中文提示 | 提交按钮的读屏名称和悬停提示使用现有词典，英文环境显示「Search」。[按钮标记](../newtab.html#L42) |

## 首屏回归基线

- **背景、搜索框和设置入口。** Chrome 商店版和 Edge 通用版的实际新标签页通过延迟数据库初始化的回归。纯色首帧使用保存的颜色与搜索框配色。壁纸从首帧使用磨砂和可用的小预览，原图解码后接替，缺预览时绘制深色底。设置入口放在引擎菜单时，底部齿轮从首帧隐藏。[首屏设置](../js/theme.js#L94) · [原图交接](../js/settings.js#L989) · [按钮位置](../css/style.css#L819)
