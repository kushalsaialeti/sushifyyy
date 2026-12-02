export type RecorderStatus = 'idle' | 'preparing' | 'recording' | 'paused' | 'processing' | 'finished' | 'denied';
export type NoiseProfile = 'natural' | 'clean' | 'strong';

export type AudioFrame = {
  seconds: number;
  level: number;
  peaks: readonly number[];
};

export type AudioTake = { splits?: readonly number[]; duration: number; peaks: readonly number[]; noise: NoiseProfile; uri: string; sampleRate: number };
export type RecorderSnapshot = { failure?: string; status: RecorderStatus; monitoring: boolean; noise: NoiseProfile; interrupted: boolean; earphonesDisconnected?: boolean };

export interface AudioEngine {
  prepare(): void;
  start(): void;
  pause(): void;
  stop(): Promise<AudioTake | null>;
  getSnapshot(): RecorderSnapshot;
  getFrame(): AudioFrame;
  getTake(): AudioTake;
  subscribe(listener: () => void): () => void;
  onFrame(listener: (frame: AudioFrame) => void): () => void;
  dispose(): void;
}
