import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';

import {
  maxVideoBytes,
  videoChunkBytes,
  type CatalogVideo,
  type PublicVideo,
  type UploadSignature,
} from '../../shared/videos';
import { supabase } from './supabase';

export class VideoServiceError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export async function videoCall<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured.');
  if (body.action === 'list' && body.scope !== 'manage' && !body.savedOnly) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL!.replace(/\/$/, '')}/functions/v1/cloudinary-videos`, {
      method: 'POST',
      headers: {
        apikey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    const json = await response.json();
    if (!response.ok) throw new VideoServiceError(json.error ?? 'Videos are unavailable right now.', response.status);
    return json as T;
  }
  const { data, error } = await supabase.functions.invoke<T>('cloudinary-videos', { body });
  if (error) {
    const response = error.context instanceof Response ? error.context : undefined;
    const detail = await response?.json().catch(() => null);
    throw new VideoServiceError(detail?.error ?? 'Could not reach the video service.', response?.status ?? 0);
  }
  return data as T;
}

/**
 * Upload a video up to 500 MB directly to Cloudinary in 6 MB chunks (never loads whole file into RAM).
 * Cloudinary automatically converts it to adaptive HLS (.m3u8) and compressed MP4 (q_auto:eco).
 */
export async function uploadVideoToCloudinary({
  uri,
  name,
  mimeType,
  title,
  artist,
  caption,
  onProgress,
}: {
  uri: string;
  name: string;
  mimeType?: string;
  title: string;
  artist: string;
  caption: string;
  onProgress?: (fraction: number) => void;
}): Promise<CatalogVideo> {
  const file = new File(uri);
  const totalBytes = file.size;
  if (!totalBytes || totalBytes <= 0) throw new Error('The selected video file is empty.');
  if (totalBytes > maxVideoBytes) throw new Error('Video must be 500 MB or smaller.');

  const sig = await videoCall<UploadSignature>({ action: 'signUpload', bytes: totalBytes, uploadMode: 'original' });
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(sig.cloudName)}/video/upload`;
  const uploadId = `sushify-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const handle = file.open();
  let publicId = sig.folder ? `${sig.folder}/${sig.publicId}` : sig.publicId;
  let durationSec = 0;

  try {
    let offset = 0;
    while (offset < totalBytes) {
      const length = Math.min(videoChunkBytes, totalBytes - offset);
      handle.offset = offset;
      const chunkBytes = await handle.readBytes(length);
      const end = offset + chunkBytes.byteLength - 1;

      const chunkFile = new File(Paths.cache, `upload-chunk-${uploadId}-${offset}.bin`);
      chunkFile.create({ overwrite: true });
      const writer = chunkFile.open();
      try { await writer.writeBytes(chunkBytes); } finally { writer.close(); }

      try {
        const form = new FormData();
        form.append('file', {
          uri: chunkFile.uri,
          name: name || 'video.mp4',
          type: mimeType || 'video/mp4',
        } as unknown as Blob);
        form.append('api_key', sig.apiKey);
        form.append('timestamp', String(sig.timestamp));
        form.append('signature', sig.signature);
        if (sig.folder) form.append('folder', sig.folder);
        form.append('public_id', sig.publicId);
        if (sig.eager) form.append('eager', sig.eager);
        if (sig.eagerAsync) form.append('eager_async', sig.eagerAsync);

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'X-Unique-Upload-Id': uploadId,
            'Content-Range': `bytes ${offset}-${end}/${totalBytes}`,
          },
          body: form,
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload?.error?.message ?? 'Cloudinary upload failed. Please retry.');
        }
        if (offset + chunkBytes.byteLength >= totalBytes) {
          if (typeof payload.public_id === 'string') publicId = payload.public_id;
          if (typeof payload.duration === 'number') durationSec = payload.duration;
        }
      } finally {
        try { if (chunkFile.exists) chunkFile.delete(); } catch { /* Best effort temp cleanup */ }
      }

      offset += chunkBytes.byteLength;
      onProgress?.(Math.min(0.95, offset / totalBytes));
    }
  } finally {
    handle.close();
  }

  onProgress?.(0.98);
  const record = await videoCall<CatalogVideo>({
    action: 'register',
    title,
    artist,
    caption,
    publicId,
    bytes: totalBytes,
    durationSec,
  });
  onProgress?.(1);
  return record;
}

/**
 * Download the extracted MP3 audio track generated by Cloudinary for any published video
 * and open the system share / Save to Files sheet.
 */
export async function downloadVideoAudio(video: Pick<PublicVideo, 'id' | 'title' | 'audio_url'>): Promise<string> {
  const safeName = video.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'audio';
  const target = new File(Paths.cache, `${safeName}-${video.id.slice(0, 8)}.mp3`);
  const downloaded = await File.downloadFileAsync(video.audio_url, target, { idempotent: true });
  if (!downloaded.exists || downloaded.size <= 0) {
    throw new Error('Could not extract audio from this video.');
  }
  if (await isAvailableAsync()) {
    await shareAsync(downloaded.uri, {
      mimeType: 'audio/mpeg',
      dialogTitle: `Save extracted audio — ${video.title}`,
      UTI: 'public.mp3',
    });
  }
  return downloaded.uri;
}
