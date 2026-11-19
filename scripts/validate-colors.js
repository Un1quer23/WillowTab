const assert = require('assert');
const fs = require('fs');
const path = require('path');
const color = require('../js/color.js');
const wallpaperColor = require('../js/wallpaper-color.js');

const WALLPAPER_TARGET = 6.0;
const WALLPAPER_TIME_TARGET = 6.0;
const WALLPAPER_LIGHT_CONTROL_COLOR = '#272016';
const WALLPAPER_DARK_CONTROL_COLOR = '#f3eddf';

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
const expectedLightIds = ['sage', 'warm-oat', 'mist-pine', 'mist-blue', 'soft-lavender', 'soft-clay'];
const expectedDarkIds = ['warm-charcoal', 'deep-pine', 'night-slate', 'dusk-plum'];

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
  assert(contrastHex(tokens['motto-text'], tokens['input-bg']) >= 3.8, `Light ${preset.id} motto < 3.8`);
  assert(contrastHex(tokens['search-control-color'], tokens['input-bg']) >= 6.0, `Light ${preset.id} searchControl < 6.0`);
  assert(contrastHex(tokens['accent'], tokens['bg-primary']) >= 4.5, `Light ${preset.id} accent vs bg < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['input-bg']) >= 6.0, `Light ${preset.id} accent vs input < 6.0`);
  assert(contrastHex(tokens['accent'], tokens['search-control-hover-surface']) >= 6.0, `Light ${preset.id} accent vs hoverSurface < 6.0`);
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
  assert(contrastHex(tokens['motto-text'], tokens['input-bg']) >= 3.8, `Dark ${preset.id} motto < 3.8`);
  assert(contrastHex(tokens['search-control-color'], tokens['input-bg']) >= 6.0, `Dark ${preset.id} searchControl < 6.0`);
  assert(contrastHex(tokens['accent'], tokens['bg-primary']) >= 4.5, `Dark ${preset.id} accent vs bg < 4.5`);
  assert(contrastHex(tokens['accent'], tokens['input-bg']) >= 6.0, `Dark ${preset.id} accent vs input < 6.0`);
  assert(contrastHex(tokens['accent'], tokens['search-control-hover-surface']) >= 6.0, `Dark ${preset.id} accent vs hoverSurface < 6.0`);
  assert(contrastHex(tokens['search-selected-text'], tokens['search-selected-surface']) >= 4.5, `Dark ${preset.id} selected < 4.5`);
}

// Validate Light & Dark panel, toast, danger, segment, and focus ring tokens.
const lightPanelBlock = extractBlock(/html\[data-color-scheme="light"\]\s*\{([\s\S]*?)\r?\n\s*\}/, 'Light panel');
const darkPanelBlock = extractBlock(/html\[data-color-scheme="dark"\]\s*\{([\s\S]*?)\r?\n\s*\}/, 'Dark panel');
const lightPanel = parseTokens(lightPanelBlock);
const darkPanel = parseTokens(darkPanelBlock);

for (const [name, p, minText] of [['Light panel', lightPanel, 4.5], ['Dark panel', darkPanel, 6.5]]) {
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

// Wallpaper contrast solver suite (unchanged).
function stepTowardSurface(candidate, surface) {
  return {
    r: candidate.r + Math.sign(surface.r - candidate.r),
    g: candidate.g + Math.sign(surface.g - candidate.g),
    b: candidate.b + Math.sign(surface.b - candidate.b),
  };
}

function assertOneStepTight(name, result, target = WALLPAPER_TARGET) {
  const candidate = color.parseHex(result.color);
  const limitingSurface = result.surfaces.reduce((limiting, surface) => (
    color.contrast(candidate, surface) < color.contrast(candidate, limiting) ? surface : limiting
  ));
  const closer = stepTowardSurface(candidate, limitingSurface);
  assert(
    color.minimumContrast(closer, result.surfaces) < target,
    `${name} can move one RGB step closer to its limiting surface without dropping below target`,
  );
}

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

function assertTightWallpaperResult(name, result) {
  assert(
    !['#000000', '#ffffff'].includes(result.color),
    `${name} must retain a warm endpoint`,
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
    assert(
      result.minimumContrast < WALLPAPER_TARGET + 0.1,
      `${name} retains avoidable contrast: ${result.minimumContrast.toFixed(4)}`,
    );
    return;
  }
  const bestEndpointRatio = Math.max(
    color.minimumContrast(color.parseHex(WALLPAPER_LIGHT_CONTROL_COLOR), result.surfaces),
    color.minimumContrast(color.parseHex(WALLPAPER_DARK_CONTROL_COLOR), result.surfaces),
  );
  assert(
    Math.abs(result.minimumContrast - bestEndpointRatio) < 0.000001,
    `${name} should use the best possible warm endpoint without a scrim`,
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
    assertTightWallpaperResult(`${name} ${state}`, result);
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
  for (const state of ['normal', 'hover']) {
    const diagnostics = pair.diagnostics[state];
    const candidates = [...new Set([
      independentEngine[state].color,
      independentSubmit[state].color,
    ])];
    assert.strictEqual(diagnostics.shared, true, `${name} ${state} must always share one color`);
    assert.strictEqual(pair.engine[state].color, pair.submit[state].color, `${name} ${state} should use one exact color`);
    assert.strictEqual(diagnostics.color, pair.engine[state].color, `${name} ${state} shared color diagnostic is stale`);
    assert(candidates.includes(diagnostics.color), `${name} ${state} must select one independent candidate`);
    assert(['identical', 'engine', 'submit'].includes(diagnostics.selectionSource), `${name} ${state} source is invalid`);
    assert(['light', 'dark'].includes(diagnostics.selectedPolarity), `${name} ${state} polarity is invalid`);
    assertSharedWallpaperResult(`${name} engine ${state}`, pair.engine[state]);
    assertSharedWallpaperResult(`${name} submit ${state}`, pair.submit[state]);
    const selectedScore = pairedCandidateScore(diagnostics.color, pairCase.engine, pairCase.submit);
    const bestCandidateScore = Math.max(...candidates.map((candidate) => (
      pairedCandidateScore(candidate, pairCase.engine, pairCase.submit)
    )));
    assert(
      selectedScore >= bestCandidateScore - 0.000001,
      `${name} ${state} did not maximize the worse control contrast`,
    );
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
    assert.strictEqual(diagnostics.candidates.length, candidates.length, `${name} ${state} candidate diagnostics are incomplete`);
  }
}

const identicalPair = wallpaperColor.solveControlPair(
  analysisFor(wallpaperCases.light),
  analysisFor(wallpaperCases.light),
  WALLPAPER_LIGHT_CONTROL_COLOR,
  WALLPAPER_TARGET,
);
assertOneStepTight('identical light shared color', identicalPair.engine.normal);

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
  light: { surfaces: wallpaperCases.light, desired: '#241f18', meetsTarget: true },
  dark: { surfaces: wallpaperCases.dark, desired: '#f6efe2', meetsTarget: true },
  split: { surfaces: wallpaperCases.split, desired: '#f6efe2', meetsTarget: false },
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
    `${name} time must use a warm text color`,
  );
  if (timeCase.meetsTarget) {
    assert(
      result.minimumContrast >= WALLPAPER_TIME_TARGET,
      `${name} time contrast is ${result.minimumContrast.toFixed(4)}`,
    );
    assert(
      result.minimumContrast < WALLPAPER_TIME_TARGET + 0.1,
      `${name} time retains avoidable contrast: ${result.minimumContrast.toFixed(4)}`,
    );
  }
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

const lightWallpaperFlipBlock = extractBlock(
  /html\[data-startup-background="wallpaper"\]\s+body,\s*body\.has-wallpaper\s*\{([\s\S]*?)\r?\n\s*\}/,
  'Light wallpaper flip tokens',
);
const darkWallpaperFlipBlock = extractBlock(
  /body\.has-wallpaper\[data-wallpaper-surface="dark"\]\s*\{([\s\S]*?)\r?\n\s*\}/,
  'Dark wallpaper flip tokens',
);
const startupDarkFlipBlock = extractBlock(
  /html\[data-startup-wallpaper-surface="dark"\]\s*\{([\s\S]*?)\r?\n\s*\}/,
  'Startup dark wallpaper flip tokens',
);

const lightFlipTokens = parseTokens(lightWallpaperFlipBlock);
const darkFlipTokens = parseTokens(darkWallpaperFlipBlock);
const startupDarkFlipTokens = parseTokens(startupDarkFlipBlock);
assert.strictEqual(startupDarkFlipTokens['clock-flip-bg'], darkFlipTokens['clock-flip-bg']);
assert.strictEqual(startupDarkFlipTokens['clock-flip-text'], darkFlipTokens['clock-flip-text']);

const lightFlipWorstRatio = color.contrast(
  color.parseHex(lightFlipTokens['clock-flip-text']),
  compositeOver(parseRgbaColor(lightFlipTokens['clock-flip-bg']), { r: 0, g: 0, b: 0 }),
);
const darkFlipWorstRatio = color.contrast(
  color.parseHex(darkFlipTokens['clock-flip-text']),
  compositeOver(parseRgbaColor(darkFlipTokens['clock-flip-bg']), { r: 255, g: 255, b: 255 }),
);
assert(lightFlipWorstRatio >= 10.0, `Light wallpaper flip card worst-case contrast ${lightFlipWorstRatio.toFixed(2)} < 10.0`);
assert(darkFlipWorstRatio >= 10.0, `Dark wallpaper flip card worst-case contrast ${darkFlipWorstRatio.toFixed(2)} < 10.0`);

console.log('Validated 6 Light + 4 Dark palettes, panel/toast/focus tokens, flip clock contrast, and wallpaper color solvers.');
