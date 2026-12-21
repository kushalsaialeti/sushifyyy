import { requestRecordingPermissionsAsync, setAudioModeAsync, type AudioStream, type AudioStreamBuffer } from 'expo-audio';
import { File } from 'expo-file-system';
import { AppState } from 'react-native';

import { nativeAudioRoute } from '@/hooks/useAudioRoute';

import type { AudioEngine, AudioFrame, AudioTake, NoiseProfile, RecorderSnapshot } from './AudioEngine';
import { measureWavePeaks } from './LocalExporter';
import { mediaFile } from './waveFile';

export const recordingWindowSeconds = 6.4;

export class DeviceAudioEngine implements AudioEngine {
  private snapshot: RecorderSnapshot;
  private frame: AudioFrame;
  private take: AudioTake | null;
  private file: File | null = null;
  private splits: number[] = [];
  get draftUri() { return this.file?.uri; }
  get draftPeaks() { return this.peaks; }
  get draftSplits() { return this.splits; }

  split(seconds: number) {
    const boundary = Math.round(seconds * this.rate) / this.rate;
    if (boundary <= 0 || this.splits.some((point) => Math.abs(point - boundary) < 0.05)) return false;
    this.splits = [...this.splits, boundary].sort((a, b) => a - b);
    return true;
  }
  private bytes = 0;
  private originalBytes = 0;
  private rate = 48000;
  get sampleRate() { return this.rate; }
  private monitorGeneration = 0;
  private sendingMonitor = false;
  private peak = 0;
  private peaks: number[] = [];
  private listeners = new Set<() => void>();
  private frameListeners = new Set<(frame: AudioFrame) => void>();
  private disposed = false;
  private meterClock?: ReturnType<typeof setInterval>;
  private stopClock() {
    clearInterval(this.meterClock);
    this.meterClock = undefined;
  }
  private subscription?: ReturnType<AudioStream['addListener']>;

  constructor(private readonly stream: AudioStream, private readonly owner: string, noise: NoiseProfile, take?: AudioTake) {
    this.take = take ?? null;
    this.snapshot = { status: take ? 'finished' : 'idle', noise: take?.noise ?? noise, monitoring: false, interrupted: false };
    this.frame = { seconds: take?.duration ?? 0, level: 0, peaks: take?.peaks.slice(-64) ?? [] };
  }

  connect() {
    this.disposed = false;
    this.subscription = this.stream.addListener('audioStreamBuffer', this.onBuffer);
  }

