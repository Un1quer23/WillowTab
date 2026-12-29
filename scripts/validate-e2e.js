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

const SCREENSHOT_DIR = (process.env.AERO_SCREENSHOT_DIR || '').trim();

async function maybeScreenshot(page, filename) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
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
  if (options.skipOnboarding !== false || options.allowDefaultBing !== true) {
    await context.addInitScript(({ skipOnboarding, disableDefaultBing }) => {
      try {
        if (skipOnboarding) localStorage.setItem('willowtab-onboarding-v1', '1');
        if (disableDefaultBing && localStorage.getItem('newtab-setting:bingEnabled') === null) {
          localStorage.setItem('newtab-setting:bingEnabled', JSON.stringify({ value: false, version: 'test-init' }));
        }
      } catch (_) {}
    }, {
      skipOnboarding: options.skipOnboarding !== false,
      disableDefaultBing: options.allowDefaultBing !== true,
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

// Issue #15. Use actual popup geometry and computed styles, including the exit frame.
async function checkClockAndSettings(page) {
  await page.setViewportSize({ width: 1000, height: 650 });
  await page.click('#engine-toggle');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#engine-dropdown')).opacity === '1');
  const movement = await page.$eval('#engine-dropdown', (menu) => {
    const top = menu.getBoundingClientRect().top;
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return Math.abs(menu.getBoundingClientRect().top - top);
  });
  assert(movement < 10, `22: menu moved ${movement}px on exit`);
  await page.waitForSelector('#engine-dropdown:not(.visible):not([data-placement])', { state: 'attached' });

  await page.setViewportSize({ width: 320, height: 568 });
  await openSettings(page);
  await page.click('#settings-tab-general');
  const scroll = await page.$eval('.settings-panes', (el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert(scroll > 0, '13: fixture must scroll before changing categories');
  await page.click('#settings-tab-clock');
  assert.strictEqual(await page.$eval('.settings-panes', (el) => el.scrollTop), 0, '13: clock pane must start at the top');

  const [knob, track] = await page.$eval('#clock-seconds-toggle:not(:checked)', (el) => [
    getComputedStyle(el, '::before').backgroundColor, getComputedStyle(el).backgroundColor,
  ]);
  assert(contrastRatio(parseRgb(knob), parseRgb(track)) >= 3, '15: insufficient contrast on the light off switch');
  await page.click('button[data-clock-format="12h"]');
  await page.click('#clock-seconds-toggle');
  await page.click('button[data-clock-size="compact"]');
  for (const style of ['sans', 'stacked', 'editorial']) {
    await page.click(`button[data-clock-style="${style}"]`);
    const size = await page.$eval('#clock-stage .clock-period:not([hidden])', (el) => parseFloat(getComputedStyle(el).fontSize));
    assert(size >= 11, `05: ${style} period shrank to ${size}px`);
  }
  const gap = await page.$eval('.time-display--editorial', (el) =>
    el.querySelector('.clock-period').getBoundingClientRect().left
    - el.querySelector('.clock-editorial-seconds').getBoundingClientRect().right);
  assert(gap > 1, '08: editorial seconds must be separated from AM/PM');
  await page.keyboard.press('Escape');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('html[data-clock-size="compact"] .time-display--editorial .clock-period:not([hidden])');
}

async function checkBingRefresh(page) {
  await openSettings(page);
  await page.click('#settings-tab-wallpaper');
  await page.waitForSelector('#bing-refresh-btn');
  for (const width of [320, 390, 400, 401]) {
    await page.setViewportSize({ width, height: 760 });
    const visible = await page.$eval('#bing-refresh-btn', (btn) => {
      const pane = btn.closest('.settings-panes');
      const box = btn.getBoundingClientRect();
      return box.width > 0 && box.right <= pane.getBoundingClientRect().right + 1
        && pane.scrollWidth <= pane.clientWidth + 1;
    });
    assert(visible, `12: Bing refresh clipped at ${width}px`);
  }
}

async function checkWallpaperTransitions(page) {
  // A bright stripe across the digits requires protection. The white image
  // deliberately has failed whole-image analysis, but local pixels are readable.
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    for (const [id, color, brightness] of [['stripe', '#101010', 0.13], ['snow', '#fff', -1], ['dark', '#123', 0.12]]) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 320, 180);
      if (id === 'stripe') {
        ctx.fillStyle = 'white';
        ctx.fillRect(146, 0, 28, 180);
      }
      await window.__wallpaperAssets.addWallpaper({ id, data: canvas.toDataURL(), brightness, complexity: 0.2 });
    }
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const protectedClock = () => page.waitForFunction(() => window.__willowWallpaperColor.lastTextResult?.result.scrimAlpha > 0
    && document.documentElement.style.getPropertyValue('--wallpaper-time-analysis-min'));
  await protectedClock();

  // Issue #23. Measure the applied scrim on the stripe, including a disabled scrim.
  for (const strength of [50, 0, 100]) {
    await page.evaluate((n) => window.__willowPreferences.write('readabilityStrength', n), strength);
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--wallpaper-time-analysis-min'));
    const state = await page.evaluate(() => {
      const { analysis, result } = window.__willowWallpaperColor.lastTextResult;
      const style = document.documentElement.style;
      const scrim = window.__willowWallpaperColor.normalizeColor(style.getPropertyValue('--wallpaper-time-scrim'));
      const color = window.__willowColor;
      const applied = analysis.surfaces.map((base) => color.composite(scrim, base, scrim.a));
      return {
        alpha: scrim.a,
        reportedAlpha: result.scrimAlpha,
        minimum: color.minimumContrast(color.parseHex(result.color), applied),
        reported: Number(style.getPropertyValue('--wallpaper-time-analysis-min')),
        meetsTarget: result.meetsTarget,
      };
    });
    assert.strictEqual(state.alpha, state.reportedAlpha);
    assert(Math.abs(state.minimum - state.reported) < 0.001);
    assert.strictEqual(state.meetsTarget, strength === 100);
  }

  // Inspect the first mounted frame, before a fast transition can finish.
  async function activate(id) {
    return page.evaluate(async (next) => {
      const assets = window.__wallpaperAssets;
      const { data } = await assets.get(next);
      await assets.activate(next);
      const stage = document.getElementById('newtab-stage');
      return new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          const images = [...stage.querySelectorAll('.wallpaper-image')];
          const target = images.at(-1);
          const matches = target?.dataset?.wallpaperId === next
            ? /^(?:blob:|data:image\/)/i.test(target.src || '')
            : (typeof data === 'string' && target?.src === data);
          if (!matches) return;
          clearTimeout(timeout);
          observer.disconnect();
          resolve([images.length, target.classList.contains('is-entering'), document.body.dataset.wallpaperTimeTone]);
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error(`Wallpaper ${next} did not mount`));
        }, 5000);
        observer.observe(stage, { childList: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }, id);
  }
  assert.deepStrictEqual(await activate('snow'), [1, false, 'dark'], '20: negative brightness must not preserve old tone');
  await page.waitForFunction(() => window.__willowWallpaperColor.lastTextResult?.result.scrimAlpha === 0);
  const scrim = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--wallpaper-time-scrim'));
  assert.strictEqual(parseRgb(await scrim()).a, 0, '17: old protection survived the switch to snow');
  assert.deepStrictEqual(await activate('dark'), [1, false, 'light'], '20: opposite tone must cut directly');

  // Delay a failed solve until after the next image has its own protection.
  await page.evaluate(() => {
    const api = window.__willowWallpaperColor;
    const analyze = api.analyzeTextSurface;
    api.analyzeTextSurface = () => new Promise((_, reject) => {
      api.analyzeTextSurface = analyze;
      window.rejectOldAnalysis = reject;
    });
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForFunction(() => window.rejectOldAnalysis);
  assert.deepStrictEqual(await activate('stripe'), [2, true, 'light'], '20: matching tones should fade');
  await protectedClock();
  const currentScrim = await scrim();
  assert(parseRgb(currentScrim).a > 0, '17: the new stripe must have its own protection');
  await page.evaluate(() => window.rejectOldAnalysis(new Error('stale analysis')));
  assert.strictEqual(await scrim(), currentScrim, '17: stale rejection cleared newer protection');

  await page.evaluate(() => {
    const api = window.__willowWallpaperColor;
    const solve = api.solveTextStyle;
    api.solveTextStyle = () => {
      api.solveTextStyle = solve;
      window.noSolution = true;
      return null;
    };
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForFunction(() => window.noSolution);
  assert.strictEqual(await scrim(), '', '17: empty solve must clear the previous scrim');
  assert.strictEqual(await page.evaluate(() => window.__willowWallpaperColor.lastTextResult), null);

  await activate('dark');
  await page.waitForSelector('.wallpaper-image.is-entering.is-ready');
  assert.deepStrictEqual(await activate('stripe'), [2, true, 'light'], '23: rapid switch must retire the old image');
  await page.waitForFunction(() => document.querySelector('.wallpaper-image.is-entering')?.getAnimations()
    .some((a) => a.transitionProperty === 'opacity'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.querySelector('.wallpaper-image.is-entering'));
  assert.strictEqual(await page.locator('.wallpaper-image.is-ready').count(), 1, '23: cancelled transition left stale images');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(async () => {
    await window.__wallpaperAssets.setMode('color');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => !document.body.classList.contains('has-wallpaper'));
  assert.strictEqual(await page.$eval('.search-section', (el) => getComputedStyle(el).opacity), '1',
    '25: switching to a solid background must not replay the search entrance');
  assert.strictEqual(await page.locator('.wallpaper-image').count(), 0);
}

// Issue #15 (17/20). An engine icon change resamples the same wallpaper.
async function checkMissingBrightnessOnEngineChange(browser, url, errors) {
  const context = await setupContext(browser);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (err) => errors.push(`${url}: ${err.message}`));
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Fail only the full-image sample. Local pixels are still readable.
      const read = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function (x, y, width, height, ...args) {
        if (width === 64 && height === 64) {
          window.fullSampleFailed = true;
          throw new DOMException('Full sample unavailable', 'SecurityError');
        }
        return read.call(this, x, y, width, height, ...args);
      };
      await window.__wallpaperAssets.addWallpaper({ id: 'unmeasured', data: canvas.toDataURL() }, null, true);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const firstSolve = await page.waitForFunction(() => window.fullSampleFailed && window.__willowWallpaperColor.lastTextResult);
    const appearance = () => page.evaluate(async () => {
      const { wallpaperTimeTone, wallpaperSearchTone } = document.body.dataset;
      const record = await window.__wallpaperAssets.get('unmeasured');
      return {
        unmeasured: record.brightness == null,
        clock: wallpaperTimeTone,
        search: wallpaperSearchTone,
        scrim: document.documentElement.style.getPropertyValue('--wallpaper-time-scrim'),
      };
    });
    const before = await appearance();
    assert(before.unmeasured && before.clock === 'dark' && before.search === 'dark' && parseRgb(before.scrim).a === 0,
      `17/20: expected dark text on unmeasured white wallpaper at ${url}`);
    const engine = await page.getAttribute('#engine-toggle', 'aria-label');
    await page.click('#engine-toggle');
    await page.locator('#engine-dropdown [data-index]:not(.active)').first().click();
    assert.notStrictEqual(await page.getAttribute('#engine-toggle', 'aria-label'), engine);
    await page.waitForFunction((previous) => {
      const current = window.__willowWallpaperColor.lastTextResult;
      return current && current !== previous;
    }, firstSolve);
    assert.deepStrictEqual(await appearance(), before, `17/20: changing engine recolored unmeasured wallpaper at ${url}`);
  } finally {
    await context.close();
  }
}

async function checkReadabilityUpgrade(browser, url) {
  const context = await setupContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle' });
    // Model an old snapshot whose local tone differs from the whole-image estimate.
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 200;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fafafa';
      ctx.fillRect(0, 0, 320, 200);
      ctx.fillStyle = '#20262a';
      ctx.fillRect(80, 80, 160, 44);
      await window.__wallpaperAssets.addWallpaper({
        id: 'mixed', data: canvas.toDataURL(), brightness: 0.88, complexity: 0.2,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const waitForSnapshot = (key) => page.waitForFunction((expected) =>
      JSON.parse(localStorage.getItem('wallpaper-startup-appearance'))?.key === expected, key);
    await waitForSnapshot('mixed|5|r100|unified-v1');
    const legacySnapshot = await page.evaluate(() => {
      const snapshot = JSON.parse(localStorage.getItem('wallpaper-startup-appearance'));
      snapshot.key = 'mixed|5|1|unified-v1';
      delete snapshot.vars['--wallpaper-readability-scale'];
      localStorage.setItem('wallpaper-startup-appearance', JSON.stringify(snapshot));
      return snapshot;
    });
    const preview = await context.newPage();
    // Keep the pre-module state observable regardless of how quickly IndexedDB responds.
    await preview.route('**/js/main.js', (route) => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await preview.goto(url);
    const startup = () => preview.evaluate(() => [
      document.documentElement.dataset.startupWallpaperTimeTone,
      document.documentElement.dataset.startupWallpaperSearchTone,
      document.documentElement.style.getPropertyValue('--wallpaper-readability-scale'),
    ]);
    assert.deepStrictEqual(await startup(), ['light', 'light', '1.00']);
    await preview.evaluate(() => localStorage.setItem('newtab-setting:readabilityStrength', JSON.stringify({ value: 48 })));
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--wallpaper-readability-scale') !== '1.00');
    await openSettings(page);
    await page.click('#settings-tab-wallpaper');
    await page.click('#wallpaper-preferences-tab');
    assert.deepStrictEqual(await page.$eval('#readability-slider', (el) => [
      el.value, el.getAttribute('aria-valuetext'), document.getElementById('readability-value').textContent,
    ]), ['50', '50%', '50%']);
    await waitForSnapshot('mixed|5|r50|unified-v1');
    await preview.reload();
    assert.deepStrictEqual(await startup(), ['light', 'light', '0.50']);
    // An old "on" snapshot must not override a custom or disabled strength.
    await page.close();
    await preview.evaluate((snapshot) => localStorage.setItem('wallpaper-startup-appearance', JSON.stringify(snapshot)), legacySnapshot);
    await preview.reload();
    assert.deepStrictEqual(await startup(), ['dark', 'dark', '0.50']);
    await preview.evaluate(() => window.__willowPreferences.write('readabilityStrength', 0));
    await preview.reload();
    assert.deepStrictEqual(await startup(), ['dark', 'dark', '0.00']);
  } finally {
    await context.close();
  }
}

async function checkClockReview(browser, baseUrl, errors) {
  for (const variant of ['newtab.html', 'chrome-store/newtab.html']) {
    await checkReadabilityUpgrade(browser, `${baseUrl}/${variant}`);
    await checkMissingBrightnessOnEngineChange(browser, `${baseUrl}/${variant}`, errors);
  }
  const context = await setupContext(browser, { locale: 'en-US' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    page.on('pageerror', (err) => errors.push(`issue15: ${err.message}`));
    await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await checkClockAndSettings(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    await checkWallpaperTransitions(page);

  } finally {
    await context.close();
  }

  const bingContext = await setupContext(browser, { locale: 'en-US', allowDefaultBing: true });
  try {
    const bingPage = await bingContext.newPage();
    bingPage.on('pageerror', (err) => errors.push(`issue15 Bing: ${err.message}`));
    await bingPage.route(/^https:\/\/(?:www|cn)\.bing\.com\//, (route) => route.fulfill({
      json: { images: [] }, headers: { 'access-control-allow-origin': '*' },
    }));
    await bingPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await checkBingRefresh(bingPage);
  } finally {
    await bingContext.close();
  }
}

// Issue #17. Exercise the real UI, including the interval between two responses.
async function checkSuggestionRefresh(page) {
  const input = page.locator('#search-input');
  const list = page.locator('#suggestions-dropdown');
  await input.fill('ab');
  await page.waitForSelector('#suggestion-0');
  await page.keyboard.press('ArrowDown');
  const height = await list.evaluate((el) => el.offsetHeight);
  const clear = await page.$eval('#search-clear-btn', (el) => {
    const css = getComputedStyle(el);
    return [css.color, Number(css.opacity), getComputedStyle(document.getElementById('search-input')).backgroundColor];
  });
  const ink = parseRgb(clear[0]);
  const bg = parseRgb(clear[2]);
  const blend = (c) => bg[c] + (ink[c] - bg[c]) * clear[1] * ink.a;
  assert(contrastRatio({ r: blend('r'), g: blend('g'), b: blend('b') }, bg) >= 3, '03: faint clear button');

  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route('https://suggestqueries.google.com/**', async (route) => {
    await waiting;
    await route.fulfill({ json: ['abc', ['abc now']], headers: { 'access-control-allow-origin': '*' } });
  }, { times: 1 });
  const request = page.waitForRequest('https://suggestqueries.google.com/**');
  await input.fill('abc');
  await request;
  try {
    assert.strictEqual(await list.evaluate((el) => el.offsetHeight), height, '26: list collapsed during refresh');
    assert.strictEqual(await list.locator('[role="option"]').count(), 0);
    assert.strictEqual(await input.getAttribute('aria-activedescendant'), null);
  } finally {
    release();
  }
  await page.waitForSelector('#suggestion-0');
  assert.strictEqual(await list.getAttribute('aria-busy'), null);
  await page.route('https://suggestqueries.google.com/**', (route) => route.fulfill({
    status: 503, headers: { 'access-control-allow-origin': '*' },
  }), { times: 1 });
  await input.fill('abcd');
  await list.waitFor({ state: 'hidden' });
  await input.fill('');
}

async function checkFollowupLayout(page) {
  const measure = async (width, height) => {
    await page.setViewportSize({ width, height });
    return page.evaluate(() => {
      const box = document.getElementById('search-input').getBoundingClientRect();
      return { width: box.width, top: box.top, font: parseFloat(getComputedStyle(document.querySelector('.time-display')).fontSize) };
    });
  };
  for (const size of ['compact', 'normal', 'large']) {
    await page.evaluate((value) => window.__willowPreferences.write('clockSize', value), size);
    await page.waitForSelector(`html[data-clock-size="${size}"]`);
    const narrow = await measure(480, 800);
    const wide = await measure(481, 800);
    assert(wide.width >= narrow.width && Math.abs(wide.font - narrow.font) < 1, `06: width jump in ${size}`);
    const short = await measure(1024, 500);
    const tall = await measure(1024, 501);
    assert(Math.abs(short.top - tall.top) < 2 && short.top > 180, `07: height jump in ${size}`);
  }

  await page.evaluate(() => {
    const prefs = window.__willowPreferences;
    prefs.write('clockStyle', 'serif');
    prefs.write('clockFormat', '12h');
    prefs.write('showSeconds', true);
  });
  await page.waitForSelector('.time-display--serif .clock-seconds');
  for (const format of ['12h', '24h']) {
    await page.evaluate((value) => window.__willowPreferences.write('clockFormat', value), format);
    await page.waitForSelector(`.time-display[data-has-period="${format === '12h'}"]`);
    const drift = await page.evaluate(() => {
      const seconds = document.querySelector('.clock-seconds');
      const main = document.querySelector('.clock-main');
      const positions = Array.from({ length: 60 }, (_, i) => {
        seconds.textContent = String(i).padStart(2, '0');
        return main.getBoundingClientRect().left;
      });
      return Math.max(...positions) - Math.min(...positions);
    });
    assert(drift < 0.1, `09: ${format} serif seconds shifted time by ${drift}px`);
  }
  await page.evaluate(() => {
    window.__willowPreferences.write('clockStyle', 'analog');
    window.__willowPreferences.write('clockFormat', '12h');
  });
  const period = page.locator('.clock-period--analog');
  await period.waitFor();
  const family = () => period.evaluate((el) => getComputedStyle(el).fontFamily);
  const initial = await family();
  for (const font of ['serif', 'mono', 'system']) {
    await page.evaluate((value) => window.__willowPreferences.write('font', value), font);
    await page.waitForSelector(`html[data-font="${font}"]`);
    assert.strictEqual(await family(), initial, '10: canvas font changed analog period');
  }
  await page.reload({ waitUntil: 'networkidle' });
  assert.strictEqual(await family(), initial);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSettings(page);
  const transitions = await page.$eval('#newtab-stage', (el) => getComputedStyle(el).transitionProperty);
  assert(!/transform|all/.test(transitions), '24: preview still moves with reduced motion');
  await page.click('#settings-tab-general');
  for (const width of [320, 360, 760, 899]) {
    await page.setViewportSize({ width, height: 740 });
    const fits = await page.$eval('.about-link', (link) => {
      link.focus();
      const pane = link.closest('.settings-panes');
      return pane.scrollWidth <= pane.clientWidth && document.activeElement === link
        && link.getBoundingClientRect().right + 3 <= link.closest('.about-card').getBoundingClientRect().right;
    });
    assert(fits, `14: link or focus ring clipped at ${width}px`);
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settings-panel', { state: 'hidden' });
}

async function checkOverlayReadability(page) {
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.evaluate(async () => {
    // Bright left edge behind the panel, dark center behind the search bar.
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 66, canvas.height);
    await window.__wallpaperAssets.addWallpaper({ id: 'edge', data: canvas.toDataURL() }, null, true);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForSelector('.wallpaper-image.is-ready');
  await page.click('#engine-toggle');
  const peak = (selector) => page.$eval(selector, (el) => parseFloat(el.style.getPropertyValue('--overlay-brightest')));
  assert(await peak('#engine-dropdown') < 0.1, '21: engine menu should sample its own dark area');
  await page.click('.engine-dropdown-settings');
  await page.waitForSelector('#settings-panel.is-open');
  await page.click('#settings-tab-appearance');
  assert(await peak('#settings-panel') > 0.9, '19: drawer missed the bright edge of the wallpaper');
  for (const mode of ['wallpaper', 'color']) {
    await page.click(`#mode-toggle [data-mode="${mode}"]`);
    const gap = await page.$eval('#color-section', (section) => {
      const last = section.hidden ? section.previousElementSibling : section;
      return section.parentElement.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
    });
    assert(Math.abs(gap - 17) < 1, `16: ${mode} bottom gap is ${gap}px`);
  }
}

// #17: the backdrop includes wallpaper, glass and the moving segment indicator.
// Sample the actual rendered center with the foreground hidden, not just the CSS fill.
async function controlContrast(page, selector) {
  const control = page.locator(selector);
  await control.waitFor();
  const { x, y, color, opacity } = await control.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((animation) => animation.finished));
    const rect = (el.querySelector('.engine-dropdown-name') || el).getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      x: Math.floor(rect.left + rect.width / 2),
      y: Math.floor(rect.top + rect.height / 2),
      color: style.color,
      opacity: Number(style.opacity),
    };
  });
  const pixel = await page.screenshot({
    clip: { x, y, width: 1, height: 1 },
    style: `${selector} { -webkit-text-fill-color: transparent; text-shadow: none; } ${selector} svg { visibility: hidden; }`,
  });
  const bg = await page.evaluate(async (png) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + png;
    await img.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(img, 0, 0);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  }, pixel.toString('base64'));
  const fg = parseRgb(color);
  fg.a *= opacity;
  return { ratio: contrastRatio(compositeOver(fg, bg), bg), opacity };
}

async function checkWallpaperInteractionContrast(page, errors) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.__willowPreferences.write('overlayStrength', 0));
  async function wallpaper(id, width, height) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async (scene) => {
      const canvas = document.createElement('canvas');
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      const ctx = canvas.getContext('2d');
      const search = document.getElementById('search-input').getBoundingClientRect();
      ctx.fillRect(0, 0, innerWidth, innerHeight);
      ctx.fillStyle = 'white';
      if (scene === 'menu') {
        ctx.fillRect(0, search.bottom + 20, innerWidth, innerHeight);
      } else if (scene === 'clear' || scene === 'clear-dark-ink') {
        if (scene === 'clear-dark-ink') {
          ctx.fillRect(0, 0, innerWidth, innerHeight);
          ctx.fillStyle = 'black';
        }
        const box = document.getElementById('search-clear-btn').getBoundingClientRect();
        ctx.fillRect(box.left - 50, box.top - 60, box.width + 100, box.height + 120);
      } else {
        ctx.fillStyle = scene === 'light-panel' ? 'black' : 'white';
        ctx.fillRect(0, 0, innerWidth, innerHeight);
        ctx.fillStyle = scene === 'light-panel' ? 'white' : 'black';
        ctx.fillRect(0, search.top - 20, innerWidth, search.height + 40);
      }
      await window.__wallpaperAssets.addWallpaper({ id: scene, data: canvas.toDataURL() }, null, true);
      document.dispatchEvent(new Event('visibilitychange'));
    }, id);
    await page.waitForFunction(async (scene) => {
      const img = document.querySelector('.wallpaper-image.is-ready');
      if (!img || !img.complete || img.naturalWidth === 0) return false;
      if (img.dataset.wallpaperId === scene) return /^(?:blob:|data:image\/)/i.test(img.src);
      const record = await window.__wallpaperAssets.get(scene);
      return typeof record?.data === 'string' && img.src === record.data;
    }, id);
  }
  async function check(label, selector, min, opaque = false) {
    const { ratio, opacity } = await controlContrast(page, selector);
    if (ratio < min || (opaque && opacity !== 1)) {
      errors.push(`${page.url()} ${label}: contrast ${ratio.toFixed(2)} (target ${min}), opacity ${opacity}`);
    }
  }

  await wallpaper('menu', 1366, 850);
  await page.click('#engine-toggle');
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('engine-dropdown')).opacity === '1');
  await page.keyboard.press('ArrowDown');
  await check('21 keyboard', '.engine-dropdown-item:focus-visible:not(.active)', 4.5);
  await page.hover('.engine-dropdown-settings');
  await check('21 hover', '.engine-dropdown-settings:hover', 4.5);
  await page.keyboard.press('Escape');

  await page.fill('#search-input', 'x');
  for (const [scene, tone] of [['clear', 'light'], ['clear-dark-ink', 'dark']]) {
    await wallpaper(scene, 1280, 800);
    await page.waitForSelector(`body[data-wallpaper-search-tone="${tone}"]`);
    await page.mouse.move(0, 0);
    await page.focus('#search-input');
    const idle = await controlContrast(page, '#search-clear-btn');
    const target = Math.max(3, idle.ratio - 0.1); // Allow for screenshot rounding.
    await page.keyboard.press('Tab');
    await check(`03 ${tone} keyboard`, '#search-clear-btn:focus-visible', target, true);
    await page.focus('#search-input');
    await page.hover('#search-clear-btn');
    await check(`03 ${tone} hover`, '#search-clear-btn:hover', target, true);
  }
  await page.fill('#search-input', '');

  for (const scheme of ['light', 'dark']) {
    await page.evaluate(value => window.__theme.set(value), scheme);
    await wallpaper(scheme + '-panel', 390, 844);
    await openSettings(page);
    await page.mouse.move(0, 0);
    await page.waitForSelector('#search-glass-options .segment-indicator.is-visible');
    await assertPanelTheme(page, scheme);
    await check('19 ' + scheme + ' navigation', '#settings-tab-appearance.active', 5);
    await check('19 ' + scheme + ' sliding pill', '#search-glass-options .theme-option.active', 5);
    await page.hover('#search-glass-options .theme-option.active');
    await check('19 ' + scheme + ' hover', '#search-glass-options .theme-option.active:hover', 5);
    await page.locator('#search-glass-options .theme-option:not(.active)').first().hover();
    await check('19 ' + scheme + ' inactive hover', '#search-glass-options .theme-option:not(.active):hover', 5);
    await page.click('#settings-close');
    await page.waitForSelector('#settings-panel', { state: 'hidden' });
  }
}

// #24 phase 2: the drawer follows the resolved display theme, the stage follows the image.
async function assertPanelTheme(page, scheme) {
  const light = scheme === 'light';
  const state = await page.locator('#settings-panel.is-open').evaluate(async panel => {
    await Promise.allSettled(panel.getAnimations().map(a => a.finished));
    const css = getComputedStyle(panel);
    return {
      tone: document.body.dataset.wallpaperPanelTone, scheme: css.colorScheme,
      bg: css.backgroundColor, text: css.color, thumb: css.getPropertyValue('--scrollbar-thumb'),
      filter: css.backdropFilter, split: getComputedStyle(document.body, '::before').filter,
      desktop: matchMedia('(min-width: 760px)').matches,
    };
  });
  assert.strictEqual(state.tone, scheme);
  assert.strictEqual(state.scheme, scheme);
  const thumb = parseRgb(state.thumb);
  assert(thumb.a > 0 && thumb.a < 0.5 && (light ? thumb.b < 60 : thumb.r > 235), state.thumb);
  const bg = parseRgb(state.bg);
  assert(bg.a > 0 && bg.a < 0.9 && (light ? bg.r > 235 : bg.b < 50), state.bg);
  assert(light ? state.text === 'rgb(20, 25, 32)' : relativeLuminance(parseRgb(state.text)) > 0.75, state.text);
  assert(state.filter.includes('blur(24px)') && !state.filter.includes('brightness'), state.filter);
  if (state.desktop) {
    assert(state.split.includes(light ? 'brightness(0.9)' : 'brightness(0.66)'), state.split);
    assert(!state.split.includes('saturate'), 'split background must not double saturation');
    if (!light) assert(bg.a >= 0.48 && bg.a <= 0.70, 'smoked split panel opacity out of range: ' + state.bg);
  }
}

// Sample actual rendered pixels, including the split backdrop or mobile overlay.
async function sampleRow(page, selector, offsets, y) {
  const box = await page.locator(selector).boundingBox();
  const png = await page.screenshot({ clip: {
    x: Math.floor(box.x + offsets[0]), y: Math.floor(box.y + y),
    width: offsets.at(-1) - offsets[0] + 1, height: 1,
  } });
  return page.evaluate(async ({ data, xs }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.width, 1).data;
    return xs.map(x => {
      const i = 4 * (x - xs[0]);
      return { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] };
    });
  }, { data: png.toString('base64'), xs: offsets });
}

async function checkWallpaperPanels(page) {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.evaluate(() => {
    window.__theme.set('auto');
    window.__willowPreferences.write('overlayStrength', 0);
  });
  await openSettings(page);
  // Empty wallpaper library must not leak data-wallpaper-panel-tone when theme changes.
  await page.click('#mode-toggle [data-mode="wallpaper"]');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html[data-color-scheme="dark"]');
  assert.deepStrictEqual(
    await page.evaluate(() => ({
      hasWallpaper: document.body.classList.contains('has-wallpaper'),
      panelTone: document.body.dataset.wallpaperPanelTone ?? null,
    })),
    { hasWallpaper: false, panelTone: null },
    'empty wallpaper library must not set data-wallpaper-panel-tone',
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForSelector('html[data-color-scheme="light"]');
  await searchScene(page, 'dark');
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const ratios = [], knobRatios = [], cardRatios = [];
    for (const scene of ['sky', 'orange', 'bright-edge', 'fresh-snow']) {
      await searchScene(page, scene, scene + '-' + width);
      const ink = scene === 'fresh-snow' ? 'dark' : 'light';
      for (const scheme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForSelector('body[data-wallpaper-panel-tone="' + scheme + '"] #theme-options .segment-indicator.is-visible');
        await assertPanelTheme(page, scheme);
        const tones = await page.evaluate(() => [document.body.dataset.wallpaperTimeTone, document.body.dataset.wallpaperSearchTone]);
        assert.deepStrictEqual(tones, [ink, ink], scene + ' stage tone');
        const [surface] = await sampleRow(page, '#settings-panel', [125], 32);
        const l = relativeLuminance(surface);
        assert(scheme === 'light' ? l >= 0.52 : l >= 0.012 && l <= 0.15,
          [width, scene, scheme, 'header', JSON.stringify(surface), l].join(' '));
        for (const selector of ['#theme-section .setting-label', '#settings-pane-appearance .setting-card:first-child .setting-group-title',
          '#settings-tab-appearance.active', '#theme-options .active']) {
          const { ratio } = await controlContrast(page, selector);
          assert(ratio >= 4.5, [width, scene, scheme, selector, ratio].join(' '));
          ratios.push(ratio);
        }
        const inactiveFont = page.locator('#font-options .font-option:not(.active)').first();
        await inactiveFont.scrollIntoViewIfNeeded();
        await inactiveFont.hover();
        const fontHover = await controlContrast(page, '#font-options .font-option:not(.active):hover .font-name');
        assert(fontHover.ratio >= 4.5, [width, scene, scheme, 'font-option:hover', fontHover.ratio].join(' '));
        ratios.push(fontHover.ratio);
        await page.mouse.move(0, 0);

        if (scheme === 'dark' && (scene === 'orange' || scene === 'bright-edge' || scene === 'fresh-snow')) {
          await page.click('#settings-tab-general');
          const replayBtn = page.locator('#onboarding-replay-btn');
          await replayBtn.scrollIntoViewIfNeeded();
          await replayBtn.hover();
          const replayHover = await controlContrast(page, '#onboarding-replay-btn:hover');
          assert(replayHover.ratio >= 4.5, [width, scene, scheme, 'replay:hover', replayHover.ratio].join(' '));
          ratios.push(replayHover.ratio);
          await page.mouse.move(0, 0);

          await page.click('#settings-tab-wallpaper');
          await page.click('#wallpaper-library-tab');
          await page.click('#wallpaper-select-mode-btn');
          await page.locator('.wallpaper-thumb-main').first().click();
          const deleteBtn = await controlContrast(page, '#wallpaper-delete-selected-btn');
          assert(deleteBtn.ratio >= 4.5, [width, scene, scheme, 'delete-selected', deleteBtn.ratio].join(' '));
          ratios.push(deleteBtn.ratio);
          if (scene === 'fresh-snow') {
            await page.click('#wallpaper-delete-selected-btn');
            await page.locator('#wallpaper-confirm-dialog.is-open').evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
            const confirmSubmit = await controlContrast(page, '#wallpaper-confirm-submit');
            assert(confirmSubmit.ratio >= 4.5, [width, scene, scheme, 'confirm-submit', confirmSubmit.ratio].join(' '));
            ratios.push(confirmSubmit.ratio);
            await page.click('#wallpaper-confirm-cancel');
            await page.waitForSelector('#wallpaper-confirm-dialog', { state: 'hidden' });
          }
          await page.click('#wallpaper-manage-done-btn');
          await page.click('#settings-tab-appearance');
        }
      }
      await page.click('#settings-tab-clock');
      const toggle = '#clock-seconds-toggle:not(:checked)';
      await page.locator(toggle).scrollIntoViewIfNeeded();
      const [card, knob, track] = await sampleRow(page, toggle, [-6, 12, 34], 12);
      const kr = contrastRatio(knob, track);
      const tr = contrastRatio(track, card);
      assert(kr >= 3 && tr >= 3,
        'off switch below 3:1: ' + JSON.stringify({ scene, card, knob, track, kr, tr }));
      knobRatios.push(kr);
      cardRatios.push(tr);
      await page.click('#settings-tab-appearance');
    }
    console.log('#24 panel', width, 'min text', Math.min(...ratios).toFixed(2),
      'knob/track', Math.min(...knobRatios).toFixed(2), 'track/card', Math.min(...cardRatios).toFixed(2));
    for (const mode of ['dark', 'light', 'auto']) {
      await page.click('#theme-options [data-theme="' + mode + '"]');
      const scheme = mode === 'auto' ? 'light' : mode;
      await assertPanelTheme(page, scheme);
      await page.reload({ waitUntil: 'networkidle' });
      await openSettings(page);
      await page.waitForSelector('#theme-options [data-theme="' + mode + '"].active');
      await assertPanelTheme(page, scheme);
    }
  }
}

