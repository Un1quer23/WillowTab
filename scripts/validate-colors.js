const assert = require('assert');
const fs = require('fs');
const path = require('path');
const color = require('../js/color.js');
const wallpaperColor = require('../js/wallpaper-color.js');

const WALLPAPER_TARGET = 3.0;
const WALLPAPER_TIME_TARGET = 3.0;
const WALLPAPER_TIME_SMALL_TARGET = 4.5;
const WALLPAPER_LIGHT_CONTROL_COLOR = '#132336';
const WALLPAPER_DARK_CONTROL_COLOR = '#f4f8fc';

// AA specifies floors. Naturally stronger contrast is fine; test glass economy separately.
function assertMinimum(ratio, standard, label) {
  assert(ratio >= standard, `${label}: ${ratio.toFixed(4)} below ${standard}:1`);
}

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
  '--search-glass-border',
  '--wallpaper-vignette-alpha',
  '--wallpaper-action-border',
  '--sec-deg',
  '--canvas-text-secondary',
  '--engine-menu-bg',
  '--wallpaper-surface-blur',
  '--attribution-opacity',
  '--radius-sm',
  '--radius-lg',
  '--selection-stroke-width',
  '--ease-in-out',
  '--surface-rim-bottom',
  '--panel-active-sheen',
  '--panel-close-hover-bg',
  '--segment-border',
  '--segment-selected-bg-hover',
  '--search-motto-ink',
];
for (const unused of UNUSED_VARS) {
  assert(!styleSource.includes(unused), `Unused CSS variable ${unused} must be removed`);
}

