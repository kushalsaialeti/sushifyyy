import { File, Paths } from 'expo-file-system';

import { nativeAudioRoute } from '@/hooks/useAudioRoute';

import type { Exporter, ExportPhase, ExportRequest, ExportSettlement, ExportSnapshot } from './Exporter';
import { audibleTracks } from './projectMedia';
import { trimFor } from './vocalEditor';
import { mediaFile, waveHeader } from './waveFile';

type Handle = ReturnType<File['open']>;

async function openPcm(uri: string) {
  const handle = new File(uri).open();
  try {
    const head = await handle.readBytes(12);
    const word = (bytes: Uint8Array) => String.fromCharCode(...bytes);
    if (word(head.subarray(0, 4)) !== 'RIFF' || word(head.subarray(8, 12)) !== 'WAVE') throw new Error('Choose a PCM WAV backing track to render a mix.');
    let rate = 0;
    let channels = 0;
    let bits = 0;
    let start = 0;
    let length = 0;
    while ((handle.offset ?? 0) + 8 <= (handle.size ?? 0)) {
      const chunk = await handle.readBytes(8);
      const key = word(chunk.subarray(0, 4));
      const size = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).getUint32(4, true);
      const offset = handle.offset!;
      if (size > (handle.size ?? 0) - offset) throw new Error('This WAV file is incomplete.');
      if (key === 'fmt ' && size >= 16) {
        const fmt = await handle.readBytes(16);
        const view = new DataView(fmt.buffer, fmt.byteOffset, fmt.byteLength);
        if (view.getUint16(0, true) !== 1) throw new Error('The WAV file must use uncompressed PCM audio.');
        channels = view.getUint16(2, true);
        rate = view.getUint32(4, true);
        bits = view.getUint16(14, true);
      } else if (key === 'data') { start = offset; length = size; break; }
      handle.offset = offset + size + size % 2;
    }
    if (!start || rate < 8000 || rate > 192000 || ![1, 2].includes(channels) || ![16, 24].includes(bits)) {
      throw new Error('Choose a 16-bit or 24-bit PCM WAV file between 8 and 192 kHz.');
    }
    const width = bits / 8;
    const stride = width * channels;
    return { handle, start, rate, channels, width, stride, frames: Math.floor(length / stride) };
  } catch (error) {
    handle.close();
    throw error;
  }
}

type PcmSource = Awaited<ReturnType<typeof openPcm>>;
async function readWindow(source: PcmSource, from: number, to: number) {
  const first = Math.min(source.frames, Math.max(0, Math.floor(from)));
  const last = Math.max(first, Math.min(source.frames, Math.floor(to) + 2));
  source.handle.offset = source.start + first * source.stride;
  const bytes = last > first ? await source.handle.readBytes((last - first) * source.stride) : new Uint8Array();
  function sample(frame: number) {
    const local = frame - first;
    if (local < 0 || local >= last - first) return 0;
    let total = 0;
    for (let channel = 0; channel < source.channels; channel++) {
      const offset = local * source.stride + channel * source.width;
      const value = bytes[offset] | bytes[offset + 1] << 8 | (source.width === 3 ? bytes[offset + 2] << 16 : 0);
      const shift = source.width === 3 ? 8 : 16;
      total += (value << shift >> shift) / (source.width === 3 ? 8388608 : 32768);
    }
    return total / source.channels;
  }
  return (frame: number) => {
    if (frame < 0 || frame >= source.frames) return 0;
    const index = Math.floor(frame);
    return sample(index) + (sample(index + 1) - sample(index)) * (frame - index);
  };
}

export async function measureWavePeaks(uri: string, buckets = 160) {
  const source = await openPcm(uri);
  try {
    const peaks: number[] = [];
    const width = Math.max(1, Math.ceil(source.frames / buckets));
    for (let edge = 0; edge < source.frames; edge += width) {
      const end = Math.min(source.frames, edge + width);
      let peak = 0;
      for (let first = edge; first < end; first += 8192) {
        const last = Math.min(end, first + 8192);
        const sample = await readWindow(source, first, last);
        for (let frame = first; frame < last; frame += 4) peak = Math.max(peak, Math.abs(sample(frame)));
      }
      peaks.push(peak);
    }
    return peaks;
  } finally {
    source.handle.close();
  }
}