// #24: align adversarial patches to the actual menu and hidden clear slot.
async function searchScene(page, scene, wallpaperId = scene) {
  await page.evaluate(async ({ id, wallpaperId }) => {
    const canvas = document.createElement('canvas');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const ctx = canvas.getContext('2d');
    const submit = document.querySelector('#search-submit').getBoundingClientRect();
    ctx.fillStyle = ({
      rose: '#d95b7a', white: '#fff', dark: '#142536', snow: '#e0e8f0', amber: '#a46a2c',
      sky: '#346ea8', orange: '#ee8737', 'bright-edge': '#142536', 'fresh-snow': '#f3f6f8',
    })[id] || '#000';
    ctx.fillRect(0, 0, innerWidth, innerHeight);
    ctx.fillStyle = 'white';
    if (id === 'bright-edge') {
      ctx.fillRect(0, 0, innerWidth * 0.24, innerHeight);
    } else if (id === 'clear-slot') {
      // Isolate the clear slot. A patch behind the input or submit now protects the entire bar.
      ctx.fillRect(submit.left - 37, submit.top + submit.height / 2 - 70, 40, 140);
    } else if (id === 'split') {
      ctx.fillRect(0, submit.bottom + 14, innerWidth, innerHeight);
    } else if (id === 'snow') {
      // Mixed snow with dark subjects across the clock/search band.
      ctx.fillStyle = '#242a34';
      for (let x = 0; x < innerWidth; x += 180) ctx.fillRect(x, innerHeight * 0.30, 90, innerHeight * 0.42);
    } else if (id === 'text' || id === 'edge') {
      const menu = document.querySelector('#engine-dropdown');
      const label = menu.querySelector('.engine-dropdown-item:not(.active) .engine-dropdown-name').getBoundingClientRect();
      const box = menu.getBoundingClientRect();
      const x = id === 'text' ? label.left + label.width / 2 : box.right;
      const y = id === 'text' ? label.top + label.height / 2 : box.top;
      ctx.fillRect(Math.round(x) - 30, Math.round(y) - 30, 60, 60);
    }
    await window.__wallpaperAssets.addWallpaper({ id: wallpaperId, data: canvas.toDataURL() }, null, true);
    document.dispatchEvent(new Event('visibilitychange'));
  }, { id: scene, wallpaperId });
  await page.waitForFunction((id) => {
    const snapshot = JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}');
    return snapshot.key?.startsWith(id + '|') && !!document.querySelector('.wallpaper-image.is-ready');
  }, wallpaperId);
}

async function openSearchMenu(page) {
  await page.mouse.move(0, 0);
  await page.focus('#engine-toggle');
  await page.keyboard.press('ArrowDown');
  await page.waitForSelector('.engine-dropdown-item.active:focus-visible');
}

// Measure the rendered background across each label, including both sides of a local peak.
async function menuContrast(page, scene) {
  const menu = page.locator('#engine-dropdown');
  const labels = await menu.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('.engine-dropdown-name, .engine-dropdown-kbd'), (label) => {
      const r = label.getBoundingClientRect();
      const css = getComputedStyle(label);
      return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height, color: css.color, name: label.textContent };
    });
  });
  const png = await menu.screenshot({
    style: '#engine-dropdown * { -webkit-text-fill-color: transparent; text-shadow: none; }',
  });
  const ratios = await page.evaluate(async ({ image, boxes }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + image;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
    return boxes.map(({ x, y, w, h, color }) => {
      const ink = window.__willowWallpaperColor.normalizeColor(color);
      let worst = Infinity;
      for (let j = Math.ceil(y + 3); j <= y + h - 3; j += 2) {
        for (let i = Math.ceil(x + 3); i <= x + w - 3; i += 2) {
          const k = (j * img.width + i) * 4;
          worst = Math.min(worst, window.__willowColor.contrast(ink, { r: pixels[k], g: pixels[k + 1], b: pixels[k + 2] }));
        }
      }
      return worst;
    });
  }, { image: png.toString('base64'), boxes: labels });
  ratios.forEach((ratio, i) => assert(ratio >= 4.5 && Number.isFinite(ratio), `${scene} ${labels[i].name}: ${ratio}`));
  return Math.min(...ratios);
}

// Inspect the composited wallpaper and glass under each glyph box, including
// hover/selection fills. Hide only the foreground so that it can't bias the sample.
async function measureSuggestionRows(page, label) {
  await page.locator('.search-input-wrapper').evaluate(async el => {
    await Promise.allSettled(el.getAnimations({ subtree: true }).map(a => a.finished));
  });
  const clip = await page.locator('#suggestions-dropdown').boundingBox();
  const png = await page.screenshot({ clip, style: '.suggest-text,.suggest-icon { visibility: hidden !important }' });
  const samples = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    const list = document.querySelector('#suggestions-dropdown').getBoundingClientRect();
    return Array.from(document.querySelectorAll('.suggest-match,.suggest-completion,.suggest-icon'), el => {
      const rect = el.getBoundingClientRect();
      const row = el.closest('li');
      const css = getComputedStyle(el);
      const colors = new Set();
      for (let y = Math.ceil(rect.top - list.top); y < Math.floor(rect.bottom - list.top); y++) {
        for (let x = Math.ceil(rect.left - list.left); x < Math.floor(rect.right - list.left); x++) {
          if (x < 0 || y < 0 || x >= image.width || y >= image.height) throw Error('Clipped ' + row.id);
          const i = (y * image.width + x) * 4;
          colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
        }
      }
      const state = row.classList.contains('active') ? 'active' : row.matches(':hover') ? 'hover' : 'normal';
      return { row: row.id, state, kind: el.classList[0], color: css.color, opacity: Number(css.opacity), colors: [...colors] };
    });
  }, 'data:image/png;base64,' + png.toString('base64'));
  const minima = {};
  for (const sample of samples) {
    const fg = parseRgb(sample.color);
    fg.a *= sample.opacity;
    assert(sample.colors.length, label + ' empty ' + sample.kind);
    for (const rgb of sample.colors) {
      const bg = { r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 };
      const ratio = contrastRatio(compositeOver(fg, bg), bg);
      assert(ratio >= (sample.kind === 'suggest-icon' ? 3 : 4.5),
        `${label} ${sample.row} ${sample.state} ${sample.kind} contrast ${ratio}`);
      minima[sample.kind] = Math.min(minima[sample.kind] ?? Infinity, ratio);
    }
  }
  for (const kind of ['suggest-match', 'suggest-completion', 'suggest-icon']) {
    const items = samples.filter(sample => sample.kind === kind);
    assert.strictEqual(new Set(items.map(s => s.row)).size, 8, label + ' ' + kind);
    assert.strictEqual(new Set(items.map(s => s.state)).size, 3, label + ' missing interaction state');
  }
  return minima;
}

async function checkWallpaperSuggestionsAndClock(page) {
  await page.setViewportSize({ width: 1280, height: 960 });
  await prepareWallpaperSuggestions(page);
  await page.route('https://suggestqueries.google.com/**', route => route.fulfill({
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(['contrast', Array.from({ length: 8 }, (_, i) => 'contrast test ' + (i + 1))]),
  }));
  const set = (key, value) => page.evaluate(([k, v]) => window.__willowPreferences.write(k, v), [key, value]);
  await set('overlayStrength', 0);
  await set('readabilityStrength', 0);
  await set('enableSuggestions', true);
  if (page.url().includes('/chrome-store/')) {
    await openSearchMenu(page);
    await page.click('.engine-dropdown-item[data-index="1"]');
  }
  const clockShadow = () => page.$eval('.time-display', el => getComputedStyle(el).textShadow);
  const session = await page.context().newCDPSession(page);
  const minima = {};
  for (const warm of [true, false]) {
    const id = warm ? 'warm-white' : 'white-black';
    const png = encodePng(1280, 960, (_, y, w, h) => {
      if (warm) return y < h * 0.58 ? [164, 106, 44, 255] : [255, 255, 255, 255];
      return y < h * 0.82 ? [255, 255, 255, 255] : [0, 0, 0, 255];
    });
    await page.evaluate(async asset => {
      await window.__wallpaperAssets.addWallpaper(asset, null, true);
      document.dispatchEvent(new Event('visibilitychange'));
    }, { id, data: 'data:image/png;base64,' + png.toString('base64') });
    await page.waitForFunction(key => JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}').key?.startsWith(key + '|'), id);
    await page.waitForSelector('.wallpaper-image.is-ready');
    assert.strictEqual(await page.evaluate(() => document.body.dataset.wallpaperSearchTone), warm ? 'light' : 'dark');
    for (const style of ['minimal', 'classic', 'crystal']) {
      await set('searchGlassStyle', style);
      await page.mouse.move(0, 0);
      await page.fill('#search-input', '');
      await page.fill('#search-input', 'contrast');
      await page.waitForSelector('#suggestion-7');
      for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowDown');
      await page.hover('#suggestion-6');
      const ratios = await measureSuggestionRows(page, id + '/' + style);
      for (const [key, value] of Object.entries(ratios)) minima[key] = Math.min(minima[key] ?? Infinity, value);
      const sheenSize = await page.$eval('.search-input-wrapper', el => getComputedStyle(el, '::before').backgroundSize);
      assert.strictEqual(sheenSize, '100% 0%', `${id}/${style} expanded sheen must collapse cleanly without a cut edge`);
      if (style === 'classic') {
        await session.send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-reduced-transparency', value: 'reduce' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ] });
        const rt = await page.evaluate(() => {
          const wrap = document.querySelector('.search-input-wrapper');
          const input = document.querySelector('#search-input');
          const list = document.querySelector('#suggestions-dropdown');
          const beforeBg = getComputedStyle(wrap, '::before').backgroundColor;
          const inputBg = getComputedStyle(input).backgroundColor;
          const listBg = getComputedStyle(list).backgroundColor;
          document.documentElement.dataset.startupBackground = 'wallpaper';
          document.body.classList.remove('has-wallpaper');
          const startupInputBg = getComputedStyle(input).backgroundColor;
          document.body.classList.add('has-wallpaper');
          delete document.documentElement.dataset.startupBackground;
          return { beforeBg, inputBg, listBg, startupInputBg };
        });
        assert.strictEqual(rt.beforeBg, warm ? 'rgb(19, 31, 46)' : 'rgb(244, 248, 252)', 'Reduced transparency');
        assert.strictEqual(rt.inputBg, 'rgba(0, 0, 0, 0)', 'Reduced transparency expanded input must remain transparent');
        assert.strictEqual(rt.listBg, 'rgba(0, 0, 0, 0)', 'Reduced transparency expanded list must remain transparent');
        assert.strictEqual(rt.startupInputBg, 'rgba(0, 0, 0, 0)', 'Reduced transparency startup first frame input must remain transparent');
        await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      }
      await page.keyboard.press('Escape');
    }
    await set('readabilityStrength', 100);
    await set('shadowStrength', 0);
    assert.strictEqual(await clockShadow(), 'none', 'Clock shadow at zero strength');
    await set('shadowStrength', 40);
    const shadow = await clockShadow();
    const rgb = parseRgb(shadow);
    assert(rgb && (warm ? rgb.r > rgb.b : rgb.r === 255 && rgb.b === 255), id + ' clock shadow ' + shadow);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.wallpaper-image.is-ready');
    assert.strictEqual(await clockShadow(), shadow, id + ' clock shadow after reload');
    await set('readabilityStrength', 0);
  }
  await session.detach();
  console.log('#24 suggestion minima', Object.entries(minima).map(([k, v]) => k + ' ' + v.toFixed(2)).join(', '));
}

async function prepareWallpaperSuggestions(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (page.url().includes('/chrome-store/')) {
    await page.addInitScript(() => {
      window.chrome ||= {};
      window.chrome.permissions = { async contains() { return true; } };
    });
    await page.reload({ waitUntil: 'networkidle' });
  }
}

async function checkSearchGlass(page) {
  await prepareWallpaperSuggestions(page);
  const set = (key, value) => page.evaluate(([k, v]) => window.__willowPreferences.write(k, v), [key, value]);
  await set('overlayStrength', 0);
  await set('enableSuggestions', true);
  const clear = '#search-clear-btn';
  const input = '#search-input';
  const badge = () => page.$eval(clear, (el) => {
    const css = getComputedStyle(el, '::before');
    const svg = getComputedStyle(el.querySelector('svg'));
    return {
      alpha: Number(getComputedStyle(el).getPropertyValue('--wallpaper-clear-scrim-alpha')),
      fill: css.backgroundColor, size: parseFloat(css.width), ring: css.boxShadow, shadow: svg.filter, stroke: parseFloat(svg.strokeWidth),
    };
  });

  await searchScene(page, 'clear-slot');
  const full = (await badge()).alpha;
  assert(full > 0 && full <= 0.6, 'hidden clear slot must be precomputed');
  const first = await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.getImageData;
    window.reads = 0;
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      window.reads++;
      return original.apply(this, args);
    };
    const field = document.querySelector('#search-input');
    field.value = 'x';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    const el = document.querySelector('#search-clear-btn');
    return [el.offsetWidth, el.offsetHeight, getComputedStyle(el, '::before').backgroundColor];
  });
  assert.deepStrictEqual(first.slice(0, 2), [30, 30]);
  assert(Math.abs(parseRgb(first[2]).a - full) < 0.005, 'first synchronous input missed its badge');
  await page.focus(input);
  await page.keyboard.press('End');
  await page.keyboard.type('abc');
  await page.keyboard.press('Backspace');
  await page.click(clear);
  await page.keyboard.type('x');
  await page.mouse.move(0, 0);
  assert.strictEqual(await page.evaluate(() => window.reads), 0, 'typing must not sample the canvas');
  assert.strictEqual((await badge()).size, 22);
  assert((await controlContrast(page, clear)).ratio >= 3);
  // The store's browser-default engine has no suggestion endpoint.
  if (page.url().includes('/chrome-store/')) {
    await openSearchMenu(page);
    await page.click('.engine-dropdown-item[data-index="1"]');
  }
  await page.fill(input, 'hi');
  await page.waitForSelector('.has-suggestions');
  assert.strictEqual(parseRgb((await badge()).fill).a, 0);
  assert.strictEqual((await badge()).shadow, 'none');
  await page.hover(clear);
  assert(parseRgb((await badge()).fill).a > 0);
  assert.strictEqual((await badge()).ring, 'none', 'suggestion hover should match the other controls');
  await page.mouse.move(0, 0);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.has-suggestions', { state: 'detached' });
  assert(Math.abs(parseRgb((await badge()).fill).a - full) < 0.005);

  if (page.url().includes('/chrome-store/')) {
    await page.click('#engine-toggle');
    await page.click('.engine-dropdown-item[data-index="0"]');
  }

  // Count only slot reads. The engine, submit and clock can still need new samples.
  await page.evaluate(() => {
    const api = window.__willowWallpaperColor;
    const analyze = api.analyzeClearSurface;
    window.slotReads = [];
    api.analyzeClearSurface = (...args) => {
      const before = window.reads;
      const result = analyze(...args);
      window.slotReads.push(window.reads - before);
      return result;
    };
  });
  for (const strength of [50, 0, 100]) {
    await set('readabilityStrength', strength);
    await page.waitForFunction((v) => Number(document.documentElement.style.getPropertyValue('--wallpaper-readability-scale')) === v, strength / 100);
    const state = await badge();
    assert(Math.abs(state.alpha - full * strength / 100) < 0.001, `clear alpha at ${strength}%`);
    assert.strictEqual(state.stroke, 1.75);
    assert(state.shadow.includes('drop-shadow'));
    await page.focus(input);
    await page.keyboard.press('Tab');
    assert.strictEqual((await badge()).size, 28);
    await page.focus(input);
    await page.hover(clear);
    assert.strictEqual((await badge()).size, 28);
    assert(parseRgb((await badge()).fill).a >= 0.18);
    assert.notStrictEqual((await badge()).ring, 'none', 'closed suggestions should restore the hover ring');
    await page.mouse.move(0, 0);
  }
  const reads = await page.evaluate(() => window.slotReads);
  assert(reads.length >= 2 && reads.every(count => count === 0), 'slider should reuse full-strength slot: ' + reads);
  for (const style of ['crystal', 'classic', 'minimal']) {
    await set('searchGlassStyle', style);
    await page.waitForFunction((name) => document.documentElement.dataset.searchGlass === name, style);
    assert((await badge()).alpha > 0, 'missing clear scrim for ' + style);
  }
  assert(await page.evaluate(() => window.slotReads.some(count => count > 0)), 'changing glass should invalidate slot');
  await page.setViewportSize({ width: 1920, height: 1440 });
  await page.waitForFunction(() => Number(document.documentElement.style.getPropertyValue('--wallpaper-clear-scrim-alpha')) === 0);
  assert.strictEqual((await page.locator(clear).boundingBox()).width, 32);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction((v) => Number(document.documentElement.style.getPropertyValue('--wallpaper-clear-scrim-alpha')) === v, full);
  await page.waitForFunction((v) => Number(JSON.parse(localStorage.getItem('wallpaper-startup-appearance')).vars['--wallpaper-clear-scrim-alpha']) === v, full);
  const next = await page.context().newPage();
  // Read the startup snapshot before the module can recalculate it.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await next.route('**/js/main.js', async route => { await gate; await route.continue(); });
  await next.goto(page.url(), { waitUntil: 'commit' });
  await next.waitForSelector('#search-input', { state: 'attached' });
  const early = await next.evaluate(() => document.documentElement.style.getPropertyValue('--wallpaper-clear-scrim-alpha'));
  release();
  assert.strictEqual(Number(early), full, 'startup did not restore the hidden slot');
  await next.waitForLoadState('networkidle');
  await next.fill(input, 'x');
  assert.strictEqual(await next.$eval(clear, el => Number(getComputedStyle(el).getPropertyValue('--wallpaper-clear-scrim-alpha'))), full);
  await next.close();
  await page.bringToFront();

  const row = '.engine-dropdown-item[data-index="1"]';
  for (const scene of ['rose', 'snow', 'dark', 'white', 'split', 'text', 'edge']) {
    const patch = scene === 'text' || scene === 'edge';
    if (patch) await openSearchMenu(page);
    await searchScene(page, scene);
    if (scene === 'rose') {
      await page.focus(input);
      assert.strictEqual((await badge()).alpha, 0, 'visible clear must lose its old scrim on rose');
      const idle = await controlContrast(page, clear);
      assert(idle.ratio >= 3 && idle.opacity === 1);
      await page.keyboard.press('Tab');
      const focused = await controlContrast(page, clear + ':focus-visible');
      await page.focus(input);
      await page.hover(clear);
      const hover = await controlContrast(page, clear + ':hover');
      for (const state of [focused, hover]) assert(state.opacity === 1 && state.ratio >= Math.max(3, idle.ratio - 0.1));
      await maybeScreenshot(page, 'search-rose-hover.png');
    }
    if (!patch) await openSearchMenu(page);
    if (patch) {
      const alpha = await page.$eval('#engine-dropdown', el => parseFloat(getComputedStyle(el).getPropertyValue('--wallpaper-menu-bg-alpha')));
      assert(scene === 'edge' ? alpha <= 0.40 : alpha > 0.46, `${scene} alpha ${alpha}`);
      assert((await controlContrast(page, row)).ratio >= 4.5);
      await menuContrast(page, scene + ' idle');
      await page.hover(row);
      assert((await controlContrast(page, row + ':hover')).ratio >= 4.5);
      await menuContrast(page, scene + ' hover');
    }
    await page.keyboard.press('ArrowDown');
    await page.hover('.engine-dropdown-item[data-index="2"]');
    assert((await controlContrast(page, row + ':focus-visible')).ratio >= 4.5);
    const states = await page.evaluate(() => ['.active', ':focus-visible', ':hover', '[data-index="3"]'].map((state) => {
      const el = document.querySelector('.engine-dropdown-item' + state);
      const css = getComputedStyle(el);
      return [css.fontWeight, css.outlineWidth, getComputedStyle(el, '::after').width, css.backgroundColor, css.boxShadow];
    }));
    const [selected, focus, hover, normal] = states;
    assert(selected[0] === '600' && selected[2] === '5.5px' && selected[4] !== 'none');
    assert(focus[1] === '2px' && focus[4] !== 'none' && focus[3] === hover[3]);
    assert(hover[0] === '400' && hover[4] === 'none' && parseRgb(hover[3]).a > 0);
    assert(normal[0] === '400' && parseRgb(normal[3]).a === 0);
    const worst = await menuContrast(page, scene + ' four states');
    console.log(`#24 ${scene} minimum menu contrast ${worst.toFixed(2)}:1`);
    await maybeScreenshot(page, 'search-' + scene + '.png');
    await page.hover('.engine-dropdown-item.active');
    await page.keyboard.press('Home');
    const active = '.engine-dropdown-item.active:hover:focus-visible';
    assert.strictEqual(await page.$eval(active, el => getComputedStyle(el).backgroundColor), selected[3]);
    assert((await controlContrast(page, active)).ratio >= 4.5);
    await page.keyboard.press('Escape');
  }

  await page.setViewportSize({ width: 1280, height: 360 });
  await page.waitForTimeout(200); // Resize debounce is 150 ms.
  await openSearchMenu(page);
  const menu = page.locator('#engine-dropdown');
  assert.strictEqual(await menu.getAttribute('data-placement'), 'top');
  const burst = await menu.evaluate(async el => {
    const api = window.__willowWallpaperColor;
    const analyze = api.analyzeMenuSurface;
    let samples = 0;
    let reads = 0;
    api.analyzeMenuSurface = (...args) => {
      samples++;
      const before = window.reads;
      const result = analyze(...args);
      reads += window.reads - before;
      return result;
    };
    for (let i = 0; i < 10; i++) el.dispatchEvent(new Event('scroll'));
    const immediate = samples;
    await new Promise(requestAnimationFrame);
    api.analyzeMenuSurface = analyze;
    return { immediate, samples, reads };
  });
  assert.deepStrictEqual(burst, { immediate: 0, samples: 1, reads: 0 });
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.querySelector('#engine-dropdown').scrollTop > 0);
  assert((await controlContrast(page, '.engine-dropdown-settings:focus-visible')).ratio >= 4.5);
  const vars = () => menu.evaluate(el => Array.from(el.style).filter(name =>
    name.startsWith('--wallpaper-menu-') || name === '--overlay-brightest'));
  assert.strictEqual((await vars()).length, 7);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    await window.__wallpaperAssets.setMode('color');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForSelector('body:not(.has-wallpaper)');
  assert.deepStrictEqual(await vars(), [], 'solid mode retained inline menu styles');
}

// #26: check the actual light reflection, including live changes while the menu is open.
async function checkLightWallpaperGlass(page) {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.evaluate(() => {
    window.__theme.set('auto');
    window.__willowPreferences.write('overlayStrength', 0);
  });
  await searchScene(page, 'amber');
  await openSearchMenu(page);
  const wrapper = page.locator('.search-input-wrapper');
  const read = () => wrapper.evaluate(async el => {
    await Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished));
    const bar = getComputedStyle(el, '::before');
    const menu = getComputedStyle(el.querySelector('#engine-dropdown'));
    const attribution = getComputedStyle(document.querySelector('#wallpaper-attribution-link'));
    if (attribution.backgroundImage !== bar.backgroundImage || attribution.backdropFilter !== bar.backdropFilter) {
      throw new Error('Bing attribution and search glass diverged');
    }
    return {
      motto: getComputedStyle(el.querySelector('.search-motto')).color,
      bg: bar.backgroundColor, sheen: bar.backgroundImage, filter: bar.backdropFilter,
      menu: menu.backgroundColor, menuFilter: menu.backdropFilter,
    };
  });
  const pendingFilter = await wrapper.evaluate(el => {
    const tone = document.body.dataset.wallpaperSearchTone;
    delete document.body.dataset.wallpaperSearchTone;
    const filter = getComputedStyle(el, '::before').backdropFilter;
    document.body.dataset.wallpaperSearchTone = tone;
    return filter;
  });
  assert(pendingFilter.includes('saturate(0.82)'), 'pending wallpaper flashed the old glass');
  const sheens = new Set();
  for (const style of ['minimal', 'crystal', 'classic']) {
    await page.evaluate(value => window.__willowPreferences.write('searchGlassStyle', value), style);
    await page.waitForFunction(value => document.documentElement.dataset.searchGlass === value, style);
    const glass = await read();
    assert(glass.filter.includes('saturate(0.82)') && glass.menuFilter.includes('saturate(0.82)'));
    sheens.add(glass.sheen);
    await menuContrast(page, 'light amber ' + style);
  }
  assert.strictEqual(sheens.size, 3);
  const light = await read();
  const screenshot = await wrapper.screenshot({ style: '.search-motto { visibility: hidden; }' });
  const gradient = await page.evaluate(async png => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + png;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const sample = y => {
      const [r, g, b] = ctx.getImageData(img.width / 2, y, 1, 1).data;
      return window.__willowColor.rgbToOklch({ r, g, b });
    };
    return { delta: Math.abs(sample(6).l - sample(img.height - 7).l), chroma: sample(img.height / 2).c };
  }, screenshot.toString('base64'));
  assert(gradient.delta < 0.08 && gradient.chroma < 0.075, 'heavy amber reflection ' + JSON.stringify(gradient));

  // Inspect startup CSS before main.js can resample the decoded image.
  async function firstFrame(colorScheme, legacy = false) {
    const tab = await page.context().newPage();
    try {
      await tab.emulateMedia({ colorScheme });
      if (legacy) await tab.addInitScript(() => {
        const key = 'wallpaper-startup-appearance';
        const old = JSON.parse(localStorage.getItem(key));
        delete old.colorScheme;
        delete old.alternateGlass;
        localStorage.setItem(key, JSON.stringify(old));
      });
      await tab.route('**/js/main.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
      await tab.goto(page.url());
      return await tab.locator('.search-input-wrapper').evaluate(el => {
        const bar = getComputedStyle(el, '::before');
        return {
          bg: bar.backgroundColor, sheen: bar.backgroundImage, filter: bar.backdropFilter,
          motto: getComputedStyle(el.querySelector('.search-motto')).color,
        };
      });
    } finally {
      await tab.close();
    }
  }
  const barOnly = ({ bg, sheen, filter, motto }) => ({ bg, sheen, filter, motto });
  const waitSaved = scheme => page.waitForFunction(value =>
    JSON.parse(localStorage.getItem('wallpaper-startup-appearance'))?.colorScheme === value, scheme);
  await waitSaved('light');
  const earlyDark = await firstFrame('dark');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html[data-color-scheme="dark"]');
  const dark = await read();
  assert.deepStrictEqual(earlyDark, barOnly(dark), 'light to dark first frame');
  assert(dark.filter.includes('saturate(1.68)') && dark.menuFilter.includes('saturate(1.68)'));
  assert.notStrictEqual(dark.bg, light.bg);
  assert.notStrictEqual(dark.menu, light.menu);
  await waitSaved('dark');
  assert.deepStrictEqual(await firstFrame('light'), barOnly(light), 'dark to light first frame');
  assert.notStrictEqual((await firstFrame('light', true)).bg, dark.bg, 'upgrades must discard stale glass');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForSelector('html[data-color-scheme="light"]');
  assert.deepStrictEqual(await read(), light, 'system theme did not restore light wallpaper glass');
  await waitSaved('light');
  await page.reload({ waitUntil: 'networkidle' });
  await openSearchMenu(page);
  assert.deepStrictEqual(await read(), light, 'reloaded glass should match the live theme');
  await page.keyboard.press('Escape');
  // Render the real attribution element over the same controlled amber pixels.
  await page.evaluate(() => {
    document.querySelector('#wallpaper-attribution').hidden = false;
    document.querySelector('#wallpaper-attribution-text').textContent = 'Bing · Amber evening';
  });
  const link = '#wallpaper-attribution-link';
  assert((await controlContrast(page, link)).ratio >= 4.5, 'amber attribution contrast');
  await page.hover(link);
  assert((await controlContrast(page, link + ':hover')).ratio >= 4.5, 'amber attribution hover contrast');
  await page.mouse.move(0, 0);
  await searchScene(page, 'white');
  assert((await read()).filter.includes('saturate(1.68)'), 'dark ink should retain the original frost');
}

