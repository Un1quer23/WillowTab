const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const policy = require(path.join(root, 'js', 'wallpaper-policy.js'));
const color = require(path.join(root, 'js', 'color.js'));

function fakeFile(name, size, relativePath = '') {
  return { name, size, webkitRelativePath: relativePath };
}

function assertPolicyBoundaries() {
  const { LIMITS } = policy;
  assert.deepStrictEqual(LIMITS, {
    maxFileBytes: 50 * 1024 * 1024,
    maxBatchFiles: 300,
    maxBatchBytes: 1024 * 1024 * 1024,
    maxPixels: 64_000_000,
  });

  const maximumCount = Array.from({ length: LIMITS.maxBatchFiles }, (_, index) => fakeFile(`${index}.png`, 0));
  assert.strictEqual(policy.validateBatch(maximumCount).ok, true);
  assert.strictEqual(policy.validateBatch([...maximumCount, fakeFile('overflow.png', 0)]).reason, 'too_many_files');

  assert.strictEqual(policy.validateBatch([fakeFile('exact.bin', LIMITS.maxBatchBytes)]).ok, true);
  assert.strictEqual(policy.validateBatch([fakeFile('over.bin', LIMITS.maxBatchBytes + 1)]).reason, 'batch_too_large');
  assert.strictEqual(policy.validateFile(fakeFile('exact.png', LIMITS.maxFileBytes)).ok, true);
  assert.strictEqual(policy.validateFile(fakeFile('over.png', LIMITS.maxFileBytes + 1)).reason, 'file_too_large');
  assert.strictEqual(policy.validateFile(fakeFile('pixels.png', 1), 8000, 8000).ok, true);
  assert.strictEqual(policy.validateFile(fakeFile('pixels.png', 1), 8000, 8001).reason, 'image_too_large');

  const first = fakeFile('cover.jpg', 1, 'album-a/cover.jpg');
  const second = fakeFile('cover.jpg', 1, 'album-b/cover.jpg');
  assert.notStrictEqual(policy.getFileIdentity(first, 'folder'), policy.getFileIdentity(second, 'folder'));
  assert.strictEqual(
    policy.getFileIdentity(first, 'folder'),
    policy.getFileIdentity({ name: 'cover.jpg', sourcePath: 'ALBUM-A\\cover.jpg' }, 'folder'),
  );
}

function assertRuntimeWiring() {
  assert.deepStrictEqual(
    color.LIGHT_PRESETS.map((preset) => preset.id),
    ['sky-aero', 'aqua-mint', 'meadow-breeze', 'morning-pearl', 'iris-mist', 'sunlit-peach'],
    'Light preset order changed unexpectedly',
  );
  assert.deepStrictEqual(
    color.DARK_PRESETS.map((preset) => preset.id),
    ['midnight-aero', 'aurora-teal', 'twilight-iris', 'obsidian-glass'],
    'Dark preset order changed unexpectedly',
  );

  for (const prefix of ['', 'chrome-store/']) {
    const label = prefix || 'generic';
    const html = fs.readFileSync(path.join(root, prefix, 'newtab.html'), 'utf8');
    assert.match(html, /<link rel="icon" type="image\/png" sizes="16x16" href="icons\/icon16\.png">/);
    assert.match(html, /<link rel="icon" type="image\/png" sizes="48x48" href="icons\/icon48\.png">/);
    assert.doesNotMatch(html, /icons\/ntp(?:16|48|128)\.png/, `${label} newtab.html must not reference removed ntp*.png icons`);
    for (const removedIcon of ['icons/ntp16.png', 'icons/ntp48.png', 'icons/ntp128.png']) {
      assert.strictEqual(fs.existsSync(path.join(root, prefix, removedIcon)), false, `${label}/${removedIcon} must be removed`);
    }
    assert.match(html, /id="engine-dropdown"[^>]*aria-labelledby="engine-toggle"/, `${label} #engine-dropdown must bind aria-labelledby="engine-toggle"`);
    assert.match(html, /id="wallpaper-add-menu"[^>]*aria-labelledby="wallpaper-add-btn"/, `${label} #wallpaper-add-menu must bind aria-labelledby="wallpaper-add-btn"`);
    assert.match(html, /id="suggestions-dropdown"[^>]*data-i18n-aria="search\.suggestionsLabel"/, `${label} #suggestions-dropdown must bind data-i18n-aria="search.suggestionsLabel"`);
    assert.match(
      html,
      /id="settings-about-card"[\s\S]*?<a[^>]*id="about-privacy-link"[^>]*href="privacy-policy\.html"[^>]*target="_blank"[^>]*rel="noopener"[^>]*data-i18n="about\.privacyPolicyLink"/,
      `${label} #settings-about-card must expose an in-product link to privacy-policy.html`,
    );
    assert.match(html, /id="toast-region"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
    assert.match(html, /<head>[\s\S]*?<script src="js\/preferences\.js"><\/script>\s*<script src="js\/assets\.js"><\/script>\s*<script src="js\/clock-renderers\.js"><\/script>\s*<script src="js\/theme\.js"><\/script>\s*<link rel="stylesheet"/);
    assert.doesNotMatch(html.match(/<head>[\s\S]*?<\/head>/)[0], /js\/color\.js/, `${label} <head> must not block on color.js`);
    assert.match(html, /<script src="js\/i18n\.js"><\/script>\s*<script src="js\/color\.js"><\/script>\s*<script src="js\/wallpaper-policy\.js"><\/script>\s*<script src="js\/wallpaper-color\.js"><\/script>\s*<script type="module" src="js\/main\.js"><\/script>/);
    assert.match(html, /id="search-submit"[^>]*data-i18n-aria="search\.submit"[^>]*data-i18n-title="search\.submit"/);
    assert.match(html, /id="clock-section"[^>]*data-clock-style="sans"/);
    assert.match(html, /id="clock-stage"/);
    assert.match(html, /id="settings-panel"/);
    assert.match(html, /id="settings-nav"[^>]*role="tablist"/);
    for (const tab of ['appearance', 'wallpaper', 'clock', 'general']) {
      assert.match(html, new RegExp(`id="settings-tab-${tab}"[^>]*data-settings-tab="${tab}"`), `${label} missing settings tab ${tab}`);
      assert.match(html, new RegExp(`id="settings-pane-${tab}"`), `${label} missing settings pane ${tab}`);
    }
    assert.doesNotMatch(html, /id="settings-tab-about"/, `${label} #settings-tab-about must be merged into General`);
    assert.doesNotMatch(html, /id="settings-pane-about"/, `${label} #settings-pane-about must be merged into General`);
    assert.match(html, /id="settings-pane-general"[\s\S]*?id="settings-about-card"/, `${label} About card must live inside General pane`);
    assert.doesNotMatch(html, /id="theme-atmosphere-options"/, `${label} #theme-atmosphere-options must be removed`);
    assert.doesNotMatch(html, /id="glass-style-options"/, `${label} panel-level #glass-style-options must be removed`);
    assert.doesNotMatch(html, /id="radius-options"/, `${label} #radius-options must be removed`);
    assert.match(html, /id="search-glass-options"/);
    for (const style of ['crystal', 'classic', 'minimal']) {
      assert.match(html, new RegExp(`data-search-glass="${style}"`), `${label} missing search glass style ${style}`);
    }
    assert.match(html, /id="clock-seconds-toggle"/);
    assert.doesNotMatch(html, /id="clock-subtitle-mode-options"/, `${label} #clock-subtitle-mode-options must be removed`);
    assert.doesNotMatch(html, /id="greeting"/, `${label} #greeting subtitle must be removed`);
    assert.doesNotMatch(html, /id="wallpaper-readability-toggle"/, `${label} #wallpaper-readability-toggle must be removed (always active)`);
    assert.doesNotMatch(html, /id="wallpaper-surface-mode-options"/, `${label} #wallpaper-surface-mode-options must be removed (unified auto polarity)`);
    assert.match(html, /id="go-to-wallpaper-btn"/, `${label} missing #go-to-wallpaper-btn shortcut`);
    assert.match(html, /id="shadow-slider"[^>]*value="20"/, `${label} #shadow-slider default must be 20`);
    assert.match(html, /id="overlay-slider"[^>]*value="5"/, `${label} #overlay-slider default must be 5`);
    assert.match(
      html,
      /id="readability-slider"[^>]*min="0"[^>]*max="100"[^>]*value="100"[^>]*step="5"/,
      `${label} #readability-slider must exist with range 0-100, default 100, step 5`,
    );
    assert.match(html, /id="settings-pane-general"[\s\S]*?id="search-motto-mode-options"/, `${label} #search-motto-mode-options must live inside General pane`);
    assert.doesNotMatch(
      html.match(/id="settings-pane-clock"[\s\S]*?<section id="settings-pane-general"/)?.[0] || '',
      /id="search-motto-mode-options"/,
      `${label} Clock pane must not retain #search-motto-mode-options`,
    );
    assert.match(html, /id="onboarding-replay-btn"/);
    assert.match(html, /id="onboarding-backdrop"/);
    assert.match(html, /id="onboarding-card"/);
    assert.doesNotMatch(html, /id="onboarding-skip"/, `${label} #onboarding-skip must be removed`);
    assert.doesNotMatch(html, /id="onboarding-open-settings"/, `${label} #onboarding-open-settings shortcut must be removed`);
    assert.doesNotMatch(html, /id="onboarding-next"[^>]*data-i18n=/, `${label} #onboarding-next must not use data-i18n overwrite`);
    for (const style of ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial']) {
      assert.match(html, new RegExp(`data-clock-style="${style}"`), `${label} missing clock style ${style}`);
    }
    assert.match(html, /class="font-preview"[^>]*data-i18n="settings\.fontPreview"/, `${label} font preview must use data-i18n`);
    assert.doesNotMatch(html, /class="font-preview"[^>]*style=/, `${label} font preview must not hardcode inline font-family`);
    assert.doesNotMatch(html, /id="settings-btn"/, `${label} bottom #settings-btn footer must be removed`);
    assert.doesNotMatch(html, /id="about-panel"/, `${label} standalone #about-panel modal must be merged into settings`);
    assert.doesNotMatch(html, /id="btn-pos-options"/, `${label} #btn-pos-options must be removed`);
    assert.doesNotMatch(html, /id="settings-btn-position-options"/, `${label} #settings-btn-position-options must be removed`);
    assert.doesNotMatch(html, /id="settings-back"/, `${label} #settings-back secondary drawer button must be removed`);
    assert.doesNotMatch(html, /id="wallpaper-open-btn"|id="clock-open-btn"/, `${label} legacy secondary view buttons must be removed`);
    assert.doesNotMatch(html, /id="greeting-toggle"/, `${label} legacy #greeting-toggle must be removed`);
    assert.doesNotMatch(html, /id="search-motto"[^>]*data-i18n=/, `${label} #search-motto must not use data-i18n overwrite`);
    assert.match(html, /id="wallpaper-bing-tab"[^>]*class="wallpaper-tab active"/, `${label} Bing Daily must be the default active wallpaper sub-tab`);
    assert.match(html, /id="wallpaper-bing-panel"(?![^>]*\bhidden\b)/, `${label} #wallpaper-bing-panel must be visible by default`);
    assert.match(html, /id="bing-enable-toggle"/);
    assert.doesNotMatch(html, /id="bing-auto-daily-toggle"/, `${label} #bing-auto-daily-toggle must be removed (replaced by switch mode radios)`);
    assert.doesNotMatch(html, /id="wallpaper-rotation-options"/, `${label} shared #wallpaper-rotation-options must be split per source`);
    assert.match(html, /id="bing-switch-mode-options"[^>]*role="radiogroup"/, `${label} missing #bing-switch-mode-options`);
    assert.match(html, /id="local-switch-mode-options"[^>]*role="radiogroup"/, `${label} missing #local-switch-mode-options`);
    assert.match(html, /id="bing-auto-replenish-toggle"/, `${label} missing #bing-auto-replenish-toggle`);
    assert.doesNotMatch(html, /id="bing-auto-replenish-toggle"[^>]*\bchecked\b/, `${label} #bing-auto-replenish-toggle must default to unchecked`);
    assert.match(html, /id="bing-restore-today-btn"/, `${label} missing #bing-restore-today-btn`);
    assert.match(html, /id="bing-use-source-btn"/, `${label} missing #bing-use-source-btn`);
    assert.match(html, /id="local-use-source-btn"/, `${label} missing #local-use-source-btn`);
    assert.match(html, /id="bing-cache-notice"/, `${label} missing #bing-cache-notice`);
    assert.doesNotMatch(html, /id="bing-attribution-toggle"[^>]*\bchecked\b/, `${label} #bing-attribution-toggle must default to unchecked`);
    assert.doesNotMatch(html, /id="bing-enable-btn"/, `${label} duplicate #bing-enable-btn must be removed`);
    assert.match(html, /id="wallpaper-attribution"/);
    assert.match(html, /id="wallpaper-attribution-link"[^>]*rel="noopener noreferrer"/);
    assert.match(html, /id="color-presets"[^>]*role="radiogroup"/);

    const assets = fs.readFileSync(path.join(root, prefix, 'js', 'assets.js'), 'utf8');
    assert.match(assets, /const DB_VERSION = 3;/);
    assert.match(assets, /if \(!db\.objectStoreNames\.contains\(LIBRARY\)\) db\.createObjectStore\(LIBRARY\);/);
    assert.match(assets, /if \(!db\.objectStoreNames\.contains\(THUMBNAILS\)\) db\.createObjectStore\(THUMBNAILS\);/);
    assert.match(assets, /if \(!db\.objectStoreNames\.contains\(ONLINE_WALLPAPERS\)\)/);
    assert.doesNotMatch(html, /type="color"|custom-color-hue|custom-color-hex|custom-color-error/);

    for (const removed of ['js/clock.js', 'js/search.js', 'js/settings.js']) {
      assert.strictEqual(fs.existsSync(path.join(root, prefix, removed)), false, `${label}/${removed} should be removed`);
    }

    const search = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'search.js'), 'utf8');
    assert.match(search, /requestId === suggestionRequestId/);
    assert.match(search, /ENGINES\[activeIndex\]\.id === engineId/);
    assert.match(search, /if \(!isCurrentRequest\(\)\) return;/);
    assert.match(search, /error\.name !== 'AbortError' && isCurrentRequest\(\)/);
    assert.match(search, /value === undefined \? !isChromeStore : value === true/);
    assert.match(search, /hasPermission\(\[suggestionOrigin\(engine\)\]\)/);
    assert.match(search, /onRemoved\?\.addListener\(refreshAvailability\)/);
    assert.match(search, /addEventListener\('compositionend'/);
    assert.match(search, /data-action="settings"|'settings'/);
    assert.doesNotMatch(search, /settingsBtnPosition/);
    assert.match(search, /addEventListener\('storage'/);
    assert.match(search, /suggestionsEl\.addEventListener\('mousedown', \(event\) => \{\s*event\.preventDefault\(\);/);
    assert.match(search, /search\.toggleEngineCurrent/);
    assert.match(search, /isZh \? '浏览器默认' : 'Browser Default'/, `${label} search.js must use locale-aware fallback for engine.default`);

    const theme = fs.readFileSync(path.join(root, prefix, 'js', 'theme.js'), 'utf8');
    assert.match(theme, /const DEFAULT_LIGHT_PALETTE = 'sky-aero'/);
    assert.match(theme, /const DEFAULT_DARK_PALETTE = 'midnight-aero'/);
    assert.match(theme, /const DEFAULT_SEARCH_GLASS_STYLE = 'minimal'/);
    assert.match(theme, /wallpaperAssets\?\.readStartupLibrary\(\)/);

    const preferencesSource = fs.readFileSync(path.join(root, prefix, 'js', 'preferences.js'), 'utf8');
    assert.match(preferencesSource, /const READABILITY_STEP = 5;/);
    assert.match(preferencesSource, /'readabilityStrength'/, `${label} js/preferences.js must persist readabilityStrength`);
    assert.match(theme, /setSearchGlassStyle\(/);
    assert.doesNotMatch(theme, /setThemeAtmosphere|setGlassStyle|setSettingsButtonPosition|defaultRadius|--radius-ui/);
    assert.match(theme, /syncPalette\(/);
    assert.match(theme, /addEventListener\('storage'/);
    assert.match(theme, /html\.dataset\.font\s*=/);
    assert.doesNotMatch(theme, /SimSun|NSimSun|FangSong|STSong/, `${label} theme.js font stacks must avoid thin/bitmap CJK Songti fallbacks`);
    assert.doesNotMatch(theme, /applySolidPalette/);
    assert.doesNotMatch(theme, /DOT_GLYPHS|ANALOG_NUMERAL_SPECS/, `${label} theme.js must delegate clock rendering to shared js/clock-renderers.js`);
    const sharedClockRenderers = fs.readFileSync(path.join(root, prefix, 'js', 'clock-renderers.js'), 'utf8');
    assert.match(sharedClockRenderers, /window\.__willowClockRenderers\s*=\s*api;/, `${label} js/clock-renderers.js must expose window.__willowClockRenderers`);
    const moduleClockRenderers = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'clock-renderers.js'), 'utf8');
    assert.match(moduleClockRenderers, /window\.__willowClockRenderers/, `${label} js/modules/clock-renderers.js must re-export from window.__willowClockRenderers`);
    assert.doesNotMatch(moduleClockRenderers, /DOT_GLYPHS|ANALOG_NUMERAL_SPECS/, `${label} js/modules/clock-renderers.js must remain a thin re-export wrapper`);

    const wallpaperView = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'wallpaper-view.js'), 'utf8');
    assert.match(wallpaperView, /isSafeImageDataUrl/);
    assert.match(wallpaperView, /url\("\$\{cssUrl\}"\)/);
    assert.match(wallpaperView, /MAX_CSS_WALLPAPER_VAR_CHARS/);
    assert.match(wallpaperView, /image:\s*activeWallpaperImage/);

    const gallery = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'wallpaper-gallery.js'), 'utf8');
    assert.match(gallery, /wallpaperAssets\.getCachedThumbnail\(/);
    assert.match(gallery, /focusWhenAvailable\(/);
    assert.match(gallery, /sourcePath: wallpaperPolicy\.getImportPath/);
    assert.doesNotMatch(gallery, /wallpaper-summary|updateWallpaperSummary/, `${label} wallpaper-gallery must not retain dead #wallpaper-summary code`);

    const clockSettingsSrc = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'clock-settings.js'), 'utf8');
    assert.doesNotMatch(clockSettingsSrc, /clock-summary/, `${label} clock-settings must not retain dead #clock-summary query`);
    const themePickerSrc = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'theme-picker.js'), 'utf8');
    assert.doesNotMatch(themePickerSrc, /wallpaper-section/, `${label} theme-picker must not retain dead #wallpaper-section query`);
    const toastSrc = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'toast.js'), 'utf8');
    assert.match(toastSrc, /region\.addEventListener\('transitionend'/, `${label} toast.js must clear residual text after fade-out transition`);
    const cssSrc = fs.readFileSync(path.join(root, prefix, 'css', 'style.css'), 'utf8');
    assert.match(cssSrc, /\.toast\s*\{[^}]*visibility:\s*hidden;/, `${label} .toast must default to visibility: hidden`);
    assert.match(cssSrc, /\.toast\.visible\s*\{[^}]*visibility:\s*visible;/, `${label} .toast.visible must set visibility: visible`);

    const settingsPanel = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'settings-panel.js'), 'utf8');
    assert.match(settingsPanel, /wallpaperAssets\.initialize\(/);
    assert.match(settingsPanel, /preferences\.write\(field, value\)/);
    assert.doesNotMatch(settingsPanel, /clockSubtitleMode|showGreeting/, `${label} settings-panel must not retain removed clock subtitle state`);
    assert.match(settingsPanel, /setSettingsCategory/);
    assert.match(settingsPanel, /onboarding-replay-btn/);
    assert.match(
      settingsPanel,
      /function flushSettings\([\s\S]*?showToast\(t\('error\.settingsSaveFailed'\),\s*\{\s*isError:\s*true\s*\}\)/,
      `${label} settings-panel flushSettings must pass { isError: true } on save error`,
    );
    assert.doesNotMatch(settingsPanel, /reconcileWallpaperStorage|serializeSettings|fontOptions\.innerHTML|clock-open-btn|radiusOptions|applyRadius/);

    const wallpaperBing = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'wallpaper-bing.js'), 'utf8');
    assert.doesNotMatch(wallpaperBing, /bingEnableBtn|bing-enable-btn/, `${label} wallpaper-bing must not reference removed #bing-enable-btn`);

    const i18nSource = fs.readFileSync(path.join(root, prefix, 'js', 'i18n.js'), 'utf8');
    assert.match(i18nSource, /\blist\s*\(\s*key\s*\)/, `${label} js/i18n.js must expose list(key)`);
    for (const removedKey of ['settings.back', 'settings.background', 'settings.clockSettings', 'about.close']) {
      assert(!i18nSource.includes(`'${removedKey}'`), `${label} js/i18n.js must not retain deprecated key ${removedKey}`);
    }
    for (const requiredKey of ['search.suggestionsLabel', 'about.privacyPolicy', 'about.privacyPolicyLink']) {
      assert(i18nSource.includes(`'${requiredKey}'`), `${label} js/i18n.js missing required key ${requiredKey}`);
    }
  }
}

function assertPrivacyDisclosure() {
  for (const prefix of ['', 'chrome-store/']) {
    const label = prefix || 'generic';
    const privacy = fs.readFileSync(path.join(root, prefix, 'privacy-policy.html'), 'utf8');
    const html = fs.readFileSync(path.join(root, prefix, 'newtab.html'), 'utf8');
    const i18n = fs.readFileSync(path.join(root, prefix, 'js', 'i18n.js'), 'utf8');

    assert.match(privacy, /datetime="2026-12-23"/, `${label} privacy date is stale`);
    assert.match(privacy, /privacy\.section3_2/, `${label} privacy policy omits Bing wallpaper section`);
    assert.match(privacy, /仅必应当前选中的一张图片例外/, `${label} privacy policy omits Bing 14-day active-selection exemption`);
    assert.match(privacy, /改选其他图片或关闭必应壁纸后该例外解除/, `${label} privacy policy omits exemption removal disclosure`);
    assert.match(privacy, /未缓存完的当期壁纸图片会在后续打开可见新标签页时继续补齐/, `${label} privacy policy omits Bing resume-caching disclosure`);
    assert.match(privacy, /privacy\.section4\.li3/, `${label} privacy policy omits the search permission`);
    assert.match(privacy, /privacy\.section5\.limitedUse/, `${label} privacy policy omits Limited Use disclosure element`);
    assert.match(privacy, /Chrome Web Store User Data Policy[\s\S]*Limited Use/, `${label} privacy policy omits Chrome Web Store Limited Use compliance text`);
    assert.match(privacy, /prefers-color-scheme:\s*dark/, `${label} privacy policy lacks dark mode styling`);
    assert.match(privacy, /搜索联想开关/, `${label} privacy policy omits the local suggestions setting`);
    assert.match(privacy, /IP 地址和浏览器请求头/, `${label} privacy policy omits routine network information`);
    assert.doesNotMatch(privacy, /不收集、不存储、不传输|不存在服务器端数据泄露的风险/);

    assert.match(html, /settings\.suggestionsDesc">开启后，输入的关键词会发送到当前选择的搜索引擎/);
    assert.match(i18n, /'privacy\.section3_2\.title':/);
    assert.match(i18n, /'privacy\.section4\.li3':/);
    assert.match(i18n, /'privacy\.section5\.limitedUse':/);
    assert.match(i18n, /December 23, 2026/);
    assert.match(i18n, /single exception for the currently selected Bing image/);
    assert.match(i18n, /resuming caching any remaining images from the current feed on subsequent visible new tab opens/);
    assert.match(
      i18n,
      /WillowTab handles information strictly to provide its single-purpose new tab functionality and adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements\./,
      `${label} i18n missing explicit English CWS Limited Use compliance sentence`,
    );
    assert.match(i18n, /www\.bing\.com/);
    assert.match(i18n, /such as an IP address and browser request headers/);
    assert.doesNotMatch(i18n, /completely offline|no risk of server-side data breaches/);
  }

  const genericManifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(root, 'chrome-store', 'manifest.json'), 'utf8'));
  assert.strictEqual(genericManifest.permissions?.includes('search') || false, false);
  assert.strictEqual(chromeManifest.permissions?.includes('search'), true);
}

