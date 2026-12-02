import { File, Paths } from 'expo-file-system';

import { waveHeader } from './waveFile';

const SAMPLE_RATE = 44100;
const CLICK_MS = 38;

function buildClickWav(freqHz: number, amplitude: number): Uint8Array {
  const frames = Math.round((SAMPLE_RATE * CLICK_MS) / 1000);
  const pcm = new Uint8Array(frames * 2);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const env = Math.exp(-t * 95);
    const sample = Math.sin(2 * Math.PI * freqHz * t) * amplitude * env;
    view.setInt16(i * 2, Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), true);
  }
  const header = waveHeader(pcm.length, SAMPLE_RATE, 16);
  const out = new Uint8Array(header.length + pcm.length);
  out.set(header, 0);
  out.set(pcm, header.length);
  return out;
}

let cachedUris: { accent: string; beat: string } | null = null;

/** Ensure short PCM click WAV files exist in the app cache for metronome & count-in playback. */
export async function ensureMetronomeClicks(): Promise<{ accent: string; beat: string }> {
  if (cachedUris) return cachedUris;
  const accentFile = new File(Paths.cache, 'sushifyyyy-click-accent.wav');
  const beatFile = new File(Paths.cache, 'sushifyyyy-click-beat.wav');
  if (!accentFile.exists) {
    accentFile.create({ overwrite: true });
    const handle = accentFile.open();
    try { await handle.writeBytes(buildClickWav(1320, 0.72)); } finally { handle.close(); }
  }
  if (!beatFile.exists) {
    beatFile.create({ overwrite: true });
    const handle = beatFile.open();
    try { await handle.writeBytes(buildClickWav(880, 0.48)); } finally { handle.close(); }
  }
  cachedUris = { accent: accentFile.uri, beat: beatFile.uri };
  return cachedUris;
}

export const minBpm = 60;
export const maxBpm = 180;
export const defaultBpm = 100;
