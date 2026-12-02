import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { type Trim } from '@/services/vocalEditor';
import { motion } from '@/theme/theme';

export function useVocalPreview({ start, end }: Trim, duration: number, initialPosition: number, uri?: string, loop = true) {
  const player = useAudioPlayer(uri ?? null, { updateInterval: motion.waveformTickMs });
  const status = useAudioPlayerStatus(player);
  const [position, setPosition] = useState(initialPosition);
  const pause = useCallback(() => {
    if (player.isLoaded) {
      setPosition(player.currentTime);
      player.pause();
    }
  }, [player]);
  const playing = status.playing;

  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') pause(); });
    return () => { subscription.remove(); pause(); };
  }, [pause]));

  useEffect(() => {
    if (playing && (status.currentTime >= end || status.currentTime < start - 0.2)) {
      if (!loop) player.pause();
      void player.seekTo(start);
    }
    if (status.didJustFinish && end > start) {
      void player.seekTo(start).then(() => {
        setPosition(start);
        if (loop) player.play();
      }).catch(() => undefined);
    }
  }, [end, loop, player, playing, start, status.currentTime, status.didJustFinish]);

  function seek(seconds: number) {
    const target = Math.max(0, Math.min(duration, seconds));
    setPosition(target);
    if (uri) void player.seekTo(target);
  }

  function toggle() {
    if (playing) pause();
    else if (uri && status.isLoaded && end > start) {
      const target = playing ? status.currentTime : position;
      void player.seekTo(target >= start && target < end ? target : start).then(() => player.play());
    }
  }

  return { position: Math.min(playing ? status.currentTime : position, duration), playing, loaded: status.isLoaded, error: status.error, pause, seek, toggle };
}
