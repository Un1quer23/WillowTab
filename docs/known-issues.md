# WillowTab 问题记录

## 待处理（v1.7.10 审查）

v1.7.10 全量审查记录的 14 个问题（P1 × 3、P2 × 7、P3 × 4）已全部修复，当前无未决阻塞项。

## 已修复（Phase 1 / 待发版）

| 优先级 | 原问题 | 修复与回归 |
| --- | --- | --- |
| P2 | 批量删除壁纸后焦点丢失至 `<body>`，焦点陷阱无法兜底外部焦点 | `focusWhenAvailable` 过滤 `disabled`/`aria-disabled` 元素，删除后提供可用候选焦点列表；`trapFocus` 处理容器自身与外部焦点。[焦点陷阱](../js/modules/modal.js#L20) · [焦点恢复](../js/modules/modal.js#L53) · [删除完成](../js/modules/wallpaper-gallery.js#L412) |
| P2 | 壁纸零阴影时搜索框无焦点态；面板激活态焦点环对比度不足 | 壁纸搜索框聚焦显式设置 `border-color: var(--wallpaper-search-focus-stroke)`；浅/深模式采用内外双层高对比焦点环（自对比 >= 10:1，相对激活分段 >= 4.5:1）。[零阴影聚焦](../css/style.css#L2369) · [焦点环层](../css/style.css#L2559) |
| P2 | 无障碍语义缺陷：已有壁纸仍播报「请先添加壁纸」等 | 动态维护 `[data-mode="wallpaper"]` 的 `aria-describedby` 且仅在壁纸模式空库时展示提示；`#engine-toggle` 播报当前引擎名；补齐非提交按钮 `type="button"`、装饰性 `<svg aria-hidden="true">` 与滑块 `aria-valuetext`。[模式联动](../js/modules/theme-picker.js#L92) · [引擎播报](../js/modules/search.js#L166) · [面板标记](../newtab.html#L96) |
| P2 | 点击联想下拉框边缘内边距会关闭列表 | `#suggestions-dropdown` 在 `mousedown` 上无条件调用 `preventDefault()`，点击边框/内边距不再失焦收起。[联想防失焦](../js/modules/search.js#L435) |
| P2 | 多标签页同步缺口与 `localStorage` 异常未捕获 | 为 `theme` 与 `search-engine` 补齐 `localStorage` `try/catch` 及跨标签 `storage` 监听；移除易脱节的自选滑块状态。[主题同步](../js/theme.js#L148) · [引擎同步](../js/modules/search.js#L526) |
| P2 | 合法纯色下 `.toast` 对比度最低 `3.59:1`；深色壁纸模式面板突变为浅米色 | `.toast` 与设置面板/弹窗全部改用独立语义令牌（`--toast-*`、`--panel-*`），在所有 10 套主题配色与深色壁纸模式下均遵循当前 `data-color-scheme`。[语义令牌](../css/style.css#L89) |
| P2 | 首屏同步计算阻塞与壁纸库反复重建/重复解码 | 以 6 浅 4 深静态手调 CSS 配色取代 `<head>` 首屏 2049 步线性扫描（首屏零配色计算，旧 `bgColor` 一次性迁移）；缩略图增加 120 项 LRU 内存缓存；`renderWallpaperGallery` 按序就地复用 DOM；单次解码复用至壁纸亮度与控件分析。[预设同步](../js/theme.js#L54) · [缓存](../js/assets.js#L31) · [图库复用](../js/modules/wallpaper-gallery.js#L260) · [单次解码](../js/modules/wallpaper-view.js#L685) |
| P3 | 自选 HEX 每次按键报错且非法状态跨开关残留 | 改为 `role="radiogroup"` 精选主题色板，移除任意 HEX/OKLCH 表单，彻底消除输入报错竞态；旧自定义颜色按 OKLCH 色相族一次性平滑迁移。[色板迁移](../js/modules/theme-picker.js#L10) |
| P3 | 窄屏英文壁纸栏截断与隐私政策页缺深色适配 | `@media (max-width: 400px)` 允许 `.wallpaper-library-header` 换行，`0 wallpapers` 与 `Add Wallpaper` 均完整展示；`privacy-policy.html` 增加 `color-scheme` 与 `@media (prefers-color-scheme: dark)` 深色主题。[窄屏布局](../css/style.css#L1532) · [隐私深色](../privacy-policy.html#L19) |
| P3 | 安全与边界防御不足 | 新增 `isSafeImageDataUrl` 校验与引号包裹 `url("...")`；`compressImage` 按长边 1920px 等比缩放超高竖图；可取消动画 `rAF`；`wallpaper-color.js` 零尺寸防除零且修正 `hoverLowChannelAdjustment: 1`；空库提示仅在壁纸模式显示。[DataURL 校验](../js/assets.js#L26) · [长边压缩](../js/modules/wallpaper-view.js#L4) · [动画管理](../js/modules/modal.js#L85) · [诊断修正](../js/wallpaper-color.js#L371) |
| P3 | 死代码、冗余 DOM 重写与未使用 CSS 变量/选择器 | 重写 CSS 为 `@layer` 分层架构，清理 6 个未读取变量与 3 组死规则；保留静态 HTML 字体按钮避免重绘；`canvasSupportsFilter()` 结果缓存至模块作用域。[滤镜缓存](../js/wallpaper-color.js#L69) · [静态字体按钮](../newtab.html#L120) |

## 已修复（Phase 0 / 待发版）

| 优先级 | 原问题 | 修复与回归 |
| --- | --- | --- |
| P1 | 壁纸模式下搜索联想与引擎菜单对比度回归 | 恢复 `body.has-wallpaper[data-wallpaper-surface]` 的独立高不透明度浅/深表面。通用版与商店版 Chromium 实测：上白下黑分屏下联想 `12.36:1`（高亮 `10.11:1`）、引擎菜单 `12.36:1`（选中 `5.65:1`）；上黑下白 `13.74:1`；深色表面全白底最坏情景 `13.41:1`（高亮 `9.21:1`、选中 `8.04:1`）。 |
| P1 | 壁纸模式下危险按钮悬停失效，禁用按钮悬停仍高亮浮起 | 将画布壁纸按钮样式收窄至 `.actions-section .action-btn`，为所有 `:hover`/`:active` 补齐 `:not(:disabled)` 且桌面悬浮重置排除 `.danger`。Chromium 实测禁用删除按钮悬停无样式或位移变化；管理栏与确认弹窗删除按钮悬停均命中危险红令牌。 |
| P1 | BFCache 返回后时钟停摆、轮播与引擎图标监听断开 | 为时钟与设置/轮播视图补全 `pageshow (event.persisted)` 恢复路径，重排时钟与轮播定时器并重连 `engineIconObserver`。模拟与无界面 Chromium 测试均通过。 |

## 已修复（v1.7.7）

审查基线为 v1.7.6，来源为 2026 年 11 月 17 日的代码审查、浏览器复现和用户反馈。以下修复收录于 v1.7.7。

| 优先级 | 原问题 | 修复与回归 |
| --- | --- | --- |
| P1 | 多标签页保存可导致壁纸永久丢失 | 设置按字段保存，图库操作在同一 IndexedDB 事务内提交。并行导入、修改标题、轮播和删除均通过。升级测试覆盖旧图片 ID、顺序、内联数据、未引用原图、迁移中止及旧连接释放后重试。[图库迁移](../js/assets.js) · [事务保存](../js/assets.js) |
| P1 | 关闭搜索联想后仍发起关键词请求 | 关闭会取消当前标签页和其他标签页的请求，发送前读取最新开关。商店版还检查当前主机的授权状态。实际扩展验证了缺少权限时的行为，撤权与迟到的授权结果通过模拟回归。[开关与权限](../js/modules/search.js) · [请求入口](../js/modules/search.js) |
| P2 | CRLF 检出时无法构建 Chrome 商店版 | 共享区块以单行标记收尾。LF 和 CRLF 的全新检出均通过构建和打包。[构建边界](../scripts/build-chrome-store.js) |
| P2 | 联想响应与当前输入或焦点不同步 | 改写关键词后立即回车会提交新输入。打开引擎菜单后，晚到的响应保持失效。[取消旧请求](../js/modules/search.js) |
| P2 | 中文输入法组合阶段触发搜索联想 | 浏览器组合输入测试中，拼音阶段暂停请求和联想按键，确认中文后再查询。[输入处理](../js/modules/search.js) |
| P2 | 同名但内容不同的壁纸被跳过 | 同路径下比较最终图像的 SHA-256。回归覆盖同名异图、重复文件和旧图按需补算散列。[导入去重](../js/assets.js) |
| P2 | 壁纸上的联想文字可能难以辨认 | 联想列表采用独立的浅色或深色表面。上白下黑壁纸下，普通、高亮与悬停文字在测试中均达到 4.5∶1，最低实测约 11.15∶1。[联想样式](../css/style.css) |
| P3 | 透明壁纸的对比度估计偏高 | 采样先合成透明像素与页面底色。透明 PNG 的时钟分析值约 6.03∶1，截图实测约 6.08–6.12∶1，搜索控件的普通和悬停诊断值也达到 6∶1。[底色合成](../js/wallpaper-color.js) |
| P3 | 键盘高亮的联想项可能在可视区外 | 480 × 365 的视口中，高亮第八项时联想列表跟随滚动。[高亮更新](../js/modules/search.js) |
| P3 | 打开设置主面板会重复读取图库原图 | 设置主面板对图库原图的额外读取为零。旧图滚入可视范围后才读取原图并生成缩略图，测试中该图只读了一次。[图库加载](../js/modules/wallpaper-gallery.js) |
| P3 | 发布校验会放行损坏的 ZIP 内容 | 校验逐条解压并检查实际内容、CRC 和路径。两个 ZIP 分别破坏 CSS 压缩数据并保留中央目录后，校验均拒绝。[ZIP 校验](../scripts/validate-release.js) |
| P3 | 英文搜索按钮沿用中文提示 | 提交按钮的读屏名称和悬停提示使用现有词典，英文环境显示「Search」。[按钮标记](../newtab.html) |

## 首屏回归基线

- **背景、搜索框和设置入口。** Chrome 商店版和 Edge 通用版的实际新标签页通过延迟数据库初始化的回归。纯色首帧使用静态 CSS 预设变量与搜索框配色（零运行时计算）。壁纸从首帧使用磨砂和可用的小预览，原图解码后接替，缺预览时绘制深色底。设置入口放在引擎菜单时，底部齿轮从首帧隐藏。[首屏设置](../js/theme.js) · [原图交接](../js/modules/wallpaper-view.js) · [按钮位置](../css/style.css)
