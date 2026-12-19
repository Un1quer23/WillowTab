const assert = require('assert');
const fs = require('fs');
const path = require('path');
const color = require('../js/color.js');
const wallpaperColor = require('../js/wallpaper-color.js');

const WALLPAPER_TARGET = 4.5;
const WALLPAPER_TIME_TARGET = 4.5;
const WALLPAPER_LIGHT_CONTROL_COLOR = '#132336';
const WALLPAPER_DARK_CONTROL_COLOR = '#f4f8fc';

const root = path.resolve(__dirname, '..');
const styleSource = fs.readFileSync(path.join(root, 'css', 'style.css'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'newtab.html'), 'utf8');

assert.match(
  styleSource,
  /@layer\s+reset,\s*tokens,\s*base,\s*components,\s*modes,\s*states,\s*utilities;/,
  'css/style.css must declare the @layer cascade architecture',
);

assert.doesNotMatch(htmlSource, /type="color"|custom-color-hue|custom-color-hex/, 'Legacy unrestricted color inputs must be removed');
assert.match(
  styleSource,
  /body:not\(\.has-wallpaper\)\s+\.panel-overlay\s*\{[^}]*background:\s*transparent;/,
  'Theme previews must not be darkened by the settings overlay',
);
assert.match(
  styleSource,
  /\.search-input-wrapper:has\([^)]*:focus\)::after\s*\{[^}]*border-color:\s*var\(--wallpaper-search-focus-stroke\);/,
  'Wallpaper mode search input must retain a focus border even when shadow is 0',
);
assert.doesNotMatch(
  styleSource,
  /body\.has-wallpaper\s+\.settings-panel[\s\S]*?background:\s*#F5F5DC/i,
  'Wallpaper mode must not force a light #F5F5DC settings panel over dark mode',
);

const UNUSED_VARS = [
  '--accent-hover',
  '--accent-text',
  '--canvas-control-color',
  '--panel-warning-text',
  '--wallpaper-search-control-hover-color',
  '--wallpaper-search-control-focus-color',
];
for (const unused of UNUSED_VARS) {
  assert(!styleSource.includes(unused), `Unused CSS variable ${unused} must be removed`);
}

function extractBlock(pattern, name) {
  const match = styleSource.match(pattern);
  assert(match, `${name} token block was not found in css/style.css`);
  return match[1];
}

