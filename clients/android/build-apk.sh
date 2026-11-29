#!/usr/bin/env bash
# Build the native Android client using SDK Build Tools and a JDK.
set -euo pipefail
umask 077

client_dir=$(cd "$(dirname "$0")" && pwd)
src="$client_dir/app/src/main"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
output=${1:-"$client_dir/build/Multi8Browser.apk"}
if [[ -z "$sdk" ]]; then
    echo "Set ANDROID_HOME to the Android SDK containing Platform 35 and Build Tools 35.0.1." >&2
    exit 2
fi
tools="$sdk/build-tools/35.0.1"
platform="$sdk/platforms/android-35/android.jar"
for tool in aapt aapt2 apksigner d8 dexdump zipalign; do
    [[ -x "$tools/$tool" ]] || { echo "Missing Android SDK tool: $tools/$tool" >&2; exit 2; }
done
[[ -f "$platform" ]] || { echo "Missing Android Platform 35." >&2; exit 2; }
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/gen" "$stage/classes" "$stage/dex"

"$tools/aapt2" compile --dir "$src/res" -o "$stage/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$src/AndroidManifest.xml" \
    --java "$stage/gen" -o "$stage/application.apk" "$stage/resources.zip"
mapfile -d '' sources < <(find "$src/java" "$stage/gen" -name '*.java' -print0)
if command -v javac >/dev/null; then compiler=(javac)
else compiler=(java -m jdk.compiler/com.sun.tools.javac.Main); fi
"${compiler[@]}" -encoding UTF-8 -source 8 -target 8 -Xlint:-options \
    -bootclasspath "$tools/core-lambda-stubs.jar:$platform" -d "$stage/classes" "${sources[@]}"
(cd "$stage/classes" && zip -q -r "$stage/classes.jar" .)
"$tools/d8" --min-api 26 --release --lib "$platform" --output "$stage/dex" "$stage/classes.jar"
TZ=UTC touch -d @946684800 "$stage/dex/classes.dex"
(cd "$stage/dex" && TZ=UTC zip -X -q -0 "$stage/application.apk" classes.dex)
"$tools/zipalign" -f 4 "$stage/application.apk" "$stage/aligned.apk"

if [[ -n "${MULTI8_ANDROID_KEYSTORE:-}" ]]; then
    keystore=$MULTI8_ANDROID_KEYSTORE
    alias=${MULTI8_ANDROID_KEY_ALIAS:?Set MULTI8_ANDROID_KEY_ALIAS for release signing}
    : "${MULTI8_ANDROID_STORE_PASS:?Set MULTI8_ANDROID_STORE_PASS for release signing}"
    export MULTI8_ANDROID_KEY_PASS=${MULTI8_ANDROID_KEY_PASS:-"$MULTI8_ANDROID_STORE_PASS"}
    echo "Signing with the configured release keystore."
else
    key_root=${MULTI8_ANDROID_DEV_KEY_DIR:-"${XDG_DATA_HOME:-$HOME/.local/share}/multi8browser/android-signing"}
    mkdir -p "$key_root"
    chmod 700 "$key_root"
    # Serialize first-time key generation. A failed generation leaves no partial key pair.
    exec 9>"$key_root/build.lock"
    flock 9
    alias=multi8-development
    if [[ ! -d "$key_root/development" ]]; then
        pending=$(mktemp -d "$key_root/.pending.XXXXXX")
        trap 'rm -rf -- "$stage" "${pending:-}"' EXIT
        openssl rand -hex 32 > "$pending/password"
        export MULTI8_ANDROID_STORE_PASS
        MULTI8_ANDROID_STORE_PASS=$(<"$pending/password")
        keytool -genkeypair -noprompt -storetype PKCS12 -keystore "$pending/key.p12" \
            -storepass:env MULTI8_ANDROID_STORE_PASS -keypass:env MULTI8_ANDROID_STORE_PASS \
            -alias "$alias" -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 3650 \
            -dname 'CN=Multi8Browser Development'
        mv -- "$pending" "$key_root/development"
        trap 'rm -rf -- "$stage"' EXIT
    fi
    keystore="$key_root/development/key.p12"
    export MULTI8_ANDROID_STORE_PASS
    MULTI8_ANDROID_STORE_PASS=$(<"$key_root/development/password")
    export MULTI8_ANDROID_KEY_PASS=$MULTI8_ANDROID_STORE_PASS
    flock -u 9
    echo "Signing with this machine's development key."
fi
"$tools/apksigner" sign --ks "$keystore" --ks-key-alias "$alias" \
    --ks-pass env:MULTI8_ANDROID_STORE_PASS --key-pass env:MULTI8_ANDROID_KEY_PASS \
    --v4-signing-enabled false --out "$stage/signed.apk" "$stage/aligned.apk"
unset MULTI8_ANDROID_STORE_PASS MULTI8_ANDROID_KEY_PASS
"$tools/apksigner" verify --verbose --print-certs "$stage/signed.apk"
"$tools/zipalign" -c 4 "$stage/signed.apk"
"$tools/aapt" dump badging "$stage/signed.apk" > "$stage/badging"
grep -E '^(package:|sdkVersion:|targetSdkVersion:|launchable-activity:)' "$stage/badging"
grep -Fq "package: name='com.multi8browser.mobile'" "$stage/badging"
grep -Fq "launchable-activity: name='com.multi8browser.mobile.MainActivity'" "$stage/badging"
grep -Fxq "sdkVersion:'26'" "$stage/badging"
grep -Fxq "targetSdkVersion:'35'" "$stage/badging"
unzip -p "$stage/signed.apk" classes.dex > "$stage/packaged.dex"
"$tools/dexdump" "$stage/packaged.dex" > "$stage/classes.txt"
grep -Fq "'Lcom/multi8browser/mobile/MainActivity;'" "$stage/classes.txt"
mkdir -p "$(dirname "$output")"
install -m 0644 "$stage/signed.apk" "$output"
sha256sum "$output"
