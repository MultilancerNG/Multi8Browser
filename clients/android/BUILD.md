# Build and sign the Android client

Use Linux, Bash 4+, JDK 17 or 21 (including keytool), zip/unzip, OpenSSL and util-linux. The Android SDK supplies the compiler platform, resource packager, DEX compiler, aligner and APK signer. Install the pinned packages with Android Studio's SDK Manager or the command below.

```sh
sdkmanager 'platforms;android-35' 'build-tools;35.0.1'
export ANDROID_HOME=/absolute/path/to/Android/Sdk
clients/android/build-apk.sh
```

The default output is `clients/android/build/Multi8Browser.apk`. Pass an output path as the first argument to save it elsewhere. Each build verifies the APK signature, alignment, package ID, launch activity, Android version requirements and the packaged activity class before copying the artifact. The final line gives its SHA-256 checksum.

## Development builds

On the first build, the script generates a private RSA development key and stores it under `$XDG_DATA_HOME/multi8browser/android-signing`, defaulting to `~/.local/share/multi8browser/android-signing`. Use `MULTI8_ANDROID_DEV_KEY_DIR` to select a private persistent directory outside source control. Keep this directory for subsequent development updates. The development APK can be installed on Android 8.0 or newer.

## Release builds

Provide a keystore for the intended publisher. Set the following variables in a protected signing job or through your secret manager.

| Variable | Value |
| --- | --- |
| `MULTI8_ANDROID_KEYSTORE` | Path to the release keystore |
| `MULTI8_ANDROID_KEY_ALIAS` | Signing key alias |
| `MULTI8_ANDROID_STORE_PASS` | Keystore password |
| `MULTI8_ANDROID_KEY_PASS` | Key password, if different from the keystore password |

```sh
clients/android/build-apk.sh /absolute/path/to/Multi8Browser.apk
```

Android requires a matching signing identity for in-place updates. Increase `android:versionCode` for each published update and retain the original signing key securely. A development-signed installation must be uninstalled before installing a build signed with a different release key.

## Install and open

Transfer the APK to the device and open it using Android's package installer. With a connected development device you can also run the following commands.

```sh
adb install -r clients/android/build/Multi8Browser.apk
adb shell am start -n com.multi8browser.mobile/.MainActivity
```

Enter the HTTPS address of your Multi8Browser host. The device must be able to reach that address and validate its TLS certificate. Backend account permissions, browser leases and audit events apply to Android sessions.