function parseTokens(block) {
  const tokens = {};
  for (const match of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/gi)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function contrastHex(fg, bg) {
  const a = color.parseHex(fg);
  const b = color.parseHex(bg);
  assert(a && b, `Expected hex colors for contrast check, got ${fg} and ${bg}`);
  return color.contrast(a, b);
}

// Validate curated Light (6) and Dark (4) palettes defined in CSS tokens match JS presets & contrast targets.
const expectedLightIds = ['sky-aero', 'aqua-mint', 'meadow-breeze', 'morning-pearl', 'iris-mist', 'sunlit-peach'];
const expectedDarkIds = ['midnight-aero', 'aurora-teal', 'twilight-iris', 'obsidian-glass'];

assert.deepStrictEqual(color.LIGHT_PRESETS.map((p) => p.id), expectedLightIds);
assert.deepStrictEqual(color.DARK_PRESETS.map((p) => p.id), expectedDarkIds);

for (const preset of color.LIGHT_PRESETS) {
  const block = extractBlock(
    new RegExp(`html\\[data-color-scheme="light"\\]\\[data-palette="${preset.id}"\\]\\s*\\{([\\s\\S]*?)\\r?\\n\\s*\\}`),
    `Light palette ${preset.id}`,
  );
  const tokens = parseTokens(block);
  assert.strictEqual(tokens['bg-primary'].toLowerCase(), preset.swatch.toLowerCase(), `Light ${preset.id} swatch mismatch`);

  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-primary']) >= 6.0, `Light ${preset.id} clock vs bg-primary < 6.0`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-tertiary']) >= 6.0, `Light ${preset.id} clock vs bg-tertiary < 6.0`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['input-bg']) >= 9.0, `Light ${preset.id} flip card contrast < 9.0`);
  assert(contrastHex(tokens['canvas-text-primary'], tokens['bg-primary']) >= 4.5, `Light ${preset.id} textPrimary < 4.5`);
  assert(contrastHex(tokens['canvas-text-secondary'], tokens['bg-primary']) >= 4.5, `Light ${preset.id} textSecondary < 4.5`);
  assert(contrastHex(tokens['search-input-text'], tokens['input-bg']) >= 7.0, `Light ${preset.id} searchText < 7.0`);
  assert(contrastHex(tokens['search-placeholder-color'], tokens['input-bg']) >= 4.5, `Light ${preset.id} placeholder < 4.5`);
  const lightMottoRatio = contrastHex(tokens['motto-text'], tokens['input-bg']);
  assert(lightMottoRatio >= 2.4 && lightMottoRatio <= 3.5, `Light ${preset.id} motto contrast ${lightMottoRatio.toFixed(2)} out of [2.4, 3.5]`);
  assert(contrastHex(tokens['search-control-color'], tokens['input-bg']) >= 4.5, `Light ${preset.id} searchControl < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['bg-primary']) >= 4.5, `Light ${preset.id} accent vs bg < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['input-bg']) >= 4.5, `Light ${preset.id} accent vs input < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['search-control-hover-surface']) >= 4.5, `Light ${preset.id} accent vs hoverSurface < 4.5`);
  assert(contrastHex(tokens['search-selected-text'], tokens['search-selected-surface']) >= 4.5, `Light ${preset.id} selected < 4.5`);
}

for (const preset of color.DARK_PRESETS) {
  const block = extractBlock(
    new RegExp(`html\\[data-color-scheme="dark"\\]\\[data-palette="${preset.id}"\\]\\s*\\{([\\s\\S]*?)\\r?\\n\\s*\\}`),
    `Dark palette ${preset.id}`,
  );
  const tokens = parseTokens(block);
  assert.strictEqual(tokens['bg-primary'].toLowerCase(), preset.swatch.toLowerCase(), `Dark ${preset.id} swatch mismatch`);

  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-primary']) >= 6.0, `Dark ${preset.id} clock vs bg-primary < 6.0`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-tertiary']) >= 6.0, `Dark ${preset.id} clock vs bg-tertiary < 6.0`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['input-bg']) >= 9.0, `Dark ${preset.id} flip card contrast < 9.0`);
  assert(contrastHex(tokens['canvas-text-primary'], tokens['bg-primary']) >= 4.5, `Dark ${preset.id} textPrimary < 4.5`);
  assert(contrastHex(tokens['canvas-text-secondary'], tokens['bg-primary']) >= 4.5, `Dark ${preset.id} textSecondary < 4.5`);
  assert(contrastHex(tokens['search-input-text'], tokens['input-bg']) >= 7.0, `Dark ${preset.id} searchText < 7.0`);
  assert(contrastHex(tokens['search-placeholder-color'], tokens['input-bg']) >= 4.5, `Dark ${preset.id} placeholder < 4.5`);
  const darkMottoRatio = contrastHex(tokens['motto-text'], tokens['input-bg']);
  assert(darkMottoRatio >= 2.4 && darkMottoRatio <= 3.5, `Dark ${preset.id} motto contrast ${darkMottoRatio.toFixed(2)} out of [2.4, 3.5]`);
  assert(contrastHex(tokens['search-control-color'], tokens['input-bg']) >= 4.5, `Dark ${preset.id} searchControl < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['bg-primary']) >= 4.5, `Dark ${preset.id} accent vs bg < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['input-bg']) >= 4.5, `Dark ${preset.id} accent vs input < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['search-control-hover-surface']) >= 4.5, `Dark ${preset.id} accent vs hoverSurface < 4.5`);
  assert(contrastHex(tokens['search-selected-text'], tokens['search-selected-surface']) >= 4.5, `Dark ${preset.id} selected < 4.5`);
}

// Validate Light & Dark panel, toast, danger, segment, and focus ring tokens.
const lightPanelBlock = extractBlock(/html\[data-color-scheme="light"\]\s*\{([\s\S]*?)\r?\n\s*\}/, 'Light panel');
const darkPanelBlock = extractBlock(/html\[data-color-scheme="dark"\]\s*\{([\s\S]*?)\r?\n\s*\}/, 'Dark panel');
const lightPanel = parseTokens(lightPanelBlock);
const darkPanel = parseTokens(darkPanelBlock);

