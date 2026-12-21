export const maxVideoBytes = 500 * 1024 * 1024; // 500 MB
export const videoChunkBytes = 6 * 1024 * 1024; // 6 MB chunks for reliable 500 MB uploads

export type VideoState = 'published' | 'hidden';

export type CatalogVideo = {
  id: string;
  owner_id: string;
  title: string;
  artist: string;
  caption: string;
  cloudinary_public_id: string;
  hls_url: string;
  mp4_url: string;
  audio_url: string;
  thumbnail_url: string;
  duration_sec: number;
  bytes: number;
  likes_count: number;
  saves_count: number;
  state: VideoState;
  created_at: string;
  liked?: boolean;
  saved?: boolean;
};

export type PublicVideo = Omit<CatalogVideo, 'owner_id' | 'cloudinary_public_id'>;

export type UploadSignature = {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder?: string;
  publicId: string;
  eager?: string;
  eagerAsync?: string;
};

/**
 * Build deterministic Cloudinary delivery URLs:
 * - hls_url: adaptive bitrate HLS (.m3u8) using sp_auto for YouTube-style bit-by-bit streaming
 * - mp4_url: lowest-possible compressed MP4 (q_auto:eco, vc_auto)
 * - audio_url: extracted audio track (MP3, lowest efficient bitrate q_auto:eco)
 * - thumbnail_url: first-frame JPEG thumbnail
 */
export function buildCloudinaryVideoUrls(cloudName: string, publicId: string) {
  const safeId = publicId.split('/').map(encodeURIComponent).join('/');
  const base = `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/video/upload`;
  return {
    hls_url: `${base}/sp_auto/${safeId}.m3u8`,
    mp4_url: `${base}/q_auto:eco,vc_auto,f_mp4/${safeId}.mp4`,
    audio_url: `${base}/f_mp3,q_auto:eco/${safeId}.mp3`,
    thumbnail_url: `${base}/so_0,f_jpg,q_auto:eco/${safeId}.jpg`,
  };
}
