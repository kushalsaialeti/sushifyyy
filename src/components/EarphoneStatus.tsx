import { Banner } from '@/components/Banner';
import { nativeAudioRoute, hasWiredAudio, type AudioOutput } from '@/hooks/useAudioRoute';

export const audioRouteLabels: Record<AudioOutput, string> = {
  wired: 'Wired earphones detected',
  usb: 'USB audio detected',
  bluetooth: 'Bluetooth audio detected',
  other: 'No earphones detected',
  unknown: 'Audio output unavailable',
};

export function EarphoneStatus({ output, disconnected = false }: { output: AudioOutput; disconnected?: boolean }) {
  return <Banner icon="headphones" tone={disconnected ? 'warning' : 'neutral'}
    title={disconnected ? 'Earphones disconnected' : audioRouteLabels[output]}
    message={disconnected ? 'Check your phone’s audio output before you continue.' : !nativeAudioRoute ? 'Install the Studio APK for headphone routing.' : hasWiredAudio(output) ? 'Wired audio is available.' : 'Connect wired or USB earphones for monitoring.'} />;
}