for (const [name, p, minText] of [['Light panel', lightPanel, 4.5], ['Dark panel', darkPanel, 6.0]]) {
  assert(contrastHex(p['panel-text-primary'], p['panel-bg']) >= minText, `${name} primary text`);
  assert(contrastHex(p['panel-text-secondary'], p['panel-bg']) >= minText, `${name} secondary text`);
  assert(contrastHex(p['panel-control-text'], p['panel-input-bg']) >= minText, `${name} control text`);
  assert(contrastHex(p['panel-accent-text'], p['panel-bg-secondary']) >= minText, `${name} accent text`);
  assert(contrastHex(p['danger-text'], p['panel-bg-secondary']) >= minText, `${name} danger text`);
  assert(contrastHex(p['danger-border'], p['panel-bg']) >= 3.0, `${name} danger border`);
  assert(contrastHex(p['segment-selected-text'], p['segment-selected-bg']) >= 4.5, `${name} segment selected text`);
  assert(contrastHex(p['toast-text'], p['toast-bg']) >= 7.0, `${name} toast contrast`);
  assert(contrastHex(p['focus-ring-outer'], p['focus-ring-inner']) >= 10.0, `${name} double focus ring self-contrast`);
  const vsSelected = Math.max(
    contrastHex(p['focus-ring-outer'], p['segment-selected-bg']),
    contrastHex(p['focus-ring-inner'], p['segment-selected-bg']),
  );
  assert(vsSelected >= 4.5, `${name} focus ring against active segment must be >= 4.5:1`);
}

// Wallpaper contrast solver suite (Aero endpoints, no artificial contrast tightening).
const wallpaperCases = {
  light: [{ r: 245, g: 245, b: 245 }, { r: 255, g: 255, b: 255 }],
  dark: [{ r: 8, g: 8, b: 8 }, { r: 24, g: 24, b: 24 }],
  split: [{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }],
  highComplexity: [
    { r: 12, g: 20, b: 30 },
    { r: 48, g: 38, b: 32 },
    { r: 205, g: 190, b: 160 },
    { r: 245, g: 248, b: 250 },
  ],
};

function analysisFor(surfaces) {
  return {
    normal: { surfaces },
    hover: { surfaces },
  };
}

function assertWallpaperResult(name, result) {
  assert(
    !['#000000', '#ffffff'].includes(result.color),
    `${name} must retain a balanced Aero endpoint`,
  );
  assert.strictEqual(result.scrimAlpha, 0, `${name} must not receive a local scrim`);
  assert.strictEqual(result.scrim, 'rgba(0, 0, 0, 0.0000)', `${name} scrim must stay transparent`);
  assert.strictEqual(result.target, WALLPAPER_TARGET, `${name} target is incorrect`);
  assert.strictEqual(result.bestEffort, !result.meetsTarget, `${name} best-effort state is incorrect`);
  if (result.meetsTarget) {
    assert(
      result.minimumContrast >= WALLPAPER_TARGET,
      `${name} is ${result.minimumContrast.toFixed(4)}, expected at least ${WALLPAPER_TARGET}`,
    );
    return;
  }
  const bestEndpointRatio = Math.max(
    color.minimumContrast(color.parseHex(WALLPAPER_LIGHT_CONTROL_COLOR), result.surfaces),
    color.minimumContrast(color.parseHex(WALLPAPER_DARK_CONTROL_COLOR), result.surfaces),
  );
  assert(
    Math.abs(result.minimumContrast - bestEndpointRatio) < 0.000001,
    `${name} should use the best possible Aero endpoint without a scrim`,
  );
}

for (const [name, surfaces] of Object.entries(wallpaperCases)) {
  const solved = wallpaperColor.solveControlStyle(
    analysisFor(surfaces),
    name === 'dark' ? WALLPAPER_DARK_CONTROL_COLOR : WALLPAPER_LIGHT_CONTROL_COLOR,
    WALLPAPER_TARGET,
  );
  for (const state of ['normal', 'hover']) {
    const result = solved[state];
    assertWallpaperResult(`${name} ${state}`, result);
  }
  assert.strictEqual(
    solved.normal.meetsTarget,
    !['split', 'highComplexity'].includes(name),
    `${name} target state is incorrect`,
  );
}

const splitResult = wallpaperColor.solveControlStyle(
  analysisFor(wallpaperCases.split),
  WALLPAPER_LIGHT_CONTROL_COLOR,
  WALLPAPER_TARGET,
).normal;
assert.strictEqual(splitResult.meetsTarget, false, 'Split surface should use best-effort color');
assert.strictEqual(splitResult.bestEffort, true, 'Split surface should record best-effort state');
assert.strictEqual(splitResult.scrimAlpha, 0, 'Split surface must not receive a local scrim');

const pairedCases = {
  identicalLight: {
    engine: wallpaperCases.light,
    submit: wallpaperCases.light,
    desired: WALLPAPER_LIGHT_CONTROL_COLOR,
  },
  unequalLight: {
    engine: [{ r: 245, g: 245, b: 245 }, { r: 255, g: 255, b: 255 }],
    submit: [{ r: 175, g: 175, b: 175 }, { r: 190, g: 190, b: 190 }],
    desired: WALLPAPER_LIGHT_CONTROL_COLOR,
  },
  unequalDark: {
    engine: wallpaperCases.dark,
    submit: [{ r: 45, g: 45, b: 45 }, { r: 60, g: 60, b: 60 }],
    desired: WALLPAPER_DARK_CONTROL_COLOR,
  },
  opposite: {
    engine: wallpaperCases.light,
    submit: wallpaperCases.dark,
    desired: WALLPAPER_DARK_CONTROL_COLOR,
  },
  highComplexity: {
    engine: wallpaperCases.highComplexity,
    submit: [{ r: 20, g: 28, b: 40 }, { r: 55, g: 45, b: 38 }],
    desired: WALLPAPER_DARK_CONTROL_COLOR,
  },
};

