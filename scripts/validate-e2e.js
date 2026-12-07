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

const DEFAULT_SCREENSHOT_DIR = path.join(
  'C:',
  'Users',
  '26718',
  '.gemini',
  'antigravity',
  'brain',
  'ea3f893c-a2a9-41cc-b6c1-f40eb34c1480',
);
const SCREENSHOT_DIR = process.env.AERO_SCREENSHOT_DIR
  || (fs.existsSync(DEFAULT_SCREENSHOT_DIR) ? DEFAULT_SCREENSHOT_DIR : '');

async function maybeScreenshot(page, filename) {
  if (!SCREENSHOT_DIR) return;
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename) });
}

async function openSettings(page) {
  await page.click('#engine-toggle');
  await page.waitForSelector('#engine-dropdown.visible');
  await page.click('#engine-dropdown .engine-dropdown-settings[data-action="settings"]');
  await page.waitForSelector('#settings-panel.is-open');
}

function parseRgb(cssColor) {
  const srgbMatch = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/i.exec(cssColor || '');
  if (srgbMatch) {
    return {
      r: Number(srgbMatch[1]) * 255,
      g: Number(srgbMatch[2]) * 255,
      b: Number(srgbMatch[3]) * 255,
      a: srgbMatch[4] == null ? 1 : Number(srgbMatch[4]),
    };
  }
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i.exec(cssColor || '');
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] == null ? 1 : Number(match[4]),
  };
}

