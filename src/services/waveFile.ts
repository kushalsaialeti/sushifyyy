import { Directory, File, Paths } from 'expo-file-system';

export function mediaFile(owner: string, kind: 'takes' | 'videos' | 'exports', name: string, job?: string) {
  if (!/^[a-z0-9-]+$/i.test(owner)) throw new Error('Invalid studio owner');
  if (job && !/^[a-z0-9-]+$/i.test(job)) throw new Error('Invalid export identifier');
  const directory = new Directory(Paths.document, 'sushifyyyy-studio', owner, kind, ...(job ? [job] : []));
  directory.create({ idempotent: true, intermediates: true });
  return new File(directory, name);
}

export function waveHeader(bytes: number, rate: number, bits = 16) {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  for (const [offset, chars] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) {
    for (let i = 0; i < chars.length; i++) header[offset + i] = chars.charCodeAt(i);
  }
  view.setUint32(4, bytes + 36 + bytes % 2, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * bits / 8, true);
  view.setUint16(32, bits / 8, true);
  view.setUint16(34, bits, true);
  view.setUint32(40, bytes, true);
  return header;
}

/** Copy a Studio mono PCM16 take without one clip. The source remains intact until SQLite commits. */
export async function removeVocalClip(owner: string, take: import('./AudioEngine').AudioTake, start: number, end: number) {
  const source = new File(take.uri);
  const rate = take.sampleRate;
  const frames = (source.size - 44) / 2;
  const first = Math.max(0, Math.round(start * rate));
  const last = Math.min(frames, Math.round(end * rate));
  const length = frames - (last - first);
  if (first >= last || length <= 0 || !Number.isInteger(frames)) throw new Error('Invalid clip');
  const output = mediaFile(owner, 'takes', `take-${Date.now()}.wav`);
  output.create();
  try {
    const input = source.open();
    try {
      const header = await input.readBytes(44);
      const expected = waveHeader(frames * 2, rate);
      if (!expected.every((byte, i) => byte === header[i])) throw new Error('Unsupported recording format');
      const writer = output.open();
      try {
        await writer.writeBytes(waveHeader(length * 2, rate));
        for (const [from, to] of [[0, first], [last, frames]]) {
          input.offset = 44 + from * 2;
          let remaining = (to - from) * 2;
          while (remaining > 0) {
            const bytes = await input.readBytes(Math.min(remaining, 262144));
            if (!bytes.length) throw new Error('Incomplete recording');
            await writer.writeBytes(bytes);
            remaining -= bytes.length;
          }
        }
      } finally { writer.close(); }
    } finally { input.close(); }
    if (output.size !== 44 + length * 2) throw new Error('Incomplete clip edit');
    const splits = [...new Set((take.splits ?? []).map((s) => {
      const frame = Math.round(s * rate);
      return frame <= first ? frame : Math.max(first, frame - (last - first));
    }))].filter((frame) => frame > 0 && frame < length).map((frame) => frame / rate);
    return { ...take, uri: output.uri, duration: length / rate, splits,
      peaks: take.peaks.filter((_, i) => i * take.duration / take.peaks.length < start || i * take.duration / take.peaks.length >= end) };
  } catch (error) {
    if (output.exists) output.delete();
    throw error;
  }
}
