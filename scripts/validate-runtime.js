const assert = require('assert');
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
    ['sage', 'warm-oat', 'mist-pine', 'mist-blue', 'soft-lavender', 'soft-clay'],
    'Light preset order changed unexpectedly',
  );
  assert.deepStrictEqual(
    color.DARK_PRESETS.map((preset) => preset.id),
    ['warm-charcoal', 'deep-pine', 'night-slate', 'dusk-plum'],
    'Dark preset order changed unexpectedly',
  );

  for (const prefix of ['', 'chrome-store/']) {
    const label = prefix || 'generic';
    const html = fs.readFileSync(path.join(root, prefix, 'newtab.html'), 'utf8');
    assert.match(html, /id="toast-region"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
    assert.match(html, /<head>[\s\S]*?<script src="js\/preferences\.js"><\/script>\s*<script src="js\/assets\.js"><\/script>\s*<script src="js\/theme\.js"><\/script>\s*<link rel="stylesheet"/);
    assert.doesNotMatch(html.match(/<head>[\s\S]*?<\/head>/)[0], /js\/color\.js/, `${label} <head> must not block on color.js`);
    assert.match(html, /<script src="js\/i18n\.js"><\/script>\s*<script src="js\/color\.js"><\/script>\s*<script src="js\/wallpaper-policy\.js"><\/script>\s*<script src="js\/wallpaper-color\.js"><\/script>\s*<script type="module" src="js\/main\.js"><\/script>/);
    assert.match(html, /id="search-submit"[^>]*data-i18n-aria="search\.submit"[^>]*data-i18n-title="search\.submit"/);
    assert.match(html, /id="color-presets"[^>]*role="radiogroup"/);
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
    assert.match(search, /document\.documentElement\.dataset\.settingsBtnPosition === 'dropdown'/);
    assert.match(search, /addEventListener\('storage'/);
    assert.match(search, /suggestionsEl\.addEventListener\('mousedown', \(event\) => \{\s*event\.preventDefault\(\);/);
    assert.match(search, /search\.toggleEngineCurrent/);

    const theme = fs.readFileSync(path.join(root, prefix, 'js', 'theme.js'), 'utf8');
    assert.match(theme, /const DEFAULT_LIGHT_PALETTE = 'sage'/);
    assert.match(theme, /const DEFAULT_DARK_PALETTE = 'warm-charcoal'/);
    assert.match(theme, /wallpaperAssets\?\.readStartupLibrary\(\)/);
    assert.match(theme, /setSettingsButtonPosition\(settings\.settingsBtnPosition\)/);
    assert.match(theme, /syncPalette\(/);
    assert.match(theme, /addEventListener\('storage'/);
    assert.doesNotMatch(theme, /applySolidPalette/);

    const wallpaperView = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'wallpaper-view.js'), 'utf8');
    assert.match(wallpaperView, /isSafeImageDataUrl/);
    assert.match(wallpaperView, /url\("\$\{rawData\}"\)/);
    assert.match(wallpaperView, /image:\s*activeWallpaperImage/);

    const gallery = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'wallpaper-gallery.js'), 'utf8');
    assert.match(gallery, /wallpaperAssets\.getCachedThumbnail\(/);
    assert.match(gallery, /focusWhenAvailable\(/);
    assert.match(gallery, /sourcePath: wallpaperPolicy\.getImportPath/);

    const settingsPanel = fs.readFileSync(path.join(root, prefix, 'js', 'modules', 'settings-panel.js'), 'utf8');
    assert.match(settingsPanel, /wallpaperAssets\.initialize\(/);
    assert.match(settingsPanel, /preferences\.write\(field, value\)/);
    assert.doesNotMatch(settingsPanel, /reconcileWallpaperStorage|serializeSettings|fontOptions\.innerHTML/);
  }
}

function assertPrivacyDisclosure() {
  for (const prefix of ['', 'chrome-store/']) {
    const label = prefix || 'generic';
    const privacy = fs.readFileSync(path.join(root, prefix, 'privacy-policy.html'), 'utf8');
    const html = fs.readFileSync(path.join(root, prefix, 'newtab.html'), 'utf8');
    const i18n = fs.readFileSync(path.join(root, prefix, 'js', 'i18n.js'), 'utf8');

    assert.match(privacy, /datetime="2026-08-11"/, `${label} privacy date is stale`);
    assert.match(privacy, /privacy\.section4\.li3/, `${label} privacy policy omits the search permission`);
    assert.match(privacy, /prefers-color-scheme:\s*dark/, `${label} privacy policy lacks dark mode styling`);
    assert.match(privacy, /搜索联想开关/, `${label} privacy policy omits the local suggestions setting`);
    assert.match(privacy, /IP 地址和浏览器请求头/, `${label} privacy policy omits routine network information`);
    assert.doesNotMatch(privacy, /不收集、不存储、不传输|不存在服务器端数据泄露的风险/);

    assert.match(html, /settings\.suggestionsDesc">开启后，输入的关键词会发送到当前选择的搜索引擎/);
    assert.match(i18n, /'privacy\.section4\.li3':/);
    assert.match(i18n, /August 11, 2026/);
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
        defaultLightPalette: 'sage',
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
  assert.deepStrictEqual(color.findNearestLightPalette('#BFBB98'), { id: 'sage', exact: true });
  assert.deepStrictEqual(color.findNearestLightPalette('#E7E1D3'), { id: 'warm-oat', exact: true });
  assert.deepStrictEqual(color.findNearestLightPalette('#5577AA'), { id: 'mist-blue', exact: false });
  assert.deepStrictEqual(color.findNearestLightPalette('#F5F5DC'), { id: 'warm-oat', exact: false });
  const blackMatch = color.findNearestLightPalette('#000000');
  assert(color.LIGHT_PRESETS.some((preset) => preset.id === blackMatch.id) && blackMatch.exact === false);
  for (const invalid of ['not-a-color', 42, null]) {
    assert.strictEqual(color.findNearestLightPalette(invalid), null);
  }

  // Already migrated settings should stay untouched.
  assert.deepStrictEqual(runLegacyMigration({ lightPalette: 'mist-pine', bgColor: '#5577AA' }), {
    lightPalette: 'mist-pine',
    savedFields: [],
    notice: '',
  });

  // Exact legacy preset HEX migrates silently.
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '#E7E1D3' }), {
    lightPalette: 'warm-oat',
    savedFields: ['lightPalette'],
    notice: '',
  });

  // Custom HEX migrates to nearest OKLCH light palette with one-time notice.
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '#5577AA' }), {
    lightPalette: 'mist-blue',
    savedFields: ['lightPalette'],
    notice: { key: 'notice.paletteMigrated', paletteId: 'mist-blue' },
  });

  // Invalid legacy value resets to default sage palette.
  for (const invalid of ['not-a-color', 42, null]) {
    assert.deepStrictEqual(runLegacyMigration({ bgColor: invalid }), {
      lightPalette: 'sage',
      savedFields: ['lightPalette'],
      notice: 'notice.paletteReset',
    });
  }

  // Empty/unset legacy value silently defaults to sage.
  assert.deepStrictEqual(runLegacyMigration({ bgColor: '' }), {
    lightPalette: 'sage',
    savedFields: ['lightPalette'],
    notice: '',
  });
  assert.deepStrictEqual(runLegacyMigration({}), {
    lightPalette: 'sage',
    savedFields: [],
    notice: '',
  });
}