function assertSharedWallpaperResult(name, result) {
  assert(
    !['#000000', '#ffffff'].includes(result.color),
    `${name} must retain a warm color`,
  );
  assert.strictEqual(result.scrimAlpha, 0, `${name} must not receive a local scrim`);
  assert.strictEqual(result.scrim, 'rgba(0, 0, 0, 0.0000)', `${name} scrim must stay transparent`);
  assert.strictEqual(result.target, WALLPAPER_TARGET, `${name} target is incorrect`);
  const actual = color.minimumContrast(color.parseHex(result.color), result.surfaces);
  assert(Math.abs(result.minimumContrast - actual) < 0.000001, `${name} diagnostic contrast is stale`);
  assert.strictEqual(result.meetsTarget, actual >= WALLPAPER_TARGET, `${name} target state is incorrect`);
  assert.strictEqual(result.bestEffort, !result.meetsTarget, `${name} best-effort state is incorrect`);
}

function pairedCandidateScore(candidate, engineSurfaces, submitSurfaces) {
  const parsed = color.parseHex(candidate);
  return Math.min(
    color.minimumContrast(parsed, engineSurfaces),
    color.minimumContrast(parsed, submitSurfaces),
  );
}

for (const [name, pairCase] of Object.entries(pairedCases)) {
  const engineAnalysis = analysisFor(pairCase.engine);
  const submitAnalysis = analysisFor(pairCase.submit);
  const pair = wallpaperColor.solveControlPair(
    engineAnalysis,
    submitAnalysis,
    pairCase.desired,
    WALLPAPER_TARGET,
  );
  const independentEngine = wallpaperColor.solveControlStyle(
    engineAnalysis,
    pairCase.desired,
    WALLPAPER_TARGET,
  );
  const independentSubmit = wallpaperColor.solveControlStyle(
    submitAnalysis,
    pairCase.desired,
    WALLPAPER_TARGET,
  );
  const normalPolarity = pair.diagnostics.normal.selectedPolarity;
  for (const state of ['normal', 'hover']) {
    const diagnostics = pair.diagnostics[state];
    const unlockedCandidates = [...new Set([
      independentEngine[state].color,
      independentSubmit[state].color,
    ])];
    assert.strictEqual(diagnostics.shared, true, `${name} ${state} must always share one color`);
    assert.strictEqual(pair.engine[state].color, pair.submit[state].color, `${name} ${state} should use one exact color`);
    assert.strictEqual(diagnostics.color, pair.engine[state].color, `${name} ${state} shared color diagnostic is stale`);
    assert(['identical', 'engine', 'submit'].includes(diagnostics.selectionSource), `${name} ${state} source is invalid`);
    assert(['light', 'dark'].includes(diagnostics.selectedPolarity), `${name} ${state} polarity is invalid`);
    assert.strictEqual(
      diagnostics.selectedPolarity,
      normalPolarity,
      `${name} ${state} polarity must match normal polarity`,
    );
    assertSharedWallpaperResult(`${name} engine ${state}`, pair.engine[state]);
    assertSharedWallpaperResult(`${name} submit ${state}`, pair.submit[state]);
    const selectedScore = pairedCandidateScore(diagnostics.color, pairCase.engine, pairCase.submit);
    if (state === 'normal') {
      assert(unlockedCandidates.includes(diagnostics.color), `${name} ${state} must select one independent candidate`);
      assert.strictEqual(diagnostics.candidates.length, unlockedCandidates.length, `${name} ${state} candidate diagnostics are incomplete`);
      const bestCandidateScore = Math.max(...unlockedCandidates.map((candidate) => (
        pairedCandidateScore(candidate, pairCase.engine, pairCase.submit)
      )));
      assert(
        selectedScore >= bestCandidateScore - 0.000001,
        `${name} ${state} did not maximize the worse control contrast`,
      );
    } else {
      assert(diagnostics.candidates.length >= 1, `${name} hover must record locked-polarity candidate(s)`);
      assert(
        diagnostics.candidates.every((c) => c.polarity === normalPolarity),
        `${name} hover must not evaluate opposite-polarity candidates after locking`,
      );
    }
    assert(
      Math.abs(diagnostics.sharedMinimumContrast - selectedScore) < 0.000001,
      `${name} ${state} shared minimum diagnostic is stale`,
    );
    assert.strictEqual(
      diagnostics.meetsTarget,
      pair.engine[state].meetsTarget && pair.submit[state].meetsTarget,
      `${name} ${state} shared target state is incorrect`,
    );
    assert.strictEqual(diagnostics.bestEffort, !diagnostics.meetsTarget, `${name} ${state} best effort is incorrect`);
  }
}

