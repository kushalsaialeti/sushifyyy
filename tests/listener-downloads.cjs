// Run the production download service against SQLite and a disposable filesystem.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID, createHash } = require('node:crypto');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sushify-listener-'));
const backend = 'https://download.example.test';
process.env.EXPO_PUBLIC_SUPABASE_URL = backend;
const payload = Buffer.from('fLaC\0\xff\x01original');
const hash = createHash('sha256').update(payload).digest('hex');
const first = randomUUID(), second = randomUUID(), third = randomUUID();
let mode = 'ok', requests = 0, ticketCalls = 0;
const api = {
  CatalogError: class extends Error {},
  async catalogCall({ id, action }) {
    assert.equal(action, 'download');
    ticketCalls++;
    return { song: { id, bytes: payload.length, format: 'flac', title: id, artist: 'Artist' },
      lyrics: 'First line\nరెండవ పంక్తి', sha256: hash, url: backend + '/storage/v1/object/sign/signed' };
  }
};
class File {
  constructor(dir, name) { this.name = name; this.uri = path.join(dir.uri, name); }
  get exists() { return fs.existsSync(this.uri); }
  get size() { return fs.statSync(this.uri).size; }
  async bytes() { return fs.readFileSync(this.uri); }
  delete() { fs.unlinkSync(this.uri); }
  move(dest) { fs.renameSync(this.uri, dest.uri); this.uri = dest.uri; }
  static async downloadFileAsync(url, partial, { onProgress }) {
    requests++;
    const data = Buffer.from(payload);
    if (mode === 'corrupt') data[6] ^= 1;
    fs.writeFileSync(partial.uri, mode === 'short' ? data.subarray(0, 4) : data);
    if (mode === 'interrupted') throw Error('disconnect');
    onProgress({ bytesWritten: data.length });
  }
}
class Directory {
  constructor(base, name) { this.uri = path.join(base, name); }
  create() { fs.mkdirSync(this.uri, { recursive: true }); }
  list() { return fs.readdirSync(this.uri).map(name => new File(this, name)); }
}
const Paths = { document: root, availableDiskSpace: 10 ** 9 };
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === './songCatalog') return api;
  if (name === 'expo-crypto') return { CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: (alg, bytes) => crypto.subtle.digest(alg, bytes), randomUUID };
  if (name === 'expo-file-system') return { Directory, File, Paths };
  if (name === 'expo-sqlite') return { openDatabaseSync(filename) {
    const db = new DatabaseSync(path.join(root, filename));
    return { execSync: sql => db.exec(sql), runSync: (sql,...args) => db.prepare(sql).run(...args),
      getFirstSync: (sql,...args) => db.prepare(sql).get(...args), getAllSync: sql => db.prepare(sql).all(),
      closeSync: () => db.close() };
  } };
  return load.call(this, name, ...args);
};
const { openDownloads } = require('../src/services/listenerDownloads.ts');
Module._load = load;
async function fullPlaylist() {
  // Exercise the actual hook with more songs than a catalog page, including a
  // cancelled transfer that must reuse the tracks already committed.
  const slots = [], effects = [];
  let cursor = 0, cleanup;
  const hooks = {
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], value => { slots[i] = value; }];
    },
    useMemo(fn) { return fn(); },
    useEffect(fn) { if (!cleanup) effects.push(fn); },
  };
  Module._load = function (name, ...args) {
    if (name === 'react') return hooks;
    if (name === '@/services/listenerDownloads') return { openDownloads };
    if (name === '@/services/songCatalog') return api;
    return load.call(this, name, ...args);
  };
  const { useDownloads } = require('../src/hooks/useDownloads.ts');
  Module._load = load;
  const owner = randomUUID();
  function render() { cursor = 0; return useDownloads(owner); }
  render();
  cleanup = effects.shift()();
  try {
    await new Promise(resolve => setTimeout(resolve, 5));
    const playlist = { id: randomUUID(), name: 'Long playlist', songs: Array.from({ length: 105 }, () => randomUUID()) };
    const original = api.catalogCall;
    const before = requests;
    api.catalogCall = async body => {
      if (body.id === playlist.songs[2]) render().cancel();
      return original(body);
    };
    await render().download(playlist, () => {});
    assert.equal(render().songs.length, 2);
    assert.match(render().message, /cancelled/);
    api.catalogCall = original;
    await render().download(playlist, () => {});
    assert.equal(requests - before, 105);
    assert.deepEqual(render().playlists[0].songs, playlist.songs);
    assert.equal(render().songs.length, 105);
    render().remove({ playlist: playlist.id }, () => {});
    assert.equal(render().songs.length, 0);
    console.log('PASS playlist with 105 ordered songs, cancellation, reuse, retry and deletion');
  } finally { cleanup(); }
}
async function test() {
  const owner = randomUUID();
  let db = openDownloads(owner);
  const stop = () => {};
  const save = (id, pin = false) => db.save(id, pin, new AbortController().signal, stop);
  for (mode of ['short', 'corrupt', 'interrupted']) {
    await assert.rejects(save(first));
    assert.equal(db.snapshot().songs.length, 0);
  }
  mode = 'ok';
  await assert.rejects(save('../outside'));
  Paths.availableDiskSpace = 0;
  await assert.rejects(save(first), /space/);
  Paths.availableDiskSpace = 10 ** 9;
  const cancellation = new AbortController();
  await assert.rejects(db.save(first, false, cancellation.signal, () => cancellation.abort()), /cancel/);
  await save(first, true);
  const a = { id: randomUUID(), name: 'A', songs: [second, first, third] };
  const b = { id: randomUUID(), name: 'B', songs: [second] };
  const before = requests;
  db.savePlaylist(a, stop);
  for (const id of a.songs) await save(id);
  db.savePlaylist(b, stop); await save(second);
  assert.equal(requests, before + 2);
  const files = new Map(db.snapshot().songs.map(song => [song.id, db.valid(song)]));
  for (const uri of files.values()) assert.deepEqual(fs.readFileSync(uri), payload);
  assert.equal(fs.readdirSync(path.dirname(files.get(first))).length, 3);
  db.close();
  const other = openDownloads(randomUUID());
  assert.deepEqual(other.snapshot(), { songs: [], playlists: [] });
  assert.equal(other.lyrics(first), undefined);
  other.close();
  const online = ticketCalls;
  db = openDownloads(owner);
  assert.deepEqual(db.snapshot().playlists, [b, a]);
  assert.equal(db.lyrics(first), 'First line\nరెండవ పంక్తి');
  db.remove({ playlist: a.id }, stop);
  assert(!fs.existsSync(files.get(third)));
  assert(fs.existsSync(files.get(first)) && fs.existsSync(files.get(second)));
  const stopped = [];
  db.remove({ song: second }, id => stopped.push(id));
  assert.deepEqual(stopped, [second]);
  assert(!fs.existsSync(files.get(second)));
  assert.equal(db.lyrics(second), undefined);
  assert.equal(ticketCalls, online);
  await save(second);
  fs.truncateSync(files.get(second), 2);
  db.close();
  db = openDownloads(owner);
  assert.equal(db.snapshot().songs.length, 1);
  db.remove('all', stop);
  assert.deepEqual(db.snapshot(), { songs: [], playlists: [] });
  assert.deepEqual(fs.readdirSync(path.dirname(files.get(first))), []);
  db.close();
  console.log('PASS original bytes, lyrics, failure cleanup, restart, isolation, order, shared files, song/playlist/all deletion');
  await fullPlaylist();
}
test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('sushify-listener-')) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
