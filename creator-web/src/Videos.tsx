import { useEffect, useState, type FormEvent } from 'react';
import { maxVideoBytes, videoChunkBytes, type CatalogVideo, type UploadSignature } from '../../shared/videos';
import { invoke } from './client';

const list = () => invoke<CatalogVideo[]>('cloudinary-videos', { action: 'list', scope: 'manage' });

export function Videos() {
  const [rows, setRows] = useState<CatalogVideo[]>([]);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    list().then(setRows).catch(error => setNotice(error instanceof Error ? error.message : 'Could not load videos.')).finally(() => setBusy(false));
  }, []);

  async function run(task: () => Promise<void>) {
    setBusy(true); setNotice('');
    try {
      await task();
      setNotice('Catalog updated.');
      setRows(await list());
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Check your connection and retry.'); }
    finally { setBusy(false); }
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const file = data.get('file');
      if (!(file instanceof File) || !file.size || file.size > maxVideoBytes || !file.type.startsWith('video/'))
        throw Error('Choose a video up to 500 MiB.');
      const sig = await invoke<UploadSignature>('cloudinary-videos', { action:'signUpload', bytes:file.size });
      const id = crypto.randomUUID();
      let publicId = '';
      for (let start = 0; start < file.size; start += videoChunkBytes) {
        const end = Math.min(file.size, start + videoChunkBytes);
        const body = new FormData();
        for (const [key,value] of Object.entries({api_key:sig.apiKey, timestamp:sig.timestamp, signature:sig.signature,
          folder:sig.folder, public_id:sig.publicId, eager:sig.eager, eager_async:sig.eagerAsync})) body.append(key,String(value));
        body.append('file', file.slice(start,end,file.type),file.name);
        const result = await fetch('https://api.cloudinary.com/v1_1/'+encodeURIComponent(sig.cloudName)+'/video/upload',{
          method:'POST',body,headers:{'X-Unique-Upload-Id':id,'Content-Range':`bytes ${start}-${end-1}/${file.size}`}
        });
        if (!result.ok) throw Error('Video upload failed. Check the file and retry.');
        publicId = (await result.json()).public_id;
        setNotice('Uploaded '+Math.floor(end/file.size*100)+'%');
      }
      if (!publicId) throw Error('Upload incomplete.');
      await invoke('cloudinary-videos',{ action:'register',publicId,bytes:file.size,
        title:data.get('title'),artist:data.get('artist'),caption:data.get('caption') });
      form.reset();
    });
  }
  return <section className="split">
    <form onSubmit={upload} className="panel stack">
      <h2>Publish a video</h2>
      <label>Title<input name="title" required maxLength={100}/></label>
      <label>Artist<input name="artist" required maxLength={80}/></label>
      <label>Caption<textarea name="caption" maxLength={500}/></label>
      <label>Video · up to 500 MiB<input type="file" name="file" accept="video/*" required/></label>
      <p>Publish sends this video to Cloudinary for public playback. Hiding removes the listing only.</p>
      <button className="primary" disabled={busy}>Publish video</button>
      <p role="status">{notice}</p>
    </form>
    <div className="panel stack">
      <h2>My videos</h2>
      {!busy && !rows.length && <p>No videos to show.</p>}
      {rows.map(v => <div key={v.id} className="record stack">
        <strong>{v.title} · {v.state}</strong>
        <div className="row wrap">
          <button disabled={busy} onClick={() => run(async () => {
            await invoke('cloudinary-videos',{action:'toggleState',id:v.id,state:v.state === 'published'?'hidden':'published'});
          })}>{v.state === 'published'?'Hide':'Publish'}</button>
          <button disabled={busy} onClick={() => {
            if (confirm('Delete “'+v.title+'” permanently?')) void run(async () => {
              await invoke('cloudinary-videos',{action:'delete',id:v.id});
            });
          }}>Delete</button>
        </div>
      </div>)}
    </div>
  </section>;
}