function compositeOver(fg, bg) {
  const a = fg.a ?? 1;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

function relativeLuminance({ r, g, b }) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function setupContext(browser, options = {}) {
  const contextOptions = {
    locale: options.locale || 'zh-CN',
    viewport: options.viewport || { width: 1280, height: 800 },
    colorScheme: options.colorScheme || 'light',
  };
  if (options.userAgent) contextOptions.userAgent = options.userAgent;
  const context = await browser.newContext(contextOptions);
  if (options.skipOnboarding !== false) {
    await context.addInitScript(() => {
      try {
        localStorage.setItem('willowtab-onboarding-v1', '1');
      } catch (_) {}
    });
  }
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
    // 0. Browser-aware Mandatory First-Run Onboarding (Chrome 3 steps vs Edge 2 steps) & Replay
    const chromeOnboardCtx = await setupContext(browser, {
      colorScheme: 'light',
      locale: 'zh-CN',
      skipOnboarding: false,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    const chromeOnboardPage = await chromeOnboardCtx.newPage();
    chromeOnboardPage.on('pageerror', (err) => errors.push(`chrome-onboard pageerror: ${err.message}`));
    chromeOnboardPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`chrome-onboard console.error: ${msg.text()}`);
    });
    await chromeOnboardPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await chromeOnboardPage.waitForSelector('#onboarding-card:not([hidden])');
    const step1State = await chromeOnboardPage.evaluate(() => ({
      badge: document.getElementById('onboarding-step-badge').textContent.trim(),
      spotlight: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'),
      skipHidden: document.getElementById('onboarding-skip').hidden,
      prevHidden: document.getElementById('onboarding-prev').hidden,
      visualHidden: document.getElementById('onboarding-visual').hidden,
    }));
    assert(step1State.badge.endsWith('1/3'), `Chrome onboarding step 1 badge mismatch: ${step1State.badge}`);
    assert.strictEqual(step1State.spotlight, false, 'Intro step 1 must not spotlight engine toggle');
    assert.strictEqual(step1State.skipHidden, true, 'Mandatory first-run must hide Skip button');
    assert.strictEqual(step1State.prevHidden, true);
    assert.strictEqual(step1State.visualHidden, true);

    // Mandatory onboarding must ignore Escape and backdrop clicks
    await chromeOnboardPage.keyboard.press('Escape');
    await chromeOnboardPage.mouse.click(20, 20);
    await chromeOnboardPage.waitForTimeout(120);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), false, 'Mandatory onboarding must stay open after Escape/backdrop click');

    await chromeOnboardPage.click('#onboarding-next');
    await chromeOnboardPage.waitForTimeout(180);
    const step2State = await chromeOnboardPage.evaluate(() => ({
      badge: document.getElementById('onboarding-step-badge').textContent.trim(),
      spotlight: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'),
      visualHidden: document.getElementById('onboarding-visual').hidden,
      hasFooterMock: !!document.querySelector('#onboarding-visual .onboarding-footer-mock .onboarding-menu-item'),
    }));
    assert(step2State.badge.endsWith('2/3'), `Chrome onboarding step 2 badge mismatch: ${step2State.badge}`);
    assert.strictEqual(step2State.spotlight, false);
    assert.strictEqual(step2State.visualHidden, false);
    assert.strictEqual(step2State.hasFooterMock, true, 'Chrome step 2 must show footer removal mock diagram');
    await maybeScreenshot(chromeOnboardPage, 'aero-onboarding-chrome.png');

    await chromeOnboardPage.click('#onboarding-next');
    await chromeOnboardPage.waitForTimeout(180);
    const step3State = await chromeOnboardPage.evaluate(() => {
      const engineToggle = document.getElementById('engine-toggle');
      const engineVisual = engineToggle.querySelector('.search-control-visual');
      const engineSvg = engineToggle.querySelector('svg');
      const timeEl = document.getElementById('time');
      const searchInput = document.getElementById('search-input');
      const backdrop = document.getElementById('onboarding-backdrop');
      const titleEl = document.getElementById('onboarding-title');
      const descEl = document.getElementById('onboarding-desc');
      const hintEl = document.getElementById('onboarding-action-hint');
      const kbdEl = hintEl.querySelector('.onboarding-kbd');
      const centerHit = (el) => {
        const rect = el.getBoundingClientRect();
        return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      };
      const engineHit = centerHit(engineVisual || engineToggle);
      const visualRect = engineVisual.getBoundingClientRect();
      const svgRect = engineSvg.getBoundingClientRect();
      return {
        badge: document.getElementById('onboarding-step-badge').textContent.trim(),
        spotlight: engineToggle.classList.contains('onboarding-spotlight'),
        toggleShadow: getComputedStyle(engineToggle).boxShadow,
        visualShadow: getComputedStyle(engineVisual).boxShadow,
        spotlightCenterDeltaX: Math.abs((svgRect.left + svgRect.width / 2) - (visualRect.left + visualRect.width / 2)),
        spotlightCenterDeltaY: Math.abs((svgRect.top + svgRect.height / 2) - (visualRect.top + visualRect.height / 2)),
        visualHidden: document.getElementById('onboarding-visual').hidden,
        nextHidden: document.getElementById('onboarding-next').hidden,
        openSettingsHidden: document.getElementById('onboarding-open-settings').hidden,
        actionHintHidden: hintEl.hidden,
        descHasShortcut: /Alt\s*\+/i.test(descEl.textContent),
        kbdText: kbdEl ? kbdEl.textContent.trim() : '',
        kbdRectsCount: kbdEl ? kbdEl.getClientRects().length : 0,
        titleSize: parseFloat(getComputedStyle(titleEl).fontSize),
        descSize: parseFloat(getComputedStyle(descEl).fontSize),
        hintSize: parseFloat(getComputedStyle(hintEl).fontSize),
        engineHitIsSelfOrChild: Boolean(engineHit && (engineHit === engineToggle || engineToggle.contains(engineHit))),
        engineHitId: engineHit?.id || engineHit?.className || '',
        timeHitIsBackdrop: centerHit(timeEl) === backdrop,
        inputHitIsBackdrop: centerHit(searchInput) === backdrop,
      };
    });
    assert(step3State.badge.endsWith('3/3'), `Chrome onboarding step 3 badge mismatch: ${step3State.badge}`);
    assert.strictEqual(step3State.spotlight, true, 'Practice step 3 must spotlight #engine-toggle');
    assert.strictEqual(step3State.toggleShadow, 'none', 'Spotlight ring must not sit on unshifted outer #engine-toggle');
    assert(step3State.visualShadow && step3State.visualShadow !== 'none', 'Spotlight ring must render on .search-control-visual');
    assert(
      step3State.spotlightCenterDeltaX <= 0.5 && step3State.spotlightCenterDeltaY <= 0.5,
      `Spotlight circle must be concentric with engine SVG (dx=${step3State.spotlightCenterDeltaX}, dy=${step3State.spotlightCenterDeltaY})`,
    );
    assert.strictEqual(step3State.descHasShortcut, false, 'Onboarding description must not duplicate Alt + , from practice hint');
    assert(step3State.kbdText.includes('Alt') && step3State.kbdRectsCount === 1, `Onboarding shortcut kbd must stay on a single line (text=${step3State.kbdText}, rects=${step3State.kbdRectsCount})`);
    assert(step3State.titleSize >= 18 && step3State.descSize >= 15 && step3State.hintSize >= 14.5, `Onboarding typography too small: ${JSON.stringify(step3State)}`);
    assert.strictEqual(step3State.visualHidden, true);
    assert.strictEqual(step3State.nextHidden, true, 'Mandatory practice step must hide Next/Finish button');
    assert.strictEqual(step3State.openSettingsHidden, true, 'Mandatory practice step must not provide shortcut Open Settings button');
    assert.strictEqual(step3State.actionHintHidden, false, 'Mandatory practice step must display action hint');
    assert.strictEqual(step3State.engineHitIsSelfOrChild, true, `Practice step #engine-toggle must be clickable above backdrop, hit: ${step3State.engineHitId}`);
    assert.strictEqual(step3State.timeHitIsBackdrop, true, 'Practice step clock must remain behind #onboarding-backdrop');
    assert.strictEqual(step3State.inputHitIsBackdrop, true, 'Practice step search input must remain behind #onboarding-backdrop');

    // Reload before completing must re-open onboarding because completion flag is not set yet
    assert.strictEqual(await chromeOnboardPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), null);
    await chromeOnboardPage.reload({ waitUntil: 'networkidle' });
    await chromeOnboardPage.waitForSelector('#onboarding-card:not([hidden])');
    await chromeOnboardPage.click('#onboarding-next');
    await chromeOnboardPage.click('#onboarding-next');
    await chromeOnboardPage.waitForFunction(() => document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'));

    // Click spotlighted #engine-toggle: opens menu, spotlights Settings item, and repositions card cleanly without overlap
    await chromeOnboardPage.click('#engine-toggle');
    await chromeOnboardPage.waitForSelector('#engine-dropdown.visible');
    await chromeOnboardPage.waitForTimeout(180);
    const menuSpotlightState = await chromeOnboardPage.evaluate(() => {
      const cardRect = document.getElementById('onboarding-card').getBoundingClientRect();
      const ddRect = document.getElementById('engine-dropdown').getBoundingClientRect();
      const overlaps = !(
        cardRect.right <= ddRect.left + 1
        || cardRect.left >= ddRect.right - 1
        || cardRect.bottom <= ddRect.top + 1
        || cardRect.top >= ddRect.bottom - 1
      );
      return {
        cardHidden: document.getElementById('onboarding-card').hidden,
        settingsHighlighted: Boolean(document.querySelector('#engine-dropdown .engine-dropdown-settings.onboarding-menu-spotlight')),
        overlaps,
      };
    });
    assert.strictEqual(menuSpotlightState.cardHidden, false, 'Mandatory onboarding card remains visible until Settings opens');
    assert.strictEqual(menuSpotlightState.settingsHighlighted, true, 'Settings menu item must be spotlighted during mandatory practice');
    assert.strictEqual(menuSpotlightState.overlaps, false, 'Onboarding card must dodge #engine-dropdown without overlapping');

    // Clicking Settings item in dropdown opens Settings and permanently completes onboarding
    await chromeOnboardPage.click('#engine-dropdown .engine-dropdown-settings');
    await chromeOnboardPage.waitForSelector('#settings-panel.is-open');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), '1');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);

    await chromeOnboardPage.reload({ waitUntil: 'networkidle' });
    await chromeOnboardPage.waitForTimeout(150);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);

    // Replay mode from Settings allows Skip and Escape exit
    await openSettings(chromeOnboardPage);
    await chromeOnboardPage.click('#settings-tab-general');
    await chromeOnboardPage.click('#onboarding-replay-btn');
    await chromeOnboardPage.waitForSelector('#onboarding-card:not([hidden])');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('settings-panel').hidden), true);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-skip').hidden), false, 'Replay mode must show Skip button');
    await chromeOnboardPage.keyboard.press('Escape');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);
    await chromeOnboardCtx.close();

    const edgeOnboardCtx = await setupContext(browser, {
      colorScheme: 'light',
      locale: 'zh-CN',
      skipOnboarding: false,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    });
    const edgeOnboardPage = await edgeOnboardCtx.newPage();
    edgeOnboardPage.on('pageerror', (err) => errors.push(`edge-onboard pageerror: ${err.message}`));
    await edgeOnboardPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await edgeOnboardPage.waitForSelector('#onboarding-card:not([hidden])');
    const edgeStep1Badge = await edgeOnboardPage.evaluate(() => document.getElementById('onboarding-step-badge').textContent.trim());
    assert(edgeStep1Badge.endsWith('1/2'), `Edge step 1 badge mismatch: ${edgeStep1Badge}`);
    await edgeOnboardPage.click('#onboarding-next');
    const edgeStep2 = await edgeOnboardPage.evaluate(() => ({
      badge: document.getElementById('onboarding-step-badge').textContent.trim(),
      visualHidden: document.getElementById('onboarding-visual').hidden,
      spotlight: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'),
    }));
    assert(edgeStep2.badge.endsWith('2/2'), `Edge onboarding must skip Chrome footer step, got ${edgeStep2.badge}`);
    assert.strictEqual(edgeStep2.visualHidden, true);
    assert.strictEqual(edgeStep2.spotlight, true);
    // Completing via Alt + , shortcut also marks onboarding complete
    await edgeOnboardPage.keyboard.press('Alt+,');
    await edgeOnboardPage.waitForSelector('#settings-panel.is-open');
    assert.strictEqual(await edgeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);
    assert.strictEqual(await edgeOnboardPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), '1');
    await edgeOnboardCtx.close();

    // 1. Generic build full functional, Aero theme, atmosphere, glass, wallpaper, focus, and a11y checks.
    const context = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });

    // Default Aero palette, search glass style, icon symmetry & unified settings entry (no footer #settings-btn)
    const defaultsState = await page.evaluate(() => ({
      scheme: document.documentElement.dataset.colorScheme,
      palette: document.documentElement.dataset.palette,
      searchGlass: document.documentElement.dataset.searchGlass,
      hasAtmosphere: document.getElementById('theme-atmosphere-options') !== null,
      hasLegacyGlass: document.getElementById('glass-style-options') !== null,
      hasRadiusOptions: document.getElementById('radius-options') !== null,
      hasLegacyBtn: document.getElementById('settings-btn') !== null,
      hasSettingsOrb: document.querySelector('.settings-window-orb') !== null,
      searchInputRadius: parseFloat(getComputedStyle(document.getElementById('search-input')).borderTopLeftRadius),
      fontUiIsolated: getComputedStyle(document.getElementById('engine-dropdown')).fontFamily !== '',
      settingsFontFamily: getComputedStyle(document.getElementById('settings-panel')).fontFamily,
      greetingHidden: document.getElementById('greeting').hidden,
      hasSubtitlePending: document.documentElement.hasAttribute('data-clock-subtitle-pending'),
    }));
    assert.strictEqual(defaultsState.scheme, 'light');
    assert.strictEqual(defaultsState.palette, 'sky-aero');
    assert.strictEqual(defaultsState.searchGlass, 'minimal');
    assert.strictEqual(defaultsState.greetingHidden, true, 'Default clock subtitle must be hidden (none)');
    assert.strictEqual(defaultsState.hasSubtitlePending, false, 'Default hidden subtitle must not reserve subtitle height');
    assert.strictEqual(defaultsState.hasAtmosphere, false, '#theme-atmosphere-options must be removed');
    assert.strictEqual(defaultsState.hasLegacyGlass, false, '#glass-style-options must be removed');
    assert.strictEqual(defaultsState.hasRadiusOptions, false, '#radius-options must be removed');
    assert.strictEqual(defaultsState.hasLegacyBtn, false, 'Legacy bottom #settings-btn must be removed');
    assert.strictEqual(defaultsState.hasSettingsOrb, false, '.settings-window-orb must be removed');
    assert(Math.abs(defaultsState.searchInputRadius - 28) <= 0.5, `Search input must stay capsule 28px, got ${defaultsState.searchInputRadius}`);
    assert.ok(defaultsState.fontUiIsolated, '#engine-dropdown must resolve --font-ui');
    assert.ok(defaultsState.settingsFontFamily.includes('Noto Sans SC'), `Settings fontFamily must include Noto Sans SC, got: ${defaultsState.settingsFontFamily}`);
    assert.ok(!defaultsState.settingsFontFamily.includes('Microsoft YaHei UI'), `Settings fontFamily must exclude Microsoft YaHei UI, got: ${defaultsState.settingsFontFamily}`);

    const iconGeometry = await page.evaluate(() => {
      const engineSvg = document.querySelector('#engine-toggle svg').getBoundingClientRect();
      const submitSvg = document.querySelector('#search-submit svg').getBoundingClientRect();
      return {
        engineW: engineSvg.width,
        engineH: engineSvg.height,
        submitW: submitSvg.width,
        submitH: submitSvg.height,
      };
    });
    for (const dim of [iconGeometry.engineW, iconGeometry.engineH, iconGeometry.submitW, iconGeometry.submitH]) {
      assert(Math.abs(dim - 22) <= 0.5, `Expected 22px symmetric search SVG icon, got ${JSON.stringify(iconGeometry)}`);
    }
    assert(
      Math.abs(iconGeometry.engineW - iconGeometry.submitW) <= 0.5
      && Math.abs(iconGeometry.engineH - iconGeometry.submitH) <= 0.5,
      `Engine and submit icons must share identical dimensions, got ${JSON.stringify(iconGeometry)}`,
    );

    // Alt + , shortcut opens split settings from focused search input and Escape restores focus
    await page.keyboard.press('Alt+,');
    await page.waitForSelector('#settings-panel.is-open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(280);
    assert.strictEqual(await page.evaluate(() => document.activeElement?.id), 'search-input');

    // Open settings via #engine-toggle -> #engine-dropdown and test split-stage live preview, concentric pills & palettes
    await openSettings(page);
    await page.waitForTimeout(280);

    const splitLayout = await page.evaluate(() => {
      const panelRect = document.getElementById('settings-panel').getBoundingClientRect();
      const stageRect = document.getElementById('newtab-stage').getBoundingClientRect();
      const headerRect = document.querySelector('.settings-panel-header').getBoundingClientRect();
      const titleEl = document.getElementById('settings-panel-title');
      const titleRect = titleEl.getBoundingClientRect();
      const closeRect = document.getElementById('settings-close').getBoundingClientRect();
      return {
        panelRect,
        stageRect,
        headerRect,
        titleRect,
        closeRect,
        titleWeight: getComputedStyle(titleEl).fontWeight,
      };
    });
    assert(
      splitLayout.panelRect.left < 40 && splitLayout.panelRect.width <= 460,
      `Expected compact left settings sidebar <= 460px, got ${JSON.stringify(splitLayout.panelRect)}`,
    );
    assert(
      splitLayout.stageRect.left >= splitLayout.panelRect.right - 2
      && splitLayout.stageRect.width < 1000
      && splitLayout.stageRect.height < 700,
      `Expected shrunk #newtab-stage preview on right workspace, got ${JSON.stringify(splitLayout.stageRect)}`,
    );
    assert(
      splitLayout.titleRect.left - splitLayout.headerRect.left <= 30
      && splitLayout.titleRect.right < splitLayout.closeRect.left,
      `Expected left-aligned settings title to left of close button, got ${JSON.stringify({ header: splitLayout.headerRect, title: splitLayout.titleRect, close: splitLayout.closeRect })}`,
    );
    assert.strictEqual(splitLayout.titleWeight, '500', 'Settings title must use softer font-weight 500');

    // Interactive preview: click engine toggle inside shrunk #newtab-stage, verify clean text engine items + Settings gear only, Esc closes popup first
    await page.click('#engine-toggle');
    await page.waitForSelector('#engine-dropdown.visible');
    const dropdownMetrics = await page.evaluate(() => {
      const engines = Array.from(document.querySelectorAll('#engine-dropdown [role="menuitemradio"]'));
      const settingsItem = document.querySelector('#engine-dropdown .engine-dropdown-settings');
      return {
        engineCount: engines.length,
        enginesHaveNoSvg: engines.every((el) => !el.querySelector('svg')),
        enginesHaveNoCheckmark: engines.every((el) => !/[✓✔]/.test(el.textContent)),
        settingsHasGear: Boolean(settingsItem?.querySelector('svg.engine-dropdown-icon')),
      };
    });
    assert(dropdownMetrics.engineCount >= 4, `Expected >= 4 engine items, got ${dropdownMetrics.engineCount}`);
    assert.strictEqual(dropdownMetrics.enginesHaveNoSvg, true, `Engine dropdown options should stay clean text without mismatched mini logos: ${JSON.stringify(dropdownMetrics)}`);
    assert.strictEqual(dropdownMetrics.enginesHaveNoCheckmark, true, `Engine dropdown options must not render checkmarks: ${JSON.stringify(dropdownMetrics)}`);
    assert.strictEqual(dropdownMetrics.settingsHasGear, true, 'Bottom Settings menu item must retain its gear icon');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
    const afterPopupEscape = await page.evaluate(() => ({
      dropdownVisible: document.getElementById('engine-dropdown').classList.contains('visible'),
      panelHidden: document.getElementById('settings-panel').hidden,
    }));
    assert.strictEqual(afterPopupEscape.dropdownVisible, false, 'Escape should close preview dropdown first');
    assert.strictEqual(afterPopupEscape.panelHidden, false, 'Escape closing dropdown must keep Settings open');

    const lightSwatches = await page.locator('#color-presets .color-swatch').evaluateAll((els) => els.map((el) => el.dataset.palette));
    assert.deepStrictEqual(lightSwatches, ['sky-aero', 'aqua-mint', 'meadow-breeze', 'morning-pearl', 'iris-mist', 'sunlit-peach']);
    for (const id of lightSwatches) {
      await page.click(`#color-presets .color-swatch[data-palette="${id}"]`);
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), id);
    }

    await page.click('#color-presets .color-swatch[data-palette="sky-aero"]');
    const baselinePanelStyle = await page.evaluate(() => {
      const panel = document.getElementById('settings-panel');
      const cs = getComputedStyle(panel);
      return { backgroundColor: cs.backgroundColor, borderTopColor: cs.borderTopColor };
    });
    for (const style of ['crystal', 'classic', 'minimal']) {
      await page.click(`#search-glass-options [data-search-glass="${style}"]`);
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.searchGlass), style);
      const pillRadii = await page.evaluate(() => {
        const activeBtn = document.querySelector('#search-glass-options .theme-option.active');
        const cs = getComputedStyle(activeBtn);
        return { topRight: cs.borderTopRightRadius, bottomRight: cs.borderBottomRightRadius };
      });
      assert.notStrictEqual(pillRadii.topRight, '0px', 'Active segmented pill must preserve rounded corners');
      assert.notStrictEqual(pillRadii.bottomRight, '0px', 'Active segmented pill must preserve rounded corners');
      const panelAfter = await page.evaluate(() => {
        const panel = document.getElementById('settings-panel');
        const cs = getComputedStyle(panel);
        return { backgroundColor: cs.backgroundColor, borderTopColor: cs.borderTopColor };
      });
      assert.deepStrictEqual(panelAfter, baselinePanelStyle, `Settings panel style must stay invariant across searchGlassStyle=${style}`);
    }
    const capsuleMetrics = await page.evaluate(() => ({
      navRadius: parseFloat(getComputedStyle(document.querySelector('.settings-nav-item.active')).borderTopLeftRadius),
      trackRadius: parseFloat(getComputedStyle(document.querySelector('.mode-toggle')).borderTopLeftRadius),
    }));
    assert(capsuleMetrics.navRadius >= 16, `Expected capsule border-radius >= 16 on .settings-nav-item.active, got ${capsuleMetrics.navRadius}`);
    assert(capsuleMetrics.trackRadius >= 16, `Expected capsule border-radius >= 16 on .mode-toggle, got ${capsuleMetrics.trackRadius}`);
    await page.click('#search-glass-options [data-search-glass="minimal"]');
    await page.waitForTimeout(260);
    const lightScrollbarState = await page.evaluate(() => {
      const panes = document.querySelector('.settings-panes');
      const rootStyle = getComputedStyle(document.documentElement);
      const panesStyle = getComputedStyle(panes);
      return {
        colorScheme: rootStyle.colorScheme,
        scrollbarWidth: panesStyle.scrollbarWidth,
        thumbToken: rootStyle.getPropertyValue('--scrollbar-thumb').trim(),
      };
    });
    assert.strictEqual(lightScrollbarState.colorScheme, 'light', 'Light mode must declare color-scheme: light');
    assert.strictEqual(lightScrollbarState.scrollbarWidth, 'auto', 'Chromium must preserve ::-webkit-scrollbar instead of standard thin fallback');
    assert.ok(lightScrollbarState.thumbToken !== '', 'Light --scrollbar-thumb token must be resolved');
    await maybeScreenshot(page, 'vista-split-preview-light.png');

    // Click blank studio space outside #newtab-stage to close Settings & restore full screen
    await page.mouse.click(Math.round(splitLayout.panelRect.right + 16), 12);
    await page.waitForTimeout(280);
    const restoredStage = await page.evaluate(() => ({
      panelHidden: document.getElementById('settings-panel').hidden,
      stageWidth: document.getElementById('newtab-stage').getBoundingClientRect().width,
    }));
    assert.strictEqual(restoredStage.panelHidden, true, 'Clicking studio margin outside preview card must close Settings');
    assert(restoredStage.stageWidth >= 1279, `Expected #newtab-stage restored to >= 1279px, got ${restoredStage.stageWidth}`);
    await maybeScreenshot(page, 'aero-light-main.png');

    await openSettings(page);
    await page.click('#theme-options .theme-option[data-theme="dark"]');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.colorScheme), 'dark');
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark', 'Dark mode must declare color-scheme: dark');
    const darkSwatches = await page.locator('#color-presets .color-swatch').evaluateAll((els) => els.map((el) => el.dataset.palette));
    assert.deepStrictEqual(darkSwatches, ['midnight-aero', 'aurora-teal', 'twilight-iris', 'obsidian-glass']);
    for (const id of darkSwatches) {
      await page.click(`#color-presets .color-swatch[data-palette="${id}"]`);
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), id);
    }
    await page.click('#color-presets .color-swatch[data-palette="midnight-aero"]');
    await page.waitForTimeout(260);
    await maybeScreenshot(page, 'vista-split-preview-dark.png');

    await page.click('#color-presets .color-swatch[data-palette="twilight-iris"]');
    await page.click('#search-glass-options [data-search-glass="classic"]');

    // Flush debounced save and reload to check persistence
    await page.waitForTimeout(250);
    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.colorScheme), 'dark');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'twilight-iris');
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.searchGlass), 'classic');

    // Phase 2: Clock styles (9), 12h + seconds live tick, Escape restore, reload persistence
    await openSettings(page);
    await page.click('#settings-tab-clock');
    await page.waitForSelector('#settings-pane-clock:not([hidden])');

    for (const style of ['mono', 'serif', 'sans', 'stacked', 'analog', 'swiss', 'dotmatrix', 'editorial', 'flip']) {
      await page.click(`#clock-style-options .clock-style-card[data-clock-style="${style}"]`);
      const state = await page.evaluate((s) => ({
        sectionStyle: document.getElementById('clock-section').dataset.clockStyle,
        docStyle: document.documentElement.dataset.clockStyle,
        checked: document.querySelector(`#clock-style-options [data-clock-style="${s}"]`).getAttribute('aria-checked'),
        hasTime: !!document.querySelector('#clock-stage #time'),
        analogCount: document.querySelectorAll('#clock-stage .clock-analog-svg').length,
        flipCount: document.querySelectorAll('#clock-stage .clock-flip-card').length,
        swissCount: document.querySelectorAll('#clock-stage .clock-swiss-svg').length,
        swissNumCount: document.querySelectorAll('#clock-stage .clock-swiss-num').length,
        dotmatrixCount: document.querySelectorAll('#clock-stage .clock-dotmatrix-svg').length,
        editorialCount: document.querySelectorAll('#clock-stage .clock-editorial-hours').length,
      }), style);
      assert.strictEqual(state.sectionStyle, style);
      assert.strictEqual(state.docStyle, style);
      assert.strictEqual(state.checked, 'true');
      assert.strictEqual(state.hasTime, true, `${style} must preserve #time`);
      assert.strictEqual(state.analogCount, style === 'analog' ? 1 : 0);
      assert.strictEqual(state.flipCount, style === 'flip' ? 4 : 0);
      assert.strictEqual(state.swissCount, style === 'swiss' ? 1 : 0);
      assert.strictEqual(state.swissNumCount, style === 'swiss' ? 12 : 0);
      assert.strictEqual(state.dotmatrixCount, style === 'dotmatrix' ? 1 : 0);
      assert.strictEqual(state.editorialCount, style === 'editorial' ? 1 : 0);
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
    await page.waitForTimeout(280);
    const closedFromClock = await page.evaluate(() => ({
      panelHidden: document.getElementById('settings-panel').hidden,
      activeId: document.activeElement?.id,
    }));
    assert.strictEqual(closedFromClock.panelHidden, true);
    assert.strictEqual(closedFromClock.activeId, 'engine-toggle');

    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.clockStyle), 'flip');
    assert.strictEqual(await page.locator('#clock-stage .clock-flip-card').count(), 6);
    assert(/\b(AM|PM)\b/.test(await page.evaluate(() => document.getElementById('time').textContent)));

    // Phase 2: 4 subtitle modes, custom subtitle/motto persistence, typing hides motto, legacy migration
    await openSettings(page);
    await page.click('#settings-tab-clock');
    await page.waitForSelector('#settings-pane-clock:not([hidden])');
    assert.strictEqual(
      await page.evaluate(() => document.querySelector('#clock-subtitle-mode-options [data-subtitle-mode="none"]')?.getAttribute('aria-checked')),
      'true',
      'Default clock subtitle mode must select none',
    );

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
    await page.fill('#search-motto-input', '专注当下，思考不同');
    await page.locator('#search-motto-input').dispatchEvent('blur');
    const cjkMottoState = await page.evaluate(() => {
      const el = document.getElementById('search-motto');
      return {
        text: el.textContent,
        cjk: el.dataset.cjk,
        fontStyle: getComputedStyle(el).fontStyle,
      };
    });
    assert.strictEqual(cjkMottoState.text, '专注当下，思考不同');
    assert.strictEqual(cjkMottoState.cjk, 'true', 'CJK custom motto must set data-cjk="true"');
    assert.strictEqual(cjkMottoState.fontStyle, 'normal', 'CJK custom motto must avoid faux italic');

    await page.fill('#search-motto-input', 'Stay curious.');
    await page.locator('#search-motto-input').dispatchEvent('blur');
    const latinMottoState = await page.evaluate(() => {
      const el = document.getElementById('search-motto');
      return {
        text: el.textContent,
        cjk: el.dataset.cjk,
        fontStyle: getComputedStyle(el).fontStyle,
      };
    });
    assert.strictEqual(latinMottoState.text, 'Stay curious.');
    assert.strictEqual(latinMottoState.cjk, undefined, 'Latin motto must not set data-cjk');
    assert.strictEqual(latinMottoState.fontStyle, 'italic', 'Latin motto must stay italic');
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

    await openSettings(page);
    await page.click('#settings-tab-clock');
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
    await page.keyboard.press('Alt+,');
    await page.waitForSelector('#settings-panel.is-open');
    await page.click('#settings-close');
    await page.waitForTimeout(25);
    await page.keyboard.press('Alt+,');
    await page.waitForTimeout(350);
    const panelOpenAfterRapidToggle = await page.evaluate(() => {
      const panel = document.getElementById('settings-panel');
      return !panel.hidden && panel.classList.contains('is-open') && getComputedStyle(panel).opacity === '1';
    });
    assert.strictEqual(panelOpenAfterRapidToggle, true, 'Rapid open-close-open left settings panel in a broken state');
    await page.click('#settings-close');
    await page.waitForTimeout(320);

    // Check clicking suggestions dropdown padding does NOT close or blur input & popup animation runs
    await page.click('#search-input');
    await page.fill('#search-input', 'hi');
    await page.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    assert.strictEqual(
      await page.evaluate(() => getComputedStyle(document.getElementById('suggestions-dropdown')).animationName),
      'suggestions-enter',
      'Solid mode suggestions dropdown must trigger suggestions-enter popup animation',
    );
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

    // Legacy migration test (#5577AA -> sky-aero with Toast; reload -> no Toast; #E7E1D3 -> silent morning-pearl; sage -> silent meadow-breeze)
    await page.evaluate(() => {
      localStorage.setItem('theme', 'light');
      localStorage.removeItem('newtab-setting:lightPalette');
      localStorage.setItem('newtab-setting:bgColor', JSON.stringify({ value: '#5577AA', version: 'mig-1' }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'sky-aero');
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
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'morning-pearl');
    assert.strictEqual(
      await page.evaluate(() => document.getElementById('toast-region').classList.contains('visible')),
      false,
      'Exact legacy preset match should migrate silently without Toast',
    );
    await page.evaluate(() => {
      localStorage.setItem('newtab-setting:lightPalette', JSON.stringify({ value: 'sage', version: 'mig-3' }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.palette), 'meadow-breeze');
    assert.strictEqual(
      await page.evaluate(() => document.getElementById('toast-region').classList.contains('visible')),
      false,
      'Phase 1 palette ID must migrate silently without Toast',
    );

    // Import wallpapers (1 split white-top/black-bottom 240x160, 1 portrait 100x2100 for long-edge compress check)
    const splitPng = encodePng(240, 160, (_, y, _w, h) => (y < h / 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const tallPng = encodePng(100, 2100, () => [32, 64, 96, 255]);

    await openSettings(page);
    await page.click('#theme-options .theme-option[data-theme="dark"]');
    await page.click('#mode-toggle [data-mode="wallpaper"]');
    await page.waitForSelector('#wallpaper-mode-hint:not([hidden])');

    // Switch #mode-toggle & verify wallpaper mode with 0 wallpapers shows hint, then disappears after upload
    assert.strictEqual(await page.evaluate(() => document.getElementById('wallpaper-mode-hint').hidden), false);
    assert.strictEqual(
      await page.evaluate(() => document.querySelector('#mode-toggle [data-mode="wallpaper"]').getAttribute('aria-describedby')),
      'wallpaper-mode-hint',
    );

    await page.click('#settings-tab-wallpaper');
    await page.waitForSelector('#settings-pane-wallpaper:not([hidden])');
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

    // Verify gallery thumbnail strips file extension from visible name while keeping raw filename in title, and rotation labels have clean zh spacing
    const galleryNameCheck = await page.evaluate(() => {
      const names = Array.from(document.querySelectorAll('.wallpaper-thumb .wallpaper-thumb-name')).map((el) => el.textContent.trim());
      const titles = Array.from(document.querySelectorAll('.wallpaper-thumb .wallpaper-thumb-main')).map((el) => el.title);
      const rotationLabels = Array.from(document.querySelectorAll('#wallpaper-rotation-options .theme-option')).map((el) => el.textContent.trim());
      return { names, titles, rotationLabels };
    });
    assert(galleryNameCheck.names.includes('split') && !galleryNameCheck.names.includes('split.png'), `Gallery card must hide .png extension: ${JSON.stringify(galleryNameCheck.names)}`);
    assert(galleryNameCheck.titles.includes('split.png'), `Gallery card title should preserve raw filename: ${JSON.stringify(galleryNameCheck.titles)}`);
    assert.deepStrictEqual(galleryNameCheck.rotationLabels, ['关闭', '30 分钟', '1 小时', '2 小时', '24 小时']);

    // Activate split wallpaper explicitly
    await page.locator('.wallpaper-thumb', { hasText: 'split' }).locator('.wallpaper-thumb-main').click();
    await page.waitForTimeout(250);

    // Verify Dark Mode + Wallpaper Mode keeps centered Settings window & Delete Confirm DARK Aero sapphire
    const darkWallpaperPanelBg = await page.evaluate(() => getComputedStyle(document.getElementById('settings-panel')).backgroundColor);
    const panelRgb = parseRgb(darkWallpaperPanelBg);
    assert(panelRgb && panelRgb.r < 40 && panelRgb.g < 55 && panelRgb.b < 75, `Settings panel in dark+wallpaper must stay dark Aero glass, got ${darkWallpaperPanelBg}`);

    // Verify management mode, clean icon grip handles, hidden library header, disabled delete hover, enabled danger hover, batch delete focus trap & focus restore
    await page.click('#wallpaper-select-mode-btn');
    const manageUiState = await page.evaluate(() => {
      const handle = document.querySelector('#wallpaper-gallery .wallpaper-reorder-handle');
      const header = document.querySelector('.wallpaper-library-header');
      const toolbar = document.getElementById('wallpaper-manage-toolbar');
      return {
        headerHidden: header ? header.hidden : false,
        toolbarVisible: toolbar ? !toolbar.hidden : false,
        handleHasSvg: Boolean(handle?.querySelector('svg')),
        handleText: handle?.textContent?.trim() || '',
        handleLabel: handle?.getAttribute('aria-label') || '',
        handleTitle: handle?.getAttribute('title') || '',
      };
    });
    assert.strictEqual(manageUiState.headerHidden, true, 'Manage mode must hide .wallpaper-library-header');
    assert.strictEqual(manageUiState.toolbarVisible, true, 'Manage mode must reveal #wallpaper-manage-toolbar');
    assert.strictEqual(manageUiState.handleHasSvg, true, 'Reorder handle must render grip SVG icon');
    assert.strictEqual(manageUiState.handleText, '', 'Reorder handle must not repeat text labels on every card');
    assert(manageUiState.handleLabel.length > 0 && manageUiState.handleTitle.length > 0, 'Reorder handle must preserve aria-label & title');
    const delBtn = page.locator('#wallpaper-delete-selected-btn');
    assert.strictEqual(await delBtn.isDisabled(), true);
    const beforeHover = await delBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { color: cs.color, transform: cs.transform };
    });
    await delBtn.hover();
    await page.waitForTimeout(200);
    const afterDisabledHover = await delBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { color: cs.color, transform: cs.transform };
    });
    assert.strictEqual(afterDisabledHover.color, beforeHover.color, 'Disabled delete button must not change color on hover');
    assert.strictEqual(afterDisabledHover.transform, 'none', 'Disabled delete button must not lift on hover');

    // Select tall.png for delete -> test enabled danger hover + confirm dialog focus trap + post-delete focus
    await page.locator('.wallpaper-thumb', { hasText: 'tall' }).locator('.wallpaper-thumb-main').click();
    assert.strictEqual(await delBtn.isDisabled(), false);
    await delBtn.hover();
    await page.waitForTimeout(200);
    const enabledDangerColor = await delBtn.evaluate((el) => getComputedStyle(el).color);
    assert.strictEqual(enabledDangerColor, 'rgb(255, 148, 140)', `Enabled danger button must apply dark danger red, got ${enabledDangerColor}`);

    await delBtn.click();
    await page.waitForSelector('#wallpaper-confirm-dialog.is-open');
    const confirmBg = await page.evaluate(() => getComputedStyle(document.getElementById('wallpaper-confirm-dialog')).backgroundColor);
    const confirmRgb = parseRgb(confirmBg);
    assert(confirmRgb && confirmRgb.r < 40 && confirmRgb.g < 55 && confirmRgb.b < 75, `Delete confirm dialog must stay dark Aero in Dark Mode, got ${confirmBg}`);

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
    assert.strictEqual(postDeleteFocus.id, 'wallpaper-manage-done-btn', 'Deleting one of two wallpapers must return focus to Done button');
    assert.notStrictEqual(postDeleteFocus.tag, 'BODY', 'Post-delete focus must never fall back to BODY');
    assert.strictEqual(postDeleteFocus.disabled, false, 'Post-delete focus must never target a disabled button');

    await page.click('#wallpaper-manage-done-btn');

    // Check aria-valuetext on overlay slider & Aero flip card contrast across light/dark wallpaper surfaces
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
    assert.strictEqual(lightWallFlip.bg, 'rgba(244, 249, 255, 0.72)');
    assert.strictEqual(lightWallFlip.fg, 'rgb(19, 35, 54)');

    await page.click('#wallpaper-surface-mode-options [data-surface-mode="dark"]');
    await page.waitForTimeout(250);
    const darkWallFlip = await page.evaluate(() => {
      const card = document.querySelector('#clock-stage .clock-flip-card');
      return { bg: getComputedStyle(card).backgroundColor, fg: getComputedStyle(card).color };
    });
    assert.strictEqual(darkWallFlip.bg, 'rgba(16, 28, 44, 0.68)');
    assert.strictEqual(darkWallFlip.fg, 'rgb(244, 248, 252)');

    await page.click('#wallpaper-surface-mode-options [data-surface-mode="light"]');
    await page.evaluate(() => window.__willowPreferences.write('clockStyle', 'mono'));
    await page.waitForTimeout(200);

    await page.click('#settings-tab-appearance');
    // Switching back to appearance when 1 wallpaper exists must NOT set aria-describedby on wallpaper radio
    assert.strictEqual(
      await page.evaluate(() => document.querySelector('#mode-toggle [data-mode="wallpaper"]').getAttribute('aria-describedby')),
      null,
    );
    await page.locator('#shadow-slider').fill('0');
    await page.locator('#shadow-slider').dispatchEvent('input');
    assert.strictEqual(await page.evaluate(() => document.getElementById('shadow-slider').getAttribute('aria-valuetext')), '0');

    // Verify canvas serif & mono fonts isolate UI chrome yet apply identically across search input, suggestions & greeting, and clicking greeting rotates message
    const panelFontBefore = await page.evaluate(() => getComputedStyle(document.getElementById('settings-panel')).fontFamily);
    const greetingBeforeClick = await page.evaluate(() => document.getElementById('greeting').textContent);
    await page.click('#greeting');
    await page.waitForTimeout(80);
    const greetingAfterClick = await page.evaluate(() => document.getElementById('greeting').textContent);
    assert.notStrictEqual(greetingAfterClick, greetingBeforeClick, 'Clicking greeting must rotate to another phrase');
    await page.click('#font-options [data-font="serif"]');
    await page.fill('#search-input', 'hi');
    await page.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    const fontIsolation = await page.evaluate(() => ({
      dataFont: document.documentElement.dataset.font,
      previewTexts: Array.from(document.querySelectorAll('#font-options .font-preview')).map((el) => el.textContent.trim()),
      bodyFont: getComputedStyle(document.body).fontFamily,
      panelFont: getComputedStyle(document.getElementById('settings-panel')).fontFamily,
      greetingFont: getComputedStyle(document.getElementById('greeting')).fontFamily,
      inputFont: getComputedStyle(document.getElementById('search-input')).fontFamily,
      suggestFont: getComputedStyle(document.querySelector('#suggestions-dropdown .suggest-item')).fontFamily,
    }));
    assert.strictEqual(fontIsolation.dataFont, 'serif', 'html[data-font] must sync to serif');
    assert(fontIsolation.previewTexts.every((txt) => txt.includes('永')), `Chinese font previews must include CJK sample, got ${JSON.stringify(fontIsolation.previewTexts)}`);
    assert.strictEqual(fontIsolation.panelFont, panelFontBefore, 'UI chrome font must stay isolated from canvas serif font');
    assert(fontIsolation.bodyFont.includes('Cambria') || fontIsolation.bodyFont.includes('Georgia'), `Expected canvas body serif stack, got ${fontIsolation.bodyFont}`);
    assert(fontIsolation.greetingFont.includes('PingFang SC') && fontIsolation.greetingFont.includes('Noto Sans SC') && fontIsolation.greetingFont.includes('Microsoft YaHei'), `Serif canvas font must pair Georgia with universal CJK sans fallbacks, got ${fontIsolation.greetingFont}`);
    assert(!/PingFang UI SC|Noto Serif SC|SimSun|NSimSun|FangSong|STSong|STZhongsong/.test(fontIsolation.greetingFont), `Serif canvas font must exclude non-standard or thin Songti fallbacks, got ${fontIsolation.greetingFont}`);
    assert.strictEqual(
      fontIsolation.greetingFont,
      fontIsolation.inputFont,
      `Greeting must share canvas font with search input (${fontIsolation.inputFont} vs ${fontIsolation.greetingFont})`,
    );
    assert.strictEqual(
      fontIsolation.suggestFont,
      fontIsolation.inputFont,
      `Suggestion items must match search input font (${fontIsolation.inputFont} vs ${fontIsolation.suggestFont})`,
    );
    await page.keyboard.press('Escape');
    await page.fill('#search-input', '');
    await page.click('#font-options [data-font="mono"]');
    const monoFontState = await page.evaluate(() => ({
      dataFont: document.documentElement.dataset.font,
      greetingFont: getComputedStyle(document.getElementById('greeting')).fontFamily,
    }));
    assert.strictEqual(monoFontState.dataFont, 'mono', 'html[data-font] must sync to mono');
    assert(monoFontState.greetingFont.includes('Noto Sans SC') && monoFontState.greetingFont.includes('Microsoft YaHei'), `Mono font must fall back to modern CJK sans, got ${monoFontState.greetingFont}`);
    assert(!/SimSun|NSimSun|FangSong/.test(monoFontState.greetingFont), `Mono font must not fall back to SimSun/NSimSun, got ${monoFontState.greetingFont}`);
    await page.click('#font-options [data-font="system"]');

    // Verify embedded About card inside General settings pane
    await page.click('#settings-tab-general');
    await page.waitForSelector('#settings-pane-general:not([hidden]) #settings-about-card.about-card');
    await page.click('#settings-close');
    await page.waitForTimeout(320);

    // Check wallpaper search focus with shadow=0 changes ::after borderColor & suggestion contrast
    const unfocusedBorder = await page.evaluate(() => getComputedStyle(document.querySelector('.search-input-wrapper'), '::after').borderColor);
    await page.click('#search-input');
    await page.waitForTimeout(200);
    const focusedBorder = await page.evaluate(() => getComputedStyle(document.querySelector('.search-input-wrapper'), '::after').borderColor);
    assert.notStrictEqual(focusedBorder, unfocusedBorder, `Search wrapper ::after border-color must change visibly on focus even at shadow=0 (${unfocusedBorder} -> ${focusedBorder})`);

    await page.fill('#search-input', 'hi');
    await page.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    assert.strictEqual(
      await page.evaluate(() => getComputedStyle(document.getElementById('suggestions-dropdown')).animationName),
      'wallpaper-suggestions-enter',
      'Wallpaper mode suggestions dropdown must trigger wallpaper-suggestions-enter popup animation',
    );
    const suggestContrast = await page.evaluate(() => {
      const item = document.querySelector('#suggestions-dropdown .suggest-item');
      const itemRect = item.getBoundingClientRect();
      const wrapperBefore = getComputedStyle(document.querySelector('.search-input-wrapper'), '::before');
      const overlayStrength = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--overlay-strength')) || 0;
      const inTopHalf = (itemRect.top + itemRect.height / 2) < (window.innerHeight / 2);
      const rawPixel = inTopHalf ? 255 : 0;
      const overlayChannel = Math.round(rawPixel * (1 - overlayStrength));
      return {
        fg: getComputedStyle(item).color,
        surfaceBg: wrapperBefore.backgroundColor,
        backing: { r: overlayChannel, g: overlayChannel, b: overlayChannel },
      };
    });
    const fgRgb = parseRgb(suggestContrast.fg);
    const effectiveBg = compositeOver(parseRgb(suggestContrast.surfaceBg) || suggestContrast.backing, suggestContrast.backing);
    const ratio = contrastRatio(fgRgb, effectiveBg);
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

    // 3. Narrow 340px English layout check (no clipping of 5 centered nav tabs, 0 wallpapers, or Clock pane)
    const narrowContext = await setupContext(browser, { viewport: { width: 340, height: 700 }, locale: 'en-US' });
    const narrowPage = await narrowContext.newPage();
    await narrowPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await openSettings(narrowPage);
    await narrowPage.waitForTimeout(180);
    const narrowNavCheck = await narrowPage.evaluate(() => {
      const nav = document.getElementById('settings-nav');
      const items = Array.from(nav.querySelectorAll('.settings-nav-item'));
      const tops = items.map((el) => Math.round(el.getBoundingClientRect().top));
      return {
        navCount: items.length,
        singleRow: Math.max(...tops) - Math.min(...tops) <= 1,
        navOverflowX: nav.scrollWidth > nav.clientWidth + 1,
        anyClipped: items.some((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > window.innerWidth),
      };
    });
    assert.strictEqual(narrowNavCheck.navCount, 4);
    assert.strictEqual(narrowNavCheck.singleRow, true, '340px EN 4 nav tabs must stay on a single row');
    assert.strictEqual(narrowNavCheck.navOverflowX, false, '340px EN #settings-nav must not overflow horizontally');
    assert.strictEqual(narrowNavCheck.anyClipped, false, '340px EN nav tabs must not clip');
    await maybeScreenshot(narrowPage, 'aero-mobile-340.png');

    await narrowPage.click('#mode-toggle [data-mode="wallpaper"]');
    await narrowPage.click('#settings-tab-wallpaper');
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

    // Narrow 340px EN check for Clock pane + flip 12h + seconds + English date subtitle
    await narrowPage.click('#settings-tab-clock');
    await narrowPage.waitForSelector('#settings-pane-clock:not([hidden])');
    await narrowPage.click('#clock-style-options [data-clock-style="flip"]');
    await narrowPage.click('#clock-format-options [data-clock-format="12h"]');
    await narrowPage.click('#clock-seconds-toggle');
    await narrowPage.click('#clock-subtitle-mode-options [data-subtitle-mode="date"]');
    const narrowPanelOverflow = await narrowPage.evaluate(() => {
      const pane = document.getElementById('settings-pane-clock');
      return pane.scrollWidth > pane.clientWidth + 1;
    });
    assert.strictEqual(narrowPanelOverflow, false, '340px EN #settings-pane-clock must not overflow horizontally');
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
          copyright: idx === 1
            ? 'Bing Mock Scene 1 · 法国普罗旺斯-阿尔卑斯-蓝色海岸大区尼斯 (© Siripong Kaewla-iad/Getty Images)'
            : `Bing Mock Scene ${idx} (© Mock Photographer ${idx})`,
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

    await openSettings(bingPage);
    await bingPage.click('#mode-toggle [data-mode="wallpaper"]');
    await bingPage.click('#settings-tab-wallpaper');
    await bingPage.click('#wallpaper-bing-tab');
    assert.strictEqual(await bingPage.evaluate(() => document.getElementById('bing-enable-btn')), null, 'Duplicate #bing-enable-btn must be removed');
    await bingPage.click('#bing-enable-toggle');

    await bingPage.waitForFunction(
      () => document.querySelectorAll('#bing-gallery .bing-thumb').length === 8
        && document.body.classList.contains('has-wallpaper')
        && document.getElementById('wallpaper-attribution').hidden === false,
    );
    const bingStatusLabel = await bingPage.evaluate(() => document.getElementById('bing-status-text').textContent);
    assert(!bingStatusLabel.includes('{'), `Bing status text must substitute all template placeholders, got: ${bingStatusLabel}`);
    await maybeScreenshot(bingPage, 'vista-bing-settings.png');

    // Verify scrollbar-gutter prevents horizontal tabs shrinkage when switching between overflowing Bing and non-overflowing tabs
    const bingTabsRect = await bingPage.evaluate(() => document.getElementById('wallpaper-tabs').getBoundingClientRect());
    await bingPage.click('#wallpaper-library-tab');
    await bingPage.waitForSelector('#wallpaper-library-panel:not([hidden])');
    const libraryTabsRect = await bingPage.evaluate(() => document.getElementById('wallpaper-tabs').getBoundingClientRect());
    await bingPage.click('#wallpaper-preferences-tab');
    await bingPage.waitForSelector('#wallpaper-preferences-panel:not([hidden])');
    const prefsTabsRect = await bingPage.evaluate(() => document.getElementById('wallpaper-tabs').getBoundingClientRect());
    for (const [label, rect] of [['library', libraryTabsRect], ['preferences', prefsTabsRect]]) {
      assert(Math.abs(rect.width - bingTabsRect.width) <= 0.5, `Wallpaper tabs width shifted on ${label}: ${bingTabsRect.width} -> ${rect.width}`);
      assert(Math.abs(rect.right - bingTabsRect.right) <= 0.5, `Wallpaper tabs right edge shifted on ${label}: ${bingTabsRect.right} -> ${rect.right}`);
    }

    // Verify 0-local-wallpaper Bing auto-rotation works end-to-end (options enabled, rotates activeBingDateKey & persists across reload)
    await bingPage.waitForFunction(() => document.querySelector('#wallpaper-rotation-options [data-rotation="30m"]')?.getAttribute('aria-disabled') !== 'true');
    const bingRotationBtns = await bingPage.evaluate(() => (
      Array.from(document.querySelectorAll('#wallpaper-rotation-options .theme-option')).map((b) => ({
        rotation: b.dataset.rotation,
        ariaDisabled: b.getAttribute('aria-disabled'),
      }))
    ));
    assert(bingRotationBtns.some((b) => b.rotation === '30m' && b.ariaDisabled === 'false'), '30m rotation must be enabled when >=2 Bing wallpapers are cached');
    await bingPage.click('#wallpaper-rotation-options [data-rotation="30m"]');
    await bingPage.waitForFunction(
      () => document.querySelector('#wallpaper-rotation-options [data-rotation="30m"]')?.classList.contains('active')
        && document.querySelector('#wallpaper-rotation-mode-options [data-rotation-mode="random"]')?.getAttribute('aria-disabled') === 'false',
    );
    const beforeRotateLib = await bingPage.evaluate(() => window.__wallpaperAssets.getLibrary());
    assert.strictEqual(beforeRotateLib.wallpaperRotation, '30m');
    const initialDateKey = beforeRotateLib.activeBingDateKey;
    const rotatedState = await bingPage.evaluate(async () => {
      const res = await window.__wallpaperAssets.rotateIfDue(Date.now() + 31 * 60 * 1000);
      return res.state;
    });
    assert.notStrictEqual(rotatedState.activeBingDateKey, initialDateKey, 'Bing sequence auto-rotation must advance activeBingDateKey');
    assert.strictEqual(rotatedState.wallpaperRotation, '30m', 'Bing auto-rotation config must stay active with 0 local wallpapers');
    await bingPage.click('#wallpaper-rotation-options [data-rotation="off"]');
    await bingPage.click('#wallpaper-bing-tab');
    await bingPage.locator('#bing-gallery .bing-thumb').first().locator('.wallpaper-thumb-main').click();
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution-text').textContent.includes('Bing Mock Scene 0'));

    const day0Attr = await bingPage.evaluate(() => {
      const link = document.getElementById('wallpaper-attribution-link');
      const text = document.getElementById('wallpaper-attribution-text').textContent;
      return { rel: link.getAttribute('rel'), href: link.href, text };
    });
    assert.strictEqual(day0Attr.rel, 'noopener noreferrer');
    assert(day0Attr.href.startsWith('https://www.bing.com/search?q=BingScene0'), `Unexpected Bing attribution link: ${day0Attr.href}`);
    assert(day0Attr.text.includes('Bing Mock Scene 0'));

    // Switch to Day 1 wallpaper -> verify attribution updates AND manual Refresh preserves historical Day 1 (A3)
    await bingPage.locator('#bing-gallery .bing-thumb').nth(1).locator('.wallpaper-thumb-main').click();
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution-text').textContent.includes('Bing Mock Scene 1'));
    await bingPage.click('#bing-refresh-btn');
    await bingPage.waitForFunction(() => !document.getElementById('bing-refresh-btn').disabled);
    assert(
      await bingPage.evaluate(() => document.getElementById('wallpaper-attribution-text').textContent.includes('Bing Mock Scene 1')),
      'Manual Refresh while viewing historical Day 1 must not forcibly jump back to today',
    );

    // Toggle attribution visibility off then back on
    await bingPage.click('#bing-attribution-toggle');
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution').hidden === true);
    await bingPage.click('#bing-attribution-toggle');
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution').hidden === false);

    // Save Day 0 to local library via corner star-icon button -> check icon semantics, persistence & duplicate prevention
    const day0SaveBtn = bingPage.locator('#bing-gallery .bing-thumb').first().locator('.bing-save-btn');
    const preSaveBtnMeta = await day0SaveBtn.evaluate((el) => ({
      hasSvg: Boolean(el.querySelector('svg')),
      text: el.textContent.trim(),
      label: el.getAttribute('aria-label') || '',
      title: el.getAttribute('title') || '',
      pressed: el.getAttribute('aria-pressed'),
    }));
    assert.strictEqual(preSaveBtnMeta.hasSvg, true, 'Bing favorite button must render star SVG icon');
    assert.strictEqual(preSaveBtnMeta.text, '', 'Bing favorite button must stay icon-only without repetitive card text');
    assert(preSaveBtnMeta.label.length > 0 && preSaveBtnMeta.title === preSaveBtnMeta.label, 'Bing favorite button must expose tooltip & aria-label');
    assert.strictEqual(preSaveBtnMeta.pressed, 'false');
    await day0SaveBtn.click();
    await bingPage.waitForFunction(() => document.querySelector('#bing-gallery .bing-thumb .bing-save-btn')?.classList.contains('saved'));
    const postSaveBtnMeta = await day0SaveBtn.evaluate((el) => ({
      text: el.textContent.trim(),
      label: el.getAttribute('aria-label') || '',
      pressed: el.getAttribute('aria-pressed'),
    }));
    assert.strictEqual(postSaveBtnMeta.text, '');
    assert.strictEqual(postSaveBtnMeta.pressed, 'true');
    assert.notStrictEqual(postSaveBtnMeta.label, preSaveBtnMeta.label, 'Saved state must update accessible label');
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

    // Check attribution stays in bounds, displays full text on desktop, fits mobile, and harmonizes glass across 1280x800, 1280x480, and 340x700
    await bingPage.click('#settings-close');
    await bingPage.waitForTimeout(320);
    for (const vp of [{ width: 1280, height: 800 }, { width: 1280, height: 480 }, { width: 340, height: 700 }]) {
      await bingPage.setViewportSize(vp);
      const layout = await bingPage.evaluate(() => {
        const attr = document.getElementById('wallpaper-attribution');
        const link = document.getElementById('wallpaper-attribution-link');
        const textEl = document.getElementById('wallpaper-attribution-text');
        const attrRect = attr.getBoundingClientRect();
        const searchRect = document.querySelector('.search-section').getBoundingClientRect();
        const linkStyle = getComputedStyle(link);
        const overlapsSearch = !(
          attrRect.right <= searchRect.left - 2
          || attrRect.left >= searchRect.right + 2
          || attrRect.bottom <= searchRect.top - 2
          || attrRect.top >= searchRect.bottom + 2
        );
        return {
          hasLegacySettingsBtn: document.getElementById('settings-btn') !== null,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          inBounds: attrRect.left >= 0 && attrRect.right <= window.innerWidth && attrRect.bottom <= window.innerHeight,
          overlapsSearch,
          attrWidth: attrRect.width,
          textScrollWidth: textEl.scrollWidth,
          textClientWidth: textEl.clientWidth,
          linkRadius: parseFloat(linkStyle.borderTopLeftRadius),
          backdropFilter: linkStyle.backdropFilter || linkStyle.webkitBackdropFilter || '',
        };
      });
      assert.strictEqual(layout.hasLegacySettingsBtn, false);
      assert.strictEqual(layout.overflowX, false, `${vp.width}x${vp.height} Bing page overflow`);
      assert.strictEqual(layout.inBounds, true, `${vp.width}x${vp.height} attribution clipped outside viewport`);
      assert.strictEqual(layout.overlapsSearch, false, `${vp.width}x${vp.height} attribution overlaps .search-section`);
      assert(layout.linkRadius >= 16, `${vp.width}x${vp.height} attribution pill must remain capsule-shaped, got ${layout.linkRadius}`);
      assert(layout.backdropFilter.includes('brightness('), `${vp.width}x${vp.height} wallpaper attribution must harmonize glass brightness filter, got ${layout.backdropFilter}`);
      if (vp.width >= 900) {
        assert(layout.attrWidth > 400, `${vp.width}x${vp.height} desktop attribution must exceed old 360px cap, got ${layout.attrWidth}`);
        assert(
          layout.textScrollWidth <= layout.textClientWidth + 1,
          `${vp.width}x${vp.height} desktop attribution text truncated (${layout.textScrollWidth} > ${layout.textClientWidth})`,
        );
      } else {
        assert(
          layout.attrWidth >= 260 && layout.attrWidth <= 317,
          `${vp.width}x${vp.height} mobile attribution must utilize centered viewport width cleanly, got ${layout.attrWidth}`,
        );
      }
      if (vp.width === 1280 && vp.height === 800) {
        await maybeScreenshot(bingPage, 'vista-bing-attribution.png');
      }
    }

    // Offline reload must still display cached Bing wallpaper & attribution without errors, and ignore legacy radius='4px'
    await bingPage.setViewportSize({ width: 1280, height: 800 });
    await bingPage.evaluate(() => {
      localStorage.setItem('newtab-setting:radius', JSON.stringify({ value: '4px', version: '' }));
      localStorage.setItem('newtab-settings', JSON.stringify({ radius: '4px' }));
    });
    bingState.offline = true;
    await bingPage.reload({ waitUntil: 'networkidle' });
    await bingPage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));
    const postLegacyReload = await bingPage.evaluate(() => ({
      attrHidden: document.getElementById('wallpaper-attribution').hidden,
      attrText: document.getElementById('wallpaper-attribution-text').textContent,
      inlineRadius: document.documentElement.style.getPropertyValue('--radius-ui'),
      searchRadius: parseFloat(getComputedStyle(document.getElementById('search-input')).borderTopLeftRadius),
    }));
    assert.strictEqual(postLegacyReload.attrHidden, false);
    assert(postLegacyReload.attrText.includes('Bing Mock Scene 1'));
    assert.strictEqual(postLegacyReload.inlineRadius, '', 'Legacy saved radius must not inject inline --radius-ui override');
    assert(Math.abs(postLegacyReload.searchRadius - 28) <= 0.5, `Legacy saved radius must stay locked at 28px capsule, got ${postLegacyReload.searchRadius}`);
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

    await openSettings(csBingPage);
    await csBingPage.click('#mode-toggle [data-mode="wallpaper"]');
    await csBingPage.click('#settings-tab-wallpaper');
    await csBingPage.click('#wallpaper-bing-tab');
    assert.strictEqual(await csBingPage.evaluate(() => document.getElementById('bing-enable-btn')), null, 'Chrome Store build must remove #bing-enable-btn');
    await csBingPage.click('#bing-enable-toggle');

    await csBingPage.waitForFunction(
      () => document.querySelectorAll('#bing-gallery .bing-thumb').length === 8
        && document.body.classList.contains('has-wallpaper'),
    );
    assert(await csBingPage.evaluate(() => window.__permLog.requested.includes('https://www.bing.com/*')));

    // Disable Bing with 0 local wallpapers -> revokes optional permission, clears attribution, and falls back to color mode (A2)
    await csBingPage.click('#bing-enable-toggle');
    await csBingPage.waitForFunction(
      () => document.getElementById('bing-enable-toggle').checked === false
        && !window.__getGrantedOrigins().includes('https://www.bing.com/*')
        && !document.body.classList.contains('has-wallpaper'),
    );
    assert(await csBingPage.evaluate(() => window.__permLog.removed.includes('https://www.bing.com/*')));
    assert.strictEqual(await csBingPage.evaluate(() => document.getElementById('wallpaper-attribution').hidden), true);
    const afterEmptyDisableLib = await csBingPage.evaluate(() => window.__wallpaperAssets.getLibrary());
    assert.strictEqual(afterEmptyDisableLib.bgMode, 'color', 'Disabling Bing with 0 local wallpapers must fall back bgMode to color');

    // Concurrent race: deferred prompt resolves AFTER another tab already disabled bingEnabled
    await csBingPage.evaluate(() => { window.__mockPermMode = 'deferred'; });
    await csBingPage.click('#bing-enable-toggle');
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

    // 9. Blue-sky wallpaper hover/focus polarity lock & 3 search glass styles comparison
    const skyContext = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
    const skyPage = await skyContext.newPage();
    skyPage.on('pageerror', (err) => errors.push(`blue-sky pageerror: ${err.message}`));
    skyPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`blue-sky console.error: ${msg.text()}`);
    });
    await skyPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });

    const blueSkyPng = encodePng(960, 600, (x, y, w, h) => {
      const t = y / h;
      const baseR = Math.round(42 + 44 * t);
      const baseG = Math.round(92 + 52 * t);
      const baseB = Math.round(162 + 48 * t);
      const inOuterMargin = x < w * 0.24 || x > w * 0.76 || y < h * 0.22;
      const onBar = inOuterMargin && Math.abs(((x * 0.62 + y * 0.78) % 180) - 90) < 6;
      return onBar ? [216, 224, 232, 255] : [baseR, baseG, baseB, 255];
    });

    await openSettings(skyPage);
    await skyPage.click('#mode-toggle [data-mode="wallpaper"]');
    await skyPage.click('#settings-tab-wallpaper');
    await skyPage.setInputFiles('#wallpaper-photo-input', {
      name: 'blue-sky.png',
      mimeType: 'image/png',
      buffer: blueSkyPng,
    });
    await skyPage.waitForSelector('.wallpaper-thumb[data-id]');
    await skyPage.locator('.wallpaper-thumb[data-id]').first().locator('.wallpaper-thumb-main').click();
    await skyPage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));

    await skyPage.click('#wallpaper-preferences-tab');
    await skyPage.click('#wallpaper-surface-mode-options [data-surface-mode="light"]');
    await skyPage.locator('#overlay-slider').fill('15');
    await skyPage.locator('#overlay-slider').dispatchEvent('input');
    await skyPage.locator('#overlay-slider').dispatchEvent('change');
    await skyPage.evaluate(() => window.__willowPreferences.write('clockStyle', 'flip'));
    await skyPage.waitForFunction(
      () => Boolean(document.documentElement.style.getPropertyValue('--wallpaper-engine-color').trim()),
    );
    await skyPage.waitForTimeout(280);

    const assertBrightControl = async (selector, label) => {
      const state = await skyPage.evaluate((sel) => {
        const el = document.querySelector(sel);
        return {
          color: getComputedStyle(el).color,
          focusVisible: el.matches(':focus-visible'),
        };
      }, selector);
      const rgb = parseRgb(state.color);
      assert(rgb, `Unable to parse ${label} color: ${state.color}`);
      const lum = relativeLuminance(rgb);
      assert(lum > 0.65, `${label} must remain bright on blue-sky wallpaper, got ${state.color} (L=${lum.toFixed(3)})`);
      return state;
    };

    // Scaled preview stage must solve to the same bright polarity as fullscreen via getStageRect()
    await assertBrightControl('#engine-toggle', 'blue-sky split-preview #engine-toggle');
    await assertBrightControl('#search-submit', 'blue-sky split-preview #search-submit');

    // Verify crystal translucent wallpaper settings glass (neutral translucent white veil + bright legible text)
    const crystalPanelState = await skyPage.evaluate(() => {
      const panel = document.getElementById('settings-panel');
      const cs = getComputedStyle(panel);
      return {
        tone: document.body.dataset.wallpaperPanelTone,
        backgroundColor: cs.backgroundColor,
        color: cs.color,
        colorScheme: cs.colorScheme,
        thumbToken: cs.getPropertyValue('--scrollbar-thumb').trim(),
      };
    });
    assert.strictEqual(crystalPanelState.tone, 'crystal', 'Medium-dark blue-sky wallpaper must select crystal panel tone');
    assert.strictEqual(crystalPanelState.colorScheme, 'dark', 'Crystal wallpaper settings panel must declare color-scheme: dark');
    const crystalThumbRgb = parseRgb(crystalPanelState.thumbToken);
    assert(
      crystalThumbRgb && crystalThumbRgb.r > 235 && crystalThumbRgb.g > 235 && crystalThumbRgb.b > 235
      && crystalThumbRgb.a > 0 && crystalThumbRgb.a < 0.5,
      `Crystal wallpaper --scrollbar-thumb must be translucent bright white, got ${crystalPanelState.thumbToken}`,
    );
    const crystalRgb = parseRgb(crystalPanelState.backgroundColor);
    assert(
      crystalRgb && crystalRgb.r > 235 && crystalRgb.g > 235 && crystalRgb.b > 235
      && Math.abs(crystalRgb.b - crystalRgb.r) <= 10
      && crystalRgb.a > 0 && crystalRgb.a <= 0.30,
      `Crystal wallpaper settings panel must stay neutral translucent white veil, got ${crystalPanelState.backgroundColor}`,
    );
    const crystalTextRgb = parseRgb(crystalPanelState.color);
    assert(
      crystalTextRgb && relativeLuminance(crystalTextRgb) > 0.75,
      `Crystal wallpaper settings text must be bright and legible, got ${crystalPanelState.color}`,
    );

    // Split-preview suggestions height check: must NOT overflow the scaled glass backdrop
    await skyPage.click('#search-input');
    await skyPage.fill('#search-input', 'hi');
    await skyPage.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    await skyPage.waitForTimeout(220);
    const splitSuggestBounds = await skyPage.evaluate(() => {
      const wrap = document.querySelector('.search-input-wrapper');
      const list = document.getElementById('suggestions-dropdown');
      const beforeStyle = getComputedStyle(wrap, '::before');
      return {
        varHeight: parseFloat(wrap.style.getPropertyValue('--suggestions-height')),
        listOffsetHeight: list.offsetHeight,
        wrapOffsetHeight: wrap.offsetHeight,
        beforeHeight: parseFloat(beforeStyle.height),
      };
    });
    assert(
      Math.abs(splitSuggestBounds.varHeight - splitSuggestBounds.listOffsetHeight) <= 1,
      `Scaled --suggestions-height (${splitSuggestBounds.varHeight}) must match unscaled offsetHeight (${splitSuggestBounds.listOffsetHeight})`,
    );
    assert(
      Math.abs(splitSuggestBounds.beforeHeight - (splitSuggestBounds.wrapOffsetHeight + splitSuggestBounds.listOffsetHeight)) <= 1.5,
      `Glass backdrop height (${splitSuggestBounds.beforeHeight}) must enclose all suggestions (${splitSuggestBounds.wrapOffsetHeight + splitSuggestBounds.listOffsetHeight})`,
    );
    await maybeScreenshot(skyPage, 'vista-split-preview-suggestions.png');
    await skyPage.keyboard.press('Escape');
    await skyPage.fill('#search-input', '');
    await skyPage.evaluate(() => document.getElementById('search-input').blur());
    await skyPage.waitForTimeout(200);
    await maybeScreenshot(skyPage, 'vista-split-preview-wallpaper.png');

    // Auto-linked dark wallpaper settings glass: even in Light Display Mode, switching surfaceMode=dark turns panel smoked translucent glass
    await skyPage.click('#wallpaper-surface-mode-options [data-surface-mode="dark"]');
    await skyPage.waitForTimeout(320);
    const linkedDarkState = await skyPage.evaluate(() => ({
      tone: document.body.dataset.wallpaperPanelTone,
      backgroundColor: getComputedStyle(document.getElementById('settings-panel')).backgroundColor,
    }));
    assert.strictEqual(linkedDarkState.tone, 'dark', 'Dark surface mode must set wallpaperPanelTone=dark');
    const linkedDarkRgb = parseRgb(linkedDarkState.backgroundColor);
    assert(
      linkedDarkRgb && linkedDarkRgb.r < 45 && linkedDarkRgb.g < 45 && linkedDarkRgb.b < 50
      && linkedDarkRgb.a > 0 && linkedDarkRgb.a <= 0.55,
      `Dark wallpaper surface must auto-link Settings to translucent dark smoked glass, got ${linkedDarkState.backgroundColor}`,
    );
    await maybeScreenshot(skyPage, 'vista-split-preview-wallpaper-dark.png');

    await skyPage.click('#wallpaper-surface-mode-options [data-surface-mode="light"]');
    await skyPage.waitForTimeout(240);

    await skyPage.click('#settings-close');
    await skyPage.waitForTimeout(280);

    await skyPage.waitForFunction(
      () => Boolean(document.documentElement.style.getPropertyValue('--wallpaper-engine-color').trim()),
    );
    await skyPage.waitForTimeout(160);

    await assertBrightControl('#engine-toggle', 'blue-sky normal #engine-toggle');
    await assertBrightControl('#search-submit', 'blue-sky normal #search-submit');

    await skyPage.locator('#engine-toggle').hover();
    await skyPage.waitForTimeout(160);
    await assertBrightControl('#engine-toggle', 'blue-sky hover #engine-toggle');

    await skyPage.locator('#search-submit').hover();
    await skyPage.waitForTimeout(160);
    await assertBrightControl('#search-submit', 'blue-sky hover #search-submit');
    await skyPage.mouse.move(10, 10);

    await skyPage.click('#search-input');
    await skyPage.keyboard.press('Shift+Tab');
    await skyPage.waitForTimeout(120);
    const engineFocus = await assertBrightControl('#engine-toggle', 'blue-sky focus-visible #engine-toggle');
    assert.strictEqual(engineFocus.focusVisible, true, '#engine-toggle must match :focus-visible after Shift+Tab');
    await skyPage.locator('#engine-toggle').hover();
    await skyPage.waitForTimeout(140);
    await assertBrightControl('#engine-toggle', 'blue-sky focus-visible+hover #engine-toggle');
    await skyPage.mouse.move(10, 10);

    await skyPage.click('#search-input');
    await skyPage.keyboard.press('Tab');
    await skyPage.waitForTimeout(120);
    const submitFocus = await assertBrightControl('#search-submit', 'blue-sky focus-visible #search-submit');
    assert.strictEqual(submitFocus.focusVisible, true, '#search-submit must match :focus-visible after Tab');
    await skyPage.locator('#search-submit').hover();
    await skyPage.waitForTimeout(140);
    await assertBrightControl('#search-submit', 'blue-sky focus-visible+hover #search-submit');
    await skyPage.mouse.move(10, 10);
    await skyPage.evaluate(() => document.activeElement?.blur?.());

    for (const style of ['crystal', 'classic', 'minimal']) {
      await skyPage.evaluate((value) => window.__willowPreferences.write('searchGlassStyle', value), style);
      await skyPage.waitForFunction(
        (expected) => document.documentElement.dataset.searchGlass === expected,
        style,
      );
      await skyPage.waitForTimeout(240);
      if (style === 'classic') {
        const classicSheen = await skyPage.evaluate(() => getComputedStyle(document.querySelector('.search-input-wrapper'), '::before').backgroundImage);
        assert(!classicSheen.includes('176deg'), `Classic Vista sheen must not render diagonal 176deg cut line, got: ${classicSheen}`);
      }
      await maybeScreenshot(skyPage, `vista-search-${style}.png`);
    }

    // Harmonized wallpaper engine dropdown: matches search bar capsule radius & translucent glass surface (minimal default)
    await skyPage.evaluate(() => window.__willowPreferences.write('searchGlassStyle', 'minimal'));
    await skyPage.waitForFunction(() => document.documentElement.dataset.searchGlass === 'minimal');
    await skyPage.click('#engine-toggle');
    await skyPage.waitForSelector('#engine-dropdown.visible');
    await skyPage.waitForTimeout(220);
    const dropdownHarmony = await skyPage.evaluate(() => {
      const dd = document.getElementById('engine-dropdown');
      const input = document.getElementById('search-input');
      const ddStyle = getComputedStyle(dd);
      const inputStyle = getComputedStyle(input);
      return {
        ddRadius: ddStyle.borderTopLeftRadius,
        inputRadius: inputStyle.borderTopLeftRadius,
        ddBg: ddStyle.backgroundColor,
      };
    });
    assert.strictEqual(
      dropdownHarmony.ddRadius,
      dropdownHarmony.inputRadius,
      `Engine dropdown radius (${dropdownHarmony.ddRadius}) must match search input (${dropdownHarmony.inputRadius})`,
    );
    const ddBgRgb = parseRgb(dropdownHarmony.ddBg);
    assert(ddBgRgb && ddBgRgb.a < 0.7, `Wallpaper engine dropdown must stay translucent glass (<0.7), got ${dropdownHarmony.ddBg}`);
    await maybeScreenshot(skyPage, 'vista-engine-dropdown-wallpaper.png');
    await skyContext.close();

    // 10. Sandstone cliff + tree shadow split wallpaper regression (bright legibility + dimmed search backdrop + bright clock)
    const sandstoneContext = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
    const sandstonePage = await sandstoneContext.newPage();
    sandstonePage.on('pageerror', (err) => errors.push(`sandstone pageerror: ${err.message}`));
    sandstonePage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`sandstone console.error: ${msg.text()}`);
    });
    await sandstonePage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });

    const sandstonePng = encodePng(960, 600, (x, y, w, h) => {
      if (x < w * 0.65) {
        // Textured sunlit warm sandstone + dark stone fissures behind clock and left/center of search bar
        const strata = ((y * 3 + Math.floor(x / 7) * 5) % 29) < 5;
        const crack = ((x * 5 + y * 2) % 41) < 5;
        if (strata && crack) return [64, 48, 36, 255];
        const wave = Math.sin(x * 0.04) * 14 + Math.cos(y * 0.05) * 12;
        const r = Math.min(255, Math.max(40, Math.round(212 + wave)));
        const g = Math.min(255, Math.max(32, Math.round(178 + wave * 0.8)));
        const b = Math.min(255, Math.max(24, Math.round(138 + wave * 0.6)));
        return [r, g, b, 255];
      }
      if (y < h * 0.36) {
        return [122, 178, 224, 255];
      }
      // Dappled sunlit valley foliage + dark tree shadows on lower right
      const speckle = ((x * 7 + y * 11) % 19) < 6;
      return speckle ? [168, 152, 114, 255] : [58, 72, 48, 255];
    });

    await openSettings(sandstonePage);
    await sandstonePage.click('#mode-toggle [data-mode="wallpaper"]');
    await sandstonePage.click('#settings-tab-wallpaper');
    await sandstonePage.setInputFiles('#wallpaper-photo-input', {
      name: 'sandstone.png',
      mimeType: 'image/png',
      buffer: sandstonePng,
    });
    await sandstonePage.waitForSelector('.wallpaper-thumb[data-id]');
    await sandstonePage.locator('.wallpaper-thumb[data-id]').first().locator('.wallpaper-thumb-main').click();
    await sandstonePage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));
    await sandstonePage.click('#settings-close');
    await sandstonePage.waitForFunction(() => (
      Boolean(document.documentElement.style.getPropertyValue('--wallpaper-engine-color').trim())
      && Boolean(document.documentElement.style.getPropertyValue('--wallpaper-time-analysis-min').trim())
    ));
    await sandstonePage.waitForTimeout(220);

    const sandstoneState = await sandstonePage.evaluate(() => {
      const rootStyle = getComputedStyle(document.documentElement);
      const wrapBefore = getComputedStyle(document.querySelector('.search-input-wrapper'), '::before');
      return {
        searchGlass: document.documentElement.dataset.searchGlass,
        timeTone: document.body.dataset.wallpaperTimeTone,
        timeColor: getComputedStyle(document.querySelector('.time-display')).color,
        engineColor: getComputedStyle(document.getElementById('engine-toggle')).color,
        submitColor: getComputedStyle(document.getElementById('search-submit')).color,
        inputColor: getComputedStyle(document.getElementById('search-input')).color,
        backdropBrightness: parseFloat(rootStyle.getPropertyValue('--wallpaper-search-backdrop-brightness')),
        beforeRadii: [
          wrapBefore.borderTopLeftRadius,
          wrapBefore.borderTopRightRadius,
          wrapBefore.borderBottomLeftRadius,
          wrapBefore.borderBottomRightRadius,
        ],
        beforeClipPath: wrapBefore.clipPath,
        beforePaddingBottom: wrapBefore.paddingBottom,
      };
    });
    assert.strictEqual(sandstoneState.searchGlass, 'minimal', 'Sandstone regression must verify default minimal style');
    assert.strictEqual(sandstoneState.timeTone, 'light', 'Sandstone wallpaper clock must use light tone');
    assert(relativeLuminance(parseRgb(sandstoneState.timeColor)) > 0.70, `Sandstone clock must be bright, got ${sandstoneState.timeColor}`);
    assert(relativeLuminance(parseRgb(sandstoneState.engineColor)) > 0.70, `Sandstone #engine-toggle must be bright, got ${sandstoneState.engineColor}`);
    assert(relativeLuminance(parseRgb(sandstoneState.submitColor)) > 0.70, `Sandstone #search-submit must be bright, got ${sandstoneState.submitColor}`);
    assert(relativeLuminance(parseRgb(sandstoneState.inputColor)) > 0.70, `Sandstone #search-input must be bright, got ${sandstoneState.inputColor}`);
    assert.strictEqual(sandstoneState.engineColor, sandstoneState.submitColor, 'Sandstone paired search icons must stay color-locked');
    assert(
      Number.isFinite(sandstoneState.backdropBrightness) && sandstoneState.backdropBrightness < 0.90,
      `Sandstone search backdrop brightness must gently dim (<0.90), got ${sandstoneState.backdropBrightness}`,
    );
    assert.deepStrictEqual(
      sandstoneState.beforeRadii,
      ['28px', '28px', '28px', '28px'],
      `Wallpaper ::before glass must match 28px capsule border-radius, got ${JSON.stringify(sandstoneState.beforeRadii)}`,
    );
    assert.strictEqual(sandstoneState.beforeClipPath, 'none', 'Wallpaper ::before glass must not rely on clip-path over backdrop-filter');
    assert.strictEqual(sandstoneState.beforePaddingBottom, '0px', 'Wallpaper ::before glass must not extend blur padding box');
    if (SCREENSHOT_DIR) {
      const wrapBox = await sandstonePage.locator('.search-input-wrapper').boundingBox();
      if (wrapBox) {
        await sandstonePage.screenshot({
          path: path.join(SCREENSHOT_DIR, 'fix-search-corners.png'),
          clip: {
            x: Math.max(0, wrapBox.x - 12),
            y: Math.max(0, wrapBox.y - 12),
            width: wrapBox.width + 24,
            height: wrapBox.height + 24,
          },
        });
      }
    }

    // Startup preview v3 + appearance snapshot + zero-flash reload check
    const startupPreviewState = await sandstonePage.evaluate(async () => {
      const meta = JSON.parse(localStorage.getItem('wallpaper-startup-preview-meta') || 'null');
      const dataUrl = localStorage.getItem('wallpaper-startup-preview-data') || '';
      const appearance = JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || 'null');
      const legacyRaw = localStorage.getItem('wallpaper-startup-preview');
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      return {
        meta,
        dataLength: dataUrl.length,
        appearance,
        legacyRaw,
        width: img.naturalWidth,
        height: img.naturalHeight,
        steadyBrightness: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-search-backdrop-brightness')),
      };
    });
    assert.strictEqual(startupPreviewState.meta?.v, 3, 'Startup preview metadata must use v3');
    assert(startupPreviewState.dataLength <= 110000, `Startup preview data must stay <= 110KB, got ${startupPreviewState.dataLength}`);
    assert.strictEqual(startupPreviewState.legacyRaw, null, 'Legacy v1 startup preview key must be removed');
    assert(startupPreviewState.width >= 768, `Expected HD startup preview width >= 768px, got ${startupPreviewState.width}`);
    assert.strictEqual(startupPreviewState.appearance?.v, 3, 'Startup appearance snapshot must be cached');
    assert.match(startupPreviewState.appearance?.bgColor || '', /^#[0-9a-f]{6}$/i, 'Startup appearance must cache ambient bgColor');
    const snapshotBrightness = parseFloat(startupPreviewState.appearance?.vars?.['--wallpaper-search-backdrop-brightness']);
    assert(
      Number.isFinite(snapshotBrightness) && Math.abs(snapshotBrightness - startupPreviewState.steadyBrightness) <= 0.005,
      `Snapshot backdrop brightness (${snapshotBrightness}) must match steady state (${startupPreviewState.steadyBrightness})`,
    );

    await sandstonePage.reload({ waitUntil: 'domcontentloaded' });
    const earlyBrightness = await sandstonePage.evaluate(() => (
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-search-backdrop-brightness'))
    ));
    assert(
      Number.isFinite(earlyBrightness) && Math.abs(earlyBrightness - snapshotBrightness) <= 0.005,
      `First-frame backdrop brightness (${earlyBrightness}) must match snapshot (${snapshotBrightness})`,
    );
    await sandstonePage.waitForLoadState('networkidle');
    await sandstonePage.waitForFunction(() => (
      document.querySelectorAll('.wallpaper-image.is-ready').length === 1
      && !document.documentElement.hasAttribute('data-startup-background')
    ));
    await sandstonePage.waitForTimeout(120);
    const postReloadCheck = await sandstonePage.evaluate(() => {
      const rootStyle = getComputedStyle(document.documentElement);
      return {
        readyImgs: document.querySelectorAll('.wallpaper-image.is-ready').length,
        totalImgs: document.querySelectorAll('.wallpaper-image').length,
        steadyBrightness: parseFloat(rootStyle.getPropertyValue('--wallpaper-search-backdrop-brightness')),
        engineColor: document.documentElement.style.getPropertyValue('--wallpaper-engine-color').trim(),
      };
    });
    assert.strictEqual(postReloadCheck.readyImgs, 1);
    assert.strictEqual(postReloadCheck.totalImgs, 1, 'Stale .wallpaper-image layers must be cleaned up after frame swap');
    assert(
      Math.abs(postReloadCheck.steadyBrightness - earlyBrightness) <= 0.005,
      `Reloaded steady backdrop brightness (${postReloadCheck.steadyBrightness}) must not jump from first frame (${earlyBrightness})`,
    );
    assert.strictEqual(
      postReloadCheck.engineColor,
      startupPreviewState.appearance.vars['--wallpaper-engine-color'],
      'Reloaded control icon color must match cached startup snapshot',
    );
    await maybeScreenshot(sandstonePage, 'vista-sandstone-readability.png');

    // 11. High-key snow wallpaper control test (must preserve dark ink typography & light panel tone)
    const snowPng = encodePng(960, 600, (x, y) => {
      const drift = Math.round(Math.sin(x * 0.02 + y * 0.015) * 4);
      return [240 + drift, 244 + drift, 249 + drift, 255];
    });
    await openSettings(sandstonePage);
    await sandstonePage.click('#settings-tab-wallpaper');
    await sandstonePage.click('#wallpaper-library-tab');
    await sandstonePage.setInputFiles('#wallpaper-photo-input', {
      name: 'snow.png',
      mimeType: 'image/png',
      buffer: snowPng,
    });
    await sandstonePage.waitForFunction(() => document.querySelectorAll('.wallpaper-thumb[data-id]').length >= 2);
    await sandstonePage.locator('.wallpaper-thumb[data-id]', { hasText: 'snow' }).locator('.wallpaper-thumb-main').click();
    await sandstonePage.waitForFunction(() => document.body.dataset.wallpaperPanelTone === 'light');
    await sandstonePage.click('#settings-close');
    await sandstonePage.waitForFunction(() => document.body.dataset.wallpaperTimeTone === 'dark');
    await sandstonePage.waitForTimeout(240);

    const snowState = await sandstonePage.evaluate(() => ({
      timeTone: document.body.dataset.wallpaperTimeTone,
      panelTone: document.body.dataset.wallpaperPanelTone,
      timeColor: getComputedStyle(document.querySelector('.time-display')).color,
      engineColor: getComputedStyle(document.getElementById('engine-toggle')).color,
      submitColor: getComputedStyle(document.getElementById('search-submit')).color,
      inputColor: getComputedStyle(document.getElementById('search-input')).color,
    }));
    assert.strictEqual(snowState.timeTone, 'dark', 'High-key snow wallpaper must use dark time tone');
    assert.strictEqual(snowState.panelTone, 'light', 'High-key snow wallpaper must select light frost settings panel');
    assert(relativeLuminance(parseRgb(snowState.timeColor)) < 0.15, `Snow clock must use dark ink, got ${snowState.timeColor}`);
    assert(relativeLuminance(parseRgb(snowState.engineColor)) < 0.15, `Snow #engine-toggle must use dark ink, got ${snowState.engineColor}`);
    assert(relativeLuminance(parseRgb(snowState.submitColor)) < 0.15, `Snow #search-submit must use dark ink, got ${snowState.submitColor}`);
    assert(relativeLuminance(parseRgb(snowState.inputColor)) < 0.15, `Snow #search-input must use dark ink, got ${snowState.inputColor}`);
    await maybeScreenshot(sandstonePage, 'vista-snow-readability.png');
    await sandstoneContext.close();

    // 12. Pre-module first-paint clock hydration regression (no default 00:00 mono flash before js/main.js loads)
    for (const startupClockCase of [
      { style: 'flip', clockFormat: '12h', showSeconds: true },
      { style: 'analog', clockFormat: '24h', showSeconds: false },
      { style: 'swiss', clockFormat: '12h', showSeconds: true },
      { style: 'dotmatrix', clockFormat: '24h', showSeconds: true },
      { style: 'editorial', clockFormat: '24h', showSeconds: false },
    ]) {
      const clockContext = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN' });
      const clockPage = await clockContext.newPage();
      clockPage.on('pageerror', (err) => errors.push(`startup-clock-${startupClockCase.style} pageerror: ${err.message}`));
      clockPage.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`startup-clock-${startupClockCase.style} console.error: ${msg.text()}`);
      });
      await clockContext.addInitScript((cfg) => {
        const writePref = (key, value) => {
          localStorage.setItem(`newtab-setting:${key}`, JSON.stringify({ value, version: 'e2e' }));
        };
        writePref('clockStyle', cfg.style);
        writePref('clockFormat', cfg.clockFormat);
        writePref('showSeconds', cfg.showSeconds);
        writePref('clockSubtitleMode', 'greeting');
      }, startupClockCase);

      let releaseMainJs = () => {};
      const mainJsGate = new Promise((resolve) => { releaseMainJs = resolve; });
      let markMainRequested;
      const mainJsRequested = new Promise((resolve) => { markMainRequested = resolve; });
      await clockPage.route('**/js/main.js', async (route) => {
        markMainRequested();
        await mainJsGate;
        await route.continue();
      });

      const gotoPromise = clockPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      gotoPromise.catch(() => {});
      try {
        await mainJsRequested;
        await clockPage.waitForFunction(() => (
          Boolean(document.getElementById('clock-stage'))
          && !document.documentElement.hasAttribute('data-clock-pending')
        ));

        const preModule = await clockPage.evaluate((style) => {
          const timeEl = document.getElementById('time');
          const flipEl = document.querySelector('#clock-stage .clock-flip');
          const analogSvg = document.querySelector('#clock-stage .clock-analog-svg');
          const swissSvg = document.querySelector('#clock-stage .clock-swiss-svg');
          const dotmatrixSvg = document.querySelector('#clock-stage .clock-dotmatrix-svg');
          const editorialHours = document.querySelector('#clock-stage .clock-editorial-hours');
          if (style === 'flip') window.__preModuleClockEl = flipEl;
          if (style === 'analog') window.__preModuleClockEl = analogSvg;
          if (style === 'swiss') window.__preModuleClockEl = swissSvg;
          if (style === 'dotmatrix') window.__preModuleClockEl = dotmatrixSvg;
          if (style === 'editorial') window.__preModuleClockEl = editorialHours;
          return {
            docStyle: document.documentElement.dataset.clockStyle,
            sectionStyle: document.getElementById('clock-section')?.dataset.clockStyle,
            hasClockPending: document.documentElement.hasAttribute('data-clock-pending'),
            hasSubtitlePending: document.documentElement.hasAttribute('data-clock-subtitle-pending'),
            timeHidden: timeEl?.classList.contains('visually-hidden') || false,
            dateTime: timeEl?.dateTime || '',
            flipCards: document.querySelectorAll('#clock-stage .clock-flip-card').length,
            analogSvgs: document.querySelectorAll('#clock-stage .clock-analog-svg').length,
            swissSvgs: document.querySelectorAll('#clock-stage .clock-swiss-svg').length,
            swissNums: document.querySelectorAll('#clock-stage .clock-swiss-num').length,
            swissSeconds: document.querySelectorAll('#clock-stage .clock-swiss-second-group').length,
            dotmatrixSvgs: document.querySelectorAll('#clock-stage .clock-dotmatrix-svg').length,
            dotmatrixDigits: document.querySelectorAll('#clock-stage .clock-dotmatrix-digit').length,
            editorialHoursCount: document.querySelectorAll('#clock-stage .clock-editorial-hours').length,
          };
        }, startupClockCase.style);

        assert.strictEqual(preModule.docStyle, startupClockCase.style, `Pre-module html[data-clock-style] must match ${startupClockCase.style}`);
        assert.strictEqual(preModule.sectionStyle, startupClockCase.style, `Pre-module #clock-section must match ${startupClockCase.style}`);
        assert.strictEqual(preModule.hasClockPending, false, 'Pre-module hydration must clear data-clock-pending');
        if (startupClockCase.style === 'editorial') {
          assert.strictEqual(preModule.timeHidden, false, 'Editorial clock must render directly inside #time before main.js');
          assert.strictEqual(preModule.editorialHoursCount, 1, 'Editorial clock hours element must render before main.js');
        } else {
          assert.strictEqual(preModule.timeHidden, true, `${startupClockCase.style} must hide #time visually-hidden before main.js`);
        }
        if (startupClockCase.style === 'flip') {
          assert.strictEqual(preModule.flipCards, 6, 'Flip 12h+seconds clock must render all 6 flip cards before main.js');
          assert.match(preModule.dateTime, /^\d{2}:\d{2}:\d{2}$/, `Expected HH:MM:SS dateTime before main.js, got ${preModule.dateTime}`);
          assert.strictEqual(preModule.hasSubtitlePending, true, 'Greeting subtitle height placeholder must be reserved before main.js');
        } else if (startupClockCase.style === 'analog') {
          assert.strictEqual(preModule.analogSvgs, 1, 'Analog clock SVG must render before main.js');
        } else if (startupClockCase.style === 'swiss') {
          assert.strictEqual(preModule.swissSvgs, 1, 'Swiss clock SVG must render before main.js');
          assert.strictEqual(preModule.swissNums, 12, 'Swiss dial must render 12 numerals before main.js');
          assert.strictEqual(preModule.swissSeconds, 1, 'Swiss 12h+seconds clock must render second hand before main.js');
        } else if (startupClockCase.style === 'dotmatrix') {
          assert.strictEqual(preModule.dotmatrixSvgs, 1, 'Dot-matrix clock SVG must render before main.js');
          assert.strictEqual(preModule.dotmatrixDigits, 6, 'Dot-matrix 24h+seconds clock must render 6 digits before main.js');
        }
      } finally {
        releaseMainJs();
      }
      await gotoPromise;

      const postModule = await clockPage.evaluate((style) => {
        const selectorMap = {
          flip: '#clock-stage .clock-flip',
          analog: '#clock-stage .clock-analog-svg',
          swiss: '#clock-stage .clock-swiss-svg',
          dotmatrix: '#clock-stage .clock-dotmatrix-svg',
          editorial: '#clock-stage .clock-editorial-hours',
        };
        return {
          sameDomNode: document.querySelector(selectorMap[style]) === window.__preModuleClockEl,
          hasSubtitlePending: document.documentElement.hasAttribute('data-clock-subtitle-pending'),
          hasClockPending: document.documentElement.hasAttribute('data-clock-pending'),
          greetingVisible: !document.getElementById('greeting')?.hidden,
        };
      }, startupClockCase.style);
      assert.strictEqual(postModule.sameDomNode, true, `initClock() must adopt pre-hydrated ${startupClockCase.style} DOM without rebuilding`);
      assert.strictEqual(postModule.hasClockPending, false);
      assert.strictEqual(postModule.hasSubtitlePending, false, 'initClock() must clear data-clock-subtitle-pending');
      assert.strictEqual(postModule.greetingVisible, true);
      await clockContext.close();
    }

    // 13. Issue #7 regression: 1280x800 wallpaper mode 8-item suggestions stay unclipped & disabled suggestions stay silent after reload
    const eightSuggestionsWallPng = encodePng(960, 600, (x, y) => [
      Math.round(32 + (x / 960) * 60),
      Math.round(78 + (y / 600) * 70),
      148,
      255,
    ]);
    for (const variant of [
      { label: 'generic', pagePath: 'newtab.html', isChromeStore: false },
      { label: 'chrome-store', pagePath: 'chrome-store/newtab.html', isChromeStore: true },
    ]) {
      const sugContext = await setupContext(browser, {
        viewport: { width: 1280, height: 800 },
        colorScheme: 'light',
        locale: 'zh-CN',
      });
      if (variant.isChromeStore) {
        await sugContext.addInitScript(() => {
          const storageKey = 'willow-e2e-granted-origins';
          const readGranted = () => {
            try {
              return new Set(JSON.parse(sessionStorage.getItem(storageKey) || '[]'));
            } catch (_) {
              return new Set();
            }
          };
          const writeGranted = (set) => {
            try {
              sessionStorage.setItem(storageKey, JSON.stringify(Array.from(set)));
            } catch (_) {}
          };
          const addedListeners = new Set();
          const removedListeners = new Set();
          window.chrome = window.chrome || {};
          window.chrome.permissions = {
            async contains({ origins = [] }) {
              const granted = readGranted();
              return origins.every((o) => granted.has(o));
            },
            async request({ origins = [] }) {
              const granted = readGranted();
              origins.forEach((o) => granted.add(o));
              writeGranted(granted);
              addedListeners.forEach((fn) => fn({ origins }));
              return true;
            },
            async remove({ origins = [] }) {
              const granted = readGranted();
              origins.forEach((o) => granted.delete(o));
              writeGranted(granted);
              removedListeners.forEach((fn) => fn({ origins }));
              return true;
            },
            onAdded: { addListener(fn) { addedListeners.add(fn); } },
            onRemoved: { addListener(fn) { removedListeners.add(fn); } },
          };
        });
      }
      const sugPage = await sugContext.newPage();
      sugPage.on('pageerror', (err) => errors.push(`${variant.label}-suggestions pageerror: ${err.message}`));
      sugPage.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`${variant.label}-suggestions console.error: ${msg.text()}`);
      });

      let suggestRequestCount = 0;
      const submittedSearchUrls = [];
      await sugPage.route(/^https:\/\/(suggestqueries\.google\.com|www\.google\.com)\//, async (route) => {
        const url = route.request().url();
        if (url.startsWith('https://suggestqueries.google.com/')) {
          suggestRequestCount += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify([
              'willow',
              ['willow 1', 'willow 2', 'willow 3', 'willow 4', 'willow 5', 'willow 6', 'willow 7', 'willow 8'],
            ]),
          });
          return;
        }
        submittedSearchUrls.push(url);
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><title>Mock Google Search</title>',
        });
      });

      await sugPage.goto(`${baseUrl}/${variant.pagePath}`, { waitUntil: 'networkidle' });
      await openSettings(sugPage);
      if (variant.isChromeStore) {
        await sugPage.click('#settings-tab-general');
        await sugPage.click('#suggestions-toggle');
        await sugPage.waitForFunction(() => document.getElementById('suggestions-toggle').dataset.enabled === 'true');
        await sugPage.click('#settings-tab-appearance');
      }
      await sugPage.click('#mode-toggle [data-mode="wallpaper"]');
      await sugPage.click('#settings-tab-wallpaper');
      await sugPage.setInputFiles('#wallpaper-photo-input', {
        name: 'issue7-wall.png',
        mimeType: 'image/png',
        buffer: eightSuggestionsWallPng,
      });
      await sugPage.waitForSelector('.wallpaper-thumb[data-id]');
      await sugPage.locator('.wallpaper-thumb[data-id]').first().locator('.wallpaper-thumb-main').click();
      await sugPage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));
      await sugPage.click('#settings-close');
      await sugPage.waitForTimeout(320);

      if (variant.isChromeStore) {
        await sugPage.click('#engine-toggle');
        await sugPage.waitForSelector('#engine-dropdown.visible');
        await sugPage.locator('#engine-dropdown .engine-dropdown-item', { hasText: 'Google' }).click();
        await sugPage.waitForTimeout(120);
      }

      await sugPage.click('#search-input');
      await sugPage.fill('#search-input', 'willow');
      await sugPage.waitForFunction(() => document.querySelectorAll('#suggestions-dropdown .suggest-item').length === 8);
      await sugPage.waitForTimeout(220);

      for (let step = 0; step < 8; step += 1) {
        await sugPage.keyboard.press('ArrowDown');
      }
      await sugPage.waitForTimeout(80);
      const eighthMetrics = await sugPage.evaluate(() => {
        const input = document.getElementById('search-input');
        const wrap = document.querySelector('.search-input-wrapper');
        const list = document.getElementById('suggestions-dropdown');
        const item = list.querySelectorAll('.suggest-item')[7];
        const text = item.querySelector('.suggest-text');
        const listRect = list.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();
        const textRect = text.getBoundingClientRect();
        const beforeHeight = parseFloat(getComputedStyle(wrap, '::before').height);
        return {
          viewportHeight: window.innerHeight,
          activeDescendant: input.getAttribute('aria-activedescendant'),
          scrollTop: list.scrollTop,
          listBottom: listRect.bottom,
          listTop: listRect.top,
          itemTop: itemRect.top,
          itemBottom: itemRect.bottom,
          textBottom: textRect.bottom,
          beforeHeight,
          expectedGlassHeight: wrap.offsetHeight + list.offsetHeight,
        };
      });
      assert.strictEqual(eighthMetrics.activeDescendant, 'suggestion-7', `${variant.label}: 8th suggestion must be active`);
      assert(eighthMetrics.scrollTop > 0, `${variant.label}: 8-item list at 1280x800 must scroll to keep 8th item in view (scrollTop=${eighthMetrics.scrollTop})`);
      assert(eighthMetrics.listBottom <= eighthMetrics.viewportHeight, `${variant.label}: dropdown bottom (${eighthMetrics.listBottom}) exceeds viewport (${eighthMetrics.viewportHeight})`);
      assert(
        eighthMetrics.itemTop >= eighthMetrics.listTop - 0.5
        && eighthMetrics.itemBottom <= eighthMetrics.listBottom + 0.5
        && eighthMetrics.itemBottom <= eighthMetrics.viewportHeight,
        `${variant.label}: 8th suggestion clipped (${JSON.stringify(eighthMetrics)})`,
      );
      assert(
        eighthMetrics.textBottom <= eighthMetrics.listBottom + 0.5
        && eighthMetrics.textBottom <= eighthMetrics.viewportHeight,
        `${variant.label}: 8th suggestion text clipped (${JSON.stringify(eighthMetrics)})`,
      );
      assert(
        Math.abs(eighthMetrics.beforeHeight - eighthMetrics.expectedGlassHeight) <= 1.5,
        `${variant.label}: wallpaper glass ::before (${eighthMetrics.beforeHeight}) must match wrapper+list (${eighthMetrics.expectedGlassHeight})`,
      );
      await maybeScreenshot(sugPage, `issue7-suggestions-${variant.label}.png`);

      await sugPage.keyboard.press('ArrowUp');
      await sugPage.waitForTimeout(50);
      const seventhMetrics = await sugPage.evaluate(() => {
        const list = document.getElementById('suggestions-dropdown');
        const item = list.querySelectorAll('.suggest-item')[6];
        const listRect = list.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();
        return {
          activeDescendant: document.getElementById('search-input').getAttribute('aria-activedescendant'),
          itemTop: itemRect.top,
          itemBottom: itemRect.bottom,
          listTop: listRect.top,
          listBottom: listRect.bottom,
          viewportHeight: window.innerHeight,
        };
      });
      assert.strictEqual(seventhMetrics.activeDescendant, 'suggestion-6', `${variant.label}: ArrowUp must select 7th suggestion`);
      assert(
        seventhMetrics.itemTop >= seventhMetrics.listTop - 0.5
        && seventhMetrics.itemBottom <= seventhMetrics.listBottom + 0.5
        && seventhMetrics.itemBottom <= seventhMetrics.viewportHeight,
        `${variant.label}: 7th suggestion must remain cleanly inside list & viewport (${JSON.stringify(seventhMetrics)})`,
      );

      await Promise.all([
        sugPage.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        sugPage.keyboard.press('Enter'),
      ]);
      assert.strictEqual(submittedSearchUrls.length, 1, `${variant.label}: Enter on 7th suggestion must submit once`);
      assert.strictEqual(submittedSearchUrls[0], 'https://www.google.com/search?q=willow%207');

      await sugPage.goto(`${baseUrl}/${variant.pagePath}`, { waitUntil: 'networkidle' });
      await openSettings(sugPage);
      await sugPage.click('#settings-tab-general');
      await sugPage.click('#suggestions-toggle');
      await sugPage.waitForFunction(() => document.getElementById('suggestions-toggle').dataset.enabled === 'false');
      await sugPage.click('#settings-close');
      await sugPage.waitForTimeout(320);

      await sugPage.reload({ waitUntil: 'networkidle' });
      suggestRequestCount = 0;
      await sugPage.click('#search-input');
      await sugPage.fill('#search-input', 'willow');
      await sugPage.waitForTimeout(450);
      assert.strictEqual(suggestRequestCount, 0, `${variant.label}: disabled suggestions must make zero requests after reload`);
      assert.strictEqual(await sugPage.evaluate(() => document.getElementById('suggestions-dropdown').hidden), true);

      await sugContext.close();
    }

    // 14. Phase 1 regression (#2): Dark-top / light-bottom split wallpaper 8-item suggestions contrast across glass & surface modes
    const darkTopLightBottomPng = encodePng(960, 600, (_, y, _w, h) => (
      y < h * 0.56 ? [18, 26, 38, 255] : [246, 249, 252, 255]
    ));
    const darkLightContext = await setupContext(browser, {
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light',
      locale: 'zh-CN',
    });
    const darkLightPage = await darkLightContext.newPage();
    darkLightPage.on('pageerror', (err) => errors.push(`dark-light-suggest pageerror: ${err.message}`));
    darkLightPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`dark-light-suggest console.error: ${msg.text()}`);
    });
    await darkLightPage.route(/^https:\/\/suggestqueries\.google\.com\//, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify([
          'contrast',
          ['contrast 1', 'contrast 2', 'contrast 3', 'contrast 4', 'contrast 5', 'contrast 6', 'contrast 7', 'contrast 8'],
        ]),
      });
    });

    await darkLightPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await openSettings(darkLightPage);
    await darkLightPage.click('#mode-toggle [data-mode="wallpaper"]');
    await darkLightPage.click('#settings-tab-wallpaper');
    await darkLightPage.setInputFiles('#wallpaper-photo-input', {
      name: 'dark-top-light-bottom.png',
      mimeType: 'image/png',
      buffer: darkTopLightBottomPng,
    });
    await darkLightPage.waitForSelector('.wallpaper-thumb[data-id]');
    await darkLightPage.locator('.wallpaper-thumb[data-id]').first().locator('.wallpaper-thumb-main').click();
    await darkLightPage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));
    await darkLightPage.click('#settings-close');
    await darkLightPage.waitForTimeout(300);

    for (const surfaceMode of ['light', 'dark', 'auto']) {
      await darkLightPage.evaluate((mode) => {
        window.__willowPreferences.write('wallpaperSurfaceMode', mode);
      }, surfaceMode);
      await darkLightPage.waitForTimeout(180);

      for (const glassStyle of ['minimal', 'crystal', 'classic']) {
        await darkLightPage.evaluate((style) => {
          window.__willowPreferences.write('searchGlassStyle', style);
        }, glassStyle);
        await darkLightPage.waitForFunction((expected) => document.documentElement.dataset.searchGlass === expected, glassStyle);

        await darkLightPage.click('#search-input');
        await darkLightPage.fill('#search-input', 'contrast');
        await darkLightPage.waitForFunction(() => document.querySelectorAll('#suggestions-dropdown .suggest-item').length === 8);
        await darkLightPage.waitForTimeout(180);

        // Inspect 7th and 8th suggestions (normal + ArrowDown active state) over bright bottom half
        for (let step = 0; step < 8; step += 1) {
          await darkLightPage.keyboard.press('ArrowDown');
        }
        await darkLightPage.waitForTimeout(60);

        const itemsContrast = await darkLightPage.evaluate(() => {
          const wrap = document.querySelector('.search-input-wrapper');
          const beforeStyle = getComputedStyle(wrap, '::before');
          const overlayStrength = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--overlay-strength')) || 0;
          const items = document.querySelectorAll('#suggestions-dropdown .suggest-item');
          return [6, 7].map((idx) => {
            const item = items[idx];
            const rect = item.getBoundingClientRect();
            const inTopHalf = (rect.top + rect.height / 2) < window.innerHeight * 0.56;
            const raw = inTopHalf ? [18, 26, 38] : [246, 249, 252];
            const scale = 1 - overlayStrength;
            return {
              idx,
              active: item.classList.contains('active'),
              fg: getComputedStyle(item).color,
              itemBg: getComputedStyle(item).backgroundColor,
              surfaceBg: beforeStyle.backgroundColor,
              backing: {
                r: Math.round(raw[0] * scale),
                g: Math.round(raw[1] * scale),
                b: Math.round(raw[2] * scale),
              },
            };
          });
        });

        for (const entry of itemsContrast) {
          const surfaceRgb = parseRgb(entry.surfaceBg);
          assert(surfaceRgb && surfaceRgb.a >= 0.9, `${surfaceMode}/${glassStyle}: suggestion ::before alpha must be >= 0.9, got ${entry.surfaceBg}`);
          let effectiveBg = compositeOver(surfaceRgb, entry.backing);
          const itemBgRgb = parseRgb(entry.itemBg);
          if (itemBgRgb && itemBgRgb.a > 0) {
            effectiveBg = compositeOver(itemBgRgb, effectiveBg);
          }
          const ratio = contrastRatio(parseRgb(entry.fg), effectiveBg);
          assert(
            ratio >= 4.5,
            `${surfaceMode}/${glassStyle} item #${entry.idx + 1} (active=${entry.active}) contrast ${ratio.toFixed(2)} < 4.5 (fg=${entry.fg}, surface=${entry.surfaceBg}, itemBg=${entry.itemBg})`,
          );
        }

        await darkLightPage.keyboard.press('Escape');
        await darkLightPage.fill('#search-input', '');
        await darkLightPage.waitForTimeout(100);
        const collapsedAlpha = await darkLightPage.evaluate(() => (
          getComputedStyle(document.querySelector('.search-input-wrapper'), '::before').backgroundColor
        ));
        const collapsedRgb = parseRgb(collapsedAlpha);
        assert(collapsedRgb && collapsedRgb.a < 0.7, `${surfaceMode}/${glassStyle}: collapsed ::before must revert to translucent glass, got ${collapsedAlpha}`);
      }
    }
    await darkLightContext.close();

    // 15. Phase 2 UX & IA regressions (#5 switches, #6 aria-disabled + drag-drop, #7 smart toast, #8 2560px scaling, #9 390/800 panels, #10 EN single-line pills, #11 focus ring gap)
    // 15a. #5 & #6 & #7 in Chrome Store (denied permission rollback + rotation aria-disabled + empty drop + concise toast)
    const p2CsCtx = await setupContext(browser, { viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
    await p2CsCtx.addInitScript(() => {
      window.chrome = window.chrome || {};
      window.chrome.permissions = {
        async contains() { return false; },
        async request() { return false; },
        async remove() { return true; },
        onAdded: { addListener() {} },
        onRemoved: { addListener() {} },
      };
    });
    const p2CsPage = await p2CsCtx.newPage();
    p2CsPage.on('pageerror', (err) => errors.push(`p2-cs pageerror: ${err.message}`));
    await p2CsPage.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'networkidle' });
    await openSettings(p2CsPage);
    await p2CsPage.click('#settings-tab-general');
    const sugSwitchInfo = await p2CsPage.evaluate(() => {
      const el = document.getElementById('suggestions-toggle');
      return { tag: el.tagName, type: el.type, hasSwitchClass: el.classList.contains('setting-switch'), checked: el.checked };
    });
    assert.strictEqual(sugSwitchInfo.tag, 'INPUT', '#suggestions-toggle must be checkbox input');
    assert.strictEqual(sugSwitchInfo.type, 'checkbox');
    assert.strictEqual(sugSwitchInfo.hasSwitchClass, true);
    assert.strictEqual(sugSwitchInfo.checked, false);
    await p2CsPage.click('#suggestions-toggle');
    await p2CsPage.waitForTimeout(120);
    assert.strictEqual(await p2CsPage.evaluate(() => document.getElementById('suggestions-toggle').checked), false, 'Denied Chrome Store permission must roll back checkbox to unchecked');
    await p2CsCtx.close();

    const p2Ctx = await setupContext(browser, { viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
    const p2Page = await p2Ctx.newPage();
    p2Page.on('pageerror', (err) => errors.push(`p2 pageerror: ${err.message}`));
    p2Page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`p2 console.error: ${msg.text()}`);
    });
    await p2Page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });

    // #11: Engine toggle focus ring must not overlap #search-motto
    await p2Page.click('#search-input');
    await p2Page.keyboard.press('Shift+Tab');
    await p2Page.waitForTimeout(80);
    const focusClearance = await p2Page.evaluate(() => {
      const visual = document.querySelector('#engine-toggle .search-control-visual').getBoundingClientRect();
      const motto = document.getElementById('search-motto').getBoundingClientRect();
      return { gap: motto.left - visual.right, visualRight: visual.right, mottoLeft: motto.left };
    });
    assert(focusClearance.gap >= 8, `Engine focus visual must stay >= 8px left of motto text, got ${focusClearance.gap.toFixed(1)}px`);

    // #6 & #7: Rotation aria-disabled focusable + hint, empty CTA, drag-drop import, concise non-zero toast
    await openSettings(p2Page);
    await p2Page.click('#settings-tab-wallpaper');
    await p2Page.waitForSelector('#wallpaper-empty-add-btn');
    await p2Page.click('#wallpaper-preferences-tab');
    await p2Page.waitForSelector('#wallpaper-rotation-hint:not([hidden])');
    const rotDisabledState = await p2Page.evaluate(() => {
      const btn = document.querySelector('#wallpaper-rotation-options [data-rotation="30m"]');
      btn.focus();
      return {
        focused: document.activeElement === btn,
        nativeDisabled: btn.disabled,
        ariaDisabled: btn.getAttribute('aria-disabled'),
        describedBy: btn.getAttribute('aria-describedby'),
        hintText: document.getElementById('wallpaper-rotation-hint').textContent.trim(),
      };
    });
    assert.strictEqual(rotDisabledState.nativeDisabled, false, 'Disabled rotation option must use aria-disabled instead of native disabled');
    assert.strictEqual(rotDisabledState.ariaDisabled, 'true');
    assert.strictEqual(rotDisabledState.focused, true, 'aria-disabled rotation option must remain keyboard focusable');
    assert.strictEqual(rotDisabledState.describedBy, 'wallpaper-rotation-hint');
    assert(rotDisabledState.hintText.length > 0, 'Rotation hint must explain why options are disabled');

    await p2Page.click('#wallpaper-library-tab');
    const dropWallBytes = Array.from(encodePng(160, 120, () => [48, 96, 152, 255]));
    await p2Page.evaluate((bytes) => {
      const panelEl = document.getElementById('wallpaper-library-panel');
      const file = new File([new Uint8Array(bytes)], 'dropped-wall.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      panelEl.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      panelEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      panelEl.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, dropWallBytes);
    await p2Page.waitForSelector('.wallpaper-thumb[data-id]');
    await p2Page.waitForFunction(() => document.getElementById('toast-region').classList.contains('visible'));
    const toastMeta = await p2Page.evaluate(() => {
      const region = document.getElementById('toast-region');
      return { text: region.textContent, duration: Number(region.dataset.duration || 0) };
    });
    assert(toastMeta.text.includes('1'), `Drop import toast must mention imported count, got "${toastMeta.text}"`);
    assert(!toastMeta.text.includes('0 张') && !toastMeta.text.includes('跳过 0'), `Import toast must omit zero counts, got "${toastMeta.text}"`);
    assert(toastMeta.duration >= 2500, `Toast duration must be >= 2500ms, got ${toastMeta.duration}`);
    await p2Page.click('#settings-close');
    await p2Page.waitForTimeout(300);

    // #8: 2560x1440 large-screen scaling (container, clock, symmetric 24px search controls & focus-ring clearance)
    await p2Page.setViewportSize({ width: 2560, height: 1440 });
    await p2Page.waitForTimeout(100);
    const largeScreenMetrics = await p2Page.evaluate(() => {
      const wrapRect = document.querySelector('.search-input-wrapper').getBoundingClientRect();
      const engineSvg = document.querySelector('#engine-toggle svg').getBoundingClientRect();
      const submitSvg = document.querySelector('#search-submit svg').getBoundingClientRect();
      const visual = document.querySelector('#engine-toggle .search-control-visual').getBoundingClientRect();
      const motto = document.getElementById('search-motto').getBoundingClientRect();
      const searchInput = document.getElementById('search-input');
      const searchRect = searchInput.getBoundingClientRect();
      return {
        searchWidth: document.querySelector('.search-section').getBoundingClientRect().width,
        searchHeight: searchRect.height,
        searchRadius: parseFloat(getComputedStyle(searchInput).borderTopLeftRadius),
        timeFontSize: parseFloat(getComputedStyle(document.querySelector('.time-display')).fontSize),
        engineW: engineSvg.width,
        engineH: engineSvg.height,
        submitW: submitSvg.width,
        submitH: submitSvg.height,
        visualW: visual.width,
        visualH: visual.height,
        leftInsetCenter: (engineSvg.left + engineSvg.width / 2) - wrapRect.left,
        rightInsetCenter: wrapRect.right - (submitSvg.left + submitSvg.width / 2),
        svgVisualDeltaX: Math.abs((engineSvg.left + engineSvg.width / 2) - (visual.left + visual.width / 2)),
        svgVisualDeltaY: Math.abs((engineSvg.top + engineSvg.height / 2) - (visual.top + visual.height / 2)),
        focusClearance: motto.left - (visual.right + 3),
      };
    });
    assert(largeScreenMetrics.searchWidth >= 660, `2560px search bar must scale >= 660px, got ${largeScreenMetrics.searchWidth}`);
    assert(
      largeScreenMetrics.searchRadius >= (largeScreenMetrics.searchHeight / 2) - 0.5,
      `2560px search bar must remain a full semicircle capsule without flat ends (h=${largeScreenMetrics.searchHeight}, r=${largeScreenMetrics.searchRadius})`,
    );
    assert(largeScreenMetrics.timeFontSize > 88, `2560px clock font must scale above 5.5rem (88px), got ${largeScreenMetrics.timeFontSize}`);
    for (const dim of [largeScreenMetrics.engineW, largeScreenMetrics.engineH, largeScreenMetrics.submitW, largeScreenMetrics.submitH]) {
      assert(Math.abs(dim - 24) <= 0.5, `2560px search SVG icons must scale symmetrically to 24px, got ${JSON.stringify(largeScreenMetrics)}`);
    }
    assert(Math.abs(largeScreenMetrics.visualW - 40) <= 0.5 && Math.abs(largeScreenMetrics.visualH - 40) <= 0.5, `2560px control visual circle must scale to 40px, got ${JSON.stringify(largeScreenMetrics)}`);
    assert(Math.abs(largeScreenMetrics.leftInsetCenter - largeScreenMetrics.rightInsetCenter) <= 0.5, `2560px left/right search icons must be mirror-symmetric: ${JSON.stringify(largeScreenMetrics)}`);
    assert(largeScreenMetrics.svgVisualDeltaX <= 0.5 && largeScreenMetrics.svgVisualDeltaY <= 0.5, `2560px engine SVG must stay concentric with visual circle: ${JSON.stringify(largeScreenMetrics)}`);
    assert(largeScreenMetrics.focusClearance >= 6, `2560px focus ring must maintain >= 6px clearance from motto, got ${largeScreenMetrics.focusClearance}`);

    // #9: 390x844 full-width bottom sheet
    await p2Page.setViewportSize({ width: 390, height: 844 });
    await openSettings(p2Page);
    await p2Page.waitForTimeout(280);
    const sheetMetrics = await p2Page.evaluate(() => {
      const r = document.getElementById('settings-panel').getBoundingClientRect();
      return { left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
    assert(Math.abs(sheetMetrics.width - 390) <= 1, `390px sheet width expected ~390, got ${sheetMetrics.width}`);
    assert(Math.abs(sheetMetrics.bottom - 844) <= 1.5, `390px sheet must dock to bottom, got bottom=${sheetMetrics.bottom}`);
    assert(sheetMetrics.height >= 700, `390px sheet must utilize ~90dvh height, got ${sheetMetrics.height}`);
    await p2Page.click('#settings-close');
    await p2Page.waitForTimeout(280);
    await p2Ctx.close();

    // #9 & #10: 800x600 English split preview + 4 single-row nav tabs + non-wrapping segmented buttons
    const medEnCtx = await setupContext(browser, { viewport: { width: 800, height: 600 }, locale: 'en-US' });
    const medEnPage = await medEnCtx.newPage();
    medEnPage.on('pageerror', (err) => errors.push(`med-en pageerror: ${err.message}`));
    await medEnPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await openSettings(medEnPage);
    await medEnPage.waitForTimeout(280);
    const medMetrics = await medEnPage.evaluate(() => {
      const panelRect = document.getElementById('settings-panel').getBoundingClientRect();
      const stageRect = document.getElementById('newtab-stage').getBoundingClientRect();
      const navItems = Array.from(document.querySelectorAll('#settings-nav .settings-nav-item'));
      const navTops = navItems.map((el) => Math.round(el.getBoundingClientRect().top));
      const checkGroup = (selector) => {
        const btns = Array.from(document.querySelectorAll(selector));
        const heights = btns.map((el) => Math.round(el.getBoundingClientRect().height));
        return {
          heightsEqual: Math.max(...heights) - Math.min(...heights) <= 1,
          singleLine: heights.every((h) => h <= 42),
          noOverflow: btns.every((el) => el.scrollWidth <= el.clientWidth + 1),
        };
      };
      return {
        panelWidth: panelRect.width,
        stageLeft: stageRect.left,
        panelRight: panelRect.right,
        navSingleRow: Math.max(...navTops) - Math.min(...navTops) <= 1,
        navNoClip: navItems.every((el) => el.scrollWidth <= el.clientWidth + 1),
        displayGroup: checkGroup('#theme-options .theme-option'),
        glassGroup: checkGroup('#search-glass-options .theme-option'),
      };
    });
    assert(medMetrics.panelWidth <= 345, `800px split sidebar must stay <= 345px, got ${medMetrics.panelWidth}`);
    assert(medMetrics.stageLeft >= medMetrics.panelRight - 2, `800px must show live split preview to right of sidebar (${medMetrics.stageLeft} vs ${medMetrics.panelRight})`);
    assert.strictEqual(medMetrics.navSingleRow, true, '800px EN 4 tabs must stay single row');
    assert.strictEqual(medMetrics.navNoClip, true, '800px EN 4 tabs must not clip');
    assert.strictEqual(medMetrics.displayGroup.heightsEqual && medMetrics.displayGroup.singleLine && medMetrics.displayGroup.noOverflow, true, `800px EN Display Mode pills wrapped/clipped: ${JSON.stringify(medMetrics.displayGroup)}`);
    assert.strictEqual(medMetrics.glassGroup.heightsEqual && medMetrics.glassGroup.singleLine && medMetrics.glassGroup.noOverflow, true, `800px EN Search Glass pills wrapped/clipped: ${JSON.stringify(medMetrics.glassGroup)}`);

    const inspectNav = async () => medEnPage.evaluate(() => {
      const nav = document.getElementById('settings-nav');
      const items = [...document.querySelectorAll('#settings-nav .settings-nav-item')];
      const labels = [...document.querySelectorAll('#settings-nav .settings-nav-label')];
      const tops = items.map((el) => Math.round(el.getBoundingClientRect().top));
      return {
        navSingleRow: tops.length === 4 && tops.every((t) => Math.abs(t - tops[0]) <= 2),
        navNoOverflow: nav.scrollWidth <= nav.clientWidth + 1,
        itemsNoClip: items.every((el) => el.scrollWidth <= el.clientWidth + 1),
        labelsNoClip: labels.map((el) => ({
          text: el.textContent.trim(),
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          ok: el.scrollWidth <= el.clientWidth + 1,
        })),
      };
    });
    const nav800 = await inspectNav();
    assert.strictEqual(nav800.navSingleRow && nav800.navNoOverflow && nav800.itemsNoClip && nav800.labelsNoClip.every((l) => l.ok), true, `800px EN nav clipped/wrapped: ${JSON.stringify(nav800)}`);

    await medEnPage.setViewportSize({ width: 1280, height: 800 });
    await medEnPage.waitForTimeout(180);
    const nav1280 = await inspectNav();
    assert.strictEqual(nav1280.navSingleRow && nav1280.navNoOverflow && nav1280.itemsNoClip && nav1280.labelsNoClip.every((l) => l.ok), true, `1280px EN nav clipped/wrapped: ${JSON.stringify(nav1280)}`);

    await medEnCtx.close();

    // 16. Regression checks: search motto vertical centering (1920px 1.25x DPR across system/serif/mono) & wallpaper dominant-hue-tinted suggestions
    const mottoCtx = await setupContext(browser, {
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1.25,
      locale: 'zh-CN',
    });
    const mottoPage = await mottoCtx.newPage();
    mottoPage.on('pageerror', (err) => errors.push(`motto-align pageerror: ${err.message}`));
    await mottoPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    for (const fontName of ['system', 'serif', 'mono']) {
      await mottoPage.evaluate((f) => {
        window.__willowPreferences.write('font', f);
        window.__willowPreferences.write('bgColor', 'dark');
      }, fontName);
      await mottoPage.waitForFunction((expected) => document.documentElement.dataset.font === expected, fontName);
      for (const sample of [
        { label: 'latin', text: 'Think', cjk: false },
        { label: 'cjk', text: '专注当下', cjk: true },
      ]) {
        const mottoDom = await mottoPage.evaluate(({ text, cjk }) => {
          const inp = document.getElementById('search-input');
          const m = document.getElementById('search-motto');
          inp.style.background = '#000';
          inp.style.borderColor = '#fff';
          inp.style.boxShadow = 'none';
          m.style.color = '#fff';
          m.textContent = text;
          if (cjk) m.dataset.cjk = 'true';
          else delete m.dataset.cjk;
          return {
            rw: document.querySelector('.search-input-wrapper').getBoundingClientRect().toJSON(),
            rm: m.getBoundingClientRect().toJSON(),
          };
        }, sample);
        const mottoPng = await mottoPage.locator('.search-input-wrapper').screenshot();
        const mottoDelta = await mottoPage.evaluate(async ({ src, rw, rm }) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + src;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          const lum = (x, y) => {
            const idx = (y * c.width + x) * 4;
            return 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
          };
          let minY = 9999;
          let maxY = -1;
          const x0 = Math.floor((rm.left - rw.left) * 1.25) - 2;
          const x1 = Math.ceil((rm.left - rw.left + 75) * 1.25);
          for (let y = 6; y <= c.height - 7; y += 1) {
            for (let x = x0; x <= x1; x += 1) {
              if (lum(x, y) > 120) {
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          return ((minY + maxY) / 2) - ((c.height - 1) / 2);
        }, { src: mottoPng.toString('base64'), rw: mottoDom.rw, rm: mottoDom.rm });
        assert(
          Math.abs(mottoDelta) <= 1.2,
          `1920px 1.25x ${fontName} ${sample.label} #search-motto ink vertically off-center by ${mottoDelta.toFixed(2)}px`,
        );
      }
    }
    await mottoCtx.close();

    // Wallpaper-tinted suggestions: warm amber vs cool ocean wallpapers must tint expanded surface differently while keeping >= 4.5:1 contrast
    const tintCtx = await setupContext(browser, {
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light',
      locale: 'zh-CN',
    });
    const tintPage = await tintCtx.newPage();
    tintPage.on('pageerror', (err) => errors.push(`wallpaper-tint pageerror: ${err.message}`));
    await tintPage.route(/^https:\/\/suggestqueries\.google\.com\//, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(['tint', ['tint 1', 'tint 2', 'tint 3', 'tint 4']]),
      });
    });
    const warmAmberPng = encodePng(640, 400, () => [164, 106, 44, 255]);
    const coolOceanPng = encodePng(640, 400, () => [28, 108, 184, 255]);
    await tintPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await openSettings(tintPage);
    await tintPage.click('#mode-toggle [data-mode="wallpaper"]');
    await tintPage.click('#settings-tab-wallpaper');
    await tintPage.setInputFiles('#wallpaper-photo-input', [
      { name: 'warm-amber.png', mimeType: 'image/png', buffer: warmAmberPng },
      { name: 'cool-ocean.png', mimeType: 'image/png', buffer: coolOceanPng },
    ]);
    await tintPage.waitForFunction(() => document.querySelectorAll('.wallpaper-thumb[data-id]').length >= 2);
    const measureWallpaperSuggest = async (thumbIndex) => {
      if (await tintPage.evaluate(() => document.getElementById('settings-panel').hidden)) {
        await openSettings(tintPage);
        await tintPage.click('#settings-tab-wallpaper');
      }
      await tintPage.locator('.wallpaper-thumb[data-id]').nth(thumbIndex).locator('.wallpaper-thumb-main').click();
      await tintPage.waitForTimeout(260);
      await tintPage.click('#settings-close');
      await tintPage.waitForTimeout(280);
      await tintPage.click('#search-input');
      await tintPage.fill('#search-input', 'tint');
      await tintPage.waitForFunction(() => document.querySelectorAll('#suggestions-dropdown .suggest-item').length === 4);
      await tintPage.waitForTimeout(160);
      const metrics = await tintPage.evaluate(() => {
        const wrap = document.querySelector('.search-input-wrapper');
        const item = document.querySelector('#suggestions-dropdown .suggest-item');
        const activeEngine = document.querySelector('#engine-dropdown .engine-dropdown-item.active');
        return {
          surfaceBg: getComputedStyle(wrap, '::before').backgroundColor,
          itemFg: getComputedStyle(item).color,
          menuSelectedBg: getComputedStyle(activeEngine).backgroundColor,
          menuSelectedFg: getComputedStyle(activeEngine).color,
        };
      });
      await tintPage.keyboard.press('Escape');
      await tintPage.fill('#search-input', '');
      await tintPage.waitForTimeout(80);
      return metrics;
    };
    const firstSuggest = await measureWallpaperSuggest(0);
    const secondSuggest = await measureWallpaperSuggest(1);
    const firstRgb = parseRgb(firstSuggest.surfaceBg);
    const secondRgb = parseRgb(secondSuggest.surfaceBg);
    const warmSuggest = firstRgb.r > firstRgb.b ? firstSuggest : secondSuggest;
    const coolSuggest = firstRgb.r > firstRgb.b ? secondSuggest : firstSuggest;
    const warmRgb = parseRgb(warmSuggest.surfaceBg);
    const coolRgb = parseRgb(coolSuggest.surfaceBg);
    const warmMenuRgb = parseRgb(warmSuggest.menuSelectedBg);
    const coolMenuRgb = parseRgb(coolSuggest.menuSelectedBg);
    assert(warmRgb.r > warmRgb.b + 6, `Warm amber wallpaper suggestions surface must be warm-tinted, got ${JSON.stringify(warmRgb)}`);
    assert(coolRgb.b > coolRgb.r + 6, `Cool ocean wallpaper suggestions surface must be cool-tinted, got ${JSON.stringify(coolRgb)}`);
    assert(warmMenuRgb.r > warmMenuRgb.b + 6, `Warm amber wallpaper active menu item must be warm-tinted, got ${JSON.stringify(warmMenuRgb)}`);
    assert(coolMenuRgb.b > coolMenuRgb.r + 6, `Cool ocean wallpaper active menu item must be cool-tinted, got ${JSON.stringify(coolMenuRgb)}`);
    assert(contrastRatio(parseRgb(firstSuggest.itemFg), compositeOver(firstRgb, { r: 255, g: 255, b: 255 })) >= 4.5, 'Tinted wallpaper suggestion contrast < 4.5 over white');
    assert(contrastRatio(parseRgb(secondSuggest.itemFg), compositeOver(secondRgb, { r: 255, g: 255, b: 255 })) >= 4.5, 'Tinted wallpaper suggestion contrast < 4.5 over white');
    await tintCtx.close();

    // 17. Issue #11 regressions:
    // 17a. Short-viewport (340x400 & 340x480) mandatory onboarding mouse completion in generic & chrome-store
    for (const variant of [
      { label: 'generic', pagePath: 'newtab.html' },
      { label: 'chrome-store', pagePath: 'chrome-store/newtab.html' },
    ]) {
      for (const vp of [{ width: 340, height: 400 }, { width: 340, height: 480 }]) {
        const shortCtx = await setupContext(browser, {
          viewport: vp,
          locale: 'zh-CN',
          skipOnboarding: false,
        });
        const shortPage = await shortCtx.newPage();
        shortPage.on('pageerror', (err) => errors.push(`issue11-short-${variant.label}-${vp.height} pageerror: ${err.message}`));
        await shortPage.goto(`${baseUrl}/${variant.pagePath}`, { waitUntil: 'networkidle' });
        await shortPage.waitForSelector('#onboarding-card:not([hidden])');
        await shortPage.click('#onboarding-next');
        await shortPage.click('#onboarding-next');
        await shortPage.waitForFunction(() => document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'));
        await shortPage.waitForTimeout(180);

        const toggleHitInfo = await shortPage.evaluate(() => {
          const toggle = document.getElementById('engine-toggle');
          const visual = toggle.querySelector('.search-control-visual') || toggle;
          const vRect = visual.getBoundingClientRect();
          const cRect = document.getElementById('onboarding-card').getBoundingClientRect();
          const cx = vRect.left + vRect.width / 2;
          const cy = vRect.top + vRect.height / 2;
          const hit = document.elementFromPoint(cx, cy);
          const overlaps = !(
            cRect.right <= vRect.left + 1
            || cRect.left >= vRect.right - 1
            || cRect.bottom <= vRect.top + 1
            || cRect.top >= vRect.bottom - 1
          );
          return {
            cx,
            cy,
            overlaps,
            hitOk: Boolean(hit && (hit === toggle || toggle.contains(hit))),
            hitId: hit?.id || hit?.className || '',
          };
        });
        assert.strictEqual(
          toggleHitInfo.overlaps,
          false,
          `${variant.label} ${vp.width}x${vp.height}: onboarding card overlaps spotlighted #engine-toggle (${JSON.stringify(toggleHitInfo)})`,
        );
        assert.strictEqual(
          toggleHitInfo.hitOk,
          true,
          `${variant.label} ${vp.width}x${vp.height}: pointer hit on #engine-toggle blocked by ${toggleHitInfo.hitId}`,
        );

        await shortPage.mouse.click(toggleHitInfo.cx, toggleHitInfo.cy);
        await shortPage.waitForSelector('#engine-dropdown.visible');
        await shortPage.waitForTimeout(200);

        const settingsHitInfo = await shortPage.evaluate(() => {
          const dd = document.getElementById('engine-dropdown');
          const settingsBtn = dd.querySelector('.engine-dropdown-settings');
          const ddRect = dd.getBoundingClientRect();
          const sRect = settingsBtn.getBoundingClientRect();
          const cRect = document.getElementById('onboarding-card').getBoundingClientRect();
          const cx = sRect.left + sRect.width / 2;
          const cy = sRect.top + sRect.height / 2;
          const hit = document.elementFromPoint(cx, cy);
          const overlapsSettings = !(
            cRect.right <= sRect.left + 1
            || cRect.left >= sRect.right - 1
            || cRect.bottom <= sRect.top + 1
            || cRect.top >= sRect.bottom - 1
          );
          return {
            cx,
            cy,
            inViewport: sRect.top >= 0 && sRect.bottom <= window.innerHeight + 1,
            inDropdown: sRect.top >= ddRect.top - 1 && sRect.bottom <= ddRect.bottom + 1,
            overlapsSettings,
            hitOk: Boolean(hit && (hit === settingsBtn || settingsBtn.contains(hit))),
            hitId: hit?.id || hit?.className || '',
          };
        });
        assert.strictEqual(
          settingsHitInfo.inViewport && settingsHitInfo.inDropdown,
          true,
          `${variant.label} ${vp.width}x${vp.height}: Settings item must be visible inside dropdown & viewport (${JSON.stringify(settingsHitInfo)})`,
        );
        assert.strictEqual(
          settingsHitInfo.overlapsSettings,
          false,
          `${variant.label} ${vp.width}x${vp.height}: onboarding card overlaps Settings menu item (${JSON.stringify(settingsHitInfo)})`,
        );
        assert.strictEqual(
          settingsHitInfo.hitOk,
          true,
          `${variant.label} ${vp.width}x${vp.height}: pointer click on Settings item blocked by ${settingsHitInfo.hitId}`,
        );

        await shortPage.mouse.click(settingsHitInfo.cx, settingsHitInfo.cy);
        await shortPage.waitForSelector('#settings-panel.is-open');
        assert.strictEqual(await shortPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), '1');
        assert.strictEqual(await shortPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);
        await shortCtx.close();
      }
    }

    // 17b. Issue #11 #2: Shrinking viewport keeps active 8th suggestion scrolled into view or clears invisible highlight before Enter
    const resizeSugCtx = await setupContext(browser, { viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
    const resizeSugPage = await resizeSugCtx.newPage();
    resizeSugPage.on('pageerror', (err) => errors.push(`issue11-resize-sug pageerror: ${err.message}`));
    const submittedResizeUrls = [];
    await resizeSugPage.route(/^https:\/\/(suggestqueries\.google\.com|www\.google\.com)\//, async (route) => {
      const url = route.request().url();
      if (url.startsWith('https://suggestqueries.google.com/')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify(['resize', ['resize 1', 'resize 2', 'resize 3', 'resize 4', 'resize 5', 'resize 6', 'resize 7', 'resize 8']]),
        });
        return;
      }
      submittedResizeUrls.push(url);
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Mock</title>' });
    });
    await resizeSugPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await resizeSugPage.click('#search-input');
    await resizeSugPage.fill('#search-input', 'resize');
    await resizeSugPage.waitForFunction(() => document.querySelectorAll('#suggestions-dropdown .suggest-item').length === 8);
    for (let i = 0; i < 8; i += 1) await resizeSugPage.keyboard.press('ArrowDown');
    await resizeSugPage.waitForTimeout(80);
    assert.strictEqual(await resizeSugPage.evaluate(() => document.getElementById('search-input').getAttribute('aria-activedescendant')), 'suggestion-7');

    // Shrink viewport from 1280x800 to 1280x600 while dropdown stays open
    await resizeSugPage.setViewportSize({ width: 1280, height: 600 });
    await resizeSugPage.waitForTimeout(200);
    const afterShrink600 = await resizeSugPage.evaluate(() => {
      const list = document.getElementById('suggestions-dropdown');
      const item = document.getElementById('suggestion-7');
      const lRect = list.getBoundingClientRect();
      const iRect = item.getBoundingClientRect();
      return {
        activeDesc: document.getElementById('search-input').getAttribute('aria-activedescendant'),
        listTop: lRect.top,
        listBottom: lRect.bottom,
        itemTop: iRect.top,
        itemBottom: iRect.bottom,
        viewportHeight: window.innerHeight,
      };
    });
    assert.strictEqual(afterShrink600.activeDesc, 'suggestion-7', 'At 1280x600, 8th suggestion should remain selected after scrolling into view');
    assert(
      afterShrink600.itemTop >= afterShrink600.listTop - 1
      && afterShrink600.itemBottom <= afterShrink600.listBottom + 1
      && afterShrink600.itemBottom <= afterShrink600.viewportHeight + 1,
      `At 1280x600, active 8th suggestion must be fully visible after shrink: ${JSON.stringify(afterShrink600)}`,
    );

    // Extreme shrink where dropdown height becomes too short to fully display the active item: highlight must clear and Enter must submit typed text, not hidden item
    await resizeSugPage.setViewportSize({ width: 1280, height: 180 });
    await resizeSugPage.waitForTimeout(200);
    const extremeState = await resizeSugPage.evaluate(() => {
      const list = document.getElementById('suggestions-dropdown');
      const item = document.getElementById('suggestion-7');
      const lRect = list.getBoundingClientRect();
      const iRect = item.getBoundingClientRect();
      return {
        activeDesc: document.getElementById('search-input').getAttribute('aria-activedescendant'),
        fullyVisible: iRect.top >= lRect.top - 1 && iRect.bottom <= lRect.bottom + 1 && iRect.bottom <= window.innerHeight + 1,
      };
    });
    assert(
      extremeState.fullyVisible || extremeState.activeDesc === null,
      `Invisible active suggestion must clear aria-activedescendant: ${JSON.stringify(extremeState)}`,
    );
    await Promise.all([
      resizeSugPage.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      resizeSugPage.keyboard.press('Enter'),
    ]);
    if (!extremeState.fullyVisible) {
      assert.strictEqual(submittedResizeUrls[0], 'https://www.google.com/search?q=resize', 'Enter must submit typed input when active suggestion is not visibly shown');
    }
    await resizeSugCtx.close();

    // 17c. Issue #11 #3: Onboarding Tab & Shift+Tab focus trap + inert isolation across all steps in generic & chrome-store
    for (const variant of [
      { label: 'generic', pagePath: 'newtab.html' },
      { label: 'chrome-store', pagePath: 'chrome-store/newtab.html' },
    ]) {
      const tabCtx = await setupContext(browser, {
        viewport: { width: 1280, height: 800 },
        locale: 'zh-CN',
        skipOnboarding: false,
      });
      const tabPage = await tabCtx.newPage();
      tabPage.on('pageerror', (err) => errors.push(`issue11-tab-${variant.label} pageerror: ${err.message}`));
      await tabPage.goto(`${baseUrl}/${variant.pagePath}`, { waitUntil: 'networkidle' });
      await tabPage.waitForSelector('#onboarding-card:not([hidden])');

      const verifyTabLoop = async (allowEngineToggle, stepLabel) => {
        for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
          await tabPage.keyboard.press(key);
          const focusCheck = await tabPage.evaluate((allowEngine) => {
            const active = document.activeElement;
            const card = document.getElementById('onboarding-card');
            const engineToggle = document.getElementById('engine-toggle');
            const inCard = Boolean(active && card.contains(active));
            const isEngine = Boolean(allowEngine && active === engineToggle);
            return {
              ok: inCard || isEngine,
              tag: active?.tagName || '',
              id: active?.id || '',
              cls: active?.className || '',
            };
          }, allowEngineToggle);
          assert.strictEqual(
            focusCheck.ok,
            true,
            `${variant.label} ${stepLabel} after ${key}: focus leaked to background element ${JSON.stringify(focusCheck)}`,
          );
        }
      };

      await verifyTabLoop(false, 'step1');
      await tabPage.click('#onboarding-next');
      await tabPage.waitForTimeout(80);
      await verifyTabLoop(false, 'step2');
      await tabPage.click('#onboarding-next');
      await tabPage.waitForFunction(() => document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'));
      await tabPage.waitForTimeout(80);
      await verifyTabLoop(true, 'step3-spotlight');

      // Complete via Alt+, -> open Settings -> close Settings -> verify no leftover inert and focus is valid
      await tabPage.keyboard.press('Alt+,');
      await tabPage.waitForSelector('#settings-panel.is-open');
      await tabPage.click('#settings-close');
      await tabPage.waitForTimeout(300);
      const afterCompleteInert = await tabPage.evaluate(() => ({
        anyInert: Boolean(document.querySelector('[inert]')),
        inputDisabled: document.getElementById('search-input').inert,
        clockInert: document.querySelector('.clock-section').inert,
      }));
      assert.strictEqual(afterCompleteInert.anyInert, false, `${variant.label}: background inert must clear after onboarding completes`);

      // Replay mode: Escape closes and restores focus to #search-input with zero inert remaining
      await openSettings(tabPage);
      await tabPage.click('#settings-tab-general');
      await tabPage.click('#onboarding-replay-btn');
      await tabPage.waitForSelector('#onboarding-card:not([hidden])');
      await verifyTabLoop(false, 'replay-step1');
      await tabPage.keyboard.press('Escape');
      await tabPage.waitForTimeout(120);
      const afterReplayClose = await tabPage.evaluate(() => ({
        hidden: document.getElementById('onboarding-card').hidden,
        anyInert: Boolean(document.querySelector('[inert]')),
        activeId: document.activeElement?.id || '',
      }));
      assert.strictEqual(afterReplayClose.hidden, true);
      assert.strictEqual(afterReplayClose.anyInert, false, `${variant.label}: inert must clear after replay Escape`);
      assert.strictEqual(afterReplayClose.activeId, 'search-input', `${variant.label}: replay Escape must restore focus to #search-input`);

      await tabCtx.close();
    }

    // 17. Pointer dial styles (analog & swiss) keep search bar vertically aligned with standard clocks
    for (const vp of [{ width: 1280, height: 800 }, { width: 1536, height: 740 }, { width: 1920, height: 940 }]) {
      const dialCtx = await setupContext(browser, { viewport: vp, locale: 'zh-CN' });
      const dialPage = await dialCtx.newPage();
      dialPage.on('pageerror', (err) => errors.push(`dial-layout pageerror: ${err.message}`));
      await dialPage.route(/^https:\/\/suggestqueries\.google\.com\//, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify(['dial', ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8']]),
        });
      });
      await dialPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await dialPage.evaluate(() => {
        window.__willowPreferences.write('clockStyle', 'mono');
        window.__willowPreferences.write('clockSubtitleMode', 'none');
      });
      await dialPage.waitForTimeout(40);
      const monoInputTop = await dialPage.evaluate(() => document.getElementById('search-input').getBoundingClientRect().top);

      for (const dialStyle of ['analog', 'swiss']) {
        await dialPage.evaluate((s) => {
          window.__willowPreferences.write('clockStyle', s);
          window.__willowPreferences.write('clockSubtitleMode', 'none');
          window.__willowPreferences.write('showSeconds', true);
        }, dialStyle);
        await dialPage.click('#search-input');
        await dialPage.fill('#search-input', '');
        await dialPage.fill('#search-input', 'dial');
        await dialPage.waitForFunction(() => document.querySelectorAll('#suggestions-dropdown .suggest-item').length === 8);
        await dialPage.waitForTimeout(60);
        const m = await dialPage.evaluate(() => {
          const clk = document.getElementById('clock-section').getBoundingClientRect();
          const inp = document.getElementById('search-input').getBoundingClientRect();
          const dd = document.getElementById('suggestions-dropdown');
          const ddr = dd.getBoundingClientRect();
          return {
            clkTop: clk.top,
            inpTop: inp.top,
            ddHeight: ddr.height,
            ddScrollHeight: dd.scrollHeight,
            ddBottom: ddr.bottom,
            viewportHeight: window.innerHeight,
          };
        });
        assert(m.clkTop >= 80, `${vp.width}x${vp.height} ${dialStyle}: clock must preserve >= 80px top margin, got ${m.clkTop}`);
        assert(
          Math.abs(m.inpTop - monoInputTop) <= 4,
          `${vp.width}x${vp.height} ${dialStyle}: search input top (${m.inpTop}) must stay aligned with mono (${monoInputTop})`,
        );
        assert(
          m.ddBottom <= m.viewportHeight,
          `${vp.width}x${vp.height} ${dialStyle}: suggestions dropdown must stay within viewport (${JSON.stringify(m)})`,
        );
        if (vp.height >= 940) {
          assert(
            m.ddScrollHeight <= m.ddHeight + 1,
            `${vp.width}x${vp.height} ${dialStyle}: all 8 suggestions must fit without scrolling (${JSON.stringify(m)})`,
          );
        }
      }
      await dialCtx.close();
    }

    assert.strictEqual(errors.length, 0, `Unexpected browser errors:\n${errors.join('\n')}`);
    console.log('E2E validation passed across generic, chrome-store, Bing offline/race, IDB v2->v3, blue-sky polarity lock, sandstone/snow wallpapers, pre-module clock hydration, 1280x800 8-item suggestions, narrow/wide EN settings nav, concentric spotlight, 1920px motto alignment, wallpaper-tinted suggestions, Issue #11 short-viewport onboarding + resize suggestions + Tab focus trap, short 480p, and dark privacy-policy.');
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((error) => {
  console.error(`E2E validation failed: ${error.stack || error.message}`);
  process.exit(1);
});
