#!/bin/sh
# Construit dist/ia-routeur.mjs : le routeur en un seul module ES, pour les applications sans
# compilation (navigateur). Les SDK n'y sont pas inclus : l'application les fournit via `charger`.
set -e
npx esbuild src/index.js --bundle --format=esm --platform=neutral --external:@anthropic-ai/sdk --external:@google/genai --external:@mistralai/mistralai \
  --legal-comments=inline --outfile=dist/ia-routeur.mjs
