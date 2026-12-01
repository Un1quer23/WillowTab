# Contributing

Thanks for helping improve WillowTab. This repository is a small public browser extension, so contribution notes stay intentionally lightweight.

## Development

Because the app scripts use native ES modules (`<script type="module" src="js/main.js">`), load the repository as an unpacked extension from `chrome://extensions`, or serve the repository root over a local HTTP server (for example `python -m http.server`) rather than opening `file://newtab.html` directly.

Before submitting code changes, check every JS file individually (`node --check` only validates its first argument) and run the validation scripts:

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