async function checkContrastComplianceRegressions(page) {
  await prepareWallpaperSuggestions(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.evaluate(() => {
    window.__theme.set('dark');
    window.__willowPreferences.write('overlayStrength', 0);
    window.__willowPreferences.write('readabilityStrength', 100);
  });
  await page.waitForSelector('html[data-color-scheme="dark"]');

  // 1. Static Dark switches (off & on) must meet 3:1.
  await openSettings(page);
  await page.click('#settings-tab-clock');
  const darkOffToggle = '#clock-seconds-toggle:not(:checked)';
  await page.locator(darkOffToggle).scrollIntoViewIfNeeded();
  const [offCard, offKnob, offTrack] = await sampleRow(page, darkOffToggle, [-6, 12, 34], 12);
  const darkOffKnobR = contrastRatio(offKnob, offTrack);
  const darkOffTrackR = contrastRatio(offTrack, offCard);
  assert(darkOffKnobR >= 3, `dark static off switch knob/track ${darkOffKnobR.toFixed(2)}`);
  assert(darkOffTrackR >= 3, `dark static off switch track/card ${darkOffTrackR.toFixed(2)}`);
  await page.click('#clock-seconds-toggle');
  await page.waitForSelector('#clock-seconds-toggle:checked');
  const [onCard, onTrack, onKnob] = await sampleRow(page, '#clock-seconds-toggle:checked', [-6, 12, 34], 12);
  const darkOnKnobR = contrastRatio(onKnob, onTrack);
  const darkOnTrackR = contrastRatio(onTrack, onCard);
  assert(darkOnKnobR >= 3, `dark static on switch knob/track ${darkOnKnobR.toFixed(2)}`);
  assert(darkOnTrackR >= 3, `dark static on switch track/card ${darkOnTrackR.toFixed(2)}`);
  await page.click('#clock-seconds-toggle');
  await page.click('#settings-close');
  await page.waitForSelector('#settings-panel', { state: 'hidden' });

  // Reflections affect the final color of the small motto text.
  await searchScene(page, 'dark', 'motto-reflection');
  for (const style of ['classic', 'crystal', 'minimal']) {
    await page.evaluate(value => window.__willowPreferences.write('searchGlassStyle', value), style);
    await page.waitForFunction(value => document.documentElement.dataset.searchGlass === value, style);
    const motto = await controlContrast(page, '#search-motto');
    assert(motto.ratio >= 4.5, style + ' wallpaper motto ' + motto.ratio);
  }

  // A narrow patch must not disappear in a percentile over the full search bar.
  await page.evaluate(() => window.__willowPreferences.write('enableSuggestions', false));
  const input = '#search-input';
  await page.fill(input, 'WillowTab contrast check across the entire search field');
  const field = await page.locator(input).boundingBox();
  const submit = '#search-submit .search-control-visual';
  const submitBox = await page.locator(submit).boundingBox();
  const engine = '#engine-toggle .search-control-visual';
  const engineBox = await page.locator(engine).boundingBox();
  for (const [id, selector, box, width, base] of [
    ['shadow', input, field, 88, 255],
    ['highlight', input, field, 60, 0],
    ['submit', submit, submitBox, 130, 0],
    ['engine', engine, engineBox, 130, 0],
  ]) {
    const png = encodePng(1280, 800, (x, y) => {
      const patch = Math.abs(x - box.x - box.width / 2) < width / 2 && Math.abs(y - box.y - box.height / 2) < 95;
      const v = patch ? 255 - base : base;
      return [v, v, v, 255];
    });
    await page.evaluate(async asset => {
      await window.__wallpaperAssets.addWallpaper(asset, null, true);
      document.dispatchEvent(new Event('visibilitychange'));
    }, { id, data: 'data:image/png;base64,' + png.toString('base64') });
    await page.waitForFunction(key => JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}').key?.startsWith(key + '|'), id);
    await page.waitForSelector('.wallpaper-image.is-ready');
    await page.waitForSelector('.has-suggestions', { state: 'detached' });
    const idle = await controlContrast(page, selector);
    assert(idle.ratio >= (selector === input ? 4.5 : 3), id + ' idle ' + idle.ratio);
    if (selector !== input) {
      await page.hover(selector);
      const hover = await controlContrast(page, selector);
      assert(hover.ratio >= 3, id + ' hover ' + hover.ratio);
      await page.mouse.move(0, 0);
    }
  }

  // Use cached Bing records so normal layout and cross-tab library updates run.
  const [recentBingKey1, recentBingKey2, recentBingKey3] = makeLocalDateKeys(3);
  await page.evaluate(() => window.__willowPreferences.write('bingEnabled', true));
  const link = '#wallpaper-attribution-link';
  async function setBingScene(dateKey, title, visible, pixel) {
    const png = encodePng(1280, 800, (x, y) => {
      const v = pixel(x, y);
      return [v, v, v, 255];
    });
    await page.evaluate(async ({ dateKey, title, visible, data }) => {
      const assets = window.__wallpaperAssets;
      const id = 'bing:' + dateKey;
      await assets.upsertOnlineWallpapers([{ id, dateKey, title }], { syncDate: dateKey });
      await assets.setOnlineWallpaperAsset(id, { data, thumbnail: data });
      await assets.setBingConfig({
        bingEnabled: true, bingSwitchMode: 'fixed', wallpaperSource: 'bing', bgMode: 'wallpaper',
        activeBingDateKey: dateKey, showWallpaperAttribution: visible,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, { dateKey, title, visible, data: 'data:image/png;base64,' + png.toString('base64') });
    await page.waitForFunction(key => JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}').key?.startsWith('bing:' + key + '|'), dateKey);
    await page.waitForSelector('.wallpaper-image.is-ready');
  }
  await setBingScene(recentBingKey1, 'Bing Wallpaper Photo', true, (x, y) => {
    if (x >= 1020 && y >= 710) return 210;
    return x > 290 && x < 1000 && y >= 350 && y <= 510 ? 255 : 0;
  });
  const barContrast = await controlContrast(page, input);
  assert(barContrast.ratio >= 4.5, 'bright-patch search bar ' + barContrast.ratio);
  const attrContrast = await controlContrast(page, link);
  assert(attrContrast.ratio >= 4.5, 'bright-corner attribution ' + attrContrast.ratio);
  await page.hover(link);
  assert((await controlContrast(page, link + ':hover')).ratio >= 4.5, 'attribution hover');
  await page.mouse.move(0, 0);
  await page.keyboard.press('Tab');
  await page.focus(link);
  assert((await controlContrast(page, link + ':focus-visible')).ratio >= 4.5, 'attribution focus');

  await setBingScene(recentBingKey2, 'Bing Wallpaper Photo Day in the mountains with a very long caption and credits for the photographer',
    false, (x, y) => x >= 720 && x < 1020 && y >= 710 ? 255 : 0);
  await page.waitForSelector(link, { state: 'hidden' });
  const other = await page.context().newPage();
  try {
    await other.addInitScript(() => {
      window.chrome ||= {};
      window.chrome.permissions = { async contains() { return true; } };
    });
    await other.goto(page.url(), { waitUntil: 'networkidle' });
    await other.evaluate(() => window.__wallpaperAssets.setBingConfig({ showWallpaperAttribution: true }));
    await page.bringToFront();
    await page.waitForSelector(link);
    assert((await controlContrast(page, link)).ratio >= 4.5, 'newly visible long attribution');
  } finally {
    await other.close();
  }

  // 3. Double focus ring on wallpaper search controls.
  await page.fill('#search-input', '');
  await page.focus('#search-input');
  await page.keyboard.press('Tab');
  const submitRing = await page.evaluate(() => {
    const el = document.activeElement;
    const visual = el?.querySelector('.search-control-visual') || el;
    const css = getComputedStyle(visual);
    return { id: el?.id, outlineStyle: css.outlineStyle, outline: css.outlineWidth, shadow: css.boxShadow };
  });
  assert(submitRing.id === 'search-submit' && submitRing.outlineStyle === 'solid' && submitRing.outline === '2px' && submitRing.shadow.includes('rgb(19, 35, 54)'),
    'wallpaper search submit must render double focus ring: ' + JSON.stringify(submitRing));

  // 4. Review follow-up regressions: classic sheen upper band, light-surface clear slot, stacked seconds, and cross-theme snapshot hygiene.
  async function boxMinContrast(selector, insetX = 2, insetY = 2) {
    const info = await page.locator(selector).first().evaluate((el, { ix, iy }) => {
      const css = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      let op = 1;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) op *= Number(getComputedStyle(cur).opacity);
      const isSvg = el.tagName.toLowerCase() === 'svg' || el.namespaceURI === 'http://www.w3.org/2000/svg';
      return {
        x: Math.max(0, Math.floor(r.left + ix)),
        y: Math.max(0, Math.floor(r.top + iy)),
        w: Math.max(1, Math.floor(r.width - ix * 2)),
        h: Math.max(1, Math.floor(r.height - iy * 2)),
        color: css.color,
        op,
        isSvg,
      };
    }, { ix: insetX, iy: insetY });
    const hideCss = info.isSvg
      ? `${selector} { visibility: hidden !important; }`
      : `${selector}, ${selector} * { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }`;
    const shot = await page.screenshot({ clip: { x: info.x, y: info.y, width: info.w, height: info.h }, style: hideCss });
    return page.evaluate(async ({ src, colorStr, op }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, img.width, img.height).data;
      const fgRaw = window.__willowWallpaperColor.normalizeColor(colorStr);
      const a = fgRaw.a * op;
      let min = Infinity;
      for (let i = 0; i < data.length; i += 4) {
        const bg = { r: data[i], g: data[i + 1], b: data[i + 2] };
        const fg = { r: fgRaw.r * a + bg.r * (1 - a), g: fgRaw.g * a + bg.g * (1 - a), b: fgRaw.b * a + bg.b * (1 - a) };
        min = Math.min(min, window.__willowColor.contrast(fg, bg));
      }
      return min;
    }, { src: shot.toString('base64'), colorStr: info.color, op: info.op });
  }

  // 4a. Classic dark-theme glass reflection over white corner attribution & white-patch submit button.
  await page.evaluate(() => window.__willowPreferences.write('searchGlassStyle', 'classic'));
  await page.waitForFunction(() => document.documentElement.dataset.searchGlass === 'classic');
  await setBingScene(recentBingKey3, 'Classic Glass Corner Attribution', true, (x, y) => (x >= 960 && y >= 710 ? 255 : 0));
  const classicAttrMin = await boxMinContrast('#wallpaper-attribution-text', 2, 1);
  assert(classicAttrMin >= 4.5, 'classic dark attribution top sheen ' + classicAttrMin.toFixed(2));
  const altSnapUndefined = await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || 'null');
    const alt = raw ? window.__wallpaperAssets.getStartupAppearance(raw.key, 'light') : null;
    return alt ? Object.entries(alt.vars || {}).filter(([, v]) => v === undefined).map(([k]) => k) : ['missing'];
  });
  assert.deepStrictEqual(altSnapUndefined, [], 'cross-theme startup appearance must not contain undefined values');

  const classicSubmitPng = encodePng(1280, 800, (x, y) => {
    const hit = Math.abs(x - submitBox.x - submitBox.width / 2) < 65 && Math.abs(y - submitBox.y - submitBox.height / 2) < 95;
    const v = hit ? 255 : 0;
    return [v, v, v, 255];
  });
  await page.evaluate(async (asset) => {
    await window.__wallpaperAssets.addWallpaper(asset, null, true);
    document.dispatchEvent(new Event('visibilitychange'));
  }, { id: 'classic-submit-sheen', data: 'data:image/png;base64,' + classicSubmitPng.toString('base64') });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}').key?.startsWith('classic-submit-sheen|'));
  await page.waitForSelector('.wallpaper-image.is-ready');
  const classicSubmitMin = await boxMinContrast('#search-submit svg', 2, 2);
  assert(classicSubmitMin >= 3, 'classic dark submit top sheen ' + classicSubmitMin.toFixed(2));
  await page.evaluate(() => window.__willowPreferences.write('searchGlassStyle', 'minimal'));
  await page.waitForFunction(() => document.documentElement.dataset.searchGlass === 'minimal');

  // 4b. Light-surface wallpaper with narrow 40px dark patch isolated behind the clear button.
  await page.fill(input, 'x');
  const clearSlotBox = await page.locator('#search-clear-btn').boundingBox();
  await page.fill(input, '');
  const clearLightPng = encodePng(1280, 800, (x, y) => {
    const hit = Math.abs(x - clearSlotBox.x - clearSlotBox.width / 2) < 20 && Math.abs(y - clearSlotBox.y - clearSlotBox.height / 2) < 70;
    const v = hit ? 0 : 255;
    return [v, v, v, 255];
  });
  await page.evaluate(async (asset) => {
    await window.__wallpaperAssets.addWallpaper(asset, null, true);
    document.dispatchEvent(new Event('visibilitychange'));
  }, { id: 'clear-slot-light', data: 'data:image/png;base64,' + clearLightPng.toString('base64') });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}').key?.startsWith('clear-slot-light|'));
  await page.waitForSelector('.wallpaper-image.is-ready');
  await page.fill(input, 'x');
  const clearLightMin = await boxMinContrast('#search-clear-btn svg', 1, 1);
  assert(clearLightMin >= 3, 'light-surface narrow dark clear slot ' + clearLightMin.toFixed(2));
  await page.fill(input, '');

  // 4c. Stacked clock with seconds must stay inside the clock protection scrim and meet 4.5:1 over white.
  const stackedWhitePng = encodePng(1280, 800, (x, y) => {
    const hit = x >= 240 && x <= 1040 && y >= 40 && y <= 360;
    const v = hit ? 255 : 0;
    return [v, v, v, 255];
  });
  await page.evaluate(async (asset) => {
    window.__willowPreferences.write('clockStyle', 'stacked');
    window.__willowPreferences.write('clockFormat', '12h');
    window.__willowPreferences.write('showSeconds', true);
    await window.__wallpaperAssets.addWallpaper(asset, null, true);
    document.dispatchEvent(new Event('visibilitychange'));
  }, { id: 'stacked-seconds-white', data: 'data:image/png;base64,' + stackedWhitePng.toString('base64') });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('wallpaper-startup-appearance') || '{}').key?.startsWith('stacked-seconds-white|'));
  await page.waitForSelector('.clock-stacked-seconds');
  await page.waitForTimeout(120);
  const stackedInside = await page.evaluate(() => {
    const stage = document.getElementById('clock-stage').getBoundingClientRect();
    const sec = document.querySelector('.clock-stacked-seconds').getBoundingClientRect();
    return sec.left >= stage.left - 1 && sec.right <= stage.right + 1;
  });
  assert.strictEqual(stackedInside, true, 'stacked seconds must remain inside #clock-stage protection bounds');
  const stackedSecMin = await boxMinContrast('.clock-stacked-seconds', 2, 2);
  assert(stackedSecMin >= 4.5, 'stacked seconds over white clock patch ' + stackedSecMin.toFixed(2));
  await page.evaluate(() => {
    window.__willowPreferences.write('clockStyle', 'sans');
    window.__willowPreferences.write('clockFormat', '24h');
    window.__willowPreferences.write('showSeconds', false);
  });

  // 5. Smoked Dark placeholder contrast over white wallpaper & persistence after reload.
  await searchScene(page, 'fresh-snow', 'smoked-placeholder');
  await openSettings(page);
  await page.click('#settings-tab-general');
  const titleInput = page.locator('#tab-title-input');
  await titleInput.scrollIntoViewIfNeeded();
  const ph = parseRgb(await titleInput.evaluate(el => getComputedStyle(el, '::placeholder').color));
  const [bg] = await sampleRow(page, '#tab-title-input', [175, 180], 12);
  const placeholderRatio = contrastRatio(compositeOver(ph, bg), bg);
  assert(placeholderRatio >= 4.5, 'Smoked Dark placeholder ' + placeholderRatio);
  await page.click('#settings-close');
  await page.waitForSelector('#settings-panel', { state: 'hidden' });

  // 6. Persistence after reload for readability/theme state.
  await page.reload({ waitUntil: 'networkidle' });
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.colorScheme), 'dark');
  console.log('#contrast-compliance regressions passed',
    'bar', barContrast.ratio.toFixed(2), 'attr', attrContrast.ratio.toFixed(2),
    'classicAttr', classicAttrMin.toFixed(2), 'clearLight', clearLightMin.toFixed(2),
    'stackedSec', stackedSecMin.toFixed(2),
    'darkOffSwitch', darkOffKnobR.toFixed(2) + '/' + darkOffTrackR.toFixed(2));
}

async function checkFollowup(browser, baseUrl, errors) {
  for (const variant of ['newtab.html', 'chrome-store/newtab.html']) {
    async function runIsolated(check) {
      const context = await setupContext(browser);
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        page.on('pageerror', (err) => errors.push(`#17 ${variant}: ${err.message}`));
        await page.goto(`${baseUrl}/${variant}`, { waitUntil: 'networkidle' });
        await check(page, errors);
      } finally {
        await context.close();
      }
    }
    await runIsolated(async (page) => {
      if (variant === 'newtab.html') await checkSuggestionRefresh(page);
      await checkFollowupLayout(page);
      await checkOverlayReadability(page);
    });
    await runIsolated(checkSearchGlass);
    await runIsolated(checkWallpaperSuggestionsAndClock);
    await runIsolated(checkLightWallpaperGlass);
    await runIsolated(checkWallpaperInteractionContrast);
    await runIsolated(checkWallpaperPanels);
    await runIsolated(checkContrastComplianceRegressions);
  }
}