function assertMinuteClock() {
  const source = fs.readFileSync(path.join(root, 'js', 'modules', 'clock.js'), 'utf8')
    .replace(/\bexport\s+function\s+initClock\b/, 'function initClock');
  assert.doesNotMatch(source, /setInterval\s*\(/);

  const scheduled = [];
  const cleared = [];
  const listeners = {};
  let now = new Date(2026, 0, 1, 8, 59).getTime();
  let showGreeting;
  const elements = {
    time: { textContent: '', dateTime: '' },
    greeting: { textContent: '', hidden: true },
  };
  const sandbox = {
    Date: class extends Date {
      constructor() { super(now); }
      static now() { return now; }
    },
    document: {
      hidden: false,
      getElementById(id) { return elements[id]; },
      addEventListener(type, listener) { listeners[`document:${type}`] = listener; },
    },
    window: {
      __i18n: { t(key) { return key; } },
      __willowPreferences: {
        readEntry() { return { value: showGreeting }; },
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
  vm.runInNewContext(`${source}\ninitClock();`, sandbox, { filename: 'js/modules/clock.js' });
  assert.strictEqual(scheduled.length, 1);
  assert(scheduled[0].delay > 0 && scheduled[0].delay <= 60025);
  assert.strictEqual(elements.greeting.hidden, false);
  assert.strictEqual(elements.greeting.textContent, 'greeting.早上好');
  assert.strictEqual(typeof listeners['document:visibilitychange'], 'function');
  assert.strictEqual(typeof listeners['window:pagehide'], 'function');

  sandbox.document.hidden = true;
  listeners['document:visibilitychange']();
  assert.strictEqual(scheduled.length, 1);
  assert(cleared.length > 0);

  sandbox.document.hidden = false;
  listeners['document:visibilitychange']();
  assert.strictEqual(scheduled.length, 2);
  assert.match(elements.time.textContent, /^\d{2}:\d{2}$/);

  showGreeting = false;
  listeners.preferences('showGreeting');
  assert.strictEqual(elements.greeting.hidden, true);
  now += 60000;
  scheduled.at(-1).callback();
  assert.strictEqual(elements.time.textContent, '09:00');
  assert.strictEqual(elements.greeting.hidden, true);

  showGreeting = true;
  listeners.preferences('showGreeting');
  assert.strictEqual(elements.greeting.hidden, false);
  assert.strictEqual(elements.greeting.textContent, 'greeting.上午好');

  const clearsBeforePageHide = cleared.length;
  listeners['window:pagehide']();
  assert.strictEqual(cleared.length, clearsBeforePageHide + 1);

  const scheduledBeforePageShow = scheduled.length;
  listeners['window:pageshow']({ persisted: false });
  assert.strictEqual(scheduled.length, scheduledBeforePageShow);
  listeners['window:pageshow']({ persisted: true });
  assert.strictEqual(scheduled.length, scheduledBeforePageShow + 1);
}

assertPolicyBoundaries();
assertRuntimeWiring();
assertPrivacyDisclosure();
assertLegacyPaletteMigration();
assertMinuteClock();
console.log('Runtime validation passed.');
