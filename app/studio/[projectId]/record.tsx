import { useAudioStream } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics';
import { Redirect, useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, BackHandler, Linking, StyleSheet, Text, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useDerivedValue, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { AppHeader } from '@/components/AppHeader';
import { AppScreen } from '@/components/AppScreen';
import { AudioLevelMeter } from '@/components/AudioLevelMeter';
import { Banner } from '@/components/Banner';
import { ButtonSurface } from '@/components/ButtonSurface';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { EarphoneStatus } from '@/components/EarphoneStatus';
import { creatorText } from '@/components/CreatorScreenElements';
import { MatteCard } from '@/components/MatteCard';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { RecorderTransport } from '@/components/RecorderTransport';
import { RecordingTimer } from '@/components/RecordingTimer';
import { MediaStepRail } from '@/components/StudioMediaShell';
import { StudioIcon } from '@/components/StudioIcon';
import { useStatusToast } from '@/components/StatusToast';
import { WaveformTimeline } from '@/components/WaveformTimeline';
import { VoiceTakePanel } from '@/components/VoiceTakePanel';
import { hasWiredAudio, useAudioRoute } from '@/hooks/useAudioRoute';
import { studioRoute } from '@/navigation/studioRoutes';
import type { AudioTake, RecorderStatus } from '@/services/AudioEngine';
import { DeviceAudioEngine } from '@/services/DeviceAudioEngine';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { noiseOptions, type Project, useCreatorStudio } from '@/store/creatorStudio';
import { useMotionPreference } from '@/theme/MotionProvider';
import { colors, dims, icon, motion, radius, spacing, typography } from '@/theme/theme';

const statusLabels: Record<RecorderStatus, string> = {
  idle: 'Ready to record', preparing: 'Preparing microphone…', recording: 'Recording', paused: 'Paused',
  processing: 'Processing', finished: 'Take saved', denied: 'Microphone blocked',
};

function RecordingStatus({ status, pendingSave }: { status: RecorderStatus; pendingSave?: boolean }) {
  const { reduceMotion } = useMotionPreference();
  const pulse = useSharedValue(1);
  const pulsing = status === 'recording' || status === 'preparing';
  useEffect(() => {
    pulse.set(1);
    if (pulsing && !reduceMotion) pulse.set(withRepeat(withSequence(
      withTiming(motion.recordPulse.minOpacity, { duration: motion.recordPulse.duration / 2 }),
      withTiming(1, { duration: motion.recordPulse.duration / 2 }),
    ), -1));
    return () => cancelAnimation(pulse);
  }, [pulse, pulsing, reduceMotion]);
  const animated = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const color = status === 'recording' ? colors.signalCrimson : status === 'paused' || status === 'denied'
    ? colors.electricCoral : status === 'finished' ? colors.porcelain : colors.textTertiary;

  return <View accessibilityLiveRegion="polite" style={styles.chip}>
    <Animated.View aria-hidden style={[styles.dot, { backgroundColor: color }, animated]} />
    <Text style={styles.chipLabel}>{pendingSave ? 'Take ready to save' : statusLabels[status]}</Text>
  </View>;
}

export default function RecordRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const project = useCreatorStudio((state) => state.projects.find((item) => item.id === projectId));
  const { access } = useCreatorAccess();
  if (access.state !== 'approved') return null;
  if (!project) return <Redirect href="/(tabs)/projects" />;
  return <Recorder key={project.id} project={project} owner={access.creator.id} allowNoise={!!access.features.noise} allowStrong={!!access.features.strong} />;
}

