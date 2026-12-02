import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { ButtonSurface } from '@/components/ButtonSurface';
import { StudioIcon } from '@/components/StudioIcon';
import type { RecorderStatus } from '@/services/AudioEngine';
import { useMotionPreference } from '@/theme/MotionProvider';
import { colors, dims, gradients, icon, radius, spacing, typography } from '@/theme/theme';

export function StudioTransportBar({
  status,
  playing,
  canPlay,
  metronomeOn,
  bpm,
  countInBeat,
  monitoring,
  monitorDisabled,
  fxDisabled,
  onRewind,
  onPlayPause,
  onRecord,
  onPauseResumeRecord,
  onStopRecord,
  onToggleMetronome,
  onOpenMetronomeSheet,
  onToggleMonitor,
  onOpenFx,
}: {
  status: RecorderStatus;
  playing: boolean;
  canPlay: boolean;
  metronomeOn: boolean;
  bpm: number;
  countInBeat: number | null;
  monitoring: boolean;
  monitorDisabled: boolean;
  fxDisabled: boolean;
  onRewind: () => void;
  onPlayPause: () => void;
  onRecord: () => void;
  onPauseResumeRecord: () => void;
  onStopRecord: () => void;
  onToggleMetronome: () => void;
  onOpenMetronomeSheet: () => void;
  onToggleMonitor: () => void;
  onOpenFx: () => void;
}) {
  const { reduceMotion } = useMotionPreference();
  const recording = status === 'recording';
  const paused = status === 'paused';
  const busy = status === 'preparing' || status === 'processing';
  const activeTake = recording || paused;

  return (
    <View style={styles.bar}>
      <View style={styles.row}>
        <ButtonSurface
          accessibilityLabel="Rewind to start"
          disabled={recording || !canPlay}
          onPress={onRewind}
          faceStyle={[styles.toolBtn, (recording || !canPlay) && styles.disabled]}
        >
          <StudioIcon name="back" size={icon.inline} color={colors.porcelain} />
        </ButtonSurface>

        <ButtonSurface
          accessibilityLabel={playing ? 'Pause playback' : 'Play mix'}
          disabled={recording || !canPlay}
          onPress={onPlayPause}
          faceStyle={[styles.playBtn, (recording || !canPlay) && styles.disabled]}
        >
          <StudioIcon
            name={playing ? 'pause' : 'play'}
            size={icon.nav}
            color={colors.textOnLight}
            fill={playing ? undefined : colors.textOnLight}
          />
        </ButtonSurface>

        {activeTake ? (
          <View style={styles.activeRecordGroup}>
            <ButtonSurface
              accessibilityLabel={recording ? 'Pause recording' : 'Resume recording'}
              onPress={onPauseResumeRecord}
              faceStyle={styles.pauseRecBtn}
            >
              <StudioIcon name={recording ? 'pause' : 'mic'} size={icon.inline} color={colors.porcelain} />
            </ButtonSurface>
            <ButtonSurface
              accessibilityLabel="Finish recording"
              onPress={onStopRecord}
              faceStyle={styles.stopBtn}
            >
              <View style={styles.stopSquare} />
            </ButtonSurface>
          </View>
        ) : (
          <ButtonSurface
            accessibilityLabel={countInBeat !== null ? `Count in ${countInBeat}` : 'Record vocals'}
            disabled={busy}
            onPress={onRecord}
            faceStyle={[styles.recordBtn, busy && styles.disabled]}
          >
            {countInBeat !== null ? (
              <Text style={styles.countInText}>{countInBeat}</Text>
            ) : busy && !reduceMotion ? (
              <ActivityIndicator size={icon.inline} color={gradients.porcelainGloss[0]} />
            ) : (
              <View style={styles.recordDot} />
            )}
          </ButtonSurface>
        )}

        <ButtonSurface
          accessibilityLabel={`Metronome ${metronomeOn ? 'on' : 'off'}, ${bpm} BPM`}
          accessibilityState={{ selected: metronomeOn }}
          onPress={onToggleMetronome}
          onLongPress={onOpenMetronomeSheet}
          faceStyle={[styles.toolBtn, styles.bpmBtn, metronomeOn && styles.activePill]}
        >
          <StudioIcon name="metronome" size={icon.inline} color={metronomeOn ? colors.obsidian : colors.porcelain} />
        </ButtonSurface>

        <ButtonSurface
          accessibilityLabel="Live headphone monitoring"
          accessibilityState={{ selected: monitoring }}
          disabled={monitorDisabled}
          onPress={onToggleMonitor}
          faceStyle={[styles.toolBtn, monitoring && styles.activePill, monitorDisabled && styles.disabled]}
        >
          <StudioIcon name="headphones" size={icon.inline} color={monitoring ? colors.textOnLight : colors.porcelain} />
        </ButtonSurface>

        <ButtonSurface
          accessibilityLabel="Vocal FX and presets"
          disabled={fxDisabled || activeTake}
          onPress={onOpenFx}
          faceStyle={[styles.toolBtn, (fxDisabled || activeTake) && styles.disabled]}
        >
          <StudioIcon name="sliders" size={icon.inline} color={colors.signalCrimson} />
        </ButtonSurface>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: spacing.screenX,
    paddingVertical: spacing.sm,
    backgroundColor: colors.footer,
    borderTopWidth: 1,
    borderTopColor: colors.hairline,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  toolBtn: {
    width: dims.touchTarget,
    height: dims.touchTarget,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
    backgroundColor: colors.graphiteElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bpmBtn: {
    minWidth: dims.touchTarget,
    paddingHorizontal: spacing.xs,
  },
  activePill: {
    backgroundColor: colors.porcelain,
    borderColor: colors.porcelain,
  },
  bpmText: {
    fontFamily: typography.family.semibold,
    fontSize: typography.size.caption,
    color: colors.porcelain,
  },
  activePillText: {
    color: colors.textOnLight,
  },
  fxText: {
    fontFamily: typography.family.bold,
    fontSize: typography.size.caption,
    color: colors.signalCrimson,
    letterSpacing: 0.6,
  },
  playBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.porcelain,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordBtn: {
    width: 54,
    height: 54,
    borderRadius: radius.pill,
    borderWidth: 3,
    borderColor: colors.hairlineStrong,
    backgroundColor: colors.signalCrimson,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordDot: {
    width: 18,
    height: 18,
    borderRadius: radius.pill,
    backgroundColor: colors.porcelain,
  },
  countInText: {
    fontFamily: typography.family.bold,
    fontSize: typography.size.section,
    color: colors.porcelain,
  },
  stopBtn: {
    width: 54,
    height: 54,
    borderRadius: radius.pill,
    borderWidth: 3,
    borderColor: colors.signalCrimson,
    backgroundColor: colors.graphiteElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeRecordGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  pauseRecBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
    backgroundColor: colors.graphiteElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopSquare: {
    width: 18,
    height: 18,
    borderRadius: 4,
    backgroundColor: colors.signalCrimson,
  },
  disabled: {
    opacity: 0.4,
  },
});