// Explicit mid-sky blue hover polarity-lock case (hover tint is brighter, must NOT flip white -> dark)
const skyPair = wallpaperColor.solveControlPair(
  { normal: { surfaces: [{ r: 44, g: 102, b: 168 }] }, hover: { surfaces: [{ r: 108, g: 148, b: 194 }] } },
  { normal: { surfaces: [{ r: 44, g: 102, b: 168 }] }, hover: { surfaces: [{ r: 108, g: 148, b: 194 }] } },
  WALLPAPER_DARK_CONTROL_COLOR,
  WALLPAPER_TARGET,
);
assert.strictEqual(skyPair.diagnostics.normal.selectedPolarity, 'light');
assert.strictEqual(skyPair.diagnostics.hover.selectedPolarity, 'light');

const bestEffortPair = wallpaperColor.solveControlPair(
  analysisFor(wallpaperCases.split),
  analysisFor(wallpaperCases.light),
  WALLPAPER_LIGHT_CONTROL_COLOR,
  WALLPAPER_TARGET,
);
assert.strictEqual(bestEffortPair.engine.normal.meetsTarget, false, 'Split engine control should use best effort');
assert.strictEqual(bestEffortPair.engine.normal.scrimAlpha, 0, 'Split engine control must not receive a scrim');
assert.strictEqual(bestEffortPair.submit.normal.meetsTarget, true, 'Light submit control should meet the target');
assert.strictEqual(bestEffortPair.submit.normal.scrimAlpha, 0, 'Light submit control must not receive a scrim');
assert.strictEqual(bestEffortPair.engine.normal.color, bestEffortPair.submit.normal.color, 'Best-effort controls must stay the same color');
assert.strictEqual(bestEffortPair.diagnostics.normal.bestEffort, true, 'Best-effort pair diagnostic is incorrect');

const wallpaperTimeCases = {
  light: { surfaces: wallpaperCases.light, desired: '#132336', meetsTarget: true },
  dark: { surfaces: wallpaperCases.dark, desired: '#f4f8fc', meetsTarget: true },
  split: { surfaces: wallpaperCases.split, desired: '#f4f8fc', meetsTarget: false },
};

for (const [name, timeCase] of Object.entries(wallpaperTimeCases)) {
  const result = wallpaperColor.solveTextStyle(
    { surfaces: timeCase.surfaces },
    timeCase.desired,
    WALLPAPER_TIME_TARGET,
  );
  assert.strictEqual(result.meetsTarget, timeCase.meetsTarget, `${name} time target state is incorrect`);
  assert.strictEqual(result.scrimAlpha, 0, `${name} time must not receive a scrim`);
  assert.strictEqual(result.scrim, 'rgba(0, 0, 0, 0.0000)', `${name} time scrim must stay transparent`);
  assert(
    !['#000000', '#ffffff'].includes(result.color),
    `${name} time must use a harmonized Aero text color`,
  );
  if (timeCase.meetsTarget) {
    assert(
      result.minimumContrast >= WALLPAPER_TIME_TARGET,
      `${name} time contrast is ${result.minimumContrast.toFixed(4)}`,
    );
  }
}

for (const [tone, ink, patch] of [
  ['light', '#f4f8fc', '#fff8aa'],
  ['dark', '#132336', '#151b22'],
]) {
  const result = wallpaperColor.solveTextStyle({
    surfaces: [wallpaperColor.normalizeColor(patch)],
  }, ink, WALLPAPER_TIME_TARGET, tone);
  assert.strictEqual(result.color, ink);
  assert(result.scrimAlpha > 0 && result.scrimAlpha < 1, 'Protect only the low-contrast clock area');
  assert(result.minimumContrast >= WALLPAPER_TIME_TARGET);
  for (const scale of [0, 0.5]) {
    const base = wallpaperColor.normalizeColor(patch);
    const scaled = wallpaperColor.solveTextStyle({ surfaces: [base] }, ink, WALLPAPER_TIME_TARGET, tone, scale);
    const applied = wallpaperColor.normalizeColor(scaled.scrim);
    assert.strictEqual(applied.a, scaled.scrimAlpha);
    assert(Math.abs(applied.a - result.scrimAlpha * scale) < 0.0001);
    const surface = color.composite(applied, base, applied.a);
    const ratio = color.contrast(color.parseHex(ink), surface);
    assert(Math.abs(scaled.minimumContrast - ratio) < 1e-6);
    assert.strictEqual(scaled.meetsTarget, false);
    assert.strictEqual(scaled.fallback, scale > 0);
  }
  const clear = wallpaperColor.solveTextStyle({ surfaces: result.surfaces }, ink, WALLPAPER_TIME_TARGET, tone);
  assert.strictEqual(clear.scrimAlpha, 0, 'Do not add extra protection on a readable surface');
}

