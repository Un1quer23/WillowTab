# Contributing

Thanks for helping improve WillowTab. This repository is a small public browser extension, so contribution notes stay intentionally lightweight.

## Development

Because the app scripts use native ES modules (`<script type="module" src="js/main.js">`), load the repository as an unpacked extension from `chrome://extensions`, or serve the repository root over a local HTTP server (for example `python -m http.server`) rather than opening `file://newtab.html` directly.

Before submitting code changes, run:

```bash
node --check js/assets.js js/color.js js/i18n.js js/main.js js/modules/clock.js js/modules/clock-renderers.js js/modules/clock-settings.js js/modules/modal.js js/modules/onboarding.js js/modules/search.js js/modules/settings-panel.js js/modules/theme-picker.js js/modules/toast.js js/modules/wallpaper-bing.js js/modules/wallpaper-gallery.js js/modules/wallpaper-providers/bing.js js/modules/wallpaper-view.js js/preferences.js js/theme.js js/wallpaper-color.js js/wallpaper-policy.js pack-zip.js scripts/build-chrome-store.js scripts/validate-colors.js scripts/validate-e2e.js scripts/validate-release.js scripts/validate-runtime.js
node scripts/validate-runtime.js
node scripts/validate-colors.js
node scripts/validate-e2e.js
```

## Release Validation

Before publishing extension packages, run:

```bash
node scripts/build-chrome-store.js
node pack-zip.js generic
node pack-zip.js chrome
node scripts/validate-release.js
```

The validation script checks version consistency, package file existence, zip freshness, and `_locales/*/messages.json` paths.

## Packaging

Use the existing Node.js packaging scripts. Do not use PowerShell `Compress-Archive` for extension zips because it can flatten `_locales/*/messages.json` paths and produce invalid Chrome Web Store packages.

## Pull Requests

Please include a short summary, validation commands, and screenshots for visible UI or documentation changes.
