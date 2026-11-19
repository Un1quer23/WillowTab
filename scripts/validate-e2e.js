const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

let playwright;
try {
  playwright = require('playwright');
} catch (_) {
  console.error(
    'Playwright was not found. Run with NODE_PATH pointing to your Playwright installation (see AGENTS.local.md).',
  );
  process.exit(1);
}

const { chromium } = playwright;
const root = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const cleanRel = reqPath === '/' ? 'newtab.html' : reqPath.replace(/^\/+/, '');
    const filePath = path.resolve(root, cleanRel);
    if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

function crc32(buf) {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgbaAt) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = rgbaAt(x, y, width, height);
      const offset = rowStart + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function parseRgb(cssColor) {
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i.exec(cssColor || '');
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] == null ? 1 : Number(match[4]),
  };
}

function contrastRatio(fg, bg) {
  const lum = ({ r, g, b }) => {
    const ch = (v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function setupContext(browser, options = {}) {
  const context = await browser.newContext({
    locale: options.locale || 'zh-CN',
    viewport: options.viewport || { width: 1280, height: 800 },
    colorScheme: options.colorScheme || 'light',
  });
  await context.route(/^https:\/\//, async (route) => {
    const url = route.request().url();
    const corsHeaders = { 'access-control-allow-origin': '*' };
    if (url.startsWith('https://suggestqueries.google.com/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(['hi', ['hi alpha', 'hi beta', 'hi gamma']]),
      });
    } else if (url.startsWith('https://www.baidu.com/sugrec')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ g: [{ q: 'baidu one' }, { q: 'baidu two' }] }),
      });
    } else if (url.startsWith('https://api.bing.com/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(['hi', ['bing one', 'bing two']]),
      });
    } else if (url.startsWith('https://duckduckgo.com/ac/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify([{ phrase: 'ddg one' }, { phrase: 'ddg two' }]),
      });
    } else {
      await route.abort();
    }
  });
  return context;
}

async function launchBrowser() {
  for (const attempt of [{ channel: 'chrome', headless: true }, { channel: 'msedge', headless: true }, { headless: true }]) {
    try {
      return await chromium.launch(attempt);
    } catch (_) {}
  }
  throw new Error('No Chromium / Chrome / Edge browser available for E2E validation');
}

