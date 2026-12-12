#!/usr/bin/env bash
# Dopo il commit: compila l'APK in locale, crea il tag della versione corrente, pubblica commit + tag su GitHub
# e carica l'APK nella release. Il tag avvia il workflow "Release" (release GitHub, immagine Docker, installer desktop).
set -euo pipefail
v="$(tr -d '[:space:]' < VERSION)"
git diff --quiet HEAD || { echo "Ci sono modifiche non committate."; exit 1; }
bash scripts/build-apk.sh
git tag -a "v$v" -m "MyVideo $v"
git push origin HEAD "v$v"
echo "Attendo la release v$v su GitHub per caricare l'APK..."
for _ in $(seq 1 60); do
  gh release view "v$v" >/dev/null 2>&1 && break
  sleep 5
done
gh release upload "v$v" "dist-apk/MyVideo-$v.apk" --clobber
echo "Pubblicata la versione v$v (APK compilato in locale)"