async function main() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await launchBrowser();
  const errors = [];

  try {
    await checkClockReview(browser, baseUrl, errors);
    await checkFollowup(browser, baseUrl, errors);

    // 0. Browser-aware Non-skippable Onboarding (Chrome 2 steps vs Edge 1 step) with 5s read lock & Replay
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
      hasSkipBtn: document.getElementById('onboarding-skip') !== null,
      hasOpenSettingsBtn: document.getElementById('onboarding-open-settings') !== null,
      prevHidden: document.getElementById('onboarding-prev').hidden,
      nextDisabled: document.getElementById('onboarding-next').disabled,
      nextText: document.getElementById('onboarding-next').textContent.trim(),
      visualHidden: document.getElementById('onboarding-visual').hidden,
      hasFooterMock: !!document.querySelector('#onboarding-visual .onboarding-footer-mock .onboarding-menu-item'),
    }));
    assert(step1State.badge.endsWith('1/2'), `Chrome onboarding step 1 badge mismatch: ${step1State.badge}`);
    assert.strictEqual(step1State.spotlight, false, 'Chrome footer step 1 must not spotlight engine toggle');
    assert.strictEqual(step1State.hasSkipBtn, false, 'Skip button must be removed from onboarding');
    assert.strictEqual(step1State.hasOpenSettingsBtn, false, 'Shortcut Open Settings button must be removed from onboarding');
    assert.strictEqual(step1State.prevHidden, true);
    assert.strictEqual(step1State.nextDisabled, true, 'Step 1 Next button must be locked during initial 5s period');
    assert.match(step1State.nextText, /\(\d+s\)/, `Locked Next button must display countdown, got "${step1State.nextText}"`);
    assert.strictEqual(step1State.visualHidden, false);
    assert.strictEqual(step1State.hasFooterMock, true, 'Chrome step 1 must show footer removal mock diagram');
    await maybeScreenshot(chromeOnboardPage, 'aero-onboarding-chrome.png');

    // Non-skippable onboarding must ignore Escape, backdrop clicks, Alt+, and early clicks during 5s lock
    await chromeOnboardPage.keyboard.press('Escape');
    await chromeOnboardPage.keyboard.press('Alt+,');
    await chromeOnboardPage.mouse.click(20, 20);
    await chromeOnboardPage.waitForTimeout(120);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), false, 'Onboarding must stay open after Escape/backdrop/Alt+,');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('settings-panel').hidden), true, 'Alt+, must not open Settings on Chrome footer step');

    // Wait for genuine 5s read lock on step 1 to expire, then advance to step 2
    await chromeOnboardPage.waitForFunction(() => !document.getElementById('onboarding-next').disabled, { timeout: 7500 });
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-next').textContent.trim()), '下一步');
    await chromeOnboardPage.click('#onboarding-next');
    await chromeOnboardPage.waitForTimeout(180);

    // Step 2 (practice step) must also enforce 5s read lock before allowing engine toggle or Alt+,
    const step2LockedState = await chromeOnboardPage.evaluate(() => ({
      badge: document.getElementById('onboarding-step-badge').textContent.trim(),
      spotlight: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'),
      spotlightLocked: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'),
      ariaDisabled: document.getElementById('engine-toggle').getAttribute('aria-disabled'),
      hintLocked: document.getElementById('onboarding-action-hint').dataset.locked,
      hintText: document.getElementById('onboarding-action-hint').textContent.trim(),
      nextHidden: document.getElementById('onboarding-next').hidden,
      prevHidden: document.getElementById('onboarding-prev').hidden,
    }));
    assert(step2LockedState.badge.endsWith('2/2'), `Chrome onboarding step 2 badge mismatch: ${step2LockedState.badge}`);
    assert.strictEqual(step2LockedState.spotlight, true);
    assert.strictEqual(step2LockedState.spotlightLocked, true, 'Practice step must lock #engine-toggle during 5s period');
    assert.strictEqual(step2LockedState.ariaDisabled, 'true');
    assert.strictEqual(step2LockedState.hintLocked, 'true');
    assert.match(step2LockedState.hintText, /\d+/, `Locked practice hint must show countdown, got "${step2LockedState.hintText}"`);
    assert.strictEqual(step2LockedState.nextHidden, true);
    assert.strictEqual(step2LockedState.prevHidden, false);

    // Early click on #engine-toggle and Alt+, must be blocked while 5s lock is active
    await chromeOnboardPage.click('#engine-toggle', { force: true });
    await chromeOnboardPage.keyboard.press('Alt+,');
    await chromeOnboardPage.waitForTimeout(150);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('engine-dropdown').classList.contains('visible')), false, 'Locked #engine-toggle must not open dropdown during 5s period');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('settings-panel').hidden), true, 'Alt+, must not bypass 5s practice lock');

    // Wait for genuine 5s read lock on step 2 to expire
    await chromeOnboardPage.waitForFunction(
      () => !document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'),
      { timeout: 7500 },
    );
    await chromeOnboardPage.waitForTimeout(120);

    const step2UnlockedState = await chromeOnboardPage.evaluate(() => {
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
        actionHintHidden: hintEl.hidden,
        actionHintLocked: hintEl.dataset.locked,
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
    assert(step2UnlockedState.badge.endsWith('2/2'), `Chrome onboarding step 2 badge mismatch: ${step2UnlockedState.badge}`);
    assert.strictEqual(step2UnlockedState.spotlight, true, 'Practice step 2 must spotlight #engine-toggle');
    assert.strictEqual(step2UnlockedState.toggleShadow, 'none', 'Spotlight ring must not sit on unshifted outer #engine-toggle');
    assert(step2UnlockedState.visualShadow && step2UnlockedState.visualShadow !== 'none', 'Spotlight ring must render on .search-control-visual');
    assert(
      step2UnlockedState.spotlightCenterDeltaX <= 0.5 && step2UnlockedState.spotlightCenterDeltaY <= 0.5,
      `Spotlight circle must be concentric with engine SVG (dx=${step2UnlockedState.spotlightCenterDeltaX}, dy=${step2UnlockedState.spotlightCenterDeltaY})`,
    );
    assert.strictEqual(step2UnlockedState.descHasShortcut, false, 'Onboarding description must not duplicate Alt + , from practice hint');
    assert(step2UnlockedState.kbdText.includes('Alt') && step2UnlockedState.kbdRectsCount === 1, `Onboarding shortcut kbd must stay on a single line (text=${step2UnlockedState.kbdText}, rects=${step2UnlockedState.kbdRectsCount})`);
    assert(step2UnlockedState.titleSize >= 18 && step2UnlockedState.descSize >= 15 && step2UnlockedState.hintSize >= 14.5, `Onboarding typography too small: ${JSON.stringify(step2UnlockedState)}`);
    assert.strictEqual(step2UnlockedState.visualHidden, true);
    assert.strictEqual(step2UnlockedState.nextHidden, true, 'Practice step must hide Next button');
    assert.strictEqual(step2UnlockedState.actionHintHidden, false, 'Practice step must display action hint');
    assert.strictEqual(step2UnlockedState.actionHintLocked, 'false');
    assert.strictEqual(step2UnlockedState.engineHitIsSelfOrChild, true, `Practice step #engine-toggle must be clickable above backdrop, hit: ${step2UnlockedState.engineHitId}`);
    assert.strictEqual(step2UnlockedState.timeHitIsBackdrop, true, 'Practice step clock must remain behind #onboarding-backdrop');
    assert.strictEqual(step2UnlockedState.inputHitIsBackdrop, true, 'Practice step search input must remain behind #onboarding-backdrop');

    // Before completing, completion flag must still be null
    assert.strictEqual(await chromeOnboardPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), null);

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
      const spotlightEl = document.querySelector('#engine-dropdown .engine-dropdown-settings.onboarding-menu-spotlight');
      const parseRgb = (str) => {
        const s = String(str || '');
        const m = s.match(/[\d.]+/g);
        if (!m) return [0, 0, 0];
        const vals = m.slice(0, 3).map(Number);
        return s.startsWith('color(') ? vals.map((v) => v * 255) : vals;
      };
      const lum = ([r, g, b]) => [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      }).reduce((acc, c, i) => acc + c * [0.2126, 0.7152, 0.0722][i], 0);
      const contrastOf = (el) => {
        const cs = getComputedStyle(el);
        const l1 = lum(parseRgb(cs.color));
        const l2 = lum(parseRgb(cs.backgroundColor));
        return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
      };
      const html = document.documentElement;
      const body = document.body;
      const prevScheme = html.getAttribute('data-color-scheme');
      const prevHasWall = body.classList.contains('has-wallpaper');
      const prevSearchTone = body.getAttribute('data-wallpaper-search-tone');
      const prevTransition = spotlightEl ? spotlightEl.style.transition : '';
      if (spotlightEl) spotlightEl.style.transition = 'none';
      const readContrast = () => {
        if (!spotlightEl) return 0;
        void spotlightEl.offsetWidth;
        return contrastOf(spotlightEl);
      };
      const lightContrast = readContrast();
      html.setAttribute('data-color-scheme', 'dark');
      const darkContrast = readContrast();
      body.classList.add('has-wallpaper');
      body.setAttribute('data-wallpaper-search-tone', 'light');
      const wallDarkContrast = readContrast();
      html.setAttribute('data-color-scheme', 'light');
      body.setAttribute('data-wallpaper-search-tone', 'dark');
      const wallLightContrast = readContrast();
      if (prevScheme !== null) html.setAttribute('data-color-scheme', prevScheme);
      if (!prevHasWall) body.classList.remove('has-wallpaper');
      if (prevSearchTone === null) body.removeAttribute('data-wallpaper-search-tone');
      else body.setAttribute('data-wallpaper-search-tone', prevSearchTone);
      if (spotlightEl) {
        void spotlightEl.offsetWidth;
        spotlightEl.style.transition = prevTransition;
      }
      return {
        cardHidden: document.getElementById('onboarding-card').hidden,
        settingsHighlighted: Boolean(spotlightEl),
        overlaps,
        contrasts: { lightContrast, darkContrast, wallDarkContrast, wallLightContrast },
      };
    });
    assert.strictEqual(menuSpotlightState.cardHidden, false, 'Onboarding card remains visible until Settings opens');
    assert.strictEqual(menuSpotlightState.settingsHighlighted, true, 'Settings menu item must be spotlighted during practice');
    assert.strictEqual(menuSpotlightState.overlaps, false, 'Onboarding card must dodge #engine-dropdown without overlapping');
    for (const [mode, ratio] of Object.entries(menuSpotlightState.contrasts)) {
      assert(ratio >= 4.5, `Onboarding settings spotlight ${mode} contrast must be >= 4.5, got ${ratio}`);
    }

    // Clicking Settings item in dropdown opens Settings and permanently completes onboarding
    await chromeOnboardPage.click('#engine-dropdown .engine-dropdown-settings');
    await chromeOnboardPage.waitForSelector('#settings-panel.is-open');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), '1');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);

    await chromeOnboardPage.reload({ waitUntil: 'networkidle' });
    await chromeOnboardPage.waitForTimeout(150);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);

    // Replay mode from Settings also stays non-skippable (no Skip button, ignores Escape, enforces 5s lock)
    await openSettings(chromeOnboardPage);
    await chromeOnboardPage.click('#settings-tab-general');
    await chromeOnboardPage.click('#onboarding-replay-btn');
    await chromeOnboardPage.waitForSelector('#onboarding-card:not([hidden])');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('settings-panel').hidden), true);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-skip')), null, 'Replay mode must not reintroduce Skip button');
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-next').disabled), true, 'Replay mode must enforce 5s lock');
    await chromeOnboardPage.keyboard.press('Escape');
    await chromeOnboardPage.waitForTimeout(120);
    assert.strictEqual(await chromeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), false, 'Replay onboarding must ignore Escape');
    await chromeOnboardCtx.close();

    // Edge single-page onboarding (1 step with genuine 5s read lock)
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
    const edgeStep1 = await edgeOnboardPage.evaluate(() => ({
      badge: document.getElementById('onboarding-step-badge').textContent.trim(),
      visualHidden: document.getElementById('onboarding-visual').hidden,
      actionsHidden: document.getElementById('onboarding-actions').hidden,
      spotlight: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'),
      spotlightLocked: document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'),
      hintLocked: document.getElementById('onboarding-action-hint').dataset.locked,
    }));
    assert.strictEqual(edgeStep1.badge, '新手引导', `Edge single-page badge must be "新手引导", got ${edgeStep1.badge}`);
    assert.strictEqual(edgeStep1.visualHidden, true, 'Edge single-page onboarding must skip Chrome footer diagram');
    assert.strictEqual(edgeStep1.actionsHidden, true, 'Edge single-page onboarding must hide empty actions bar');
    assert.strictEqual(edgeStep1.spotlight, true);
    assert.strictEqual(edgeStep1.spotlightLocked, true);
    assert.strictEqual(edgeStep1.hintLocked, 'true');

    // Alt+, blocked during 5s lock, succeeds once unlocked
    await edgeOnboardPage.keyboard.press('Alt+,');
    await edgeOnboardPage.waitForTimeout(150);
    assert.strictEqual(await edgeOnboardPage.evaluate(() => document.getElementById('settings-panel').hidden), true, 'Edge Alt+, must be blocked during 5s lock');

    await edgeOnboardPage.waitForFunction(
      () => !document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'),
      { timeout: 7500 },
    );
    await edgeOnboardPage.keyboard.press('Alt+,');
    await edgeOnboardPage.waitForSelector('#settings-panel.is-open');
    assert.strictEqual(await edgeOnboardPage.evaluate(() => document.getElementById('onboarding-card').hidden), true);
    assert.strictEqual(await edgeOnboardPage.evaluate(() => localStorage.getItem('willowtab-onboarding-v1')), '1');
    await edgeOnboardCtx.close();

    // 0b. Chrome Web Store English default engine name regression (P1-1)
    const chromeEnCtx = await setupContext(browser, {
      colorScheme: 'light',
      locale: 'en-US',
      skipOnboarding: true,
    });
    const chromeEnPage = await chromeEnCtx.newPage();
    chromeEnPage.on('pageerror', (err) => errors.push(`chrome-en pageerror: ${err.message}`));
    chromeEnPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`chrome-en console.error: ${msg.text()}`);
    });
    await chromeEnPage.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'networkidle' });
    const chromeEnToggleLabel = await chromeEnPage.getAttribute('#engine-toggle', 'aria-label');
    assert(
      chromeEnToggleLabel && chromeEnToggleLabel.includes('Browser Default') && !chromeEnToggleLabel.includes('浏览器默认'),
      `Chrome Store English #engine-toggle aria-label must use Browser Default, got "${chromeEnToggleLabel}"`,
    );
    await chromeEnPage.click('#engine-toggle');
    await chromeEnPage.waitForSelector('#engine-dropdown.visible');
    const firstEngineName = await chromeEnPage.locator('#engine-dropdown .engine-dropdown-name').first().textContent();
    assert.strictEqual(firstEngineName.trim(), 'Browser Default', `Chrome Store English default engine menu label mismatch: "${firstEngineName}"`);
    await chromeEnCtx.close();

    // 0c. Onboarding Chrome step 1 BFCache round-trip unlock & two-tab completion sync (P1-3)
    const bfcacheCtx = await setupContext(browser, {
      colorScheme: 'light',
      locale: 'zh-CN',
      skipOnboarding: false,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    const bfcachePage = await bfcacheCtx.newPage();
    bfcachePage.on('pageerror', (err) => errors.push(`onboarding-bfcache pageerror: ${err.message}`));
    bfcachePage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`onboarding-bfcache console.error: ${msg.text()}`);
    });
    await bfcachePage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await bfcachePage.waitForSelector('#onboarding-card:not([hidden])');
    assert.strictEqual(await bfcachePage.evaluate(() => document.getElementById('onboarding-next').disabled), true, 'Step 1 must start locked before BFCache round-trip');
    // Simulate BFCache freeze (pagehide) followed by resume (pageshow persisted=true) during 5s lock
    await bfcachePage.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    await bfcachePage.waitForTimeout(400);
    assert.strictEqual(await bfcachePage.evaluate(() => document.getElementById('onboarding-next').disabled), true, 'Locked button stays disabled while frozen');
    await bfcachePage.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await bfcachePage.waitForFunction(() => !document.getElementById('onboarding-next').disabled, { timeout: 7500 });
    assert.strictEqual(await bfcachePage.evaluate(() => document.getElementById('onboarding-next').textContent.trim()), '下一步');

    // Also verify actual navigation away and history back on a fresh locked step 1 recovers cleanly
    const navBackPage = await bfcacheCtx.newPage();
    navBackPage.on('pageerror', (err) => errors.push(`onboarding-navback pageerror: ${err.message}`));
    await navBackPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await navBackPage.waitForSelector('#onboarding-card:not([hidden])');
    await navBackPage.goto(`${baseUrl}/privacy-policy.html`, { waitUntil: 'networkidle' });
    await navBackPage.goBack({ waitUntil: 'load' });
    await navBackPage.waitForSelector('#onboarding-card:not([hidden])');
    await navBackPage.waitForFunction(() => !document.getElementById('onboarding-next').disabled, { timeout: 7500 });
    await bfcacheCtx.close();

    // Two-tab sync: completing onboarding in tab B automatically closes tab A's overlay & clears inert
    const syncCtx = await setupContext(browser, {
      colorScheme: 'light',
      locale: 'zh-CN',
      skipOnboarding: false,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    });
    const syncTabA = await syncCtx.newPage();
    const syncTabB = await syncCtx.newPage();
    for (const p of [syncTabA, syncTabB]) {
      p.on('pageerror', (err) => errors.push(`onboarding-sync pageerror: ${err.message}`));
      p.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`onboarding-sync console.error: ${msg.text()}`);
      });
    }
    await syncTabA.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await syncTabB.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await syncTabA.waitForSelector('#onboarding-card:not([hidden])');
    await syncTabB.waitForSelector('#onboarding-card:not([hidden])');
    assert.strictEqual(await syncTabA.evaluate(() => document.getElementById('search-input').inert), true, 'Tab A main canvas region must be inert while onboarding is active');

    // Complete onboarding in Tab B via genuine 5s unlock + Alt+,
    await syncTabB.waitForFunction(
      () => !document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'),
      { timeout: 7500 },
    );
    await syncTabB.keyboard.press('Alt+,');
    await syncTabB.waitForSelector('#settings-panel.is-open');

    // Tab A must automatically close onboarding and restore full interactivity
    await syncTabA.waitForFunction(() => document.getElementById('onboarding-card').hidden === true, { timeout: 3000 });
    const tabAAfterSync = await syncTabA.evaluate(() => ({
      cardHidden: document.getElementById('onboarding-card').hidden,
      backdropHidden: document.getElementById('onboarding-backdrop').hidden,
      stageInert: Boolean(document.getElementById('newtab-stage')?.inert),
      inputInert: Boolean(document.getElementById('search-input')?.inert),
      clockInert: Boolean(document.querySelector('.clock-section')?.inert),
      ariaModal: document.getElementById('onboarding-card').getAttribute('aria-modal'),
    }));
    assert.deepStrictEqual(tabAAfterSync, {
      cardHidden: true,
      backdropHidden: true,
      stageInert: false,
      inputInert: false,
      clockInert: false,
      ariaModal: 'false',
    }, `Tab A failed to sync onboarding close: ${JSON.stringify(tabAAfterSync)}`);
    await syncCtx.close();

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
      hasGreeting: document.getElementById('greeting') !== null,
      hasSubtitleOptions: document.getElementById('clock-subtitle-mode-options') !== null,
    }));
    assert.strictEqual(defaultsState.scheme, 'light');
    assert.strictEqual(defaultsState.palette, 'sky-aero');
    assert.strictEqual(defaultsState.searchGlass, 'minimal');
    assert.strictEqual(defaultsState.hasGreeting, false, '#greeting clock subtitle element must be removed');
    assert.strictEqual(defaultsState.hasSubtitleOptions, false, '#clock-subtitle-mode-options must be removed');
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

    // Phase 2: Default clock style (sans), shadow (20), 9 styles, 12h + seconds live tick, Escape restore, reload persistence
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.clockStyle), 'sans', 'Default clock style must be sans');
    await openSettings(page);
    assert.strictEqual(await page.evaluate(() => document.getElementById('shadow-slider').getAttribute('aria-valuetext')), '20', 'Default shadow strength must be 20');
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
        analogNumCount: document.querySelectorAll('#clock-stage .clock-analog-num').length,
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
      assert.strictEqual(state.analogNumCount, style === 'analog' ? 12 : 0);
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

    // Phase 2: Custom search motto persistence, CJK/Latin style, typing hides motto
    await openSettings(page);
    await page.click('#settings-tab-clock');
    await page.waitForSelector('#settings-pane-clock:not([hidden])');
    const previewDims = await page.evaluate(() => {
      const analogSvg = document.querySelector('.clock-style-preview--analog svg').getBoundingClientRect();
      const swissSvg = document.querySelector('.clock-style-preview--swiss svg').getBoundingClientRect();
      return {
        analogW: analogSvg.width,
        analogH: analogSvg.height,
        swissW: swissSvg.width,
        swissH: swissSvg.height,
      };
    });
    assert(
      Math.abs(previewDims.analogW - previewDims.swissW) <= 0.5
      && Math.abs(previewDims.analogH - previewDims.swissH) <= 0.5,
      `Analog and Swiss preview dials must share identical size (${JSON.stringify(previewDims)})`,
    );

    // Search motto now lives under General -> Search
    await page.click('#settings-tab-general');
    await page.waitForSelector('#settings-pane-general:not([hidden])');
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
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').textContent), 'Stay curious.');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), false);

    await page.fill('#search-input', 'abc');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), true);
    await page.fill('#search-input', '');
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), false);

    await openSettings(page);
    await page.click('#settings-tab-general');
    await page.waitForSelector('#settings-pane-general:not([hidden])');
    await page.click('#search-motto-mode-options [data-motto-mode="none"]');
    await page.click('#settings-close');
    await page.waitForTimeout(320);
    await page.reload({ waitUntil: 'networkidle' });
    assert.strictEqual(await page.evaluate(() => document.getElementById('search-motto').hidden), true);

    // Restore defaults for clean baseline checks below
    await page.evaluate(() => {
      window.__willowPreferences.write('clockStyle', 'mono');
      window.__willowPreferences.write('clockFormat', '24h');
      window.__willowPreferences.write('showSeconds', false);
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
    await page.waitForSelector('#wallpaper-mode-hint-row:not([hidden])');

    // Switch #mode-toggle & verify wallpaper mode with 0 wallpapers shows hint + one-click jump to Wallpaper tab
    assert.strictEqual(await page.evaluate(() => document.getElementById('wallpaper-mode-hint-row').hidden), false);
    assert.strictEqual(
      await page.evaluate(() => document.querySelector('#mode-toggle [data-mode="wallpaper"]').getAttribute('aria-describedby')),
      'wallpaper-mode-hint',
    );

    await page.click('#go-to-wallpaper-btn');
    await page.waitForSelector('#settings-pane-wallpaper:not([hidden])');
    await page.click('#wallpaper-library-tab');
    await page.setInputFiles('#wallpaper-photo-input', [
      { name: 'split.png', mimeType: 'image/png', buffer: splitPng },
      { name: 'tall.png', mimeType: 'image/png', buffer: tallPng },
    ]);
    await page.waitForSelector('.wallpaper-thumb[data-id]');
    assert.strictEqual(await page.locator('.wallpaper-thumb').count(), 2);

    // Check tall portrait wallpaper was compressed along its long edge (height <= 1920) and stored as native Blob
    const tallStoredHeight = await page.evaluate(async () => {
      const lib = await window.__wallpaperAssets.getLibrary();
      const tallItem = lib.wallpapers.find((w) => w.name === 'tall.png');
      const full = await window.__wallpaperAssets.get(tallItem.id);
      const thumb = await window.__wallpaperAssets.getThumbnail(tallItem.id);
      const isBlob = full.data instanceof Blob;
      const thumbIsBlob = thumb instanceof Blob;
      const src = isBlob ? URL.createObjectURL(full.data) : full.data;
      const img = new Image();
      img.src = src;
      try {
        await img.decode();
        return { w: img.naturalWidth, h: img.naturalHeight, isBlob, thumbIsBlob };
      } finally {
        if (isBlob) URL.revokeObjectURL(src);
      }
    });
    assert.strictEqual(tallStoredHeight.isBlob, true, 'Imported wallpaper must be stored as native Blob in IndexedDB');
    assert.strictEqual(tallStoredHeight.thumbIsBlob, true, 'Imported wallpaper thumbnail must be stored as native Blob in IndexedDB');
    assert(tallStoredHeight.h <= 1920, `Tall wallpaper should scale along long edge <= 1920, got ${tallStoredHeight.h}px`);

    // Verify Phase 4 Blob Object URL crossfade revocation & legacy data:image/... backward compatibility
    await page.evaluate(() => {
      window.__phase4RevokedUrls = [];
      const origRevoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = (url) => {
        window.__phase4RevokedUrls.push(String(url));
        return origRevoke(url);
      };
    });
    await page.locator('.wallpaper-thumb', { hasText: 'tall' }).locator('.wallpaper-thumb-main').click();
    await page.waitForFunction(() => {
      const img = document.querySelector('.wallpaper-image.is-ready');
      return img && !img.classList.contains('is-entering') && /^blob:/i.test(img.src) && img.naturalWidth > 0;
    }, { timeout: 4000 });
    await page.locator('.wallpaper-thumb', { hasText: 'split' }).locator('.wallpaper-thumb-main').click();
    await page.waitForFunction(() => {
      const imgs = document.querySelectorAll('.wallpaper-image');
      return imgs.length === 1 && imgs[0].classList.contains('is-ready') && !imgs[0].classList.contains('is-entering')
        && /^blob:/i.test(imgs[0].src) && imgs[0].naturalWidth > 0;
    }, { timeout: 4000 });
    const blobLifecycleState = await page.evaluate(() => {
      const activeSrc = document.querySelector('.wallpaper-image.is-ready')?.src || '';
      const startupPreviewData = localStorage.getItem('wallpaper-startup-preview-data') || '';
      const revoked = window.__phase4RevokedUrls || [];
      return {
        activeSrc,
        activeWasRevoked: revoked.includes(activeSrc),
        revokedCount: revoked.length,
        startupPreviewIsDataUrl: startupPreviewData.startsWith('data:image/'),
      };
    });
    assert(blobLifecycleState.revokedCount >= 1, `Switching Blob wallpapers must revoke previous Object URL(s), got ${JSON.stringify(blobLifecycleState)}`);
    assert.strictEqual(blobLifecycleState.activeWasRevoked, false, 'Active wallpaper Object URL must not be prematurely revoked');
    assert.strictEqual(blobLifecycleState.startupPreviewIsDataUrl, true, '<head> startup preview in localStorage must remain lightweight Data URL');

    // Inject a legacy data:image/png record directly into IndexedDB and verify seamless fallback rendering
    await page.evaluate(async (pngB64) => {
      const legacyDataUrl = `data:image/png;base64,${pngB64}`;
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('willowtab-assets', 3);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['wallpapers', 'thumbnails', 'library'], 'readwrite');
        const wallId = 'legacy-phase4-wall';
        tx.objectStore('wallpapers').put({
          id: wallId,
          name: 'legacy-b64.png',
          sourcePath: 'legacy-b64.png',
          brightness: 0.4,
          complexity: 0.2,
          createdAt: Date.now(),
          data: legacyDataUrl,
        });
        tx.objectStore('thumbnails').put(legacyDataUrl, wallId);
        const libReq = tx.objectStore('library').get('state');
        libReq.onsuccess = () => {
          const st = libReq.result;
          st.wallpapers.push({
            id: wallId,
            name: 'legacy-b64.png',
            sourcePath: 'legacy-b64.png',
            brightness: 0.4,
            complexity: 0.2,
            createdAt: Date.now(),
          });
          st.revision += 1;
          tx.objectStore('library').put(st, 'state');
        };
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      await window.__wallpaperAssets.activate('legacy-phase4-wall');
      document.dispatchEvent(new Event('visibilitychange'));
    }, splitPng.toString('base64'));
    await page.waitForFunction(() => {
      const img = document.querySelector('.wallpaper-image.is-ready');
      return img && img.dataset.wallpaperId === 'legacy-phase4-wall'
        && img.src.startsWith('data:image/') && img.naturalWidth > 0;
    }, { timeout: 4000 });
    // Remove synthetic legacy record so subsequent tests see the exact 2 expected wallpapers (split + tall)
    await page.evaluate(async () => {
      await window.__wallpaperAssets.removeWallpapers(['legacy-phase4-wall']);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => document.querySelectorAll('.wallpaper-thumb[data-id]').length === 2, { timeout: 4000 });

    // Verify gallery thumbnail strips file extension from visible name while keeping raw filename in title, and per-source rotation labels have clean zh spacing
    const galleryNameCheck = await page.evaluate(() => {
      const names = Array.from(document.querySelectorAll('.wallpaper-thumb .wallpaper-thumb-name')).map((el) => el.textContent.trim());
      const titles = Array.from(document.querySelectorAll('.wallpaper-thumb .wallpaper-thumb-main')).map((el) => el.title);
      const switchModeLabels = Array.from(document.querySelectorAll('#local-switch-mode-options .theme-option')).map((el) => el.textContent.trim());
      const rotationLabels = Array.from(document.querySelectorAll('#local-rotation-interval-options .theme-option')).map((el) => el.textContent.trim());
      return { names, titles, switchModeLabels, rotationLabels };
    });
    assert(galleryNameCheck.names.includes('split') && !galleryNameCheck.names.includes('split.png'), `Gallery card must hide .png extension: ${JSON.stringify(galleryNameCheck.names)}`);
    assert(galleryNameCheck.titles.includes('split.png'), `Gallery card title should preserve raw filename: ${JSON.stringify(galleryNameCheck.titles)}`);
    assert.deepStrictEqual(galleryNameCheck.switchModeLabels, ['固定壁纸', '定时轮播']);
    assert.deepStrictEqual(galleryNameCheck.rotationLabels, ['30 分钟', '1 小时', '2 小时', '24 小时']);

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
    assert.strictEqual(enabledDangerColor, 'rgb(219, 121, 115)', `Enabled danger button must apply calibrated dark danger red, got ${enabledDangerColor}`);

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

    // Check aria-valuetext on overlay & readability sliders (default 5% / 100%) & unified wallpaper flip card contrast
    await page.click('#wallpaper-preferences-tab');
    const overlayVal = await page.evaluate(() => document.getElementById('overlay-slider').getAttribute('aria-valuetext'));
    assert.strictEqual(overlayVal, '5%');
    const readabilityDefaults = await page.evaluate(() => ({
      value: document.getElementById('readability-slider')?.value,
      ariaValuetext: document.getElementById('readability-slider')?.getAttribute('aria-valuetext'),
      labelText: document.getElementById('readability-value')?.textContent?.trim(),
    }));
    assert.deepStrictEqual(readabilityDefaults, { value: '100', ariaValuetext: '100%', labelText: '100%' });
    assert.strictEqual(await page.evaluate(() => document.getElementById('wallpaper-readability-toggle')), null);
    assert.strictEqual(await page.evaluate(() => document.getElementById('wallpaper-surface-mode-options')), null);

    await page.evaluate(() => window.__willowPreferences.write('clockStyle', 'flip'));
    await page.waitForTimeout(250);
    const lightWallFlip = await page.evaluate(() => {
      const card = document.querySelector('#clock-stage .clock-flip-card');
      return {
        bg: getComputedStyle(card).backgroundColor,
        fg: getComputedStyle(card).color,
        timeTone: document.body.dataset.wallpaperTimeTone,
        searchTone: document.body.dataset.wallpaperSearchTone,
      };
    });
    assert.strictEqual(lightWallFlip.timeTone, lightWallFlip.searchTone, 'Wallpaper clock and search tone must remain unified');
    if (lightWallFlip.timeTone === 'dark') {
      assert.strictEqual(lightWallFlip.bg, 'rgba(248, 252, 255, 0.38)');
      assert.strictEqual(lightWallFlip.fg, 'rgb(19, 35, 54)');
    } else {
      const flipRgb = parseRgb(lightWallFlip.bg);
      assert(
        flipRgb && flipRgb.r === 18 && flipRgb.g === 30 && flipRgb.b === 46 && flipRgb.a >= 0.22 && flipRgb.a <= 0.60,
        `Wallpaper light-ink flip card must use dark glass (dynamically boosted over bright top half), got ${lightWallFlip.bg}`,
      );
      assert.strictEqual(lightWallFlip.fg, 'rgb(244, 248, 252)');
    }

    await page.evaluate(() => window.__willowPreferences.write('clockStyle', 'sans'));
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

    // Verify canvas serif & mono fonts isolate UI chrome yet apply identically across search input, motto & suggestions
    const panelFontBefore = await page.evaluate(() => getComputedStyle(document.getElementById('settings-panel')).fontFamily);
    await page.click('#font-options [data-font="serif"]');
    await page.fill('#search-input', 'hi');
    await page.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    const fontIsolation = await page.evaluate(() => ({
      dataFont: document.documentElement.dataset.font,
      previewTexts: Array.from(document.querySelectorAll('#font-options .font-preview')).map((el) => el.textContent.trim()),
      bodyFont: getComputedStyle(document.body).fontFamily,
      panelFont: getComputedStyle(document.getElementById('settings-panel')).fontFamily,
      mottoFont: getComputedStyle(document.getElementById('search-motto')).fontFamily,
      inputFont: getComputedStyle(document.getElementById('search-input')).fontFamily,
      suggestFont: getComputedStyle(document.querySelector('#suggestions-dropdown .suggest-item')).fontFamily,
    }));
    assert.strictEqual(fontIsolation.dataFont, 'serif', 'html[data-font] must sync to serif');
    assert(fontIsolation.previewTexts.every((txt) => txt.includes('永')), `Chinese font previews must include CJK sample, got ${JSON.stringify(fontIsolation.previewTexts)}`);
    assert.strictEqual(fontIsolation.panelFont, panelFontBefore, 'UI chrome font must stay isolated from canvas serif font');
    assert(fontIsolation.bodyFont.includes('Cambria') || fontIsolation.bodyFont.includes('Georgia'), `Expected canvas body serif stack, got ${fontIsolation.bodyFont}`);
    assert(fontIsolation.inputFont.includes('PingFang SC') && fontIsolation.inputFont.includes('Noto Sans SC') && fontIsolation.inputFont.includes('Microsoft YaHei'), `Serif canvas font must pair Georgia with universal CJK sans fallbacks, got ${fontIsolation.inputFont}`);
    assert(!/PingFang UI SC|Noto Serif SC|SimSun|NSimSun|FangSong|STSong|STZhongsong/.test(fontIsolation.inputFont), `Serif canvas font must exclude non-standard or thin Songti fallbacks, got ${fontIsolation.inputFont}`);
    assert.strictEqual(
      fontIsolation.mottoFont,
      fontIsolation.inputFont,
      `Search motto must share canvas font with search input (${fontIsolation.inputFont} vs ${fontIsolation.mottoFont})`,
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
      inputFont: getComputedStyle(document.getElementById('search-input')).fontFamily,
    }));
    assert.strictEqual(monoFontState.dataFont, 'mono', 'html[data-font] must sync to mono');
    assert(monoFontState.inputFont.includes('Noto Sans SC') && monoFontState.inputFont.includes('Microsoft YaHei'), `Mono font must fall back to modern CJK sans, got ${monoFontState.inputFont}`);
    assert(!/SimSun|NSimSun|FangSong/.test(monoFontState.inputFont), `Mono font must not fall back to SimSun/NSimSun, got ${monoFontState.inputFont}`);
    await page.click('#font-options [data-font="system"]');

    // Verify embedded About card, in-product Privacy Policy link, and ARIA menu/listbox bindings (Phase 3)
    await page.click('#settings-tab-general');
    await page.waitForSelector('#settings-pane-general:not([hidden]) #settings-about-card.about-card');
    await page.waitForFunction(() => {
      const toast = document.getElementById('toast-region');
      return Boolean(toast) && !toast.classList.contains('visible')
        && getComputedStyle(toast).visibility === 'hidden'
        && toast.textContent === '';
    }, { timeout: 6500 });
    const a11yAndPrivacy = await page.evaluate(() => {
      const link = document.getElementById('about-privacy-link');
      const toast = document.getElementById('toast-region');
      return {
        privacyHref: link?.getAttribute('href'),
        privacyTarget: link?.getAttribute('target'),
        privacyRel: link?.getAttribute('rel'),
        privacyText: link?.textContent?.trim(),
        engineDropdownLabelledBy: document.getElementById('engine-dropdown')?.getAttribute('aria-labelledby'),
        addMenuLabelledBy: document.getElementById('wallpaper-add-menu')?.getAttribute('aria-labelledby'),
        suggestionsLabel: document.getElementById('suggestions-dropdown')?.getAttribute('aria-label'),
        toastHiddenVisibility: toast ? getComputedStyle(toast).visibility : '',
        toastTextAfterHide: toast ? toast.textContent : '',
      };
    });
    assert.strictEqual(a11yAndPrivacy.privacyHref, 'privacy-policy.html');
    assert.strictEqual(a11yAndPrivacy.privacyTarget, '_blank');
    assert.strictEqual(a11yAndPrivacy.privacyRel, 'noopener');
    assert.ok(a11yAndPrivacy.privacyText, 'Privacy Policy link must have non-empty localized text');
    assert.strictEqual(a11yAndPrivacy.engineDropdownLabelledBy, 'engine-toggle');
    assert.strictEqual(a11yAndPrivacy.addMenuLabelledBy, 'wallpaper-add-btn');
    assert.ok(a11yAndPrivacy.suggestionsLabel, '#suggestions-dropdown must expose a non-empty aria-label');
    assert.strictEqual(a11yAndPrivacy.toastHiddenVisibility, 'hidden', 'Inactive .toast must compute visibility: hidden');
    assert.strictEqual(a11yAndPrivacy.toastTextAfterHide, '', 'Inactive .toast must clear residual text after fade-out');

    const [privacyPopup] = await Promise.all([
      context.waitForEvent('page'),
      page.click('#about-privacy-link'),
    ]);
    privacyPopup.on('pageerror', (err) => errors.push(`about-privacy popup pageerror: ${err.message}`));
    privacyPopup.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`about-privacy popup console.error: ${msg.text()}`);
    });
    await privacyPopup.waitForLoadState('networkidle');
    assert(privacyPopup.url().endsWith('/privacy-policy.html'), `Unexpected privacy policy popup URL: ${privacyPopup.url()}`);
    assert.ok((await privacyPopup.locator('h1').textContent())?.trim(), 'Privacy policy popup must render heading');
    await privacyPopup.close();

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
    await narrowPage.waitForSelector('#wallpaper-bing-panel:not([hidden])');
    await narrowPage.click('#wallpaper-library-tab');
    await narrowPage.waitForSelector('#wallpaper-library-panel:not([hidden])');
    const narrowEmptyClip = await narrowPage.evaluate(() => {
      const header = document.querySelector('.wallpaper-library-header');
      const emptyAdd = document.getElementById('wallpaper-empty-add-btn');
      const emptyFolder = document.getElementById('wallpaper-empty-folder-btn');
      const tabOverflow = Array.from(document.querySelectorAll('#wallpaper-tabs .wallpaper-tab')).some(
        (tab) => tab.scrollWidth > tab.clientWidth + 1,
      );
      return {
        headerHidden: header ? header.hidden : false,
        emptyAddClipped: emptyAdd ? emptyAdd.scrollWidth > emptyAdd.clientWidth + 1 : true,
        emptyFolderClipped: emptyFolder ? emptyFolder.scrollWidth > emptyFolder.clientWidth + 1 : true,
        tabOverflow,
      };
    });
    assert.strictEqual(narrowEmptyClip.headerHidden, true, 'Empty wallpaper library must hide .wallpaper-library-header to avoid duplicate buttons');
    assert.strictEqual(narrowEmptyClip.emptyAddClipped, false, '340px EN empty select-photos button clipped');
    assert.strictEqual(narrowEmptyClip.emptyFolderClipped, false, '340px EN empty select-folder button clipped');
    assert.strictEqual(narrowEmptyClip.tabOverflow, false, '340px EN wallpaper 3 tabs must not clip or overflow');

    await narrowPage.setInputFiles('#wallpaper-photo-input', [
      { name: 'narrow-check.png', mimeType: 'image/png', buffer: splitPng },
    ]);
    await narrowPage.waitForSelector('.wallpaper-thumb[data-id]');
    const narrowClip = await narrowPage.evaluate(() => {
      const header = document.querySelector('.wallpaper-library-header');
      const count = document.getElementById('wallpaper-library-count');
      const addBtn = document.getElementById('wallpaper-add-btn');
      const addSpan = document.getElementById('wallpaper-add-label');
      return {
        headerHidden: header ? header.hidden : true,
        countText: count.textContent,
        addText: addSpan.textContent,
        countClipped: count.scrollWidth > count.clientWidth + 1,
        addClipped: addSpan.scrollWidth > addBtn.clientWidth + 1,
      };
    });
    assert.strictEqual(narrowClip.headerHidden, false, 'Populated wallpaper library must show .wallpaper-library-header');
    assert.strictEqual(narrowClip.countClipped, false, `340px EN count clipped: "${narrowClip.countText}"`);
    assert.strictEqual(narrowClip.addClipped, false, `340px EN add button clipped: "${narrowClip.addText}"`);

    // Narrow 340px EN check for Clock pane + flip 12h + seconds
    await narrowPage.click('#settings-tab-clock');
    await narrowPage.waitForSelector('#settings-pane-clock:not([hidden])');
    await narrowPage.click('#clock-style-options [data-clock-style="flip"]');
    await narrowPage.click('#clock-format-options [data-clock-format="12h"]');
    await narrowPage.click('#clock-seconds-toggle');
    const narrowPanelOverflow = await narrowPage.evaluate(() => {
      const pane = document.getElementById('settings-pane-clock');
      return pane.scrollWidth > pane.clientWidth + 1;
    });
    assert.strictEqual(narrowPanelOverflow, false, '340px EN #settings-pane-clock must not overflow horizontally');
    await narrowPage.click('#settings-close');
    await narrowPage.waitForTimeout(320);
    const narrowClockFit = await narrowPage.evaluate(() => {
      const flipRect = document.querySelector('#clock-stage .clock-flip').getBoundingClientRect();
      return {
        scrollOverflow: document.documentElement.scrollWidth > window.innerWidth,
        flipFits: flipRect.left >= 0 && flipRect.right <= window.innerWidth,
      };
    });
    assert.strictEqual(narrowClockFit.scrollOverflow, false, '340px EN flip+seconds must not overflow horizontally');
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
      await targetContext.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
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
    const bingContext = await setupContext(browser, { colorScheme: 'light', locale: 'zh-CN', allowDefaultBing: true });
    await attachBingMockRoutes(bingContext, bingState);
    const bingPage = await bingContext.newPage();
    bingPage.on('pageerror', (err) => errors.push(`bing pageerror: ${err.message}`));
    bingPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`bing console.error: ${msg.text()}`);
    });

    // Generic build auto-starts Bing Daily Wallpaper on startup with attribution hidden by default
    await bingPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
    await bingPage.waitForFunction(
      () => document.body.classList.contains('has-wallpaper')
        && document.getElementById('wallpaper-attribution').hidden === true,
    );
    assert(bingState.requests.length > 0, 'Generic build must auto-sync Bing Daily Wallpaper on startup');

    await openSettings(bingPage);
    await bingPage.click('#settings-tab-wallpaper');
    await bingPage.waitForSelector('#wallpaper-bing-panel:not([hidden])');
    assert.strictEqual(await bingPage.evaluate(() => document.getElementById('bing-enable-btn')), null, 'Duplicate #bing-enable-btn must be removed');
    assert.strictEqual(await bingPage.evaluate(() => document.getElementById('bing-enable-toggle').checked), true, 'Generic Bing toggle must default to checked');
    assert.strictEqual(await bingPage.evaluate(() => document.getElementById('bing-attribution-toggle').checked), false, 'Wallpaper attribution must default to unchecked');

    await bingPage.waitForFunction(
      () => document.querySelectorAll('#bing-gallery .bing-thumb').length === 8
        && document.body.classList.contains('has-wallpaper')
        && document.getElementById('wallpaper-attribution').hidden === true,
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

    // Verify 0-local-wallpaper Bing timed rotation works end-to-end inside Bing panel (rotates activeBingDateKey & persists across reload)
    await bingPage.click('#wallpaper-bing-tab');
    await bingPage.waitForSelector('#wallpaper-bing-panel:not([hidden])');
    await bingPage.click('#bing-switch-mode-options [data-bing-switch-mode="timed"]');
    await bingPage.waitForSelector('#bing-timed-options:not([hidden])');
    await bingPage.click('#bing-rotation-interval-options [data-bing-rotation-interval="30m"]');
    await bingPage.waitForFunction(
      () => document.querySelector('#bing-rotation-interval-options [data-bing-rotation-interval="30m"]')?.classList.contains('active')
        && document.getElementById('bing-auto-replenish-toggle')?.checked === false,
    );
    const beforeRotateLib = await bingPage.evaluate(() => window.__wallpaperAssets.getLibrary());
    assert.strictEqual(beforeRotateLib.bingSwitchMode, 'timed');
    assert.strictEqual(beforeRotateLib.bingRotationInterval, '30m');
    assert.strictEqual(beforeRotateLib.bingAutoReplenish, false);
    const initialDateKey = beforeRotateLib.activeBingDateKey;
    const rotatedState = await bingPage.evaluate(async () => {
      const res = await window.__wallpaperAssets.rotateIfDue(Date.now() + 31 * 60 * 1000);
      return res.state;
    });
    assert.notStrictEqual(rotatedState.activeBingDateKey, initialDateKey, 'Bing sequence auto-rotation must advance activeBingDateKey');
    assert.strictEqual(rotatedState.bingSwitchMode, 'timed', 'Bing timed rotation config must stay active with 0 local wallpapers');
    assert.strictEqual(rotatedState.bingRotationInterval, '30m');
    await bingPage.click('#bing-switch-mode-options [data-bing-switch-mode="daily"]');
    // Enable attribution explicitly to verify Day 0 / Day 1 attribution links & refresh behavior, then toggle back off
    await bingPage.click('#bing-attribution-toggle');
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution').hidden === false);
    await bingPage.locator('#bing-gallery .bing-thumb').first().locator('.wallpaper-thumb-main').click();
    await bingPage.waitForFunction(() => document.getElementById('wallpaper-attribution-text').textContent.includes('Bing Mock Scene 0'));

    const day0Attr = await bingPage.evaluate(() => {
      const link = document.getElementById('wallpaper-attribution-link');
      const text = document.getElementById('wallpaper-attribution-text').textContent;
      return { rel: link.getAttribute('rel'), href: link.href, text };
    });
    assert.strictEqual(day0Attr.rel, 'noopener noreferrer');
    assert(/^https:\/\/(?:www|cn)\.bing\.com\/search\?q=BingScene0/.test(day0Attr.href), `Unexpected Bing attribution link: ${day0Attr.href}`);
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

    // Toggle attribution visibility back off, then re-enable to verify persistence across reload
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
    const csBingContext = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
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
        if (value) {
          granted.add('https://www.bing.com/*');
          granted.add('https://cn.bing.com/*');
        }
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
    await csBingPage.waitForSelector('#wallpaper-bing-panel:not([hidden])');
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
    await skyPage.click('#wallpaper-library-tab');
    await skyPage.setInputFiles('#wallpaper-photo-input', {
      name: 'blue-sky.png',
      mimeType: 'image/png',
      buffer: blueSkyPng,
    });
    await skyPage.waitForSelector('.wallpaper-thumb[data-id]');
    await skyPage.locator('.wallpaper-thumb[data-id]').first().locator('.wallpaper-thumb-main').click();
    await skyPage.waitForFunction(() => document.body.classList.contains('has-wallpaper'));

    await skyPage.click('#wallpaper-preferences-tab');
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

    await assertPanelTheme(skyPage, 'light');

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

    // Dark display mode auto-links wallpaper Settings panel to translucent smoked dark glass
    await skyPage.click('#settings-tab-appearance');
    await skyPage.click('#theme-options [data-theme="dark"]');
    await skyPage.waitForTimeout(320);
    await assertPanelTheme(skyPage, 'dark');
    await maybeScreenshot(skyPage, 'vista-split-preview-wallpaper-dark.png');

    await skyPage.click('#theme-options [data-theme="light"]');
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
      const activeItem = dd.querySelector('.engine-dropdown-item.active');
      const ddStyle = getComputedStyle(dd);
      const inputStyle = getComputedStyle(input);
      const itemStyle = getComputedStyle(activeItem);
      return {
        ddRadius: ddStyle.borderTopLeftRadius,
        inputRadius: inputStyle.borderTopLeftRadius,
        ddBg: ddStyle.backgroundColor,
        ddRadiusNum: parseFloat(ddStyle.borderTopLeftRadius),
        ddPadding: parseFloat(ddStyle.paddingTop),
        ddBorder: parseFloat(ddStyle.borderTopWidth),
        itemRadius: parseFloat(itemStyle.borderTopLeftRadius),
        itemHeight: activeItem.getBoundingClientRect().height,
      };
    });
    assert.strictEqual(
      dropdownHarmony.ddRadius,
      dropdownHarmony.inputRadius,
      `Engine dropdown radius (${dropdownHarmony.ddRadius}) must match search input (${dropdownHarmony.inputRadius})`,
    );
    const expectedItemRadius = dropdownHarmony.ddRadiusNum - dropdownHarmony.ddBorder - dropdownHarmony.ddPadding;
    assert(
      Math.abs(dropdownHarmony.itemRadius - expectedItemRadius) <= 0.5,
      `Active engine item radius (${dropdownHarmony.itemRadius}px) must stay concentric with outer menu (${expectedItemRadius}px)`,
    );
    assert(
      dropdownHarmony.itemRadius * 2 <= dropdownHarmony.itemHeight + 0.5,
      `Active engine item radius (${dropdownHarmony.itemRadius}px) must not be clamped by item height (${dropdownHarmony.itemHeight}px)`,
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
    await sandstonePage.click('#wallpaper-library-tab');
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
      searchTone: document.body.dataset.wallpaperSearchTone,
      panelTone: document.body.dataset.wallpaperPanelTone,
      timeColor: getComputedStyle(document.querySelector('.time-display')).color,
      timeShadow: getComputedStyle(document.documentElement).getPropertyValue('--text-shadow-time').trim(),
      engineColor: getComputedStyle(document.getElementById('engine-toggle')).color,
      submitColor: getComputedStyle(document.getElementById('search-submit')).color,
      inputColor: getComputedStyle(document.getElementById('search-input')).color,
    }));
    assert.strictEqual(snowState.timeTone, 'dark', 'High-key snow wallpaper must use dark time tone');
    assert.strictEqual(snowState.searchTone, 'dark', 'High-key snow wallpaper must keep search tone unified with clock');
    assert.strictEqual(snowState.panelTone, 'light', 'Light theme must keep the frost panel on high-key snow');
    assert(snowState.timeShadow.includes('255,255,255') && !snowState.timeShadow.includes('rgba(0,0,0'), `Dark ink snow clock must use white luminous halo instead of dark shadow, got ${snowState.timeShadow}`);
    assert(relativeLuminance(parseRgb(snowState.timeColor)) < 0.15, `Snow clock must use dark ink, got ${snowState.timeColor}`);
    assert(relativeLuminance(parseRgb(snowState.engineColor)) < 0.15, `Snow #engine-toggle must use dark ink, got ${snowState.engineColor}`);
    assert(relativeLuminance(parseRgb(snowState.submitColor)) < 0.15, `Snow #search-submit must use dark ink, got ${snowState.submitColor}`);
    assert(relativeLuminance(parseRgb(snowState.inputColor)) < 0.15, `Snow #search-input must use dark ink, got ${snowState.inputColor}`);
    await sandstonePage.evaluate(() => window.__willowPreferences.write('clockStyle', 'flip'));
    await sandstonePage.waitForTimeout(160);
    const snowFlip = await sandstonePage.evaluate(() => {
      const card = document.querySelector('#clock-stage .clock-flip-card');
      return { bg: getComputedStyle(card).backgroundColor, fg: getComputedStyle(card).color };
    });
    assert.strictEqual(snowFlip.bg, 'rgba(248, 252, 255, 0.38)', `High-key snow flip card must use light frost glass, got ${snowFlip.bg}`);
    assert.strictEqual(snowFlip.fg, 'rgb(19, 35, 54)', `High-key snow flip card must use dark ink, got ${snowFlip.fg}`);
    await sandstonePage.evaluate(() => window.__willowPreferences.write('clockStyle', 'sans'));
    await maybeScreenshot(sandstonePage, 'vista-snow-readability.png');

    // Mixed bright-snow + dark-subjects regression (penguin-style wallpaper at default 5% overlay must stay unified white polarity)
    const penguinMixedPng = encodePng(960, 600, (x, y, w, h) => {
      // Bright icy sky & snow with dark penguin silhouettes crossing center clock/search band
      const isDarkSubject = y >= h * 0.30 && y <= h * 0.72 && ((Math.floor(x / 68) % 2) === 0);
      if (isDarkSubject) return [36, 42, 52, 255];
      return [224, 232, 240, 255];
    });
    await openSettings(sandstonePage);
    await sandstonePage.click('#settings-tab-wallpaper');
    await sandstonePage.click('#wallpaper-library-tab');
    await sandstonePage.setInputFiles('#wallpaper-photo-input', {
      name: 'penguin-mixed.png',
      mimeType: 'image/png',
      buffer: penguinMixedPng,
    });
    await sandstonePage.waitForFunction(() => document.querySelectorAll('.wallpaper-thumb[data-id]').length >= 3);
    await sandstonePage.locator('.wallpaper-thumb[data-id]', { hasText: 'penguin-mixed' }).locator('.wallpaper-thumb-main').click();
    await sandstonePage.click('#settings-close');
    await sandstonePage.waitForTimeout(300);
    const penguinState = await sandstonePage.evaluate(() => ({
      timeTone: document.body.dataset.wallpaperTimeTone,
      searchTone: document.body.dataset.wallpaperSearchTone,
      timeColor: getComputedStyle(document.querySelector('.time-display')).color,
      engineColor: getComputedStyle(document.getElementById('engine-toggle')).color,
      submitColor: getComputedStyle(document.getElementById('search-submit')).color,
      inputColor: getComputedStyle(document.getElementById('search-input')).color,
    }));
    assert.strictEqual(penguinState.timeTone, 'light', 'Mixed snow/dark-subject wallpaper must prefer unified white clock');
    assert.strictEqual(penguinState.searchTone, 'light', 'Mixed snow/dark-subject wallpaper must lock search bar to unified white tone');
    assert(relativeLuminance(parseRgb(penguinState.timeColor)) > 0.70, `Mixed wallpaper clock must stay bright white, got ${penguinState.timeColor}`);
    assert(relativeLuminance(parseRgb(penguinState.engineColor)) > 0.70, `Mixed wallpaper engine icon must stay bright white, got ${penguinState.engineColor}`);
    assert(relativeLuminance(parseRgb(penguinState.submitColor)) > 0.70, `Mixed wallpaper submit icon must stay bright white, got ${penguinState.submitColor}`);
    assert(relativeLuminance(parseRgb(penguinState.inputColor)) > 0.70, `Mixed wallpaper input text must stay bright white, got ${penguinState.inputColor}`);

    // 11b. Readability protection slider continuous scaling (100% -> 50% -> 0%), zero-flash reload & snow/sandstone checks
    const readProtectionMetrics = () => sandstonePage.evaluate(() => {
      const rootStyle = getComputedStyle(document.documentElement);
      const timeStyle = getComputedStyle(document.querySelector('.time-display'));
      const stageAfter = getComputedStyle(document.getElementById('newtab-stage'), '::after');
      return {
        hasReadableClass: document.body.classList.contains('wallpaper-readable'),
        timeTone: document.body.dataset.wallpaperTimeTone,
        searchTone: document.body.dataset.wallpaperSearchTone,
        protectionBg: rootStyle.getPropertyValue('--wallpaper-protection-bg').trim(),
        readabilityScale: parseFloat(rootStyle.getPropertyValue('--wallpaper-readability-scale')),
        backdropBrightness: parseFloat(rootStyle.getPropertyValue('--wallpaper-search-backdrop-brightness')),
        inputBg: rootStyle.getPropertyValue('--wallpaper-input-bg').trim(),
        timeScrim: rootStyle.getPropertyValue('--wallpaper-time-scrim').trim(),
        timeShadow: timeStyle.textShadow,
        afterContent: stageAfter.content,
        sliderVal: document.getElementById('readability-slider')?.value,
        sliderText: document.getElementById('readability-value')?.textContent?.trim(),
        sliderAria: document.getElementById('readability-slider')?.getAttribute('aria-valuetext'),
        sliderProgress: document.getElementById('readability-slider')?.style.getPropertyValue('--range-progress').trim(),
      };
    });

    await openSettings(sandstonePage);
    await sandstonePage.click('#settings-tab-wallpaper');
    await sandstonePage.click('#wallpaper-library-tab');
    await sandstonePage.locator('.wallpaper-thumb[data-id]', { hasText: 'sandstone' }).locator('.wallpaper-thumb-main').click();
    await sandstonePage.click('#wallpaper-preferences-tab');
    await sandstonePage.waitForTimeout(240);
    await maybeScreenshot(sandstonePage, 'readability-settings-slider.png');

    const sand100 = await readProtectionMetrics();
    assert.strictEqual(sand100.hasReadableClass, true, 'Sandstone at 100% must have .wallpaper-readable');
    assert.strictEqual(sand100.sliderVal, '100');
    assert.strictEqual(sand100.sliderText, '100%');
    assert.strictEqual(sand100.sliderAria, '100%');
    assert.strictEqual(sand100.sliderProgress, '100.00%');
    assert.strictEqual(sand100.readabilityScale, 1);
    const sand100ProtAlpha = parseRgb(sand100.protectionBg)?.a ?? 0;
    assert(sand100ProtAlpha > 0.2, `Sandstone at 100% must apply radial protection (>0.2), got ${sand100.protectionBg}`);
    assert(sand100.backdropBrightness < 0.90, `Sandstone at 100% must dim search backdrop (<0.90), got ${sand100.backdropBrightness}`);

    await sandstonePage.locator('#readability-slider').fill('50');
    await sandstonePage.locator('#readability-slider').dispatchEvent('input');
    await sandstonePage.waitForTimeout(220);
    const sand50 = await readProtectionMetrics();
    const sand50ProtAlpha = parseRgb(sand50.protectionBg)?.a ?? 0;
    assert.strictEqual(sand50.hasReadableClass, true, 'Sandstone at 50% must keep .wallpaper-readable');
    assert.strictEqual(sand50.sliderText, '50%');
    assert.strictEqual(sand50.sliderAria, '50%');
    assert.strictEqual(sand50.sliderProgress, '50.00%');
    assert.strictEqual(sand50.readabilityScale, 0.5);
    assert(
      Math.abs(sand50ProtAlpha - sand100ProtAlpha * 0.5) <= 0.02,
      `Sandstone at 50% protection alpha (${sand50ProtAlpha}) should be ~half of 100% (${sand100ProtAlpha})`,
    );
    assert(
      sand50.backdropBrightness > sand100.backdropBrightness + 0.03 && sand50.backdropBrightness < 0.98,
      `Sandstone at 50% backdrop brightness (${sand50.backdropBrightness}) should lie halfway between ${sand100.backdropBrightness} and 1`,
    );

    await sandstonePage.locator('#readability-slider').fill('0');
    await sandstonePage.locator('#readability-slider').dispatchEvent('input');
    await sandstonePage.waitForTimeout(240);
    await sandstonePage.click('#settings-close');
    await sandstonePage.waitForTimeout(260);
    const sand0 = await readProtectionMetrics();
    assert.strictEqual(sand0.hasReadableClass, false, 'Sandstone at 0% must remove .wallpaper-readable');
    assert.strictEqual(sand0.readabilityScale, 0);
    assert.strictEqual(parseRgb(sand0.protectionBg)?.a, 0, `Sandstone at 0% must zero protection alpha, got ${sand0.protectionBg}`);
    assert.strictEqual(parseRgb(sand0.timeScrim || 'rgba(0,0,0,0)')?.a, 0, `Sandstone at 0% must zero local clock scrim, got ${sand0.timeScrim}`);
    assert.strictEqual(sand0.sliderProgress, '0.00%');
    assert.strictEqual(sand0.backdropBrightness, 1, `Sandstone at 0% must restore neutral backdrop brightness 1, got ${sand0.backdropBrightness}`);
    assert.strictEqual(sand0.afterContent, 'none', 'Sandstone at 0% must not render .newtab-stage::after');
    assert.strictEqual(sand0.timeTone, 'light', 'Sandstone at 0% must preserve automatic polarity');
    assert.strictEqual(sand0.searchTone, 'light', 'Sandstone at 0% must preserve search polarity');
    await maybeScreenshot(sandstonePage, 'readability-sandstone-0.png');

    // Expanded suggestions must stay high-contrast even when readability slider is 0%
    await sandstonePage.fill('#search-input', 'hi');
    await sandstonePage.waitForSelector('#suggestions-dropdown:not([hidden]) .suggest-item');
    await sandstonePage.waitForTimeout(220);
    const sand0SuggestContrast = await sandstonePage.evaluate(() => {
      const wrapBefore = getComputedStyle(document.querySelector('.search-input-wrapper'), '::before');
      const item = document.querySelector('#suggestions-dropdown .suggest-item');
      return { bg: wrapBefore.backgroundColor, fg: getComputedStyle(item).color };
    });
    const sand0SuggestBg = parseRgb(sand0SuggestContrast.bg);
    const sand0SuggestFg = parseRgb(sand0SuggestContrast.fg);
    assert(Math.abs(sand0SuggestBg.a - 0.605) < 0.005, `Expanded suggestions must keep 0.605 opacity at 0% readability, got ${sand0SuggestContrast.bg}`);
    const sand0SuggestRatio = contrastRatio(sand0SuggestFg, compositeOver(sand0SuggestBg, { r: 255, g: 255, b: 255 }));
    assert(
      sand0SuggestRatio >= 4.5,
      `Expanded suggestions must reach 4.5:1 over white at 0% readability, got ${sand0SuggestRatio.toFixed(3)}`,
    );
    await sandstonePage.fill('#search-input', '');
    await sandstonePage.keyboard.press('Escape');

    // Reload at 0% readability: verify zero-flash startup cache & persistence
    await sandstonePage.reload({ waitUntil: 'domcontentloaded' });
    const earlyReadability0 = await sandstonePage.evaluate(() => ({
      startupReadable: document.documentElement.dataset.startupWallpaperReadable ?? null,
      scale: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-readability-scale')),
      brightness: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-search-backdrop-brightness')),
    }));
    assert.strictEqual(earlyReadability0.startupReadable, null, 'First frame at 0% readability must not set data-startup-wallpaper-readable');
    assert.strictEqual(earlyReadability0.scale, 0, `First frame readability scale must be 0, got ${earlyReadability0.scale}`);
    assert.strictEqual(earlyReadability0.brightness, 1, `First frame backdrop brightness at 0% must be 1, got ${earlyReadability0.brightness}`);
    await sandstonePage.waitForLoadState('networkidle');
    await sandstonePage.waitForFunction(() => !document.documentElement.hasAttribute('data-startup-background'));
    await sandstonePage.waitForTimeout(160);
    const postReload0 = await readProtectionMetrics();
    assert.strictEqual(postReload0.hasReadableClass, false, 'Reloaded 0% readability must remain disabled');
    assert.strictEqual(postReload0.backdropBrightness, 1, 'Reloaded 0% readability must keep backdrop brightness 1');

    // Verify high-key snow wallpaper at 0% vs 100% (glass opacity & white halo scale smoothly while dark ink stays intact)
    await openSettings(sandstonePage);
    await sandstonePage.click('#settings-tab-wallpaper');
    await sandstonePage.click('#wallpaper-preferences-tab');
    assert.strictEqual(await sandstonePage.evaluate(() => document.getElementById('readability-slider').value), '0');
    assert.strictEqual(await sandstonePage.evaluate(() => document.getElementById('readability-value').textContent.trim()), '0%');
    await sandstonePage.click('#wallpaper-library-tab');
    await sandstonePage.locator('.wallpaper-thumb[data-id]', { hasText: 'snow' }).locator('.wallpaper-thumb-main').click();
    await sandstonePage.click('#settings-close');
    await sandstonePage.waitForFunction(() => document.body.dataset.wallpaperTimeTone === 'dark');
    await sandstonePage.waitForTimeout(220);
    const snow0 = await readProtectionMetrics();
    assert.strictEqual(snow0.hasReadableClass, false, 'Snow at 0% must remove .wallpaper-readable');
    assert.strictEqual(snow0.timeTone, 'dark', 'Snow at 0% must preserve automatic dark ink polarity');
    assert.strictEqual(snow0.backdropBrightness, 1, `Snow at 0% must reset backdrop brightness to 1, got ${snow0.backdropBrightness}`);
    assert(
      Math.abs((parseRgb(snow0.inputBg)?.a ?? 0) - 0.22) <= 0.01,
      `Snow at 0% must restore neutral translucent glass alpha 0.22, got ${snow0.inputBg}`,
    );
    assert.strictEqual(parseRgb(snow0.protectionBg)?.a, 0, `Snow at 0% must zero white radial mist, got ${snow0.protectionBg}`);
    await maybeScreenshot(sandstonePage, 'readability-snow-0.png');

    await openSettings(sandstonePage);
    await sandstonePage.click('#settings-tab-wallpaper');
    await sandstonePage.click('#wallpaper-preferences-tab');
    await sandstonePage.locator('#readability-slider').fill('100');
    await sandstonePage.locator('#readability-slider').dispatchEvent('input');
    await sandstonePage.click('#settings-close');
    await sandstonePage.waitForTimeout(240);
    const snow100 = await readProtectionMetrics();
    assert.strictEqual(snow100.hasReadableClass, true, 'Snow restored to 100% must re-enable .wallpaper-readable');
    assert(Math.abs(snow100.backdropBrightness - 1.04) <= 0.005, `Snow at 100% must restore 1.04 backdrop brightness, got ${snow100.backdropBrightness}`);
    assert((parseRgb(snow100.inputBg)?.a ?? 0) >= 0.24 && (parseRgb(snow100.inputBg)?.a ?? 0) <= 0.36, `Snow at 100% must stay sleek translucent frost glass without bloating naturally high-contrast ink, got ${snow100.inputBg}`);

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
            timeHidden: timeEl?.classList.contains('visually-hidden') || false,
            dateTime: timeEl?.dateTime || '',
            flipCards: document.querySelectorAll('#clock-stage .clock-flip-card').length,
            analogSvgs: document.querySelectorAll('#clock-stage .clock-analog-svg').length,
            analogNums: document.querySelectorAll('#clock-stage .clock-analog-num').length,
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
        } else if (startupClockCase.style === 'analog') {
          assert.strictEqual(preModule.analogSvgs, 1, 'Analog clock SVG must render before main.js');
          assert.strictEqual(preModule.analogNums, 12, 'Analog dial must render 12 geometric numerals before main.js');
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
          hasClockPending: document.documentElement.hasAttribute('data-clock-pending'),
        };
      }, startupClockCase.style);
      assert.strictEqual(postModule.sameDomNode, true, `initClock() must adopt pre-hydrated ${startupClockCase.style} DOM without rebuilding`);
      assert.strictEqual(postModule.hasClockPending, false);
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
      await sugPage.click('#wallpaper-library-tab');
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
    await darkLightPage.click('#wallpaper-library-tab');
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

    for (const surfaceMode of ['light', 'dark']) {
      await darkLightPage.evaluate((mode) => {
        window.__theme.set(mode);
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
          assert(surfaceRgb && Math.abs(surfaceRgb.a - 0.605) < 0.005, `${surfaceMode}/${glassStyle}: suggestion ::before alpha must be 0.605, got ${entry.surfaceBg}`);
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
    await p2Page.click('#wallpaper-library-tab');
    await p2Page.waitForSelector('#wallpaper-empty-add-btn');
    const emptyLibraryPolish = await p2Page.evaluate(() => {
      const header = document.querySelector('.wallpaper-library-header');
      const emptyAdd = document.getElementById('wallpaper-empty-add-btn');
      const emptyFolder = document.getElementById('wallpaper-empty-folder-btn');
      return {
        headerHidden: header ? header.hidden : false,
        emptyAddRadius: parseFloat(getComputedStyle(emptyAdd).borderTopLeftRadius),
        emptyFolderRadius: parseFloat(getComputedStyle(emptyFolder).borderTopLeftRadius),
      };
    });
    assert.strictEqual(emptyLibraryPolish.headerHidden, true, 'Empty wallpaper library must hide top toolbar header');
    assert(emptyLibraryPolish.emptyAddRadius >= 999 && emptyLibraryPolish.emptyFolderRadius >= 999,
      `Empty CTA buttons must use full pill radius, got ${JSON.stringify(emptyLibraryPolish)}`);
    await p2Page.click('#local-switch-mode-options [data-local-switch-mode="timed"]');
    await p2Page.waitForSelector('#local-timed-options:not([hidden])');
    await p2Page.waitForSelector('#local-rotation-status:not([hidden])');
    const rotPausedState = await p2Page.evaluate(() => {
      const btn = document.querySelector('#local-rotation-interval-options [data-local-rotation-interval="30m"]');
      btn.focus();
      return {
        focused: document.activeElement === btn,
        nativeDisabled: btn.disabled,
        hintText: document.getElementById('local-rotation-status').textContent.trim(),
      };
    });
    assert.strictEqual(rotPausedState.nativeDisabled, false, 'Paused local timed interval option must remain selectable to keep user preference');
    assert.strictEqual(rotPausedState.focused, true, 'Local timed interval option must remain keyboard focusable');
    assert(rotPausedState.hintText.length > 0, 'Local timed rotation status must explain why rotation is paused');
    await p2Page.click('#local-switch-mode-options [data-local-switch-mode="fixed"]');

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
    const populatedLibraryPolish = await p2Page.evaluate(() => {
      const header = document.querySelector('.wallpaper-library-header');
      const addBtn = document.getElementById('wallpaper-add-btn');
      const manageBtn = document.getElementById('wallpaper-select-mode-btn');
      return {
        headerHidden: header ? header.hidden : true,
        addRadius: parseFloat(getComputedStyle(addBtn).borderTopLeftRadius),
        manageRadius: parseFloat(getComputedStyle(manageBtn).borderTopLeftRadius),
      };
    });
    assert.strictEqual(populatedLibraryPolish.headerHidden, false, 'Non-empty wallpaper library must display toolbar header');
    assert(populatedLibraryPolish.addRadius >= 999 && populatedLibraryPolish.manageRadius >= 999,
      `Wallpaper toolbar buttons must match full pill radius, got ${JSON.stringify(populatedLibraryPolish)}`);

    // Verify Light Wallpaper unified card surfaces & Dark Morandi green switches (wallpaper + solid)
    await p2Page.click('#settings-tab-appearance');
    const lightWallAppearanceCardBg = await p2Page.$eval('#settings-pane-appearance .setting-card', (el) => getComputedStyle(el).backgroundColor);
    await p2Page.click('#settings-tab-clock');
    const lightWallSwitchCardBg = await p2Page.$eval('#settings-pane-clock .setting-card:has(.setting-switch)', (el) => getComputedStyle(el).backgroundColor);
    assert.strictEqual(lightWallSwitchCardBg, lightWallAppearanceCardBg,
      `Light wallpaper switch card (${lightWallSwitchCardBg}) must match regular card surface (${lightWallAppearanceCardBg})`);

    await p2Page.click('#clock-seconds-toggle');
    await p2Page.click('#settings-tab-appearance');
    await p2Page.click('#theme-options [data-theme="dark"]');
    await p2Page.click('#settings-tab-clock');
    const darkWallSwitch = await p2Page.$eval('#clock-seconds-toggle:checked', (el) => ({
      track: getComputedStyle(el).backgroundColor,
      knob: getComputedStyle(el, '::before').backgroundColor,
    }));
    const darkWallTrackRgb = parseRgb(darkWallSwitch.track);
    assert(darkWallTrackRgb && darkWallTrackRgb.g > darkWallTrackRgb.b && darkWallTrackRgb.g > darkWallTrackRgb.r,
      `Dark wallpaper checked switch must use Morandi green, got ${darkWallSwitch.track}`);
    assert(contrastRatio(parseRgb(darkWallSwitch.knob), darkWallTrackRgb) >= 3,
      `Dark wallpaper checked switch knob/track contrast below 3:1: ${JSON.stringify(darkWallSwitch)}`);

    await p2Page.click('#settings-tab-appearance');
    await p2Page.click('#mode-toggle [data-mode="color"]');
    await p2Page.click('#settings-tab-clock');
    const darkSolidSwitch = await p2Page.$eval('#clock-seconds-toggle:checked', (el) => ({
      track: getComputedStyle(el).backgroundColor,
      knob: getComputedStyle(el, '::before').backgroundColor,
    }));
    const darkSolidTrackRgb = parseRgb(darkSolidSwitch.track);
    assert(darkSolidTrackRgb && darkSolidTrackRgb.g > darkSolidTrackRgb.b && darkSolidTrackRgb.g > darkSolidTrackRgb.r,
      `Dark solid checked switch must use Morandi green, got ${darkSolidSwitch.track}`);
    assert(contrastRatio(parseRgb(darkSolidSwitch.knob), darkSolidTrackRgb) >= 3,
      `Dark solid checked switch knob/track contrast below 3:1: ${JSON.stringify(darkSolidSwitch)}`);

    // Restore light wallpaper state and verify deleting last wallpaper hides header & focuses empty CTA
    await p2Page.click('#clock-seconds-toggle');
    await p2Page.click('#settings-tab-appearance');
    await p2Page.click('#theme-options [data-theme="light"]');
    await p2Page.click('#mode-toggle [data-mode="wallpaper"]');
    await p2Page.click('#settings-tab-wallpaper');
    await p2Page.click('#wallpaper-library-tab');
    await p2Page.click('#wallpaper-select-mode-btn');
    await p2Page.click('.wallpaper-thumb-main');
    await p2Page.click('#wallpaper-delete-selected-btn');
    await p2Page.waitForSelector('#wallpaper-confirm-dialog.is-open');
    await p2Page.click('#wallpaper-confirm-submit');
    await p2Page.waitForSelector('#wallpaper-empty-add-btn');
    await p2Page.waitForTimeout(260);
    const emptiedState = await p2Page.evaluate(() => ({
      headerHidden: document.querySelector('.wallpaper-library-header')?.hidden ?? false,
      activeId: document.activeElement?.id || '',
    }));
    assert.strictEqual(emptiedState.headerHidden, true, 'Deleting last wallpaper must hide .wallpaper-library-header');
    assert.strictEqual(emptiedState.activeId, 'wallpaper-empty-add-btn',
      `Deleting last wallpaper must move focus to #wallpaper-empty-add-btn, got "${emptiedState.activeId}"`);

    // Re-drop the wallpaper so subsequent toast/large-screen checks run with the expected wallpaper
    await p2Page.evaluate((bytes) => {
      const panelEl = document.getElementById('wallpaper-library-panel');
      const file = new File([new Uint8Array(bytes)], 'dropped-wall.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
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
    const toastCenter = () => p2Page.$eval('#toast-region', (el) => {
      const box = el.getBoundingClientRect();
      return box.left + box.width / 2;
    });
    const beforeClose = await toastCenter();
    await p2Page.click('#settings-close');
    await p2Page.waitForTimeout(300);
    assert(Math.abs(await toastCenter() - beforeClose) < 1, '27: toast jumped after closing settings');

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
    await tintPage.click('#wallpaper-library-tab');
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
        await shortPage.clock.install();
        await shortPage.goto(`${baseUrl}/${variant.pagePath}`, { waitUntil: 'networkidle' });
        await shortPage.waitForSelector('#onboarding-card:not([hidden])');
        await shortPage.clock.fastForward(5200);
        await shortPage.waitForFunction(() => !document.getElementById('onboarding-next').disabled);
        await shortPage.click('#onboarding-next');
        await shortPage.waitForFunction(() => document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'));
        await shortPage.clock.fastForward(5200);
        await shortPage.waitForFunction(() => !document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'));
        await shortPage.clock.runFor(200);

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
        await shortPage.clock.runFor(200);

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
    // Issue #15: in a 44px list the leading divider must scroll out of the first row's way.
    await resizeSugPage.setViewportSize({ width: 800, height: 260 });
    await resizeSugPage.goto(`${baseUrl}/newtab.html`);
    await resizeSugPage.evaluate(() => {
      window.__willowPreferences.write('clockStyle', 'analog');
      window.__willowPreferences.write('clockFormat', '12h');
    });
    await resizeSugPage.fill('#search-input', 'resize');
    await resizeSugPage.waitForSelector('#suggestion-0');
    await resizeSugPage.keyboard.press('ArrowDown');
    await Promise.all([
      resizeSugPage.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      resizeSugPage.keyboard.press('Enter'),
    ]);
    assert.strictEqual(new URL(submittedResizeUrls.at(-1)).searchParams.get('q'), 'resize 1');
    await resizeSugCtx.close();

    for (const variant of ['newtab.html', 'chrome-store/newtab.html']) {
      const pasteCtx = await setupContext(browser, { viewport: { width: 320, height: 568 } });
      const pastePage = await pasteCtx.newPage();
      await pastePage.goto(`${baseUrl}/${variant}`);
      await pastePage.focus('#search-input');
      const url = 'https://example.org/'.padEnd(72, 'a') + '1234567890';
      await pastePage.keyboard.insertText(url);
      await pastePage.waitForSelector('.search-input-wrapper.has-value');
      await pastePage.waitForTimeout(250);
      const caret = await pastePage.$eval('#search-input', (input) => ({
        end: input.selectionEnd,
        remaining: input.scrollWidth - input.clientWidth - input.scrollLeft,
      }));
      assert.strictEqual(caret.end, url.length);
      assert(caret.remaining <= 2, `${variant}: pasted URL clipped by ${caret.remaining}px`);
      await pasteCtx.close();
    }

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
      await tabPage.clock.install();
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

      await verifyTabLoop(false, 'step1-locked');
      await tabPage.clock.fastForward(5200);
      await tabPage.waitForFunction(() => !document.getElementById('onboarding-next').disabled);
      await verifyTabLoop(false, 'step1-unlocked');
      await tabPage.click('#onboarding-next');
      await tabPage.waitForFunction(() => document.getElementById('engine-toggle').classList.contains('onboarding-spotlight'));
      await tabPage.clock.runFor(80);
      await verifyTabLoop(false, 'step2-locked');
      await tabPage.clock.fastForward(5200);
      await tabPage.waitForFunction(() => !document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'));
      await tabPage.clock.runFor(80);
      await verifyTabLoop(true, 'step2-unlocked-spotlight');

      // Complete via Alt+, -> open Settings -> close Settings -> verify no leftover inert and focus is valid
      await tabPage.keyboard.press('Alt+,');
      await tabPage.waitForSelector('#settings-panel.is-open');
      await tabPage.click('#settings-close');
      await tabPage.clock.runFor(350);
      const afterCompleteInert = await tabPage.evaluate(() => ({
        anyInert: Boolean(document.querySelector('[inert]')),
        inputDisabled: document.getElementById('search-input').inert,
        clockInert: document.querySelector('.clock-section').inert,
      }));
      assert.strictEqual(afterCompleteInert.anyInert, false, `${variant.label}: background inert must clear after onboarding completes`);

      // Replay mode: stays non-skippable (Escape does not close), then completes cleanly via Settings entry after 5s lock
      await openSettings(tabPage);
      await tabPage.click('#settings-tab-general');
      await tabPage.click('#onboarding-replay-btn');
      await tabPage.clock.runFor(350);
      await tabPage.waitForSelector('#onboarding-card:not([hidden])');
      await verifyTabLoop(false, 'replay-step1-locked');
      await tabPage.keyboard.press('Escape');
      await tabPage.clock.runFor(120);
      assert.strictEqual(await tabPage.evaluate(() => document.getElementById('onboarding-card').hidden), false, `${variant.label}: replay onboarding must not close on Escape`);
      await tabPage.clock.fastForward(5200);
      await tabPage.click('#onboarding-next');
      await tabPage.clock.fastForward(5200);
      await tabPage.waitForFunction(() => !document.getElementById('engine-toggle').classList.contains('onboarding-spotlight-locked'));
      await tabPage.keyboard.press('Alt+,');
      await tabPage.waitForSelector('#settings-panel.is-open');
      await tabPage.click('#settings-close');
      await tabPage.clock.runFor(350);
      const afterReplayComplete = await tabPage.evaluate(() => ({
        hidden: document.getElementById('onboarding-card').hidden,
        anyInert: Boolean(document.querySelector('[inert]')),
      }));
      assert.strictEqual(afterReplayComplete.hidden, true);
      assert.strictEqual(afterReplayComplete.anyInert, false, `${variant.label}: inert must clear after replay completion`);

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
      });
      await dialPage.waitForTimeout(40);
      const monoInputTop = await dialPage.evaluate(() => document.getElementById('search-input').getBoundingClientRect().top);

      // Verify all 9 clock styles share coordinated search bar anchor, serif preserves Georgia oldstyle figures with optical center shift
      for (const clockStyle of ['serif', 'sans', 'stacked', 'flip', 'dotmatrix', 'editorial']) {
        await dialPage.evaluate((s) => {
          window.__willowPreferences.write('clockStyle', s);
          window.__willowPreferences.write('showSeconds', false);
        }, clockStyle);
        await dialPage.waitForTimeout(30);
        const alignInfo = await dialPage.evaluate(() => {
          const cs = getComputedStyle(document.getElementById('time'));
          return {
            inpTop: document.getElementById('search-input').getBoundingClientRect().top,
            fontFamily: cs.fontFamily,
            fontVariantNumeric: cs.fontVariantNumeric,
            transform: cs.transform,
          };
        });
        assert(
          Math.abs(alignInfo.inpTop - monoInputTop) <= 4,
          `${vp.width}x${vp.height} ${clockStyle}: search input top (${alignInfo.inpTop}) must stay aligned with mono (${monoInputTop})`,
        );
        if (clockStyle === 'serif') {
          assert(alignInfo.fontFamily.includes('Georgia'), `Serif clock must keep Georgia font stack, got ${alignInfo.fontFamily}`);
          assert(!alignInfo.fontVariantNumeric.includes('lining-nums'), `Serif clock must preserve Georgia oldstyle figures, got ${alignInfo.fontVariantNumeric}`);
          assert.notStrictEqual(alignInfo.transform, 'none', 'Serif clock must apply optical vertical centering transform');
        }
      }

      for (const dialStyle of ['analog', 'swiss']) {
        await dialPage.evaluate((s) => {
          window.__willowPreferences.write('clockStyle', s);
          window.__willowPreferences.write('showSeconds', true);
        }, dialStyle);
        if (dialStyle === 'swiss') {
          const swissNumStyle = await dialPage.evaluate(() => {
            const num = document.querySelector('#clock-stage .clock-swiss-num--quarter');
            const cs = getComputedStyle(num);
            return { fontSize: parseFloat(cs.fontSize), fontStyle: cs.fontStyle };
          });
          assert(swissNumStyle.fontSize >= 20, `Swiss quarter numerals must be enlarged (>= 20px in viewBox), got ${swissNumStyle.fontSize}`);
          assert.strictEqual(swissNumStyle.fontStyle, 'italic', 'Swiss dial numerals must use italic art display style');
        }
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

    // Regression: First-use UHD / >2MiB wallpaper must keep non-black blurred settings backdrop (avoid Blink kMaxVariableBytes silent drop)
    {
      const oversizedPng = encodePng(1920, 1080, (x, y, w, h) => {
        const noise = ((x * 2654435761 ^ y * 2246822519) >>> 24) & 63;
        return [
          Math.min(255, Math.round(90 + (x / w) * 100 + noise)),
          Math.min(255, Math.round(135 + (y / h) * 65 + (noise >> 1))),
          Math.min(255, Math.round(180 - (y / h) * 40 + (noise >> 1))),
          255,
        ];
      });
      assert(
        Math.ceil((oversizedPng.length * 4) / 3) > 2_097_152,
        `Oversized test PNG base64 must exceed Blink 2 MiB CSS variable limit, got ${Math.ceil((oversizedPng.length * 4) / 3)}`,
      );
      const uhdCtx = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1280, height: 800 },
        colorScheme: 'light',
      });
      await uhdCtx.addInitScript(() => {
        localStorage.setItem('willowtab-onboarding-v1', '1');
      });
      await uhdCtx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        const corsHeaders = { 'access-control-allow-origin': '*' };
        if (url.includes('HPImageArchive.aspx')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              images: [{
                startdate: '20261217',
                enddate: '20261217',
                url: '/th?id=OHR.OversizedTest_1920x1080.jpg',
                urlbase: '/th?id=OHR.OversizedTest',
                title: 'Oversized First Use Test',
                copyright: 'Oversized First Use Test (© Test)',
                copyrightlink: 'https://www.bing.com/search?q=test',
              }],
            }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: 'image/png',
            headers: corsHeaders,
            body: oversizedPng,
          });
        }
      });

      const uhdPage = await uhdCtx.newPage();
      uhdPage.on('pageerror', (err) => errors.push(`uhd-backdrop pageerror: ${err.message}`));
      uhdPage.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`uhd-backdrop console.error: ${msg.text()}`);
      });

      await uhdPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await uhdPage.waitForFunction(() => document.body.classList.contains('wallpaper-image-ready'), { timeout: 20000 });
      await openSettings(uhdPage);
      await uhdPage.waitForTimeout(260);

      const firstUseBackdrop = await uhdPage.evaluate(async () => {
        const img = document.querySelector('#newtab-stage img.wallpaper-image.is-ready');
        const beforeStyle = getComputedStyle(document.body, '::before');
        const rec = img?.dataset?.wallpaperId ? await window.__wallpaperAssets.get(img.dataset.wallpaperId) : null;
        return {
          imgSrc: img?.src || '',
          naturalWidth: img?.naturalWidth || 0,
          naturalHeight: img?.naturalHeight || 0,
          storedIsBlob: rec?.data instanceof Blob,
          storedBytes: rec?.data instanceof Blob ? rec.data.size : (typeof rec?.data === 'string' ? rec.data.length : 0),
          cssVar: document.body.style.getPropertyValue('--wallpaper').trim(),
          beforeBgImage: beforeStyle.backgroundImage,
          ambientColor: document.documentElement.style.getPropertyValue('--wallpaper-ambient-color').trim(),
        };
      });
      assert.strictEqual(firstUseBackdrop.naturalWidth, 1920, `Stage img must render full 1920px width, got ${firstUseBackdrop.naturalWidth}`);
      assert.strictEqual(firstUseBackdrop.naturalHeight, 1080, `Stage img must render full 1080px height, got ${firstUseBackdrop.naturalHeight}`);
      assert(
        (firstUseBackdrop.imgSrc.startsWith('blob:') && firstUseBackdrop.storedIsBlob && firstUseBackdrop.storedBytes === oversizedPng.length)
          || firstUseBackdrop.imgSrc.length > 2_097_152,
        `Stage img must render full >2MiB wallpaper via Blob URL or full data URL, got ${JSON.stringify(firstUseBackdrop)}`,
      );
      assert(firstUseBackdrop.cssVar.startsWith('url("data:image/'), `First-use --wallpaper must be populated with compact data URL, got "${firstUseBackdrop.cssVar.slice(0, 40)}"`);
      assert(firstUseBackdrop.cssVar.length <= 200_000, `Compact --wallpaper CSS variable must stay well below Blink 2 MiB limit, got ${firstUseBackdrop.cssVar.length}`);
      assert(firstUseBackdrop.beforeBgImage.startsWith('url("data:image/'), `Settings ::before backdrop must render wallpaper image instead of black fallback, got "${firstUseBackdrop.beforeBgImage.slice(0, 40)}"`);
      assert.match(firstUseBackdrop.ambientColor, /^#[0-9a-f]{6}$/i, `Ambient fallback color must be populated, got "${firstUseBackdrop.ambientColor}"`);

      // Reload & reopen settings after finishStartupBackground() clears --startup-wallpaper
      await uhdPage.reload({ waitUntil: 'domcontentloaded' });
      await uhdPage.waitForFunction(
        () => document.body.classList.contains('wallpaper-image-ready') && !document.documentElement.hasAttribute('data-startup-background'),
        { timeout: 20000 },
      );
      await openSettings(uhdPage);
      await uhdPage.waitForTimeout(260);

      const reloadBackdrop = await uhdPage.evaluate(() => ({
        cssVarLen: document.body.style.getPropertyValue('--wallpaper').trim().length,
        beforeBgImage: getComputedStyle(document.body, '::before').backgroundImage,
      }));
      assert(reloadBackdrop.cssVarLen > 0, 'Reloaded >2MiB wallpaper must keep --wallpaper populated');
      assert(reloadBackdrop.beforeBgImage.startsWith('url("data:image/'), `Reloaded settings ::before backdrop must render wallpaper image, got "${reloadBackdrop.beforeBgImage.slice(0, 40)}"`);

      // Switching back to color mode must clear --wallpaper and --wallpaper-ambient-color
      await uhdPage.click('#mode-toggle .mode-option[data-mode="color"]');
      await uhdPage.waitForFunction(() => !document.body.classList.contains('has-wallpaper'));
      const clearedVars = await uhdPage.evaluate(() => ({
        cssVar: document.body.style.getPropertyValue('--wallpaper').trim(),
        ambientColor: document.documentElement.style.getPropertyValue('--wallpaper-ambient-color').trim(),
      }));
      assert.strictEqual(clearedVars.cssVar, '', 'Switching to color mode must remove --wallpaper');
      assert.strictEqual(clearedVars.ambientColor, '', 'Switching to color mode must remove --wallpaper-ambient-color');
      await uhdCtx.close();
    }

    await checkPr33ReviewRegressions(browser, baseUrl, errors);
    await checkIssue34WallpaperSwitchModes(browser, baseUrl, errors);

    assert.strictEqual(errors.length, 0, `Unexpected browser errors:\n${errors.join('\n')}`);
    console.log('E2E validation passed across generic, chrome-store, Bing offline/race, IDB v2->v3, blue-sky polarity lock, sandstone/snow wallpapers, pre-module clock hydration, 1280x800 8-item suggestions, narrow/wide EN settings nav, concentric spotlight, 1920px motto alignment, wallpaper-tinted suggestions, Issue #11 short-viewport onboarding + resize suggestions + Tab focus trap, short 480p, dark privacy-policy, >2MiB UHD first-use settings backdrop, PR #33 Codex review regressions, and Issue #34 per-source wallpaper switch modes.');
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

