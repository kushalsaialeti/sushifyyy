const assert = require('node:assert/strict');
const Module = require('node:module');
const config = require('../metro.config.js');

const serve = config.server.enhanceMiddleware(req => req.headers.accept, {});
for (const [url, accept, expected] of [
  ['/entry.bundle?dev=true&platform=android&lazy=true', 'multipart/mixed', '*/*'],
  ['/entry.bundle?platform=android', 'multipart/mixed', '*/*'],
  ['/entry.bundle?platform=ios', 'multipart/mixed', 'multipart/mixed'],
  ['/entry.bundle?platform=android', 'application/javascript', 'application/javascript'],
  ['/asset?platform=android', 'multipart/mixed', 'multipart/mixed'],
]) {
  assert.equal(serve({ url, headers: { accept } }, {}, () => {}), expected, url);
}
console.log('PASS Android Metro bundle transfer, iOS and asset requests');

// Check remount behavior without loading Android's native SVG implementation.
const dimensions = { width: 390, height: 844, scale: 1 };
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'react-native') {
    return { StyleSheet: { absoluteFill: {} }, View: 'view', useWindowDimensions: () => dimensions };
  }
  if (name === 'react-native-svg') {
    return { __esModule: true, default: 'svg', Defs: 'defs', LinearGradient: 'linearGradient', Rect: 'rect', Stop: 'stop' };
  }
  return load.call(this, name, ...args);
};
global.React = require('react');
const { GlossFill } = require('../src/components/GlossFill.tsx');
Module._load = load;
for (const variant of ['button', 'segment', 'slider']) {
  const key = () => GlossFill({ variant }).props.children.key;
  const original = key();
  assert.equal(key(), original);
  dimensions.width = 360;
  const compact = key();
  dimensions.width = 430;
  assert.equal(new Set([original, compact, key()]).size, 3);
  dimensions.width = 390;
  assert.equal(key(), original);
}
console.log('PASS SVG surface keys at 360, 390 and 430 dp');