  getSnapshot = () => this.snapshot;
  getFrame = () => this.frame;
  getTake = () => {
    if (!this.take) throw new Error('No finalized recording');
    return this.take;
  };
  clearSavedTake() {
    if (this.snapshot.status !== 'finished') return;
    this.take = null;
    this.frame = { seconds: 0, level: 0, peaks: [] };
    this.update({ status: 'idle', interrupted: false });
    this.frameListeners.forEach((fn) => fn(this.frame));
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  onFrame = (fn: (frame: AudioFrame) => void) => {
    this.frameListeners.add(fn);
    return () => { this.frameListeners.delete(fn); };
  };
  private update(patch: Partial<RecorderSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private onBuffer = (buffer: AudioStreamBuffer) => {
    if (this.snapshot.status !== 'recording' || !this.file) return;
    if (this.bytes === 0) this.rate = buffer.sampleRate;
    if (buffer.sampleRate !== this.rate || buffer.channels !== 1) {
      this.interrupt();
      return;
    }
    const data = new Uint8Array(buffer.data);
    if (this.snapshot.monitoring && nativeAudioRoute?.writeMonitorPcm && !this.sendingMonitor) {
      this.sendingMonitor = true;
      const generation = this.monitorGeneration;
      void nativeAudioRoute.writeMonitorPcm(data).then((ok) => {
        if (!ok && generation === this.monitorGeneration) void this.setMonitoring(false);
      }).catch(() => {
        if (generation === this.monitorGeneration) void this.setMonitoring(false);
      }).finally(() => { this.sendingMonitor = false; });
    }
    const oldBucket = Math.floor(this.bytes / (this.rate * 2) * 10);
    this.bytes += data.length;
    let level = 0;
    const samples = new Int16Array(buffer.data);
    for (const sample of samples) level = Math.max(level, Math.abs(sample) / 32768);
    this.peak = Math.max(this.peak, level);
    const seconds = this.bytes / (this.rate * 2);
    for (let bucket = oldBucket; bucket < Math.floor(seconds * 10); bucket++) {
      this.peaks.push(this.peak);
      this.peak = level;
    }
    this.frame = { seconds, level, peaks: this.peaks.slice(-64) };
    this.frameListeners.forEach((fn) => fn(this.frame));
  };

  prepare(existing?: AudioTake) {
    if (this.snapshot.status !== 'idle' && this.snapshot.status !== 'denied' && !(existing && this.snapshot.status === 'finished')) return;
    this.update({ status: 'preparing', failure: undefined });
    void this.begin(true, existing);
  }

  start() {
    if (this.snapshot.status !== 'paused') return;
    this.update({ status: 'preparing', failure: undefined });
    void this.begin(false);
  }

  private async begin(first: boolean, existing?: AudioTake) {
    try {
      const resumeMonitor = this.snapshot.monitoring;
      if (resumeMonitor) {
        await nativeAudioRoute?.setMonitoring?.(false);
        this.update({ monitoring: false });
      }
      if (first) {
        const permission = await requestRecordingPermissionsAsync();
        if (this.disposed) return;
        if (!permission.granted) { this.update({ status: 'denied' }); return; }
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        if (this.disposed) return;
        this.file = mediaFile(this.owner, 'takes', `take-${Date.now()}.wav`);
        if (existing) await new File(existing.uri).copy(this.file);
        this.splits = existing ? [...(existing.splits ?? []), existing.duration] : [];
        this.originalBytes = existing ? this.file.size - 44 : 0;
        this.bytes = this.originalBytes;
        this.peaks = [...(existing?.peaks ?? [])];
        if (existing) this.rate = existing.sampleRate;
        this.peak = 0;
        this.frame = { seconds: existing?.duration ?? 0, level: 0, peaks: this.peaks.slice(-64) };
        this.frameListeners.forEach((notify) => notify(this.frame));
      }
      if (this.disposed) return;
      await this.stream.start();
      if (this.disposed) { this.stream.stop(); return; }
      if (!this.file || this.stream.channels !== 1 || ((!first || existing) && this.rate !== this.stream.sampleRate)) {
        throw new Error('The microphone format changed. Save the current take before continuing.');
      }
      this.rate = this.stream.sampleRate;
      await this.stream.startFileRecordingAsync({ uri: this.file.uri, format: 'wav' });
      if (this.disposed) { this.stream.stop(); return; }
      this.stopClock();
      this.meterClock = setInterval(() => {
        if (!this.file || this.snapshot.status !== 'recording') return;
        const seconds = Math.max(0, this.file.size - 44) / (this.rate * 2);
        if (seconds > this.frame.seconds + 0.15) {
          this.frame = { ...this.frame, seconds };
          this.frameListeners.forEach((notify) => notify(this.frame));
        }
      }, 200);
      this.update({ status: 'recording', interrupted: false, earphonesDisconnected: false });
      if (AppState.currentState !== 'active') { this.interrupt(); return; }
      if (resumeMonitor) void this.setMonitoring(true);
    } catch (error) {
      try { this.stream.stop(); } catch { /* The stream may already be closed. */ }
      if (first) {
        this.discardFile();
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      }
      if (!this.disposed) this.update({ status: first ? 'idle' : 'paused', interrupted: true, failure: error instanceof Error ? error.message : 'Could not open the microphone or recording file.' });
    }
  }

  async setMonitoring(enabled: boolean) {
    const generation = ++this.monitorGeneration;
    const capturing = this.snapshot.status === 'recording';
    try {
      if (!enabled) {
        this.update({ monitoring: false });
        await nativeAudioRoute?.endPcmMonitor?.();
        await nativeAudioRoute?.setMonitoring?.(false);
        return false;
      }
      if (this.disposed || ['preparing', 'processing'].includes(this.snapshot.status)) return false;
      if (!capturing && !(await requestRecordingPermissionsAsync()).granted) return false;
      if (generation !== this.monitorGeneration || this.disposed || capturing !== (this.snapshot.status === 'recording')) return false;
      const active = capturing ? await nativeAudioRoute?.beginPcmMonitor?.(this.rate) : await nativeAudioRoute?.setMonitoring?.(true);
      if (!this.disposed && generation === this.monitorGeneration) this.update({ monitoring: !!active });
      return !!active;
    } catch {
      if (!this.disposed && generation === this.monitorGeneration) this.update({ monitoring: false });
      return false;
    }
  }

  finish() {
    return this.stop();
  }

  pause() {
    void this.setMonitoring(false);
    if (this.snapshot.status !== 'recording') return;
    this.update({ status: 'paused' });
    this.stopClock();
    this.stream.stop();
    this.bytes = Math.max(0, (this.file?.size ?? 0) - 44);
    this.frame = { ...this.frame, seconds: this.bytes / (2 * this.rate), level: 0 };
    this.frameListeners.forEach((fn) => fn(this.frame));
  }

  discardDraft(saved?: AudioTake) {
    if (!['recording', 'paused'].includes(this.snapshot.status)) return;
    this.pause();
    this.discardFile();
    this.take = saved ?? null;
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    this.splits = [];
    this.frame = { seconds: saved?.duration ?? 0, peaks: saved?.peaks.slice(-64) ?? [], level: 0 };
    this.update({ status: saved ? 'finished' : 'idle', interrupted: false, earphonesDisconnected: false });
    this.frameListeners.forEach((notify) => notify(this.frame));
  }

  interrupt(earphonesDisconnected = false) {
    this.pause();
    if (this.snapshot.status === 'paused') this.update({ interrupted: true, earphonesDisconnected: earphonesDisconnected || this.snapshot.earphonesDisconnected });
  }

  async stop() {
    if (!this.file || !['recording', 'paused'].includes(this.snapshot.status)) return null;
    this.pause();
    this.update({ status: 'processing' });
    const file = this.file;
    try {
      this.bytes = file.size - 44;
      if (!file.exists || this.bytes <= this.originalBytes || this.bytes % 2) throw new Error('No complete microphone frames');
      if (!this.peaks.length) {
        try { this.peaks = await measureWavePeaks(file.uri, Math.max(1, Math.ceil(this.bytes * 5 / this.rate))); }
        catch { /* A waveform read failure must not prevent a valid recording from being saved. */ }
      }
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      if (this.disposed) return null;
      this.file = null;
      this.take = { uri: file.uri, sampleRate: this.rate, duration: this.bytes / (this.rate * 2), peaks: [...this.peaks], splits: this.splits.filter((s) => s < this.bytes / (2 * this.rate)), noise: this.snapshot.noise };
      this.update({ status: 'finished', interrupted: false });
      return this.take;
    } catch {
      await this.discardFile();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      if (!this.disposed) this.update({ status: this.take ? 'finished' : 'idle', failure: 'No complete microphone audio was captured. Check microphone access and free space, then record again.' });
      return null;
    }
  }

  private discardFile() {
    const file = this.file;
    this.file = null;
    try { if (file?.exists) file.delete(); } catch { /* Leave the file in the app sandbox. */ }
  }

  dispose() {
    void this.setMonitoring(false);
    this.disposed = true;
    this.stopClock();
    try { this.subscription?.remove(); } catch { /* The native stream may already be released. */ }
    try { this.stream.stop(); } catch { /* A released stream has already stopped. */ }
    void this.discardFile();
  }
}
