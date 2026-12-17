#!/bin/sh
set -e

# Xcode Cloud checks out the repo without node_modules or the generated
# Capacitor files (ios/App/App/public, capacitor.config.json, config.xml).
cd "$CI_PRIMARY_REPOSITORY_PATH"

if ! command -v node >/dev/null 2>&1; then
  brew install node
fi

npm ci
npm run build
npx cap sync ios
