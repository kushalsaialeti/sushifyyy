import { useEffect, useMemo, useRef, useState } from 'react';

import { openDownloads, type Downloads, type Removal } from '@/services/listenerDownloads';
import { CatalogError } from '@/services/songCatalog';
import type { ListenerPlaylist } from '../../shared/catalog';

type Store = ReturnType<typeof openDownloads>;
const empty: Downloads = { songs: [], playlists: [] };
type Transfer = { title: string; index: number; total: number; percent: number; waiting?: boolean };

function cooldown(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, 61000);
    signal.addEventListener('abort', done, { once: true });
  });
}

export function useDownloads(owner?: string) {
  const store = useRef<Store | undefined>(undefined);
  const operation = useRef<AbortController | undefined>(undefined);
  const [state, setState] = useState<{ owner: string; data: Downloads }>();
  const [transfer, setTransfer] = useState<Transfer>();
  const [message, setMessage] = useState('');
  const data = state && state.owner === owner ? state.data : empty;
  const byId = useMemo(() => new Map(data.songs.map(song => [song.id, song])), [data]);

  useEffect(() => {
    // Defer file reconciliation until the account change has rendered.
    const open = setTimeout(() => {
      setMessage(''); setTransfer(undefined); setState(undefined);
      if (!owner) return;
      try {
        store.current = openDownloads(owner);
        setState({ owner, data: store.current.snapshot() });
      } catch { setMessage('Cannot open downloads. Check device storage.'); }
    }, 0);
    return () => {
      clearTimeout(open);
      operation.current?.abort(); operation.current = undefined;
      store.current?.close(); store.current = undefined;
    };
  }, [owner]);

  function uri(id: string) {
    const song = byId.get(id);
    return song && store.current?.valid(song);
  }
  function remove(target: Removal, stop: (id: string) => void) {
    const db = store.current;
    if (!owner || !db || operation.current) return;
    try {
      db.remove(target, stop);
      setMessage('Removed from this device.');
    } catch { setMessage('Some downloads could not be removed. Try again.'); }
    finally { setState({ owner, data: db.snapshot() }); }
  }
  async function download(item: { id: string; title: string } | ListenerPlaylist, stop: (id: string) => void) {
    const db = store.current;
    if (!owner || !db || operation.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    const isGroup = 'songs' in item;
    const ids = isGroup ? item.songs : [item.id];
    const title = isGroup ? item.name : item.title;
    let failed = 0;
    setMessage('');
    try {
      if (isGroup) db.savePlaylist(item, stop);
      for (const [i, id] of ids.entries()) {
        if (signal.aborted) break;
        const step = { title, total: ids.length, index: i + 1, percent: 0 };
        setTransfer(step);
        const save = () => db.save(id, !isGroup, signal, percent => setTransfer({ ...step, percent }));
        try { await save(); }
        catch (error) {
          if (signal.aborted) break;
          if (isGroup && error instanceof CatalogError && error.status === 404) { failed++; continue; }
          if (!(error instanceof CatalogError) || error.status !== 429) throw error;
          setTransfer({ ...step, waiting: true });
          await cooldown(signal);
          if (signal.aborted) break;
          await save();
        }
        if (!signal.aborted) setState({ owner, data: db.snapshot() });
      }
      if (!signal.aborted) setMessage(failed ? `${ids.length - failed} of ${ids.length} saved. Some songs are unavailable.` :
        `${title} is available offline.`);
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof Error ? error.message : 'Download failed. Please retry.');
    } finally {
      if (operation.current === controller) {
        operation.current = undefined;
        if (signal.aborted) setMessage('Download cancelled. Completed songs are still available.');
        setState({ owner, data: db.snapshot() }); setTransfer(undefined);
      }
    }
  }
  return { ...data, byId, uri, transfer: state?.owner === owner ? transfer : undefined, message, download, remove, cancel: () => operation.current?.abort(),
    lyrics: (id: string) => byId.has(id) ? store.current?.lyrics(id) : undefined };
}
