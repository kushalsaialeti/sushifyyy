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
  locked, hasTake,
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
  locked: boolean;
  hasTake: boolean;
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

  const label = paused ? 'Resume' : recording ? 'Pause' : countInBeat !== null ? 'Cancel' : busy ? 'Working…' : hasTake ? 'Append' : 'Record';
  const blocked = locked || busy;
  const canPreview = !blocked && !recording && canPlay && countInBeat === null;
  return <View style={styles.bar}>
    <View style={styles.row}>
      <ButtonSurface accessibilityLabel={`Metronome ${metronomeOn ? 'on' : 'off'}, ${bpm} BPM. Hold to adjust`}
        accessibilityState={{ selected: metronomeOn }} onPress={onToggleMetronome} onLongPress={onOpenMetronomeSheet}
        faceStyle={[styles.pill, metronomeOn && styles.active]}>
        <StudioIcon name="metronome" color={metronomeOn ? colors.textOnLight : colors.porcelain} />
        <Text style={[styles.caption, metronomeOn && styles.on]}>{bpm} BPM</Text>
      </ButtonSurface>
      <ButtonSurface accessibilityLabel="Live headphone monitoring" accessibilityState={{ selected: monitoring }}
        disabled={monitorDisabled} onPress={onToggleMonitor} faceStyle={[styles.pill, monitoring && styles.active]}>
        <StudioIcon name="headphones" color={monitoring ? colors.textOnLight : colors.mutedSilver} />
        <Text style={[styles.caption, monitoring && styles.on]}>{monitoring ? 'Live' : 'Monitor'}</Text>
      </ButtonSurface>
      <ButtonSurface accessibilityLabel="Vocal FX and presets" disabled={fxDisabled || activeTake || blocked}
        onPress={onOpenFx} faceStyle={styles.pill}>
        <StudioIcon name="sliders" color={fxDisabled || activeTake ? colors.mutedSilver : colors.electricCoral} />
        <Text style={styles.caption}>FX</Text>
      </ButtonSurface>
    </View>
    <View style={styles.row}>
      <ButtonSurface accessibilityLabel="Rewind to start" disabled={!canPreview} onPress={onRewind} faceStyle={styles.control}>
        <StudioIcon name="rewind" size={icon.nav} color={canPreview ? colors.porcelain : colors.mutedSilver} />
        <Text style={styles.caption}>Start</Text>
      </ButtonSurface>
      <ButtonSurface accessibilityLabel={playing ? 'Pause playback' : 'Play mix'} disabled={!canPreview} onPress={onPlayPause} faceStyle={styles.control}>
        <StudioIcon name={playing ? 'pause' : 'play'} size={icon.hero} fill={playing ? undefined : canPreview ? colors.porcelain : colors.mutedSilver} />
        <Text style={styles.caption}>{playing ? 'Pause' : 'Play'}</Text>
      </ButtonSurface>
      <ButtonSurface accessibilityLabel={activeTake ? label + ' recording' : countInBeat !== null ? 'Cancel count-in' : hasTake ? 'Record at end of take' : 'Record vocals'}
        disabled={blocked} onPress={activeTake ? onPauseResumeRecord : onRecord} faceStyle={styles.control}>
        <View style={[styles.record, blocked && styles.inactive]}>
          {countInBeat !== null ? <Text style={styles.count}>{countInBeat}</Text> : busy && !reduceMotion ?
            <ActivityIndicator color={colors.porcelain} /> : <StudioIcon name={recording ? 'pause' : 'mic'} size={icon.hero} color={gradients.porcelainGloss[0]} strokeWidth={2.4} />}
        </View>
        <Text style={styles.caption}>{label}</Text>
      </ButtonSurface>
      <ButtonSurface accessibilityLabel="Stop and save take" disabled={!activeTake || blocked} onPress={onStopRecord} faceStyle={styles.control}>
        <View style={[styles.stop, activeTake && styles.active]}><View style={[styles.square, activeTake && styles.squareOn]} /></View>
        <Text style={[styles.caption, activeTake && styles.emphasis]}>Stop</Text>
      </ButtonSurface>
      <ButtonSurface accessibilityLabel="Tempo and count-in settings" disabled={activeTake || blocked || countInBeat !== null}
        onPress={onOpenMetronomeSheet} faceStyle={styles.control}>
        <StudioIcon name="gear" size={icon.nav} color={activeTake ? colors.mutedSilver : colors.porcelain} />
        <Text style={styles.caption}>Setup</Text>
      </ButtonSurface>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: spacing.screenX, paddingVertical: spacing.sm, gap: spacing.sm, backgroundColor: colors.footer,
    borderTopWidth: 1, borderTopColor: colors.hairlineStrong },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  control: { minWidth: dims.touchTarget, minHeight: dims.transportSecondary, alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  pill: { minHeight: dims.touchTarget, paddingHorizontal: spacing.md, borderRadius: radius.pill, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: spacing.xs, backgroundColor: colors.graphiteElevated },
  active: { backgroundColor: colors.porcelain },
  on: { color: colors.textOnLight },
  caption: { fontFamily: typography.family.medium, fontSize: typography.size.caption, color: colors.mutedSilver },
  emphasis: { color: colors.porcelain },
  stop: { width: dims.touchTarget, height: dims.touchTarget, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.graphite, borderRadius: radius.pill },
  square: { width: icon.inline, height: icon.inline, backgroundColor: colors.ashSilver, borderRadius: spacing.xs },
  squareOn: { backgroundColor: colors.textOnLight },
  record: { width: dims.createButton.size, height: dims.createButton.size, borderRadius: radius.pill, borderWidth: dims.recordButton.ring,
    borderColor: colors.deepBurgundy, backgroundColor: colors.signalCrimson, alignItems: 'center', justifyContent: 'center' },
  inactive: { backgroundColor: colors.ashSilver, borderColor: colors.graphiteElevated },
  count: { fontFamily: typography.family.bold, fontSize: typography.size.section, color: colors.textOnLight },
});
