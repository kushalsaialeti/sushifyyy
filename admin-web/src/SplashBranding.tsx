import { useEffect, useState } from 'react';

import { perform } from './api';

const tileSize = 160;
const maxUploadBytes = 16 * 1024 * 1024;

async function makeTile(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > maxUploadBytes) {
    throw new Error('Choose a JPG or PNG up to 16 MB.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = tileSize;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the image.');
    const edge = Math.min(bitmap.width, bitmap.height);
    context.fillStyle = '#08090B';
    context.fillRect(0, 0, tileSize, tileSize);
    context.drawImage(bitmap, (bitmap.width - edge) / 2, (bitmap.height - edge) / 2, edge, edge, 0, 0, tileSize, tileSize);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally { bitmap.close(); }
}

export function SplashBranding() {
  const [published, setPublished] = useState<string | null>(null);
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void perform<{ image: string | null }>({ action: 'getSplash' }).then(({ image }) => {
      if (active) { setPublished(image); setReady(true); }
    }).catch((error: Error) => {
      if (active) setError(error.message);
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function prepare(file: File) {
    setBusy(true);
    setError('');
    setNotice('');
    setDraft(undefined);
    try { setDraft(await makeTile(file)); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  async function publish(image: string | null) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await perform<{ image: string | null }>({ action: 'saveSplash', image });
      setPublished(result.image);
      setDraft(undefined);
      setNotice(image ? 'Splash image published.' : 'Default placeholder restored.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  const preview = draft ?? published;
  return <section className="panel stack">
    <p>This small image appears above the sound bars on the mobile splash. Anyone opening the app can see the published image.</p>
    {preview ? <img className="splash-tile" src={preview} alt={draft ? 'New splash image preview' : 'Published splash image'}/>
      : <div className="splash-tile" aria-label="Default splash placeholder">♪</div>}
    <label>New splash image
      <input type="file" accept="image/png,image/jpeg" disabled={!ready || busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void prepare(file);
      }}/>
    </label>
    <p>JPG or PNG up to 4 MB. Photos are cropped to a square.</p>
    <div className="row wrap">
      <button className="primary" disabled={busy || !draft} onClick={() => { if (draft) void publish(draft); }}>Publish image</button>
      {draft && <button disabled={busy} onClick={() => setDraft(undefined)}>Discard preview</button>}
      {published && <button disabled={busy} onClick={() => void publish(null)}>Restore placeholder</button>}
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
