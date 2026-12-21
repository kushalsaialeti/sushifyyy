export const maxSongBytes = 50 * 1024 * 1024;
export const catalogBucket = 'song-originals';
export const audioFormats = {
  wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac',
} as const;
export type AudioFormat = keyof typeof audioFormats;
export type CatalogSong = {
  id: string; owner_id: string; title: string; artist: string; lyrics: string;
  format: AudioFormat; bytes: number; sha256: string | null;
  state: 'uploading' | 'published' | 'hidden'; created_at: string;
};
export type PublicSong = Pick<CatalogSong, 'id' | 'title' | 'artist' | 'format' | 'bytes' | 'created_at'>;
export type DownloadTicket = { song: PublicSong; lyrics: string; sha256: string; url: string };
export type ListenerPlaylist = { id: string; name: string; songs: string[] };
export type ListenerLibrary = {
  profile: { display_name: string; bio: string };
  favorites: string[]; playlists: ListenerPlaylist[];
};
export type StreamTicket = {
  url: string; playId: string; secondsLeft: number; startsLeft: number;
};

export function audioFormat(name: string): AudioFormat | undefined {
  const extension = name.split('.').at(-1)?.toLowerCase();
  return extension && Object.hasOwn(audioFormats, extension) ? extension as AudioFormat : undefined;
}
