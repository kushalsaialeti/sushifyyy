export const rate = 44100;
export const limit = rate * 60 * 9;
export type Project = { name: string; voice: Float32Array; backing: Float32Array; gain: number; level: number; offset: number };
export function mix(p: Project) {
  const shift = Math.round(p.offset * rate);
  const samples = new Float32Array(Math.max(p.voice.length, p.backing.length ? p.backing.length + shift : 0));
  for (let i = 0; i < samples.length; i++) {
    const value = (p.voice[i] || 0) * p.gain + (p.backing[i - shift] || 0) * p.level;
    samples[i] = Math.max(-1, Math.min(1, value));
  }
  return samples;
}
export function join(...clips: Float32Array[]) {
  const length = clips.reduce((sum, clip) => sum + clip.length, 0);
  if (length > limit) throw Error('A track can be up to nine minutes long.');
  const result = new Float32Array(length);
  let i = 0;
  for (const clip of clips) { result.set(clip, i); i += clip.length; }
  return result;
}
export function wav(samples: Float32Array) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const data = new DataView(buffer);
  const text = (offset: number, value: string) => Array.from(value).forEach((c,i) => data.setUint8(offset+i,c.charCodeAt(0)));
  text(0,'RIFF'); data.setUint32(4,buffer.byteLength-8,true); text(8,'WAVEfmt ');
  data.setUint32(16,16,true); data.setUint16(20,1,true); data.setUint16(22,1,true);
  data.setUint32(24,rate,true); data.setUint32(28,rate*2,true); data.setUint16(32,2,true); data.setUint16(34,16,true);
  text(36,'data'); data.setUint32(40,samples.length*2,true);
  samples.forEach((x,i) => data.setInt16(44+i*2,Math.round(x*(x<0 ? 32768 : 32767)),true));
  return buffer;
}

export async function draft(owner: string, action: 'save'|'load'|'remove', project?: Project) {
  const db = await new Promise<IDBDatabase>((resolve,reject) => {
    const req = indexedDB.open('sushify-studio',1);
    req.onupgradeneeded = () => req.result.createObjectStore('drafts');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<Project | undefined>((resolve, reject) => {
      const tx = db.transaction('drafts', action === 'load' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('drafts');
      const req = action === 'load' ? store.get(owner) : action === 'save' ? store.put(project,owner) : store.delete(owner);
      tx.oncomplete = () => resolve(action === 'load' ? req.result : undefined);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