/** Append a user-selected song or voice clip in the take's native PCM format. */
export async function appendAudioClip(owner: string, take: import('./AudioEngine').AudioTake, uri: string, extension: string) {
  const decoded = new File(Paths.cache, `append-${Date.now()}.wav`);
  const output = mediaFile(owner, 'takes', `take-${Date.now()}.wav`);
  let input: PcmSource | undefined;
  let created = false;
  try {
    if (extension !== 'wav') {
      if (!nativeAudioRoute?.decodeToWav) throw new Error('Import a PCM WAV or open a native build for MP3 and M4A.');
      await nativeAudioRoute.decodeToWav(uri, decoded.uri);
    }
    input = await openPcm(extension === 'wav' ? uri : decoded.uri);
    const rate = take.sampleRate;
    const source = new File(take.uri);
    const oldFrames = (source.size - 44) / 2;
    const added = Math.round(input.frames * rate / input.rate);
    const total = oldFrames + added;
    if (oldFrames <= 0 || !added || total * 2 > 0x7fffffff || Paths.availableDiskSpace < total * 2 + 44) {
      throw new Error('Check the clip length and available storage.');
    }
    output.create();
    created = true;
    const writer = output.open();
    try {
      await writer.writeBytes(waveHeader(total * 2, rate));
      const original = source.open();
      try {
        original.offset = 44;
        let remaining = oldFrames * 2;
        while (remaining > 0) {
          const bytes = await original.readBytes(Math.min(remaining, 262144));
          if (!bytes.length) throw new Error('Incomplete vocal take.');
          await writer.writeBytes(bytes);
          remaining -= bytes.length;
        }
      } finally { original.close(); }
      const peaks = [...take.peaks];
      for (let from = 0; from < added; from += 8192) {
        const end = Math.min(added, from + 8192);
        const sample = await readWindow(input, from * input.rate / rate, end * input.rate / rate);
        const bytes = new Uint8Array((end - from) * 2);
        const view = new DataView(bytes.buffer);
        for (let i = from; i < end; i++) {
          const value = sample(i * input.rate / rate);
          view.setInt16((i - from) * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true);
          const bucket = Math.floor((oldFrames + i) * 10 / rate);
          while (peaks.length <= bucket) peaks.push(0);
          peaks[bucket] = Math.max(peaks[bucket], Math.abs(value));
        }
        await writer.writeBytes(bytes);
      }
      return { ...take, uri: output.uri, peaks, duration: total / rate, splits: [...(take.splits ?? []), oldFrames / rate] };
    } finally { writer.close(); }
  } catch (error) {
    if (created && output.exists) output.delete();
    throw error;
  } finally {
    input?.handle.close();
    if (decoded.exists) decoded.delete();
  }
}