const VALID_16X16_AVIF_BASE64 = 'AAAAHGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZgAAANJtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAAI2lpbmYAAAAAAAEAAAAVaW5mZQIAAAAAAQAAYXYwMQAAAABWaXBycAAAADhpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABAAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBBAwAAAAAFmlwbWEAAAAAAAAAAQABAwECgwAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAD2AAAAJwAAAC9tZGF0EgAKDAAAAAGf+ANEBDQEEDIVEEoACCCCEAAgOVF/u5l9Uf8AsW5A';

function makeLocalDateKeys(count = 4) {
  const keys = [];
  const base = new Date();
  for (let i = 0; i < count; i += 1) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
    keys.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`);
  }
  return keys;
}

async function seedBingState(context, url, {
  dateKeys,
  cachedCount = 0,
  bingAutoDaily = true,
  bingSwitchMode = null,
  bingAutoReplenish = false,
  bingRotationInterval = '1h',
  bingRotationOrder = 'sequence',
  bingDailyAppliedDate = '',
  bingManualOverrideDate = '',
  bgMode = 'wallpaper',
  wallpaperSource = 'bing',
  bingEnabled = true,
}) {
  const effectiveSwitchMode = bingSwitchMode || (bingAutoDaily ? 'daily' : 'fixed');
  const seedPage = await context.newPage();
  await seedPage.route(/^https:\/\/(?:www|cn)\.bing\.com\//, (route) => route.abort());
  await seedPage.goto(url, { waitUntil: 'domcontentloaded' });
  await seedPage.waitForFunction(() => Boolean(window.__wallpaperAssets && window.__willowPreferences));
  await seedPage.evaluate(async ({
    dateKeys: keys,
    cachedCount: cached,
    switchMode,
    autoReplenish,
    interval,
    order,
    dailyAppliedDate,
    manualOverrideDate,
    mode,
    source,
    enabled,
  }) => {
    window.__willowPreferences.write('bingEnabled', false);
    await window.__wallpaperAssets.initialize('旧壁纸');
    const items = keys.map((dk, idx) => ({
      id: `bing:${dk}`,
      provider: 'bing',
      dateKey: dk,
      title: `Bing Day ${idx}`,
      copyright: `Bing Day ${idx}`,
      imageUrl: `https://www.bing.com/th?id=OHR.PR33_${idx}_1920x1080.jpg`,
      uhdImageUrl: '',
    }));
    await window.__wallpaperAssets.upsertOnlineWallpapers(items, { syncDate: keys[0] });
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#2d5a88';
    ctx.fillRect(0, 0, 16, 16);
    const sampleUrl = canvas.toDataURL('image/png');
    for (let i = 0; i < cached; i += 1) {
      await window.__wallpaperAssets.setOnlineWallpaperAsset(items[i].id, {
        data: sampleUrl,
        thumbnail: sampleUrl,
        brightness: 0.4,
        complexity: 0.1,
      });
    }
    await window.__wallpaperAssets.setBingConfig({
      bingEnabled: enabled,
      bingHasEverEnabled: true,
      bingSwitchMode: switchMode,
      bingAutoReplenish: autoReplenish,
      bingRotationInterval: interval,
      bingRotationOrder: order,
      bingDailyAppliedDate: dailyAppliedDate,
      bingManualOverrideDate: manualOverrideDate,
      bgMode: mode,
      wallpaperSource: source,
      activeBingDateKey: keys[0] || '',
      bingLastSyncDate: keys[0] || '',
    });
    localStorage.removeItem('willowtab-bing-resume-backoff');
    window.__willowPreferences.write('bingEnabled', enabled);
  }, {
    dateKeys,
    cachedCount,
    switchMode: effectiveSwitchMode,
    autoReplenish: bingAutoReplenish,
    interval: bingRotationInterval,
    order: bingRotationOrder,
    dailyAppliedDate: bingDailyAppliedDate,
    manualOverrideDate: bingManualOverrideDate,
    mode: bgMode,
    source: wallpaperSource,
    enabled: bingEnabled,
  });
  await seedPage.close();
}

