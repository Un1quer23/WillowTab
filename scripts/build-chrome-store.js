const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const chromeDir = path.join(root, 'chrome-store');

const sharedFiles = [
  'css/style.css',
  'icons/icon128.png',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/ntp16.png',
  'icons/ntp48.png',
  'icons/ntp128.png',
  'js/assets.js',
  'js/color.js',
  'js/main.js',
  'js/modules/clock.js',
  'js/modules/clock-renderers.js',
  'js/modules/clock-settings.js',
  'js/modules/modal.js',
  'js/modules/onboarding.js',
  'js/modules/search.js',
  'js/modules/settings-panel.js',
  'js/modules/theme-picker.js',
  'js/modules/toast.js',
  'js/modules/wallpaper-bing.js',
  'js/modules/wallpaper-gallery.js',
  'js/modules/wallpaper-providers/bing.js',
  'js/modules/wallpaper-view.js',
  'js/preferences.js',
  'js/theme.js',
  'js/wallpaper-color.js',
  'js/wallpaper-policy.js',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json',
  'LICENSE',
  'privacy-policy.html',
];

const chromeOverrides = [
  'manifest.json',
  'newtab.html',
  'README.md',
  'js/i18n.js',
];

const sharedOverrideBlocks = [
  {
    file: 'newtab.html',
    start: '<head>',
    end: '          <section class="setting-group setting-card" id="suggestions-group">',
  },
  {
    file: 'newtab.html',
    start: '          <!-- End of suggestions group -->',
    end: '</html>',
  },
  {
    file: 'js/i18n.js',
    start: "      'greeting.深夜': '夜深了，注意休息',",
    end: "      'engine.baidu':",
  },
  {
    file: 'js/i18n.js',
    start: "      'settings.title': '设置',",
    end: "      'settings.suggestionsDesc':",
  },
  {
    file: 'js/i18n.js',
    start: "      'settings.suggestionsOn': '已开启',",
    end: '    en: {',
  },
  {
    file: 'js/i18n.js',
    start: "      'greeting.深夜': 'Good night',",
    end: "      'engine.baidu':",
  },
  {
    file: 'js/i18n.js',
    start: "      'settings.title': 'Settings',",
    end: "      'settings.suggestionsDesc':",
  },
  {
    file: 'js/i18n.js',
    start: "      'settings.suggestionsOn': 'On',",
    end: '  if (document.readyState === \'loading\') {',
  },
];

function copyFile(relativePath) {
  const from = path.join(root, relativePath);
  const to = path.join(chromeDir, relativePath);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function assertExists(relativePath) {
  const file = path.join(chromeDir, relativePath);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing Chrome override: ${relativePath}`);
  }
}

function getBlock(source, start, end, label) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  if (startIndex === -1 || endIndex === -1) {
    throw new Error(`Missing shared block boundary in ${label}`);
  }
  if (source.indexOf(start, startIndex + start.length) !== -1) {
    throw new Error(`Duplicate shared block start in ${label}`);
  }
  return { startIndex, endIndex, content: source.slice(startIndex, endIndex) };
}

function syncOverrideBlock({ file, start, end }) {
  const from = path.join(root, file);
  const to = path.join(chromeDir, file);
  const source = fs.readFileSync(from, 'utf8');
  const target = fs.readFileSync(to, 'utf8');
  const sourceBlock = getBlock(source, start, end, file);
  const targetBlock = getBlock(target, start, end, `chrome-store/${file}`);
  const next = target.slice(0, targetBlock.startIndex)
    + sourceBlock.content
    + target.slice(targetBlock.endIndex);
  fs.writeFileSync(to, next);
}

for (const file of sharedFiles) {
  copyFile(file);
}

for (const block of sharedOverrideBlocks) {
  syncOverrideBlock(block);
}

for (const file of chromeOverrides) {
  assertExists(file);
}

console.log(`Synced ${sharedFiles.length} shared files into chrome-store.`);
console.log(`Synced ${sharedOverrideBlocks.length} shared override blocks into chrome-store.`);
console.log(`Kept ${chromeOverrides.length} Chrome Web Store override files.`);
