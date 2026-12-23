# Contributing

Thanks for helping improve WillowTab. This repository is a small public browser extension, so contribution notes stay intentionally lightweight.

## Development

Because the app scripts use native ES modules (`<script type="module" src="js/main.js">`), load the repository as an unpacked extension from `chrome://extensions`, or serve the repository root over a local HTTP server (for example `python -m http.server`) rather than opening `file://newtab.html` directly.

Before submitting code changes, check every JS file individually (`node --check` only validates its first argument; `js/*.js` includes `<head>` classic scripts such as `js/clock-renderers.js`) and run the validation scripts:

```bash
(
  status=0
  for file in js/*.js js/modules/*.js js/modules/wallpaper-providers/*.js chrome-store/js/i18n.js pack-zip.js scripts/*.js; do
    node --check "$file" || status=1
  done
  exit "$status"
)
node scripts/validate-runtime.js
node scripts/validate-colors.js
node scripts/validate-e2e.js
```

On Windows PowerShell, the equivalent syntax check loop is:

```powershell
$failed = $false
Get-ChildItem js/*.js, js/modules/*.js, js/modules/wallpaper-providers/*.js, chrome-store/js/i18n.js, pack-zip.js, scripts/*.js | ForEach-Object {
  node --check $_.FullName
  if ($LASTEXITCODE -ne 0) { $failed = $true }
}
if ($failed) { exit 1 }
```

### E2E Validation Setup (Playwright without `package.json`)

This repository has no `package.json` or `node_modules` directory. To run `scripts/validate-e2e.js`, install Playwright and its Chromium binary in an external tool directory and point `NODE_PATH` to that directory's `node_modules`:

```bash
# Example: install Playwright once in an external folder
mkdir -p ~/.local/share/willowtab-e2e && cd ~/.local/share/willowtab-e2e
npm init -y && npm install playwright
npx playwright install chromium

# Run E2E from the repository root
NODE_PATH="$HOME/.local/share/willowtab-e2e/node_modules" node scripts/validate-e2e.js
```

On Windows PowerShell (or when using system Chrome/Edge + a preinstalled Playwright directory recorded in gitignored `AGENTS.local.md`):

```powershell
$env:NODE_PATH = 'C:\path\to\playwright-env\node_modules'
node scripts/validate-e2e.js
```

By default, `scripts/validate-e2e.js` writes no screenshots to disk; pass `AERO_SCREENSHOT_DIR=/tmp/willowtab-shots` only when you need to inspect visual captures locally.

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

Please include a short summary, validation commands, and screenshots for visible UI or documentation changes. Upload PR review screenshots directly into the GitHub PR description or comments rather than committing temporary review images into `docs/screenshots/`.
