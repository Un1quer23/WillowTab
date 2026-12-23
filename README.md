# WillowTab

**Languages:** English | [简体中文](README.zh-CN.md)

WillowTab is a clean and elegant new tab extension for Chromium-based browsers. It provides a focused search entry, multi-engine search switching, light and dark themes, and personal appearance settings so every new tab feels quieter and more comfortable.

![WillowTab main page](https://raw.githubusercontent.com/Un1quer23/WillowTab/main/docs/screenshots/en-main-page.png)

## Key Features

### Clean Search Entry and Multi-Engine Switching

Use the centered search box to start searching quickly. WillowTab supports Google, Baidu, Bing, and DuckDuckGo, so you can choose the engine that fits your habits. You can also enable search suggestions to make keyword entry smoother.

### Personal Backgrounds

Use a solid color background or wallpapers:

- **Solid color mode** offers **6 curated light palettes** and **4 curated dark palettes** defined as layered semantic tokens; legacy custom HEX colors migrate deterministically in OKLCH space to the nearest light preset on load.
- **Wallpaper mode** separates switch modes per source: **Local Library** supports image/folder import, batch management, drag reordering, and **Fixed / Timed** rotation (`30m`, `1h`, `2h`, `24h`, sequential or non-repeating shuffle); **Bing Wallpapers** supports mutually exclusive **Daily / Timed (with optional daily auto-replenish) / Fixed** modes, an 8-day local cache (unsaved cache pruned after 14 days except for the currently selected Bing image), attribution link, and one-click save to local library. Automatic Bing requests run only while displaying Bing with permission in Daily mode or Timed mode with auto-replenish enabled (enabled on clean generic installs and opt-in with revocable `www.bing.com` / `cn.bing.com` permissions in Chrome Web Store). WillowTab adapts text, controls, and the search surface to the active wallpaper.

### Light and Dark Themes

Choose light mode, dark mode, or follow the system appearance so the page stays comfortable across different times of day and usage environments.

### Appearance Customization

Open the split-stage live-preview settings panel from the **search engine menu → Settings** or with **`Alt + ,`** (with a first-run onboarding guide). Customize:

- **3 search bar glass styles** (`crystal`, `classic`, `minimal`) and shadow strength
- **3 canvas fonts** (system sans, serif, monospace) isolated from the settings UI font
- **9 clock styles** (`mono`, `serif`, `sans`, `stacked`, `analog`, `flip`, `swiss`, `dotmatrix`, `editorial`), **3 clock sizes** (`compact`, `normal`, `large`), 12/24-hour format, seconds toggle, and customizable search motto
- Custom browser tab title

### Privacy-Friendly

WillowTab does not collect, track, or sell personal data. Network features (search suggestions and Bing Daily Wallpapers) respect your settings: the generic build enables both by default and lets you turn either off anytime in Settings, while the Chrome Web Store build keeps both off by default until you enable them and grant optional host permissions (which are automatically revoked when turned off).

WillowTab is for people who want a new tab page that stays simple, beautiful, and efficient without adding distracting information.

## Technical Implementation

### Adaptive Color and Rendered-Surface Analysis

WillowTab treats contrast as a semantic-role and final-rendered-surface problem rather than switching between one fixed light color and
one fixed dark color.

```mermaid
flowchart TD
    A["Background and presentation state"] --> B{"Background mode"}
    B -->|Solid color| C["css/style.css<br/>Layered 6 light + 4 dark semantic palettes"]
    C --> D["color.js<br/>OKLCH contrast solver and legacy HEX migration"]
    B -->|Wallpaper| E["wallpaper-color.js<br/>Actual cover crop at viewport and DPR"]
    E --> F["Final surface composition<br/>Overlay, readability, glass blur and SVG masks"]
    D --> G["Role-specific WCAG AA checks"]
    F --> G
    H["Targets by role and mode (WCAG AA)<br/><br/>Static light & dark palettes & panels<br/>Text, clock & flip cards: >= 4.5:1<br/>Borders, controls, accents & focus rings: >= 3.0:1<br/><br/>Wallpaper mode<br/>Large clock & search controls: >= 3.0:1<br/>Small clock details, bar text, menu & suggestions: >= 4.5:1"] --> G
    G --> I["Semantic CSS variables"]
    I --> J["Clock, text and search controls"]
    K["Versioned cache keys and generation tokens"] -. Guard asynchronous analysis .-> E
```

- [`css/style.css`](css/style.css) uses `@layer reset, tokens, base, components, modes, states, utilities;` and defines semantic tokens
  for **6 light presets** and **4 dark presets**, UI panels, three search glass styles, and wallpaper glass. Components consume these
  semantic roles instead of sharing raw light/dark color values. Across both light and dark static palettes and UI chrome, contrast targets
  follow WCAG AA floors: `>= 4.5:1` for clock text, flip cards, search input text, canvas/panel text, placeholders, motto, selected segments,
  and toasts, and `>= 3.0:1` for borders, Swiss second-hand accents, search controls, accents, range tracks, and double focus rings.
- [`js/color.js`](js/color.js) exports the curated `LIGHT_PRESETS` and `DARK_PRESETS` tables, OKLCH / WCAG contrast helpers (`readableColor`,
  `minimumContrast`), and `findNearestLightPalette` for deterministic migration of legacy palette IDs and custom HEX colors into the nearest
  light preset.
- [`js/wallpaper-color.js`](js/wallpaper-color.js) samples the actual `cover` crop at the current viewport and DPR, composites the global
  overlay and readability layer, reproduces the glass blur, and masks the exact SVG control shapes. `solveControlPair` evaluates `#132336`
  and `#f4f8fc` Aero endpoints without injecting local scrims (`scrimAlpha = 0`), picks the shared color that maximizes the lower final-surface
  contrast of the engine and submit icons (`3.0:1` WCAG AA floor for large clock text and search controls; `4.5:1` for small clock annotations,
  search bar text, engine menu, and suggestions), locks normal-state polarity across hover states, and records best-effort diagnostics when a
  split surface cannot meet the target.
- Wallpaper analysis cache keys include the image, viewport, overlay, readability settings, blur, solver version, and element geometry.
  [`js/modules/wallpaper-view.js`](js/modules/wallpaper-view.js) guards async image application and surface analysis with incrementing
  `wallpaperApplyToken` and `wallpaperSurfaceAnalysisToken` counters so stale work cannot overwrite newer wallpapers or resized viewports.
- [`scripts/validate-colors.js`](scripts/validate-colors.js) verifies the `@layer` architecture, removal of legacy unrestricted color inputs
  and unconsumed non-diagnostic CSS custom properties, all 6 light + 4 dark static palettes, light/dark panel, toast, and double focus ring
  contrast, light/dark/split/high-complexity wallpaper solvers, paired shared-color controls with hover polarity lock and zero-scrim
  diagnostics, and worst-case wallpaper flip clock contrast.

## Install

### Microsoft Edge

Edge users should install WillowTab directly from Microsoft Edge Add-ons:

[Install from Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/willowtab/ljkgjcbecpanckomdgebinggfhpkmmph)

### Google Chrome

Google Chrome users should install WillowTab directly from the Chrome Web Store:

[Install from Chrome Web Store](https://chromewebstore.google.com/detail/willowtab/gfigaeaddejhmnlkeppgccklahgepapm)

### Other Chromium Browsers

For other Chromium-based browsers, install manually from GitHub Releases:

[GitHub Releases](https://github.com/Un1quer23/WillowTab/releases/latest)

Download the generic `WillowTab-v*.zip` package from that release.

Manual installation steps:

1. Download the generic ZIP package.
2. Extract it to a local folder.
3. Open your browser's extension management page, such as `chrome://extensions`.
4. Enable Developer mode.
5. Click "Load unpacked" and select the extracted folder.

### Build Packages

This source builds `WillowTab-v2.0.0.zip` for Chromium-based browsers and `WillowTab-for-Chrome-v2.0.0.zip` for Chrome Web Store submission and review.

## Project Structure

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

The Chrome Web Store build lives in `chrome-store/`. Its policy-specific override files are `manifest.json`, `newtab.html`, `js/i18n.js`, and `README.md`.

## Privacy, Security, and Contributing

- [Privacy Policy](https://un1quer23.github.io/WillowTab/privacy-policy.html)
- [Security Policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## License

[GNU General Public License v3](LICENSE)

---

Think Different.
