const assert = require('node:assert/strict');
const Module = require('node:module');
const load = Module._load;
const files = new Map();
const state = { currentState: 'active' };
let granted = true;
let index = 0;
class File {
  constructor(uri) { this.uri = uri; }
  get exists() { return files.has(this.uri); }
  get size() { return files.get(this.uri) || 0; }
  copy(next) { files.set(next.uri, this.size); }
  delete() { files.delete(this.uri); }
}
Module._load = function (name, ...args) {
  if (name === 'react-native') return { AppState: state };
  if (name === 'expo-file-system') return { File };
  if (name === 'expo-audio') return { requestRecordingPermissionsAsync: async () => ({ granted }), setAudioModeAsync: async () => {} };
  if (name === '@/hooks/useAudioRoute') return {};
  if (name === './LocalExporter') return { measureWavePeaks: async () => [0.1] };
  if (name === './waveFile') return { mediaFile: () => new File('recording-' + (++index)) };
  return load.call(this, name, ...args);
};
const { DeviceAudioEngine } = require('../src/services/DeviceAudioEngine.ts');
const stream = {
  sampleRate: 48000, channels: 1,
  addListener(name, event) { this.send = event; return { remove() {} }; },
  async start() { this.running = true; },
  stop() { this.running = false; },
  async startFileRecordingAsync({uri}) { this.uri = uri; if (!files.has(uri)) files.set(uri,44); },
  record(seconds) {
    assert(this.running);
    const data = new Int16Array(seconds * this.sampleRate);
    data.fill(4096);
    files.set(this.uri,files.get(this.uri) + data.byteLength);
    this.send({ data: data.buffer, channels: this.channels, sampleRate: this.sampleRate });
  },
};
const engine = new DeviceAudioEngine(stream, 'creator', 'natural');
const wait = () => new Promise(setImmediate);
(async () => {
  engine.connect();
  granted = false;
  engine.prepare(); await wait();
  assert.equal(engine.getSnapshot().status,'denied');
  granted = true;
  engine.prepare(); await wait();
  stream.record(1);
  assert(engine.split(1));
  engine.pause();
  assert.equal(engine.getFrame().seconds,1);
  engine.start(); await wait();
  stream.record(2);
  const take = await engine.finish();
  assert.equal(take.duration,3);
  assert.equal(files.get(take.uri),44 + 3 * 96000);
  assert.deepEqual(take.splits,[1]);
  engine.prepare(take); await wait();
  stream.record(1); engine.interrupt(true);
  assert.equal(engine.getSnapshot().status,'paused');
  assert(engine.getSnapshot().earphonesDisconnected);
  engine.discardDraft(take);
  assert.equal(files.size,1);
  engine.prepare(take); await wait();
  assert.equal(await engine.finish(),null);
  assert.equal(files.get(take.uri),44 + 3 * 96000);
  assert.equal(engine.getSnapshot().status,'finished');
  state.currentState='background';
  engine.prepare(take); await wait();
  assert.equal(engine.getSnapshot().status,'paused');
  assert(!stream.running);
  console.log('PASS recorder adapter permission, pause, split, append, stop, discard, headset loss and background guard');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => engine.dispose());
