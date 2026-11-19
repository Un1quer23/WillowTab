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

    // Check aria-valuetext on overlay slider & zero-shadow wallpaper search focus fallback
    await page.click('#wallpaper-preferences-tab');
    const overlayVal = await page.evaluate(() => document.getElementById('overlay-slider').getAttribute('aria-valuetext'));
    assert.strictEqual(overlayVal, '25%');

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
      return {
        countText: count.textContent,
        addText: addSpan.textContent,
        countClipped: count.scrollWidth > count.clientWidth + 1,
        addClipped: addSpan.scrollWidth > addBtn.clientWidth + 1,
      };
    });
    assert.strictEqual(narrowClip.countClipped, false, `340px EN count clipped: "${narrowClip.countText}"`);
    assert.strictEqual(narrowClip.addClipped, false, `340px EN add button clipped: "${narrowClip.addText}"`);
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

    assert.strictEqual(errors.length, 0, `Unexpected browser errors:\n${errors.join('\n')}`);
    console.log('E2E validation passed across generic, chrome-store, narrow EN, and dark privacy-policy.');
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((error) => {
  console.error(`E2E validation failed: ${error.stack || error.message}`);
  process.exit(1);
});
