import { CryptoDigestAlgorithm, digest, getRandomBytes, randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

import { audioFormat, audioFormats, catalogBucket, maxSongBytes, type CatalogSong } from '../../shared/catalog';
import { supabase } from './supabase';

export class CatalogError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function catalogCall<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('The song catalog has not been configured.');
  if (body.action === 'lyrics' || (body.action === 'list' && body.scope !== 'manage' && !body.playlist && !body.favorites)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL!.replace(/\/$/, '')}/functions/v1/song-catalog`, {
      method: 'POST', headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    const result = await response.json();
    if (!response.ok) throw new CatalogError(result.error ?? 'The catalog is unavailable. Try again shortly.', response.status);
    return result as T;
  }
  const { data, error } = await supabase.functions.invoke<T>('song-catalog', { body });
  if (error) {
    const response = error.context instanceof Response ? error.context : undefined;
    const detail = await response?.json().catch(() => null);
    throw new CatalogError(detail?.error ?? 'Could not reach the song catalog. Check your connection.', response?.status ?? 0);
  }
  return data as T;
}

let guestPromise: Promise<string> | undefined;
export function guestToken() {
  guestPromise ??= (async () => {
    const key = 'sushify.catalog.guest';
    const previous = await SecureStore.getItemAsync(key);
    if (previous && /^[a-f0-9]{64}$/.test(previous)) return previous;
    const token = Array.from(getRandomBytes(32)).map((n) => n.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(key, token, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
    return token;
  })().catch((error) => { guestPromise = undefined; throw error; });
  return guestPromise;
}

export const newPlayId = randomUUID;

export async function uploadSong(uri: string, filename: string, title: string, artist: string, lyrics: string) {
  if (!supabase) throw new Error('Configure the catalog connection first.');
  const format = audioFormat(filename);
  const file = new File(uri);
  if (!format || file.size <= 0 || file.size > maxSongBytes) throw new Error('Choose WAV, FLAC, MP3, M4A or AAC audio up to 50 MiB.');
  const bytes = await file.bytes();
  const checksum = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  const sha256 = Array.from(new Uint8Array(checksum)).map((n) => n.toString(16).padStart(2, '0')).join('');
  const reservation = await catalogCall<{ id: string; path: string; token: string }>({
    action: 'reserve', title, artist, lyrics, format, bytes: bytes.byteLength, sha256,
  });
  const uploaded = await supabase.storage.from(catalogBucket).uploadToSignedUrl(reservation.path, reservation.token, bytes, {
    contentType: audioFormats[format], cacheControl: '0',
  });
  if (uploaded.error) throw new Error('Upload interrupted. Remove the unfinished upload from My uploads before retrying.');
  return catalogCall<CatalogSong>({ action: 'finish', id: reservation.id });
}
