# Brand Bucket Field: Android app

A thin Android app (Capacitor) that opens the live website and adds a background location service,
so a rider's position keeps reaching the office with the phone locked. Package `com.brandbucket.field`.
How it behaves is described in `docs/GPS_SETUP.md`.

- `capacitor.config.json`: loads `https://bbanalytics-three.vercel.app` (change `server.url` and `allowNavigation` for another address). `www/` holds only the "can't reach the server" page.
- `android/app/src/main/java/com/brandbucket/field/tracking/`: the tracking service, the schedule, the upload queue and the plugin the website talks to (`BBTracker`). The pure logic (schedule, send rules, queue, uploader) has JVM unit tests in `android/app/src/test`.
- `android/app/src/main/java/com/brandbucket/field/MainActivity.java`: registers the plugin.

## Build

Needs Java 21, the Android SDK (platform 35, build-tools 35) and Gradle 8.11+ (the wrapper downloads it).

```sh
cd android-app
npm install
npx cap sync android
export ANDROID_HOME=/path/to/android-sdk        # or android/local.properties: sdk.dir=...
cd android
./gradlew :app:testDebugUnitTest                # unit tests
./gradlew :app:assembleRelease                  # signed APK: app/build/outputs/apk/release/app-release.apk
```

Then copy the APK to `public/app/brandbucket-field.apk` (and raise `ANDROID_APP.version` in `src/lib/native-tracker.ts`) so the website offers it.

## Signing key

Release builds are signed with a key that is **not in the repository**: `android/keystore.properties` (git-ignored) points at the `.jks` file and holds its passwords.
**Keep the `.jks` file and its passwords safe.** Android only installs an update over an existing install when it is signed with the same key; if the key is lost, everyone has to uninstall and reinstall once. Without `keystore.properties` the release build is unsigned.

Because the app loads the live website, most changes (screens, rules, the schedule logic on the website side) need no new APK. A new APK is only needed to change native code (the service, permissions, the plugin).