async function waitForAsyncCondition(page, predicate, arg = undefined, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const ok = await page.evaluate(predicate, arg);
      if (ok) return ok;
    } catch (_) {}
    await page.waitForTimeout(40);
  }
  throw new Error(`Timed out after ${timeout}ms waiting for async page condition`);
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function checkPr33ReviewRegressions(browser, baseUrl, errors) {
  const samplePng = encodePng(16, 16, () => [48, 108, 168, 255]);
  const corsHeaders = { 'access-control-allow-origin': '*' };
  const dateKeys = makeLocalDateKeys(4);

  // 1) P1-1: Generic search suggestions read failure (SecurityError & corrupt JSON) must fail closed (0 requests)
  for (const mode of ['security-error', 'corrupt-json']) {
    const ctx = await setupContext(browser, { locale: 'zh-CN' });
    try {
      const suggestRequests = [];
      await ctx.route('https://suggestqueries.google.com/**', async (route) => {
        suggestRequests.push(route.request().url());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify(['probe123', ['probe123 result']]),
        });
      });

      const prepPage = await ctx.newPage();
      prepPage.on('pageerror', (err) => errors.push(`pr33-p1-1-${mode} prep pageerror: ${err.message}`));
      await prepPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await prepPage.evaluate((m) => {
        window.__willowPreferences.write('enableSuggestions', false);
        if (m === 'corrupt-json') {
          localStorage.setItem('newtab-setting:enableSuggestions', '{corrupt-json');
        }
      }, mode);
      await prepPage.close();

      if (mode === 'security-error') {
        await ctx.addInitScript(() => {
          const origGetItem = Storage.prototype.getItem;
          Storage.prototype.getItem = function (key) {
            if (key === 'newtab-setting:enableSuggestions') {
              throw new DOMException('Blocked by storage policy', 'SecurityError');
            }
            return origGetItem.call(this, key);
          };
        });
      }

      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-p1-1-${mode} pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await page.click('#search-input');
      await page.fill('#search-input', 'probe123');
      await page.waitForTimeout(450);
      assert.strictEqual(
        suggestRequests.length,
        0,
        `P1-1 (${mode}): generic suggestions must send 0 requests on read failure, got ${JSON.stringify(suggestRequests)}`,
      );
      assert.strictEqual(
        await page.evaluate(() => window.__willowSearch.suggestionsEnabled),
        false,
        `P1-1 (${mode}): suggestionsEnabled must remain false`,
      );
    } finally {
      await ctx.close();
    }
  }

  // Fresh install (unset enableSuggestions key) must still allow generic suggestions by default
  {
    const ctx = await setupContext(browser, { locale: 'zh-CN' });
    try {
      const suggestRequests = [];
      await ctx.route('https://suggestqueries.google.com/**', async (route) => {
        suggestRequests.push(route.request().url());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify(['probe123', ['probe123 ok']]),
        });
      });
      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-p1-1-fresh pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await page.click('#search-input');
      await page.fill('#search-input', 'probe123');
      await page.waitForSelector('#suggestion-0');
      assert.strictEqual(suggestRequests.length, 1, 'Fresh generic install must keep suggestions enabled');
    } finally {
      await ctx.close();
    }
  }

  // 2) P1-2: Chrome Store cross-tab disable must complete while Tab B is blocked on first Bing resume image
  {
    const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    let releaseFirst = () => {};
    try {
      await ctx.addInitScript(() => {
        localStorage.setItem('willowtab-onboarding-v1', '1');
        if (localStorage.getItem('mock-bing-perm') === null) localStorage.setItem('mock-bing-perm', '1');
        if (localStorage.getItem('mock-bing-revoke-count') === null) localStorage.setItem('mock-bing-revoke-count', '0');
        const addedListeners = new Set();
        const removedListeners = new Set();
        const permChannel = new BroadcastChannel('mock-chrome-perms');
        permChannel.addEventListener('message', (ev) => {
          if (ev.data?.type === 'removed') removedListeners.forEach((fn) => fn(ev.data.perms));
          if (ev.data?.type === 'added') addedListeners.forEach((fn) => fn(ev.data.perms));
        });
        window.chrome = {
          ...(window.chrome || {}),
          permissions: {
            async contains() { return localStorage.getItem('mock-bing-perm') === '1'; },
            async request(perms) {
              localStorage.setItem('mock-bing-perm', '1');
              permChannel.postMessage({ type: 'added', perms });
              return true;
            },
            async remove(perms) {
              localStorage.setItem('mock-bing-perm', '0');
              const count = Number(localStorage.getItem('mock-bing-revoke-count') || '0') + 1;
              localStorage.setItem('mock-bing-revoke-count', String(count));
              removedListeners.forEach((fn) => fn(perms));
              permChannel.postMessage({ type: 'removed', perms });
              return true;
            },
            onAdded: { addListener(fn) { addedListeners.add(fn); } },
            onRemoved: { addListener(fn) { removedListeners.add(fn); } },
          },
        };
      });

      await seedBingState(ctx, `${baseUrl}/chrome-store/newtab.html`, {
        dateKeys,
        cachedCount: 0,
        bingAutoDaily: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });

      let markFirstStarted;
      const firstRequestStarted = new Promise((resolve) => { markFirstStarted = resolve; });
      const firstRequestGate = new Promise((resolve) => { releaseFirst = resolve; });
      const imgCounts = [0, 0, 0, 0];

      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        const m = /OHR\.PR33_(\d)_/.exec(url);
        if (!m) {
          await route.abort();
          return;
        }
        const idx = Number(m[1]);
        imgCounts[idx] += 1;
        if (idx === 0) {
          markFirstStarted();
          await firstRequestGate;
        }
        try {
          await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
        } catch (_) {}
      });

      const tabB = await ctx.newPage();
      tabB.on('pageerror', (err) => errors.push(`pr33-p1-2 tabB pageerror: ${err.message}`));
      await tabB.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'domcontentloaded' });
      await withTimeout(firstRequestStarted, 10000, 'P1-2 tabB first Bing image request');

      // While Tab B's first image download is still blocked, disable Bing in Tab A
      const tabA = await ctx.newPage();
      tabA.on('pageerror', (err) => errors.push(`pr33-p1-2 tabA pageerror: ${err.message}`));
      await tabA.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'domcontentloaded' });
      await openSettings(tabA);
      await tabA.click('#settings-tab-wallpaper');
      await tabA.waitForSelector('#bing-enable-toggle:checked');
      await tabA.click('#bing-enable-toggle');

      // Assert disable finishes BEFORE releasing firstRequestGate
      await tabA.waitForFunction(() => {
        const el = document.getElementById('bing-enable-toggle');
        return Boolean(el && !el.checked && !el.disabled);
      }, undefined, { timeout: 5000 });
      const whileBlockedState = await tabA.evaluate(() => ({
        revokeCount: Number(localStorage.getItem('mock-bing-revoke-count') || '0'),
        bingPref: JSON.parse(localStorage.getItem('newtab-setting:bingEnabled') || '{}').value,
      }));
      assert.strictEqual(whileBlockedState.revokeCount, 1, 'P1-2: revokePermission must be called while first image is still blocked');
      assert.strictEqual(whileBlockedState.bingPref, false, 'P1-2: bingEnabled=false must be persisted immediately');

      releaseFirst();
      await tabB.waitForTimeout(350);
      assert.deepStrictEqual(
        imgCounts.slice(1),
        [0, 0, 0],
        `P1-2: Tab B must not request images 2..4 after Tab A disabled Bing, got ${JSON.stringify(imgCounts)}`,
      );
    } finally {
      releaseFirst();
      await ctx.close();
    }
  }

  // 3) P2-3: bingAutoDaily=false + bgMode="color" + wallpaperSource="bing" must make 0 Bing requests
  {
    const ctx = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await seedBingState(ctx, `${baseUrl}/newtab.html`, {
        dateKeys,
        cachedCount: 0,
        bingAutoDaily: false,
        bgMode: 'color',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      const bingUrls = [];
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        bingUrls.push(route.request().url());
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });
      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-p2-3 pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      assert.strictEqual(
        bingUrls.length,
        0,
        `P2-3: color mode with bingAutoDaily=false must make 0 Bing requests, got ${JSON.stringify(bingUrls)}`,
      );
    } finally {
      await ctx.close();
    }
  }

  // 4) P2-4: Concurrent cold start and mid-sync second tab must fetch feed once and each image once
  {
    // 4a: Two tabs cold-starting simultaneously
    const ctxCold = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      let feedRequests = 0;
      const imgCounts = [0, 0, 0, 0];
      const feedPayload = {
        images: dateKeys.map((dk, idx) => ({
          startdate: dk,
          enddate: dk,
          url: `/th?id=OHR.PR33Cold_${idx}_1920x1080.jpg`,
          title: `Cold ${idx}`,
          copyright: `Cold ${idx}`,
          copyrightlink: 'https://www.bing.com/search?q=cold',
        })),
      };
      await ctxCold.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          feedRequests += 1;
          await new Promise((r) => setTimeout(r, 80));
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        const m = /OHR\.PR33Cold_(\d)_/.exec(url);
        if (m) imgCounts[Number(m[1])] += 1;
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });
      const [pageA, pageB] = await Promise.all([ctxCold.newPage(), ctxCold.newPage()]);
      pageA.on('pageerror', (err) => errors.push(`pr33-p2-4a A pageerror: ${err.message}`));
      pageB.on('pageerror', (err) => errors.push(`pr33-p2-4a B pageerror: ${err.message}`));
      await Promise.all([
        pageA.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' }),
        pageB.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' }),
      ]);
      await waitForAsyncCondition(pageA, async () => {
        const lib = await window.__wallpaperAssets?.getLibrary?.();
        return lib?.onlineWallpapers?.length === 4 && lib.onlineWallpapers.every((item) => item.hasData);
      });
      await waitForAsyncCondition(pageB, async () => {
        const locks = await navigator.locks.query();
        return !locks.held.some((l) => l.name === 'willowtab-bing-download')
          && !locks.pending.some((l) => l.name === 'willowtab-bing-download');
      });
      await pageB.waitForTimeout(200);
      assert.strictEqual(feedRequests, 1, `P2-4a: concurrent cold start must fetch feed once, got ${feedRequests}`);
      assert.deepStrictEqual(imgCounts, [1, 1, 1, 1], `P2-4a: each image must be requested once, got ${JSON.stringify(imgCounts)}`);
    } finally {
      await ctxCold.close();
    }

    // 4b: Tab A cached image #1 and is downloading image #2 when Tab B opens
    const ctxMid = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    let releaseSecond = () => {};
    try {
      let feedRequests = 0;
      const imgCounts = [0, 0, 0, 0];
      let markSecondStarted;
      const secondStarted = new Promise((resolve) => { markSecondStarted = resolve; });
      const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
      const feedPayload = {
        images: dateKeys.map((dk, idx) => ({
          startdate: dk,
          enddate: dk,
          url: `/th?id=OHR.PR33Mid_${idx}_1920x1080.jpg`,
          title: `Mid ${idx}`,
          copyright: `Mid ${idx}`,
          copyrightlink: 'https://www.bing.com/search?q=mid',
        })),
      };
      await ctxMid.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          feedRequests += 1;
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        const m = /OHR\.PR33Mid_(\d)_/.exec(url);
        if (m) {
          const idx = Number(m[1]);
          imgCounts[idx] += 1;
          if (idx === 1) {
            markSecondStarted();
            await secondGate;
          }
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });

      const pageA = await ctxMid.newPage();
      pageA.on('pageerror', (err) => errors.push(`pr33-p2-4b A pageerror: ${err.message}`));
      await pageA.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await withTimeout(secondStarted, 10000, 'P2-4b tabA second Bing image request');
      // Confirm image #1 is already cached while #2 is in flight
      await waitForAsyncCondition(pageA, async () => {
        const lib = await window.__wallpaperAssets?.getLibrary?.();
        return lib?.onlineWallpapers?.[0]?.hasData === true;
      });
      const pageB = await ctxMid.newPage();
      pageB.on('pageerror', (err) => errors.push(`pr33-p2-4b B pageerror: ${err.message}`));
      await pageB.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await waitForAsyncCondition(pageB, async () => {
        const locks = await navigator.locks.query();
        return locks.pending.some((l) => l.name === 'willowtab-bing-download');
      });
      releaseSecond();
      await waitForAsyncCondition(pageA, async () => {
        const lib = await window.__wallpaperAssets?.getLibrary?.();
        return lib?.onlineWallpapers?.length === 4 && lib.onlineWallpapers.every((item) => item.hasData);
      });
      await waitForAsyncCondition(pageB, async () => {
        const locks = await navigator.locks.query();
        return !locks.held.some((l) => l.name === 'willowtab-bing-download')
          && !locks.pending.some((l) => l.name === 'willowtab-bing-download');
      });
      await pageB.waitForTimeout(200);
      assert.strictEqual(feedRequests, 1, `P2-4b: mid-sync second tab must not refetch feed, got ${feedRequests}`);
      assert.deepStrictEqual(imgCounts, [1, 1, 1, 1], `P2-4b: images 2..4 must not be duplicated, got ${JSON.stringify(imgCounts)}`);
    } finally {
      releaseSecond();
      await ctxMid.close();
    }
  }

  // 5) P2-5: Single-image 404 must not block images 3 & 4 and must share backoff across new tabs; batch offline must stop early and share backoff
  {
    // 5a: Image #2 permanently 404, #3 and #4 valid
    const ctx404 = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await seedBingState(ctx404, `${baseUrl}/newtab.html`, {
        dateKeys,
        cachedCount: 1,
        bingAutoDaily: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      const imgCounts = [0, 0, 0, 0];
      const missingHosts = [];
      await ctx404.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const m = /OHR\.PR33_(\d)_/.exec(route.request().url());
        if (!m) {
          await route.abort();
          return;
        }
        const idx = Number(m[1]);
        imgCounts[idx] += 1;
        if (idx === 1) {
          missingHosts.push(new URL(route.request().url()).hostname);
          await route.fulfill({ status: 404, headers: corsHeaders, body: 'Not Found' });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });

      const tab1 = await ctx404.newPage();
      tab1.on('pageerror', (err) => errors.push(`pr33-p2-5a tab1 pageerror: ${err.message}`));
      await tab1.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await waitForAsyncCondition(tab1, async () => {
        const lib = await window.__wallpaperAssets?.getLibrary?.();
        return (lib?.onlineWallpapers || []).filter((item) => item.hasData).length === 3;
      });
      assert.deepStrictEqual(imgCounts, [0, 2, 1, 1], `P2-5a: 404 on #2 must allow #3 & #4 to cache, got ${JSON.stringify(imgCounts)}`);

      assert.deepStrictEqual(missingHosts, ['www.bing.com', 'cn.bing.com'], 'Try original host first and only one alternate on 404');

      // Open two fresh tabs immediately: shared localStorage per-item backoff must prevent retrying #2
      for (const tabLabel of ['tab2', 'tab3']) {
        const nextTab = await ctx404.newPage();
        nextTab.on('pageerror', (err) => errors.push(`pr33-p2-5a ${tabLabel} pageerror: ${err.message}`));
        await nextTab.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
        await nextTab.waitForTimeout(250);
        await nextTab.close();
      }
      assert.deepStrictEqual(imgCounts, [0, 2, 1, 1], `P2-5a: fresh tabs must honor shared backoff for 404 image #2, got ${JSON.stringify(imgCounts)}`);
    } finally {
      await ctx404.close();
    }

    // 5b: Batch offline (network disconnected) stops after first failed image and suppresses retry in new tab
    const ctxOffline = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await seedBingState(ctxOffline, `${baseUrl}/newtab.html`, {
        dateKeys,
        cachedCount: 1,
        bingAutoDaily: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      const imgCounts = [0, 0, 0, 0];
      await ctxOffline.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const m = /OHR\.PR33_(\d)_/.exec(route.request().url());
        if (m) imgCounts[Number(m[1])] += 1;
        await route.abort('internetdisconnected');
      });

      const tab1 = await ctxOffline.newPage();
      tab1.on('pageerror', (err) => errors.push(`pr33-p2-5b tab1 pageerror: ${err.message}`));
      await tab1.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await tab1.waitForFunction(() => {
        try {
          const parsed = JSON.parse(localStorage.getItem('willowtab-bing-resume-backoff') || '{}');
          return Number(parsed?.network?.until) > Date.now();
        } catch (_) {
          return false;
        }
      }, undefined, { timeout: 10000 });
      await tab1.waitForTimeout(200);
      assert(
        imgCounts[0] === 0 && imgCounts[1] >= 1 && imgCounts[1] <= 2 && imgCounts[2] === 0 && imgCounts[3] === 0,
        `P2-5b: batch offline must stop after first failed image, got ${JSON.stringify(imgCounts)}`,
      );
      const afterFirstTabCount = imgCounts[1];

      const tab2 = await ctxOffline.newPage();
      tab2.on('pageerror', (err) => errors.push(`pr33-p2-5b tab2 pageerror: ${err.message}`));
      await tab2.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await tab2.waitForTimeout(300);
      assert.deepStrictEqual(imgCounts, [0, afterFirstTabCount, 0, 0], `P2-5b: second tab must honor shared offline backoff, got ${JSON.stringify(imgCounts)}`);
    } finally {
      await ctxOffline.close();
    }
  }

  // 6) P3-6: Missing-MIME .avif import succeeds after format check & decode, while fake/corrupt .avif fails
  {
    const ctxAvif = await setupContext(browser, { locale: 'zh-CN' });
    try {
      const page = await ctxAvif.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-p3-6 pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.click('#wallpaper-library-tab');
      await page.waitForSelector('#wallpaper-photo-input', { state: 'attached' });

      const dispatchFileImport = async (bytesArray, filename, mimeType) => {
        await page.evaluate(({ bytes, name, type }) => {
          const input = document.getElementById('wallpaper-photo-input');
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(bytes)], name, { type }));
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }, { bytes: bytesArray, name: filename, type: mimeType });
      };

      const validAvifBytes = Array.from(Buffer.from(VALID_16X16_AVIF_BASE64, 'base64'));

      // 6a: Empty-MIME valid AVIF must import and render cleanly
      await dispatchFileImport(validAvifBytes, 'empty-mime.avif', '');
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets?.getLibrary?.();
        return lib?.wallpapers?.length === 1;
      }, undefined, 10000);
      await page.waitForFunction(() => {
        const img = document.querySelector('#newtab-stage img.wallpaper-image.is-ready');
        return Boolean(img && img.naturalWidth === 16 && img.naturalHeight === 16);
      }, undefined, { timeout: 10000 });
      await page.waitForFunction(() => {
        const toast = document.getElementById('toast-region');
        return Boolean(toast && toast.classList.contains('visible') && toast.textContent.trim().length > 0);
      }, undefined, { timeout: 5000 });
      const emptyMimeToast = await page.$eval('#toast-region', (el) => ({
        text: el.textContent,
        tone: el.dataset.tone || '',
      }));
      assert.strictEqual(emptyMimeToast.tone, 'info', `P3-6: empty-MIME valid AVIF must not show error toast (${JSON.stringify(emptyMimeToast)})`);

      // 6b: Same valid AVIF with explicit image/avif MIME also imports cleanly after clearing library
      await page.evaluate(async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        await window.__wallpaperAssets.removeWallpapers(lib.wallpapers.map((w) => w.id));
      });
      await waitForAsyncCondition(page, async () => (await window.__wallpaperAssets.getLibrary()).wallpapers.length === 0, undefined, 10000);
      await dispatchFileImport(validAvifBytes, 'explicit-mime.avif', 'image/avif');
      await waitForAsyncCondition(page, async () => (await window.__wallpaperAssets.getLibrary()).wallpapers.length === 1, undefined, 10000);

      // 6c: Fake text payload masquerading as empty-MIME .avif must be rejected
      const fakeBytes = Array.from(Buffer.from('not an avif image at all'));
      await dispatchFileImport(fakeBytes, 'fake.avif', '');
      await page.waitForFunction(() => {
        const toast = document.getElementById('toast-region');
        return Boolean(toast && toast.classList.contains('visible') && toast.dataset.tone === 'error');
      }, undefined, { timeout: 10000 });
      assert.strictEqual(
        await page.evaluate(async () => (await window.__wallpaperAssets.getLibrary()).wallpapers.length),
        1,
        'P3-6: fake text .avif must not be added to library',
      );

      // 6d: Valid ftyp/avif header with corrupted payload must still fail real decode check
      const corruptAvifBytes = validAvifBytes.slice(0, 36).concat([0xff, 0x00, 0xde, 0xad, 0xbe, 0xef]);
      await page.evaluate(() => {
        const toast = document.getElementById('toast-region');
        if (toast) {
          toast.classList.remove('visible');
          delete toast.dataset.tone;
          toast.textContent = '';
        }
      });
      await dispatchFileImport(corruptAvifBytes, 'corrupt.avif', '');
      await page.waitForFunction(() => {
        const toast = document.getElementById('toast-region');
        return Boolean(toast && toast.classList.contains('visible') && toast.dataset.tone === 'error');
      }, undefined, { timeout: 10000 });
      assert.strictEqual(
        await page.evaluate(async () => (await window.__wallpaperAssets.getLibrary()).wallpapers.length),
        1,
        'P3-6: corrupted .avif payload must still be rejected by image.decode()',
      );
    } finally {
      await ctxAvif.close();
    }
  }

  // 7) Follow-up P2-1: Disabling bingAutoDaily and switching to color while awaiting HPImageArchive.aspx must make 0 image requests
  {
    const ctx = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    let releaseFeed = () => {};
    try {
      let markFeedStarted;
      const feedStarted = new Promise((resolve) => { markFeedStarted = resolve; });
      const feedGate = new Promise((resolve) => { releaseFeed = resolve; });
      const imageRequests = [];
      const feedPayload = {
        images: dateKeys.map((dk, idx) => ({
          startdate: dk,
          enddate: dk,
          url: `/th?id=OHR.PR33Follow1_${idx}_1920x1080.jpg`,
          title: `Follow1 ${idx}`,
          copyright: `Follow1 ${idx}`,
          copyrightlink: 'https://www.bing.com/search?q=follow1',
        })),
      };
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          markFeedStarted();
          await feedGate;
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        imageRequests.push(url);
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });

      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-followup-p2-1 pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await withTimeout(feedStarted, 10000, 'Follow-up P2-1 HPImageArchive.aspx request');

      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#bing-switch-mode-options [data-bing-switch-mode="daily"].active');
      await page.click('#bing-switch-mode-options [data-bing-switch-mode="fixed"]');
      await page.click('#settings-tab-appearance');
      await page.click('#mode-toggle [data-mode="color"]');
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets?.getLibrary?.();
        return lib?.bingSwitchMode === 'fixed' && lib?.bgMode === 'color';
      });

      releaseFeed();
      await waitForAsyncCondition(page, async () => {
        const locks = await navigator.locks.query();
        return !locks.held.some((l) => l.name === 'willowtab-bing-download');
      });
      await page.waitForTimeout(300);

      const finalState = await page.evaluate(async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return {
          bgMode: lib.bgMode,
          bingSwitchMode: lib.bingSwitchMode,
          cached: (lib.onlineWallpapers || []).filter((w) => w.hasData).length,
        };
      });
      assert.strictEqual(imageRequests.length, 0, `Follow-up P2-1: expected 0 image requests after switching to color+fixed, got ${JSON.stringify(imageRequests)}`);
      assert.strictEqual(finalState.cached, 0, `Follow-up P2-1: expected 0/4 cached, got ${JSON.stringify(finalState)}`);
      assert.strictEqual(finalState.bgMode, 'color', 'Follow-up P2-1: bgMode must remain color');
    } finally {
      releaseFeed();
      await ctx.close();
    }
  }

  // 8) Follow-up P2-2: Queued manual refresh disables button immediately, deduplicates repeated clicks, and preserves subsequent bgMode='color'
  {
    const ctx = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    let releaseSecond = () => {};
    try {
      await seedBingState(ctx, `${baseUrl}/newtab.html`, {
        dateKeys,
        cachedCount: 1,
        bingAutoDaily: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });

      let feedRequests = 0;
      let markSecondStarted;
      const secondStarted = new Promise((resolve) => { markSecondStarted = resolve; });
      const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
      const feedPayload = {
        images: dateKeys.map((dk, idx) => ({
          startdate: dk,
          enddate: dk,
          url: `/th?id=OHR.PR33_${idx}_1920x1080.jpg`,
          title: `Queued ${idx}`,
          copyright: `Queued ${idx}`,
          copyrightlink: 'https://www.bing.com/search?q=queued',
        })),
      };
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          feedRequests += 1;
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        const m = /OHR\.PR33_(\d)_/.exec(url);
        if (m && Number(m[1]) === 1) {
          markSecondStarted();
          await secondGate;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });

      const tabA = await ctx.newPage();
      tabA.on('pageerror', (err) => errors.push(`pr33-followup-p2-2 tabA pageerror: ${err.message}`));
      await tabA.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await withTimeout(secondStarted, 10000, 'Follow-up P2-2 tabA second Bing image');

      const tabB = await ctx.newPage();
      tabB.on('pageerror', (err) => errors.push(`pr33-followup-p2-2 tabB pageerror: ${err.message}`));
      await tabB.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await openSettings(tabB);
      await tabB.click('#settings-tab-wallpaper');
      await tabB.waitForSelector('#bing-refresh-btn');
      await tabB.click('#bing-refresh-btn');

      // Button must disable immediately while queued for download lock
      await tabB.waitForFunction(() => document.getElementById('bing-refresh-btn')?.disabled === true, undefined, { timeout: 5000 });
      // Even a programmatic second click event while queued must coalesce
      await tabB.evaluate(() => {
        document.getElementById('bing-refresh-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      // Switch to color mode before releasing tabA's download lock
      await tabB.click('#settings-tab-appearance');
      await tabB.click('#mode-toggle [data-mode="color"]');
      await waitForAsyncCondition(tabB, async () => (await window.__wallpaperAssets.getLibrary()).bgMode === 'color');

      releaseSecond();
      await waitForAsyncCondition(tabB, async () => {
        const locks = await navigator.locks.query();
        return !locks.held.some((l) => l.name === 'willowtab-bing-download')
          && !locks.pending.some((l) => l.name === 'willowtab-bing-download');
      });
      await tabB.waitForFunction(() => document.getElementById('bing-refresh-btn')?.disabled === false, undefined, { timeout: 10000 });

      assert.strictEqual(feedRequests, 1, `Follow-up P2-2: queued manual refresh must request feed once, got ${feedRequests}`);
      assert.strictEqual(
        await tabB.evaluate(async () => (await window.__wallpaperAssets.getLibrary()).bgMode),
        'color',
        'Follow-up P2-2: queued manual refresh must not revert bgMode back to wallpaper',
      );
      await tabB.reload({ waitUntil: 'networkidle' });
      assert.strictEqual(
        await tabB.evaluate(() => document.body.classList.contains('has-wallpaper')),
        false,
        'Follow-up P2-2: reloaded tab must remain in color mode',
      );
    } finally {
      releaseSecond();
      await ctx.close();
    }
  }

  // 9) Follow-up P2-3: Corrupted legacy newtab-settings in Chrome Store still allows explicit toggle re-authorization for both switches
  {
    const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    try {
      await ctx.addInitScript(() => {
        localStorage.setItem('willowtab-onboarding-v1', '1');
        if (localStorage.getItem('mock-corrupt-seeded') !== '1') {
          localStorage.setItem('newtab-settings', '{corrupt-legacy-json');
          localStorage.removeItem('newtab-setting:enableSuggestions');
          localStorage.removeItem('newtab-setting:bingEnabled');
          localStorage.setItem('mock-corrupt-seeded', '1');
        }
        const readGranted = () => {
          try { return new Set(JSON.parse(localStorage.getItem('mock-granted-origins') || '[]')); }
          catch (_) { return new Set(); }
        };
        const writeGranted = (set) => localStorage.setItem('mock-granted-origins', JSON.stringify(Array.from(set)));
        window.chrome = {
          ...(window.chrome || {}),
          permissions: {
            async contains({ origins = [] } = {}) {
              const granted = readGranted();
              return origins.every((o) => granted.has(o));
            },
            async request({ origins = [] } = {}) {
              const count = Number(localStorage.getItem('mock-perm-request-count') || '0') + 1;
              localStorage.setItem('mock-perm-request-count', String(count));
              const granted = readGranted();
              origins.forEach((o) => granted.add(o));
              writeGranted(granted);
              return true;
            },
            async remove({ origins = [] } = {}) {
              const granted = readGranted();
              origins.forEach((o) => granted.delete(o));
              writeGranted(granted);
              return true;
            },
            onAdded: { addListener() {} },
            onRemoved: { addListener() {} },
          },
        };
      });
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              images: [{
                startdate: dateKeys[0],
                enddate: dateKeys[0],
                url: '/th?id=OHR.PR33Corrupt_0_1920x1080.jpg',
                title: 'Corrupt Reauth',
                copyright: 'Corrupt Reauth',
                copyrightlink: 'https://www.bing.com/search?q=reauth',
              }],
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });

      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-followup-p2-3 pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'networkidle' });
      await openSettings(page);

      // Enable search suggestions toggle
      await page.click('#settings-tab-general');
      await page.waitForSelector('#suggestions-toggle:not(:checked)');
      await page.click('#suggestions-toggle');
      await page.waitForSelector('#suggestions-toggle:checked', { timeout: 5000 });

      // Enable Bing daily wallpaper toggle
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#bing-enable-toggle:not(:checked)');
      await page.click('#bing-enable-toggle');
      await page.waitForSelector('#bing-enable-toggle:checked', { timeout: 5000 });

      const reauthState = await page.evaluate(() => ({
        permRequests: Number(localStorage.getItem('mock-perm-request-count') || '0'),
        sugEntry: JSON.parse(localStorage.getItem('newtab-setting:enableSuggestions') || 'null'),
        bingEntry: JSON.parse(localStorage.getItem('newtab-setting:bingEnabled') || 'null'),
      }));
      assert.strictEqual(reauthState.permRequests, 2, `Follow-up P2-3: expected 2 permission requests, got ${JSON.stringify(reauthState)}`);
      assert.strictEqual(reauthState.sugEntry?.value, true, 'Follow-up P2-3: enableSuggestions independent key must be saved as true');
      assert.strictEqual(reauthState.bingEntry?.value, true, 'Follow-up P2-3: bingEnabled independent key must be saved as true');
    } finally {
      await ctx.close();
    }
  }

  // 10) Follow-up P3-4: IDBFactory.open() throwing SecurityError must not trigger unhandledrejection on startup
  {
    const ctx = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await ctx.addInitScript(() => {
        window.__unhandledRejections = [];
        window.addEventListener('unhandledrejection', (event) => {
          window.__unhandledRejections.push(String(event.reason?.message || event.reason || 'unknown'));
        });
        IDBFactory.prototype.open = function () {
          throw new DOMException('IndexedDB blocked by policy', 'SecurityError');
        };
      });
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, (route) => route.abort());
      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-followup-p3-4 pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);
      const unhandled = await page.evaluate(() => window.__unhandledRejections || []);
      assert.deepStrictEqual(
        unhandled,
        [],
        `Follow-up P3-4: IDB SecurityError must not trigger unhandledrejection, got ${JSON.stringify(unhandled)}`,
      );
    } finally {
      await ctx.close();
    }
  }

  // Helper to create a context with granted Bing permission when testing chrome-store variant
  async function createVariantBingContext(variantPath) {
    const isStore = variantPath.startsWith('chrome-store/');
    if (!isStore) {
      return setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    }
    const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    await ctx.addInitScript(() => {
      localStorage.setItem('willowtab-onboarding-v1', '1');
      window.chrome = {
        ...(window.chrome || {}),
        permissions: {
          async contains() { return true; },
          async request() { return true; },
          async remove() { return true; },
          onAdded: { addListener() {} },
          onRemoved: { addListener() {} },
        },
      };
    });
    return ctx;
  }

  // 11) Round3 P2-1 (generic + chrome-store): Turning off ONLY bingAutoDaily while awaiting auto-sync feed keeps cached yesterday wallpaper with 0 image requests
  for (const variantPath of ['newtab.html', 'chrome-store/newtab.html']) {
    const ctx = await createVariantBingContext(variantPath);
    let releaseFeed = () => {};
    try {
      const yesterday = dateKeys[1];
      const today = dateKeys[0];
      await seedBingState(ctx, `${baseUrl}/${variantPath}`, {
        dateKeys: [yesterday],
        cachedCount: 1,
        bingAutoDaily: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });

      let markFeedStarted;
      const feedStarted = new Promise((resolve) => { markFeedStarted = resolve; });
      const feedGate = new Promise((resolve) => { releaseFeed = resolve; });
      const imageRequests = [];
      const feedPayload = {
        images: [
          {
            startdate: today,
            enddate: today,
            url: '/th?id=OHR.PR33R3_Today_1920x1080.jpg',
            title: 'Round3 Today',
            copyright: 'Round3 Today',
            copyrightlink: 'https://www.bing.com/search?q=today',
          },
          {
            startdate: yesterday,
            enddate: yesterday,
            url: '/th?id=OHR.PR33_0_1920x1080.jpg',
            title: 'Round3 Yesterday',
            copyright: 'Round3 Yesterday',
            copyrightlink: 'https://www.bing.com/search?q=yesterday',
          },
        ],
      };
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          markFeedStarted();
          await feedGate;
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        imageRequests.push(url);
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
      });

      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`pr33-r3-p2-1 (${variantPath}) pageerror: ${err.message}`));
      await page.goto(`${baseUrl}/${variantPath}`, { waitUntil: 'domcontentloaded' });
      await withTimeout(feedStarted, 10000, `Round3 P2-1 (${variantPath}) HPImageArchive.aspx request`);
      await page.waitForFunction((yKey) => {
        const img = document.querySelector('#newtab-stage img.wallpaper-image.is-ready');
        return img?.dataset?.wallpaperId === `bing:${yKey}`;
      }, yesterday, { timeout: 10000 });

      // Only switch Bing mode from daily to fixed, keeping wallpaper mode and Bing source active
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#bing-switch-mode-options [data-bing-switch-mode="daily"].active');
      await page.click('#bing-switch-mode-options [data-bing-switch-mode="fixed"]');
      await waitForAsyncCondition(page, async () => (await window.__wallpaperAssets.getLibrary()).bingSwitchMode === 'fixed');

      releaseFeed();
      await waitForAsyncCondition(page, async () => {
        const locks = await navigator.locks.query();
        return !locks.held.some((l) => l.name === 'willowtab-bing-download');
      });
      await page.waitForTimeout(300);

      const afterState = await page.evaluate(async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        const img = document.querySelector('#newtab-stage img.wallpaper-image.is-ready');
        return {
          activeBingDateKey: lib.activeBingDateKey,
          bingSwitchMode: lib.bingSwitchMode,
          bgMode: lib.bgMode,
          stageWallpaperId: img?.dataset?.wallpaperId || '',
        };
      });
      assert.strictEqual(
        imageRequests.length,
        0,
        `Round3 P2-1 (${variantPath}): expected 0 image downloads after switching to fixed while awaiting feed, got ${JSON.stringify(imageRequests)}`,
      );
      assert.strictEqual(afterState.activeBingDateKey, yesterday, `Round3 P2-1 (${variantPath}): activeBingDateKey must remain yesterday`);
      assert.strictEqual(afterState.stageWallpaperId, `bing:${yesterday}`, `Round3 P2-1 (${variantPath}): displayed wallpaper must remain yesterday`);

      await page.reload({ waitUntil: 'networkidle' });
      assert.strictEqual(
        await page.evaluate(async () => (await window.__wallpaperAssets.getLibrary()).activeBingDateKey),
        yesterday,
        `Round3 P2-1 (${variantPath}): reloaded tab must still keep yesterday`,
      );
    } finally {
      releaseFeed();
      await ctx.close();
    }
  }

  // 12) Round3 P2-2 (generic + chrome-store, both response orders): Selecting an uncached older wallpaper during refresh must keep it regardless of feed/image order
  for (const variantPath of ['newtab.html', 'chrome-store/newtab.html']) {
    for (const order of ['feed-first', 'image-first']) {
      const ctx = await createVariantBingContext(variantPath);
      let releaseFeed = () => {};
      let releaseImage = () => {};
      try {
        const today = dateKeys[0];
        const yesterday = dateKeys[1];
        await seedBingState(ctx, `${baseUrl}/${variantPath}`, {
          dateKeys: [today, yesterday],
          cachedCount: 1, // today cached, yesterday metadata-only
          bingSwitchMode: 'fixed', // prevent automatic background resume before manual refresh
          bgMode: 'wallpaper',
          wallpaperSource: 'bing',
          bingEnabled: true,
        });

        let markFeedStarted;
        let markImageStarted;
        const feedStarted = new Promise((resolve) => { markFeedStarted = resolve; });
        const imageStarted = new Promise((resolve) => { markImageStarted = resolve; });
        const feedGate = new Promise((resolve) => { releaseFeed = resolve; });
        const imageGate = new Promise((resolve) => { releaseImage = resolve; });
        const yesterdayPng = encodePng(16, 16, () => [32, 148, 96, 255]);
        const feedPayload = {
          images: [
            {
              startdate: today,
              enddate: today,
              url: '/th?id=OHR.PR33_0_1920x1080.jpg',
              title: 'Bing Day 0',
              copyright: 'Bing Day 0',
              copyrightlink: 'https://www.bing.com/search?q=day0',
            },
            {
              startdate: yesterday,
              enddate: yesterday,
              url: '/th?id=OHR.PR33_1_1920x1080.jpg',
              title: 'Bing Day 1',
              copyright: 'Bing Day 1',
              copyrightlink: 'https://www.bing.com/search?q=day1',
            },
          ],
        };
        await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
          const url = route.request().url();
          if (url.includes('HPImageArchive.aspx')) {
            markFeedStarted();
            await feedGate;
            await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
            return;
          }
          if (url.includes('OHR.PR33_1_')) {
            markImageStarted();
            await imageGate;
            await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: yesterdayPng });
            return;
          }
          await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: samplePng });
        });

        const page = await ctx.newPage();
        page.on('pageerror', (err) => errors.push(`pr33-r3-p2-2 (${variantPath}/${order}) pageerror: ${err.message}`));
        await page.goto(`${baseUrl}/${variantPath}`, { waitUntil: 'networkidle' });
        await openSettings(page);
        await page.click('#settings-tab-wallpaper');
        await page.waitForSelector(`#bing-gallery .bing-thumb[data-date-key="${yesterday}"]`);

        // Click Refresh and hold feed response
        await page.click('#bing-refresh-btn');
        await withTimeout(feedStarted, 10000, `Round3 P2-2 (${variantPath}/${order}) feed start`);

        // Select uncached yesterday wallpaper and hold its image download
        await page.click(`#bing-gallery .bing-thumb[data-date-key="${yesterday}"] [data-bing-action="activate"]`);
        await withTimeout(imageStarted, 10000, `Round3 P2-2 (${variantPath}/${order}) yesterday image start`);

        if (order === 'feed-first') {
          releaseFeed();
          // Feed returning before yesterday finishes downloading must not disrupt pending selection; original stays until image decodes
          await page.waitForTimeout(250);
          releaseImage();
        } else {
          releaseImage();
          await waitForAsyncCondition(page, async (yKey) => {
            const lib = await window.__wallpaperAssets.getLibrary();
            return lib.activeBingDateKey === yKey
              && lib.onlineWallpapers.find((item) => item.dateKey === yKey)?.hasData === true;
          }, yesterday);
          releaseFeed();
        }

        await page.waitForFunction(() => document.getElementById('bing-refresh-btn')?.disabled === false, undefined, { timeout: 10000 });
        await waitForAsyncCondition(page, async (yKey) => {
          const lib = await window.__wallpaperAssets.getLibrary();
          const img = document.querySelector('#newtab-stage img.wallpaper-image.is-ready');
          return lib.activeBingDateKey === yKey
            && lib.onlineWallpapers.find((item) => item.dateKey === yKey)?.hasData === true
            && img?.dataset?.wallpaperId === `bing:${yKey}`;
        }, yesterday);

        await page.reload({ waitUntil: 'networkidle' });
        const reloadedKey = await page.evaluate(async () => (await window.__wallpaperAssets.getLibrary()).activeBingDateKey);
        assert.strictEqual(
          reloadedKey,
          yesterday,
          `Round3 P2-2 (${variantPath}/${order}): reloaded tab must preserve selected yesterday wallpaper`,
        );
      } finally {
        releaseFeed();
        releaseImage();
        await ctx.close();
      }
    }
  }

  console.log('#pr33-review regressions passed');
}

