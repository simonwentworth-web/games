/*
 * Capacitor settings for the Android app.
 *
 * appId is the app's ID on Google Play and can never change once the app is published. To pick
 *   your own (e.g. com.yourname.duelofwits), change it here and as applicationId in
 *   android/app/build.gradle before the first upload.
 * DUEL_SERVER_URL: the game server (see scripts/build-www.js). An http:// address turns on
 *   cleartext traffic so you can test against a server on your own network; never ship that.
 */
const server = String(process.env.DUEL_SERVER_URL || '').trim();
const testingOverHttp = /^http:\/\//i.test(server);

/** @type {import('@capacitor/cli').CapacitorConfig} */
module.exports = {
  appId: 'com.duelofwits.app',
  appName: 'Duel of Wits',
  webDir: 'www',
  backgroundColor: '#11132e',
  server: {
    androidScheme: 'https',
    cleartext: testingOverHttp
  },
  android: {
    allowMixedContent: testingOverHttp
  },
  plugins: {
    SystemBars: {
      style: 'DARK', // light icons on the game's dark blue
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover'
    }
  }
};