function parseRgbaColor(value) {
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i.exec(value || '');
  assert(match, `Expected rgba()/rgb() color, got ${value}`);
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] == null ? 1 : Number(match[4]),
  };
}

function compositeOver(fg, bg) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
  };
}

const crystalWallpaperFlipBlock = extractBlock(
  /html\[data-startup-background="wallpaper"\]\s+body,\s*body\.has-wallpaper\s*\{([\s\S]*?)\r?\n\s*\}/,
  'Crystal wallpaper flip tokens',
);
const frostWallpaperFlipBlock = extractBlock(
  /html\[data-startup-background="wallpaper"\]\[data-startup-wallpaper-time-tone="dark"\]:not\(\[data-startup-wallpaper-surface="dark"\]\)\s+body,\s*body\.has-wallpaper\[data-wallpaper-time-tone="dark"\]:not\(\[data-wallpaper-surface="dark"\]\)\s*\{([\s\S]*?)\r?\n\s*\}/,
  'Light frost wallpaper flip tokens',
);
const darkWallpaperFlipBlock = extractBlock(
  /html\[data-startup-background="wallpaper"\]\[data-startup-wallpaper-surface="dark"\]\s+body,\s*body\.has-wallpaper\[data-wallpaper-surface="dark"\]\s*\{([\s\S]*?)\r?\n\s*\}/,
  'Dark wallpaper flip tokens',
);

const crystalFlipTokens = parseTokens(crystalWallpaperFlipBlock);
const frostFlipTokens = parseTokens(frostWallpaperFlipBlock);
const darkFlipTokens = parseTokens(darkWallpaperFlipBlock);

const crystalFlipBg = parseRgbaColor(crystalFlipTokens['clock-flip-bg']);
const frostFlipBg = parseRgbaColor(frostFlipTokens['clock-flip-bg']);
const darkFlipBg = parseRgbaColor(darkFlipTokens['clock-flip-bg']);

assert(crystalFlipBg.a > 0 && crystalFlipBg.a <= 0.25, `Crystal wallpaper flip card must stay translucent (alpha <= 0.25), got ${crystalFlipBg.a}`);
assert(frostFlipBg.a > 0 && frostFlipBg.a <= 0.45, `Light frost wallpaper flip card must stay translucent (alpha <= 0.45), got ${frostFlipBg.a}`);
assert(darkFlipBg.a > 0 && darkFlipBg.a <= 0.5, `Dark smoked wallpaper flip card must stay translucent (alpha <= 0.50), got ${darkFlipBg.a}`);

// Contrast checks against each glass tone's active wallpaper luminance regime (accounting for backdrop brightness filter)
const crystalFlipRatio = color.contrast(
  color.parseHex(crystalFlipTokens['clock-flip-text']),
  compositeOver(crystalFlipBg, { r: 108, g: 112, b: 118 }),
);
const frostFlipRatio = color.contrast(
  color.parseHex(frostFlipTokens['clock-flip-text']),
  compositeOver(frostFlipBg, { r: 204, g: 210, b: 218 }),
);
const darkFlipRatio = color.contrast(
  color.parseHex(darkFlipTokens['clock-flip-text']),
  compositeOver(darkFlipBg, { r: 180, g: 180, b: 180 }),
);
assert(crystalFlipRatio >= 4.5, `Crystal wallpaper flip card contrast ${crystalFlipRatio.toFixed(2)} < 4.5`);
assert(frostFlipRatio >= 4.5, `Light frost wallpaper flip card contrast ${frostFlipRatio.toFixed(2)} < 4.5`);
assert(darkFlipRatio >= 4.5, `Dark wallpaper flip card contrast ${darkFlipRatio.toFixed(2)} < 4.5`);