function Recorder({ project, owner, allowNoise, allowStrong }: { project: Project; owner: string; allowNoise: boolean; allowStrong: boolean }) {
  const router = useRouter();
  const toast = useStatusToast();
  const { commitLocalMutation } = useCreatorAccess();
  const preferences = useCreatorStudio((state) => state.preferences);
  const saved = useCreatorStudio((state) => state.takes[project.id]);
  const saveTake = useCreatorStudio((state) => state.saveTake);
  const [original] = useState(saved);
  const { stream } = useAudioStream({ sampleRate: preferences.quality === '48' ? 48000 : 44100, channels: 1, encoding: 'int16' });
  const profile = !allowNoise ? 'natural' : !allowStrong && preferences.noise === 'strong' ? 'clean' : preferences.noise;
  const [initialNoise] = useState(profile);
  const engine = useMemo(() => new DeviceAudioEngine(stream, owner, initialNoise, original), [initialNoise, original, owner, stream]);
  const { status, noise, interrupted, earphonesDisconnected, failure } = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [displayFrame, setDisplayFrame] = useState(engine.getFrame);
  const frame = useSharedValue(displayFrame);
  const level = useDerivedValue(() => frame.get().level);
  const storageLow = Paths.availableDiskSpace < 100 * 1024 * 1024;
  const [leaveOpen, setLeaveOpen] = useState(false);
  const pendingExit = useRef<{ repeat: () => void; resume: boolean } | null>(null);
  const pendingTake = useRef<AudioTake | null>(null);
  const [openEditorWhenFinished, setOpenEditorWhenFinished] = useState(false);

  const recording = status === 'recording';
  const activeTake = recording || status === 'paused';
  const processing = status === 'processing';
  const denied = status === 'denied';
  const monitoringOn = false;
  const output = useAudioRoute();
  const hadWired = useRef(false);
  useEffect(() => {
    if (!saved) engine.clearSavedTake();
  }, [engine, saved]);
  useEffect(() => {
    if (!activeTake) { hadWired.current = false; return; }
    if (output === 'unknown') return;
    const wired = hasWiredAudio(output);
    if (hadWired.current && !wired) engine.interrupt(true);
    hadWired.current = wired;
  }, [activeTake, engine, output]);

  useEffect(() => {
    engine.connect();
    let lastTenth = -1;
    const unsubscribe = engine.onFrame((next) => {
      frame.set(next);
      const tenth = Math.floor(next.seconds * 10);
      if (tenth !== lastTenth || next.level === 0) {
        lastTenth = tenth;
        setDisplayFrame(next);
      }
    });
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') engine.interrupt(); });
    return () => { unsubscribe(); subscription.remove(); engine.dispose(); };
  }, [engine, frame]);

  const goEditor = useCallback(() => {
    setOpenEditorWhenFinished(false);
    router.push(studioRoute(project.id, 'enhance'));
  }, [project.id, router]);

  useEffect(() => {
    if (!openEditorWhenFinished || status !== 'finished') return;
    const timeout = setTimeout(goEditor, 1000);
    return () => clearTimeout(timeout);
  }, [goEditor, openEditorWhenFinished, status]);

  const disablePrevention = usePreventRemove(activeTake || processing || status === 'preparing' || (status === 'finished' && !saved), ({ repeat }) => {
    if (['preparing', 'processing'].includes(engine.getSnapshot().status)) {
      toast('Wait for your take to finish', 'warn');
      return;
    }
    if (pendingExit.current) return;
    const resume = engine.getSnapshot().status === 'recording';
    if (resume) engine.pause();
    pendingExit.current = { repeat, resume };
    setLeaveOpen(true);
  });

  const goBack = useCallback(() => {
    if (engine.getSnapshot().status === 'finished' && !pendingTake.current) goEditor();
    else if (router.canGoBack()) router.back();
    else router.dismissTo('/(tabs)/home');
  }, [engine, goEditor, router]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => subscription.remove();
  }, [goBack]));

  async function captureDraft() {
    if (['preparing', 'processing'].includes(engine.getSnapshot().status)) return false;
    if (activeTake || pendingTake.current) {
      if (!await finishTake()) return false;
    } else if ((saved && new File(saved.uri).size <= 44) || !commitLocalMutation(() => true)) {
      toast('Could not save the draft. Check available storage and try again.', 'warn');
      return false;
    }
    toast('Draft saved in Sushifyyyy');
    return true;
  }

  async function confirmLeave() {
    const pending = pendingExit.current;
    if (!pending || !await captureDraft()) return;
    pendingExit.current = null;
    setLeaveOpen(false);
    disablePrevention();
    pending.repeat();
  }

  function keepRecording() {
    const pending = pendingExit.current;
    pendingExit.current = null;
    setLeaveOpen(false);
    if (pending?.resume) engine.start();
  }

  function pressRecord() {
    if (preferences.haptics) void impactAsync(ImpactFeedbackStyle.Light).catch(() => undefined);
    if (status === 'idle') engine.prepare();
    else if (recording) engine.pause();
    else if (status === 'paused') engine.start();
    else if (status === 'finished') {
      if (pendingTake.current) void stop();
      else goEditor();
    }
  }

  async function finishTake() {
    const take = pendingTake.current ?? await engine.stop();
    if (!take) { toast('Could not save the recording. Check microphone access and available storage.', 'warn'); return false; }
    pendingTake.current = take;
    if (!commitLocalMutation(() => saveTake(project.id, take))) {
      toast('Could not save the recording. Tap Save draft to retry.', 'warn');
      return false;
    }
    pendingTake.current = null;
    return true;
  }

  async function stop() {
    if (await finishTake()) setOpenEditorWhenFinished(true);
  }

  const waveformState = status === 'idle' || status === 'processing' || status === 'finished' ? status : undefined;
  const quality = preferences.quality === '48' ? '48 kHz' : '44.1 kHz';
  const noiseLabel = noiseOptions.find((option) => option.value === noise)?.label;

  return <AppScreen scroll withDock compactDock>
    <View style={styles.page}>
      <AppHeader title={project.name} subtitle="Record your voice" onBack={goBack}
        right={<ButtonSurface accessibilityLabel="Save draft" onPress={captureDraft} disabled={processing} faceStyle={styles.save}>
          <Text style={styles.saveLabel}>Save draft</Text>
        </ButtonSurface>} />
      <MediaStepRail id={project.id} current="record" minimum={status === 'finished' ? 'enhance' : 'record'} locked={activeTake || processing} />
      <View style={styles.statusRow}>
      <RecordingStatus status={status} pendingSave={status === 'finished' && !saved} />
      </View>

      <EarphoneStatus output={output} disconnected={earphonesDisconnected && interrupted} />
      {failure && <Banner message={failure} />}
        {interrupted && !failure && !earphonesDisconnected && <Banner message="The microphone session was interrupted. Resume when you’re ready." />}
      {storageLow && <Banner message="Storage almost full — free up space before recording a long take." />}
      {saved && status === 'finished' && <VoiceTakePanel projectId={project.id} name={project.name} take={saved} onDeleted={() => {
        setOpenEditorWhenFinished(false);
        engine.clearSavedTake();
      }} />}

      {denied ? <MatteCard padding={spacing.xl} style={styles.denied}>
        <View style={styles.deniedIcon}><StudioIcon name="micOff" size={icon.hero} color={colors.electricCoral} /></View>
        <Text accessibilityRole="header" style={styles.deniedTitle}>Microphone access is off</Text>
        <Text style={styles.deniedCopy}>Sushifyyyy needs your microphone to record. Turn it on in Settings › Apps › Sushifyyyy › Permissions.</Text>
        <PrimaryGlossyButton label="Open phone settings" style={styles.fullWidth} onPress={() => { void Linking.openSettings(); }} />
        <PrimaryGlossyButton label="Check microphone access" onPress={() => engine.prepare()} />
        <ButtonSurface onPress={goBack} faceStyle={styles.notNow}><Text style={creatorText.detail}>Not now</Text></ButtonSurface>
      </MatteCard> : <>
        <View style={styles.timerBlock}>
          <RecordingTimer seconds={displayFrame.seconds} state={status} />
          <Text style={creatorText.caption}>{quality} · Mono · {noiseLabel}</Text>
        </View>
        <WaveformTimeline variant="live" liveFrame={frame} elapsed={displayFrame.seconds} state={waveformState} liveRecording={recording} />
        <AudioLevelMeter level={level} reading={displayFrame.level} recording={recording} />
        <RecorderTransport status={status} monitoring={monitoringOn} monitorDisabled
          stopDisabled={!activeTake}
          onMonitor={() => undefined} onRecord={pressRecord} onStop={stop} />

      </>}
    </View>

    <ConfirmationDialog visible={leaveOpen} title="Leave this take?"
      body="You have an unsaved recording. Save it as a draft so you can finish it later."
      confirmLabel="Save draft" cancelLabel="Keep recording" onConfirm={confirmLeave} onCancel={keepRecording} />
  </AppScreen>;
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.screenX, paddingTop: 14, paddingBottom: spacing.xxl, gap: spacing.sm },
  save: { minHeight: dims.touchTarget, minWidth: dims.touchTarget, justifyContent: 'center', paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderColor: colors.dockBorder, borderWidth: 1, backgroundColor: colors.graphite },
  saveLabel: { ...creatorText.detail, color: colors.porcelain, fontFamily: typography.family.medium, textAlign: 'center' },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  chip: { minHeight: 30, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center',
    gap: spacing.sm, borderRadius: radius.pill, backgroundColor: colors.graphite, borderColor: colors.hairlineStrong, borderWidth: 1 },
  chipLabel: { ...creatorText.caption, color: colors.porcelain, fontFamily: typography.family.medium },
  dot: { width: spacing.sm, height: spacing.sm, borderRadius: radius.pill },
  statesButton: { minHeight: dims.touchTarget, borderRadius: radius.pill, borderWidth: 1, borderStyle: 'dashed',
    borderColor: colors.ashSilver, justifyContent: 'center', paddingHorizontal: 10 },
  timerBlock: { paddingTop: 10, paddingBottom: 6, alignItems: 'center', gap: spacing.sm },
  monitorCard: { borderRadius: radius.panel, gap: 14 },
  monitorRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  copy: { flex: 1, gap: spacing.xxs },
  panelTitle: { ...creatorText.body, fontFamily: typography.family.semibold },
  description: { ...creatorText.caption, lineHeight: typography.size.caption * typography.lineHeight.body },
  divider: { height: 1, backgroundColor: colors.graphiteElevated },
  noise: { gap: 10 },
  denied: { alignItems: 'center', gap: spacing.md, marginTop: spacing.sm, borderRadius: spacing.xxl, borderColor: colors.hairlineStrong },
  deniedIcon: { width: dims.createButton.size, height: dims.createButton.size, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.graphiteElevated },
  deniedTitle: { ...creatorText.section, textAlign: 'center', fontSize: 20 },
  deniedCopy: { ...creatorText.caption, textAlign: 'center', fontSize: typography.size.bodySmall, lineHeight: typography.size.bodySmall * typography.lineHeight.body },
  fullWidth: { alignSelf: 'stretch' },
  notNow: { minHeight: dims.touchTarget, minWidth: dims.touchTarget, justifyContent: 'center', paddingHorizontal: spacing.sm },
});
