# Duel of Wits for Android

The game from the folder above, packaged as an Android app with [Capacitor](https://capacitorjs.com).
The game code is shared, not copied: `scripts/build-www.js` builds `www/` from `../index.html`,
`../css`, `../js` and `../assets` each time, so a change to the game is in the next app build.

What the app adds to the web version:

- **The phone's own voice and speech recognition**, through native plugins. Android's WebView has
  no working Web Speech API, so without these the quizmaster would be silent and answers would
  have to be typed. `src/native.js` wraps the plugins and `../js/voice.js` uses it when it's there.
- **Microphone permission up front**: the app asks before the first question, not in the middle
  of one. If it's refused, answers are typed, and the game says where to turn it back on.
- **The screen stays on** during a game (keep-awake plugin) and **buzzes vibrate** (haptics).
- **Works offline**: the fonts are bundled, and without a game server it plays the built-in
  questions and judges on the phone.
- **Locked to portrait**, dark system bars, the Duel of Wits icon and splash screen.
- Android's **back button** pauses the game, as on the web.

## Build it

You need:

- **Node 24 or newer.** Capacitor 9's command-line tool needs it. The game itself runs on Node 20.
- **JDK 21** and the **Android SDK** with platform 37 and build tools 37. Installing
  [Android Studio](https://developer.android.com/studio) gives you both. Otherwise use the
  command-line tools:
  `sdkmanager "platforms/android-37.0" "build-tools/37.0.0" "platform-tools"`.
- `ANDROID_HOME` set to the SDK folder, or `sdk.dir=...` in `android/local.properties`.

```bash
cd duel-of-wits/mobile
npm install
npm run apk
```

The app is at `android/app/build/outputs/apk/debug/app-debug.apk`. To put it on a phone, turn
on USB debugging and run `adb install -r` with that file, or copy it over and open it (allow
installs from unknown sources when asked). `npm run open` opens the project in Android Studio,
which can run it on a phone or an emulator.

### Pointing it at a game server

The AI quizmasters (fresh questions and AI judging for everyone; their AI voices for Premium and
each phone's first game) live on the game server
(`../server.js`; see "Put it online" in the main README). The app finds it in one of two ways:

- **Typed in the app.** Tap the connection label at the top of the setup screen and enter the
  server's address, e.g. `duel-of-wits.onrender.com`. The app remembers it.
- **Built in**, so players don't have to:

  ```bash
  DUEL_SERVER_URL=https://quiz.example.com npm run apk
  ```

With no server, or no connection, the app plays offline: built-in questions, judged on the phone,
read by the phone's own voice. If the server is asleep (free hosting plans), the app waits up to
a minute and a half for it to wake, and offers to play offline meanwhile.

The server already accepts calls from the app (it allows the app's `https://localhost` origin;
change that with `CORS_ORIGINS`). For a quick test against a server on your own Wi-Fi you can use
`http://192.168.x.x:8080`. That turns on unencrypted traffic in the build, so never publish one.

### Releasing on Google Play

1. **Choose the app ID first.** It's `com.duelofwits.app` now, and it can never change once
   the app is on Google Play. To use your own (e.g. `com.yourname.duelofwits`), change `appId`
   in `capacitor.config.js` and `applicationId` in `android/app/build.gradle`.
2. **Make an upload key** and keep it, and its passwords, out of the repository:
   `keytool -genkeypair -keystore duel-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`
3. **Build the bundle** with the key's details in environment variables:

   ```bash
   DUEL_SERVER_URL=https://quiz.example.com \
   DUEL_KEYSTORE=/path/to/duel-upload.jks DUEL_KEYSTORE_PASSWORD=... \
   DUEL_KEY_ALIAS=upload DUEL_KEY_PASSWORD=... \
   npm run bundle
   ```

   Upload `android/app/build/outputs/bundle/release/app-release.aab`. Raise `versionCode` in
   `android/app/build.gradle` for every upload.
4. **Play Console requirements:**
   - A **privacy policy**, since the app uses the microphone and sends spoken answers to the
     server when AI hearing is on.
   - The **data safety** form.
   - The **content rating** questionnaire.
   - The **target audience**. If you include children under 13, Google's Families policy applies.
   - New personal developer accounts must also run a **closed test** first (currently 12 testers
     for 14 days).

Premium purchases through Google Play Billing are the next phase (see the main README).

## Layout

```
capacitor.config.js     app ID, name, server scheme, system bar style
scripts/build-www.js    builds www/ from the game, with config.js and the native bridge
scripts/make-icons.js   draws the launcher icons, splash screens and web icons from ../assets/logo.svg
src/native.js           the bridge: phone voice, speech recognition, keep-awake, haptics, bar colours
tests/native.test.js    the bridge against stand-in plugins
android/                the Android Studio project (generated by Capacitor, then customised)
```

The customisations in `android/` are:
- **Manifest:** portrait orientation, microphone permissions (with the microphone marked
  optional, so phones without one can still install the app);
- **Styles and colours:** the dark blue window and splash;
- **Icons and splash images;**
- **`app/build.gradle`:** release signing from environment variables, and the version.

`npm test` runs the bridge tests. They need no phone.