function runLegacyMigration(settingsInput) {
  const source = fs.readFileSync(path.join(root, 'js', 'modules', 'theme-picker.js'), 'utf8')
    .replace(/^import .*?;\r?\n/gm, '')
    .replace(/\bexport\s+/g, '');
  const savedFields = [];
  const sandbox = {
    settings: { ...settingsInput },
    window: {
      __willowColor: color,
      __theme: {
        defaultLightPalette: 'sky-aero',
        lightPalettes: color.LIGHT_PRESETS.map((preset) => preset.id),
      },
    },
    document: { documentElement: { getAttribute() { return 'light'; } } },
    saveField(field) { savedFields.push(field); },
    notice: null,
  };
  vm.runInNewContext(
    `${source}\nnotice = migrateLegacyPalette(settings, saveField);`,
    sandbox,
    { filename: 'legacy-palette-migration.js' },
  );
  return JSON.parse(JSON.stringify({
    lightPalette: sandbox.settings.lightPalette,
    savedFields,
    notice: sandbox.notice,
  }));
}

function assertLegacyPaletteMigration() {
  assert.deepStrictEqual(color.findNearestLightPalette('#CFDCE8'), { id: 'sky-aero', exact: true });
  assert.deepStrictEqual(color.findNearestLightPalette('#B8E2FB'), { id: 'sky-aero', exact: true });
  assert.deepStrictEqual(color.findNearestLightPalette('#BFBB98'), { id: 'meadow-breeze', exact: true });
  assert.deepStrictEqual(color.findNearestLightPalette('#E7E1D3'), { id: 'morning-pearl', exact: true });
  const blueMatch = color.findNearestLightPalette('#5577AA');
  assert(blueMatch && color.LIGHT_PRESETS.some((preset) => preset.id === blueMatch.id) && blueMatch.exact === false);
  const beigeMatch = color.findNearestLightPalette('#F5F5DC');
  assert(beigeMatch && color.LIGHT_PRESETS.some((preset) => preset.id === beigeMatch.id) && beigeMatch.exact === false);
  const blackMatch = color.findNearestLightPalette('#000000');
  assert(color.LIGHT_PRESETS.some((preset) => preset.id === blackMatch.id) && blackMatch.exact === false);
  for (const invalid of ['not-a-color', 42, null]) {
    assert.strictEqual(color.findNearestLightPalette(invalid), null);
  }

  // Already migrated Aero settings should stay untouched.
  assert.deepStrictEqual(runLegacyMigration({ lightPalette: 'aqua-mint', bgColor: '#5577AA' }), {
    lightPalette: 'aqua-mint',
    savedFields: [],
    notice: '',
  });

  // Phase 1 palette ID maps silently to its Aero equivalent.
  assert.deepStrictEqual(runLegacyMigration({ lightPalette: 'sage', bgColor: '#5577AA' }), {
    lightPalette: 'meadow-breeze',
    savedFields: ['lightPalette'],
    notice: '',
  });
  assert.deepStrictEqual(runLegacyMigration({ lightPalette: 'warm-oat' }), {
    lightPalette: 'morning-pearl',
    savedFields: ['lightPalette'],
    notice: '',
  });

  // Exact new, Phase 4.0, & Phase 1 preset HEX values migrate silently.
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '#CFDCE8' }), {
    lightPalette: 'sky-aero',
    savedFields: ['lightPalette'],
    notice: '',
  });
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '#B8E2FB' }), {
    lightPalette: 'sky-aero',
    savedFields: ['lightPalette'],
    notice: '',
  });
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '#E7E1D3' }), {
    lightPalette: 'morning-pearl',
    savedFields: ['lightPalette'],
    notice: '',
  });

  // Custom HEX migrates to nearest OKLCH Morandi light palette with one-time notice.
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '#5577AA' }), {
    lightPalette: blueMatch.id,
    savedFields: ['lightPalette'],
    notice: { key: 'notice.paletteMigrated', paletteId: blueMatch.id },
  });

  // Invalid legacy value resets to default sky-aero palette.
  for (const invalid of ['not-a-color', 42, null]) {
    assert.deepStrictEqual(runLegacyMigration({ bgColor: invalid }), {
      lightPalette: 'sky-aero',
      savedFields: ['lightPalette'],
      notice: 'notice.paletteReset',
    });
  }

  // Empty/unset legacy value silently defaults to sky-aero.
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '' }), {
    lightPalette: 'sky-aero',
    savedFields: ['lightPalette'],
    notice: '',
  });
  assert.deepStrictEqual(runLegacyMigration({}), {
    lightPalette: 'sky-aero',
    savedFields: [],
    notice: '',
  });
}

function createMockElement(tagName, { id = '', className = '' } = {}) {
  const classes = new Set(className ? className.split(/\s+/).filter(Boolean) : []);
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    className,
    dataset: {},
    attributes: {},
    children: [],
    listeners: {},
    hidden: false,
    dateTime: '',
    offsetWidth: 0,
    _text: '',
    get textContent() {
      if (this.children.length > 0) {
        return this.children.filter((c) => !c.hidden).map((c) => c.textContent).join('');
      }
      return this._text;
    },
    set textContent(value) {
      this.children = [];
      this._text = String(value ?? '');
    },
    classList: {
      add(...names) { names.forEach((n) => classes.add(n)); el.className = Array.from(classes).join(' '); },
      remove(...names) { names.forEach((n) => classes.delete(n)); el.className = Array.from(classes).join(' '); },
      toggle(name, force) {
        const shouldAdd = force === undefined ? !classes.has(name) : Boolean(force);
        if (shouldAdd) classes.add(name);
        else classes.delete(name);
        el.className = Array.from(classes).join(' ');
        return shouldAdd;
      },
      contains(name) { return classes.has(name); },
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'class') {
        classes.clear();
        String(value).split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
        this.className = String(value);
      }
    },
    removeAttribute(name) { delete this.attributes[name]; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    addEventListener(type, listener) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(listener);
    },
    removeEventListener(type, listener) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter((fn) => fn !== listener);
    },
    prepend(node) { this.children.unshift(node); node.parentNode = this; },
    appendChild(node) { this.append(node); return node; },
    append(...nodes) {
      nodes.forEach((node) => {
        if (node.parentNode) node.remove();
        this.children.push(node);
        node.parentNode = this;
      });
    },
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    },
    querySelector(selector) {
      if (selector === '#time') {
        if (this.id === 'time') return this;
        for (const child of this.children) {
          const found = child.querySelector(selector);
          if (found) return found;
        }
      }
      return null;
    },
  };
  return el;
}

function countByClass(node, className) {
  let count = String(node.className || '').split(/\s+/).includes(className) ? 1 : 0;
  for (const child of node.children || []) {
    count += countByClass(child, className);
  }
  return count;
}

function rawDomTextContent(node) {
  if (!node) return '';
  if (node.children && node.children.length > 0) {
    return node.children.map((child) => rawDomTextContent(child)).join('');
  }
  return node._text || '';
}

function assertMinuteClock() {
  const sharedRenderersSource = fs.readFileSync(path.join(root, 'js', 'clock-renderers.js'), 'utf8');
  const moduleRenderersSource = fs.readFileSync(path.join(root, 'js', 'modules', 'clock-renderers.js'), 'utf8')
    .replace(/\bexport\s+const\b/g, 'var')
    .replace(/\bexport\s+(?=function\b)/g, '');
  const clockSource = fs.readFileSync(path.join(root, 'js', 'modules', 'clock.js'), 'utf8')
    .replace(/^import\s+[\s\S]*?;\r?\n/gm, '')
    .replace(/\bexport\s+(?=(const|function)\b)/g, '');
  assert.doesNotMatch(clockSource, /setInterval\s*\(/);

  const scheduled = [];
  const cleared = [];
  const listeners = {};
  let now = new Date(2026, 0, 1, 8, 59, 0).getTime();
  const prefs = {};

  const timeEl = createMockElement('time', { id: 'time', className: 'time-display' });
  const stageEl = createMockElement('div', { id: 'clock-stage', className: 'clock-stage' });
  stageEl.append(timeEl);
  const sectionEl = createMockElement('header', { id: 'clock-section', className: 'clock-section' });
  sectionEl.append(stageEl);

  const elements = {
    'clock-section': sectionEl,
    'clock-stage': stageEl,
    time: timeEl,
  };
  const i18n = { lang: 'zh-CN', t(key) { return key; } };
  const sandbox = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    document: {
      hidden: false,
      documentElement: { dataset: {}, lang: 'zh-CN' },
      getElementById(id) { return elements[id] || null; },
      createElement(tag) { return createMockElement(tag); },
      createElementNS(_ns, tag) { return createMockElement(tag); },
      addEventListener(type, listener) { listeners[`document:${type}`] = listener; },
    },
    window: {
      matchMedia() { return { matches: false }; },
      __i18n: i18n,
      __willowPreferences: {
        readEntry(key) { return { value: prefs[key] }; },
        subscribe(listener) { listeners.preferences = listener; },
      },
      addEventListener(type, listener) { listeners[`window:${type}`] = listener; },
    },
    setTimeout(callback, delay) {
      scheduled.push({ callback, delay });
      return scheduled.length;
    },
    clearTimeout(timer) { cleared.push(timer); },
  };
  vm.runInNewContext(sharedRenderersSource, sandbox, { filename: 'js/clock-renderers.js' });
  assert.strictEqual(Object.isFrozen(sandbox.window.__willowClockRenderers), true, 'window.__willowClockRenderers must be frozen');
  assert.strictEqual(Object.isFrozen(sandbox.window.__willowClockRenderers.CLOCK_STYLES), true, 'CLOCK_STYLES must be frozen');
  const clockApi = vm.runInNewContext(
    `${moduleRenderersSource}\n${clockSource}\nconst __clockApi = initClock(); __clockApi;`,
    sandbox,
    { filename: 'js/modules/clock.js' },
  );

  // Minute alignment & visibility/BFCache lifecycle
  assert.strictEqual(scheduled.length, 1);
  assert(scheduled[0].delay > 0 && scheduled[0].delay <= 60025);
  assert.strictEqual(timeEl.textContent, '08:59');
  assert.strictEqual(timeEl.dateTime, '08:59');
  assert.strictEqual(typeof listeners['document:visibilitychange'], 'function');
  assert.strictEqual(typeof listeners['window:pagehide'], 'function');

  sandbox.document.hidden = true;
  listeners['document:visibilitychange']();
  assert.strictEqual(scheduled.length, 1);
  assert(cleared.length > 0);

  sandbox.document.hidden = false;
  listeners['document:visibilitychange']();
  assert.strictEqual(scheduled.length, 2);
  assert.match(timeEl.textContent, /^\d{2}:\d{2}$/);

  now += 60000;
  scheduled.at(-1).callback();
  assert.strictEqual(timeEl.textContent, '09:00');
  assert.strictEqual(timeEl.dateTime, '09:00');

  const clearsBeforePageHide = cleared.length;
  listeners['window:pagehide']();
  assert.strictEqual(cleared.length, clearsBeforePageHide + 1);

  const scheduledBeforePageShow = scheduled.length;
  listeners['window:pageshow']({ persisted: false });
  assert.strictEqual(scheduled.length, scheduledBeforePageShow);
  listeners['window:pageshow']({ persisted: true });
  assert.strictEqual(scheduled.length, scheduledBeforePageShow + 1);

  // 12h formatting & seconds scheduling
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(sandbox.formatClockParts(new Date(2026, 0, 1, 0, 5, 0), { clockFormat: '12h', showSeconds: false }))),
    {
      hours24: 0,
      minutes: 5,
      seconds: 0,
      hoursStr: '12',
      minutesStr: '05',
      secondsStr: '00',
      period: 'AM',
      text: '12:05',
      dateTime: '00:05',
    },
  );
  assert.strictEqual(
    sandbox.formatClockParts(new Date(2026, 0, 1, 12, 30, 0), { clockFormat: '12h', showSeconds: false }).period,
    'PM',
  );
  const afternoon12h = sandbox.formatClockParts(new Date(2026, 0, 1, 15, 8, 9), { clockFormat: '12h', showSeconds: true });
  assert.strictEqual(afternoon12h.text, '03:08:09');
  assert.strictEqual(afternoon12h.period, 'PM');
  assert.strictEqual(afternoon12h.dateTime, '15:08:09');

  prefs.showSeconds = true;
  listeners.preferences('showSeconds');
  assert(scheduled.at(-1).delay > 0 && scheduled.at(-1).delay <= 1015, 'showSeconds=true must schedule 1s ticks');
  assert.strictEqual(timeEl.dateTime, '09:00:00');
  prefs.showSeconds = false;
  listeners.preferences('showSeconds');
  assert(scheduled.at(-1).delay > 1015 && scheduled.at(-1).delay <= 60025, 'showSeconds=false must restore minute alignment');

  // All 9 render styles preserve #time and render expected structure
  prefs.clockFormat = '12h';
  for (const style of ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial']) {
    prefs.showSeconds = false;
    prefs.clockStyle = style;
    listeners.preferences('clockStyle');
    assert.strictEqual(sectionEl.dataset.clockStyle, style);
    assert.strictEqual(sandbox.document.documentElement.dataset.clockStyle, style);
    const isTextClock = ['mono', 'serif', 'sans'].includes(style);
    assert.strictEqual(timeEl.getAttribute('aria-label'), isTextClock ? '09:00 AM' : null);
    assert(stageEl.querySelector('#time') === timeEl, `${style} must preserve #time inside #clock-stage`);
  }
  assert.strictEqual(countByClass(stageEl, 'clock-editorial-hours'), 1);
  assert.strictEqual(countByClass(stageEl, 'clock-editorial-divider'), 1);
  prefs.showSeconds = true;
  listeners.preferences('showSeconds');
  assert.strictEqual(countByClass(stageEl, 'clock-editorial-seconds'), 1);

  prefs.clockStyle = 'dotmatrix';
  prefs.showSeconds = false;
  listeners.preferences('clockStyle');
  assert.strictEqual(countByClass(stageEl, 'clock-dotmatrix-svg'), 1);
  assert.strictEqual(countByClass(stageEl, 'clock-dotmatrix-digit'), 4);
  assert.strictEqual(countByClass(stageEl, 'clock-dot'), 4 * 35 + 2);
  prefs.showSeconds = true;
  listeners.preferences('showSeconds');
  assert.strictEqual(countByClass(stageEl, 'clock-dotmatrix-digit'), 6);
  assert.strictEqual(countByClass(stageEl, 'clock-dot'), 6 * 35 + 2);

  prefs.clockStyle = 'swiss';
  prefs.showSeconds = false;
  listeners.preferences('clockStyle');
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-svg'), 1);
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-tick'), 0);
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-num'), 12);
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-num--quarter'), 4);
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-hand-halo'), 2);
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-second-group'), 0);
  prefs.showSeconds = true;
  listeners.preferences('showSeconds');
  assert.strictEqual(countByClass(stageEl, 'clock-swiss-second-group'), 1);

  prefs.clockStyle = 'flip';
  prefs.showSeconds = false;
  listeners.preferences('clockStyle');
  assert.strictEqual(countByClass(stageEl, 'clock-flip-card'), 4);
  assert.strictEqual(countByClass(stageEl, 'clock-flip-flap-top'), 4);
  assert.strictEqual(countByClass(stageEl, 'clock-flip-flap-bottom'), 4);
  assert.strictEqual(countByClass(stageEl, 'clock-flip-group--seconds'), 0);
  prefs.showSeconds = true;
  listeners.preferences('showSeconds');
  assert.strictEqual(countByClass(stageEl, 'clock-flip-card'), 6);
  assert.strictEqual(countByClass(stageEl, 'clock-flip-flap-top'), 6);
  assert.strictEqual(countByClass(stageEl, 'clock-flip-flap-bottom'), 6);
  assert.strictEqual(countByClass(stageEl, 'clock-flip-group--seconds'), 1);

  // Structured text clocks must never leave a trailing colon in raw DOM textContent when showSeconds=false
  prefs.clockFormat = '24h';
  for (const textStyle of ['sans', 'mono', 'serif']) {
    prefs.clockStyle = textStyle;
    prefs.showSeconds = true;
    listeners.preferences('showSeconds');
    assert.strictEqual(rawDomTextContent(timeEl), '09:00:00', `${textStyle} with seconds raw text mismatch`);
    prefs.showSeconds = false;
    listeners.preferences('showSeconds');
    assert.strictEqual(rawDomTextContent(timeEl), '09:00', `${textStyle} without seconds must not leave trailing colon`);
  }

  // clockSize updates must be observed by initClock()
  const scheduledBeforeSize = scheduled.length;
  prefs.clockSize = 'compact';
  listeners.preferences('clockSize');
  assert.strictEqual(scheduled.length, scheduledBeforeSize + 1, 'clockSize preference must refresh clock schedule');

  // Analog oversized interlocking numeral dial structure (12 geometric numerals, tapered minute hand, accent pivot)
  prefs.clockStyle = 'analog';
  prefs.showSeconds = true;
  listeners.preferences('clockStyle');
  assert.strictEqual(countByClass(stageEl, 'clock-analog-tick'), 0);
  assert.strictEqual(countByClass(stageEl, 'clock-analog-face'), 1);
  assert.strictEqual(countByClass(stageEl, 'clock-analog-numerals'), 1);
  assert.strictEqual(countByClass(stageEl, 'clock-analog-num'), 12);
  assert.strictEqual(countByClass(stageEl, 'clock-analog-hand--minute'), 1);
  assert.strictEqual(countByClass(stageEl, 'clock-analog-pivot'), 1);
}

function serializeMockNode(node) {
  if (!node) return null;
  return {
    tag: node.tagName,
    id: node.id || '',
    className: node.className || '',
    hidden: Boolean(node.hidden),
    dateTime: node.dateTime || '',
    dataset: Object.fromEntries(Object.entries(node.dataset || {}).sort()),
    attributes: Object.fromEntries(Object.entries(node.attributes || {}).sort()),
    text: node.children && node.children.length > 0 ? '' : (node._text || ''),
    children: (node.children || []).map(serializeMockNode),
  };
}

function assertClockSizeAndStartupHydration() {
  const prefsSource = fs.readFileSync(path.join(root, 'js', 'preferences.js'), 'utf8');
  assert.match(prefsSource, /'clockSize'/, 'js/preferences.js must persist clockSize');

  const sharedRenderersSource = fs.readFileSync(path.join(root, 'js', 'clock-renderers.js'), 'utf8');
  const themeSource = fs.readFileSync(path.join(root, 'js', 'theme.js'), 'utf8');
  const moduleRenderersSource = fs.readFileSync(path.join(root, 'js', 'modules', 'clock-renderers.js'), 'utf8')
    .replace(/\bexport\s+const\b/g, 'var')
    .replace(/\bexport\s+(?=function\b)/g, '');

  const fixedNow = new Date(2026, 0, 1, 15, 8, 9).getTime();
  const allStyles = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial'];
  const sizes = ['compact', 'normal', 'large'];
  let combinationCount = 0;

  // Exhaustively verify all 36 combinations (9 styles x 2 formats x 2 showSeconds):
  // identical DOM serialization between <head> theme.js pre-hydration and runtime renderClockInto, plus zero-rebuild adoption.
  for (const style of allStyles) {
    for (const fmt of ['24h', '12h']) {
      for (const sec of [false, true]) {
        const size = sizes[combinationCount % sizes.length];
        combinationCount += 1;

        const createClockSandbox = () => {
          const htmlEl = createMockElement('html');
          htmlEl.style = { setProperty() {}, removeProperty() {} };
          const timeEl = createMockElement('time', { id: 'time', className: 'time-display' });
          const stageEl = createMockElement('div', { id: 'clock-stage', className: 'clock-stage' });
          stageEl.append(timeEl);
          const sectionEl = createMockElement('header', { id: 'clock-section', className: 'clock-section' });
          sectionEl.append(stageEl);
          const els = { 'clock-section': sectionEl, 'clock-stage': stageEl, time: timeEl };
          const sandbox = {
            Date: class extends Date {
              constructor(...args) { super(...(args.length ? args : [fixedNow])); }
              static now() { return fixedNow; }
            },
            Math,
            JSON,
            Number,
            String,
            Object,
            Array,
            Set,
            setTimeout,
            clearTimeout,
            localStorage: { getItem() { return null; }, setItem() {} },
            document: {
              documentElement: htmlEl,
              getElementById(id) { return els[id] || null; },
              createElement(tag) { return createMockElement(tag); },
              createElementNS(_ns, tag) { return createMockElement(tag); },
              addEventListener() {},
            },
            window: {
              matchMedia() { return { matches: false, addEventListener() {} }; },
              addEventListener() {},
              __willowPreferences: {
                read() {
                  return { clockStyle: style, clockSize: size, clockFormat: fmt, showSeconds: sec };
                },
                readEntry(key) {
                  return { value: key === 'clockSize' ? size : undefined };
                },
                subscribe() {},
              },
              __wallpaperAssets: { readStartupLibrary() { return {}; } },
            },
          };
          sandbox.window.document = sandbox.document;
          vm.runInNewContext(sharedRenderersSource, sandbox, { filename: 'js/clock-renderers.js' });
          return { sandbox, htmlEl, timeEl, stageEl };
        };

        // 1) Pre-hydrate via <head> theme.js
        const pre = createClockSandbox();
        vm.runInNewContext(themeSource, pre.sandbox, { filename: 'js/theme.js' });
        assert.deepStrictEqual(Array.from(pre.sandbox.window.__theme.clockSizes), ['compact', 'normal', 'large']);
        assert.strictEqual(pre.sandbox.window.__theme.defaultClockSize, 'normal');
        assert.strictEqual(pre.htmlEl.dataset.clockSize, size);
        assert.strictEqual(pre.stageEl._clockRenderState.schemaVersion, 2);
        const preSerialized = JSON.stringify(serializeMockNode(pre.stageEl));

        // 2) Render fresh via thin ESM wrapper (simulating runtime without pre-hydration)
        const fresh = createClockSandbox();
        vm.runInNewContext(moduleRenderersSource, fresh.sandbox, { filename: 'js/modules/clock-renderers.js' });
        const freshParts = fresh.sandbox.formatClockParts(new Date(fixedNow), { clockFormat: fmt, showSeconds: sec });
        fresh.sandbox.renderClockInto(fresh.stageEl, freshParts, { clockStyle: style, showSeconds: sec, instant: true });
        const freshSerialized = JSON.stringify(serializeMockNode(fresh.stageEl));
        assert.strictEqual(
          preSerialized,
          freshSerialized,
          `Pre-hydrated and runtime DOM mismatch for ${style}/${fmt}/sec=${sec}`,
        );

        // 3) Adopt pre-hydrated DOM without rebuilding nodes
        const isTextClock = ['mono', 'serif', 'sans', 'stacked', 'editorial'].includes(style);
        const preNode = isTextClock ? pre.timeEl.children[0] : pre.stageEl.children[pre.stageEl.children.length - 1];
        vm.runInNewContext(moduleRenderersSource, pre.sandbox, { filename: 'js/modules/clock-renderers.js' });
        const adoptParts = pre.sandbox.formatClockParts(new Date(fixedNow), { clockFormat: fmt, showSeconds: sec });
        pre.sandbox.renderClockInto(pre.stageEl, adoptParts, { clockStyle: style, showSeconds: sec, instant: true });
        const postNode = isTextClock ? pre.timeEl.children[0] : pre.stageEl.children[pre.stageEl.children.length - 1];
        assert.strictEqual(postNode, preNode, `Startup pre-hydrated ${style}/${fmt}/sec=${sec} DOM must be adopted without rebuild`);

        if (style === 'sans' && !sec && fmt === '24h') {
          assert.strictEqual(rawDomTextContent(pre.timeEl), '15:08', 'Pre-hydrated sans clock without seconds must have clean raw textContent');
        }
        if (style === 'dotmatrix') {
          const firstDot = pre.stageEl.children[1].children[0].children[0].children[0];
          assert.strictEqual(firstDot.getAttribute('r'), '3.35', 'Dot-matrix must preserve r=3.35 optical whiteness');
        }
        pre.sandbox.window.__theme.setClockSize('invalid-size');
        assert.strictEqual(pre.htmlEl.dataset.clockSize, 'normal', 'Invalid clockSize must normalize to normal');
      }
    }
  }
  assert.strictEqual(combinationCount, 36, 'Expected 36 clock state combinations');
}