export async function measureBackingPeaks(uri: string, extension: string) {
  if (extension === 'wav') return measureWavePeaks(uri);
  if (!nativeAudioRoute?.decodeToWav) return [];
  const decoded = new File(Paths.cache, `waveform-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
  try {
    await nativeAudioRoute.decodeToWav(uri, decoded.uri);
    return await measureWavePeaks(decoded.uri);
  } finally {
    if (decoded.exists) decoded.delete();
  }
}

async function runNativeExport(output: File, signal: AbortSignal, run: () => Promise<unknown>) {
  if (signal.aborted) throw new Error('Export cancelled');
  const marker = new File(output.uri + '.cancel');
  const cancel = () => {
    try { marker.create({ overwrite: true }); } catch { /* A full disk can delay cancellation until the native call returns. */ }
  };
  signal.addEventListener('abort', cancel);
  try {
    await run();
    if (signal.aborted) throw new Error('Export cancelled');
  } finally {
    signal.removeEventListener('abort', cancel);
    if (marker.exists) marker.delete();
  }
}

export async function renderWave(request: ExportRequest, output: File, signal: AbortSignal, progress: (value: number) => void) {
  const voice = await openPcm(request.source);
  let backing: PcmSource | undefined;
  let decodedBackingTemp: File | undefined;
  let writer: Handle | undefined;
  try {
    if (request.karaoke && audibleTracks(request.karaoke.mix).karaoke) {
      const kUri = request.karaoke.uri;
      if (/\.wav$/i.test(kUri)) {
        backing = await openPcm(kUri);
      } else if (nativeAudioRoute?.decodeToWav) {
        decodedBackingTemp = new File(Paths.cache, `decoded-karaoke-${Date.now()}.wav`);
        const destination = decodedBackingTemp;
        await runNativeExport(destination, signal, () => nativeAudioRoute!.decodeToWav!(kUri, destination.uri));
        backing = await openPcm(decodedBackingTemp.uri);
      } else {
        throw new Error('Mixing this backing track requires a native build. Use a PCM WAV track or exclude the backing track.');
      }
    }
    const rate = { std: 44100, high: 48000, studio: 96000 }[request.settings.quality];
    const bits = request.settings.quality === 'std' ? 16 : 24;
    const { start, end } = trimFor(request.effects, voice.frames / voice.rate);
    const frames = Math.round((end - start) * rate);
    const bytes = frames * (bits / 8);
    if (!frames || bytes + bytes % 2 > 0xffffffff - 36) throw new Error('The selected range cannot be written as one WAV file.');
    if (signal.aborted) throw new Error('Export cancelled');
    if (Paths.availableDiskSpace < bytes + 45) throw new Error('Free up phone storage before rendering this mix.');
    output.create();
    writer = output.open();
    await writer.writeBytes(waveHeader(bytes, rate, bits));
    const effect = request.effects;
    const mix = request.karaoke?.mix;
    const trackOffset = (mix?.introSeconds ?? 0) - (mix?.offsetSeconds ?? 0);
    const vocalGain = (!mix || audibleTracks(mix).vocals) ? 10 ** ((effect.gain + (mix?.vocalGain ?? 0)) / 20) : 0;
    const karaokeGain = 10 ** ((mix?.karaokeGain ?? 0) / 20);
    const lowGain = 10 ** (effect.warmth / 20) - 1;
    const highGain = 10 ** ((effect.presence + effect.air / 2) / 20) - 1;
    const threshold = effect.noise === 'strong' ? 0.025 : effect.noise === 'clean' ? 0.008 : 0;
    const delay = new Float32Array(Math.max(1, Math.round(rate * (0.035 + effect.room * 0.0013))));
    const viewScale = bits === 16 ? 32767 : 8388607;
    let low = 0;
    let smooth = 0;
    for (let first = 0; first < frames; first += 8192) {
      if (signal.aborted) throw new Error('Export cancelled');
      const last = Math.min(frames, first + 8192);
      const voiceAt = await readWindow(voice, (start + first / rate) * voice.rate, (start + last / rate) * voice.rate);
      const backingAt = backing && await readWindow(backing, (first / rate + trackOffset) * backing.rate, (last / rate + trackOffset) * backing.rate);
      const chunk = new Uint8Array((last - first) * bits / 8);
      for (let frame = first, cursor = 0; frame < last; frame++) {
        const seconds = frame / rate;
        let value = voiceAt((start + seconds) * voice.rate);
        if (Math.abs(value) < threshold) value *= 0.3;
        low += (value - low) * 0.1;
        smooth += (value - smooth) * 0.45;
        value += low * lowGain + (value - low) * highGain;
        value = value + (smooth - value) * effect.comp / 180;
        const delayIndex = frame % delay.length;
        const echo = delay[delayIndex];
        delay[delayIndex] = value + echo * 0.25;
        const fade = Math.min(1, effect.fadeIn > 0 ? seconds / effect.fadeIn : 1,
          effect.fadeOut > 0 ? (end - start - seconds) / effect.fadeOut : 1);
        value = (value + echo * effect.reverb / 200) * fade * vocalGain;
        if (backing && backingAt) value += backingAt((seconds + trackOffset) * backing.rate) * karaokeGain;
        const number = Math.round(Math.max(-1, Math.min(1, value)) * viewScale);
        chunk[cursor++] = number & 255;
        chunk[cursor++] = (number >> 8) & 255;
        if (bits === 24) chunk[cursor++] = (number >> 16) & 255;
      }
      await writer.writeBytes(chunk);
      progress(last / frames);
    }
    if (bytes % 2) await writer.writeBytes(new Uint8Array(1));
  } finally {
    writer?.close();
    backing?.handle.close();
    voice.handle.close();
    try { if (decodedBackingTemp?.exists) decodedBackingTemp.delete(); } catch { /* Best effort cache cleanup */ }
  }
}

class LocalExporter implements Exporter {
  private snapshot: ExportSnapshot = { state: 'form' };
  private listeners = new Set<() => void>();
  private controller?: AbortController;
  getSnapshot = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private set(snapshot: ExportSnapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((fn) => fn());
  }
  start(request: ExportRequest, settle: (result: ExportSettlement) => void) {
    if (this.controller) return false;
    const controller = new AbortController();
    this.controller = controller;
    void this.run(request, controller, settle);
    return true;
  }
  private async run(request: ExportRequest, controller: AbortController, settle: (result: ExportSettlement) => void) {
    let progress = 0;
    const publish = (phase: ExportPhase, next: number) => {
      progress = next;
      this.set({ state: 'running', request, phase, progress });
    };
    let partial: File | undefined;
    let result: ExportSettlement;
    try {
      publish('rendering', 0);
      partial = mediaFile(request.owner, 'exports', `.${request.id}.partial.${request.description.extension}`);
      const final = mediaFile(request.owner, 'exports', exportFileName(request), request.id);
      if (request.kind === 'audio') {
        if (request.settings.format === 'm4a') {
          if (!nativeAudioRoute?.encodeM4a) throw new Error('M4A encoding requires a native development or release build.');
          const tempWav = new File(Paths.cache, `.${request.id}.render.wav`);
          try {
            await renderWave(request, tempWav, controller.signal, (value) => publish('rendering', value * 60));
            publish('encoding', 72);
            const bitrate = { std: 128000, high: 256000, studio: 320000 }[request.settings.quality];
            const destination = partial;
            await runNativeExport(destination, controller.signal, () => nativeAudioRoute!.encodeM4a!(tempWav.uri, destination.uri, bitrate));
          } finally {
            try { if (tempWav.exists) tempWav.delete(); } catch { /* Best effort cleanup */ }
          }
        } else {
          await renderWave(request, partial, controller.signal, (value) => publish(value < 0.5 ? 'rendering' : 'encoding', value * 81));
        }
      } else if (request.vocalSource && nativeAudioRoute?.muxVideoWithAudio) {
        const tempWav = new File(Paths.cache, `.${request.id}.video-mix.wav`);
        try {
          const audioRequest: ExportRequest = { ...request, source: request.vocalSource, kind: 'audio', settings: { ...request.settings, format: 'wav' } };
          await renderWave(audioRequest, tempWav, controller.signal, (value) => publish('rendering', value * 55));
          publish('encoding', 70);
          const destination = partial;
          await runNativeExport(destination, controller.signal, () => nativeAudioRoute!.muxVideoWithAudio!(
            request.source,
            tempWav.uri,
            destination.uri,
            request.videoSync?.trimSeconds ?? 0,
            request.videoSync?.offsetMs ?? 0,
          ));
        } finally {
          try { if (tempWav.exists) tempWav.delete(); } catch { /* Best effort cleanup */ }
        }
      } else {
        await new File(request.source).copy(partial);
      }
      if (controller.signal.aborted) throw new Error('Export cancelled');
      publish('saving', 92);
      await partial.move(final);
      if (!final.exists || final.size <= (request.kind === 'audio' ? 44 : 0)) throw new Error('The exported file is missing or incomplete.');
      if (this.controller !== controller) throw new Error('The export was interrupted.');
      result = { state: 'complete', request, result: { kind: 'saved', uri: final.uri, bytes: final.size } };
      settle(result);
    } catch (error) {
      try { if (partial?.exists) partial.delete(); } catch { /* Leave inaccessible partial files local. */ }
      result = controller.signal.aborted ? { state: 'cancelled', request }
        : { state: 'failed', request, progress, reason: error instanceof Error ? error.message : 'Could not save the export.' };
    }
    if (this.controller !== controller) {
      try { if (result.state === 'complete') new File(result.result.uri).delete(); } catch { /* Best effort after closing the Studio. */ }
      return;
    }
    this.controller = undefined;
    this.set(result.state === 'cancelled' ? { state: 'form' } : result);
    if (result.state !== 'complete') settle(result);
  }
  cancel() {
    if (!this.controller || this.snapshot.state !== 'running' || this.snapshot.phase === 'saving') return false;
    this.controller.abort();
    return true;
  }
  reset() { if (!this.controller) this.set({ state: 'form' }); }
  dispose() { this.controller?.abort(); this.controller = undefined; }
}

function exportFileName(request: ExportRequest) {
  return `${request.settings.name.slice(0, 100)}.${request.description.extension}`;
}
export function createExporter(): Exporter { return new LocalExporter(); }
