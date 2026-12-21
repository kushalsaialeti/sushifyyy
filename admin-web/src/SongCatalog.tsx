import { type FormEvent, useCallback, useEffect, useState } from 'react';

import { audioFormat, audioFormats, catalogBucket, maxSongBytes, type CatalogSong } from '../../shared/catalog';
import type { SupabaseClient } from '@supabase/supabase-js';

async function request<T>(client: SupabaseClient, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await client!.functions.invoke<T>('song-catalog', { body });
  if (error) {
    const detail = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    throw new Error(detail?.error ?? error.message);
  }
  return data as T;
}

export function SongCatalog({ client, recording }: { client: SupabaseClient; recording?: File }) {
  const catalog = useCallback(<T,>(body: Record<string, unknown>) => request<T>(client, body), [client]);
  const [songs, setSongs] = useState<CatalogSong[]>([]);
  const [editing, setEditing] = useState<CatalogSong>();
  const [generation, resetFile] = useState(0);
  const [selected, setFile] = useState<File>();
  const [useMix, setUseMix] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [more, setMore] = useState(false);
  const refresh = useCallback(async () => {
    const rows = await catalog<CatalogSong[]>({ action: 'list', scope: 'manage' });
    setSongs(rows); setMore(rows.length === 100);
  }, [catalog]);
  useEffect(() => { void refresh().catch((error: Error) => setError(error.message)); }, [refresh]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  async function run(change: () => Promise<unknown>, message: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await change(); setNotice(message);
      try { await refresh(); } catch { setError('The change was saved. Refresh the catalog to see it.'); }
      return true;
    }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not save this change.'); return false; }
    finally { setBusy(false); }
  }
  async function upload() {
    const file = useMix && recording ? recording : selected;
    if (!file) throw new Error('Choose the original audio file.');
    const format = audioFormat(file.name);
    if (!format || !file.size || file.size > maxSongBytes) throw new Error('Choose WAV, FLAC, MP3, M4A or AAC up to 50 MiB.');
    const bytes = await file.arrayBuffer();
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map((n) => n.toString(16).padStart(2, '0')).join('');
    const upload = await catalog<{ id: string; path: string; token: string }>({ action: 'reserve', title, artist, lyrics, format, bytes: file.size, sha256 });
    const sent = await client!.storage.from(catalogBucket).uploadToSignedUrl(upload.path, upload.token, file, { contentType: audioFormats[format], cacheControl: '0' });
    if (sent.error) throw new Error('Upload interrupted. Remove the unfinished entry before retrying.');
    await catalog({ action: 'finish', id: upload.id });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await run(() => editing
      ? catalog({ action: 'edit', id: editing.id, title, artist, lyrics, state: editing.state }) : upload(), 'Song saved.');
    if (ok) { resetFile(n => n + 1); setUseMix(false); setEditing(undefined); setFile(undefined); setTitle(''); setArtist(''); setLyrics(''); }
  }
  return <div className="stack">
    {error && <p role="alert" className="callout error">{error}</p>}
    {notice && <p role="status" className="callout">{notice}</p>}
    <section className="panel stack"><h2>{editing ? 'Edit song and lyrics' : 'Upload a song'}</h2>
      <form onSubmit={(event) => void submit(event)} className="stack">
        <fieldset disabled={busy} className="stack">
          {!editing && recording && <label className="check"><input type="checkbox" checked={useMix} onChange={e => { setFile(undefined); setUseMix(e.target.checked); }} />Use Studio mix · {recording.name}</label>}
          {!editing && !(recording && useMix) && <label>Audio file<input key={generation} type="file" required={!selected} accept=".wav,.flac,.mp3,.m4a,.aac" onChange={(event) => setFile(event.target.files?.[0])} /></label>}
          <label>Title<input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>Artist<input required maxLength={120} value={artist} onChange={(event) => setArtist(event.target.value)} /></label>
          <label>Lyrics<textarea rows={10} maxLength={60000} value={lyrics} onChange={(event) => setLyrics(event.target.value)} /></label>
          <p>The original audio is delivered without transcoding. Choose WAV or FLAC for a lossless source. Maximum 50 MiB.</p>
          <button className="primary">{busy ? 'Saving…' : editing ? 'Save details' : 'Upload and publish'}</button>
          {editing && <button type="button" onClick={() => { setEditing(undefined); setTitle(''); setArtist(''); setLyrics(''); }}>Cancel edit</button>}
        </fieldset>
      </form>
    </section>
    <section className="panel stack"><div className="row between"><h2>Catalog songs</h2><button disabled={busy} onClick={() => void run(refresh, 'Catalog refreshed.')}>Refresh</button></div>
      {!songs.length && <p>No uploads yet.</p>}
      {songs.map((song) => <article key={song.id} className="record stack">
        <div><h3>{song.title}</h3><p>{song.artist} · {song.state} · {song.format.toUpperCase()} · {(song.bytes / 1048576).toFixed(1)} MiB</p></div>
        {song.sha256 && <details><summary>Original file checksum</summary><code>{song.sha256}</code></details>}
        <div className="row wrap">
          {song.state === 'uploading' ? <button disabled={busy} onClick={() => void run(() => catalog({ action: 'finish', id: song.id }), 'Upload verified and published.')}>Verify and publish</button> : <>
            <button disabled={busy} onClick={() => { setFile(undefined); setUseMix(false); setEditing(song); setTitle(song.title); setArtist(song.artist); setLyrics(song.lyrics); }}>Edit lyrics and details</button>
            <button disabled={busy} onClick={() => void run(() => catalog({ ...song, action: 'edit', state: song.state === 'published' ? 'hidden' : 'published' }), 'Visibility saved.')}>{song.state === 'published' ? 'Hide' : 'Publish'}</button>
          </>}
          <button disabled={busy} onClick={() => {
            if (window.confirm(`Delete “${song.title}” from the catalog?`)) void run(() => catalog({ action: 'delete', id: song.id }), 'Song deleted.');
          }}>Delete</button>
        </div>
      </article>)}
      {more && <button disabled={busy} onClick={() => {
        setBusy(true); void catalog<CatalogSong[]>({ action: 'list', scope: 'manage', offset: songs.length }).then((rows) => {
          setSongs((current) => [...current, ...rows.filter((row) => !current.some((s) => s.id === row.id))]); setMore(rows.length === 100);
        }).catch((error: Error) => setError(error.message)).finally(() => setBusy(false));
      }}>Load more</button>}
    </section>
  </div>;
}