function assertI18nInterpolation() {
  const i18nSource = fs.readFileSync(path.join(root, 'js', 'i18n.js'), 'utf8');
  const storage = new Map();
  const sandbox = {
    Math,
    Intl,
    navigator: { language: 'zh-CN' },
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    document: {
      readyState: 'complete',
      documentElement: { dataset: {}, lang: 'zh-CN', getAttribute() { return null; } },
      querySelectorAll() { return []; },
    },
    window: {},
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.document = sandbox.document;
  sandbox.window.navigator = sandbox.navigator;

  vm.runInNewContext(i18nSource, sandbox, { filename: 'js/i18n.js' });
  const i18n = sandbox.window.__i18n;
  assert.strictEqual(i18n.t('bing.cachingCount', { count: 8, cached: 3 }), '近 8 天壁纸 · 已缓存 3/8');
  assert.strictEqual(i18n.t('onboarding.nextLocked', { seconds: 5 }), '下一步 (5s)');
  assert.strictEqual(i18n.list('greetings.dawn').length, 0, 'Removed clock greeting lists must not remain in i18n');
  assert.doesNotMatch(i18n.t('bing.permissionDescGeneric'), /^默认关闭/, 'Generic Bing closed description must not claim off by default');
  i18n.lang = 'en';
  assert.doesNotMatch(i18n.t('bing.permissionDescGeneric'), /^Off by default\./i, 'English generic Bing closed description must not claim off by default');
  assert.match(i18n.t('bing.permissionDescGeneric'), /Daily mode[\s\S]*www\.bing\.com[\s\S]*14 days/);
  i18n.lang = 'zh-CN';
  assert.match(i18n.t('bing.permissionDescGeneric'), /每日一图[\s\S]*www\.bing\.com[\s\S]*14 天/);
  // Replacement pattern characters ($&, $$, $`, $') must be interpolated literally
  const specialName = "scene_$&_$$_$`_$'.avif";
  assert.strictEqual(
    i18n.t('wallpaper.use', { name: specialName }),
    `使用壁纸 ${specialName}`,
    'i18n interpolation must not expand JS replacement tokens like $&, $$, $`, or $\'',
  );
}

function assertChromeStoreEngineDefaultI18n() {
  const chromeI18nPath = path.join(root, 'chrome-store', 'js', 'i18n.js');
  const chromeI18nSource = fs.readFileSync(chromeI18nPath, 'utf8');

  // Verify 'engine.default' stays inside the preserved zone between 'engine.baidu' and 'settings.title'
  const zhBaidu = chromeI18nSource.indexOf("'engine.baidu': '百度',");
  const zhSettings = chromeI18nSource.indexOf("'settings.title': '设置',", zhBaidu);
  assert(zhBaidu !== -1 && zhSettings > zhBaidu, 'chrome-store/js/i18n.js zh-CN preserved block boundaries missing');
  assert(
    chromeI18nSource.slice(zhBaidu, zhSettings).includes("'engine.default': '浏览器默认',"),
    "chrome-store/js/i18n.js zh-CN must define 'engine.default' between 'engine.baidu' and 'settings.title'",
  );

  const enBaidu = chromeI18nSource.indexOf("'engine.baidu': 'Baidu',");
  const enSettings = chromeI18nSource.indexOf("'settings.title': 'Settings',", enBaidu);
  assert(enBaidu !== -1 && enSettings > enBaidu, 'chrome-store/js/i18n.js en preserved block boundaries missing');
  assert(
    chromeI18nSource.slice(enBaidu, enSettings).includes("'engine.default': 'Browser Default',"),
    "chrome-store/js/i18n.js en must define 'engine.default' between 'engine.baidu' and 'settings.title'",
  );

  for (const [locale, expected] of [['zh-CN', '浏览器默认'], ['en-US', 'Browser Default']]) {
    const sandbox = {
      Math,
      Intl,
      navigator: { language: locale },
      document: {
        readyState: 'complete',
        documentElement: { dataset: {}, lang: locale, getAttribute() { return null; } },
        querySelectorAll() { return []; },
      },
      window: {},
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.navigator = sandbox.navigator;
    vm.runInNewContext(chromeI18nSource, sandbox, { filename: 'chrome-store/js/i18n.js' });
    assert.strictEqual(
      sandbox.window.__i18n.t('engine.default'),
      expected,
      `chrome-store/js/i18n.js engine.default mismatch for ${locale}`,
    );
  }
}

function listTrackedJsFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '--', '*.js'], { cwd: root, encoding: 'utf8' });
    return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch (_) {
    const found = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && entry.name.endsWith('.js')) found.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    };
    walk(root);
    return found;
  }
}

function assertNoLocalAbsolutePaths() {
  const forbiddenPatterns = [
    { name: 'Windows local path prefix', re: /\b[A-Za-z]:[\\/]+(?:Users|VibeCoding|Documents|Desktop)\b/i },
    { name: 'path.join Windows Users prefix', re: /path\.(?:join|resolve)\(\s*['"][A-Za-z]:['"]\s*,\s*['"]Users['"]/i },
    { name: 'POSIX home directory prefix', re: /(?:^|['"`\s])\/(?:Users|home)\/[A-Za-z0-9._-]+\// },
    { name: 'Local agent brain directory', re: new RegExp(['\\.gemini', 'antigravity', 'brain'].join('[\\\\/]+'), 'i') },
  ];

  // Self-check patterns catch representative leaked paths
  assert(forbiddenPatterns[0].re.test(['C:', 'Users', 'dev', 'proj'].join('\\')), 'Windows local path scanner self-check failed');
  assert(forbiddenPatterns[2].re.test(['', 'Users', 'dev', 'proj'].join('/')), 'POSIX home path scanner self-check failed');

  const trackedJs = listTrackedJsFiles();
  assert(trackedJs.length > 0, 'Expected tracked .js files to scan');
  for (const relPath of trackedJs) {
    const fullPath = path.join(root, relPath);
    if (!fs.existsSync(fullPath)) continue;
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const { name, re } of forbiddenPatterns) {
      assert.strictEqual(re.test(content), false, `Tracked JS file ${relPath} contains forbidden ${name}`);
    }
  }

  const e2eSource = fs.readFileSync(path.join(root, 'scripts', 'validate-e2e.js'), 'utf8');
  assert.doesNotMatch(e2eSource, /DEFAULT_SCREENSHOT_DIR/, 'validate-e2e.js must not define hardcoded DEFAULT_SCREENSHOT_DIR');
  assert.match(
    e2eSource,
    /const SCREENSHOT_DIR = \(process\.env\.AERO_SCREENSHOT_DIR \|\| ''\)\.trim\(\);/,
    'validate-e2e.js must default SCREENSHOT_DIR to empty unless AERO_SCREENSHOT_DIR is set',
  );
}

async function assertBingProviderSecurity() {
  const source = fs.readFileSync(path.join(root, 'js', 'modules', 'wallpaper-providers', 'bing.js'), 'utf8')
    .replace(/^import\s+[\s\S]*?;\r?\n/gm, '')
    .replace(/\bexport\s+(?=(const|function)\b)/g, '');
  const sandbox = {
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    Blob,
    window: { __willowPreferences: { isChromeStore: false } },
    compressImage: async () => { throw new Error('unused'); },
    analyzeWallpaperImage: async () => { throw new Error('unused'); },
    getTargetWallpaperMaxEdge: () => 1920,
  };
  vm.runInNewContext(source, sandbox, { filename: 'js/modules/wallpaper-providers/bing.js' });

  assert.strictEqual(sandbox.resolveBingUrl('/th?id=OHR.Test.jpg'), 'https://www.bing.com/th?id=OHR.Test.jpg');
  assert.strictEqual(sandbox.resolveBingUrl('/th?id=OHR.Test.jpg', 'https://cn.bing.com'), 'https://cn.bing.com/th?id=OHR.Test.jpg');
  assert.strictEqual(sandbox.resolveBingUrl('https://www.bing.com/az/hprichbg/rb/a.jpg'), 'https://www.bing.com/az/hprichbg/rb/a.jpg');
  assert.strictEqual(sandbox.resolveBingUrl('https://cn.bing.com/az/hprichbg/rb/a.jpg'), 'https://cn.bing.com/az/hprichbg/rb/a.jpg');
  assert.strictEqual(
    sandbox.rewriteBingOrigin('https://www.bing.com/th?id=OHR.Test_UHD.jpg&pid=hp', 'https://cn.bing.com'),
    'https://cn.bing.com/th?id=OHR.Test_UHD.jpg&pid=hp',
  );
  for (const unsafe of [
    '',
    null,
    'http://www.bing.com/th?id=a.jpg',
    'http://cn.bing.com/th?id=a.jpg',
    'https://evil.bing.com/th?id=a.jpg',
    'https://evil.example/th?id=a.jpg',
    '//evil.example/th?id=a.jpg',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
  ]) {
    assert.strictEqual(sandbox.resolveBingUrl(unsafe), '', `Unsafe URL must be rejected: ${unsafe}`);
  }

  const normalized = sandbox.normalizeBingImageItem({
    enddate: '20261119',
    url: '/th?id=OHR.Mountain.jpg',
    title: 'Mountain Dawn',
    copyright: 'Mountain Dawn (© Photographer)',
    copyrightlink: 'https://www.bing.com/search?q=Mountain',
  });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(normalized)), {
    id: 'bing:20261119',
    provider: 'bing',
    dateKey: '20261119',
    title: 'Mountain Dawn',
    copyright: 'Mountain Dawn (© Photographer)',
    copyrightLink: 'https://www.bing.com/search?q=Mountain',
    imageUrl: 'https://www.bing.com/th?id=OHR.Mountain.jpg',
    uhdImageUrl: '',
  });
  const withUrlBase = sandbox.normalizeBingImageItem({
    enddate: '20261120',
    urlbase: '/th?id=OHR.Peak',
    copyright: 'Alpine Peak (© Photographer)',
  });
  assert.strictEqual(withUrlBase.imageUrl, 'https://www.bing.com/th?id=OHR.Peak_1920x1080.jpg');
  assert.strictEqual(withUrlBase.uhdImageUrl, 'https://www.bing.com/th?id=OHR.Peak_UHD.jpg');
  const cnItem = sandbox.normalizeBingImageItem({
    enddate: '20261120',
    urlbase: '/th?id=OHR.Peak',
    copyright: 'Alpine Peak (© Photographer)',
    copyrightlink: '/search?q=Peak',
  }, 'https://cn.bing.com');
  assert.strictEqual(cnItem.imageUrl, 'https://cn.bing.com/th?id=OHR.Peak_1920x1080.jpg');
  assert.strictEqual(cnItem.uhdImageUrl, 'https://cn.bing.com/th?id=OHR.Peak_UHD.jpg');
  assert.strictEqual(cnItem.copyrightLink, 'https://cn.bing.com/search?q=Peak');
  assert.strictEqual(sandbox.normalizeBingImageItem({
    enddate: '20261120',
    urlbase: 'https://evil.example/OHR.Peak',
  }), null);
  assert.strictEqual(sandbox.normalizeBingImageItem({
    enddate: '20261119',
    url: 'https://evil.example/a.jpg',
  }), null);
  assert.strictEqual(sandbox.normalizeBingImageItem({
    enddate: 'bad-date',
    url: '/th?id=a.jpg',
  }), null);
  assert.strictEqual(sandbox.getLocalDateKey(new Date(2026, 10, 19)), '20261119');

  // Verify timeout, UHD->1080p fallback, cn.bing.com <-> www.bing.com fallback, and Chrome Store legacy single-origin compatibility
  function makeProviderSandbox({ isChromeStore = false, grantedOrigins = [], maxEdge = 3840, onFetch } = {}) {
    const granted = new Set(grantedOrigins);
    const permCalls = { requested: [], removed: [] };
    const fetchedUrls = [];
    const sb = {
      URL,
      AbortController,
      setTimeout,
      clearTimeout,
      Blob,
      FileReader: class {
        readAsDataURL() {
          this.result = 'data:image/jpeg;base64,AAAA';
          queueMicrotask(() => this.onload?.());
        }
      },
      navigator: { onLine: true, language: 'zh-CN' },
      window: { __willowPreferences: { isChromeStore } },
      chrome: isChromeStore ? {
        permissions: {
          async contains({ origins = [] }) { return origins.every((o) => granted.has(o)); },
          async request({ origins = [] }) {
            permCalls.requested.push(...origins);
            origins.forEach((o) => granted.add(o));
            return true;
          },
          async remove({ origins = [] }) {
            permCalls.removed.push(...origins);
            origins.forEach((o) => granted.delete(o));
            return true;
          },
        },
      } : undefined,
      fetch: async (url, opts) => {
        fetchedUrls.push(String(url));
        return onFetch(String(url), opts);
      },
      compressImage: async (dataUrl) => ({ data: dataUrl, image: { naturalWidth: 1920, naturalHeight: 1080 } }),
      analyzeWallpaperImage: async () => ({ brightness: 0.5, complexity: 0.2, thumbnail: 'data:image/webp;base64,AAAA' }),
      getTargetWallpaperMaxEdge: () => maxEdge,
    };
    sb.globalThis = sb;
    const provider = vm.runInNewContext(`${source}\nbingWallpaperProvider;`, sb, { filename: 'js/modules/wallpaper-providers/bing.js' });
    return { provider, fetchedUrls, permCalls, granted };
  }

  // No permission, no network, even for previously cached URLs.
  {
    const { provider, fetchedUrls } = makeProviderSandbox({ isChromeStore: true });
    await assert.rejects(provider.fetchFeed(), { isPermissionError: true });
    await assert.rejects(provider.downloadImage(withUrlBase), { isPermissionError: true });
    await assert.rejects(provider.downloadImageAsset(withUrlBase.imageUrl, 1920), { isPermissionError: true });
    assert.deepStrictEqual(fetchedUrls, []);
  }
  {
    const { provider, fetchedUrls } = makeProviderSandbox({
      onFetch: async (url) => ({
        ok: true, url,
        json: async () => ({ images: url.includes('cn.bing.com') ? [] : [{ enddate: '20261223', urlbase: '/th?id=OHR.Test' }] }),
      }),
    });
    assert.strictEqual((await provider.fetchFeed('zh-CN')).length, 1);
    assert.strictEqual(fetchedUrls.length, 2, 'An empty archive must try the other permitted host');
    const invalid = makeProviderSandbox({
      onFetch: async (url) => ({ ok: true, url, json: async () => ({ images: [{ url: 'invalid' }] }) }),
    });
    await assert.rejects(invalid.provider.fetchFeed(), /no valid images/);
    assert.strictEqual(invalid.fetchedUrls.length, 2);
    const throttled = makeProviderSandbox({ onFetch: async () => ({ ok: false, status: 429 }) });
    await assert.rejects(throttled.provider.downloadImage(withUrlBase), { status: 429 });
    assert.strictEqual(throttled.fetchedUrls.length, 1, 'Do not switch hosts or resolutions after 429');
  }

  // 1) zh-CN prefers cn.bing.com and falls back to www.bing.com on timeout/error
  {
    const { provider, fetchedUrls } = makeProviderSandbox({
      onFetch: async (url, { signal }) => {
        if (url.startsWith('https://cn.bing.com/')) {
          return new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
          });
        }
        return {
          ok: true,
          status: 200,
          url,
          async json() {
            return { images: [{ enddate: '20261223', urlbase: '/th?id=OHR.Test', title: 'Fallback' }] };
          },
        };
      },
    });
    const items = await provider.fetchFeed('zh-CN', undefined, { timeoutMs: 25 });
    assert.strictEqual(items.length, 1);
    assert(fetchedUrls[0].startsWith('https://cn.bing.com/'), `zh-CN must try cn.bing.com first, got ${fetchedUrls[0]}`);
    assert(fetchedUrls[1].startsWith('https://www.bing.com/'), `Timed out cn.bing.com must fall back to www.bing.com, got ${fetchedUrls[1]}`);
    assert(items[0].imageUrl.startsWith('https://www.bing.com/'));
  }

  // 2) UHD body-read timeout falls back to 1080p on same origin instead of hanging forever; caller abort skips fallback
  {
    const { provider, fetchedUrls } = makeProviderSandbox({
      maxEdge: 3840,
      onFetch: async (url, { signal }) => {
        if (url.includes('_UHD.jpg')) {
          return {
            ok: true,
            status: 200,
            url,
            headers: { get: () => 'image/jpeg' },
            blob() {
              return new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
              });
            },
          };
        }
        return {
          ok: true,
          status: 200,
          url,
          headers: { get: () => 'image/jpeg' },
          async blob() { return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }); },
        };
      },
    });
    const asset = await provider.downloadImage(
      {
        id: 'bing:20261223',
        imageUrl: 'https://www.bing.com/th?id=OHR.Slow_1920x1080.jpg',
        uhdImageUrl: 'https://www.bing.com/th?id=OHR.Slow_UHD.jpg',
      },
      undefined,
      { lang: 'en-US', uhdTimeoutMs: 25, imageTimeoutMs: 500 },
    );
    assert(asset && asset.data, 'Timed-out UHD must fall back to 1080p cleanly');
    assert.deepStrictEqual(fetchedUrls, [
      'https://www.bing.com/th?id=OHR.Slow_UHD.jpg',
      'https://www.bing.com/th?id=OHR.Slow_1920x1080.jpg',
    ]);

    const callerAc = new AbortController();
    const abortCalls = [];
    const { provider: abortProvider } = makeProviderSandbox({
      maxEdge: 3840,
      onFetch: async (url, { signal }) => {
        abortCalls.push(url);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
        });
      },
    });
    setTimeout(() => callerAc.abort(), 10);
    await assert.rejects(
      () => abortProvider.downloadImage(
        {
          id: 'bing:20261223',
          imageUrl: 'https://www.bing.com/th?id=OHR.Slow_1920x1080.jpg',
          uhdImageUrl: 'https://www.bing.com/th?id=OHR.Slow_UHD.jpg',
        },
        callerAc.signal,
        { lang: 'zh-CN', uhdTimeoutMs: 2000, imageTimeoutMs: 2000 },
      ),
      (err) => err?.name === 'AbortError',
      'Caller abort must reject with AbortError without falling back',
    );
    assert.strictEqual(abortCalls.length, 1, 'Caller abort must not try fallback URL or origin');
  }

  // 3) Chrome Store legacy user with only www.bing.com/* stays authorized, never requests cn.bing.com, and revokes cleanly
  {
    const { provider, fetchedUrls, permCalls } = makeProviderSandbox({
      isChromeStore: true,
      grantedOrigins: ['https://www.bing.com/*'],
      onFetch: async (url) => ({
        ok: true,
        status: 200,
        url,
        async json() {
          return { images: [{ enddate: '20261223', urlbase: '/th?id=OHR.Legacy', title: 'Legacy' }] };
        },
      }),
    });
    assert.strictEqual(await provider.hasPermission(), true, 'Legacy Chrome Store user with only www.bing.com/* must remain permitted');
    await provider.fetchFeed('zh-CN');
    assert.deepStrictEqual(fetchedUrls, ['https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN']);
    await provider.revokePermission();
    assert.deepStrictEqual(permCalls.removed, ['https://www.bing.com/*'], 'Revoke for legacy user must remove granted origin cleanly');
  }
}