async function checkIssue34WallpaperSwitchModes(browser, baseUrl, errors) {
  const corsHeaders = { 'access-control-allow-origin': '*' };
  const pngA = encodePng(16, 16, () => [32, 96, 176, 255]);
  const pngB = encodePng(16, 16, () => [42, 148, 92, 255]);
  const pngC = encodePng(16, 16, () => [164, 92, 54, 255]);
  const pngD = encodePng(16, 16, () => [96, 64, 152, 255]);
  const pngByIdx = [pngA, pngB, pngC, pngD];

  // Helper: controllable simulated clock persisted via localStorage across page reloads in the same context
  async function installMockClock(context, initialTimestampMs) {
    await context.addInitScript((initTs) => {
      const KEY = '__issue34_mock_now__';
      if (localStorage.getItem(KEY) === null) {
        localStorage.setItem(KEY, String(initTs));
      }
      const NativeDate = Date;
      function getMockNow() {
        const stored = Number(localStorage.getItem(KEY));
        return Number.isFinite(stored) ? stored : initTs;
      }
      class MockDate extends NativeDate {
        constructor(...args) {
          if (args.length === 0) super(getMockNow());
          else super(...args);
        }
        static now() {
          return getMockNow();
        }
      }
      MockDate.UTC = NativeDate.UTC;
      MockDate.parse = NativeDate.parse;
      window.Date = MockDate;
      window.__setMockNow = (ts) => localStorage.setItem(KEY, String(ts));
      window.__getMockNow = getMockNow;
    }, initialTimestampMs);
  }

  async function createStoreBingContext(locale = 'zh-CN', { granted = false, denyRequest = false } = {}) {
    const ctx = await browser.newContext({ locale, viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    await ctx.addInitScript(({ initGranted, shouldDeny }) => {
      localStorage.setItem('willowtab-onboarding-v1', '1');
      if (localStorage.getItem('__mock_perm_init__') !== '1') {
        localStorage.setItem('__mock_perm_granted__', initGranted ? '1' : '0');
        localStorage.setItem('__mock_perm_req_count__', '0');
        localStorage.setItem('__mock_perm_rev_count__', '0');
        localStorage.setItem('__mock_perm_init__', '1');
      }
      const removedListeners = [];
      const addedListeners = [];
      window.__triggerMockPermRemoved = () => {
        localStorage.setItem('__mock_perm_granted__', '0');
        removedListeners.forEach((fn) => fn({ origins: ['https://www.bing.com/*'] }));
      };
      window.chrome = {
        ...(window.chrome || {}),
        permissions: {
          async contains() { return localStorage.getItem('__mock_perm_granted__') === '1'; },
          async request() {
            const c = Number(localStorage.getItem('__mock_perm_req_count__') || '0') + 1;
            localStorage.setItem('__mock_perm_req_count__', String(c));
            if (shouldDeny) return false;
            localStorage.setItem('__mock_perm_granted__', '1');
            addedListeners.forEach((fn) => fn({ origins: ['https://www.bing.com/*'] }));
            return true;
          },
          async remove() {
            const c = Number(localStorage.getItem('__mock_perm_rev_count__') || '0') + 1;
            localStorage.setItem('__mock_perm_rev_count__', String(c));
            localStorage.setItem('__mock_perm_granted__', '0');
            removedListeners.forEach((fn) => fn({ origins: ['https://www.bing.com/*'] }));
            return true;
          },
          onAdded: { addListener(fn) { addedListeners.push(fn); } },
          onRemoved: { addListener(fn) { removedListeners.push(fn); } },
        },
      };
    }, { initGranted: granted, shouldDeny: denyRequest });
    return ctx;
  }

  // 1) Acceptance #1: UI in zh-CN & en-US, narrow 320px, keyboard radiogroup, conditional controls, next switch time, dual-source isolation & screenshots
  for (const [locale, variantPath] of [['zh-CN', 'newtab.html'], ['en-US', 'chrome-store/newtab.html']]) {
    const ctx = variantPath.startsWith('chrome-store/')
      ? await createStoreBingContext(locale, { granted: true })
      : await setupContext(browser, { locale, allowDefaultBing: true });
    try {
      const dateKeys = makeLocalDateKeys(3);
      await seedBingState(ctx, `${baseUrl}/${variantPath}`, {
        dateKeys,
        cachedCount: 3,
        bingSwitchMode: 'daily',
        bingDailyAppliedDate: dateKeys[0],
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, (route) => route.abort());

      const page = await ctx.newPage();
      page.on('pageerror', (err) => errors.push(`issue34-ui (${locale}/${variantPath}): ${err.message}`));
      await page.goto(`${baseUrl}/${variantPath}`, { waitUntil: 'networkidle' });

      // Add 2 local wallpapers without switching away from Bing
      await page.evaluate(async ([b64a, b64b]) => {
        await window.__wallpaperAssets.addWallpaper({ id: 'i34-loc-1', name: 'loc1.png', sourcePath: 'loc1.png', data: `data:image/png;base64,${b64a}`, brightness: 0.4, complexity: 0.2 }, null, false);
        await window.__wallpaperAssets.addWallpaper({ id: 'i34-loc-2', name: 'loc2.png', sourcePath: 'loc2.png', data: `data:image/png;base64,${b64b}`, brightness: 0.4, complexity: 0.2 }, null, false);
        document.dispatchEvent(new Event('visibilitychange'));
      }, [pngA.toString('base64'), pngB.toString('base64')]);

      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#bing-source-status.is-active');
      assert.strictEqual(await page.isHidden('#bing-use-source-btn'), true, 'Active Bing source must hide Use This Source button');

      // Keyboard ArrowRight on Bing switch mode radiogroup moves daily -> timed -> fixed
      await page.focus('#bing-switch-mode-options [data-bing-switch-mode="daily"]');
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('#bing-timed-options:not([hidden])');
      assert.strictEqual(await page.isChecked('#bing-auto-replenish-toggle'), false, 'Auto-replenish must default to unchecked');
      await page.click('#bing-rotation-interval-options [data-bing-rotation-interval="24h"]');
      await page.click('#bing-auto-replenish-toggle');
      await page.waitForSelector('#bing-rotation-status:not([hidden])');
      const bingNextText = await page.textContent('#bing-rotation-status');
      assert(/\d{2}:\d{2}/.test(bingNextText), `Bing timed mode must display next switch date & time, got: ${bingNextText}`);

      // Star a Bing image to local while staying on Bing (must NOT switch source!)
      await page.locator('#bing-gallery .bing-thumb .bing-save-btn').first().click();
      await page.waitForFunction(() => document.querySelector('#bing-gallery .bing-thumb .bing-save-btn')?.classList.contains('saved'));
      assert.strictEqual((await page.evaluate(() => window.__wallpaperAssets.getLibrary())).wallpaperSource, 'bing', 'Starring Bing image must not switch source');

      // Browse Local Library and edit Local preferences while staying on Bing
      await page.click('#wallpaper-library-tab');
      await page.waitForSelector('#local-use-source-btn:not([hidden])');
      await page.click('#local-switch-mode-options [data-local-switch-mode="timed"]');
      await page.waitForSelector('#local-timed-options:not([hidden])');
      await page.click('#local-rotation-interval-options [data-local-rotation-interval="2h"]');
      await page.click('#local-rotation-order-options [data-local-rotation-order="random"]');
      const afterEditNonActive = await page.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(afterEditNonActive.wallpaperSource, 'bing', 'Editing non-active local preferences must not switch source');
      assert.strictEqual(afterEditNonActive.bingRotationInterval, '24h', 'Editing local interval must not overwrite Bing interval');
      assert.strictEqual(afterEditNonActive.localRotationInterval, '2h');
      assert.strictEqual(afterEditNonActive.localRotationOrder, 'random');

      // Verify Display tab has no rotation controls
      await page.click('#wallpaper-preferences-tab');
      assert.strictEqual(await page.locator('#wallpaper-preferences-panel [data-rotation]').count(), 0);

      // Narrow 320px viewport overflow check across Bing & Local tabs
      await page.setViewportSize({ width: 320, height: 680 });
      for (const tabSel of ['#wallpaper-bing-tab', '#wallpaper-library-tab']) {
        await page.click(tabSel);
        const noOverflow = await page.$eval('.settings-panes', (el) => el.scrollWidth <= el.clientWidth + 1);
        assert(noOverflow, `Issue #34 narrow 320px overflow on ${tabSel} (${locale})`);
        if (tabSel === '#wallpaper-bing-tab') {
          await maybeScreenshot(page, `issue34-bing-narrow-${locale}.png`);
        }
      }

      // Click Use This Source on Local, reload, and verify both sources preserved their independent preferences
      await page.setViewportSize({ width: 1280, height: 800 });
      const modeTop = () => page.$eval('#local-switch-mode-options', (el) => el.offsetTop);
      await page.focus('#local-use-source-btn');
      const beforeUse = await modeTop();
      await page.keyboard.press('Enter');
      await page.waitForSelector('#local-source-status.is-active');
      assert.strictEqual(await modeTop(), beforeUse, 'Source bar must reserve its height');
      assert(await page.locator('#local-switch-mode-options .active:focus').count(), 'Local action restores focus');
      await maybeScreenshot(page, `issue34-local-${locale}.png`);
      await page.click('#wallpaper-bing-tab');
      await maybeScreenshot(page, `issue34-bing-${locale}.png`);

      await page.reload({ waitUntil: 'networkidle' });
      const reloadedLib = await page.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(reloadedLib.wallpaperSource, 'local');
      assert.strictEqual(reloadedLib.localSwitchMode, 'timed');
      assert.strictEqual(reloadedLib.localRotationInterval, '2h');
      assert.strictEqual(reloadedLib.localRotationOrder, 'random');
      assert.strictEqual(reloadedLib.bingSwitchMode, 'timed');
      assert.strictEqual(reloadedLib.bingRotationInterval, '24h');
      assert.strictEqual(reloadedLib.bingAutoReplenish, true);
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#wallpaper-library-tab.active[aria-current="true"]');
      await page.click('#wallpaper-bing-tab');
      await page.focus('#bing-use-source-btn');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#bing-source-status.is-active');
      assert(await page.locator('#bing-switch-mode-options .active:focus').count(), 'Bing action restores focus');
    } finally {
      await ctx.close();
    }
  }

  // 2) Acceptance #2: Simulated-clock 23:50 scenarios (00:05 replenish vs 23:51 late-feed race) + Daily override / Restore Today / next-day auto-follow
  {
    const t2350 = new Date(2026, 11, 22, 23, 50, 0).getTime();
    const t0005 = new Date(2026, 11, 23, 0, 5, 0).getTime();
    const t2351 = new Date(2026, 11, 23, 23, 51, 0).getTime();

    // 2a: 23:50 timed 24h + autoReplenish=true -> 00:05 keeps wallpaper & 23:50 timestamp while replenishing Day 0
    const ctx0005 = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await installMockClock(ctx0005, t2350);
      await seedBingState(ctx0005, `${baseUrl}/newtab.html`, {
        dateKeys: ['20261222', '20261221'],
        cachedCount: 2,
        bingSwitchMode: 'timed',
        bingRotationInterval: '24h',
        bingRotationOrder: 'sequence',
        bingAutoReplenish: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      // Advance clock to 00:05 next day
      const feedPayload = {
        images: [
          { startdate: '20261223', enddate: '20261223', url: '/th?id=OHR.I34_0_1920x1080.jpg', title: 'Dec 23', copyright: 'Dec 23' },
          { startdate: '20261222', enddate: '20261222', url: '/th?id=OHR.PR33_0_1920x1080.jpg', title: 'Dec 22', copyright: 'Dec 22' },
          { startdate: '20261221', enddate: '20261221', url: '/th?id=OHR.PR33_1_1920x1080.jpg', title: 'Dec 21', copyright: 'Dec 21' },
        ],
      };
      await ctx0005.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngC });
      });

      const page = await ctx0005.newPage();
      page.on('pageerror', (err) => errors.push(`issue34-2350-0005: ${err.message}`));
      await page.addInitScript((ts) => localStorage.setItem('__issue34_mock_now__', String(ts)), t0005);
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.onlineWallpapers.some((w) => w.dateKey === '20261223' && w.hasData);
      });
      const st0005 = await page.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(st0005.activeBingDateKey, '20261222', '00:05 auto-replenish must NOT switch 24h timed wallpaper');
      assert.strictEqual(st0005.bingLastRotationAt, t2350, '00:05 auto-replenish must preserve 23:50 timer start');
    } finally {
      await ctx0005.close();
    }

    // 2b: 23:50 timed 24h + autoReplenish=true -> 23:51 rotates once while feed arrives late; late feed must NOT overwrite rotation or 23:51 timer
    const ctx2351 = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    let releaseLateFeed = () => {};
    try {
      await installMockClock(ctx2351, t2350);
      await seedBingState(ctx2351, `${baseUrl}/newtab.html`, {
        dateKeys: ['20261222', '20261221'],
        cachedCount: 2,
        bingSwitchMode: 'timed',
        bingRotationInterval: '24h',
        bingRotationOrder: 'sequence',
        bingAutoReplenish: true,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      let markLateFeedStarted;
      const lateFeedStarted = new Promise((resolve) => { markLateFeedStarted = resolve; });
      const lateFeedGate = new Promise((resolve) => { releaseLateFeed = resolve; });
      const feedPayload = {
        images: [
          { startdate: '20261223', enddate: '20261223', url: '/th?id=OHR.I34_0_1920x1080.jpg', title: 'Dec 23', copyright: 'Dec 23' },
          { startdate: '20261222', enddate: '20261222', url: '/th?id=OHR.PR33_0_1920x1080.jpg', title: 'Dec 22', copyright: 'Dec 22' },
          { startdate: '20261221', enddate: '20261221', url: '/th?id=OHR.PR33_1_1920x1080.jpg', title: 'Dec 21', copyright: 'Dec 21' },
        ],
      };
      await ctx2351.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          markLateFeedStarted();
          await lateFeedGate;
          await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify(feedPayload) });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngC });
      });

      const page = await ctx2351.newPage();
      page.on('pageerror', (err) => errors.push(`issue34-2350-2351: ${err.message}`));
      await page.addInitScript((ts) => localStorage.setItem('__issue34_mock_now__', String(ts)), t2351);
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await withTimeout(lateFeedStarted, 10000, '23:51 late feed start');
      // Rotation already happened strictly once (20261222 -> 20261221) at t2351
      await waitForAsyncCondition(page, async (expectedTs) => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.activeBingDateKey === '20261221' && lib.bingLastRotationAt === expectedTs;
      }, t2351);
      releaseLateFeed();
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.onlineWallpapers.some((w) => w.dateKey === '20261223' && w.hasData);
      });
      const st2351 = await page.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(st2351.activeBingDateKey, '20261221', 'Late feed returning after 23:51 timed rotation must NOT overwrite rotated wallpaper');
      assert.strictEqual(st2351.bingLastRotationAt, t2351, 'Late feed must preserve 23:51 rotation timestamp');
    } finally {
      releaseLateFeed();
      await ctx2351.close();
    }

    // 2c: Daily mode manual override -> reload unchanged -> Restore Today immediate -> next day foreground return auto-follows
    const day1Ts = new Date(2026, 11, 22, 10, 0, 0).getTime();
    const day2Ts = new Date(2026, 11, 23, 8, 30, 0).getTime();
    const ctxDaily = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await installMockClock(ctxDaily, day1Ts);
      await seedBingState(ctxDaily, `${baseUrl}/newtab.html`, {
        dateKeys: ['20261222', '20261221'],
        cachedCount: 2,
        bingSwitchMode: 'daily',
        bingDailyAppliedDate: '20261222',
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      let feedCount = 0;
      await ctxDaily.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          feedCount += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              images: [
                { startdate: '20261223', enddate: '20261223', url: '/th?id=OHR.Day2_0_1920x1080.jpg', title: 'Dec 23', copyright: 'Dec 23' },
                { startdate: '20261222', enddate: '20261222', url: '/th?id=OHR.PR33_0_1920x1080.jpg', title: 'Dec 22', copyright: 'Dec 22' },
              ],
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngD });
      });

      const page = await ctxDaily.newPage();
      page.on('pageerror', (err) => errors.push(`issue34-daily: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      // Manually select older 20261221
      await page.click('#bing-gallery .bing-thumb[data-date-key="20261221"] [data-bing-action="activate"]');
      await page.waitForSelector('#bing-daily-status-row:not([hidden])');
      await maybeScreenshot(page, 'issue34-bing-daily-override.png');
      await page.reload({ waitUntil: 'networkidle' });
      assert.strictEqual((await page.evaluate(() => window.__wallpaperAssets.getLibrary())).activeBingDateKey, '20261221');
      assert.strictEqual(feedCount, 0, 'Daily manual override reload on same day must reuse cache with 0 feed requests');

      // Click Restore Today -> immediately switches back to 20261222 reusing cache (0 feed requests)
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.focus('#bing-restore-today-btn');
      await page.keyboard.press('Enter');
      await waitForAsyncCondition(page, async () => (await window.__wallpaperAssets.getLibrary()).activeBingDateKey === '20261222');
      assert.strictEqual(await page.isHidden('#bing-daily-status-row'), true);
      assert.strictEqual(feedCount, 0, 'Restore Today on already-synced day must reuse cache');
      assert(await page.locator('#bing-switch-mode-options .active:focus').count(), 'Restore Today restores keyboard focus');

      // Override again on Day 1, then advance clock to Day 2 and return to foreground -> auto-follows Day 2!
      await page.click('#bing-gallery .bing-thumb[data-date-key="20261221"] [data-bing-action="activate"]');
      await page.waitForSelector('#bing-daily-status-row:not([hidden])');
      await page.evaluate((nextTs) => {
        window.__setMockNow(nextTs);
        document.dispatchEvent(new Event('visibilitychange'));
      }, day2Ts);
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.activeBingDateKey === '20261223' && lib.bingDailyAppliedDate === '20261223';
      });
      assert.strictEqual(feedCount, 1, 'Next-day foreground return must fetch Day 2 feed once and follow latest');
    } finally {
      await ctxDaily.close();
    }
  }

  // 3) Acceptance #5 & #6: Offline timed rotation + Chrome Store unauthorized/denied/granted/revoke + zero auto-requests in forbidden states
  {
    const ctxStore = await createStoreBingContext('zh-CN', { granted: false, denyRequest: true });
    try {
      const bingRequests = [];
      await ctxStore.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        bingRequests.push(route.request().url());
        await route.abort();
      });
      const page = await ctxStore.newPage();
      page.on('pageerror', (err) => errors.push(`issue34-store-deny: ${err.message}`));
      await page.goto(`${baseUrl}/chrome-store/newtab.html`, { waitUntil: 'networkidle' });
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      assert.strictEqual(await page.isChecked('#bing-enable-toggle'), false);
      await page.click('#bing-enable-toggle');
      await page.waitForSelector('#toast-region.visible[data-tone="error"]');
      await page.waitForTimeout(200);
      assert.strictEqual(await page.isChecked('#bing-enable-toggle'), false, 'Denied Chrome Store permission must keep Bing off');
      assert.strictEqual(bingRequests.length, 0, 'Unauthorized/denied Chrome Store must make 0 Bing requests');
      const libAfterDeny = await page.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(libAfterDeny.bgMode, 'color', 'Denied permission must keep original solid color background');
    } finally {
      await ctxStore.close();
    }

    // Offline timed rotation + fixed reopen with zero requests
    const ctxOffline = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      const t0 = new Date(2026, 11, 23, 10, 0, 0).getTime();
      await installMockClock(ctxOffline, t0);
      await seedBingState(ctxOffline, `${baseUrl}/newtab.html`, {
        dateKeys: ['20261223', '20261222', '20261221'],
        cachedCount: 3,
        bingSwitchMode: 'timed',
        bingRotationInterval: '1h',
        bingAutoReplenish: false,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      const offlineRequests = [];
      await ctxOffline.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        offlineRequests.push(route.request().url());
        await route.abort('internetdisconnected');
      });
      const page = await ctxOffline.newPage();
      page.on('pageerror', (err) => errors.push(`issue34-offline: ${err.message}`));
      await page.addInitScript((ts) => localStorage.setItem('__issue34_mock_now__', String(ts)), t0 + 65 * 60 * 1000);
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await waitForAsyncCondition(page, async () => (await window.__wallpaperAssets.getLibrary()).activeBingDateKey === '20261222');
      assert.strictEqual(offlineRequests.length, 0, 'Timed mode with autoReplenish=false must make 0 Bing requests');
    } finally {
      await ctxOffline.close();
    }
  }

  // 4) Acceptance #7: Real browser v1 -> v2 migration (all 4 old combos, double reopen, offline timed rotation when old autoDaily=false)
  {
    const ctxMig = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await installMockClock(ctxMig, new Date(2026, 11, 23, 10).getTime());
      const migRequests = [];
      await ctxMig.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        migRequests.push(route.request().url());
        await route.abort('internetdisconnected');
      });
      // Seed a raw v1 IDB library record (no schemaVersion) with wallpaperRotation='24h', bingAutoDaily=false, random mode
      const seedPage = await ctxMig.newPage();
      await seedPage.route('**/js/main.js', (route) => route.fulfill({ contentType: 'application/javascript', body: '' }));
      await seedPage.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await seedPage.evaluate(async ([b64a, b64b]) => {
        localStorage.removeItem('wallpaper-startup-library');
        localStorage.setItem('newtab-setting:bingEnabled', JSON.stringify({ value: true, version: 'mig-v1' }));
        const req = indexedDB.open('willowtab-assets', 3);
        const db = await new Promise((resolve, reject) => {
          req.onupgradeneeded = () => {
            const d = req.result;
            if (!d.objectStoreNames.contains('wallpapers')) d.createObjectStore('wallpapers', { keyPath: 'id' });
            if (!d.objectStoreNames.contains('library')) d.createObjectStore('library');
            if (!d.objectStoreNames.contains('thumbnails')) d.createObjectStore('thumbnails');
            if (!d.objectStoreNames.contains('onlineWallpapers')) d.createObjectStore('onlineWallpapers', { keyPath: 'id' });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const now = Date.now();
        const tx = db.transaction(['library', 'onlineWallpapers'], 'readwrite');
        tx.objectStore('onlineWallpapers').put({
          id: 'bing:20261223', provider: 'bing', dateKey: '20261223', title: 'M0', fetchedAt: now, hasData: true, data: `data:image/png;base64,${b64a}`,
        });
        tx.objectStore('onlineWallpapers').put({
          id: 'bing:20261222', provider: 'bing', dateKey: '20261222', title: 'M1', fetchedAt: now, hasData: true, data: `data:image/png;base64,${b64b}`,
        });
        tx.objectStore('library').put({
          revision: 5,
          bgMode: 'wallpaper',
          wallpaperSource: 'bing',
          bingEnabled: true,
          bingAutoDaily: false,
          wallpaperRotation: '24h',
          wallpaperRotationMode: 'random',
          lastWallpaperRotationAt: now - 3_600_000,
          activeBingDateKey: '20261223',
          bingLastSyncDate: '20261222',
          showWallpaperAttribution: false,
          wallpapers: [],
          activeWallpaperId: '',
          onlineWallpapers: [
            { id: 'bing:20261223', dateKey: '20261223', title: 'M0', fetchedAt: now, hasData: true },
            { id: 'bing:20261222', dateKey: '20261222', title: 'M1', fetchedAt: now, hasData: true },
          ],
        }, 'state');
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
        db.close();
      }, [pngA.toString('base64'), pngB.toString('base64')]);
      await seedPage.close();

      // Open two pages concurrently to exercise concurrent migration idempotency + zero requests
      const [p1, p2] = await Promise.all([ctxMig.newPage(), ctxMig.newPage()]);
      p1.on('pageerror', (err) => errors.push(`issue34-mig p1: ${err.message}`));
      p2.on('pageerror', (err) => errors.push(`issue34-mig p2: ${err.message}`));
      await Promise.all([
        p1.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' }),
        p2.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' }),
      ]);
      const lib1 = await p1.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(lib1.schemaVersion, 2);
      assert.strictEqual(lib1.bingSwitchMode, 'timed');
      assert.strictEqual(lib1.bingAutoReplenish, false, 'Old autoDaily=false must keep autoReplenish=false');
      assert.strictEqual(lib1.bingRotationInterval, '24h');
      assert.strictEqual(lib1.bingRotationOrder, 'random');
      assert.strictEqual(lib1.localSwitchMode, 'timed');
      assert.strictEqual(lib1.localRotationInterval, '24h');
      assert.strictEqual(lib1.localLastRotationAt, 0, 'Inactive local source must not inherit timer');
      assert(lib1.bingLastRotationAt > 0, 'Active Bing timed source must inherit timer');
      assert.strictEqual(migRequests.length, 0, 'Migration with old autoDaily=false must make 0 Bing requests');

      // Reload twice and verify offline timed rotation still works with zero requests
      await p1.reload({ waitUntil: 'networkidle' });
      await p1.reload({ waitUntil: 'networkidle' });
      const libReloaded = await p1.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(libReloaded.revision, lib1.revision, 'Reopening migrated tab twice must not re-migrate');
      const rotatedOffline = await p1.evaluate(async () => {
        const res = await window.__wallpaperAssets.rotateIfDue(Date.now() + 25 * 60 * 60 * 1000);
        return res.state;
      });
      assert.strictEqual(rotatedOffline.activeBingDateKey, '20261222', 'Migrated old autoDaily=false user must still rotate offline');
      assert.strictEqual(migRequests.length, 0, 'Offline timed rotation after migration must make 0 Bing requests');
    } finally {
      await ctxMig.close();
    }
  }

  // 5) PR #35 review regressions: P1 empty activeBingDateKey + timed rotation, P2 daily pick race & mid-download rotateIfDue, P3 pill slide animation
  {
    // 5a: P1 — Empty activeBingDateKey initialized on Refresh Gallery -> gallery highlight, random queue excludes active, reload rotates past interval
    const tStart = new Date(2026, 11, 23, 9, 0, 0).getTime();
    const ctxP1 = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    try {
      await installMockClock(ctxP1, tStart);
      await seedBingState(ctxP1, `${baseUrl}/newtab.html`, {
        dateKeys: [],
        cachedCount: 0,
        bingSwitchMode: 'timed',
        bingRotationInterval: '1h',
        bingRotationOrder: 'random',
        bingAutoReplenish: false,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
        bingLastSyncDate: '',
        activeBingDateKey: '',
      });
      await ctxP1.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              images: [
                { startdate: '20261223', enddate: '20261223', url: '/th?id=OHR.P1_0_1920x1080.jpg', title: 'P1 Day 0', copyright: 'P1 Day 0' },
                { startdate: '20261222', enddate: '20261222', url: '/th?id=OHR.P1_1_1920x1080.jpg', title: 'P1 Day 1', copyright: 'P1 Day 1' },
                { startdate: '20261221', enddate: '20261221', url: '/th?id=OHR.P1_2_1920x1080.jpg', title: 'P1 Day 2', copyright: 'P1 Day 2' },
              ],
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngA });
      });

      const page = await ctxP1.newPage();
      page.on('pageerror', (err) => errors.push(`pr35-p1: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.click('#bing-refresh-btn');
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.onlineWallpapers.length === 3 && lib.onlineWallpapers.every((w) => w.hasData);
      });

      const afterRefresh = await page.evaluate(async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        const activeCards = Array.from(document.querySelectorAll('#bing-gallery .bing-thumb.active')).map((el) => el.dataset.dateKey);
        return { activeBingDateKey: lib.activeBingDateKey, bingRandomQueue: lib.bingRandomQueue, activeCards };
      });
      assert.strictEqual(afterRefresh.activeBingDateKey, '20261223', 'Refresh Gallery from empty state must initialize activeBingDateKey');
      assert.deepStrictEqual(afterRefresh.activeCards, ['20261223'], 'Bing gallery must highlight initialized active card');
      assert.strictEqual(afterRefresh.bingRandomQueue.includes('20261223'), false, 'Initial random queue must exclude initialized active image');

      // Advance past 1h interval and reload -> real canRotateWallpaper() + rotateIfDue must rotate away from 20261223
      await page.addInitScript((ts) => localStorage.setItem('__issue34_mock_now__', String(ts)), tStart + 65 * 60 * 1000);
      await page.reload({ waitUntil: 'networkidle' });
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.activeBingDateKey && lib.activeBingDateKey !== '20261223';
      });
    } finally {
      await ctxP1.close();
    }

    // 5b: P2 (#2) — Manual pick of uncached 404 image during cross-day daily auto-sync preserves original wallpaper & makes 0 remaining downloads
    const tDay1 = new Date(2026, 11, 22, 10, 0, 0).getTime();
    const tDay2 = new Date(2026, 11, 23, 10, 0, 0).getTime();
    const ctxRace = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    let releaseD0 = () => {};
    try {
      await installMockClock(ctxRace, tDay1);
      await seedBingState(ctxRace, `${baseUrl}/newtab.html`, {
        dateKeys: ['20261222'],
        cachedCount: 1,
        bingSwitchMode: 'daily',
        bingDailyAppliedDate: '20261222',
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      let markD0Started;
      const d0Started = new Promise((resolve) => { markD0Started = resolve; });
      const d0Gate = new Promise((resolve) => { releaseD0 = resolve; });
      const requestedImageUrls = [];
      await ctxRace.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        if (url.includes('HPImageArchive.aspx')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              images: [
                { startdate: '20261223', enddate: '20261223', url: '/th?id=OHR.Race_D0_1920x1080.jpg', title: 'Race D0', copyright: 'Race D0' },
                { startdate: '20261222', enddate: '20261222', url: '/th?id=OHR.PR33_0_1920x1080.jpg', title: 'Race D1', copyright: 'Race D1' },
                { startdate: '20261221', enddate: '20261221', url: '/th?id=OHR.Race_D2_1920x1080.jpg', title: 'Race D2', copyright: 'Race D2' },
                { startdate: '20261220', enddate: '20261220', url: '/th?id=OHR.Race_D3_1920x1080.jpg', title: 'Race D3', copyright: 'Race D3' },
              ],
            }),
          });
          return;
        }
        requestedImageUrls.push(url);
        if (url.includes('Race_D0')) {
          markD0Started();
          await d0Gate;
          await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngB }).catch(() => {});
          return;
        }
        if (url.includes('Race_D2')) {
          await route.fulfill({ status: 404, contentType: 'text/plain', headers: corsHeaders, body: 'Not Found' });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngC });
      });

      const page = await ctxRace.newPage();
      page.on('pageerror', (err) => errors.push(`pr35-p2-race: ${err.message}`));
      await page.addInitScript((ts) => localStorage.setItem('__issue34_mock_now__', String(ts)), tDay2);
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await withTimeout(d0Started, 10000, 'PR35 race D0 request');
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#bing-gallery .bing-thumb[data-date-key="20261221"]');
      await page.click('#bing-gallery .bing-thumb[data-date-key="20261221"] [data-bing-action="activate"]');
      await page.waitForSelector('#toast-region.visible[data-tone="error"]');
      releaseD0();
      await page.waitForTimeout(250);

      const raceLib = await page.evaluate(() => window.__wallpaperAssets.getLibrary());
      assert.strictEqual(raceLib.activeBingDateKey, '20261222', 'Failed manual pick during daily sync must keep original 20261222 wallpaper');
      assert.strictEqual(raceLib.bingDailyAppliedDate, '20261222', 'Aborted daily sync must not mark 20261223 applied');
      assert.strictEqual(requestedImageUrls.some((u) => u.includes('Race_D3')), false, 'Aborted daily sync must not download remaining background items');
    } finally {
      releaseD0();
      await ctxRace.close();
    }

    // 5c: P2 (#3) + P3 — Timed rotateIfDue mid-pick must not reject user's uncached pick; segmented control clicks preserve sliding animation
    const tTimed = new Date(2026, 11, 23, 12, 0, 0).getTime();
    const ctxAnim = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    let releasePick = () => {};
    try {
      await installMockClock(ctxAnim, tTimed);
      await seedBingState(ctxAnim, `${baseUrl}/newtab.html`, {
        dateKeys: ['20261223', '20261222', '20261221'],
        cachedCount: 2,
        bingSwitchMode: 'timed',
        bingRotationInterval: '1h',
        bingRotationOrder: 'sequence',
        bingAutoReplenish: false,
        bgMode: 'wallpaper',
        wallpaperSource: 'bing',
        bingEnabled: true,
      });
      let markPickStarted;
      const pickStarted = new Promise((resolve) => { markPickStarted = resolve; });
      const pickGate = new Promise((resolve) => { releasePick = resolve; });
      await ctxAnim.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        markPickStarted();
        await pickGate;
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngD });
      });

      const page = await ctxAnim.newPage();
      page.on('pageerror', (err) => errors.push(`pr35-p2-p3: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'networkidle' });
      await openSettings(page);
      await page.click('#settings-tab-wallpaper');
      await page.waitForSelector('#bing-gallery .bing-thumb[data-date-key="20261221"]');

      // Click uncached 20261221, trigger rotateIfDue while downloading, then release image -> 20261221 must still commit!
      await page.click('#bing-gallery .bing-thumb[data-date-key="20261221"] [data-bing-action="activate"]');
      await withTimeout(pickStarted, 10000, 'PR35 uncached pick start');
      const midRotateKey = await page.evaluate(async (ts) => {
        const res = await window.__wallpaperAssets.rotateIfDue(ts);
        return res.state.activeBingDateKey;
      }, tTimed + 2 * 60 * 60 * 1000);
      assert.strictEqual(midRotateKey, '20261222', 'Background timed rotation should advance to 20261222 mid-download');
      releasePick();
      await waitForAsyncCondition(page, async () => (await window.__wallpaperAssets.getLibrary()).activeBingDateKey === '20261221');

      // P3: Verify clicking segmented controls in Bing & Local panels does NOT stamp .is-instant on the clicked control
      await page.evaluate(() => {
        window.__pr35InstantHits = {};
        const instrumentIndicator = (containerId) => {
          const indicator = document.querySelector(`#${containerId} > .segment-indicator`);
          if (!indicator) return;
          window.__pr35InstantHits[containerId] = 0;
          const origAdd = indicator.classList.add.bind(indicator.classList);
          indicator.classList.add = (...tokens) => {
            if (tokens.includes('is-instant')) {
              window.__pr35InstantHits[containerId] += 1;
            }
            return origAdd(...tokens);
          };
        };
        instrumentIndicator('bing-switch-mode-options');
        instrumentIndicator('bing-rotation-interval-options');
      });
      await page.click('#bing-rotation-interval-options [data-bing-rotation-interval="2h"]');
      const intervalClickHits = await page.evaluate(() => window.__pr35InstantHits['bing-rotation-interval-options']);
      assert.strictEqual(intervalClickHits, 0, 'Clicking Bing rotation interval must not stamp .is-instant on pill');

      await page.click('#bing-switch-mode-options [data-bing-switch-mode="fixed"]');
      await page.click('#bing-switch-mode-options [data-bing-switch-mode="timed"]');
      await page.waitForSelector('#bing-timed-options:not([hidden])');
      const bingAnimState = await page.evaluate(() => {
        const timedIndicator = document.querySelector('#bing-rotation-interval-options > .segment-indicator');
        return {
          hits: { ...window.__pr35InstantHits },
          timedVisible: timedIndicator?.classList.contains('is-visible'),
          timedWidth: parseFloat(timedIndicator?.style.width || '0'),
        };
      });
      assert.strictEqual(bingAnimState.hits['bing-switch-mode-options'], 0, 'Clicking Bing switch mode must not stamp .is-instant on pill');
      assert(bingAnimState.hits['bing-rotation-interval-options'] >= 1, 'Re-revealing #bing-timed-options should snap newly visible interval pill');
      assert.strictEqual(bingAnimState.timedVisible, true, 'Re-revealing #bing-timed-options must keep interval pill visible');
      assert(bingAnimState.timedWidth > 0, `Re-revealing #bing-timed-options must measure interval pill width, got ${bingAnimState.timedWidth}`);

      await page.click('#wallpaper-library-tab');
      await page.waitForSelector('#local-switch-mode-options > .segment-indicator.is-visible');
      await page.evaluate(() => {
        window.__pr35LocalInstantHits = 0;
        const indicator = document.querySelector('#local-switch-mode-options > .segment-indicator');
        const origAdd = indicator.classList.add.bind(indicator.classList);
        indicator.classList.add = (...tokens) => {
          if (tokens.includes('is-instant')) window.__pr35LocalInstantHits += 1;
          return origAdd(...tokens);
        };
      });
      await page.click('#local-switch-mode-options [data-local-switch-mode="timed"]');
      await page.waitForSelector('#local-timed-options:not([hidden])');
      const localAnimState = await page.evaluate(() => {
        const localIntervalInd = document.querySelector('#local-rotation-interval-options > .segment-indicator');
        return {
          hits: window.__pr35LocalInstantHits,
          intervalVisible: localIntervalInd?.classList.contains('is-visible'),
          intervalWidth: parseFloat(localIntervalInd?.style.width || '0'),
        };
      });
      assert.strictEqual(localAnimState.hits, 0, 'Clicking Local switch mode must not stamp .is-instant on pill');
      assert.strictEqual(localAnimState.intervalVisible, true, 'Revealing #local-timed-options must position interval pill');
      assert(localAnimState.intervalWidth > 0, `Revealing #local-timed-options must measure interval pill width, got ${localAnimState.intervalWidth}`);
    } finally {
      releasePick();
      await ctxAnim.close();
    }

    // 5d: Plan B regression — zh-CN prefers cn.bing.com, stalled UHD times out and falls back to 1080p cleanly
    const ctxFallback = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 2,
      colorScheme: 'light',
    });
    let releaseHungUhd = () => {};
    try {
      await installMockClock(ctxFallback, new Date(2026, 11, 23, 10).getTime());
      await ctxFallback.addInitScript(() => {
        localStorage.setItem('willowtab-onboarding-v1', '1');
      });
      const seenUrls = [];
      const hungUhdGate = new Promise((resolve) => { releaseHungUhd = resolve; });
      await ctxFallback.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        const url = route.request().url();
        seenUrls.push(url);
        if (url.includes('HPImageArchive.aspx')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              images: [
                {
                  startdate: '20261223',
                  enddate: '20261223',
                  urlbase: '/th?id=OHR.UhdTimeout',
                  url: '/th?id=OHR.UhdTimeout_1920x1080.jpg',
                  title: 'UHD Timeout Test',
                  copyright: 'UHD Timeout Test',
                },
              ],
            }),
          });
          return;
        }
        if (url.includes('_UHD.jpg')) {
          await hungUhdGate;
          await route.abort().catch(() => {});
          return;
        }
        await route.fulfill({ status: 200, contentType: 'image/png', headers: corsHeaders, body: pngA });
      });

      const page = await ctxFallback.newPage();
      page.on('pageerror', (err) => errors.push(`planb-uhd-fallback: ${err.message}`));
      await page.goto(`${baseUrl}/newtab.html`, { waitUntil: 'domcontentloaded' });
      await waitForAsyncCondition(page, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.activeBingDateKey === '20261223' && lib.onlineWallpapers.some((w) => w.dateKey === '20261223' && w.hasData);
      }, undefined, 15000);
      assert(seenUrls[0].startsWith('https://cn.bing.com/HPImageArchive.aspx'), `zh-CN must fetch feed from cn.bing.com first, got ${seenUrls[0]}`);
      assert(seenUrls.some((u) => u.startsWith('https://cn.bing.com/') && u.includes('_UHD.jpg')), `HiDPI screen must attempt UHD first: ${JSON.stringify(seenUrls)}`);
      assert(seenUrls.some((u) => u.startsWith('https://cn.bing.com/') && u.includes('_1920x1080.jpg')), `Timed-out UHD must fall back to 1080p: ${JSON.stringify(seenUrls)}`);
    } finally {
      releaseHungUhd();
      await ctxFallback.close();
    }
  }

  // The peer sees the permission preference before the granting tab has finished its recheck.
  {
    const ctx = await createStoreBingContext();
    try {
      const [owner, peer] = await Promise.all([ctx.newPage(), ctx.newPage()]);
      const storeUrl = `${baseUrl}/chrome-store/newtab.html`;
      const [today] = makeLocalDateKeys(1);
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, (route) => (
        route.request().url().includes('HPImageArchive')
          ? route.fulfill({ headers: corsHeaders, json: { images: [{ enddate: today, url: '/th?id=OHR.First_1920x1080.jpg' }] } })
          : route.fulfill({ headers: corsHeaders, contentType: 'image/png', body: pngA })
      ));
      await owner.goto(storeUrl, { waitUntil: 'networkidle' });
      await owner.evaluate(async () => {
        await window.__wallpaperAssets.setBingSwitchConfig({ bingSwitchMode: 'fixed' });
        const contains = chrome.permissions.contains;
        chrome.permissions.contains = async (...args) => {
          if (window.__willowPreferences.readEntry('bingEnabled').value && !window.__resumeGrant) {
            await new Promise((resolve) => { window.__resumeGrant = resolve; });
          }
          return contains(...args);
        };
      });
      await peer.goto(storeUrl, { waitUntil: 'networkidle' });
      await openSettings(owner);
      await owner.click('#settings-tab-wallpaper');
      await owner.click('#bing-enable-toggle');
      await owner.waitForFunction(() => Boolean(window.__resumeGrant));
      await peer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await peer.waitForTimeout(120);
      assert.strictEqual(await peer.evaluate(async () => (await window.__wallpaperAssets.getLibrary()).bingHasEverEnabled), false);
      await owner.evaluate(() => window.__resumeGrant());
      await waitForAsyncCondition(peer, async () => {
        const lib = await window.__wallpaperAssets.getLibrary();
        return lib.bingHasEverEnabled && lib.bingSwitchMode === 'daily' && lib.activeBingDateKey;
      });
    } finally {
      await ctx.close();
    }
  }

  // Deliberately hold network responses so the order does not depend on machine speed.
  for (const scenario of ['two-picks', 'auto-pick', 'hidden', 'replenish', 'local-pick']) {
    const ctx = await setupContext(browser, { locale: 'zh-CN', allowDefaultBing: true });
    const held = [];
    const started = new Map();
    try {
      const keys = makeLocalDateKeys(3);
      const auto = scenario === 'auto-pick' || scenario === 'hidden';
      const local = scenario === 'local-pick';
      const url = `${baseUrl}/newtab.html`;
      await seedBingState(ctx, url, {
        dateKeys: keys, cachedCount: 1,
        bingSwitchMode: auto ? 'daily' : (scenario === 'replenish' ? 'timed' : 'fixed'),
        bingDailyAppliedDate: keys[0],
      });
      await ctx.route(/^https:\/\/(?:www|cn)\.bing\.com\//, async (route) => {
        await new Promise((resolve) => {
          held.push(resolve);
          const index = Number(/PR33_(\d+)_/.exec(route.request().url())?.[1]);
          started.get(index)?.();
        });
        await route.fulfill({ headers: corsHeaders, contentType: 'image/png', body: pngA }).catch(() => {});
      });
      const a = await ctx.newPage();
      const open = async (p) => {
        p.on('pageerror', (err) => errors.push(`review ${scenario}: ${err.message}`));
        await p.goto(url, { waitUntil: 'domcontentloaded' });
        await openSettings(p);
        await p.click('#settings-tab-wallpaper');
        await p.click('#wallpaper-bing-tab');
      };
      const pick = async (p, i) => p.click(`#bing-gallery [data-date-key="${keys[i]}"] [data-bing-action="activate"]`);
      const waitRequest = (i) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${scenario}: missing image request ${i}`)), 8000);
        started.set(i, () => {
          clearTimeout(timer);
          resolve();
        });
      });
      const first = waitRequest(1);
      await open(a);
      if (local) {
        await a.evaluate(async (base64) => {
          for (const id of ['local-a', 'local-b']) {
            await window.__wallpaperAssets.addWallpaper({ id, name: id, data: 'data:image/png;base64,' + base64 }, null, id === 'local-a');
          }
          document.dispatchEvent(new Event('visibilitychange'));
        }, pngA.toString('base64'));
        await a.waitForSelector('#local-source-status.is-active');
      }
      if (!auto) await pick(a, 1);
      await first;
      const library = () => a.evaluate(() => window.__wallpaperAssets.getLibrary());
      if (scenario === 'hidden') {
        await a.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
      } else if (local || scenario === 'two-picks') {
        const b = await ctx.newPage();
        await open(b);
        if (local) {
          await b.click('#wallpaper-library-tab');
          await b.locator('.wallpaper-thumb', { hasText: 'local-b' }).locator('.wallpaper-thumb-main').click();
        } else {
          await Promise.all([waitRequest(2), pick(b, 2)]);
        }
        await a.waitForSelector('#bing-gallery [aria-busy="true"]', { state: 'detached', timeout: 5000 });
      } else if (scenario === 'auto-pick') {
        await Promise.all([waitRequest(1), pick(a, 1)]);
      } else {
        await a.click('#bing-auto-replenish-toggle');
        await waitForAsyncCondition(a, async () => (await window.__wallpaperAssets.getLibrary()).bingAutoReplenish);
      }
      held[0]();
      if (local || scenario === 'hidden') {
        await a.waitForTimeout(150);
        const lib = await library();
        assert.strictEqual(lib.onlineWallpapers[1].hasData, false, scenario + ' must abort stale downloads');
        if (local) assert.strictEqual(lib.activeWallpaperId, 'local-b');
        else assert.strictEqual(held.length, 1);
      } else {
        if (scenario === 'two-picks') assert.strictEqual((await library()).activeBingDateKey, keys[0]);
        held[1]?.();
        await waitForAsyncCondition(a, async (key) => (await window.__wallpaperAssets.getLibrary()).activeBingDateKey === key,
          keys[scenario === 'two-picks' ? 2 : 1], 6000);
      }
    } finally {
      held.forEach((release) => release());
      await ctx.close();
    }
  }

  console.log('#issue34 wallpaper switch modes E2E passed');
}

main().catch((error) => {
  console.error(`E2E validation failed: ${error.stack || error.message}`);
  process.exit(1);
});
