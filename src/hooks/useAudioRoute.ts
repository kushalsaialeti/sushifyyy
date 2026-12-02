import { requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export type AudioOutput = 'unknown' | 'wired' | 'usb' | 'bluetooth' | 'other';

type RouteModule = {
  getOutput(): Promise<AudioOutput>;
  setMonitoring?(enabled: boolean): Promise<boolean>;
  beginPcmMonitor?(rate: number): Promise<boolean>;
  writeMonitorPcm?(data: Uint8Array): Promise<boolean>;
  endPcmMonitor?(): Promise<void>;
  decodeToWav?(inputUri: string, outputUri: string): Promise<void>;
  encodeM4a?(wavUri: string, m4aUri: string, bitrate: number): Promise<void>;
  muxVideoWithAudio?(videoUri: string, wavUri: string, outputUri: string, trimSec: number, offsetMs: number): Promise<void>;
  addListener(event: 'onAudioRouteChanged', listener: (event: { output: AudioOutput }) => void): { remove(): void };
};

export const nativeAudioRoute = requireOptionalNativeModule<RouteModule>('StudioAudioRoute');
const native = nativeAudioRoute;

export function useAudioRoute(): AudioOutput {
  const [output, setOutput] = useState<AudioOutput>('unknown');
  useEffect(() => {
    if (!native) return;
    const module = native;
    let revision = 0;
    function refresh() {
      const request = ++revision;
      void module.getOutput().then((value) => {
        if (request === revision) setOutput(value);
      }).catch(() => { if (request === revision) setOutput('unknown'); });
    }
    const route = module.addListener('onAudioRouteChanged', (event) => {
      ++revision;
      setOutput(event.output);
    });
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    refresh();
    const fallback = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 3000);
    return () => {
      ++revision;
      clearInterval(fallback);
      route.remove();
      app.remove();
    };
  }, []);
  return output;
}

export function hasWiredAudio(output: AudioOutput) {
  return output === 'wired' || output === 'usb';
}
