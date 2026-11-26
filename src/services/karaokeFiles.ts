import { type DocumentPickerAsset } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';

import { karaokeExtension, type KaraokeAsset } from './projectMedia';

let sequence = 0;
function karaokeDirectory(owner: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(owner)) throw new Error('Invalid local studio identifier');
  return new Directory(Paths.document, 'sushifyyyy-karaoke', owner);
}

export async function copyKaraokeFile(asset: DocumentPickerAsset, owner: string): Promise<KaraokeAsset> {
  const extension = karaokeExtension(asset.name, asset.mimeType);
  if (!extension) throw new Error('Unsupported karaoke format');
  const directory = karaokeDirectory(owner);
  directory.create({ intermediates: true, idempotent: true });
  const copy = new File(directory, `track-${Date.now()}-${++sequence}.${extension}`);
  try {
    await new File(asset.uri).copy(copy);
    return { name: asset.name, localUri: copy.uri };
  } catch (error) {
    discardKaraokeCopy(copy.uri, owner);
    throw error;
  }
}

export function discardKaraokeCopy(uri: string, owner: string) {
  const base = karaokeDirectory(owner).uri.replace(/\/$/, '');
  const relative = uri.startsWith(`${base}/`) ? uri.slice(base.length + 1) : '';
  if (!/^track-\d+-\d+\.(mp3|m4a|wav)$/.test(relative)) return;
  const copy = new File(uri);
  try {
    if (copy.exists) copy.delete();
  } catch {
    // Keep the remaining copy local if the OS refuses deletion.
  }
}