// Static guard: every non-diagnostic CSS custom property defined in css/style.css must be consumed in CSS or read in JS.
function collectJsSource(dir) {
  let out = '';
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out += collectJsSource(full);
    else if (entry.isFile() && entry.name.endsWith('.js')) out += `\n${fs.readFileSync(full, 'utf8')}`;
  }
  return out;
}
const strippedCss = styleSource.replace(/\/\*[\s\S]*?\*\//g, '');
const jsRuntimeSource = collectJsSource(path.join(root, 'js'));
const definedCssVars = new Set([...strippedCss.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
const consumedInCss = new Set([...strippedCss.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]));
const readInJs = new Set([...jsRuntimeSource.matchAll(/getPropertyValue\(\s*['"](--[a-z0-9-]+)['"]\s*\)/gi)].map((m) => m[1]));
const DIAGNOSTIC_CSS_VARS = new Set([
  '--wallpaper-analysis-min',
  '--wallpaper-analysis-max',
  '--wallpaper-analysis-target',
  '--wallpaper-time-analysis-min',
  '--wallpaper-time-analysis-target',
  '--overlay-brightest',
  '--overlay-darkest',
]);
const unconsumedCssVars = [...definedCssVars].filter(
  (name) => !consumedInCss.has(name) && !readInJs.has(name) && !DIAGNOSTIC_CSS_VARS.has(name),
);
assert.deepStrictEqual(
  unconsumedCssVars,
  [],
  `Unconsumed CSS custom properties found in css/style.css: ${unconsumedCssVars.join(', ')}`,
);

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

  // Normal-size auxiliary text includes the customizable search motto.
  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-primary']) >= 4.5, `Light ${preset.id} clock vs bg-primary < 4.5`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-tertiary']) >= 4.5, `Light ${preset.id} clock vs bg-tertiary < 4.5`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['input-bg']) >= 4.5, `Light ${preset.id} flip card contrast < 4.5`);
  assert(contrastHex(tokens['canvas-text-primary'], tokens['bg-primary']) >= 4.5, `Light ${preset.id} textPrimary < 4.5`);
  assert(contrastHex(tokens['search-input-text'], tokens['input-bg']) >= 4.5, `Light ${preset.id} searchText < 4.5`);
  assertMinimum(contrastHex(tokens['text-secondary'], tokens['bg-primary']), 4.5, `Light ${preset.id} textSecondary`);
  assertMinimum(contrastHex(tokens['text-tertiary'], tokens['bg-primary']), 4.5, `Light ${preset.id} textTertiary`);
  assertMinimum(contrastHex(tokens['search-placeholder-color'], tokens['input-bg']), 4.5, `Light ${preset.id} placeholder`);
  assertMinimum(contrastHex(tokens['motto-text'], tokens['input-bg']), 4.5, `Light ${preset.id} motto`);
  assertMinimum(contrastHex(tokens['border'], tokens['bg-primary']), 3.0, `Light ${preset.id} border`);
  assertMinimum(contrastHex(tokens['clock-swiss-accent'], tokens['bg-primary']), 3.0, `Light ${preset.id} swiss accent`);
  assert(contrastHex(tokens['search-control-color'], tokens['input-bg']) >= 3.0, `Light ${preset.id} searchControl < 3.0`);
  assert(contrastHex(tokens['accent'], tokens['bg-primary']) >= 3.0, `Light ${preset.id} accent vs bg < 3.0`);
  assert(contrastHex(tokens['accent'], tokens['input-bg']) >= 3.0, `Light ${preset.id} accent vs input < 3.0`);
  assert(contrastHex(tokens['accent'], tokens['search-control-hover-surface']) >= 3.0, `Light ${preset.id} accent vs hoverSurface < 3.0`);
  assert(contrastHex(tokens['search-selected-text'], tokens['search-selected-surface']) >= 4.5, `Light ${preset.id} selected < 4.5`);
}

for (const preset of color.DARK_PRESETS) {
  const block = extractBlock(
    new RegExp(`html\\[data-color-scheme="dark"\\]\\[data-palette="${preset.id}"\\]\\s*\\{([\\s\\S]*?)\\r?\\n\\s*\\}`),
    `Dark palette ${preset.id}`,
  );
  const tokens = parseTokens(block);
  assert.strictEqual(tokens['bg-primary'].toLowerCase(), preset.swatch.toLowerCase(), `Dark ${preset.id} swatch mismatch`);

  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-primary']) >= 4.5, `Dark ${preset.id} clock vs bg-primary < 4.5`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['bg-tertiary']) >= 4.5, `Dark ${preset.id} clock vs bg-tertiary < 4.5`);
  assert(contrastHex(tokens['canvas-large-text'], tokens['input-bg']) >= 4.5, `Dark ${preset.id} flip card contrast < 4.5`);
  assert(contrastHex(tokens['canvas-text-primary'], tokens['bg-primary']) >= 4.5, `Dark ${preset.id} textPrimary < 4.5`);
  assert(contrastHex(tokens['search-input-text'], tokens['input-bg']) >= 4.5, `Dark ${preset.id} searchText < 4.5`);
  assertMinimum(contrastHex(tokens['text-secondary'], tokens['bg-primary']), 4.5, `Dark ${preset.id} textSecondary`);
  assertMinimum(contrastHex(tokens['text-tertiary'], tokens['bg-primary']), 4.5, `Dark ${preset.id} textTertiary`);
  assertMinimum(contrastHex(tokens['search-placeholder-color'], tokens['input-bg']), 4.5, `Dark ${preset.id} placeholder`);
  assertMinimum(contrastHex(tokens['motto-text'], tokens['input-bg']), 4.5, `Dark ${preset.id} motto`);
  assertMinimum(contrastHex(tokens['border'], tokens['bg-primary']), 3.0, `Dark ${preset.id} border`);
  assertMinimum(contrastHex(tokens['clock-swiss-accent'], tokens['bg-primary']), 3.0, `Dark ${preset.id} swiss accent`);
  assert(contrastHex(tokens['search-control-color'], tokens['input-bg']) >= 3.0, `Dark ${preset.id} searchControl < 3.0`);
  assert(contrastHex(tokens['accent'], tokens['bg-primary']) >= 3.0, `Dark ${preset.id} accent vs bg < 3.0`);
  assert(contrastHex(tokens['accent'], tokens['input-bg']) >= 3.0, `Dark ${preset.id} accent vs input < 3.0`);
  assert(contrastHex(tokens['accent'], tokens['search-control-hover-surface']) >= 3.0, `Dark ${preset.id} accent vs hoverSurface < 3.0`);
  assert(contrastHex(tokens['search-selected-text'], tokens['search-selected-surface']) >= 4.5, `Dark ${preset.id} selected < 4.5`);
}

// Validate Light & Dark panel, toast, danger, segment, and focus ring tokens.
const lightPanelBlock = extractBlock(/html\[data-color-scheme="light"\]\s*\{([\s\S]*?)\r?\n\s*\}/, 'Light panel');
const darkPanelBlock = extractBlock(/html\[data-color-scheme="dark"\]\s*\{([\s\S]*?)\r?\n\s*\}/, 'Dark panel');
const lightPanel = parseTokens(lightPanelBlock);
const darkPanel = parseTokens(darkPanelBlock);

for (const [name, p] of [['Light panel', lightPanel], ['Dark panel', darkPanel]]) {
  assert(contrastHex(p['panel-text-primary'], p['panel-bg']) >= 4.5, `${name} primary text`);
  assert(contrastHex(p['panel-control-text'], p['panel-input-bg']) >= 4.5, `${name} control text`);
  assertMinimum(contrastHex(p['panel-text-secondary'], p['panel-bg']), 4.5, `${name} secondary text`);
  assertMinimum(contrastHex(p['panel-control-secondary'], p['panel-bg']), 4.5, `${name} control secondary text`);
  assertMinimum(contrastHex(p['panel-section-heading-text'], p['panel-bg']), 4.5, `${name} section heading`);
  assertMinimum(contrastHex(p['panel-accent-text'], p['panel-bg-secondary']), 4.5, `${name} accent text`);
  assertMinimum(contrastHex(p['danger-text'], p['panel-bg-secondary']), 4.5, `${name} danger text`);
  assertMinimum(contrastHex(p['danger-border'], p['panel-bg']), 3.0, `${name} danger border`);
  assertMinimum(contrastHex(p['panel-border'], p['panel-bg']), 3.0, `${name} panel border`);
  assertMinimum(contrastHex(p['placeholder-text'], p['panel-input-bg']), 4.5, `${name} placeholder`);
  assertMinimum(contrastHex(p['range-track'], p['panel-bg-secondary']), 3, `${name} slider`);
  assert(contrastHex(p['segment-selected-text'], p['segment-selected-bg']) >= 4.5, `${name} segment selected text`);
  assert(contrastHex(p['toast-text'], p['toast-bg']) >= 4.5, `${name} toast contrast`);
  assert(contrastHex(p['focus-ring-outer'], p['focus-ring-inner']) >= 3.0, `${name} double focus ring self-contrast`);
  const vsSelected = Math.max(
    contrastHex(p['focus-ring-outer'], p['segment-selected-bg']),
    contrastHex(p['focus-ring-inner'], p['segment-selected-bg']),
  );
  assert(vsSelected >= 3.0, `${name} focus ring against active segment must be >= 3.0:1`);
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

for (const target of [WALLPAPER_TIME_TARGET, WALLPAPER_TIME_SMALL_TARGET]) {
  for (const [tone, ink, patch] of [
    ['light', '#f4f8fc', '#fff8aa'],
    ['dark', '#132336', '#151b22'],
  ]) {
    const result = wallpaperColor.solveTextStyle({
      surfaces: [wallpaperColor.normalizeColor(patch)],
    }, ink, target, tone);
    assert.strictEqual(result.color, ink);
    assert(result.scrimAlpha > 0 && result.scrimAlpha < 1, 'Protect only the low-contrast clock area');
    assertMinimum(result.minimumContrast, target, `Clock center (${tone}/${target})`);
    for (const scale of [0, 0.5]) {
      const base = wallpaperColor.normalizeColor(patch);
      const scaled = wallpaperColor.solveTextStyle({ surfaces: [base] }, ink, target, tone, scale);
      const applied = wallpaperColor.normalizeColor(scaled.scrim);
      assert.strictEqual(applied.a, scaled.scrimAlpha);
      assert(Math.abs(applied.a - result.scrimAlpha * scale) < 0.0001);
      const surface = color.composite(applied, base, applied.a);
      const ratio = color.contrast(color.parseHex(ink), surface);
      assert(Math.abs(scaled.minimumContrast - ratio) < 1e-6);
      assert.strictEqual(scaled.meetsTarget, false);
      assert.strictEqual(scaled.fallback, scale > 0);
    }
    const clear = wallpaperColor.solveTextStyle({ surfaces: result.surfaces }, ink, target, tone);
    assert.strictEqual(clear.scrimAlpha, 0, 'Do not add extra protection on a readable surface');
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
assert(crystalFlipRatio >= 3.0, `Crystal wallpaper flip card contrast ${crystalFlipRatio.toFixed(2)} < 3.0`);
assert(frostFlipRatio >= 3.0, `Light frost wallpaper flip card contrast ${frostFlipRatio.toFixed(2)} < 3.0`);
assert(darkFlipRatio >= 3.0, `Dark wallpaper flip card contrast ${darkFlipRatio.toFixed(2)} < 3.0`);

// Dynamic flip & search bar glass booster must use only the opacity needed on adversarial patches.
{
  const boostedFlip = color.solveWallpaperGlassSurface({
    tint: { r: 18, g: 30, b: 46 },
    baseAlpha: 0.22,
    maxAlpha: 0.60,
    baseBrightness: 0.84,
    targetBrightness: 0.84,
    saturation: 1.65,
    worstSurface: { r: 255, g: 255, b: 255 },
    inkHex: '#f4f8fc',
    target: 3.0,
  });
  assert(boostedFlip.boosted);
  assertMinimum(boostedFlip.contrast, 3.0, 'Dynamic flip card boost over white');

  const boostedSearch = color.solveWallpaperGlassSurface({
    tint: color.wallpaperTint('#1f6fb8', 0.20, 0.30, 0.028),
    baseAlpha: 0.14,
    maxAlpha: 0.72,
    baseBrightness: 0.92,
    targetBrightness: 0.74,
    saturation: 1.68,
    worstSurface: { r: 255, g: 255, b: 255 },
    inkHex: '#f4f8fc',
    target: 4.5,
  });
  assert(boostedSearch.boosted);
  assertMinimum(boostedSearch.contrast, 4.5, 'Dynamic search bar boost over white');
  const boostedSearchFromLightTint = color.solveWallpaperGlassSurface({
    tint: { r: 239, g: 242, b: 243 },
    boostTint: color.wallpaperTint('#1f6fb8', 0.18, 0.28, 0.026),
    baseAlpha: 0.12,
    maxAlpha: 0.72,
    baseBrightness: 1,
    targetBrightness: 0.74,
    saturation: 1.68,
    worstSurface: { r: 255, g: 255, b: 255 },
    inkHex: '#f4f8fc',
    target: 4.5,
  });
  assert(boostedSearchFromLightTint.boosted);
  const sheen = { r: 218, g: 240, b: 255, a: 0.16 };
  const boostedClassicSheen = color.solveWallpaperGlassSurface({
    tint: { r: 239, g: 242, b: 243 },
    boostTint: color.wallpaperTint('#1f6fb8', 0.18, 0.28, 0.026),
    baseAlpha: 0.12,
    maxAlpha: 0.82,
    baseBrightness: 1,
    targetBrightness: 1,
    saturation: 1.68,
    sheen,
    worstSurface: { r: 255, g: 255, b: 255 },
    inkHex: '#f4f8fc',
    target: 4.5,
  });
  assert(boostedClassicSheen.boosted);
  assertMinimum(boostedClassicSheen.contrast, 4.5, 'Dynamic classic sheen boost over white');
  const unboostedDarkWithSheen = color.solveWallpaperGlassSurface({
    tint: color.wallpaperTint('#1f6fb8', 0.20, 0.30, 0.028),
    baseAlpha: 0.14,
    maxAlpha: 0.72,
    baseBrightness: 1,
    targetBrightness: 0.74,
    saturation: 1.68,
    sheen,
    worstSurface: { r: 0, g: 0, b: 0 },
    inkHex: '#f4f8fc',
    target: 4.5,
  });
  assert.strictEqual(unboostedDarkWithSheen.boosted, false, 'classic sheen over dark backdrop must not trigger unnecessary boost');
  for (const result of [boostedFlip, boostedSearch, boostedSearchFromLightTint, boostedClassicSheen]) {
    const target = result === boostedFlip ? 3 : 4.5;
    assert(result.contrast <= target + 0.01, 'solver continued boosting after reaching its target');
  }
  assertMinimum(boostedSearchFromLightTint.contrast, 4.5, 'Dynamic search bar boost from light tint over white');
}

// Validate wallpaper-tinted frosted suggestions palette across chromatic & achromatic wallpapers.
const suggestSeedSamples = ['#a86c2c', '#2b7a4b', '#1f6fb8', '#c94f6d', '#ffffff', '#000000', '#808080'];
for (const seed of suggestSeedSamples) {
  for (const tone of ['light', 'dark']) {
    const pal = color.deriveWallpaperSuggestionsPalette(seed, tone);
    const surfaceRgba = parseRgbaColor(pal.surface);
    const hoverRgba = parseRgbaColor(pal.hoverBg);
    const textRgb = color.parseHex(pal.text);
    const activeRgb = color.parseHex(pal.activeText);
    assert.strictEqual(surfaceRgba.a, tone === 'dark' ? 0.505 : 0.605, 'Expanded glass opacity');
    assert.strictEqual(surfaceRgba.a, pal.surfaceAlpha);
    const icon = parseRgbaColor(pal.icon);
    const worstBg = tone === 'light' ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
    const matchingBg = tone === 'light' ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
    for (const bgSample of [worstBg, matchingBg]) {
      const effectiveBase = compositeOver(surfaceRgba, bgSample);
      const effectiveHover = compositeOver(hoverRgba, effectiveBase);
      const baseRatio = color.contrast(textRgb, effectiveBase);
      const hoverRatio = color.contrast(activeRgb, effectiveHover);
      for (const [bg, text, opacity, stateLabel] of [[effectiveBase, textRgb, 0.93, 'base'], [effectiveHover, activeRgb, 1, 'hover']]) {
        const matched = compositeOver({ ...text, a: 0.99 }, bg);
        const glyph = compositeOver({ ...icon, a: icon.a * opacity }, bg);
        const label = `${seed}/${tone}/${stateLabel}/${bgSample === worstBg ? 'worst' : 'natural'}`;
        assertMinimum(color.contrast(matched, bg), 4.5, 'Suggestion match ' + label);
        assertMinimum(color.contrast(glyph, bg), 3, 'Suggestion icon ' + label);
      }
      assertMinimum(baseRatio, 4.5, `Wallpaper suggestions (${seed}/${tone}) base`);
      assertMinimum(hoverRatio, 4.5, `Wallpaper suggestions (${seed}/${tone}) hover`);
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

// The clock solver must use the same neutralized hue that is painted by CSS and protect both center and edge.
for (const seed of suggestSeedSamples) {
  const tint = color.wallpaperTint(seed, 0.18, 0.22, 0.02);
  const base = color.parseHex('#ffffff');
  for (const target of [3.0, 4.5]) {
    const result = wallpaperColor.solveTextStyle({ surfaces: [base] }, '#f4f8fc', target, 'light', 1, tint);
    assert(color.rgbToOklch(tint).c <= 0.021);
    assert(result.scrimAlpha > 0 && result.meetsTarget);
    const edge = color.composite(tint, base, result.scrimAlpha * 0.98);
    assertMinimum(result.minimumContrast, target, `Clock center (${seed}/${target})`);
    assertMinimum(color.contrast(color.parseHex(result.color), edge), target, `Clock edge98 (${seed}/${target})`);
  }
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
    assert(menu.minContrast >= 4.5, 'light glass menu over ' + hex);
    if (hex === '#ffffff' || hex === '#ffca60') {
      assertMinimum(menu.idleContrast, 4.5, 'light glass idle over ' + hex);
      assertMinimum(menu.hoverContrast, 4.5, 'light glass hover over ' + hex);
    }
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
  const idleInk = color.parseHex(menu.idleText);
  const hoverInk = color.parseHex(menu.hoverText);
  const hover = color.composite(color.parseHex(dark ? '#ffffff' : '#132336'), menu.menuSurfaceWorstRgb, menu.hoverAlpha);
  const idleR = color.contrast(idleInk, menu.menuSurfaceWorstRgb);
  const hoverR = color.contrast(hoverInk, hover);
  if (name === 'white outside text') {
    assert(menu.alpha <= 0.4, name);
    assert(Math.min(idleR, hoverR) >= 4.5, name);
  } else {
    assertMinimum(idleR, 4.5, `${name} idle`);
    assertMinimum(hoverR, 4.5, `${name} hover`);
  }
  if (!sample) {
    assert.deepStrictEqual([menu.alpha, menu.brightness, menu.hoverAlpha], dark ? [0.515, 0.75, 0.055] : [0.56, 1.06, 0.05]);
  }
  if (name === 'white behind text') assert(menu.alpha > 0.44, name);
}
for (const hue of ['#a86c2c', '#1f6fb8', '#d95b7a', '#ffffff']) {
  const selected = color.deriveWallpaperMenuSelectionPalette(hue, true);
  assert(color.rgbToOklch(selected.surfaceRgb).l <= 0.65 && selected.surfaceAlpha <= 0.50, hue);
  const worstMenu = color.solveWallpaperMenu(hue, true, { percentile: 1, textExtreme: color.parseHex('#ffffff') });
  const selSurface = color.composite(selected.surfaceRgb, worstMenu.menuSurfaceWorstRgb, selected.surfaceAlpha);
  const selText = color.readableColor([selSurface], selected.textHex, '#ffffff', 4.5);
  assertMinimum(selText.ratio, 4.5, `menu selection text (${hue})`);
  for (const darkInk of [true, false]) {
    const ink = color.parseHex(darkInk ? '#132336' : '#f4f8fc');
    const tint = darkInk ? color.parseHex('#f8fcff') : color.wallpaperTint(hue, 0.14, 0.24, 0.022);
    for (const hex of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#d95b7a']) {
      const bg = color.parseHex(hex);
      const alpha = color.solveClearScrim(bg, ink, tint, darkInk ? 0.65 : 0.60);
      const idle = color.contrast(ink, color.composite(tint, bg, alpha));
      const hover = color.composite(tint, bg, Math.max(alpha, darkInk ? 0.24 : 0.18));
      if (alpha > 0) {
        assertMinimum(idle, 3.0, `clear idle on ${hex} with darkInk=${darkInk}`);
        assertMinimum(color.contrast(ink, hover), 3.0, `clear hover on ${hex} with darkInk=${darkInk}`);
      } else {
        assert(idle >= 3.0 && color.contrast(ink, hover) >= 3.0, `clear natural contrast on ${hex} with darkInk=${darkInk}`);
      }
    }
  }
}

// Use the actual CSS for switch tracks and knobs. The off state on smoked
// glass uses an explicit outline to separate the recessed track from the card.
function cssValue(source, selector, property) {
  const block = source.split('\n').map(line => line.trimStart()).join('\n').split('\n' + selector + ' {')[1]?.split('}')[0];
  const value = block?.match(new RegExp('\\b' + property + ':\\s*([^;]+);'))?.[1];
  assert(value, 'Missing ' + selector + ' ' + property);
  return value;
}

function switchColor(selector, property = 'background') {
  const hex = cssValue(styleSource, selector, property).match(/#[a-f0-9]{6}/i)?.[0];
  assert(hex, 'Expected a switch color for ' + selector);
  return color.parseHex(hex);
}

// Validate Light Frost & Smoked Dark wallpaper glass panels, Smoked Dark placeholder, and switches
{
  const ov = { r: 8, g: 22, b: 40 };
  const frostBlock = extractBlock(
    /html\[data-color-scheme="light"\]\s+body\.has-wallpaper\s+:is\(\.settings-panel,\s*\.wallpaper-confirm-dialog,\s*\.onboarding-card,\s*\.toast\)\s*\{([\s\S]*?)\r?\n\s*\}/,
    'Light Frost wallpaper panel block',
  );
  const frostTokens = parseTokens(frostBlock);
  const frostPanel = compositeOver({ r: 238, g: 242, b: 246, a: 0.78 }, { r: 0, g: 0, b: 0 });
  const frostCard = compositeOver({ r: 248, g: 250, b: 253, a: 0.3 }, frostPanel);
  const frostInput = color.parseHex(frostTokens['panel-input-bg']);
  const frostDangerBg = compositeOver({ ...frostInput, a: 0.86 }, frostCard);
  const frostDialog = compositeOver({ r: 240, g: 243, b: 248, a: 0.8 }, compositeOver({ ...ov, a: 0.28 }, { r: 0, g: 0, b: 0 }));
  const frostToast = compositeOver({ r: 240, g: 243, b: 248, a: 0.64 }, { r: 0, g: 0, b: 0 });

  assert.doesNotMatch(
    styleSource,
    /\.setting-card:has\(\.setting-switch\)/,
    'Light Frost switch cards must use the unified frosted card surface instead of a pure-white override',
  );
  assert(color.contrast(color.parseHex(frostTokens['panel-text-primary']), frostPanel) >= 4.5, 'Light Frost panel primary text over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['panel-text-secondary']), frostPanel), 4.5, 'Light Frost panel secondary text over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['panel-text-secondary']), frostCard), 4.5, 'Light Frost card secondary text over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['panel-section-heading-text']), frostCard), 4.5, 'Light Frost section heading over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['panel-accent-text']), frostCard), 4.5, 'Light Frost accent text over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['danger-text']), frostDangerBg), 4.5, 'Light Frost danger text over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['danger-border']), frostCard), 3.0, 'Light Frost danger border over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['placeholder-text']), frostInput), 4.5, 'Light Frost placeholder over input');
  assertMinimum(color.contrast(color.parseHex(frostTokens['range-track']), frostCard), 3.0, 'Light Frost range track over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['toast-text']), frostToast), 4.5, 'Light Frost toast text over black');
  assertMinimum(color.contrast(color.parseHex(frostTokens['panel-text-secondary']), frostDialog), 4.5, 'Light Frost dialog secondary over black');
  assertMinimum(color.contrast(switchColor('html[data-color-scheme="light"] .setting-switch:not(:checked)'), frostCard), 3.0, 'Light Frost switch off track/card');
  assertMinimum(color.contrast(switchColor('.setting-switch:checked'), frostCard), 3.0, 'Light Frost switch on track/card');

  const smokedBlock = extractBlock(
    /html\[data-color-scheme="dark"\]\s+body\.has-wallpaper\s+:is\(\.settings-panel,\s*\.wallpaper-confirm-dialog,\s*\.onboarding-card,\s*\.toast\)\s*\{([\s\S]*?)\r?\n\s*\}/,
    'Smoked Dark wallpaper panel block',
  );
  const smokedTokens = parseTokens(smokedBlock);
  const smokedMobPanel = compositeOver({ r: 34, g: 40, b: 49, a: 0.78 }, compositeOver({ ...ov, a: 0.24 }, { r: 255, g: 255, b: 255 }));
  const smokedCard = compositeOver({ r: 255, g: 255, b: 255, a: 0.05 }, smokedMobPanel);
  const smokedInput = compositeOver({ r: 0, g: 0, b: 0, a: 0.26 }, smokedCard);
  const smokedDangerBg = compositeOver({ r: 42, g: 18, b: 22, a: 0.72 }, smokedCard);
  const smokedDialog = compositeOver({ r: 16, g: 20, b: 28, a: 0.64 }, compositeOver({ ...ov, a: 0.28 }, { r: 255, g: 255, b: 255 }));
  const smokedToast = compositeOver({ r: 16, g: 20, b: 28, a: 0.62 }, { r: 255, g: 255, b: 255 });

  assert(color.contrast(color.parseHex(smokedTokens['panel-text-primary']), smokedMobPanel) >= 4.5, 'Smoked Dark panel primary text over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['panel-text-secondary']), smokedCard), 4.5, 'Smoked Dark card secondary text over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['panel-section-heading-text']), smokedCard), 4.5, 'Smoked Dark section heading over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['placeholder-text']), smokedInput), 4.5, 'Smoked Dark placeholder over tab input');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['danger-text']), smokedDangerBg), 4.5, 'Smoked Dark danger text over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['danger-border']), smokedCard), 3.0, 'Smoked Dark danger border over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['range-track']), smokedCard), 3.0, 'Smoked Dark range track over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['toast-text']), smokedToast), 4.5, 'Smoked Dark toast text over white');
  assertMinimum(color.contrast(color.parseHex(smokedTokens['panel-text-secondary']), smokedDialog), 4.5, 'Smoked Dark dialog secondary over white');
  const smoked = 'html[data-color-scheme="dark"] body.has-wallpaper .settings-panel .setting-switch';
  const smokedTrack = switchColor(smoked);
  assertMinimum(color.contrast(switchColor(smoked + '::before'), smokedTrack), 3, 'Smoked Dark off knob/track');
  assertMinimum(color.contrast(switchColor(smoked, 'border'), smokedCard), 3, 'Smoked Dark off border/card');
  const checked = switchColor(smoked + ':checked');
  assert(checked.g > checked.b && checked.g > checked.r, 'Smoked Dark on switch track must use Morandi green');
  assertMinimum(color.contrast(switchColor(smoked + ':checked::before'), checked), 3, 'Smoked Dark on knob/track');
  assertMinimum(color.contrast(checked, smokedCard), 3, 'Smoked Dark on track/card');
}

