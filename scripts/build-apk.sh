#!/usr/bin/env bash
# Compila l'APK firmato IN LOCALE (non su GitHub) con il keystore fisso in ../MyVideo-keystore/.
# Uso: bash scripts/build-apk.sh   ->  dist-apk/MyVideo-<versione>.apk
# La chiave e' sempre la stessa: l'APK si installa sopra quello precedente mantenendo i dati.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
KS_DIR="${KEYSTORE_DIR:-$ROOT/../MyVideo-keystore}"
KS="$KS_DIR/myvideo-release.keystore"
[ -f "$KS" ] || { echo "Keystore non trovato: $KS (vedi docs/android-app.md, sezione Firma)"; exit 1; }
PW="$(sed -n 's/^password store\/chiave: //p' "$KS_DIR/PASSWORD.txt" | tr -d '\r\n')"
V="$(tr -d '[:space:]' < VERSION)"

( cd web && npm ci --silent && npm run build && npx cap sync android )
export APP_VERSION="$V" KEYSTORE_FILE="$KS" KEYSTORE_PASSWORD="$PW" KEY_ALIAS=myvideo KEY_PASSWORD="$PW"
( cd web/android && ./gradlew assembleRelease --console=plain -q )
mkdir -p dist-apk
cp web/android/app/build/outputs/apk/release/app-release.apk "dist-apk/MyVideo-$V.apk"
echo "APK: dist-apk/MyVideo-$V.apk"