function assertOnboardingLogic() {
  const source = fs.readFileSync(path.join(root, 'js', 'modules', 'onboarding.js'), 'utf8')
    .replace(/^import\s+[\s\S]*?;\r?\n/gm, '')
    .replace(/\bexport\s+(?=(const|function)\b)/g, '');

  function evalOnboarding(userAgent, isChromeStore) {
    const sandbox = {
      navigator: { userAgent },
      window: { __willowPreferences: { isChromeStore } },
      localStorage: { getItem() { return null; }, setItem() {} },
      document: { getElementById() { return null; } },
    };
    vm.runInNewContext(`${source}\n__lockMs = ONBOARDING_STEP_LOCK_MS;`, sandbox, { filename: 'js/modules/onboarding.js' });
    return {
      footerStep: sandbox.shouldShowChromeFooterStep(),
      stepIds: Array.from(sandbox.buildOnboardingSteps(), (step) => step.id),
      lockMs: sandbox.__lockMs,
    };
  }

  const chromeRes = evalOnboarding('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', false);
  assert.strictEqual(chromeRes.footerStep, true, 'Chrome desktop must include Chrome footer onboarding step');
  assert.deepStrictEqual(chromeRes.stepIds, ['footer', 'engine'], 'Chrome desktop onboarding must have exactly 2 steps');
  assert.strictEqual(chromeRes.lockMs, 5000, 'Onboarding step lock duration must be 5000ms');

  const headlessRes = evalOnboarding('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0 Safari/537.36', false);
  assert.strictEqual(headlessRes.footerStep, true, 'HeadlessChrome must include Chrome footer onboarding step');
  assert.deepStrictEqual(headlessRes.stepIds, ['footer', 'engine'], 'HeadlessChrome onboarding must have exactly 2 steps');

  const edgeRes = evalOnboarding('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', false);
  assert.strictEqual(edgeRes.footerStep, false, 'Edge must skip Chrome footer onboarding step');
  assert.deepStrictEqual(edgeRes.stepIds, ['engine'], 'Edge generic onboarding must be a single step');

  const storeRes = evalOnboarding('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', true);
  assert.strictEqual(storeRes.footerStep, true, 'Chrome Web Store build must include Chrome footer onboarding step');
  assert.deepStrictEqual(storeRes.stepIds, ['footer', 'engine'], 'Chrome Web Store onboarding must have exactly 2 steps');

  // BFCache pagehide/pageshow, visibilitychange lock resume, and cross-tab storage completion sync
  let now = 1_700_000_000_000;
  let nextTimerId = 1;
  const timers = new Map();
  const winListeners = {};
  const docListeners = {};
  const storageMap = new Map();
  const inertHistory = [];

  function makeBtn(id) {
    const el = createMockElement('button', { id });
    el.disabled = false;
    el.style = { removeProperty() {}, setProperty() {} };
    el.focus = () => {};
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40 });
    el.getClientRects = () => [{ width: 100, height: 40 }];
    el.closest = () => null;
    el.contains = (t) => t === el;
    el.querySelectorAll = () => [];
    return el;
  }

  const backdrop = makeBtn('onboarding-backdrop');
  const card = makeBtn('onboarding-card');
  const stepBadge = makeBtn('onboarding-step-badge');
  const titleEl = makeBtn('onboarding-title');
  const descEl = makeBtn('onboarding-desc');
  const visualEl = makeBtn('onboarding-visual');
  const actionHintEl = makeBtn('onboarding-action-hint');
  const actionsEl = makeBtn('onboarding-actions');
  const prevBtn = makeBtn('onboarding-prev');
  const nextBtn = makeBtn('onboarding-next');
  const engineToggle = makeBtn('engine-toggle');
  const engineDropdown = makeBtn('engine-dropdown');
  const elements = {
    'onboarding-backdrop': backdrop,
    'onboarding-card': card,
    'onboarding-step-badge': stepBadge,
    'onboarding-title': titleEl,
    'onboarding-desc': descEl,
    'onboarding-visual': visualEl,
    'onboarding-action-hint': actionHintEl,
    'onboarding-actions': actionsEl,
    'onboarding-prev': prevBtn,
    'onboarding-next': nextBtn,
    'engine-toggle': engineToggle,
    'engine-dropdown': engineDropdown,
  };
  const localStorageMock = {
    getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
    setItem(k, v) { storageMap.set(k, String(v)); },
    removeItem(k) { storageMap.delete(k); },
  };
  const lifecycleSandbox = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    Element: Object,
    navigator: { userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' },
    localStorage: localStorageMock,
    setTimeout(fn, delay) {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame() { return 1; },
    focusWhenAvailable() {},
    getFocusableElements() { return [nextBtn]; },
    setPageInert(val) { inertHistory.push(Boolean(val)); },
    document: {
      hidden: false,
      activeElement: card,
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      getElementById(id) { return elements[id] || null; },
      querySelector() { return null; },
      createElement(tag) { return makeBtn(tag); },
      createTextNode(text) { return { _text: text, textContent: text }; },
      addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
    },
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      __willowPreferences: { isChromeStore: false },
      addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
    },
  };
  vm.runInNewContext(
    `${source}\n__onboarding = initOnboarding({ t: (k, v) => v ? k + ':' + JSON.stringify(v) : k });`,
    lifecycleSandbox,
    { filename: 'js/modules/onboarding.js' },
  );
  const api = lifecycleSandbox.__onboarding;

  // 1) pagehide clears timer; pageshow after partial elapsed time reschedules and unlocks on completion
  api.start();
  assert.strictEqual(nextBtn.disabled, true);
  assert.strictEqual(timers.size, 1);
  winListeners.pagehide.forEach((fn) => fn());
  assert.strictEqual(timers.size, 0, 'pagehide must clear lock timer');
  now += 2000;
  winListeners.pageshow.forEach((fn) => fn({ persisted: true }));
  assert.strictEqual(nextBtn.disabled, true, 'pageshow before 5s must keep button locked');
  assert.strictEqual(timers.size, 1, 'pageshow before 5s must restart countdown timer');
  now += 3100;
  Array.from(timers.values()).forEach((entry) => entry.fn());
  assert.strictEqual(nextBtn.disabled, false, 'resumed countdown must unlock #onboarding-next');

  // 2) pagehide + elapsed >= 5s -> visibilitychange immediately unlocks
  api.start();
  assert.strictEqual(nextBtn.disabled, true);
  winListeners.pagehide.forEach((fn) => fn());
  now += 5200;
  lifecycleSandbox.document.hidden = false;
  docListeners.visibilitychange.forEach((fn) => fn());
  assert.strictEqual(nextBtn.disabled, false, 'visibilitychange after lock expired must immediately unlock');

  // 3) Cross-tab storage completion event closes onboarding and clears page inert
  api.start();
  assert.strictEqual(api.isOpen(), true);
  assert.strictEqual(inertHistory.at(-1), true);
  storageMap.set('willowtab-onboarding-v1', '1');
  winListeners.storage.forEach((fn) => fn({
    storageArea: localStorageMock,
    key: 'willowtab-onboarding-v1',
    newValue: '1',
  }));
  assert.strictEqual(api.isOpen(), false, 'storage completion event must close onboarding');
  assert.strictEqual(card.hidden, true);
  assert.strictEqual(backdrop.hidden, true);
  assert.strictEqual(inertHistory.at(-1), false, 'storage completion event must release page inert');
}

function assertWallpaperHoverPolarityLock() {
  const wallpaperColor = require(path.join(root, 'js', 'wallpaper-color.js'));
  const skyBlue = { r: 56, g: 112, b: 176 };
  const skyBlueWithWhiteMistHover = { r: 108, g: 148, b: 194 };
  const pair = wallpaperColor.solveControlPair(
    { normal: { surfaces: [skyBlue] }, hover: { surfaces: [skyBlueWithWhiteMistHover] } },
    { normal: { surfaces: [skyBlue] }, hover: { surfaces: [skyBlueWithWhiteMistHover] } },
    '#f4f8fc',
    4.5,
  );
  assert.strictEqual(pair.diagnostics.normal.selectedPolarity, 'light');
  assert.strictEqual(
    pair.diagnostics.hover.selectedPolarity,
    'light',
    'Hover over brighter sky-blue glass must lock to normal light polarity and never flip to dark',
  );
  assert.strictEqual(pair.engine.hover.color, '#f4f8fc');

  // Unified white-first polarity lock: passing lockedPolarity='light' prevents individual components flipping dark on bright patches
  const brightSnowPatch = { r: 230, g: 236, b: 242 };
  const lockedPair = wallpaperColor.solveControlPair(
    { normal: { surfaces: [brightSnowPatch] }, hover: { surfaces: [brightSnowPatch] } },
    { normal: { surfaces: [brightSnowPatch] }, hover: { surfaces: [brightSnowPatch] } },
    '#f4f8fc',
    4.5,
    'light',
  );
  assert.strictEqual(lockedPair.diagnostics.normal.selectedPolarity, 'light');
  assert.strictEqual(lockedPair.engine.normal.color, '#f4f8fc');
  const lockedText = wallpaperColor.solveTextStyle({ surfaces: [brightSnowPatch], medianLuminance: 0.85 }, '#f4f8fc', 4.5, 'light');
  assert.strictEqual(lockedText.color, '#f4f8fc');
}

function assertReadabilityStrengthNormalization() {
  const themeSource = fs.readFileSync(path.join(root, 'js', 'theme.js'), 'utf8');
  const storage = new Map();
  const styleMap = new Map();
  const sandbox = {
    document: {
      documentElement: {
        dataset: {},
        style: {
          getPropertyValue(k) { return styleMap.get(k) || ''; },
          setProperty(k, v) { styleMap.set(k, String(v)); },
          removeProperty(k) { styleMap.delete(k); },
        },
        setAttribute() {},
        removeAttribute() {},
        getAttribute() { return 'light'; },
        hasAttribute() { return false; },
      },
      body: { dataset: {} },
      getElementById() { return null; },
      addEventListener() {},
    },
    window: {
      matchMedia() { return { matches: false, addEventListener() {} }; },
      addEventListener() {},
      __wallpaperAssets: { readStartupLibrary() { return {}; } },
    },
    crypto: { randomUUID: () => 'test' },
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, value); },
    },
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js', 'preferences.js'), 'utf8'), sandbox);
  vm.runInNewContext(themeSource, sandbox, { filename: 'js/theme.js' });
  const theme = sandbox.window.__theme;
  assert.strictEqual(theme.defaultReadabilityStrength, 100);
  assert.strictEqual(theme.normalizeReadabilityStrength(undefined), 100);
  assert.strictEqual(theme.normalizeReadabilityStrength(null), 100);
  assert.strictEqual(theme.normalizeReadabilityStrength(''), 100);
  assert.strictEqual(theme.normalizeReadabilityStrength('bad'), 100);
  assert.strictEqual(theme.normalizeReadabilityStrength(NaN), 100);
  assert.strictEqual(theme.normalizeReadabilityStrength(0), 0);
  assert.strictEqual(theme.normalizeReadabilityStrength('0'), 0);
  assert.strictEqual(theme.normalizeReadabilityStrength(-15), 0);
  assert.strictEqual(theme.normalizeReadabilityStrength(47.4), 45);
  assert.strictEqual(theme.normalizeReadabilityStrength(47.5), 50);
  assert.strictEqual(theme.normalizeReadabilityStrength('48'), 50);
  assert.strictEqual(theme.normalizeReadabilityStrength(2), 0);
  assert.strictEqual(theme.normalizeReadabilityStrength(100), 100);
  assert.strictEqual(theme.normalizeReadabilityStrength(180), 100);
  const prefs = sandbox.window.__willowPreferences;
  storage.set('newtab-settings', JSON.stringify({ readabilityStrength: 47 }));
  assert.strictEqual(prefs.read().readabilityStrength, 45);
  prefs.write('readabilityStrength', 48);
  assert.strictEqual(JSON.parse(storage.get('newtab-setting:readabilityStrength')).value, 50);
  assert.strictEqual(prefs.readEntry('readabilityStrength').value, 50);

  // Wallpaper clock shadow must normalize invalid/negative strengths and honor runtime body tone fallback.
  theme.applyWallpaperClockShadow(0);
  assert.strictEqual(styleMap.get('--text-shadow-time'), 'none');
  assert.strictEqual(styleMap.get('--wallpaper-clock-filter'), 'none');
  theme.applyWallpaperClockShadow(-10);
  assert.strictEqual(styleMap.get('--text-shadow-time'), 'none');
  theme.applyWallpaperClockShadow(null);
  assert(styleMap.get('--text-shadow-time').includes('rgba(16,20,24,0.448)'), 'null strength should fall back to default');
  theme.applyWallpaperClockShadow('');
  assert(styleMap.get('--text-shadow-time').includes('rgba(16,20,24,0.448)'), 'empty strength should fall back to default');
  theme.applyWallpaperClockShadow(NaN);
  assert(styleMap.get('--text-shadow-time').includes('rgba(16,20,24,0.448)'), 'NaN strength should fall back to default');
  sandbox.document.body.dataset.wallpaperTimeTone = 'dark';
  theme.applyWallpaperClockShadow(25);
  assert(styleMap.get('--text-shadow-time').includes('rgba(255,255,255,0.780)'), 'runtime dark tone fallback must use white shadow');
}

function assertPreferencesToleranceAndNormalization() {
  const prefsSource = fs.readFileSync(path.join(root, 'js', 'preferences.js'), 'utf8');
  const themeSource = fs.readFileSync(path.join(root, 'js', 'theme.js'), 'utf8');

  // 1) Corrupted per-field JSON and clearMigratedWallpaperData write errors must not throw
  const store = new Map();
  let throwOnSet = false;
  const createSandbox = (ls) => {
    const styleMap = new Map();
    const sb = {
      Date,
      Math,
      JSON,
      Number,
      String,
      Object,
      Array,
      Set,
      crypto: { randomUUID: () => 'uuid-p2' },
      localStorage: ls,
      document: {
        documentElement: {
          dataset: {},
          style: {
            getPropertyValue(k) { return styleMap.get(k) || ''; },
            setProperty(k, v) { styleMap.set(k, String(v)); },
            removeProperty(k) { styleMap.delete(k); },
          },
          setAttribute() {},
          removeAttribute() {},
          getAttribute() { return 'light'; },
          hasAttribute() { return false; },
        },
        body: { dataset: {} },
        getElementById() { return null; },
        addEventListener() {},
      },
      window: {
        matchMedia() { return { matches: false, addEventListener() {} }; },
        addEventListener() {},
        __wallpaperAssets: {
          readStartupLibrary() {
            return {
              bgMode: 'wallpaper',
              activeStartupId: 'w1',
              activeWallpaperId: 'w1',
              wallpapers: [{ id: 'w1', brightness: 0.4 }],
            };
          },
          getStartupPreview() { return ''; },
          preload() {},
        },
      },
    };
    sb.window.window = sb.window;
    sb._styleMap = styleMap;
    return sb;
  };

  store.set('newtab-settings', JSON.stringify({
    clockStyle: 'serif',
    overlayStrength: 88,
    shadowStrength: 17,
    wallpaper: 'data:image/png;base64,AAAA',
  }));
  store.set('newtab-setting:clockStyle', '{corrupt-json');
  store.set('newtab-setting:overlayStrength', JSON.stringify({ value: 73, version: 'v1' }));
  store.set('newtab-setting:shadowStrength', JSON.stringify({ value: -12, version: 'v2' }));

  const corruptSb = createSandbox({
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) {
      if (throwOnSet) throw new Error('QuotaExceededError');
      store.set(k, String(v));
    },
    removeItem(k) { store.delete(k); },
  });
  vm.runInNewContext(prefsSource, corruptSb, { filename: 'js/preferences.js' });
  const prefs = corruptSb.window.__willowPreferences;

  // Corrupted per-field JSON falls back cleanly to legacy entry
  assert.strictEqual(prefs.readEntry('clockStyle').value, 'serif');
  assert.strictEqual(prefs.readEntry('overlayStrength').value, 50, 'overlayStrength > 50 must clamp to 50');
  assert.strictEqual(prefs.readEntry('shadowStrength').value, 0, 'shadowStrength < 0 must clamp to 0');

  // Unstepped & invalid values normalize to [0, 50] step 5 with defaults 5 / 20
  assert.strictEqual(prefs.normalizeOverlayStrength(undefined), 5);
  assert.strictEqual(prefs.normalizeOverlayStrength(''), 5);
  assert.strictEqual(prefs.normalizeOverlayStrength('bad'), 5);
  assert.strictEqual(prefs.normalizeOverlayStrength(-5), 0);
  assert.strictEqual(prefs.normalizeOverlayStrength(17), 15);
  assert.strictEqual(prefs.normalizeOverlayStrength(18), 20);
  assert.strictEqual(prefs.normalizeOverlayStrength(120), 50);

  assert.strictEqual(prefs.normalizeShadowStrength(undefined), 20);
  assert.strictEqual(prefs.normalizeShadowStrength(''), 20);
  assert.strictEqual(prefs.normalizeShadowStrength(NaN), 20);
  assert.strictEqual(prefs.normalizeShadowStrength(-10), 0);
  assert.strictEqual(prefs.normalizeShadowStrength(22), 20);
  assert.strictEqual(prefs.normalizeShadowStrength(23), 25);
  assert.strictEqual(prefs.normalizeShadowStrength(99), 50);

  // Writes normalize before persisting
  prefs.write('overlayStrength', 73);
  assert.strictEqual(JSON.parse(store.get('newtab-setting:overlayStrength')).value, 50);
  prefs.write('shadowStrength', 17);
  assert.strictEqual(JSON.parse(store.get('newtab-setting:shadowStrength')).value, 15);

  // clearMigratedWallpaperData catches storage write failure cleanly
  throwOnSet = true;
  assert.doesNotThrow(() => prefs.clearMigratedWallpaperData());
  throwOnSet = false;

  // theme.js startup consumes normalized overlayStrength (<= 0.5) & shadowStrength
  vm.runInNewContext(themeSource, corruptSb, { filename: 'js/theme.js' });
  assert.strictEqual(corruptSb._styleMap.get('--startup-overlay-strength'), '0.5');

  // 2) SecurityError and corrupted JSON must distinguish read failure from unset key
  //    so generic search suggestions fail closed instead of re-enabling on read errors.
  const freshStore = new Map();
  const freshSb = createSandbox({
    getItem(k) { return freshStore.has(k) ? freshStore.get(k) : null; },
    setItem(k, v) { freshStore.set(k, String(v)); },
    removeItem(k) { freshStore.delete(k); },
  });
  vm.runInNewContext(prefsSource, freshSb, { filename: 'js/preferences.js' });
  const freshPrefs = freshSb.window.__willowPreferences;
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(freshPrefs.readEntry('enableSuggestions'))),
    { version: '', failed: false },
    'Unset key on first install must report failed=false and version=""',
  );
  freshStore.set('newtab-setting:enableSuggestions', '{corrupt-json');
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(freshPrefs.readEntry('enableSuggestions'))),
    { version: '__corrupt_field__', failed: true },
    'Corrupted per-field JSON must report failed=true with a non-null repairable version',
  );
  freshStore.set('newtab-setting:enableSuggestions', JSON.stringify({ missingValue: true }));
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(freshPrefs.readEntry('enableSuggestions'))),
    { version: '__corrupt_field__', failed: true },
    'Per-field JSON missing value property must report failed=true with a non-null repairable version',
  );
  // Even if legacy had enableSuggestions=true, corrupted per-field key must still report failed=true
  freshStore.set('newtab-settings', JSON.stringify({ enableSuggestions: true }));
  freshStore.set('newtab-setting:enableSuggestions', '{corrupt-json');
  assert.strictEqual(freshPrefs.readEntry('enableSuggestions').failed, true);
  assert.strictEqual(freshPrefs.readEntry('enableSuggestions').version, '__corrupt_field__');

  // Corrupted legacy newtab-settings with unset per-field keys must fail closed while keeping a non-null version for explicit re-enable
  freshStore.delete('newtab-setting:enableSuggestions');
  freshStore.delete('newtab-setting:bingEnabled');
  freshStore.set('newtab-settings', '{corrupt-legacy');
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(freshPrefs.readEntry('enableSuggestions'))),
    { version: '__corrupt_legacy__', failed: true },
    'Corrupted legacy JSON must report failed=true with non-null legacy-corrupt version',
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(freshPrefs.readEntry('bingEnabled'))),
    { version: '__corrupt_legacy__', failed: true },
  );

  const secErr = Object.assign(new Error('Access denied'), { name: 'SecurityError' });
  const secSb = createSandbox({
    getItem() { throw secErr; },
    setItem() { throw secErr; },
    removeItem() { throw secErr; },
  });
  assert.doesNotThrow(() => {
    vm.runInNewContext(prefsSource, secSb, { filename: 'js/preferences.js' });
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(secSb.window.__willowPreferences.readEntry('bingEnabled'))),
      { version: null, failed: true },
      'SecurityError must return failed=true and version=null instead of looking unset',
    );
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(secSb.window.__willowPreferences.readEntry('enableSuggestions'))),
      { version: null, failed: true },
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(secSb.window.__willowPreferences.read())), {});
    secSb.window.__willowPreferences.clearMigratedWallpaperData();
    vm.runInNewContext(themeSource, secSb, { filename: 'js/theme.js' });
  }, 'SecurityError from localStorage must not abort startup');

  // Verify search.js savedSuggestions() fails closed on read errors while keeping fresh generic install default on
  const searchSource = fs.readFileSync(path.join(root, 'js', 'modules', 'search.js'), 'utf8');
  const savedSugMatch = searchSource.match(/function savedSuggestions\(\)\s*\{[\s\S]*?\n  \}/);
  assert(savedSugMatch, 'savedSuggestions helper not found in js/modules/search.js');
  const evalSavedSuggestions = (isChromeStore, entry) => vm.runInNewContext(
    `(${savedSugMatch[0]})()`,
    {
      isChromeStore,
      preferences: { readEntry: () => entry },
    },
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(evalSavedSuggestions(false, { value: undefined, version: '', failed: false }))),
    { enabled: true, version: '' },
    'Generic fresh install (unset key, no error) keeps suggestions enabled',
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(evalSavedSuggestions(false, { value: false, version: 'v1', failed: false }))),
    { enabled: false, version: 'v1' },
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(evalSavedSuggestions(false, { value: undefined, version: null, failed: true }))),
    { enabled: false, version: null },
    'Generic SecurityError read failure must keep suggestions disabled and version=null',
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(evalSavedSuggestions(false, { value: true, version: '__corrupt_field__', failed: true }))),
    { enabled: false, version: '__corrupt_field__' },
    'Corrupted per-field entry must not re-enable suggestions from legacy fallback',
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(evalSavedSuggestions(true, { value: undefined, version: '__corrupt_legacy__', failed: true }))),
    { enabled: false, version: '__corrupt_legacy__' },
    'Chrome Store corrupted legacy entry must stay disabled while exposing non-null version for explicit re-authorization',
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(evalSavedSuggestions(true, { value: undefined, version: '', failed: false }))),
    { enabled: false, version: '' },
  );
}

async function assertWallpaperImportHelpers() {
  const gallerySource = fs.readFileSync(path.join(root, 'js', 'modules', 'wallpaper-gallery.js'), 'utf8');
  const viewSource = fs.readFileSync(path.join(root, 'js', 'modules', 'wallpaper-view.js'), 'utf8');

  assert.match(gallerySource, /compressImage\(readableBlob,\s*getTargetWallpaperMaxEdge\(\)\)/, 'Local wallpaper import must use shared getTargetWallpaperMaxEdge()');
  const isWallFnMatch = gallerySource.match(/function isWallpaperFile\(file\)\s*\{[\s\S]*?\}/);
  assert(isWallFnMatch, 'isWallpaperFile helper not found in wallpaper-gallery.js');
  const isWallpaperFile = vm.runInNewContext(`(${isWallFnMatch[0]})`, {});
  assert.strictEqual(isWallpaperFile({ name: 'photo.avif', type: '' }), true, 'No-MIME .avif must be accepted');
  assert.strictEqual(isWallpaperFile({ name: 'PHOTO.AVIF', type: '' }), true, 'Uppercase .AVIF must be accepted');
  assert.strictEqual(isWallpaperFile({ name: 'photo.webp', type: '' }), true);
  assert.strictEqual(isWallpaperFile({ name: 'notes.txt', type: '' }), false);
  assert.strictEqual(isWallpaperFile({ name: 'blob-no-ext', type: 'image/avif' }), true);

  // Magic-byte MIME detection & normalization for missing-MIME AVIF and other raster images
  const readFourCCMatch = gallerySource.match(/function readFourCC\(bytes, offset\)\s*\{[\s\S]*?\n  \}/);
  const detectMimeMatch = gallerySource.match(/function detectImageMimeFromBytes\(bytes\)\s*\{[\s\S]*?\n  \}/);
  const readHeaderMatch = gallerySource.match(/async function readFileHeaderBytes\(file, maxBytes = 128\)\s*\{[\s\S]*?\n  \}/);
  const normBlobMatch = gallerySource.match(/async function normalizeWallpaperBlobForRead\(file\)\s*\{[\s\S]*?\n  \}/);
  assert(readFourCCMatch && detectMimeMatch && readHeaderMatch && normBlobMatch, 'MIME sniffing helpers missing in wallpaper-gallery.js');
  const mimeSb = { Uint8Array, Blob, Promise, FileReader: undefined };
  vm.runInNewContext(
    `${readFourCCMatch[0]}\n${detectMimeMatch[0]}\n${readHeaderMatch[0]}\n${normBlobMatch[0]}`,
    mimeSb,
    { filename: 'wallpaper-gallery-mime-helpers.js' },
  );
  const makeFtyp = (major, compat = []) => {
    const size = 16 + compat.length * 4;
    const buf = Buffer.alloc(size);
    buf.writeUInt32BE(size, 0);
    buf.write('ftyp', 4, 'ascii');
    buf.write(major, 8, 'ascii');
    buf.writeUInt32BE(0, 12);
    compat.forEach((b, i) => buf.write(b, 16 + i * 4, 'ascii'));
    return new Uint8Array(buf);
  };
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(makeFtyp('avif', ['mif1'])), 'image/avif');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(makeFtyp('mif1', ['miaf', 'avif'])), 'image/avif');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(makeFtyp('avis')), 'image/avif');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(makeFtyp('isom', ['mp41'])), '');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array(Buffer.from('not an avif file'))), '');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array([0x00, 0x00, 0x00, 0x0c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0])), '');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array(Buffer.from('RIFF1234WEBP'))), 'image/webp');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array(Buffer.from('GIF89a'))), 'image/gif');
  assert.strictEqual(mimeSb.detectImageMimeFromBytes(new Uint8Array(Buffer.from('BM1234'))), 'image/bmp');

  const validAvifBytes = makeFtyp('avif', ['mif1', 'miaf']);
  const emptyMimeAvif = new Blob([validAvifBytes], { type: '' });
  const normalizedEmpty = await mimeSb.normalizeWallpaperBlobForRead(emptyMimeAvif);
  assert.strictEqual(normalizedEmpty.type, 'image/avif', 'Empty-MIME valid AVIF must be normalized to image/avif');
  const octetMimeAvif = new Blob([validAvifBytes], { type: 'application/octet-stream' });
  const normalizedOctet = await mimeSb.normalizeWallpaperBlobForRead(octetMimeAvif);
  assert.strictEqual(normalizedOctet.type, 'image/avif', 'application/octet-stream AVIF must be normalized to image/avif');
  const fakeAvif = new Blob([Buffer.from('<html>not avif</html>')], { type: '' });
  const normalizedFake = await mimeSb.normalizeWallpaperBlobForRead(fakeAvif);
  assert.strictEqual(normalizedFake.type, '', 'Non-AVIF payload must not be relabeled as image/avif');
  const textMimeAvif = new Blob([validAvifBytes], { type: 'text/plain' });
  const normalizedText = await mimeSb.normalizeWallpaperBlobForRead(textMimeAvif);
  assert.strictEqual(normalizedText.type, 'text/plain', 'Explicit non-octet-stream MIME must not be overwritten');

  const edgeFnMatch = viewSource.match(/export function getTargetWallpaperMaxEdge\(\)\s*\{[\s\S]*?\}/);
  assert(edgeFnMatch, 'getTargetWallpaperMaxEdge helper not found in wallpaper-view.js');
  const edgeCode = `(${edgeFnMatch[0].replace(/^export\s+/, '')})`;
  assert.strictEqual(vm.runInNewContext(edgeCode, { screen: { width: 1366, height: 768 }, devicePixelRatio: 1 })(), 1920);
  assert.strictEqual(vm.runInNewContext(edgeCode, { screen: { width: 1280, height: 800 }, devicePixelRatio: 2 })(), 2560);
  assert.strictEqual(vm.runInNewContext(edgeCode, { screen: { width: 2560, height: 1440 }, devicePixelRatio: 2 })(), 3840);
}