for (const [scheme, panel] of [['light', lightPanel], ['dark', darkPanel]]) {
  const card = compositeOver(parseRgbaColor(panel['panel-card-surface']), color.parseHex(panel['panel-bg']));
  for (const checked of [false, true]) {
    const base = '.setting-switch' + (checked ? ':checked' : ':not(:checked)');
    const selector = 'html[data-color-scheme="' + scheme + '"] ' + base;
    const track = switchColor(scheme === 'light' && checked ? base : selector);
    const knob = switchColor((scheme === 'light' ? '.setting-switch' : selector) + '::before');
    if (scheme === 'dark' && checked) {
      assert(track.g > track.b && track.g > track.r, 'Solid Dark on switch track must use Morandi green');
    }
    assertMinimum(color.contrast(track, card), 3, selector + ' track/card');
    assertMinimum(color.contrast(knob, track), 3, selector + ' knob/track');
  }
}

// Check the policy page against its own background in both schemes.
{
  const html = fs.readFileSync(path.join(root, 'privacy-policy.html'), 'utf8');
  const [light, dark] = html.split('@media (prefers-color-scheme: dark) {');
  for (const source of [light, dark]) {
    const background = cssValue(source, 'body', 'background').replace(/^#fff$/, '#ffffff');
    for (const selector of ['h3', '.update-date', 'a']) {
      const fg = cssValue(source, selector, 'color');
      assertMinimum(contrastHex(fg, background), 4.5, 'Privacy ' + selector + ' over ' + background);
    }
  }
}

assert(
  /@media\s*\(prefers-reduced-transparency:\s*reduce\)/.test(styleSource),
  'css/style.css must include @media (prefers-reduced-transparency: reduce) fallback',
);

console.log('Validated 6 Light + 4 Dark palettes, panel/toast/focus tokens, flip clock contrast, wallpaper suggestions tinting, and wallpaper color solvers.');
