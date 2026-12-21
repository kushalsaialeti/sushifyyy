// Android is maintained in Git. Check settings shared with Expo before Gradle runs.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { AndroidConfig: { Manifest }, XML } = require('expo/config-plugins');
const config = require('../app.config.ts').default;

async function check() {
  const main = 'android/app/src/main';
  const manifest = await Manifest.readAndroidManifestAsync(main + '/AndroidManifest.xml');
  const app = Manifest.getMainApplicationOrThrow(manifest);
  const activity = Manifest.getMainActivityOrThrow(manifest);
  assert.equal(activity.$['android:screenOrientation'], config.orientation);
  assert.equal(app.$['android:allowBackup'], String(config.android.allowBackup));
  assert.equal(activity.$['android:windowSoftInputMode'], { resize: 'adjustResize', pan: 'adjustPan' }[config.android.softwareKeyboardLayoutMode]);
  const data = activity['intent-filter'].flatMap(filter => filter.data ?? []);
  for (const host of ['listen', 'login']) {
    assert(data.some(item => item.$['android:scheme'] === config.scheme && item.$['android:host'] === host),
      'Missing Android callback for ' + host);
  }
  const permissions = manifest.manifest['uses-permission'];
  for (const name of config.android.blockedPermissions) {
    assert(permissions.some(p => p.$['android:name'] === name && p.$['tools:node'] === 'remove'), 'Missing removal of ' + name);
  }
  assert(permissions.some(p => p.$['android:name'] === 'android.permission.RECORD_AUDIO' && p.$['tools:node'] !== 'remove'));

  const values = async file => (await XML.readXMLAsync({ path: main + '/res/values/' + file + '.xml' })).resources;
  const strings = (await values('strings')).string;
  const colors = (await values('colors')).color;
  const value = (items, name) => items.find(item => item.$.name === name)?._;
  assert.equal(value(strings, 'app_name'), config.name);
  assert.equal(value(strings, 'expo_system_ui_user_interface_style'), config.userInterfaceStyle);
  assert.equal(value(colors, 'activityBackground'), config.backgroundColor);
  const splash = config.plugins.find(plugin => plugin[0] === 'expo-splash-screen');
  assert.equal(value(colors, 'splashscreen_background'), splash[1].backgroundColor);

  const gradle = readFileSync('android/app/build.gradle', 'utf8');
  assert.equal(gradle.match(/applicationId\s+['"]([^'"]+)/)?.[1], config.android.package);
  assert.equal(gradle.match(/versionName\s+['"]([^'"]+)/)?.[1], config.version);
  const fallback = gradle.match(/getenv\("SUSHIFY_VERSION_CODE"\)\s*\?:\s*"(\d+)"/)?.[1];
  assert(fallback, 'Check the Android version code override');
  assert.equal(Number(process.env.SUSHIFY_VERSION_CODE ?? fallback), config.android.versionCode);
  console.log('PASS Android identity, permissions, callbacks, activity and theme match the Expo config');
}
check().catch(error => { console.error(error); process.exitCode = 1; });