// Validate wallpaper-tinted frosted suggestions palette across chromatic & achromatic wallpapers.
const suggestSeedSamples = ['#a86c2c', '#2b7a4b', '#1f6fb8', '#c94f6d', '#ffffff', '#000000', '#808080'];
for (const seed of suggestSeedSamples) {
  for (const tone of ['light', 'dark']) {
    const pal = color.deriveWallpaperSuggestionsPalette(seed, tone);
    const surfaceRgba = parseRgbaColor(pal.surface);
    const hoverRgba = parseRgbaColor(pal.hoverBg);
    const textRgb = color.parseHex(pal.text);
    const activeRgb = color.parseHex(pal.activeText);
    assert.strictEqual(surfaceRgba.a, 0.84, 'Expanded glass opacity');
    assert.strictEqual(surfaceRgba.a, pal.surfaceAlpha);
    const icon = parseRgbaColor(pal.icon);
    for (const worstBg of [{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }]) {
      const effectiveBase = compositeOver(surfaceRgba, worstBg);
      const effectiveHover = compositeOver(hoverRgba, effectiveBase);
      const baseRatio = color.contrast(textRgb, effectiveBase);
      const hoverRatio = color.contrast(activeRgb, effectiveHover);
      for (const [bg, text, opacity] of [[effectiveBase, textRgb, 0.76], [effectiveHover, activeRgb, 1]]) {
        const matched = compositeOver({ ...text, a: 0.82 }, bg);
        const glyph = compositeOver({ ...icon, a: icon.a * opacity }, bg);
        assert(color.contrast(matched, bg) >= 4.5, 'Suggestion match contrast ' + seed + '/' + tone);
        assert(color.contrast(glyph, bg) >= 3, 'Suggestion icon contrast ' + seed + '/' + tone);
      }
      assert(baseRatio >= 4.5, `Wallpaper suggestions (${seed}/${tone}) base contrast ${baseRatio.toFixed(2)} < 4.5`);
      assert(hoverRatio >= 4.5, `Wallpaper suggestions (${seed}/${tone}) hover contrast ${hoverRatio.toFixed(2)} < 4.5`);
    }
  }
}
const warmDarkSuggest = parseRgbaColor(color.deriveWallpaperSuggestionsPalette('#a86c2c', 'light').surface);
const coolDarkSuggest = parseRgbaColor(color.deriveWallpaperSuggestionsPalette('#1f6fb8', 'light').surface);
const warmLightSuggest = parseRgbaColor(color.deriveWallpaperSuggestionsPalette('#a86c2c', 'dark').surface);
const coolLightSuggest = parseRgbaColor(color.deriveWallpaperSuggestionsPalette('#1f6fb8', 'dark').surface);
assert(warmDarkSuggest.r > warmDarkSuggest.b + 8, `Warm dark suggestions surface must lean warm: ${JSON.stringify(warmDarkSuggest)}`);
assert(coolDarkSuggest.b > coolDarkSuggest.r + 8, `Cool dark suggestions surface must lean cool: ${JSON.stringify(coolDarkSuggest)}`);
assert(warmLightSuggest.r > warmLightSuggest.b + 4, `Warm light suggestions surface must lean warm: ${JSON.stringify(warmLightSuggest)}`);
assert(coolLightSuggest.b > coolLightSuggest.r + 4, `Cool light suggestions surface must lean cool: ${JSON.stringify(coolLightSuggest)}`);

// The clock solver must use the same neutralized hue that is painted by CSS.
for (const seed of suggestSeedSamples) {
  const tint = color.wallpaperTint(seed, 0.18, 0.22, 0.02);
  const base = color.parseHex('#ffffff');
  const result = wallpaperColor.solveTextStyle({ surfaces: [base] }, '#f4f8fc', 4.5, 'light', 1, tint);
  assert(color.rgbToOklch(tint).c <= 0.021);
  assert(result.scrimAlpha > 0 && result.meetsTarget);
  const edge = color.composite(tint, base, result.scrimAlpha * 0.98);
  assert(color.contrast(color.parseHex(result.color), edge) >= 4.5, 'Clock feather margin ' + seed);
}

