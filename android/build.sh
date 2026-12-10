#!/usr/bin/env bash
# Compile l'APK sans Gradle : aapt2 -> javac -> d8 -> zipalign -> apksigner
# Usage : bash build.sh [--install]
set -euo pipefail
cd "$(dirname "$0")"
SDK=../sdk
BT=$SDK/build-tools
JAR=$SDK/platform/android.jar
VERSION_CODE=${VERSION_CODE:-2}
VERSION_NAME=${VERSION_NAME:-1.1}
OUT=build

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "== ressources"
"$BT/aapt2.exe" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2.exe" link -I "$JAR" --manifest AndroidManifest.xml -A assets -o "$OUT/base.apk" \
  --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 33 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$OUT/res.zip"

echo "== java"
javac -parameters -nowarn -Xlint:-options --release 8 -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" \
  $(find src "$OUT/gen" -name '*.java')

echo "== dex"
"$BT/d8.bat" --release --lib "$JAR" --min-api 26 --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')

echo "== apk"
python - "$OUT/base.apk" "$OUT/dex/classes.dex" "$OUT/unsigned.apk" <<'EOF'
import shutil, sys, zipfile
shutil.copy(sys.argv[1], sys.argv[3])
with zipfile.ZipFile(sys.argv[3], "a", zipfile.ZIP_DEFLATED) as z:
    z.write(sys.argv[2], "classes.dex")
EOF
"$BT/zipalign.exe" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

KEYTOOL=$(command -v keytool || ls "/c/Program Files/Java/"*/bin/keytool.exe | head -1)
if [ ! -f deck.keystore ]; then
  "$KEYTOOL" -genkeypair -keystore deck.keystore -storepass streamdeck -keypass streamdeck -alias deck \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Stream Deck Tablette"
fi
"$BT/apksigner.bat" sign --ks deck.keystore --ks-pass pass:streamdeck --key-pass pass:streamdeck \
  --out ../StreamDeck.apk "$OUT/aligned.apk"
echo "== OK : $(cd .. && pwd)/StreamDeck.apk"

if [ "${1:-}" = "--install" ]; then
  ADB=../../platform-tools/adb.exe
  "$ADB" install -r ../StreamDeck.apk
fi
