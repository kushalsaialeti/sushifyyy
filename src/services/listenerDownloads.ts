import { CryptoDigestAlgorithm, digest, randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseSync } from 'expo-sqlite';

import { audioFormats, maxSongBytes, type DownloadTicket, type ListenerPlaylist, type PublicSong } from '../../shared/catalog';
import { catalogCall, CatalogError } from './songCatalog';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const project = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').replace(/[^a-z0-9]/gi, '_');
export type Downloads = { songs: PublicSong[]; playlists: ListenerPlaylist[] };
type Stored = { id: string; metadata: string; pinned: number };
export type Removal = { song: string } | { playlist: string } | 'all';

function validateId(id: string) {
  if (!uuid.test(id)) throw new Error('Invalid download identifier.');
}

export function openDownloads(owner: string) {
  validateId(owner);
  const name = 'listener-' + project + '-' + owner;
  const root = new Directory(Paths.document, name);
  root.create({ intermediates: true, idempotent: true });
  const db = openDatabaseSync(name + '.db');
  const file = (song: PublicSong) => {
    validateId(song.id);
    if (!Object.hasOwn(audioFormats, song.format)) throw new Error('Unsupported audio file.');
    return new File(root, song.id + '.' + song.format);
  };
  const rows = () => db.getAllSync<Stored>('SELECT id, metadata, pinned FROM tracks ORDER BY rowid DESC');
  const playlists = () => db.getAllSync<{ snapshot: string }>('SELECT snapshot FROM playlists ORDER BY rowid DESC')
    .map(({ snapshot }) => JSON.parse(snapshot) as ListenerPlaylist);
  function snapshot(): Downloads {
    return { songs: rows().map(row => JSON.parse(row.metadata) as PublicSong), playlists: playlists() };
  }
  function valid(song: PublicSong) {
    const local = file(song);
    return local.exists && local.size === song.bytes ? local.uri : undefined;
  }
  try {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY, metadata TEXT NOT NULL, lyrics TEXT NOT NULL, pinned INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL);
    `);
    // Only this listener's dedicated directory is managed here. Recover an
    // interrupted transfer or a crash between moving a file and its SQL commit.
    const keep = new Set<string>();
    for (const song of snapshot().songs) {
      if (valid(song)) keep.add(file(song).name);
      else db.runSync('DELETE FROM tracks WHERE id = ?', song.id);
    }
    for (const entry of root.list()) {
      if (entry instanceof File && !keep.has(entry.name)) entry.delete();
    }
  } catch (error) { db.closeSync(); throw error; }

  function drop(row: Stored, beforeDelete: (id: string) => void) {
    beforeDelete(row.id);
    const local = file(JSON.parse(row.metadata));
    if (local.exists) local.delete();
    db.runSync('DELETE FROM tracks WHERE id = ?', row.id);
  }

  function remove(target: Removal, beforeDelete: (id: string) => void) {
    const groups = playlists();
    const remaining = new Set(groups.filter(p => target === 'all' ? false :
      !('playlist' in target) || p.id !== target.playlist).flatMap(p => p.songs));
    const selected = new Set(target !== 'all' && 'playlist' in target
      ? groups.find(p => p.id === target.playlist)?.songs : []);
    for (const row of rows()) {
      const shouldRemove = target === 'all' || ('song' in target ? target.song === row.id :
        selected.has(row.id) && !row.pinned && !remaining.has(row.id));
      if (shouldRemove) drop(row, beforeDelete);
    }
    if (target === 'all') db.runSync('DELETE FROM playlists');
    else if ('playlist' in target) db.runSync('DELETE FROM playlists WHERE id = ?', target.playlist);
  }

  function savePlaylist(group: ListenerPlaylist, beforeDelete: (id: string) => void) {
    validateId(group.id);
    group.songs.forEach(validateId);
    if (!group.songs.length) throw new Error('Add songs to this playlist before downloading it.');
    const groups = playlists();
    const old = groups.find(p => p.id === group.id);
    const keep = new Set([...group.songs, ...groups.filter(p => p.id !== group.id).flatMap(p => p.songs)]);
    if (old) {
      const previous = new Set(old.songs);
      for (const row of rows()) {
        if (!row.pinned && previous.has(row.id) && !keep.has(row.id)) drop(row, beforeDelete);
      }
    }
    db.runSync('INSERT OR REPLACE INTO playlists VALUES (?, ?)', group.id, JSON.stringify(group));
  }

  async function save(id: string, pinned: boolean, signal: AbortSignal, progress: (percent: number) => void) {
    validateId(id);
    const check = () => { if (signal.aborted) throw new Error('Download cancelled.'); };
    check();
    const existing = db.getFirstSync<Stored>('SELECT metadata FROM tracks WHERE id = ?', id);
    if (existing && valid(JSON.parse(existing.metadata))) {
      if (pinned) db.runSync('UPDATE tracks SET pinned = 1 WHERE id = ?', id);
      return;
    }
    let ticket: DownloadTicket;
    try { ticket = await catalogCall<DownloadTicket>({ action: 'download', id }); }
    catch (error) {
      if (error instanceof CatalogError) throw error;
      throw new Error('Reconnect to download music.');
    }
    check();
    const { song, url, lyrics, sha256 } = ticket;
    if (song?.id !== id || !Number.isSafeInteger(song.bytes) || song.bytes < 1 || song.bytes > maxSongBytes ||
        typeof lyrics !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
        !url.startsWith('https://') || !url.startsWith(process.env.EXPO_PUBLIC_SUPABASE_URL!.replace(/\/$/, '') + '/storage/v1/')) {
      throw new Error('Could not verify the download details.');
    }
    const destination = file(song);
    if (Paths.availableDiskSpace < song.bytes + 1024 * 1024) throw new Error('Free up space on your phone and retry.');
    const temp = randomUUID() + '.part';
    const partial = new File(root, temp);
    let lastPercent = 0;
    try {
      try {
        await File.downloadFileAsync(url, partial, { signal, onProgress: ({ bytesWritten }) => {
          const percent = Math.min(99, Math.floor(100 * bytesWritten / song.bytes));
          if (!signal.aborted && percent > lastPercent) { lastPercent = percent; progress(percent); }
        } });
      } catch { throw new Error('Download interrupted. Check your connection and available space.'); }
      check();
      if (partial.size !== song.bytes) throw new Error('Incomplete audio. Retry the download.');
      const hash = await digest(CryptoDigestAlgorithm.SHA256, await partial.bytes());
      check();
      if (Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') !== sha256) {
        throw new Error('Audio verification failed. Retry the download.');
      }
      if (destination.exists) destination.delete();
      partial.move(destination);
      try {
        if (!valid(song)) throw new Error('Missing audio');
        db.runSync(`INSERT INTO tracks VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET
          metadata=excluded.metadata, lyrics=excluded.lyrics, pinned=max(tracks.pinned,excluded.pinned)`,
          id, JSON.stringify(song), lyrics, Number(pinned));
      } catch {
        if (destination.exists) destination.delete();
        throw new Error('Could not save this song on your phone.');
      }
    } finally {
      const leftover = new File(root, temp);
      if (leftover.exists) leftover.delete();
    }
  }

  return { snapshot, remove, savePlaylist, save, valid, close: () => db.closeSync(),
    lyrics: (id: string) => db.getFirstSync<{ lyrics: string }>('SELECT lyrics FROM tracks WHERE id = ?', id)?.lyrics };
}