// Validate wallpaper-tinted menu selection palette
const warmLightMenu = color.deriveWallpaperMenuSelectionPalette('#a86c2c', false);
const coolLightMenu = color.deriveWallpaperMenuSelectionPalette('#1f6fb8', false);
const warmDarkMenu = color.deriveWallpaperMenuSelectionPalette('#a86c2c', true);
const coolDarkMenu = color.deriveWallpaperMenuSelectionPalette('#1f6fb8', true);
assert(warmLightMenu.surfaceRgb.r > warmLightMenu.surfaceRgb.b + 6, `Warm light menu selection must lean warm: ${JSON.stringify(warmLightMenu.surfaceRgb)}`);
assert(coolLightMenu.surfaceRgb.b > coolLightMenu.surfaceRgb.r + 6, `Cool light menu selection must lean cool: ${JSON.stringify(coolLightMenu.surfaceRgb)}`);
assert(warmDarkMenu.surfaceRgb.r > warmDarkMenu.surfaceRgb.b + 6, `Warm dark menu selection must lean warm: ${JSON.stringify(warmDarkMenu.surfaceRgb)}`);
assert(coolDarkMenu.surfaceRgb.b > coolDarkMenu.surfaceRgb.r + 6, `Cool dark menu selection must lean cool: ${JSON.stringify(coolDarkMenu.surfaceRgb)}`);

// Light wallpaper glass should lift the midtones without weakening bright-area protection.
{
  const amber = '#a46a2c';
  const glass = (eff, light) => color.wallpaperBarGlass(amber, eff, 0.2, light);
  for (const eff of [0.12, 0.65]) assert.deepStrictEqual(glass(eff, true), glass(eff, false));
  assert(color.relativeLuminance(glass(0.4, true).tint) > color.relativeLuminance(glass(0.4, false).tint));
  const warm = color.parseHex(amber);
  const softened = color.filterWallpaperGlass(warm, 1, 0.82);
  assert(softened.r - softened.b < warm.r - warm.b);
  for (const hex of ['#000000', amber, '#ffca60', '#ffffff']) {
    const sample = { percentile: 0.4, textExtreme: color.parseHex(hex), saturation: 0.82 };
    const menu = color.solveWallpaperMenu(amber, true, sample, true);
    assert(menu.hoverContrast >= 5.05, 'light glass hover over ' + hex);
  }
}

// #24: distinguish robust whole-menu statistics from extrema behind the glyphs.
for (const [name, dark, percentile, extreme] of [
  ['white', true, 1, '#ffffff'],
  ['white behind text', true, 0, '#ffffff'],
  ['white outside text', true, 0.1, '#141414'],
  ['black behind dark ink', false, 1, '#000000'],
  ['dark fallback', true, null, '#ffffff'],
  ['light fallback', false, null, '#000000'],
]) {
  const sample = percentile == null ? null : { percentile, textExtreme: color.parseHex(extreme) };
  const menu = color.solveWallpaperMenu(null, dark, sample);
  const ink = color.parseHex(dark ? '#f4f8fc' : '#132336');
  const hover = color.composite(color.parseHex(dark ? '#ffffff' : '#132336'), menu.menuSurfaceWorstRgb, menu.hoverAlpha);
  assert(color.minimumContrast(ink, [menu.menuSurfaceWorstRgb, hover]) >= (sample ? 5.05 : 4.5), name);
  if (!sample) {
    assert.deepStrictEqual([menu.alpha, menu.brightness, menu.hoverAlpha], dark ? [0.56, 0.74, 0.06] : [0.74, 1.06, 0.06]);
  }
  if (name === 'white outside text') assert(menu.alpha <= 0.4, name);
  if (name === 'white behind text') assert(menu.alpha > 0.46, name);
}
for (const hue of ['#a86c2c', '#1f6fb8', '#d95b7a', '#ffffff']) {
  const selected = color.deriveWallpaperMenuSelectionPalette(hue, true);
  assert(color.rgbToOklch(selected.surfaceRgb).l <= 0.65 && selected.surfaceAlpha <= 0.50, hue);
  for (const darkInk of [true, false]) {
    const ink = color.parseHex(darkInk ? '#132336' : '#f4f8fc');
    const tint = darkInk ? color.parseHex('#f8fcff') : color.wallpaperTint(hue, 0.14, 0.24, 0.022);
    for (const hex of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#d95b7a']) {
      const bg = color.parseHex(hex);
      const alpha = color.solveClearScrim(bg, ink, tint, darkInk ? 0.65 : 0.60);
      const idle = color.contrast(ink, color.composite(tint, bg, alpha));
      const hover = color.composite(color.parseHex(darkInk ? '#ffffff' : '#000000'), bg, Math.max(alpha, darkInk ? 0.24 : 0.18));
      assert(idle >= 3.25 && color.contrast(ink, hover) >= idle, `clear contrast on ${hex} with darkInk=${darkInk}`);
    }
  }
}

assert(
  /@media\s*\(prefers-reduced-transparency:\s*reduce\)/.test(styleSource),
  'css/style.css must include @media (prefers-reduced-transparency: reduce) fallback',
);

console.log('Validated 6 Light + 4 Dark palettes, panel/toast/focus tokens, flip clock contrast, wallpaper suggestions tinting, and wallpaper color solvers.');