async function main() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await launchBrowser();
  const errors = [];

  try {
    // 1. Generic build full functional, theme, wallpaper, focus, and a11y checks.
    const context = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });

    // Default palette & color scheme
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.colorScheme), 'light');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'sage');

    // Open settings and test all 6 light + 4 dark palettes + persistence
    await page.click('#settings-btn');
    await page.waitForSelector('#settings-panel.is-open');

    const lightSwatches = await page.locator('#color-presets .color-swatch').evaluateAll((els) => els.map((el) => el.dataset.palette));
    assert.deepStrictEqual(lightSwatches, ['sage', 'warm-oat', 'mist-pine', 'mist-blue', 'soft-lavender', 'soft-clay']);
    for (const id of lightSwatches) {
      await page.click(`#color-presets .color-swatch[data-palette="${id}"]`);
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), id);
    }

    await page.click('#theme-options .theme-option[data-theme="dark"]');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.colorScheme), 'dark');
    const darkSwatches = await page.locator('#color-presets .color-swatch').evaluateAll((els) => els.map((el) => el.dataset.palette));
    assert.deepStrictEqual(darkSwatches, ['warm-charcoal', 'deep-pine', 'night-slate', 'dusk-plum']);
    for (const id of darkSwatches) {
      await page.click(`#color-presets .color-swatch[data-palette="${id}"]`);
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), id);
    }

    // Flush debounced save and reload to check persistence
    await page.waitForTimeout(250);
    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.colorScheme), 'dark');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'dusk-plum');

    // Phase 2: Clock styles (6), 12h + seconds live tick, Escape restore, reload persistence
    await page.click('#settings-btn');
    await page.waitForSelector('#settings-panel.is-open');
    await page.click('#clock-open-btn');
    await page.waitForSelector('#clock-settings-view:not([hidden])');
    assert.strictEqual(await page.evaluate(() => document.getElementById('settings-panel-title').textContent), '时钟与文案');

    for (const style of ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip']) {
      await page.click(`#clock-style-options .clock-style-card[data-clock-style="${style}"]`);
      const state = await page.evaluate((s) => ({
        sectionStyle: document.getElementById('clock-section').dataset.clockStyle,
        docStyle: document.documentElement.dataset.clockStyle,
        checked: document.querySelector(`#clock-style-options [data-clock-style="${s}"]`).getAttribute('aria-checked'),
        hasTime: !!document.querySelector('#clock-stage #time'),
        analogCount: document.querySelectorAll('#clock-stage .clock-analog-svg').length,
        flipCount: document.querySelectorAll('#clock-stage .clock-flip-card').length,
      }), style);
      assert.strictEqual(state.sectionStyle, style);
      assert.strictEqual(state.docStyle, style);
      assert.strictEqual(state.checked, 'true');
      assert.strictEqual(state.hasTime, true, `${style} must preserve #time`);
      assert.strictEqual(state.analogCount, style === 'analog' ? 1 : 0);
      assert.strictEqual(state.flipCount, style === 'flip' ? 4 : 0);
    }

    await page.click('#clock-format-options [data-clock-format="12h"]');
    await page.click('#clock-seconds-toggle');
    const flip12hBefore = await page.evaluate(() => ({
      cards: document.querySelectorAll('#clock-stage .clock-flip-card').length,
      dateTime: document.getElementById('time').dateTime,
      text: document.getElementById('time').textContent,
    }));
    assert.strictEqual(flip12hBefore.cards, 6);
    assert.match(flip12hBefore.dateTime, /^\d{2}:\d{2}:\d{2}$/);
    assert(/\b(AM|PM)\b/.test(flip12hBefore.text), `12h clock text must contain AM/PM, got "${flip12hBefore.text}"`);
    await page.waitForTimeout(1150);
    const flip12hAfter = await page.evaluate(() => document.getElementById('time').textContent);
    assert.notStrictEqual(flip12hAfter, flip12hBefore.text, 'Seconds clock must tick live');

    await page.keyboard.press('Escape');
    const backFromClock = await page.evaluate(() => ({
      mainHidden: document.getElementById('settings-main-view').hidden,
      clockHidden: document.getElementById('clock-settings-view').hidden,
      activeId: document.activeElement?.id,
    }));
    assert.strictEqual(backFromClock.mainHidden, false);
    assert.strictEqual(backFromClock.clockHidden, true);
    assert.strictEqual(backFromClock.activeId, 'clock-open-btn');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(320);

    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.clockStyle), 'flip');
    assert.strictEqual(await page.locator('#clock-stage .clock-flip-card').count(), 6);
    assert(/\b(AM|PM)\b/.test(await page.evaluate(() => document.getElementById('time').textContent)));

    // Phase 2: 4 subtitle modes, custom subtitle/motto persistence, typing hides motto, legacy migration
    await page.click('#settings-btn');
    await page.waitForSelector('#settings-panel.is-open');
    await page.click('#clock-open-btn');
    await page.waitForSelector('#clock-settings-view:not([hidden])');

    await page.click('#clock-subtitle-mode-options [data-subtitle-mode="none"]');
    assert.strictEqual(await page.evaluate(() => document.getElementById('greeting').hidden), true);

    await page.click('#clock-subtitle-mode-options [data-subtitle-mode="greeting"]');
    assert.strictEqual(await page.evaluate(() => document.getElementById('greeting').hidden), false);

    await page.click('#clock-subtitle-mode-options [data-subtitle-mode="date"]');
    const dateCheck = await page.evaluate(() => {
      const now = new Date();
      const expected = `${new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(now)} ${new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(now)}`;
      return {
        hidden: document.getElementById('greeting').hidden,
        actual: document.getElementById('greeting').textContent,
        expected,
      };
    });
    assert.strictEqual(dateCheck.hidden, false);
    assert.strictEqual(dateCheck.actual, dateCheck.expected);

    await page.click('#clock-subtitle-mode-options [data-subtitle-mode="custom"]');
    await page.fill('#clock-subtitle-input', '   Deep Work   ');
    await page.locator('#clock-subtitle-input').dispatchEvent('blur');
    assert.strictEqual(await page.evaluate(() => document.getElementById('greeting').textContent), 'Deep Work');
    await page.fill('#clock-subtitle-input', '   ');
    await page.locator('#clock-subtitle-input').dispatchEvent('blur');
    assert.strictEqual(await page.evaluate(() => document.getElementById('greeting').hidden), true);
    await page.fill('#clock-subtitle-input', 'Focus Mode');
    await page.locator('#clock-subtitle-input').dispatchEvent('blur');

    await page.click('#search-motto-mode-options [data-motto-mode="custom"]');
    await page.fill('#search-motto-input', 'Stay curious.');
    await page.locator('#search-motto-input').dispatchEvent('blur');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').textContent), 'Stay curious.');
    await page.click('#settings-close');
    await page.waitForTimeout(320);

    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.getElementById('greeting').textContent), 'Focus Mode');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').textContent), 'Stay curious.');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), false);

    await page.fill('#search-input', 'abc');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), true);
    await page.fill('#search-input', '');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), false);

    await page.click('#settings-btn');
    await page.waitForSelector('#settings-panel.is-open');
    await page.click('#clock-open-btn');
    await page.click('#search-motto-mode-options [data-motto-mode="none"]');
    await page.click('#settings-close');
    await page.waitForTimeout(320);
    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), true);

    // Legacy showGreeting=false migration without clockSubtitleMode
    await page.evaluate(() => {
      localStorage.removeItem('newtab-setting:clockSubtitleMode');
      localStorage.setItem('newtab-setting:showGreeting', JSON.stringify({ value: false, version: 'legacy-1' }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.getElementById('greeting').hidden), true);
    assert.strictEqual(
      await page.evaluate(() => JSON.parse(localStorage.getItem('newtab-setting:clockSubtitleMode')).value),
      'none',
    );

    // Restore defaults for clean baseline checks below
    await page.evaluate(() => {
      window.__willowPreferences.write('clockStyle', 'mono');
      window.__willowPreferences.write('clockFormat', '24h');
      window.__willowPreferences.write('showSeconds', false);
      window.__willowPreferences.write('clockSubtitleMode', 'greeting');
      window.__willowPreferences.write('searchMottoMode', 'default');
    });
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').textContent), 'Think Different.');

    // Rapid open-close-open Settings panel must finish open
    await page.click('#settings-btn');
    await page.waitForSelector('#settings-panel.is-open');
    await page.click('#settings-close');
    await page.waitForTimeout(25);
    await page.click('#settings-btn');
    await page.waitForTimeout(350);
    const panelOpenAfterRapidToggle = await page.evaluate(() => {
      const panel = document.getElementById('settings-panel');
      return !panel.hidden && panel.classList.contains('is-open') && getComputedStyle(panel).opacity === '1';
    });
    assert.strictEqual(panelOpenAfterRapidToggle, true, 'Rapid open-close-open left settings panel in a broken state');
    await page.click('#settings-close');
    await page.waitForTimeout(320);

    // Check clicking suggestions dropdown padding does NOT close or blur input
    await page.click('#search-input');
    await page.fill('#search-input', 'hi');
    await page.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    const ddBox = await page.locator('#suggestions-dropdown').boundingBox();
    assert(ddBox, 'Suggestions dropdown must have a bounding box');
    await page.mouse.move(ddBox.x + ddBox.width - 2, ddBox.y + 2);
    await page.mouse.down();
    await page.mouse.up();
    assert.strictEqual(await page.evaluate(() => document.getElementById('suggestions-dropdown').hidden), false);
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'search-input');
    await page.keyboard.press('Escape');

    // Check semantic HTML & A11y via DOM & CDP AXTree
    const a11yChecks = await page.evaluate(() => {
      const missingType = Array.from(document.querySelectorAll('button')).filter(
        (btn) => btn.type !== 'button' && btn.type !== 'submit',
      ).length;
      const missingSvgHidden = Array.from(document.querySelectorAll('button svg')).filter(
        (svg) => !svg.closest('[aria-hidden="true"]') && svg.getAttribute('aria-hidden') !== 'true',
      ).length;
      const engineLabel = document.getElementById('engine-toggle').getAttribute('aria-label');
      const wallpaperModeRadio = document.querySelector('#mode-toggle [data-mode="wallpaper"]');
      const describedByInColorMode = wallpaperModeRadio.getAttribute('aria-describedby');
      return { missingType, missingSvgHidden, engineLabel, describedByInColorMode };
    });
    assert.strictEqual(a11yChecks.missingType, 0, 'Every non-submit button must specify type="button"');
    assert.strictEqual(a11yChecks.missingSvgHidden, 0, 'Decorative SVGs in buttons must have aria-hidden="true"');
    assert(a11yChecks.engineLabel.includes('Google'), `Engine toggle should include current engine name, got: ${a11yChecks.engineLabel}`);
    assert.strictEqual(a11yChecks.describedByInColorMode, null, 'Empty-wallpaper hint must not describe wallpaper radio in color mode');

    const cdp = await context.newCDPSession(page);
    const axTree = await cdp.send('Accessibility.getFullAXTree');
    const engineNode = axTree.nodes.find((node) => node.role?.value === 'button' && node.name?.value?.includes('Google'));
    assert(engineNode, 'CDP AXTree must expose current engine name on #engine-toggle');

    // Legacy migration test (#5577AA -> mist-blue with Toast; reload -> no Toast; #E7E1D3 -> silent warm-oat)
    await page.evaluate(() => {
      localStorage.setItem('theme', 'light');
      localStorage.removeItem('newtab-setting:lightPalette');
      localStorage.setItem('newtab-setting:bgColor', JSON.stringify({ value: '#5577AA', version: 'mig-1' }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'mist-blue');
    assert.strictEqual(
      await page.evaluate(() => document.getElementById('toast-region').classList.contains('visible')),
      true,
      'Custom HEX migration must display a one-time Toast',
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    assert.strictEqual(
      await page.evaluate(() => document.getElementById('toast-region').classList.contains('visible')),
      false,
      'Migrated palette reload must not repeat Toast',
    );
    await page.evaluate(() => {
      localStorage.removeItem('newtab-setting:lightPalette');
      localStorage.setItem('newtab-setting:bgColor', JSON.stringify({ value: '#E7E1D3', version: 'mig-2' }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'warm-oat');
    assert.strictEqual(
      await page.evaluate(() => document.getElementById('toast-region').classList.contains('visible')),
      false,
      'Exact legacy preset match should migrate silently without Toast',
    );

    // Import wallpapers (1 split white-top/black-bottom 240x160, 1 portrait 100x2100 for long-edge compress check)
    const splitPng = encodePng(240, 160, (_, y, _w, h) => (y < h / 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const tallPng = encodePng(100, 2100, () => [32, 64, 96, 255]);

    await page.click('#settings-btn');
    await page.waitForSelector('#settings-panel.is-open');
    await page.click('#theme-options .theme-option[data-theme="dark"]');
    await page.click('#mode-toggle [data-mode="wallpaper"]');
    await page.waitForSelector('#wallpaper-section:not([hidden])');

    // Switch #mode-toggle & verify wallpaper mode with 0 wallpapers shows hint, then disappears after upload
    assert.strictEqual(await page.evaluate(() => document.getElementById('wallpaper-mode-hint').hidden), false);
    assert.strictEqual(
      await page.evaluate(() => document.querySelector('#mode-toggle [data-mode="wallpaper"]').getAttribute('aria-describedby')),
      'wallpaper-mode-hint',
    );

    await page.click('#wallpaper-open-btn');
    await page.waitForSelector('#wallpaper-settings-view:not([hidden])');
    await page.setInputFiles('#wallpaper-photo-input', [
      { name: 'split.png', mimeType: 'image/png', buffer: splitPng },
      { name: 'tall.png', mimeType: 'image/png', buffer: tallPng },
    ]);
    await page.waitForSelector('.wallpaper-thumb[data-id]');
    assert.strictEqual(await page.locator('.wallpaper-thumb').count(), 2);

    // Check tall portrait wallpaper was compressed along its long edge (height <= 1920)
    const tallStoredHeight = await page.evaluate(async () => {
      const lib = await window.__wallpaperAssets.getLibrary();
      const tallItem = lib.wallpapers.find((w) => w.name === 'tall.png');
      const full = await window.__wallpaperAssets.get(tallItem.id);
      const img = new Image();
      img.src = full.data;
      await img.decode();
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    assert(tallStoredHeight.h <= 1920, `Tall wallpaper should scale along long edge <= 1920, got ${tallStoredHeight.h}px`);

    // Activate split wallpaper explicitly
    await page.locator('.wallpaper-thumb', { hasText: 'split.png' }).locator('.wallpaper-thumb-main').click();
    await page.waitForTimeout(250);

    // Verify Dark Mode + Wallpaper Mode keeps Settings panel, About modal, Delete Confirm, and Toast DARK
    const darkWallpaperPanelBg = await page.evaluate(() => getComputedStyle(document.getElementById('settings-panel')).backgroundColor);
    assert.strictEqual(darkWallpaperPanelBg, 'rgb(20, 19, 17)', `Settings panel in dark+wallpaper must stay #141311, got ${darkWallpaperPanelBg}`);

    // Verify management mode, disabled delete hover, enabled danger hover, batch delete focus trap & focus restore
    await page.click('#wallpaper-select-mode-btn');
    const delBtn = page.locator('#wallpaper-delete-selected-btn');
    assert.strictEqual(await delBtn.isDisabled(), true);
    const beforeHover = await delBtn.evaluate((el) => getComputedStyle(el).color);
    await delBtn.hover();
    await page.waitForTimeout(200);
    const afterDisabledHover = await delBtn.evaluate((el) => getComputedStyle(el).color);
    assert.strictEqual(afterDisabledHover, beforeHover, 'Disabled delete button must not change color on hover');

    // Select tall.png for delete -> test enabled danger hover + confirm dialog focus trap + post-delete focus
    await page.locator('.wallpaper-thumb', { hasText: 'tall.png' }).locator('.wallpaper-thumb-main').click();
    assert.strictEqual(await delBtn.isDisabled(), false);
    await delBtn.hover();
    await page.waitForTimeout(200);
    const enabledDangerColor = await delBtn.evaluate((el) => getComputedStyle(el).color);
    assert.strictEqual(enabledDangerColor, 'rgb(239, 129, 118)', `Enabled danger button must apply dark danger hover red, got ${enabledDangerColor}`);

    await delBtn.click();
    await page.waitForSelector('#wallpaper-confirm-dialog.is-open');
    const confirmBg = await page.evaluate(() => getComputedStyle(document.getElementById('wallpaper-confirm-dialog')).backgroundColor);
    assert.strictEqual(confirmBg, 'rgb(20, 19, 17)', 'Delete confirm dialog must stay dark in Dark Mode');

    // Test trapFocus handles container/external focus
    await page.evaluate(() => document.getElementById('wallpaper-confirm-dialog').focus());
    await page.keyboard.press('Tab');
    const focusedInsideConfirm = await page.evaluate(() => document.getElementById('wallpaper-confirm-dialog').contains(document.activeElement));
    assert.strictEqual(focusedInsideConfirm, true, 'Tab from dialog container must move focus into dialog buttons');

    await page.click('#wallpaper-confirm-submit');
    await page.waitForTimeout(320);
    const postDeleteFocus = await page.evaluate(() => ({
      id: document.activeElement?.id,
      tag: document.activeElement?.tagName,
      disabled: document.activeElement?.disabled,
      inPanel: document.getElementById('settings-panel').contains(document.activeElement),
    }));
    assert.strictEqual(postDeleteFocus.inPanel, true, 'Post-delete focus must remain inside Settings panel');
    assert.notStrictEqual(postDeleteFocus.tag, 'BODY', 'Post-delete focus must never fall back to BODY');
    assert.strictEqual(postDeleteFocus.disabled, false, 'Post-delete focus must never target a disabled button');

    await page.click('#wallpaper-manage-done-btn');

    // Check aria-valuetext on overlay slider & flip card contrast across light/dark wallpaper surfaces
    await page.click('#wallpaper-preferences-tab');
    const overlayVal = await page.evaluate(() => document.getElementById('overlay-slider').getAttribute('aria-valuetext'));
    assert.strictEqual(overlayVal, '25%');

    await page.evaluate(() => window.__willowPreferences.write('clockStyle', 'flip'));
    await page.click('#wallpaper-surface-mode-options [data-surface-mode="light"]');
    await page.waitForTimeout(250);
    const lightWallFlip = await page.evaluate(() => {
      const card = document.querySelector('#clock-stage .clock-flip-card');
      return { bg: getComputedStyle(card).backgroundColor, fg: getComputedStyle(card).color };
    });
    assert.strictEqual(lightWallFlip.bg, 'rgba(248, 245, 238, 0.94)');
    assert.strictEqual(lightWallFlip.fg, 'rgb(39, 38, 28)');

    await page.click('#wallpaper-surface-mode-options [data-surface-mode="dark"]');
    await page.waitForTimeout(250);
    const darkWallFlip = await page.evaluate(() => {
      const card = document.querySelector('#clock-stage .clock-flip-card');
      return { bg: getComputedStyle(card).backgroundColor, fg: getComputedStyle(card).color };
    });
    assert.strictEqual(darkWallFlip.bg, 'rgba(28, 25, 21, 0.94)');
    assert.strictEqual(darkWallFlip.fg, 'rgb(243, 237, 223)');

    await page.click('#wallpaper-surface-mode-options [data-surface-mode="light"]');
    await page.evaluate(() => window.__willowPreferences.write('clockStyle', 'mono'));
    await page.waitForTimeout(200);

    await page.click('#settings-back');
    // Returning to main settings view when 1 wallpaper exists must NOT set aria-describedby on wallpaper radio
    assert.strictEqual(
      await page.evaluate(() => document.querySelector('#mode-toggle [data-mode="wallpaper"]').getAttribute('aria-describedby')),
      null,
    );
    await page.locator('#shadow-slider').fill('0');
    await page.locator('#shadow-slider').dispatchEvent('input');
    assert.strictEqual(await page.evaluate(() => document.getElementById('shadow-slider').getAttribute('aria-valuetext')), '0');

    // Also verify About modal is dark in Dark+Wallpaper
    await page.click('#about-btn');
    await page.waitForSelector('#about-panel.is-open');
    assert.strictEqual(
      await page.evaluate(() => getComputedStyle(document.getElementById('about-panel')).backgroundColor),
      'rgb(20, 19, 17)',
    );
    await page.click('#about-close');
    await page.waitForTimeout(260);
    await page.click('#settings-close');
    await page.waitForTimeout(320);

    // Check wallpaper search focus with shadow=0 changes ::after borderColor & Phase 0 dropdown contrast
    const unfocusedBorder = await page.evaluate(() => getComputedStyle(document.querySelector('.search-input-wrapper'), '::after').borderColor);
    await page.click('#search-input');
    await page.waitForTimeout(200);
    const focusedBorder = await page.evaluate(() => getComputedStyle(document.querySelector('.search-input-wrapper'), '::after').borderColor);
    assert.notStrictEqual(focusedBorder, unfocusedBorder, `Search wrapper ::after border-color must change visibly on focus even at shadow=0 (${unfocusedBorder} -> ${focusedBorder})`);

    await page.fill('#search-input', 'hi');
    await page.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    const suggestContrast = await page.evaluate(() => {
      const item = document.querySelector('#suggestions-dropdown .suggest-item');
      const dd = document.getElementById('suggestions-dropdown');
      return {
        fg: getComputedStyle(item).color,
        bg: getComputedStyle(dd).backgroundColor,
      };
    });
    const ratio = contrastRatio(parseRgb(suggestContrast.fg), parseRgb(suggestContrast.bg));
    assert(ratio >= 4.5, `Wallpaper suggestion item contrast ${ratio.toFixed(2)} < 4.5`);

    // Check BFCache pageshow(persisted=true)
    await page.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });

    await context.close();

    // 2. Chrome Store variant boot & suggestions toggle defaults check
    const csContext = await setupContext(browser, { locale: 'zh-CN' });
    const csPage = await csContext.newPage();
    csPage.on('pageerror', (err) => errors.push(`chrome-store pageerror: ${err.message}`));
    csPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`chrome-store console.error: ${msg.text()}`);
    });
    await csPage.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'networkidle' });
    assert.strictEqual(await csPage.evaluate(() => document.documentElement.dataset.variant), 'chrome-store');
    assert.strictEqual(await csPage.evaluate(() => document.getElementById('suggestions-toggle').dataset.enabled), 'false');
    await csContext.close();

    // 3. Narrow 340px English layout check (no clipping of 0 wallpapers or Add Wallpaper)
    const narrowContext = await setupContext(browser, { viewport: { width: 340, height: 700 }, locale: 'en-US' });
    const narrowPage = await narrowContext.newPage();
    await narrowPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await narrowPage.click('#settings-btn');
    await narrowPage.waitForSelector('#settings-panel.is-open');
    await narrowPage.click('#mode-toggle [data-mode="wallpaper"]');
    await narrowPage.click('#wallpaper-open-btn');
    await narrowPage.waitForSelector('#wallpaper-library-panel:not([hidden])');
    const narrowClip = await narrowPage.evaluate(() => {
      const count = document.getElementById('wallpaper-library-count');
      const addBtn = document.getElementById('wallpaper-add-btn');
      const addSpan = document.getElementById('wallpaper-add-label');
      const tabOverflow = Array.from(document.querySelectorAll('#wallpaper-tabs .wallpaper-tab')).some(
        (tab) => tab.scrollWidth > tab.clientWidth + 1,
      );
      return {
        countText: count.textContent,
        addText: addSpan.textContent,
        countClipped: count.scrollWidth > count.clientWidth + 1,
        addClipped: addSpan.scrollWidth > addBtn.clientWidth + 1,
        tabOverflow,
      };
    });
    assert.strictEqual(narrowClip.countClipped, false, `340px EN count clipped: "${narrowClip.countText}"`);
    assert.strictEqual(narrowClip.addClipped, false, `340px EN add button clipped: "${narrowClip.addText}"`);
    assert.strictEqual(narrowClip.tabOverflow, false, '340px EN wallpaper 3 tabs must not clip or overflow');

    // Narrow 340px EN check for Clock subview + flip 12h + seconds + English date subtitle
    await narrowPage.click('#settings-back');
    await narrowPage.click('#clock-open-btn');
    await narrowPage.waitForSelector('#clock-settings-view:not([hidden])');
    await narrowPage.click('#clock-style-options [data-clock-style="flip"]');
    await narrowPage.click('#clock-format-options [data-clock-format="12h"]');
    await narrowPage.click('#clock-seconds-toggle');
    await narrowPage.click('#clock-subtitle-mode-options [data-subtitle-mode="date"]');
    const narrowPanelOverflow = await narrowPage.evaluate(() => {
      const view = document.getElementById('clock-settings-view');
      return view.scrollWidth > view.clientWidth + 1;
    });
    assert.strictEqual(narrowPanelOverflow, false, '340px EN #clock-settings-view must not overflow horizontally');
    await narrowPage.click('#settings-close');
    await narrowPage.waitForTimeout(320);
    const narrowClockFit = await narrowPage.evaluate(() => {
      const now = new Date();
      const expectedDate = new Intl.DateTimeFormat('en', {
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(now);
      const flipRect = document.querySelector('#clock-stage .clock-flip').getBoundingClientRect();
      return {
        scrollOverflow: document.documentElement.scrollWidth > window.innerWidth,
        greetingText: document.getElementById('greeting').textContent,
        expectedDate,
        flipFits: flipRect.left >= 0 && flipRect.right <= window.innerWidth,
      };
    });
    assert.strictEqual(narrowClockFit.scrollOverflow, false, '340px EN flip+seconds must not overflow horizontally');
    assert.strictEqual(narrowClockFit.greetingText, narrowClockFit.expectedDate);
    assert.strictEqual(narrowClockFit.flipFits, true, '340px EN flip+seconds must fit inside viewport');
    await narrowContext.close();

    // 4. Privacy policy dark mode check
    const privacyContext = await setupContext(browser, { colorScheme: 'dark', locale: 'en-US' });
    const privacyPage = await privacyContext.newPage();
    await privacyPage.goto(`${baseUrl}/privacy-policy.html`, { waitUntil: 'networkidle' });
    const privacyColors = await privacyPage.evaluate(() => {
      const styles = getComputedStyle(document.body);
      return { bg: styles.backgroundColor, fg: styles.color };
    });
    assert.strictEqual(privacyColors.bg, 'rgb(20, 19, 17)', `Privacy policy dark mode bg expected rgb(20, 19, 17), got ${privacyColors.bg}`);
    assert(contrastRatio(parseRgb(privacyColors.fg), parseRgb(privacyColors.bg)) >= 7.0, 'Privacy policy dark text contrast < 7.0');
    await privacyContext.close();

    // 5. Short viewport 1280x480 check for stacked, analog, and flip (with seconds)
    const shortContext = await setupContext(browser, { viewport: { width: 1280, height: 480 }, locale: 'zh-CN' });
    const shortPage = await shortContext.newPage();
    shortPage.on('pageerror', (err) => errors.push(`short pageerror: ${err.message}`));
    shortPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`short console.error: ${msg.text()}`);
    });
    await shortPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    for (const style of ['stacked', 'analog', 'flip']) {
      await shortPage.evaluate((nextStyle) => {
        window.__willowPreferences.write('clockStyle', nextStyle);
        window.__willowPreferences.write('showSeconds', true);
      }, style);
      const fit = await shortPage.evaluate(() => {
        const searchBox = document.getElementById('search-input').getBoundingClientRect();
        const clockBox = document.getElementById('clock-stage').getBoundingClientRect();
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          clockVisible: clockBox.width > 0 && clockBox.height > 0 && clockBox.top >= 0,
          searchFits: searchBox.bottom <= window.innerHeight,
        };
      });
      assert.strictEqual(fit.overflowX, false, `1280x480 ${style} horizontal overflow`);
      assert.strictEqual(fit.clockVisible, true, `1280x480 ${style} clock not visible`);
      assert.strictEqual(fit.searchFits, true, `1280x480 ${style} pushed search box past 480px`);
    }
    await shortContext.close();

    // 6. Phase 3 Bing Daily Wallpaper: default-off zero requests, 8-day cache, attribution, save-to-local dedup, offline & responsive check
    const bingDayPngs = new Map();
    for (let i = 0; i < 8; i += 1) {
      bingDayPngs.set(
        `Day${i}`,
        encodePng(240, 160, () => [(25 + i * 28) % 255, (70 + i * 20) % 255, (145 + i * 12) % 255, 255]),
      );
    }
    const formatKey = (date) => (
      `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
    );
    const makeBingFeed = () => ({
      images: Array.from({ length: 8 }, (_, idx) => {
        const d = new Date();
        d.setDate(d.getDate() - idx);
        const key = formatKey(d);
        return {
          startdate: key,
          enddate: key,
          url: `/th?id=OHR.Day${idx}.jpg`,
          copyright: `Bing Mock Scene ${idx} (© Mock Photographer ${idx})`,
          copyrightlink: `/search?q=BingScene${idx}`,
          title: `Scene Title ${idx}`,
        };
      }),
    });

    async function attachBingMockRoutes(targetContext, state) {
      await targetContext.route(/^https:\/\/www\.bing\.com\//, async (route) => {
        const url = route.request().url();
        state.requests.push(url);
        if (state.offline) {
          await route.abort();
          return;
        }
        if (url.includes('/HPImageArchive.aspx')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify(makeBingFeed()),
          });
          return;
        }
        const dayMatch = /OHR\.(Day\d)\.jpg/.exec(url);
        if (dayMatch && bingDayPngs.has(dayMatch[1])) {
          await route.fulfill({
            status: 200,
            contentType: 'image/png',
            headers: { 'access-control-allow-origin': '*' },
            body: bingDayPngs.get(dayMatch[1]),
          });
          return;
        }
        await route.abort();
      });
    }

    const bingState = { offline: false, requests: [] };
    const bingContext = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
    await attachBingMockRoutes(bingContext, bingState);
    const bingPage = await bingContext.newPage();
    bingPage.on('pageerror', (err) => errors.push(`bing pageerror: ${err.message}`));
    bingPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`bing console.error: ${msg.text()}`);
    });

    await bingPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await bingPage.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(bingState.requests.length, 0, 'Bing disabled by default must make zero network requests');

    await bingPage.click('#settings-btn');
    await bingPage.waitForSelector('#settings-panel.is-open');
    await bingPage.click('#mode-toggle [data-mode="wallpaper"]');
    await bingPage.click('#wallpaper-open-btn');
    await bingPage.click('#wallpaper-bing-tab');
    await bingPage.click('#bing-enable-btn');

    await bingPage.waitForFunction(
      () => document.querySelectorAll('#bing-gallery .bing-thumb').length === 8
        && document.body.classList.contains('has-wallpaper')
        && document.getElementById('wallpaper-attribution').hidden === false,
    );
    const day0Attr = await bingPage.evaluate(() => {
      const link = document.getElementById('wallpaper-attribution-link');
      const text = document.getElementById('wallpaper-attribution-text').textContent;
      return { rel: link.getAttribute('rel'), href: link.href, text };
    });
    assert.strictEqual(day0Attr.rel, 'noopener noreferrer');
    assert(day0Attr.href.startsWith('https://www.bing.com/search?q=BingScene0'), `Unexpected Bing attribution link: ${day0Attr.href}`);
    assert(day0Attr.text.includes('Bing Mock Scene 0'));

    // Switch to Day 1 wallpaper -> verify attribution updates
    await bingPage.locator('#bing-gallery .bing-thumb').nth(1).locator('.wallpaper-thumb-main').click();
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution-text').textContent.includes('Bing Mock Scene 1'));

    // Toggle attribution visibility off then back on
    await bingPage.click('#bing-attribution-toggle');
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution').hidden === true);
    await bingPage.click('#bing-attribution-toggle');
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution').hidden === false);

    // Save Day 0 to local library -> check persistence & duplicate prevention
    const day0SaveBtn = bingPage.locator('#bing-gallery .bing-thumb').first().locator('.bing-save-btn');
    await day0SaveBtn.click();
    await bingPage.waitForFunction(() => document.querySelector('#bing-gallery .bing-thumb .bing-save-btn')?.classList.contains('saved'));
    const afterFirstSave = await bingPage.evaluate(async () => {
      const lib = await window.__wallpaperAssets.getLibrary();
      return { count: lib.wallpapers.length, source: lib.wallpaperSource, itemId: lib.onlineWallpapers[0].id };
    });
    assert.strictEqual(afterFirstSave.count, 1);
    assert.strictEqual(afterFirstSave.source, 'bing');
    await day0SaveBtn.click();
    await bingPage.waitForTimeout(150);
    const afterDupSave = await bingPage.evaluate(async () => {
      const lib = await window.__wallpaperAssets.getLibrary();
      const dupRes = await window.__wallpaperAssets.saveOnlineToLocal(lib.onlineWallpapers[0].id);
      return { count: lib.wallpapers.length, duplicate: Boolean(dupRes.duplicate) };
    });
    assert.strictEqual(afterDupSave.count, 1, 'Saving same Bing wallpaper twice must deduplicate');
    assert.strictEqual(afterDupSave.duplicate, true);

    // Check attribution & settings button non-overlap across 1280x800, 1280x480, and 340x700
    await bingPage.click('#settings-close');
    await bingPage.waitForTimeout(320);
    for (const vp of [{ width: 1280, height: 800 }, { width: 1280, height: 480 }, { width: 340, height: 700 }]) {
      await bingPage.setViewportSize(vp);
      const layout = await bingPage.evaluate(() => {
        const attrRect = document.getElementById('wallpaper-attribution').getBoundingClientRect();
        const btnRect = document.getElementById('settings-btn').getBoundingClientRect();
        const overlaps = !(
          attrRect.right <= btnRect.left - 2
          || attrRect.left >= btnRect.right + 2
          || attrRect.bottom <= btnRect.top - 2
          || attrRect.top >= btnRect.bottom + 2
        );
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          inBounds: attrRect.left >= 0 && attrRect.right <= window.innerWidth && attrRect.bottom <= window.innerHeight,
          overlaps,
        };
      });
      assert.strictEqual(layout.overflowX, false, `${vp.width}x${vp.height} Bing page overflow`);
      assert.strictEqual(layout.inBounds, true, `${vp.width}x${vp.height} attribution clipped outside viewport`);
      assert.strictEqual(layout.overlaps, false, `${vp.width}x${vp.height} attribution overlaps #settings-btn`);
    }

    // Offline reload must still display cached Bing wallpaper & attribution without errors
    await bingPage.setViewportSize({ width: 1280, height: 800 });
    bingState.offline = true;
    await bingPage.reload({ waitUntil: 'networkidle' });
    await bingPage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));
    assert.strictEqual(await bingPage.evaluate(() => document.getElementById('wallpaper-attribution').hidden), false);
    assert(await bingPage.evaluate(() => document.getElementById('wallpaper-attribution-text').textContent.includes('Bing Mock Scene 1')));
    await bingContext.close();

    // 7. Chrome Web Store Bing optional permission + navigator.locks race test
    const csBingState = { offline: false, requests: [] };
    const csBingContext = await setupContext(browser, { locale: 'zh-CN' });
    await attachBingMockRoutes(csBingContext, csBingState);
    await csBingContext.addInitScript(() => {
      const granted = new Set();
      const addedListeners = new Set();
      const removedListeners = new Set();
      let pendingResolve = null;
      window.__mockPermMode = 'grant';
      window.__permLog = { requested: [], removed: [] };
      window.__hasPendingPerm = () => typeof pendingResolve === 'function';
      window.__resolvePendingPerm = (value) => {
        const fn = pendingResolve;
        pendingResolve = null;
        if (value) granted.add('https://www.bing.com/*');
        fn?.(Boolean(value));
      };
      window.__getGrantedOrigins = () => Array.from(granted);
      window.chrome = window.chrome || {};
      window.chrome.permissions = {
        async contains({ origins = [] }) {
          return origins.every((o) => granted.has(o));
        },
        request({ origins = [] }) {
          window.__permLog.requested.push(...origins);
          if (window.__mockPermMode === 'deferred') {
            return new Promise((resolve) => { pendingResolve = resolve; });
          }
          if (window.__mockPermMode === 'deny') return Promise.resolve(false);
          origins.forEach((o) => granted.add(o));
          addedListeners.forEach((fn) => fn({ origins }));
          return Promise.resolve(true);
        },
        async remove({ origins = [] }) {
          window.__permLog.removed.push(...origins);
          origins.forEach((o) => granted.delete(o));
          removedListeners.forEach((fn) => fn({ origins }));
          return true;
        },
        onAdded: { addListener(fn) { addedListeners.add(fn); } },
        onRemoved: { addListener(fn) { removedListeners.add(fn); } },
      };
    });
    const csBingPage = await csBingContext.newPage();
    csBingPage.on('pageerror', (err) => errors.push(`cs-bing pageerror: ${err.message}`));
    csBingPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`cs-bing console.error: ${msg.text()}`);
    });
    await csBingPage.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'networkidle' });
    assert.strictEqual(csBingState.requests.length, 0, 'Chrome Store Bing disabled must make zero requests');

    await csBingPage.click('#settings-btn');
    await csBingPage.waitForSelector('#settings-panel.is-open');
    await csBingPage.click('#mode-toggle [data-mode="wallpaper"]');
    await csBingPage.click('#wallpaper-open-btn');
    await csBingPage.click('#wallpaper-bing-tab');
    await csBingPage.click('#bing-enable-btn');

    await csBingPage.waitForFunction(
      () => document.querySelectorAll('#bing-gallery .bing-thumb').length === 8
        && document.body.classList.contains('has-wallpaper'),
    );
    assert(await csBingPage.evaluate(() => window.__permLog.requested.includes('https://www.bing.com/*')));

    // Disable Bing -> revokes optional permission and clears attribution
    await csBingPage.click('#bing-enable-toggle');
    await csBingPage.waitForFunction(
      () => document.getElementById('bing-enable-toggle').checked === false
        && !window.__getGrantedOrigins().includes('https://www.bing.com/*'),
    );
    assert(await csBingPage.evaluate(() => window.__permLog.removed.includes('https://www.bing.com/*')));
    assert.strictEqual(await csBingPage.evaluate(() => document.getElementById('wallpaper-attribution').hidden), true);

    // Concurrent race: deferred prompt resolves AFTER another tab already disabled bingEnabled
    await csBingPage.evaluate(() => { window.__mockPermMode = 'deferred'; });
    await csBingPage.click('#bing-enable-btn');
    await csBingPage.waitForFunction(() => window.__hasPendingPerm());
    await csBingPage.evaluate(() => {
      window.__willowPreferences.write('bingEnabled', false);
      window.__resolvePendingPerm(true);
    });
    await csBingPage.waitForTimeout(200);
    const raceResult = await csBingPage.evaluate(() => ({
      prefValue: JSON.parse(localStorage.getItem('newtab-setting:bingEnabled')).value,
      granted: window.__getGrantedOrigins(),
    }));
    assert.strictEqual(raceResult.prefValue, false, 'Concurrent disable must win over stale permission prompt');
    assert.strictEqual(raceResult.granted.includes('https://www.bing.com/*'), false, 'Stale grant must be revoked inside lock');
    await csBingContext.close();

    // 8. IndexedDB v2 -> v3 lossless upgrade check
    const upgradeContext = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
    const upgradePage = await upgradeContext.newPage();
    upgradePage.on('pageerror', (err) => errors.push(`idb-upgrade pageerror: ${err.message}`));
    upgradePage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`idb-upgrade console.error: ${msg.text()}`);
    });
    await upgradePage.goto(`${baseUrl}/privacy-policy.html`, { waitUntil: 'networkidle' });
    const sampleDataUrl = `data:image/png;base64,${encodePng(64, 64, () => [42, 92, 132, 255]).toString('base64')}`;
    await upgradePage.evaluate((dataUrl) => new Promise((resolve, reject) => {
      const req = indexedDB.open('willowtab-assets', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('wallpapers', { keyPath: 'id' });
        db.createObjectStore('library');
        db.createObjectStore('thumbnails');
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['wallpapers', 'library'], 'readwrite');
        tx.objectStore('wallpapers').put({
          id: 'v2-local-1',
          name: 'LegacyV2.png',
          sourcePath: 'LegacyV2.png',
          brightness: 0.25,
          complexity: 0.2,
          createdAt: 1000,
          data: dataUrl,
        });
        tx.objectStore('library').put({
          revision: 1,
          bgMode: 'wallpaper',
          activeWallpaperId: 'v2-local-1',
          wallpapers: [{
            id: 'v2-local-1',
            name: 'LegacyV2.png',
            sourcePath: 'LegacyV2.png',
            brightness: 0.25,
            complexity: 0.2,
            createdAt: 1000,
          }],
          wallpaperRotation: 'off',
          wallpaperRotationMode: 'sequence',
          lastWallpaperRotationAt: 0,
        }, 'state');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    }), sampleDataUrl);

    await upgradePage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await upgradePage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));
    const upgradedInfo = await upgradePage.evaluate(async () => {
      const lib = await window.__wallpaperAssets.getLibrary();
      const dbCheck = await new Promise((resolve, reject) => {
        const req = indexedDB.open('willowtab-assets');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const info = {
            version: db.version,
            hasOnlineStore: db.objectStoreNames.contains('onlineWallpapers'),
          };
          db.close();
          resolve(info);
        };
      });
      return {
        dbCheck,
        localIds: lib.wallpapers.map((w) => w.id),
        wallpaperSource: lib.wallpaperSource,
      };
    });
    assert.strictEqual(upgradedInfo.dbCheck.version, 3);
    assert.strictEqual(upgradedInfo.dbCheck.hasOnlineStore, true);
    assert.deepStrictEqual(upgradedInfo.localIds, ['v2-local-1']);
    assert.strictEqual(upgradedInfo.wallpaperSource, 'local');
    await upgradeContext.close();

    assert.strictEqual(errors.length, 0, `Unexpected browser errors:\n${errors.join('\n')}`);
    console.log('E2E validation passed across generic, chrome-store, Bing offline/race, IDB v2->v3, narrow EN, short 480p, and dark privacy-policy.');
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((error) => {
  console.error(`E2E validation failed: ${error.stack || error.message}`);
  process.exit(1);
});