async function assertBingResumeAndCompliance() {
  const bingModuleSource = fs.readFileSync(path.join(root, 'js', 'modules', 'wallpaper-bing.js'), 'utf8')
    .replace(/^import\s+[\s\S]*?;\r?\n/gm, '')
    .replace(/\bexport\s+(?=(const|function)\b)/g, '');

  function createSharedWorld({
    initialSettings,
    isChromeStore = false,
    hasPermission = true,
    feedItems = null,
    onDownload = null,
    onFetchFeed = null,
    onRequestPermission = null,
    initialBingEnabledPref = null,
    failEnsureLibrary = false,
  }) {
    let now = 1_766_400_000_000;
    const today = '20261223';
    const sharedLocalStorage = new Map();
    const sharedSettings = structuredClone(initialSettings);
    const channels = new Map();
    const lockChains = new Map();
    const prefListeners = new Set();
    const permRemovedListeners = new Set();
    const calls = {
      fetchFeed: 0,
      downloads: [],
      locks: {},
      requestPermission: 0,
      revokePermission: 0,
      abortedDownloads: [],
      toasts: [],
    };
    let permState = hasPermission;
    let bingEnabledPref = initialBingEnabledPref
      ? { ...initialBingEnabledPref }
      : { value: true, version: 'v1', failed: false };
    let failDownloads = false;

    const defaultFeed = feedItems || [
      { id: `bing:${today}`, provider: 'bing', dateKey: today, title: 'Day 0', imageUrl: 'https://www.bing.com/t0.jpg' },
      { id: 'bing:20261222', provider: 'bing', dateKey: '20261222', title: 'Day 1', imageUrl: 'https://www.bing.com/t1.jpg' },
      { id: 'bing:20261221', provider: 'bing', dateKey: '20261221', title: 'Day 2', imageUrl: 'https://www.bing.com/t2.jpg' },
      { id: 'bing:20261220', provider: 'bing', dateKey: '20261220', title: 'Day 3', imageUrl: 'https://www.bing.com/t3.jpg' },
    ];

    class MockBroadcastChannel {
      constructor(name) {
        this.name = name;
        this.listeners = new Set();
        this.closed = false;
        if (!channels.has(name)) channels.set(name, new Set());
        channels.get(name).add(this);
      }
      addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
      postMessage(data) {
        if (this.closed) return;
        for (const peer of channels.get(this.name) || []) {
          if (peer === this || peer.closed) continue;
          for (const fn of peer.listeners) fn({ data: structuredClone(data) });
        }
      }
      close() {
        this.closed = true;
        channels.get(this.name)?.delete(this);
      }
    }

    function requestLock(name, fn) {
      calls.locks[name] = (calls.locks[name] || 0) + 1;
      const prev = lockChains.get(name) || Promise.resolve();
      let release;
      const current = new Promise((resolve) => { release = resolve; });
      lockChains.set(name, prev.then(() => current));
      return prev.then(async () => {
        try {
          return await fn();
        } finally {
          release();
        }
      });
    }

    function createTab(initialSnapshot = null) {
      const settings = structuredClone(initialSnapshot || sharedSettings);
      const toggleEl = createMockElement('input', { id: 'bing-enable-toggle' });
      toggleEl.checked = Boolean(settings.bingEnabled);
      toggleEl.disabled = false;
      const refreshBtn = createMockElement('button', { id: 'bing-refresh-btn' });
      refreshBtn.disabled = false;
      const bingPanelEl = createMockElement('div', { id: 'wallpaper-bing-panel' });
      bingPanelEl.hidden = false;
      const wallpaperPaneEl = createMockElement('div', { id: 'settings-pane-wallpaper' });
      wallpaperPaneEl.hidden = false;
      const bingEnabledOptionsEl = createMockElement('div', { id: 'bing-enabled-options' });
      bingEnabledOptionsEl.hidden = !settings.bingEnabled;
      const bingTimedOptionsEl = createMockElement('div', { id: 'bing-timed-options' });
      bingTimedOptionsEl.hidden = settings.bingSwitchMode !== 'timed';
      const bingSwitchModeOptionsEl = createMockElement('div', { id: 'bing-switch-mode-options' });
      const bingRestoreTodayBtnEl = createMockElement('button', { id: 'bing-restore-today-btn' });
      const bingGalleryEl = createMockElement('div', { id: 'bing-gallery' });
      bingGalleryEl.querySelectorAll = () => [];
      bingGalleryEl.insertBefore = (node) => { bingGalleryEl.append(node); return node; };
      const panelEl = { hidden: true, classList: { contains: () => false } };
      const segmentedSyncCalls = [];

      const applyLibrary = (next) => {
        if (next) Object.assign(settings, structuredClone(next));
      };
      const wallpaperAssets = {
        async getLibrary() {
          if (failEnsureLibrary) throw Object.assign(new Error('IDB blocked'), { name: 'SecurityError' });
          return structuredClone(sharedSettings);
        },
        async setOnlineWallpaperAsset(id, asset) {
          const target = sharedSettings.onlineWallpapers.find((item) => item.id === id);
          if (target) {
            target.hasData = true;
            target.brightness = asset.brightness;
            target.complexity = asset.complexity;
          }
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async upsertOnlineWallpapers(items, opts = {}) {
          const prevList = Array.isArray(sharedSettings.onlineWallpapers) ? sharedSettings.onlineWallpapers : [];
          const existingById = new Map(prevList.map((w) => [w.id, w]));
          sharedSettings.onlineWallpapers = items.map((item) => ({
            ...item,
            hasData: Boolean(existingById.get(item.id)?.hasData),
          }));
          if (opts.syncDate) sharedSettings.bingLastSyncDate = opts.syncDate;
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async commitDailyBingWallpaper(dateKey, opts = {}) {
          const curSelVer = Number.isInteger(sharedSettings.bingSelectionVersion) ? sharedSettings.bingSelectionVersion : 0;
          if (
            !sharedSettings.bingEnabled
            || sharedSettings.bgMode !== 'wallpaper'
            || sharedSettings.wallpaperSource !== 'bing'
            || sharedSettings.bingSwitchMode !== 'daily'
            || sharedSettings.bingManualOverrideDate === opts.localDateKey
            || (opts.expectedSelectionVersion !== undefined && curSelVer !== opts.expectedSelectionVersion)
          ) {
            return { changed: false, stale: true, state: structuredClone(sharedSettings) };
          }
          sharedSettings.activeBingDateKey = dateKey;
          if (opts.markApplied !== false) {
            sharedSettings.bingDailyAppliedDate = opts.localDateKey || today;
            sharedSettings.bingManualOverrideDate = '';
          }
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async beginBingPick() {
          sharedSettings.bingSelectionVersion = (Number(sharedSettings.bingSelectionVersion) || 0) + 1;
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async selectBingWallpaper(dateKey, opts = {}) {
          const curSelVer = Number.isInteger(sharedSettings.bingSelectionVersion) ? sharedSettings.bingSelectionVersion : 0;
          if (opts.expectedSelectionVersion !== undefined && curSelVer !== opts.expectedSelectionVersion) {
            return { changed: false, stale: true, state: structuredClone(sharedSettings) };
          }
          sharedSettings.bgMode = 'wallpaper';
          sharedSettings.wallpaperSource = 'bing';
          sharedSettings.activeBingDateKey = dateKey;
          sharedSettings.bingSelectionVersion = curSelVer + 1;
          if (sharedSettings.bingSwitchMode === 'daily') {
            sharedSettings.bingManualOverrideDate = opts.localDateKey || today;
          }
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async clearBingDailyOverride() {
          sharedSettings.bingManualOverrideDate = '';
          sharedSettings.bingDailyAppliedDate = '';
          sharedSettings.bingSelectionVersion = (Number(sharedSettings.bingSelectionVersion) || 0) + 1;
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async setBingSwitchConfig(patch) {
          Object.assign(sharedSettings, patch);
          sharedSettings.bingSelectionVersion = (Number(sharedSettings.bingSelectionVersion) || 0) + 1;
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        async setBingConfig(patch) {
          const prevKey = sharedSettings.activeBingDateKey;
          const prevSrc = sharedSettings.wallpaperSource;
          const prevMode = sharedSettings.bgMode;
          const prevEnabled = sharedSettings.bingEnabled;
          Object.assign(sharedSettings, patch);
          if (prevEnabled && !sharedSettings.bingEnabled && sharedSettings.wallpaperSource === 'bing') {
            sharedSettings.wallpaperSource = 'local';
            if ((sharedSettings.wallpapers || []).length === 0) sharedSettings.bgMode = 'color';
          }
          if (
            sharedSettings.activeBingDateKey !== prevKey
            || sharedSettings.wallpaperSource !== prevSrc
            || sharedSettings.bgMode !== prevMode
            || sharedSettings.bingEnabled !== prevEnabled
          ) {
            sharedSettings.bingSelectionVersion = (Number(sharedSettings.bingSelectionVersion) || 0) + 1;
          }
          applyLibrary(sharedSettings);
          return { changed: true, state: structuredClone(sharedSettings) };
        },
        getCachedThumbnail() { return ''; },
        isSafeImageDataUrl() { return true; },
        ROTATION_INTERVALS: { '30m': 1_800_000, '1h': 3_600_000, '2h': 7_200_000, '24h': 86_400_000 },
        DEFAULT_TIMED_INTERVAL: '1h',
      };

      const bingWallpaperProvider = {
        async hasPermission() { return !isChromeStore || permState; },
        async requestPermission() {
          calls.requestPermission += 1;
          if (onRequestPermission) {
            const granted = await onRequestPermission();
            if (granted) permState = true;
            return granted;
          }
          permState = true;
          return true;
        },
        async revokePermission() {
          calls.revokePermission += 1;
          permState = false;
          permRemovedListeners.forEach((fn) => fn({ origins: ['https://www.bing.com/*'] }));
          return true;
        },
        async fetchFeed(lang, signal) {
          calls.fetchFeed += 1;
          if (onFetchFeed) return onFetchFeed({ lang, signal, defaultFeed: structuredClone(defaultFeed) });
          return structuredClone(defaultFeed);
        },
        async downloadImage(item, signal) {
          calls.downloads.push(item.id);
          if (signal) {
            signal.addEventListener('abort', () => calls.abortedDownloads.push(item.id), { once: true });
          }
          if (onDownload) return onDownload(item, signal);
          if (failDownloads) {
            throw Object.assign(new TypeError('Failed to fetch'), { isNetworkError: true });
          }
          return {
            data: 'data:image/webp;base64,AAAA',
            thumbnail: 'data:image/webp;base64,AAAA',
            brightness: 0.5,
            complexity: 0.2,
          };
        },
      };

      const sb = {
        Date: class extends Date {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        },
        Math,
        JSON,
        Map,
        Set,
        Array,
        Object,
        Number,
        String,
        Promise,
        AbortController,
        BroadcastChannel: MockBroadcastChannel,
        IntersectionObserver: class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
        localStorage: {
          getItem(k) { return sharedLocalStorage.has(k) ? sharedLocalStorage.getItem?.(k) ?? sharedLocalStorage.get(k) : null; },
          setItem(k, v) { sharedLocalStorage.set(k, String(v)); },
          removeItem(k) { sharedLocalStorage.delete(k); },
        },
        navigator: {
          onLine: true,
          locks: { request: requestLock },
        },
        chrome: isChromeStore ? {
          permissions: {
            onAdded: { addListener() {} },
            onRemoved: { addListener(fn) { permRemovedListeners.add(fn); } },
          },
        } : undefined,
        document: {
          hidden: false,
          documentElement: { lang: 'zh-CN' },
          getElementById(id) {
            if (id === 'bing-enable-toggle') return toggleEl;
            if (id === 'bing-refresh-btn') return refreshBtn;
            if (id === 'wallpaper-bing-panel') return bingPanelEl;
            if (id === 'settings-pane-wallpaper') return wallpaperPaneEl;
            if (id === 'bing-enabled-options') return bingEnabledOptionsEl;
            if (id === 'bing-timed-options') return bingTimedOptionsEl;
            if (id === 'bing-switch-mode-options') return bingSwitchModeOptionsEl;
            if (id === 'bing-restore-today-btn') return bingRestoreTodayBtnEl;
            if (id === 'bing-gallery') return bingGalleryEl;
            return null;
          },
          createElement(tag) { return createMockElement(tag); },
          createElementNS(_ns, tag) { return createMockElement(tag); },
        },
        enableRadioKeyboard() {},
        syncRadioOptions() {},
        syncWallpaperSource() {},
        formatNextSwitchTime: String,
        syncContainerSegmentedIndicators(rootEl, opts) {
          segmentedSyncCalls.push({ id: rootEl?.id || '', opts: opts ? { ...opts } : {} });
        },
        window: {
          __i18n: { lang: 'zh-CN' },
          __willowPreferences: {
            isChromeStore,
            readEntry(field) {
              if (field === 'bingEnabled') return { ...bingEnabledPref };
              return { value: undefined, version: '', failed: false };
            },
            write(field, value) {
              if (field === 'bingEnabled') {
                bingEnabledPref = { value, version: `v-${now}-${Math.random()}`, failed: false };
                prefListeners.forEach((fn) => fn('bingEnabled'));
              }
            },
            subscribe(fn) { prefListeners.add(fn); },
          },
          __wallpaperAssets: wallpaperAssets,
        },
        BING_HOST_PATTERN: 'https://www.bing.com/*',
        BING_HOST_PATTERNS: ['https://www.bing.com/*', 'https://cn.bing.com/*'],
        bingWallpaperProvider,
        getLocalDateKey: () => today,
        showToast(msg, opts) { calls.toasts.push({ msg, opts }); },
        console: { error() {} },
      };
      sb.globalThis = sb;
      vm.runInNewContext(bingModuleSource, sb, { filename: 'js/modules/wallpaper-bing.js' });
      const api = sb.initWallpaperBing({
        settings,
        t: (k) => k,
        ensureLibrary: async () => {
          if (failEnsureLibrary) throw Object.assign(new Error('IDB blocked'), { name: 'SecurityError' });
          return settings;
        },
        applyLibrary,
        updateLibrary: async (fn) => {
          if (failEnsureLibrary) return null;
          const res = await fn();
          if (res?.state) applyLibrary(res.state);
          return res;
        },
        onSyncUI() {},
        panel: panelEl,
      });
      return {
        api,
        settings,
        toggleEl,
        refreshBtn,
        panelEl,
        bingPanelEl,
        bingEnabledOptionsEl,
        bingTimedOptionsEl,
        bingSwitchModeOptionsEl,
        bingRestoreTodayBtnEl,
        bingGalleryEl,
        segmentedSyncCalls,
        writeBingPref: sb.window.__willowPreferences.write,
      };
    }

    return {
      createTab,
      sharedSettings,
      sharedLocalStorage,
      calls,
      get permState() { return permState; },
      get bingEnabledPref() { return { ...bingEnabledPref }; },
      setFailDownloads(v) { failDownloads = v; },
      advanceMs(ms) { now += ms; },
    };
  }

  // Case 1: daily mode, bingLastSyncDate===today, partial cache -> resume missing under download lock without refetching feed JSON
  {
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingAutoReplenish: false,
        bingLastSyncDate: '20261223',
        bingDailyAppliedDate: '20261223',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: true },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
        ],
      },
    });
    const tab = world.createTab();
    await tab.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.fetchFeed, 0, 'Resuming missing Bing images must not re-fetch feed JSON');
    assert((world.calls.locks['willowtab-bing-download'] || 0) >= 1, 'Resuming missing Bing images must use download lock');
    assert.deepStrictEqual(world.calls.downloads, ['bing:20261222', 'bing:20261221']);
    assert(world.sharedSettings.onlineWallpapers.every((item) => item.hasData), 'All missing items should now be cached');
  }

  // Case 2 (P2-5 batch offline): network failure stops remaining queue and shares backoff across tabs, then recovers
  {
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingAutoReplenish: false,
        bingLastSyncDate: '20261223',
        bingDailyAppliedDate: '20261223',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: true },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
        ],
      },
    });
    world.setFailDownloads(true);
    const tab1 = world.createTab();
    await tab1.api.maybeAutoSyncOnStartup();
    assert.deepStrictEqual(world.calls.downloads, ['bing:20261222'], 'Offline failure must stop batch early and set shared backoff');
    const tab2 = world.createTab();
    await tab2.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.downloads.length, 1, 'New tab during shared offline backoff must be suppressed');
    world.setFailDownloads(false);
    world.advanceMs(20_000);
    const tab3 = world.createTab();
    await tab3.api.maybeAutoSyncOnStartup();
    assert.deepStrictEqual(world.calls.downloads, ['bing:20261222', 'bing:20261222', 'bing:20261221']);
    assert(world.sharedSettings.onlineWallpapers.every((item) => item.hasData));
  }

  // Case 3 (Issue #34 strict compliance): fixed, timed+replenish=false, local, color, and daily+manualOverride all make ZERO automatic requests (even if images uncached)
  for (const [label, cfg] of [
    ['fixed', { bgMode: 'wallpaper', wallpaperSource: 'bing', bingSwitchMode: 'fixed', bingAutoReplenish: false }],
    ['timed-no-replenish', { bgMode: 'wallpaper', wallpaperSource: 'bing', bingSwitchMode: 'timed', bingAutoReplenish: false }],
    ['local-source', { bgMode: 'wallpaper', wallpaperSource: 'local', bingSwitchMode: 'daily', bingAutoReplenish: true }],
    ['color-mode', { bgMode: 'color', wallpaperSource: 'bing', bingSwitchMode: 'daily', bingAutoReplenish: true }],
    ['daily-manual-override', { bgMode: 'wallpaper', wallpaperSource: 'bing', bingSwitchMode: 'daily', bingManualOverrideDate: '20261223' }],
  ]) {
    const world = createSharedWorld({
      initialSettings: {
        bingEnabled: true,
        bingLastSyncDate: '20261222',
        bingDailyAppliedDate: '20261222',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261222',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
        ],
        ...cfg,
      },
    });
    const tab = world.createTab();
    await tab.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.fetchFeed, 0, `${label}: must make 0 feed requests`);
    assert.deepStrictEqual(world.calls.downloads, [], `${label}: must make 0 image requests`);
  }

  // Case 4: timed + autoReplenish=true replenishes feed & missing cache without changing activeBingDateKey or bingLastRotationAt
  {
    const startedAt = 1_766_399_400_000;
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'timed',
        bingRotationInterval: '24h',
        bingAutoReplenish: true,
        bingLastRotationAt: startedAt,
        bingLastSyncDate: '20261222',
        activeBingDateKey: '20261222',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: true },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: true },
        ],
      },
    });
    const tab = world.createTab();
    await tab.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.fetchFeed, 1, 'Timed + autoReplenish must sync feed once on new local day');
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261222', 'Auto-replenish must NOT switch activeBingDateKey');
    assert.strictEqual(world.sharedSettings.bingLastRotationAt, startedAt, 'Auto-replenish must NOT reset bingLastRotationAt');
    assert(world.sharedSettings.onlineWallpapers.some((w) => w.dateKey === '20261223' && w.hasData), 'Auto-replenish must cache newest image');
  }

  // Case 5 (P2-3 color mode guard): stale pre-lock snapshot says bgMode='wallpaper', but DB inside lock switched to 'color' -> 0 requests
  {
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'color',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '20261223',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: false },
        ],
      },
    });
    const tabStale = world.createTab({
      ...world.sharedSettings,
      bgMode: 'wallpaper',
    });
    await tabStale.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.fetchFeed, 0);
    assert.deepStrictEqual(world.calls.downloads, [], 'In-lock re-read must abort auto-sync when bgMode switched to color');
  }

  // Case 6 (P1-2 lock split): Chrome Store cross-tab disable completes immediately while tab B is blocked on first image
  {
    let releaseFirst;
    let firstStarted;
    const firstDownloadStarted = new Promise((resolve) => { firstStarted = resolve; });
    const firstDownloadGate = new Promise((resolve) => { releaseFirst = resolve; });
    const world = createSharedWorld({
      isChromeStore: true,
      hasPermission: true,
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '20261223',
        bingDailyAppliedDate: '',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: false },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
          { id: 'bing:20261220', dateKey: '20261220', imageUrl: 'https://www.bing.com/3.jpg', hasData: false },
        ],
      },
      async onDownload(item, signal) {
        if (item.id === 'bing:20261223') {
          firstStarted();
          await new Promise((resolve, reject) => {
            if (signal?.aborted) return reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
            firstDownloadGate.then(resolve);
          });
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tabB = world.createTab();
    const tabA = world.createTab();
    const resumePromise = tabB.api.maybeAutoSyncOnStartup();
    await firstDownloadStarted;

    tabA.toggleEl.checked = false;
    const changeListener = tabA.toggleEl.listeners.change[0];
    changeListener();
    for (let i = 0; i < 40 && (tabA.toggleEl.disabled || world.calls.revokePermission === 0); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.strictEqual(world.calls.revokePermission, 1, 'Tab A must revoke permission immediately while first image is still blocked');
    assert.strictEqual(tabA.toggleEl.checked, false, 'Tab A toggle must immediately reflect unchecked state');
    assert.strictEqual(tabA.toggleEl.disabled, false, 'Tab A disable must finish without waiting for download lock');
    assert(world.calls.abortedDownloads.includes('bing:20261223'), 'Tab B in-flight download must be aborted via cross-tab signal');
    releaseFirst();
    await resumePromise;
    assert.deepStrictEqual(world.calls.downloads, ['bing:20261223'], 'Tab B must never request images 2..4 after tab A disabled Bing');
  }

  // Case 7 (P2-4 cross-tab dedup): concurrent cold start + mid-sync tab open -> 1 feed request, 1 download per image
  {
    let releaseSecond;
    let secondStarted;
    const secondDownloadStarted = new Promise((resolve) => { secondStarted = resolve; });
    const secondDownloadGate = new Promise((resolve) => { releaseSecond = resolve; });
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '',
        bingDailyAppliedDate: '',
        bingManualOverrideDate: '',
        activeBingDateKey: '',
        wallpapers: [],
        onlineWallpapers: [],
      },
      async onDownload(item) {
        if (item.id === 'bing:20261222') {
          secondStarted();
          await secondDownloadGate;
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tabA = world.createTab();
    const tabColdB = world.createTab();
    const runA = tabA.api.maybeAutoSyncOnStartup();
    const runColdB = tabColdB.api.maybeAutoSyncOnStartup();
    await secondDownloadStarted;
    const tabMidC = world.createTab();
    const runMidC = tabMidC.api.maybeAutoSyncOnStartup();
    releaseSecond();
    await Promise.all([runA, runColdB, runMidC]);
    assert.strictEqual(world.calls.fetchFeed, 1, 'Concurrent cold starts must fetch feed JSON at most once');
    assert.deepStrictEqual(
      [...world.calls.downloads].sort(),
      ['bing:20261220', 'bing:20261221', 'bing:20261222', 'bing:20261223'],
      'Each Bing image must be downloaded exactly once across concurrent tabs',
    );
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261223');
    assert.strictEqual(world.sharedSettings.bingDailyAppliedDate, '20261223');
  }

  // Case 8 (P2-5 single-image 404): item #2 returns 404 -> #3 and #4 still cache, new tabs honor shared per-item backoff
  {
    let failSecondWith404 = true;
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '20261223',
        bingDailyAppliedDate: '20261223',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: true },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
          { id: 'bing:20261220', dateKey: '20261220', imageUrl: 'https://www.bing.com/3.jpg', hasData: false },
        ],
      },
      async onDownload(item) {
        if (item.id === 'bing:20261222' && failSecondWith404) {
          throw Object.assign(new Error('Bing image download failed: 404'), { status: 404, isItemError: true });
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tab1 = world.createTab();
    await tab1.api.maybeAutoSyncOnStartup();
    assert.deepStrictEqual(world.calls.downloads, ['bing:20261222', 'bing:20261221', 'bing:20261220']);
    assert.strictEqual(world.sharedSettings.onlineWallpapers.filter((w) => w.hasData).length, 3, '404 on image #2 must not block caching images #3 and #4');

    await world.createTab().api.maybeAutoSyncOnStartup();
    await world.createTab().api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.downloads.length, 3, 'New tabs must honor shared per-item backoff for 404 image #2');

    failSecondWith404 = false;
    world.advanceMs(20_000);
    await world.createTab().api.maybeAutoSyncOnStartup();
    assert.deepStrictEqual(world.calls.downloads, ['bing:20261222', 'bing:20261221', 'bing:20261220', 'bing:20261222']);
    assert.strictEqual(world.sharedSettings.onlineWallpapers.filter((w) => w.hasData).length, 4);
  }

  // Case 9 (Issue #34 mid-feed transitions): Switching to fixed, local, color, or turning off autoReplenish while awaiting feed must make 0 image downloads
  for (const [label, initialPatch, midFlightPatch] of [
    ['to-fixed', { bingSwitchMode: 'daily' }, { bingSwitchMode: 'fixed' }],
    ['to-local', { bingSwitchMode: 'daily' }, { wallpaperSource: 'local' }],
    ['to-color', { bingSwitchMode: 'daily' }, { bgMode: 'color' }],
    ['disable-replenish', { bingSwitchMode: 'timed', bingAutoReplenish: true }, { bingAutoReplenish: false }],
  ]) {
    let markFeedStarted;
    let releaseFeed;
    const feedStarted = new Promise((resolve) => { markFeedStarted = resolve; });
    const feedGate = new Promise((resolve) => { releaseFeed = resolve; });
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingAutoReplenish: false,
        bingLastSyncDate: '20261222',
        bingDailyAppliedDate: '20261222',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261222',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/t1.jpg', hasData: true },
        ],
        ...initialPatch,
      },
      async onFetchFeed({ defaultFeed }) {
        markFeedStarted();
        await feedGate;
        return defaultFeed;
      },
    });
    const tab = world.createTab();
    const runPromise = tab.api.maybeAutoSyncOnStartup();
    await feedStarted;
    Object.assign(world.sharedSettings, midFlightPatch);
    Object.assign(tab.settings, midFlightPatch);
    releaseFeed();
    await runPromise;
    assert.strictEqual(world.calls.fetchFeed, 1);
    assert.deepStrictEqual(world.calls.downloads, [], `Mid-feed ${label} must make 0 image downloads`);
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261222', `Mid-feed ${label} must preserve previous wallpaper`);
  }

  // Case 10 (Follow-up P2-2): Queued manual refresh disables button immediately, deduplicates repeated clicks, and does not overwrite later bgMode='color' or activeBingDateKey
  {
    let markSecondStarted;
    let releaseSecond;
    const secondStarted = new Promise((resolve) => { markSecondStarted = resolve; });
    const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '20261223',
        bingDailyAppliedDate: '20261223',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: true },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
          { id: 'bing:20261220', dateKey: '20261220', imageUrl: 'https://www.bing.com/3.jpg', hasData: false },
        ],
      },
      async onDownload(item) {
        if (item.id === 'bing:20261222') {
          markSecondStarted();
          await secondGate;
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tabA = world.createTab();
    const tabB = world.createTab();
    const runA = tabA.api.maybeAutoSyncOnStartup();
    await secondStarted;

    const clickRefresh = tabB.refreshBtn.listeners.click[0];
    clickRefresh();
    assert.strictEqual(tabB.refreshBtn.disabled, true, 'Refresh button must disable immediately while queued for download lock');
    clickRefresh();

    world.sharedSettings.bgMode = 'color';
    world.sharedSettings.activeBingDateKey = '20261221';
    tabB.settings.bgMode = 'color';
    tabB.settings.activeBingDateKey = '20261221';
    releaseSecond();
    await runA;
    for (let i = 0; i < 60 && tabB.refreshBtn.disabled; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.strictEqual(tabB.refreshBtn.disabled, false);
    assert.strictEqual(world.calls.fetchFeed, 1, 'Repeated refresh clicks while queued must coalesce into a single feed request');
    assert.strictEqual(world.sharedSettings.bgMode, 'color', 'Queued manual refresh must not overwrite later bgMode=color');
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261221', 'Manual refresh must never switch activeBingDateKey');
  }

  // Case 11 (Follow-up P2-3): Corrupted legacy JSON in Chrome Store allows explicit toggle re-authorization while preserving cross-tab version check
  {
    const world = createSharedWorld({
      isChromeStore: true,
      hasPermission: false,
      initialBingEnabledPref: { value: undefined, version: '__corrupt_legacy__', failed: true },
      initialSettings: {
        bgMode: 'color',
        wallpaperSource: 'local',
        bingEnabled: false,
        bingHasEverEnabled: false,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '',
        activeBingDateKey: '',
        wallpapers: [],
        onlineWallpapers: [],
      },
    });
    const tab = world.createTab();
    tab.toggleEl.checked = true;
    tab.toggleEl.listeners.change[0]();
    for (let i = 0; i < 60 && world.bingEnabledPref.value !== true; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.strictEqual(world.calls.requestPermission, 1, 'Corrupted legacy JSON must still allow explicit Chrome Store Bing authorization');
    assert.strictEqual(world.bingEnabledPref.value, true, 'Independent bingEnabled key must be saved after authorization');
    assert.strictEqual(world.bingEnabledPref.failed, false);

    let releasePrompt;
    let promptStarted;
    const promptReady = new Promise((resolve) => { promptStarted = resolve; });
    const promptGate = new Promise((resolve) => { releasePrompt = resolve; });
    const raceWorld = createSharedWorld({
      isChromeStore: true,
      hasPermission: false,
      initialBingEnabledPref: { value: undefined, version: '__corrupt_legacy__', failed: true },
      initialSettings: {
        bgMode: 'color',
        wallpaperSource: 'local',
        bingEnabled: false,
        bingHasEverEnabled: false,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '',
        activeBingDateKey: '',
        wallpapers: [],
        onlineWallpapers: [],
      },
      async onRequestPermission() {
        promptStarted();
        await promptGate;
        return true;
      },
    });
    const raceTabA = raceWorld.createTab();
    const raceTabB = raceWorld.createTab();
    raceTabA.toggleEl.checked = true;
    raceTabA.toggleEl.listeners.change[0]();
    await promptReady;
    raceTabB.writeBingPref('bingEnabled', false);
    releasePrompt();
    for (let i = 0; i < 60 && raceWorld.calls.revokePermission === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.strictEqual(raceWorld.calls.revokePermission, 1, 'Cross-tab version mismatch during corrupt-legacy prompt must revoke permission');
    assert.strictEqual(raceWorld.bingEnabledPref.value, false);
  }

  // Case 12 (Follow-up P3-4): IndexedDB storage failure must not produce unhandled rejection; manual refresh shows storage-unavailable toast
  {
    const world = createSharedWorld({
      failEnsureLibrary: true,
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '',
        activeBingDateKey: '',
        wallpapers: [],
        onlineWallpapers: [],
      },
    });
    const tab = world.createTab();
    await tab.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.fetchFeed, 0);
    assert.strictEqual(world.calls.toasts.length, 0, 'Startup auto-sync storage error must exit silently without toast or rejection');

    tab.refreshBtn.listeners.click[0]();
    for (let i = 0; i < 60 && world.calls.toasts.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.strictEqual(world.calls.toasts[0]?.msg, 'error.wallpaperStorageUnavailable', 'Manual refresh must notify user when storage is unavailable');
    assert.strictEqual(world.calls.toasts[0]?.opts?.isError, true);
  }

  // Case 13 (Issue #34 re-enable & daily failure): Re-enabling Bing when previous mode was 'fixed' makes 0 auto requests; daily latest download error preserves old image & does not mark applied
  {
    const world = createSharedWorld({
      initialBingEnabledPref: { value: false, version: 'v0', failed: false },
      initialSettings: {
        bgMode: 'color',
        wallpaperSource: 'local',
        bingEnabled: false,
        bingHasEverEnabled: true,
        bingSwitchMode: 'fixed',
        bingAutoReplenish: false,
        bingLastSyncDate: '20261220',
        activeBingDateKey: '20261220',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261220', dateKey: '20261220', imageUrl: 'https://www.bing.com/old.jpg', hasData: true },
        ],
      },
    });
    const tab = world.createTab();
    tab.toggleEl.checked = true;
    tab.toggleEl.listeners.change[0]();
    for (let i = 0; i < 60 && world.sharedSettings.bingEnabled !== true; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(world.sharedSettings.bingSwitchMode, 'fixed', 'Re-enabling Bing must preserve prior switch mode');
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261220', 'Re-enabling Bing must preserve prior selection');
    assert.strictEqual(world.calls.fetchFeed, 0, 'Re-enabling Bing in fixed mode must make 0 automatic feed requests');
    assert.deepStrictEqual(world.calls.downloads, [], 'Re-enabling Bing in fixed mode must make 0 automatic downloads');
  }

  {
    let failLatest = true;
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '20261222',
        bingDailyAppliedDate: '20261222',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261222',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/t1.jpg', hasData: true },
        ],
      },
      async onDownload(item) {
        if (item.id === 'bing:20261223' && failLatest) {
          throw Object.assign(new Error('Decode failed'), { isItemError: true });
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tab1 = world.createTab();
    await tab1.api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261222', 'Failed decode of today image must preserve yesterday image');
    assert.strictEqual(world.sharedSettings.bingDailyAppliedDate, '20261222', 'Failed decode must NOT misrecord bingDailyAppliedDate=today');

    // Within backoff window, another tab does not hammer failed latest image
    const callsAfterFail = world.calls.downloads.length;
    await world.createTab().api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.downloads.length, callsAfterFail, 'Backed-off failed today image must not retry immediately');

    // After backoff expires and image recovers, next tab switches to today cleanly without refetching feed
    failLatest = false;
    world.advanceMs(20_000);
    await world.createTab().api.maybeAutoSyncOnStartup();
    assert.strictEqual(world.calls.fetchFeed, 1, 'Retry of today image after backoff must reuse today feed');
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261223');
    assert.strictEqual(world.sharedSettings.bingDailyAppliedDate, '20261223');
  }

  // Case 14 (PR #35 P2 review): Manual pick of uncached older image during in-flight daily auto-sync aborts auto-sync,
  // prevents D0 commit or remaining background downloads if D3 fails, honors canAutoNetwork override, and aborts stale picks
  {
    let markD0Started;
    let releaseD0;
    const d0Started = new Promise((resolve) => { markD0Started = resolve; });
    const d0Gate = new Promise((resolve) => { releaseD0 = resolve; });
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'daily',
        bingLastSyncDate: '20261223',
        bingDailyAppliedDate: '20261222',
        bingManualOverrideDate: '',
        activeBingDateKey: '20261222',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: false },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: true },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
          { id: 'bing:20261220', dateKey: '20261220', imageUrl: 'https://www.bing.com/3.jpg', hasData: false },
        ],
      },
      async onDownload(item, signal) {
        if (item.id === 'bing:20261223') {
          markD0Started();
          await d0Gate;
          if (signal?.aborted) {
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          }
          return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
        }
        if (item.id === 'bing:20261221') {
          throw Object.assign(new Error('Not found'), { status: 404, isItemError: true });
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tab = world.createTab();
    assert.strictEqual(tab.api.canAutoNetwork({ ...tab.settings, bingManualOverrideDate: '20261223' }), false, 'canAutoNetwork must be false during same-day daily manual override');
    assert.strictEqual(tab.api.canAutoNetwork(tab.settings), true, 'canAutoNetwork must be true for non-overridden daily mode');

    const autoSyncPromise = tab.api.maybeAutoSyncOnStartup();
    await d0Started;

    // Simulate user clicking uncached 20261221 in #bing-gallery while D0 is still in flight
    const clickGallery = tab.bingGalleryEl.listeners.click[0];
    clickGallery({
      target: {
        closest(sel) {
          if (sel === '.bing-thumb') return { dataset: { id: 'bing:20261221' } };
          if (sel === '[data-bing-action]') return { dataset: { bingAction: 'activate' } };
          return null;
        },
      },
    });
    releaseD0();
    await autoSyncPromise;
    await new Promise((r) => setTimeout(r, 20));

    assert(world.calls.abortedDownloads.includes('bing:20261223'), 'Manual Bing pick must abort in-flight daily auto-sync download');
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261222', 'Failed manual pick must preserve pre-pick wallpaper rather than committing D0');
    assert.strictEqual(world.sharedSettings.bingDailyAppliedDate, '20261222', 'Aborted auto-sync must not mark bingDailyAppliedDate=today');
    assert.strictEqual(world.calls.downloads.includes('bing:20261220'), false, 'Aborted daily auto-sync must not continue background caching remaining items');
    assert(world.calls.toasts.some((item) => item.msg === 'toast.bingSyncFailed'), 'Failed manual pick must show error toast');
  }

  // Case 15 (PR #35 P2 & P3 review): Rapid second pick / mode switch aborts prior pick; syncUI only snaps newly revealed containers
  {
    let markPick1Started;
    let releasePick1;
    const pick1Started = new Promise((resolve) => { markPick1Started = resolve; });
    const pick1Gate = new Promise((resolve) => { releasePick1 = resolve; });
    const world = createSharedWorld({
      initialSettings: {
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingSwitchMode: 'timed',
        bingRotationInterval: '1h',
        bingRotationOrder: 'sequence',
        bingAutoReplenish: false,
        bingLastSyncDate: '20261223',
        activeBingDateKey: '20261223',
        wallpapers: [],
        onlineWallpapers: [
          { id: 'bing:20261223', dateKey: '20261223', imageUrl: 'https://www.bing.com/0.jpg', hasData: true },
          { id: 'bing:20261222', dateKey: '20261222', imageUrl: 'https://www.bing.com/1.jpg', hasData: false },
          { id: 'bing:20261221', dateKey: '20261221', imageUrl: 'https://www.bing.com/2.jpg', hasData: false },
        ],
      },
      async onDownload(item, signal) {
        if (item.id === 'bing:20261222') {
          markPick1Started();
          await new Promise((resolve, reject) => {
            if (signal?.aborted) return reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
            pick1Gate.then(resolve);
          });
        }
        return { data: 'data:image/webp;base64,AAAA', thumbnail: 'data:image/webp;base64,AAAA', brightness: 0.5, complexity: 0.2 };
      },
    });
    const tab = world.createTab();
    const clickGallery = tab.bingGalleryEl.listeners.click[0];
    clickGallery({
      target: {
        closest(sel) {
          if (sel === '.bing-thumb') return { dataset: { id: 'bing:20261222' } };
          if (sel === '[data-bing-action]') return { dataset: { bingAction: 'activate' } };
          return null;
        },
      },
    });
    await pick1Started;
    // Rapidly pick 20261221 -> must abort 20261222 download without error toast and commit 20261221
    clickGallery({
      target: {
        closest(sel) {
          if (sel === '.bing-thumb') return { dataset: { id: 'bing:20261221' } };
          if (sel === '[data-bing-action]') return { dataset: { bingAction: 'activate' } };
          return null;
        },
      },
    });
    releasePick1();
    for (let i = 0; i < 40 && world.sharedSettings.activeBingDateKey !== '20261221'; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert(world.calls.abortedDownloads.includes('bing:20261222'), 'Second rapid Bing pick must abort prior in-flight pick download');
    assert.strictEqual(world.sharedSettings.activeBingDateKey, '20261221');
    assert.strictEqual(world.calls.toasts.length, 0, 'Aborted prior pick must not display failure toast');

    // P3 segmented indicator sync check: visible syncUI with no newly revealed section must NOT instant-snap bingPanel
    tab.panelEl.hidden = false;
    tab.bingEnabledOptionsEl.hidden = false;
    tab.bingTimedOptionsEl.hidden = false;
    tab.segmentedSyncCalls.length = 0;
    tab.api.syncUI();
    assert.strictEqual(tab.segmentedSyncCalls.length, 0, 'syncUI on already-visible Bing controls must not force instant segmented indicator snap');

    // Revealing bingTimedOptions (hidden: true -> false) snaps only bingTimedOptions, never bingPanel
    tab.bingTimedOptionsEl.hidden = true;
    tab.api.syncUI();
    assert.deepStrictEqual(
      tab.segmentedSyncCalls,
      [{ id: 'bing-timed-options', opts: { instant: true } }],
      'Revealing bing-timed-options must instant-snap only bing-timed-options',
    );
  }

  // Case 16: First-time enable in Chrome Store must not let refreshAvailability() clobber bingHasEverEnabled before setBingEnabled applies Daily mode
  {
    const world = createSharedWorld({
      isChromeStore: true,
      hasPermission: false,
      initialBingEnabledPref: { value: false, version: 'v0', failed: false },
      initialSettings: {
        bgMode: 'color',
        wallpaperSource: 'local',
        bingEnabled: false,
        bingHasEverEnabled: false,
        bingSwitchMode: 'fixed',
        bingLastSyncDate: '',
        activeBingDateKey: '',
        wallpapers: [],
        onlineWallpapers: [],
      },
    });
    const tab = world.createTab();
    tab.toggleEl.checked = true;
    tab.toggleEl.listeners.change[0]();
    for (let i = 0; i < 60 && world.sharedSettings.bingSwitchMode !== 'daily'; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.strictEqual(world.sharedSettings.bingEnabled, true);
    assert.strictEqual(world.sharedSettings.bingHasEverEnabled, true);
    assert.strictEqual(world.sharedSettings.bingSwitchMode, 'daily', 'First enable must enter daily mode even if refreshAvailability fires on pref write');
    assert.strictEqual(world.sharedSettings.wallpaperSource, 'bing');
    assert.strictEqual(world.sharedSettings.bgMode, 'wallpaper');
  }
}

async function assertBingLibraryRotation() {
  const assetsSource = fs.readFileSync(path.join(root, 'js', 'assets.js'), 'utf8');
  const localStore = new Map();
  const dbStores = new Map();
  let dbVersionCreated = false;

  function makeStoreHandle(storeObj) {
    const req = (value) => {
      const r = { onsuccess: null, onerror: null, result: value };
      queueMicrotask(() => r.onsuccess?.());
      return r;
    };
    return {
      get(key) { return req(storeObj.records.get(key)); },
      getAll() { return req(Array.from(storeObj.records.values())); },
      getAllKeys() { return req(Array.from(storeObj.records.keys())); },
      getKey(key) { return req(storeObj.records.has(key) ? key : undefined); },
      add(val) {
        const key = storeObj.keyPath ? val[storeObj.keyPath] : val.id;
        storeObj.records.set(key, structuredClone(val));
        return req(key);
      },
      put(val, explicitKey) {
        const key = storeObj.keyPath ? val[storeObj.keyPath] : explicitKey;
        storeObj.records.set(key, structuredClone(val));
        return req(key);
      },
      delete(key) {
        storeObj.records.delete(key);
        return req(undefined);
      },
    };
  }

  const mockIndexedDB = {
    open(_name, _version) {
      const request = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
      const db = {
        objectStoreNames: { contains(name) { return dbStores.has(name); } },
        createObjectStore(name, opts) {
          if (!dbStores.has(name)) {
            dbStores.set(name, { keyPath: opts?.keyPath || null, records: new Map() });
          }
          return dbStores.get(name);
        },
        close() {},
        transaction(names) {
          const tx = { oncomplete: null, onabort: null, error: null, _aborted: false };
          tx.objectStore = (name) => makeStoreHandle(dbStores.get(name));
          tx.abort = () => {
            tx._aborted = true;
            queueMicrotask(() => tx.onabort?.());
          };
          setTimeout(() => { if (!tx._aborted) tx.oncomplete?.(); }, 0);
          return tx;
        },
      };
      request.result = db;
      queueMicrotask(() => {
        if (!dbVersionCreated) {
          dbVersionCreated = true;
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
  };

  function createSandbox() {
    const sb = {
      Date,
      Math,
      JSON,
      Blob,
      Uint8Array,
      atob,
      crypto: globalThis.crypto,
      indexedDB: mockIndexedDB,
      localStorage: {
        getItem(k) { return localStore.has(k) ? localStore.get(k) : null; },
        setItem(k, v) { localStore.set(k, String(v)); },
        removeItem(k) { localStore.delete(k); },
      },
      window: {
        __willowWallpaperPolicy: policy,
        __willowPreferences: {
          readLegacy() { return {}; },
          clearMigratedWallpaperData() {},
        },
      },
      setTimeout,
      clearTimeout,
      queueMicrotask,
      Promise,
    };
    vm.runInNewContext(assetsSource, sb, { filename: 'js/assets.js' });
    return sb.window.__wallpaperAssets;
  }

  const formatDateKey = (offsetDays) => {
    const d = new Date(Date.now() - offsetDays * 24 * 60 * 60 * 1000);
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  };
  const [dk0, dk1, dk2] = [formatDateKey(0), formatDateKey(1), formatDateKey(2)];

  let assets = createSandbox();
  await assets.initialize('旧壁纸');
  await assets.upsertOnlineWallpapers([
    {
      id: `bing:${dk0}`,
      provider: 'bing',
      dateKey: dk0,
      title: 'Day 0',
      copyright: 'Day 0',
      imageUrl: 'https://www.bing.com/d0.jpg',
      uhdImageUrl: 'https://www.bing.com/d0_uhd.jpg',
    },
    {
      id: `bing:${dk1}`,
      provider: 'bing',
      dateKey: dk1,
      title: 'Day 1',
      copyright: 'Day 1',
      imageUrl: 'https://www.bing.com/d1.jpg',
      uhdImageUrl: 'https://www.bing.com/d1_uhd.jpg',
    },
    {
      id: `bing:${dk2}`,
      provider: 'bing',
      dateKey: dk2,
      title: 'Day 2',
      copyright: 'Day 2',
      imageUrl: 'https://www.bing.com/d2.jpg',
      uhdImageUrl: 'https://www.bing.com/d2_uhd.jpg',
    },
  ], { syncDate: dk0 });

  for (const dk of [dk0, dk1, dk2]) {
    await assets.setOnlineWallpaperAsset(`bing:${dk}`, {
      data: 'data:image/png;base64,AAAA',
      thumbnail: 'data:image/png;base64,AAAA',
      brightness: 0.5,
      complexity: 0.2,
    });
  }
  await assets.selectBingWallpaper(dk0, { localDateKey: dk0 });
  await assets.setBingSwitchConfig({ bingSwitchMode: 'timed', bingRotationInterval: '30m', bingRotationOrder: 'sequence' });

  // Inject an expired 20-day orphan record in onlineWallpapers store to verify initialize() prunes it cleanly
  dbStores.get('onlineWallpapers').records.set('bing:20260101', {
    id: 'bing:20260101',
    dateKey: '20260101',
    fetchedAt: Date.now() - 20 * 24 * 60 * 60 * 1000,
    data: 'data:image/png;base64,AAAA',
  });

  // Simulate reopening extension: 0 local wallpapers must preserve Bing timed config & prune expired orphan cache
  assets = createSandbox();
  const reopened = await assets.initialize('旧壁纸');
  assert.strictEqual(reopened.wallpapers.length, 0);
  assert.strictEqual(reopened.bingSwitchMode, 'timed', 'Zero local wallpapers must preserve Bing timed mode across reopen');
  assert.strictEqual(reopened.bingRotationInterval, '30m');
  assert.strictEqual(dbStores.get('onlineWallpapers').records.has('bing:20260101'), false, 'Expired >14d orphan Bing record must be pruned on startup');

  // Rotate sequentially through cached Bing items
  const baseTs = reopened.bingLastRotationAt;
  const seq1 = await assets.rotateIfDue(baseTs + 31 * 60 * 1000);
  assert.strictEqual(seq1.changed, true);
  assert.strictEqual(seq1.state.activeBingDateKey, dk1);

  const seq2 = await assets.rotateIfDue(baseTs + 62 * 60 * 1000);
  assert.strictEqual(seq2.changed, true);
  assert.strictEqual(seq2.state.activeBingDateKey, dk2);

  // Switch to random mode and verify 2 full rounds (6 switches) have no repeats within a round and no cross-round duplicate
  await assets.setBingSwitchConfig({ bingRotationOrder: 'random' });
  const randStart = (await assets.getLibrary()).activeBingDateKey;
  let tsCursor = (await assets.getLibrary()).bingLastRotationAt;
  const round1 = [randStart];
  for (let i = 0; i < 2; i += 1) {
    tsCursor += 31 * 60 * 1000;
    const r = await assets.rotateIfDue(tsCursor);
    assert.strictEqual(r.changed, true);
    round1.push(r.state.activeBingDateKey);
  }
  assert.strictEqual(new Set(round1).size, 3, `Round 1 must visit all 3 images without repeat: ${JSON.stringify(round1)}`);
  const round2 = [];
  for (let i = 0; i < 3; i += 1) {
    tsCursor += 31 * 60 * 1000;
    const r = await assets.rotateIfDue(tsCursor);
    assert.strictEqual(r.changed, true);
    round2.push(r.state.activeBingDateKey);
  }
  assert.strictEqual(new Set(round2).size, 3, `Round 2 must visit all 3 images without repeat: ${JSON.stringify(round2)}`);
  assert.notStrictEqual(round2[0], round1[2], `Cross-round boundary must not repeat: ${JSON.stringify([round1, round2])}`);

  // Verify Phase 4 IndexedDB Blob storage & legacy data:image/... backward compatibility + hash dedup
  const storedBingRec = dbStores.get('onlineWallpapers').records.get(`bing:${dk0}`);
  assert(storedBingRec.data instanceof Blob, 'New Bing wallpaper records must be stored as native Blob in IndexedDB');
  assert(storedBingRec.thumbnail instanceof Blob, 'New Bing thumbnails must be stored as native Blob in IndexedDB');

  const sampleDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const addBlobRes = await assets.addWallpaper({
    id: 'local-blob-1',
    data: sampleDataUrl,
    name: 'sample.png',
    sourcePath: 'sample.png',
    brightness: 0.5,
    complexity: 0.1,
    createdAt: Date.now(),
  }, sampleDataUrl, false);
  assert.strictEqual(addBlobRes.added, 'local-blob-1');
  assert(dbStores.get('wallpapers').records.get('local-blob-1').data instanceof Blob, 'Local wallpaper must be stored as Blob');
  assert(dbStores.get('thumbnails').records.get('local-blob-1') instanceof Blob, 'Local thumbnail must be stored as Blob');

  const dupBlobRes = await assets.addWallpaper({
    id: 'local-blob-dup',
    data: new Blob([Uint8Array.from(atob(sampleDataUrl.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/png' }),
    name: 'sample.png',
    sourcePath: 'sample.png',
    brightness: 0.5,
    complexity: 0.1,
    createdAt: Date.now(),
  }, sampleDataUrl, false);
  assert.strictEqual(dupBlobRes.duplicate, true, 'Identical Blob wallpaper must deduplicate against stored Blob');

  const legacyDataUrl = 'data:image/png;base64,AAAA';
  dbStores.get('wallpapers').records.set('legacy-wall-1', {
    id: 'legacy-wall-1',
    name: 'legacy.png',
    sourcePath: 'legacy.png',
    data: legacyDataUrl,
    brightness: 0.4,
    complexity: 0.2,
    createdAt: Date.now(),
  });
  dbStores.get('thumbnails').records.set('legacy-wall-1', legacyDataUrl);
  const libRec = dbStores.get('library').records.get('state');
  libRec.wallpapers.push({
    id: 'legacy-wall-1',
    name: 'legacy.png',
    sourcePath: 'legacy.png',
    brightness: 0.4,
    complexity: 0.2,
    createdAt: Date.now(),
  });
  const readLegacyRec = await assets.get('legacy-wall-1');
  assert.strictEqual(readLegacyRec.data, legacyDataUrl, 'Legacy data: wallpaper record must remain readable');
  const readLegacyThumb = await assets.getThumbnail('legacy-wall-1');
  assert.strictEqual(readLegacyThumb, legacyDataUrl, 'Legacy data: thumbnail record must remain readable');
  const dupAgainstLegacy = await assets.addWallpaper({
    id: 'legacy-dup-new',
    data: legacyDataUrl,
    name: 'legacy.png',
    sourcePath: 'legacy.png',
    brightness: 0.4,
    complexity: 0.2,
    createdAt: Date.now(),
  }, legacyDataUrl, false);
  assert.strictEqual(dupAgainstLegacy.duplicate, true, 'New Blob import must deduplicate against legacy data: string record');

  // Verify upsertOnlineWallpapers never changes activeBingDateKey or bingLastRotationAt
  await assets.selectBingWallpaper(dk1, { localDateKey: dk0 });
  const beforeUpsert = await assets.getLibrary();
  const upsertKeep = await assets.upsertOnlineWallpapers([
    { id: `bing:${dk0}`, provider: 'bing', dateKey: dk0, title: 'Day 0', imageUrl: 'https://www.bing.com/d0.jpg' },
    { id: `bing:${dk1}`, provider: 'bing', dateKey: dk1, title: 'Day 1', imageUrl: 'https://www.bing.com/d1.jpg' },
  ], { syncDate: dk0 });
  assert.strictEqual(upsertKeep.state.activeBingDateKey, dk1, 'upsertOnlineWallpapers must never switch activeBingDateKey');
  assert.strictEqual(upsertKeep.state.bingLastRotationAt, beforeUpsert.bingLastRotationAt, 'upsertOnlineWallpapers must never reset bingLastRotationAt');

  // Verify 14-day active-selection exemption: expired active image stays while selected/enabled, pruned on reselect or Bing disable, local copy unaffected
  const expiredKey = formatDateKey(20);
  const expiredTime = Date.now() - 20 * 24 * 60 * 60 * 1000;
  dbStores.get('onlineWallpapers').records.set(`bing:${expiredKey}`, {
    id: `bing:${expiredKey}`,
    provider: 'bing',
    dateKey: expiredKey,
    title: 'Expired Active',
    imageUrl: 'https://www.bing.com/exp.jpg',
    fetchedAt: expiredTime,
    hasData: true,
    data: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    thumbnail: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
  });
  const expiredOtherKey = formatDateKey(21);
  dbStores.get('onlineWallpapers').records.set(`bing:${expiredOtherKey}`, {
    id: `bing:${expiredOtherKey}`,
    provider: 'bing',
    dateKey: expiredOtherKey,
    title: 'Expired Non-Active',
    imageUrl: 'https://www.bing.com/exp2.jpg',
    fetchedAt: expiredTime,
    hasData: true,
    data: new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' }),
  });
  const stateRef = dbStores.get('library').records.get('state');
  stateRef.activeBingDateKey = expiredKey;
  stateRef.bingSwitchMode = 'fixed';
  stateRef.onlineWallpapers.push(
    { id: `bing:${expiredKey}`, dateKey: expiredKey, hasData: true, fetchedAt: expiredTime },
    { id: `bing:${expiredOtherKey}`, dateKey: expiredOtherKey, hasData: true, fetchedAt: expiredTime },
  );
  // Save expired active image to local before testing prune
  await assets.saveOnlineToLocal(`bing:${expiredKey}`);
  const afterStartupPrune = await createSandbox().initialize('旧壁纸');
  assert(afterStartupPrune.onlineWallpapers.some((w) => w.dateKey === expiredKey), 'Active expired Bing image must remain exempted');
  assert(!afterStartupPrune.onlineWallpapers.some((w) => w.dateKey === expiredOtherKey), 'Non-active expired Bing image must be pruned');
  // Switching to local keeps Bing selection & exemption
  await assets.useSource('local');
  const afterLocalReopen = await createSandbox().initialize('旧壁纸');
  assert(afterLocalReopen.onlineWallpapers.some((w) => w.dateKey === expiredKey), 'Active Bing image stays exempted while viewing local');
  // Selecting another Bing image immediately prunes the previously exempted expired image
  await assets.selectBingWallpaper(dk0, { localDateKey: dk0 });
  assert.strictEqual(dbStores.get('onlineWallpapers').records.has(`bing:${expiredKey}`), false, 'Reselecting another Bing image must prune previously exempted expired image');
  assert(
    (await assets.getLibrary()).wallpapers.some((w) => w.sourcePath === `bing:${expiredKey}`),
    'Favorited local copy must remain untouched after Bing cache prune',
  );

  // Also test disabling Bing immediately prunes an exempted expired active image
  dbStores.get('onlineWallpapers').records.set(`bing:${expiredKey}`, {
    id: `bing:${expiredKey}`,
    provider: 'bing',
    dateKey: expiredKey,
    title: 'Expired Active 2',
    imageUrl: 'https://www.bing.com/exp.jpg',
    fetchedAt: expiredTime,
    hasData: true,
    data: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    thumbnail: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
  });
  const libBeforeDisable = dbStores.get('library').records.get('state');
  libBeforeDisable.activeBingDateKey = expiredKey;
  libBeforeDisable.onlineWallpapers.push({ id: `bing:${expiredKey}`, dateKey: expiredKey, hasData: true, fetchedAt: expiredTime });
  await assets.setBingConfig({ bingEnabled: false });
  assert.strictEqual(dbStores.get('onlineWallpapers').records.has(`bing:${expiredKey}`), false, 'Disabling Bing must remove exemption and prune expired active image');
}

async function assertIssue34MigrationAndRules() {
  const assetsSource = fs.readFileSync(path.join(root, 'js', 'assets.js'), 'utf8');

  function makeHarness({
    initialV1Library = null,
    initialOnlineRecords = [],
    initialLocalRecords = [],
    isChromeStore = false,
    bingEnabledPref = { value: undefined, version: '', failed: false },
    legacyState = { data: {}, failed: false },
    nowMs = new Date(2026, 11, 23, 12, 0, 0).getTime(),
  } = {}) {
    const localStore = new Map();
    const dbStores = new Map();
    let dbVersionCreated = false;
    let currentNow = nowMs;

    const operations = [];
    function makeStoreHandle(storeObj) {
      const req = (value) => {
        const r = { onsuccess: null, onerror: null, result: value };
        queueMicrotask(() => r.onsuccess?.());
        return r;
      };
      return {
        get(key) { return req(storeObj.records.get(key)); },
        getAll() { return req(Array.from(storeObj.records.values())); },
        getAllKeys() { return req(Array.from(storeObj.records.keys())); },
        getKey(key) { return req(storeObj.records.has(key) ? key : undefined); },
        add(val) {
          const key = storeObj.keyPath ? val[storeObj.keyPath] : val.id;
          storeObj.records.set(key, structuredClone(val));
          return req(key);
        },
        put(val, explicitKey) {
          const key = storeObj.keyPath ? val[storeObj.keyPath] : explicitKey;
          storeObj.records.set(key, structuredClone(val));
          return req(key);
        },
        delete(key) {
          storeObj.records.delete(key);
          return req(undefined);
        },
      };
    }

    // Serialize readwrite transactions to verify multi-tab concurrent initialization idempotency
    let txChain = Promise.resolve();
    const mockIndexedDB = {
      open() {
        const request = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
        const db = {
          objectStoreNames: { contains(name) { return dbStores.has(name); } },
          createObjectStore(name, opts) {
            if (!dbStores.has(name)) {
              dbStores.set(name, { keyPath: opts?.keyPath || null, records: new Map() });
            }
            return dbStores.get(name);
          },
          close() {},
          transaction(_names, mode) {
            const tx = { oncomplete: null, onabort: null, error: null, _aborted: false };
            const ready = mode === 'readwrite'
              ? (() => {
                let release;
                const gate = new Promise((r) => { release = r; });
                const prev = txChain;
                txChain = prev.then(() => gate);
                tx._release = release;
                return prev;
              })()
              : Promise.resolve();
            tx.objectStore = (name) => {
              const rawHandle = makeStoreHandle(dbStores.get(name));
              const wrapped = {};
              for (const fn of ['get', 'getAll', 'getAllKeys', 'getKey', 'add', 'put', 'delete']) {
                wrapped[fn] = (...args) => {
                  operations.push({ name, mode, fn });
                  const r = { onsuccess: null, onerror: null, result: undefined };
                  ready.then(() => {
                    const inner = rawHandle[fn](...args);
                    inner.onsuccess = () => { r.result = inner.result; r.onsuccess?.(); };
                  });
                  return r;
                };
              }
              return wrapped;
            };
            tx.abort = () => {
              tx._aborted = true;
              tx._release?.();
              queueMicrotask(() => tx.onabort?.());
            };
            ready.then(() => setTimeout(() => {
              if (!tx._aborted) {
                tx.oncomplete?.();
                tx._release?.();
              }
            }, 0));
            return tx;
          },
        };
        request.result = db;
        queueMicrotask(() => {
          if (!dbVersionCreated) {
            dbVersionCreated = true;
            request.onupgradeneeded?.();
            if (initialV1Library) {
              dbStores.get('library').records.set('state', structuredClone(initialV1Library));
            }
            for (const rec of initialOnlineRecords) {
              dbStores.get('onlineWallpapers').records.set(rec.id, structuredClone(rec));
            }
            for (const rec of initialLocalRecords) {
              dbStores.get('wallpapers').records.set(rec.id, structuredClone(rec));
            }
          }
          request.onsuccess?.();
        });
        return request;
      },
    };

    function createClient() {
      const sb = {
        Date: class extends Date {
          constructor(...args) { super(...(args.length ? args : [currentNow])); }
          static now() { return currentNow; }
        },
        Math,
        JSON,
        Blob,
        Uint8Array,
        atob,
        crypto: globalThis.crypto,
        indexedDB: mockIndexedDB,
        localStorage: {
          getItem(k) { return localStore.has(k) ? localStore.get(k) : null; },
          setItem(k, v) { localStore.set(k, String(v)); },
          removeItem(k) { localStore.delete(k); },
        },
        window: {
          __willowWallpaperPolicy: policy,
          __willowPreferences: {
            isChromeStore,
            readLegacyState() { return structuredClone(legacyState); },
            readLegacy() { return structuredClone(legacyState.data || {}); },
            readEntry(field) {
              if (field === 'bingEnabled') return { ...bingEnabledPref };
              return { value: undefined, version: '', failed: false };
            },
            clearMigratedWallpaperData() {},
          },
        },
        setTimeout,
        clearTimeout,
        queueMicrotask,
        Promise,
      };
      vm.runInNewContext(assetsSource, sb, { filename: 'js/assets.js' });
      return sb.window.__wallpaperAssets;
    }

    return { createClient, localStore, dbStores, operations, advanceMs(ms) { currentNow += ms; } };
  }

  const now = new Date(2026, 11, 23, 12, 0, 0).getTime();
  const prevTick = now - 3 * 60 * 60 * 1000;
  const twoBingRecords = [
    { id: 'bing:20261223', dateKey: '20261223', fetchedAt: now, hasData: true, data: 'data:image/png;base64,AAAA' },
    { id: 'bing:20261222', dateKey: '20261222', fetchedAt: now, hasData: true, data: 'data:image/png;base64,AAAA' },
  ];
  const twoLocalRecords = [
    { id: 'loc-1', name: '1.png', data: 'data:image/png;base64,AAAA', brightness: 0.4, complexity: 0.2 },
    { id: 'loc-2', name: '2.png', data: 'data:image/png;base64,AAAA', brightness: 0.4, complexity: 0.2 },
  ];

  // 4-row migration matrix + active/inactive timestamp inheritance + older-image daily override
  const matrix = [
    {
      name: 'off + autoDaily=true (viewing older Bing)',
      v1: {
        revision: 3, bgMode: 'wallpaper', wallpaperSource: 'bing', bingEnabled: true,
        wallpaperRotation: 'off', wallpaperRotationMode: 'sequence', bingAutoDaily: true,
        lastWallpaperRotationAt: prevTick, activeBingDateKey: '20261222', bingLastSyncDate: '20261223',
        activeWallpaperId: 'loc-1', wallpapers: twoLocalRecords.map(({ id, name }) => ({ id, name })),
        onlineWallpapers: twoBingRecords.map(({ id, dateKey, hasData, fetchedAt }) => ({ id, dateKey, hasData, fetchedAt })),
      },
      expect: {
        bingSwitchMode: 'daily', bingAutoReplenish: false, localSwitchMode: 'fixed',
        bingLastRotationAt: 0, localLastRotationAt: 0,
        bingManualOverrideDate: '20261223', bingManualOverrideFromMigration: true,
      },
    },
    {
      name: 'off + autoDaily=false (viewing Bing)',
      v1: {
        revision: 3, bgMode: 'wallpaper', wallpaperSource: 'bing', bingEnabled: true,
        wallpaperRotation: 'off', wallpaperRotationMode: 'random', bingAutoDaily: false,
        lastWallpaperRotationAt: prevTick, activeBingDateKey: '20261223', bingLastSyncDate: '20261223',
        activeWallpaperId: 'loc-1', wallpapers: twoLocalRecords.map(({ id, name }) => ({ id, name })),
        onlineWallpapers: twoBingRecords.map(({ id, dateKey, hasData, fetchedAt }) => ({ id, dateKey, hasData, fetchedAt })),
      },
      expect: {
        bingSwitchMode: 'fixed', bingAutoReplenish: false, localSwitchMode: 'fixed',
        bingRotationOrder: 'random', localRotationOrder: 'random',
        bingLastRotationAt: 0, localLastRotationAt: 0,
      },
    },
    {
      name: '24h + autoDaily=true (viewing Bing)',
      v1: {
        revision: 3, bgMode: 'wallpaper', wallpaperSource: 'bing', bingEnabled: true,
        wallpaperRotation: '24h', wallpaperRotationMode: 'random', bingAutoDaily: true,
        lastWallpaperRotationAt: prevTick, activeBingDateKey: '20261223', bingLastSyncDate: '20261222',
        activeWallpaperId: 'loc-1', wallpapers: twoLocalRecords.map(({ id, name }) => ({ id, name })),
        onlineWallpapers: twoBingRecords.map(({ id, dateKey, hasData, fetchedAt }) => ({ id, dateKey, hasData, fetchedAt })),
      },
      expect: {
        bingSwitchMode: 'timed', bingAutoReplenish: true, localSwitchMode: 'timed',
        bingRotationInterval: '24h', localRotationInterval: '24h',
        bingRotationOrder: 'random', localRotationOrder: 'random',
        bingLastRotationAt: prevTick, localLastRotationAt: 0,
      },
    },
    {
      name: '24h + autoDaily=false (viewing Local)',
      v1: {
        revision: 3, bgMode: 'wallpaper', wallpaperSource: 'local', bingEnabled: true,
        wallpaperRotation: '24h', wallpaperRotationMode: 'sequence', bingAutoDaily: false,
        lastWallpaperRotationAt: prevTick, activeBingDateKey: '20261223', bingLastSyncDate: '20261222',
        activeWallpaperId: 'loc-1', wallpapers: twoLocalRecords.map(({ id, name }) => ({ id, name })),
        onlineWallpapers: twoBingRecords.map(({ id, dateKey, hasData, fetchedAt }) => ({ id, dateKey, hasData, fetchedAt })),
      },
      expect: {
        bingSwitchMode: 'timed', bingAutoReplenish: false, localSwitchMode: 'timed',
        bingRotationInterval: '24h', localRotationInterval: '24h',
        bingLastRotationAt: 0, localLastRotationAt: prevTick,
      },
    },
    {
      name: '24h + autoDaily=false (color mode, neither inherits timer)',
      v1: {
        revision: 3, bgMode: 'color', wallpaperSource: 'local', bingEnabled: false,
        wallpaperRotation: '24h', wallpaperRotationMode: 'sequence', bingAutoDaily: false,
        lastWallpaperRotationAt: prevTick, activeBingDateKey: '', bingLastSyncDate: '',
        activeWallpaperId: 'loc-1', wallpapers: [twoLocalRecords[0]].map(({ id, name }) => ({ id, name })),
        onlineWallpapers: [],
      },
      expect: {
        bgMode: 'color', bingEnabled: false,
        bingSwitchMode: 'timed', bingAutoReplenish: false, localSwitchMode: 'timed',
        bingRotationInterval: '24h', localRotationInterval: '24h',
        bingLastRotationAt: 0, localLastRotationAt: 0,
      },
    },
    {
      name: 'corrupted legacy values + unknown auth must not expand networking',
      v1: {
        revision: 3, bgMode: 'wallpaper', wallpaperSource: 'bing', bingEnabled: true,
        wallpaperRotation: 'corrupt-interval', wallpaperRotationMode: 'bad', bingAutoDaily: 'yes',
        lastWallpaperRotationAt: 'not-a-number', activeBingDateKey: '20261223', bingLastSyncDate: 'bad-date',
        activeWallpaperId: '', wallpapers: [], onlineWallpapers: [],
      },
      bingEnabledPref: { value: undefined, version: '__corrupt_field__', failed: true },
      expect: {
        bingEnabled: false, bgMode: 'color', wallpaperSource: 'local',
        bingSwitchMode: 'fixed', bingAutoReplenish: false, localSwitchMode: 'fixed',
        bingLastRotationAt: 0, localLastRotationAt: 0,
      },
    },
  ];

  {
    const old = { ...matrix[0].v1, activeBingDateKey: '20261223', bingAutoDaily: false };
    const h = makeHarness({
      initialV1Library: old,
      initialOnlineRecords: [{ ...twoBingRecords[0], hasData: false, data: null }, twoBingRecords[1]],
      initialLocalRecords: twoLocalRecords,
      bingEnabledPref: { value: true, version: 'v1', failed: false },
      nowMs: now,
    });
    const a = h.createClient();
    const migrated = await a.initialize('旧壁纸');
    assert.strictEqual(migrated.activeBingDateKey, '20261222', 'Migrate to the actually visible cached fallback');
    await a.setOnlineWallpaperAsset('bing:20261223', { data: 'data:image/png;base64,AAAA' });
    assert.strictEqual((await a.getLibrary()).activeBingDateKey, '20261222', 'Refreshing a fixed gallery must preserve selection');
  }

  for (const tc of matrix) {
    const h = makeHarness({
      initialV1Library: tc.v1,
      initialOnlineRecords: twoBingRecords,
      initialLocalRecords: twoLocalRecords,
      bingEnabledPref: tc.bingEnabledPref || { value: tc.v1.bingEnabled, version: 'v1', failed: false },
      nowMs: now,
    });
    // Concurrent dual-tab initialization must migrate once and stay idempotent on reopen
    const [s1, s2] = await Promise.all([h.createClient().initialize('旧壁纸'), h.createClient().initialize('旧壁纸')]);
    h.operations.length = 0;
    const s3 = await h.createClient().initialize('旧壁纸');
    assert(h.operations.every((op) => op.mode === 'readonly' && op.fn !== 'getAll'),
      'An unchanged v2 library must reopen without a writer or a full image scan');
    assert.strictEqual(s1.schemaVersion, 2, `${tc.name}: schemaVersion must be 2`);
    assert.strictEqual(s2.revision, s1.revision, `${tc.name}: concurrent init must not double-migrate`);
    assert.strictEqual(s3.revision, s1.revision, `${tc.name}: reopen must not double-migrate`);
    assert.strictEqual(Object.hasOwn(s1, 'wallpaperRotation'), false, `${tc.name}: legacy wallpaperRotation must be removed`);
    assert.strictEqual(Object.hasOwn(s1, 'bingAutoDaily'), false, `${tc.name}: legacy bingAutoDaily must be removed`);
    for (const [k, v] of Object.entries(tc.expect)) {
      assert.strictEqual(s1[k], v, `${tc.name}: expected ${k}=${JSON.stringify(v)}, got ${JSON.stringify(s1[k])}`);
    }
  }

  // Pause & resume on < 2 local wallpapers + deleting last local wallpaper falls back to color without enabling Bing
  {
    const h = makeHarness({ nowMs: now, isChromeStore: true });
    const a = h.createClient();
    await a.initialize('旧壁纸');
    await a.addWallpaper({ id: 'l1', name: '1.png', sourcePath: '1.png', data: 'data:image/png;base64,AAAA' }, null, true);
    await a.addWallpaper({ id: 'l2', name: '2.png', sourcePath: '2.png', data: 'data:image/png;base64,BBBB' }, null, false);
    await a.setLocalSwitchConfig({ localSwitchMode: 'timed', localRotationInterval: '1h', localRotationOrder: 'random' });
    let lib = await a.getLibrary();
    assert.strictEqual(lib.localSwitchMode, 'timed');
    assert(lib.localLastRotationAt > 0, 'Timed local rotation with 2 images must have active timer');

    // Delete down to 1 image -> pauses timer while preserving timed/1h/random preferences
    await a.removeWallpapers(['l2']);
    lib = await a.getLibrary();
    assert.strictEqual(lib.wallpapers.length, 1);
    assert.strictEqual(lib.localSwitchMode, 'timed', 'Pause must preserve localSwitchMode=timed');
    assert.strictEqual(lib.localRotationInterval, '1h');
    assert.strictEqual(lib.localRotationOrder, 'random');
    assert.strictEqual(lib.localLastRotationAt, 0, 'Pause (<2 images) must clear timer');

    // Add 2nd image back -> resumes timer from recovery timestamp
    h.advanceMs(60_000);
    await a.addWallpaper({ id: 'l3', name: '3.png', sourcePath: '3.png', data: 'data:image/png;base64,CCCC' }, null, false);
    lib = await a.getLibrary();
    assert.strictEqual(lib.wallpapers.length, 2);
    assert.strictEqual(lib.localLastRotationAt, now + 60_000, 'Recovering to 2 images must restart timer');

    // Delete all remaining local wallpapers -> falls back to color without enabling Bing
    await a.removeWallpapers(['l1', 'l3']);
    lib = await a.getLibrary();
    assert.strictEqual(lib.wallpapers.length, 0);
    assert.strictEqual(lib.bgMode, 'color', 'Deleting last local wallpaper must fall back to solid color');
    assert.strictEqual(lib.bingEnabled, false, 'Deleting last local wallpaper must never auto-enable Bing');
  }

  // Hibernation over multiple periods rotates strictly once and restarts from actual switch time
  {
    const h = makeHarness({ nowMs: now, isChromeStore: true });
    const a = h.createClient();
    await a.initialize('旧壁纸');
    await a.addWallpaper({ id: 'h1', name: '1.png', sourcePath: '1.png', data: 'data:image/png;base64,AAAA' }, null, true);
    await a.addWallpaper({ id: 'h2', name: '2.png', sourcePath: '2.png', data: 'data:image/png;base64,BBBB' }, null, false);
    await a.addWallpaper({ id: 'h3', name: '3.png', sourcePath: '3.png', data: 'data:image/png;base64,CCCC' }, null, false);
    await a.setLocalSwitchConfig({ localSwitchMode: 'timed', localRotationInterval: '1h', localRotationOrder: 'sequence' });
    const wakeTime = now + 5 * 60 * 60 * 1000; // slept 5 cycles
    const [rA, rB] = await Promise.all([a.rotateIfDue(wakeTime), h.createClient().rotateIfDue(wakeTime)]);
    assert.strictEqual(Number(rA.changed) + Number(rB.changed), 1, 'Two tabs waking simultaneously must commit strictly once');
    const lib = await a.getLibrary();
    assert.strictEqual(lib.activeWallpaperId, 'h2', 'Multi-cycle hibernation must advance strictly one step');
    assert.strictEqual(lib.localLastRotationAt, wakeTime, 'Timer must restart from actual switch time');
  }

  // PR #35 P1 & P2 (#3) regressions:
  // 1) Empty activeBingDateKey initializes on first cached asset / useSource('bing') / initialize() while staying empty for metadata-only
  // 2) rotateIfDue does NOT bump bingSelectionVersion so an in-flight manual uncached pick is not rejected as stale
  {
    const h = makeHarness({ nowMs: now, isChromeStore: false });
    const a = h.createClient();
    await a.initialize('旧壁纸');
    await a.setBingConfig({
      bingEnabled: true,
      bingHasEverEnabled: true,
      bgMode: 'wallpaper',
      wallpaperSource: 'bing',
      bingSwitchMode: 'timed',
      bingRotationInterval: '1h',
      bingRotationOrder: 'random',
      activeBingDateKey: '',
    });
    // Metadata-only upsert must keep activeBingDateKey empty
    await a.upsertOnlineWallpapers([
      { id: 'bing:20261223', provider: 'bing', dateKey: '20261223', title: 'D0', imageUrl: 'https://www.bing.com/d0.jpg' },
      { id: 'bing:20261222', provider: 'bing', dateKey: '20261222', title: 'D1', imageUrl: 'https://www.bing.com/d1.jpg' },
      { id: 'bing:20261221', provider: 'bing', dateKey: '20261221', title: 'D2', imageUrl: 'https://www.bing.com/d2.jpg' },
    ], { syncDate: '20261223' });
    let lib = await a.getLibrary();
    assert.strictEqual(lib.activeBingDateKey, '', 'Metadata-only Bing upsert must keep activeBingDateKey empty');

    // First cached image initializes activeBingDateKey; second preserves it, starts timer, and excludes it from random queue
    await a.setOnlineWallpaperAsset('bing:20261223', {
      data: 'data:image/png;base64,AAAA',
      thumbnail: 'data:image/png;base64,AAAA',
      brightness: 0.5,
      complexity: 0.2,
    });
    lib = await a.getLibrary();
    assert.strictEqual(lib.activeBingDateKey, '20261223', 'First cached Bing image must initialize empty activeBingDateKey');

    await a.setOnlineWallpaperAsset('bing:20261222', {
      data: 'data:image/png;base64,BBBB',
      thumbnail: 'data:image/png;base64,BBBB',
      brightness: 0.5,
      complexity: 0.2,
    });
    lib = await a.getLibrary();
    assert.strictEqual(lib.activeBingDateKey, '20261223', 'Second cached Bing image must not overwrite initialized activeBingDateKey');
    assert(lib.bingLastRotationAt > 0, 'Reaching 2 cached Bing images in timed mode must start rotation timer');
    assert.deepStrictEqual(lib.bingRandomQueue, ['20261222'], 'Initial random queue must exclude initialized activeBingDateKey');

    // Simulate background rotateIfDue firing while user's uncached pick (20261221) is downloading
    const expectedSelectionVersion = lib.bingSelectionVersion;
    const rotated = await a.rotateIfDue(lib.bingLastRotationAt + 2 * 60 * 60 * 1000);
    assert.strictEqual(rotated.changed, true);
    assert.strictEqual(rotated.state.activeBingDateKey, '20261222');
    assert.strictEqual(rotated.state.bingSelectionVersion, expectedSelectionVersion, 'Bing rotateIfDue must NOT bump bingSelectionVersion');

    // User's uncached pick finishes downloading and commits cleanly using pre-rotation expectedSelectionVersion
    await a.setOnlineWallpaperAsset('bing:20261221', {
      data: 'data:image/png;base64,CCCC',
      thumbnail: 'data:image/png;base64,CCCC',
      brightness: 0.5,
      complexity: 0.2,
    });
    const pickCommit = await a.selectBingWallpaper('20261221', {
      localDateKey: '20261223',
      now: now + 2 * 60 * 60 * 1000,
      expectedSelectionVersion,
    });
    assert.strictEqual(pickCommit.changed, true, 'User Bing pick must not be rejected as stale after background rotateIfDue');
    assert.strictEqual(pickCommit.state.activeBingDateKey, '20261221');

    const earlier = now - 8 * 60 * 60 * 1000;
    const reset = await a.rotateIfDue(earlier);
    assert.strictEqual(reset.state.bingLastRotationAt, earlier, 'A large backwards clock change restarts the timer');
    assert.strictEqual(reset.state.activeBingDateKey, '20261221');
    assert.strictEqual((await a.rotateIfDue(earlier + 3600000)).changed, true);

    h.operations.length = 0;
    const first = (await a.beginBingPick('20261222')).state.bingSelectionVersion;
    const second = (await h.createClient().beginBingPick('20261221')).state.bingSelectionVersion;
    assert(second > first);
    const stale = await a.selectBingWallpaper('20261222', { expectedSelectionVersion: first });
    assert(stale.stale, 'Older response cannot win even if it arrives first');
    await a.setBingSwitchConfig({ bingAutoReplenish: true });
    assert((await a.selectBingWallpaper('20261221', { expectedSelectionVersion: second })).changed,
      'Changing auto-replenishment must not discard a pending manual selection');

    assert(!h.operations.some((op) => op.fn === 'getAll'), 'Picking an image must not scan the Blob store');

    // Verify useSource('bing') and initialize() backfill empty activeBingDateKey when cached items exist
    await a.addWallpaper({ id: 'loc-p1', name: 'loc.png', sourcePath: 'loc.png', data: 'data:image/png;base64,DDDD' }, null, false);
    await a.useSource('local');
    const rawState = h.dbStores.get('library').records.get('state');
    rawState.activeBingDateKey = '';
    rawState.bingRandomQueue = [];
    const switchedToBing = await a.useSource('bing');
    assert.strictEqual(switchedToBing.state.activeBingDateKey, '20261223', 'useSource(bing) must initialize empty activeBingDateKey from first cached item');
    assert.strictEqual(switchedToBing.state.bingRandomQueue.includes('20261223'), false, 'useSource(bing) random queue must exclude initialized activeBingDateKey');

    const rawState2 = h.dbStores.get('library').records.get('state');
    rawState2.activeBingDateKey = '';
    const normalizedOnReopen = await h.createClient().initialize('旧壁纸');
    assert.strictEqual(normalizedOnReopen.activeBingDateKey, '20261223', 'initialize() must backfill empty activeBingDateKey when cached items exist');
  }
}

async function assertStartupPreviewAndPreload() {
  const assetsSource = fs.readFileSync(path.join(root, 'js', 'assets.js'), 'utf8');
  const localStore = new Map();
  let quotaLimit = 10_000_000;
  let totalStoredBytes = () => Array.from(localStore.values()).reduce((sum, val) => sum + String(val).length, 0);
  const recordedCanvasMaxEdges = [];
  let txReads = 0;

  const wallpaperRecord = { id: 'wall-hd-1', data: 'data:image/webp;base64,FULLDATA', brightness: 0.5, complexity: 0.2 };
  const mockDb = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction() {
      const tx = { oncomplete: null, onabort: null, abort() {} };
      tx.objectStore = () => ({
        get(key) {
          txReads += 1;
          const req = { onsuccess: null, onerror: null, result: key === 'wall-hd-1' ? wallpaperRecord : null };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      });
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };

  let oversize960 = false;
  const sandbox = {
    FileReader: class {
      readAsDataURL(value) {
        this.result = value;
        queueMicrotask(() => this.onload());
      }
    },
    Date,
    Math,
    JSON,
    Promise,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    indexedDB: {
      open() {
        const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: mockDb };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    },
    localStorage: {
      getItem(k) { return localStore.has(k) ? localStore.get(k) : null; },
      setItem(k, v) {
        const prev = localStore.get(k);
        localStore.set(k, String(v));
        if (totalStoredBytes() > quotaLimit) {
          if (prev === undefined) localStore.delete(k);
          else localStore.set(k, prev);
          throw new Error('QuotaExceededError');
        }
      },
      removeItem(k) { localStore.delete(k); },
    },
    document: {
      createElement() {
        return {
          width: 0,
          height: 0,
          getContext() { return { drawImage() {} }; },
          toBlob(callback, _mime, quality) {
            queueMicrotask(() => callback(this.encode(quality)));
          },
          encode(quality) {
            recordedCanvasMaxEdges.push({ w: this.width, h: this.height, quality });
            if (this.width >= 960) {
              return `data:image/webp;base64,${(oversize960 ? 'D' : 'B').repeat(oversize960 ? 130000 : 90000)}`;
            }
            if (this.width >= 768) return `data:image/webp;base64,${'E'.repeat(75000)}`;
            return `data:image/webp;base64,${'C'.repeat(35000)}`;
          },
        };
      },
    },
    window: { addEventListener() {} },
  };

  sandbox.document.documentElement = { dataset: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js', 'preferences.js'), 'utf8'), sandbox);
  vm.runInNewContext(assetsSource, sandbox, { filename: 'js/assets.js' });
  const assets = sandbox.window.__wallpaperAssets;

  // 1. Legacy v1 preview remains readable via getStartupPreview(), yet hasCurrentStartupPreview() flags upgrade needed
  localStore.set('wallpaper-startup-library', JSON.stringify({
    revision: 1,
    bgMode: 'wallpaper',
    activeStartupId: 'wall-hd-1',
    activeWallpaperId: 'wall-hd-1',
    wallpapers: [{ id: 'wall-hd-1' }],
  }));
  localStore.set('wallpaper-startup-preview', JSON.stringify({ id: 'wall-hd-1', data: 'data:image/webp;base64,OLD192' }));
  assert.strictEqual(assets.getStartupPreview('wall-hd-1'), 'data:image/webp;base64,OLD192');
  assert.strictEqual(assets.hasCurrentStartupPreview('wall-hd-1'), false, 'Legacy v1 preview must request silent upgrade');

  // 2. Compact rawData (<= 110KB) with natural edge <= 1280px saves directly as v3 isFull & removes legacy key
  const smallImg = { naturalWidth: 960, naturalHeight: 600 };
  const compactRaw = `data:image/webp;base64,${'R'.repeat(1200)}`;
  await assets.saveStartupPreview('wall-hd-1', smallImg, compactRaw);
  assert.strictEqual(localStore.has('wallpaper-startup-preview'), false, 'Legacy v1 key must be removed after v3 upgrade');
  assert.strictEqual(assets.getStartupPreview('wall-hd-1'), compactRaw);
  assert.strictEqual(assets.hasCurrentStartupPreview('wall-hd-1'), true);
  assert.strictEqual(JSON.parse(localStore.get('wallpaper-startup-preview-meta')).v, 3);
  assert.strictEqual(JSON.parse(localStore.get('wallpaper-startup-preview-meta')).isFull, true);

  // 3. Hi-res image (> 1280px) downscales via tiers even if rawData <= 110KB, selecting 960px (90KB)
  const mockImg = { naturalWidth: 2560, naturalHeight: 1440 };
  await assets.saveStartupPreview('wall-hd-1', mockImg, compactRaw);
  const downscaledMeta = JSON.parse(localStore.get('wallpaper-startup-preview-meta'));
  assert.strictEqual(downscaledMeta.v, 3);
  assert.strictEqual(downscaledMeta.isFull, false);
  assert.strictEqual(downscaledMeta.maxEdge, 960, 'Hi-res raw (>1280px) must scale to <= 960px for Frame-0 decode speed');
  assert(assets.getStartupPreview('wall-hd-1').length <= 110000);

  // 4. Oversized 960px encode (> 110k chars) picks first WebP tier fitting under 110k chars (768px, 75KB)
  oversize960 = true;
  const hugeRaw = `data:image/webp;base64,${'H'.repeat(220000)}`;
  const savedTieredPreview = await assets.saveStartupPreview('wall-hd-1', mockImg, hugeRaw);
  const tieredMeta = JSON.parse(localStore.get('wallpaper-startup-preview-meta'));
  assert.strictEqual(tieredMeta.v, 3);
  assert.strictEqual(tieredMeta.isFull, false);
  assert.strictEqual(tieredMeta.maxEdge, 768, 'Must skip 960px (130KB > 110KB) and select 768px (75KB)');
  assert(assets.getStartupPreview('wall-hd-1').length <= 110000, 'Startup preview data URL must remain <= 110k chars');
  assert.strictEqual(savedTieredPreview, assets.getStartupPreview('wall-hd-1'), 'saveStartupPreview must return the compact preview data URL');
  assert.strictEqual(assets.hasCurrentStartupPreview('wall-hd-1'), true);
  assert.strictEqual(
    await assets.makePreviewDataUrl(mockImg, hugeRaw),
    savedTieredPreview,
    'makePreviewDataUrl must generate a compact preview without writing storage',
  );

  const projection = localStore.get('wallpaper-startup-library');
  const pending = assets.saveStartupPreview('wall-hd-1', mockImg, hugeRaw);
  localStore.set('wallpaper-startup-library', JSON.stringify({ ...JSON.parse(projection), activeStartupId: 'bing:20261223' }));
  assert.strictEqual(await pending, '', 'An old local id must not override a new Bing selection');
  assert.strictEqual(assets.getStartupPreview('wall-hd-1'), savedTieredPreview);
  localStore.set('wallpaper-startup-library', projection);

  // 5. Exhaustive quota failure leaves storage clean instead of throwing, while returning in-memory preview for CSS backdrop
  quotaLimit = 100;
  const quotaFallbackPreview = await assets.saveStartupPreview('wall-hd-1', mockImg, hugeRaw);
  assert.strictEqual(assets.getStartupPreview('wall-hd-1'), '');
  assert(
    assets.isSafeImageDataUrl(quotaFallbackPreview) && quotaFallbackPreview.length <= 110000,
    'Quota-failed saveStartupPreview must still return an in-memory compact preview for --wallpaper',
  );

  // 6. Startup appearance snapshot save/read/clear lifecycle
  quotaLimit = 10_000_000;
  const appKey = assets.getStartupAppearanceKey({
    id: 'wall-hd-1',
    overlayStrength: 25,
    readability: true,
    surfaceMode: 'light',
  });
  assert.strictEqual(appKey, 'wall-hd-1|25|1|light');
  assert.strictEqual(assets.getStartupAppearanceKey({ id: 'wall-hd-1', readabilityStrength: 48 }), 'wall-hd-1|5|r50|unified-v1');
  assert.strictEqual(
    assets.getStartupAppearanceKey({ id: 'wall-hd-1', overlayStrength: 5, readability: true, readabilityStrength: 100, surfaceMode: 'unified-v1' }),
    'wall-hd-1|5|r100|unified-v1',
  );
  assert.strictEqual(
    assets.getStartupAppearanceKey({ id: 'wall-hd-1', overlayStrength: 5, readability: true, readabilityStrength: 50, surfaceMode: 'unified-v1' }),
    'wall-hd-1|5|r50|unified-v1',
  );
  assert.strictEqual(
    assets.getStartupAppearanceKey({ id: 'wall-hd-1', overlayStrength: 5, readability: false, readabilityStrength: 0, surfaceMode: 'unified-v1' }),
    'wall-hd-1|5|r0|unified-v1',
  );
  assert.strictEqual(
    assets.getStartupAppearanceKey({ id: 'wall-hd-1', overlayStrength: 5, readability: true, readabilityStrength: 150, surfaceMode: 'unified-v1' }),
    'wall-hd-1|5|r100|unified-v1',
  );
  assert.strictEqual(
    assets.getStartupAppearanceKey({ id: 'wall-hd-1', overlayStrength: 5, readability: true, readabilityStrength: -10, surfaceMode: 'unified-v1' }),
    'wall-hd-1|5|r0|unified-v1',
  );
  assets.saveStartupAppearance(appKey, {
    surface: 'light',
    readable: true,
    timeTone: 'light',
    searchTone: 'light',
    bgColor: '#485a6c',
    vars: { '--wallpaper-search-backdrop-brightness': '0.780', '--wallpaper-input-bg': 'rgba(248,252,255,0.200)' },
  });
  const loadedApp = assets.getStartupAppearance(appKey);
  assert.strictEqual(loadedApp.bgColor, '#485a6c');
  assert.strictEqual(loadedApp.vars['--wallpaper-search-backdrop-brightness'], '0.780');
  assert.strictEqual(assets.getStartupAppearance('other-key'), null);
  assets.clearStartupAppearance();
  assert.strictEqual(assets.getStartupAppearance(appKey), null);

  // 5. preload(id) reuses single IDB read inside get(id)
  await assets.preload('wall-hd-1');
  const readsBeforeGet = txReads;
  const fetched = await assets.get('wall-hd-1');
  assert.strictEqual(fetched.id, 'wall-hd-1');
  assert.strictEqual(txReads, readsBeforeGet, 'get(id) must reuse preloaded record without duplicate IDB transaction');

  // 6. Calling get(id) with unknown preloaded id returns null cleanly on preload then falls back to readRecord
  await assets.preload('missing-id');
  const missingRes = await assets.get('missing-id');
  assert.strictEqual(missingRes, null);
  assert.strictEqual(txReads, readsBeforeGet + 2);
}

async function main() {
  assertPolicyBoundaries();
  assertRuntimeWiring();
  assertPrivacyDisclosure();
  assertLegacyPaletteMigration();
  assertMinuteClock();
  assertClockSizeAndStartupHydration();
  assertI18nInterpolation();
  assertChromeStoreEngineDefaultI18n();
  assertNoLocalAbsolutePaths();
  await assertBingProviderSecurity();
  await assertBingLibraryRotation();
  await assertIssue34MigrationAndRules();
  await assertStartupPreviewAndPreload();
  assertOnboardingLogic();
  assertWallpaperHoverPolarityLock();
  assertReadabilityStrengthNormalization();
  assertPreferencesToleranceAndNormalization();
  await assertWallpaperImportHelpers();
  await assertBingResumeAndCompliance();
  console.log('Runtime validation passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
