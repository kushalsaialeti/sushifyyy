import { useAudioPlayer, useAudioStream } from 'expo-audio';
import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics';
import { Redirect, useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, BackHandler, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';

import { AppHeader } from '@/components/AppHeader';
import { AppScreen } from '@/components/AppScreen';
import { AudioLevelMeter } from '@/components/AudioLevelMeter';
import { Banner } from '@/components/Banner';
import { BottomSheet } from '@/components/BottomSheet';
import { ButtonSurface } from '@/components/ButtonSurface';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { creatorText } from '@/components/CreatorScreenElements';
import { audioRouteLabels } from '@/components/EarphoneStatus';
import { EffectSlider } from '@/components/EffectSlider';
import { MatteCard } from '@/components/MatteCard';
import { AudioTrack } from '@/components/MediaTracks';
import { removeVocalClip } from '@/services/waveFile';

import { SecondaryButton } from '@/components/SecondaryButton';
import { RecordingTimer } from '@/components/RecordingTimer';
import { SegmentedControl } from '@/components/SegmentedControl';
import { StudioIcon, type StudioIconName } from '@/components/StudioIcon';
import { StudioTransportBar } from '@/components/StudioTransportBar';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { useStatusToast } from '@/components/StatusToast';
import { VocalFxSheet } from '@/components/VocalFxSheet';
import { VoiceTakePanel } from '@/components/VoiceTakePanel';
import { WaveformTimeline } from '@/components/WaveformTimeline';
import { hasWiredAudio, nativeAudioRoute, useAudioRoute } from '@/hooks/useAudioRoute';
import { useRenderedWave } from '@/hooks/useRenderedWave';
import { useStudioMedia } from '@/hooks/useStudioMedia';
import { useVocalPreview } from '@/hooks/useVocalPreview';
import { studioRoute } from '@/navigation/studioRoutes';
import type { AudioTake } from '@/services/AudioEngine';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { DeviceAudioEngine } from '@/services/DeviceAudioEngine';
import { appendAudioClip, measureBackingPeaks } from '@/services/LocalExporter';
import { copyKaraokeFile, discardKaraokeCopy } from '@/services/karaokeFiles';
import { defaultBpm, ensureMetronomeClicks, maxBpm, minBpm } from '@/services/metronome';
import { audibleTracks, defaultMix, karaokeExtension, type KaraokeMix, type ProjectMedia } from '@/services/projectMedia';
import { defaultVocalEffects, enhancedPeaks, matchingVocalPreset, trimEdit, trimFor, vocalPresets, type VocalEffects } from '@/services/vocalEditor';
import { formatDuration, type Project, useCreatorStudio } from '@/store/creatorStudio';
import { colors, dims, icon, radius, spacing, typography } from '@/theme/theme';

function ClipTool({ glyph, label, onPress, disabled }: { glyph: StudioIconName; label: string; onPress: () => void; disabled?: boolean }) {
  const toast = useStatusToast();
  return <ButtonSurface accessibilityLabel={label} onLongPress={() => toast(label)} disabled={disabled} onPress={onPress} faceStyle={[styles.headerBtn, disabled && styles.disabled]}>
    <StudioIcon name={glyph} size={icon.inline} color={colors.porcelain} />
  </ButtonSurface>;
}

const compareOptions = [{ value: 'original', label: 'Original' }, { value: 'enhanced', label: 'Enhanced' }] as const;

function applyGain(peaks: readonly number[], gain: number) {
  const scale = Math.pow(10, gain / 40);
  return peaks.map((peak) => Math.min(1, peak * scale));
}

export default function StudioRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const { project, media, update } = useStudioMedia(projectId);
  const { access } = useCreatorAccess();
  if (access.state !== 'approved') return null;
  if (!project) return <Redirect href="/(tabs)/projects" />;
  return (
    <CreatorStudio
      key={`${access.creator.id}-${project.id}`}
      project={project}
      media={media}
      update={update}
      owner={access.creator.id}
      allowKaraoke={!!access.features.karaoke}
      allowVideo={!!access.features.video}
      allowMonitoring={!!access.features.monitor}
      allowNoise={!!access.features.noise}
      allowStrong={!!access.features.strong}
    />
  );
}

function CreatorStudio({
  project,
  media,
  update,
  owner,
  allowKaraoke,
  allowVideo,
  allowMonitoring,
  allowNoise,
  allowStrong,
}: {
  project: Project;
  media: ProjectMedia;
  update: (fn: (current: ProjectMedia) => ProjectMedia) => boolean;
  owner: string;
  allowKaraoke: boolean;
  allowVideo: boolean;
  allowMonitoring: boolean;
  allowNoise: boolean;
  allowStrong: boolean;
}) {
  const { id, dur: duration } = project;
  const router = useRouter();
  const toast = useStatusToast();
  const { commitLocalMutation } = useCreatorAccess();
  const preferences = useCreatorStudio((s) => s.preferences);
  const savedTake = useCreatorStudio((s) => s.takes[id]);
  const saveTake = useCreatorStudio((s) => s.saveTake);
  const history = useCreatorStudio((s) => s.editorHistories[id]);
  const editVocals = useCreatorStudio((s) => s.editVocals);
  const moveHistory = useCreatorStudio((s) => s.moveVocalHistory);
  const restoreEffects = useCreatorStudio((s) => s.restoreVocalEffects);
  const updateMedia = useCreatorStudio((s) => s.updateProjectMedia);
  const deleteProject = useCreatorStudio((s) => s.deleteProject);

  // Recorder Engine
  const [original] = useState(savedTake);
  const { stream } = useAudioStream({ sampleRate: original?.sampleRate ?? (preferences.quality === '48' ? 48000 : 44100), channels: 1, encoding: 'int16' });
  const initialProfile = !allowNoise ? 'natural' : !allowStrong && preferences.noise === 'strong' ? 'clean' : preferences.noise;
  const [initialNoise] = useState(initialProfile);
  const engine = useMemo(() => new DeviceAudioEngine(stream, owner, initialNoise, original), [initialNoise, original, owner, stream]);
  const { status, monitoring, interrupted, earphonesDisconnected, failure } = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [displayFrame, setDisplayFrame] = useState(engine.getFrame);
  const frame = useSharedValue(displayFrame);
  const level = useDerivedValue(() => frame.get().level);
  const storageLow = Paths.availableDiskSpace < 100 * 1024 * 1024;

  const output = useAudioRoute();
  const wired = hasWiredAudio(output);
  const activeTake = status === 'recording' || status === 'paused';
  const recording = status === 'recording';
  const denied = status === 'denied';

  // UI & Sheet states
  const [zoom, setZoom] = useState(1);
  const [fxOpen, setFxOpen] = useState(false);
  const [metronomeOpen, setMetronomeOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [removeBeatOpen, setRemoveBeatOpen] = useState(false);
  const [compare, setCompare] = useState<(typeof compareOptions)[number]['value']>('enhanced');
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [preview, setPreview] = useState<Partial<VocalEffects> | null>(null);
  const [mixPreview, setMixPreview] = useState<Partial<KaraokeMix> | null>(null);
  const [pickingBeat, setPickingBeat] = useState(false);

  // Metronome & Count-in
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [countInEnabled, setCountInEnabled] = useState(false);
  const [bpm, setBpm] = useState(defaultBpm);
  const [countInBeat, setCountInBeat] = useState<number | null>(null);
  const [clickUris, setClickUris] = useState<{ accent: string; beat: string } | null>(null);
  const accentPlayer = useAudioPlayer(clickUris?.accent ?? null);
  const beatPlayer = useAudioPlayer(clickUris?.beat ?? null);
  const countInTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const metronomeTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const beatStep = useRef(0);

  // Overdub beat player (plays beat during vocal recording if wired earphones connected)
  const track = allowKaraoke ? media.karaoke : null;
  const overdubPlayer = useAudioPlayer(track?.localUri ?? null);

  const recovery = useMemo(() => new File(Paths.document, `pending-${owner}-${id}.json`), [owner, id]);
  const [pendingTake, setPendingTake] = useState<AudioTake | null>(() => {
    try {
      if (!recovery.exists) return null;
      const take: AudioTake = JSON.parse(recovery.textSync());
      const directory = new Directory(Paths.document, 'sushifyyyy-studio', owner, 'takes');
      const file = new File(take.uri);
      if (file.parentDirectory.uri !== directory.uri || !/^take-\d+\.wav$/.test(file.name) ||
          !Number.isFinite(take.duration) || take.duration <= 0 ||
          !Number.isFinite(take.sampleRate) || take.sampleRate <= 0 ||
          !Array.isArray(take.peaks) || savedTake?.uri === take.uri || !file.exists || file.size <= 44) {
        recovery.delete();
        return null;
      }
      return take;
    } catch { return null; }
  });
  const pendingExit = useRef<{ repeat: () => void; resume: boolean } | null>(null);

  // Sync savedTake removal
  useEffect(() => {
    if (!savedTake) engine.clearSavedTake();
  }, [engine, savedTake]);

  // Wired earphone disconnect guard
  const hadWired = useRef(false);
  useEffect(() => {
    if (!activeTake) { hadWired.current = false; return; }
    if (output === 'unknown') return;
    if (hadWired.current && !wired) {
      engine.interrupt(true);
      if (monitoring) engine.setMonitoring(false);
    }
    hadWired.current = wired;
  }, [activeTake, engine, monitoring, output, wired]);

  // Connect engine + frame stream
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
    const appSub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        if (countInTimer.current) clearInterval(countInTimer.current);
        countInTimer.current = null;
        setCountInBeat(null);
        engine.pause();
      }
    });
    return () => {
      unsubscribe();
      appSub.remove();
      engine.dispose();
    };
  }, [engine, frame]);

  // Prepare metronome WAV clicks
  useEffect(() => {
    void ensureMetronomeClicks().then(setClickUris).catch(() => undefined);
  }, []);

  const playClick = useCallback((accent: boolean) => {
    const player = accent ? accentPlayer : beatPlayer;
    void player.seekTo(0).then(() => player.play()).catch(() => undefined);
  }, [accentPlayer, beatPlayer]);

  // Metronome loop when active during recording or playback
  const fallbackEffects = useMemo(() => ({ ...defaultVocalEffects, noise: savedTake?.noise ?? defaultVocalEffects.noise }), [savedTake?.noise]);
  const savedEffects = history?.snapshots[history.index] ?? fallbackEffects;
  const noise = !allowNoise ? 'natural' : !allowStrong && savedEffects.noise === 'strong' ? 'clean' : savedEffects.noise;
  const committed = useMemo(() => ({ ...savedEffects, noise }), [savedEffects, noise]);
  const effects = useMemo(() => (preview ? { ...committed, ...preview } : committed), [committed, preview]);
  const committedTrim = useMemo(() => trimFor(committed, duration), [committed, duration]);
  const trim = useMemo(() => trimFor(effects, duration), [effects, duration]);

  const mix = useMemo(() => ({ ...media.mix, ...mixPreview }), [media.mix, mixPreview]);
  const { karaoke } = audibleTracks(mix);
  const backing = useMemo(() => (media.includeKaraoke && track && karaoke ? { uri: track.localUri, mix } : undefined), [karaoke, media.includeKaraoke, mix, track]);
  const rendered = useRenderedWave(compare === 'enhanced' ? savedTake?.uri : undefined, committed, backing);
  const pausedDraft = status === 'paused';
  const previewUri = pausedDraft ? engine.draftUri : compare === 'enhanced' ? rendered.uri : savedTake?.uri;
  const activeTrim = useMemo(
    () => (loopEnabled ? (compare === 'enhanced' ? { start: 0, end: committedTrim.end - committedTrim.start } : committedTrim) : { start: 0, end: duration }),
    [committedTrim, compare, duration, loopEnabled],
  );
  const previewDuration = compare === 'enhanced' ? committedTrim.end - committedTrim.start : duration;
  const audio = useVocalPreview(pausedDraft ? { start: 0, end: displayFrame.seconds } : activeTrim,
    pausedDraft ? displayFrame.seconds : Math.max(0.1, previewDuration), 0, previewUri, !pausedDraft && loopEnabled);
  const { playing, pause, toggle, seek } = audio;
  const position = audio.position + (compare === 'enhanced' ? committedTrim.start : 0);

  useEffect(() => {
    if (metronomeTimer.current) {
      clearInterval(metronomeTimer.current);
      metronomeTimer.current = null;
    }
    if (!metronomeOn || (!recording && !playing)) {
      beatStep.current = 0;
      return;
    }
    const intervalMs = Math.round(60000 / bpm);
    playClick(beatStep.current % 4 === 0);
    beatStep.current += 1;
    metronomeTimer.current = setInterval(() => {
      playClick(beatStep.current % 4 === 0);
      beatStep.current += 1;
    }, intervalMs);
    return () => {
      if (metronomeTimer.current) clearInterval(metronomeTimer.current);
    };
  }, [bpm, metronomeOn, playClick, playing, recording]);

  // Cleanup count-in timer on unmount
  useEffect(() => () => {
    if (countInTimer.current) clearInterval(countInTimer.current);
  }, []);

  // Overdub beat playback sync with vocal recording
  useEffect(() => {
    overdubPlayer.pause();
    if (!track || !wired || !recording || !karaoke || !media.includeKaraoke) return;
    let cancelled = false;
    const delay = Math.max(0, mix.offsetSeconds - engine.getFrame().seconds);
    const timer = setTimeout(() => {
      const target = Math.max(0, engine.getFrame().seconds - mix.offsetSeconds) + mix.introSeconds;
      overdubPlayer.volume = Math.min(1, 10 ** (mix.karaokeGain / 20));
      void overdubPlayer.seekTo(target).then(() => {
        if (!cancelled && engine.getSnapshot().status === 'recording') overdubPlayer.play();
      }).catch(() => { if (!cancelled) toast('Could not play the backing track.', 'warn'); });
    }, delay * 1000);
    return () => { cancelled = true; clearTimeout(timer); overdubPlayer.pause(); };
  }, [engine, karaoke, media.includeKaraoke, mix.introSeconds, mix.karaokeGain, mix.offsetSeconds, overdubPlayer, recording, toast, track, wired]);

  const beginRecordingNow = useCallback(() => {
    pause();
    if (preferences.haptics) void impactAsync(ImpactFeedbackStyle.Medium).catch(() => undefined);
    engine.prepare(savedTake);
  }, [engine, pause, preferences.haptics, savedTake]);

  const handleRecordPress = useCallback(() => {
    if (activeTake) return;
    if (countInTimer.current) {
      clearInterval(countInTimer.current);
      countInTimer.current = null;
      setCountInBeat(null);
      return;
    }
    if (!countInEnabled) {
      beginRecordingNow();
      return;
    }
    let beat = 1;
    setCountInBeat(1);
    playClick(true);
    const intervalMs = Math.round(60000 / bpm);
    countInTimer.current = setInterval(() => {
      beat += 1;
      if (beat > 4) {
        if (countInTimer.current) clearInterval(countInTimer.current);
        countInTimer.current = null;
        setCountInBeat(null);
        beginRecordingNow();
      } else {
        setCountInBeat(beat);
        playClick(false);
      }
    }, intervalMs);
  }, [activeTake, beginRecordingNow, bpm, countInEnabled, playClick]);

  const finalizeTake = useCallback(async () => {
    const take = pendingTake ?? await engine.finish();
    if (!take) {
      toast('No recording was saved. Check the microphone and storage.', 'warn');
      return false;
    }
    setPendingTake(take);
    try { recovery.writeSync(JSON.stringify(take)); } catch { /* Retry remains available in memory if storage is full. */ }
    const saved = commitLocalMutation(() => saveTake(id, take));
    if (!saved) {
      toast('Could not save take. Check storage and try again.', 'warn');
      return false;
    }
    setPendingTake(null);
    try { if (recovery.exists) recovery.delete(); } catch { /* Cleared on next open. */ }
    setZoom(1);
    toast('Vocal take saved');
    return true;
  }, [commitLocalMutation, engine, id, pendingTake, recovery, saveTake, toast]);

  const handleStopRecord = useCallback(() => {
    pause();
    overdubPlayer.pause();
    void finalizeTake();
  }, [finalizeTake, overdubPlayer, pause]);

  // Back navigation guard
  const backAction = useCallback(() => {
    if (pendingTake) { toast('Retry saving your vocal take first.', 'warn'); return; }
    if (activeTake) {
      pendingExit.current = { repeat: () => router.back(), resume: recording };
      pause();
      engine.pause();
      setLeaveOpen(true);
      return;
    }
    pause();
    if (!savedTake && !track && !media.video && duration <= 0) {
      deleteProject(id);
    }
    router.back();
  }, [activeTake, deleteProject, duration, engine, id, media.video, pause, pendingTake, recording, router, savedTake, toast, track]);

  const disableExitGuard = usePreventRemove(activeTake || !!pendingTake || status === 'processing' || status === 'preparing', ({ repeat }) => {
    if (pendingTake) { toast('Retry saving your vocal take first.', 'warn'); return; }
    if (leaveOpen || status === 'processing' || status === 'preparing') return;
    engine.pause();
    pendingExit.current = { repeat, resume: recording };
    setLeaveOpen(true);
  });

  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      backAction();
      return true;
    });
    return () => sub.remove();
  }, [backAction]));

  // Beat / Karaoke import (WAV, MP3, M4A)
  async function importBeat() {
    if (pickingBeat || activeTake) return;
    setPickingBeat(true);
    try {
      const result = await getDocumentAsync({ type: 'audio/*', multiple: false, copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      const ext = asset ? karaokeExtension(asset.name, asset.mimeType) : undefined;
      if (!asset || !ext) {
        toast('Choose a WAV, MP3, or M4A audio file.', 'warn');
        return;
      }
      const copy = await copyKaraokeFile(asset, owner);
      let peaks: number[];
      try {
        peaks = await measureBackingPeaks(copy.localUri, ext);
      } catch (error) {
        discardKaraokeCopy(copy.localUri, owner);
        throw error;
      }
      const ok = commitLocalMutation(() =>
        update((current) => ({ ...current, karaoke: { ...copy, peaks }, mix: defaultMix, includeKaraoke: true })),
      );
      if (!ok) {
        discardKaraokeCopy(copy.localUri, owner);
        toast('Could not attach beat track.', 'warn');
        return;
      }
      toast(`${ext.toUpperCase()} beat imported`);
    } catch {
      toast('Could not read this audio file.', 'warn');
    } finally {
      setPickingBeat(false);
    }
  }

  const commitEffect = useCallback((patch: Partial<VocalEffects>) => {
    if ('trimStart' in patch || 'trimEnd' in patch) pause();
    editVocals(id, patch);
    setPreview(null);
  }, [editVocals, id, pause]);

  const commitMix = useCallback((patch: Partial<KaraokeMix>) => {
    updateMedia(id, (m) => ({ ...m, mix: { ...m.mix, ...patch }, includeKaraoke: true }));
    setMixPreview(null);
  }, [id, updateMedia]);

  const [clipEdit, setClipEdit] = useState<{ take: AudioTake; start: number; end: number } | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [editingClip, setEditingClip] = useState(false);
  const splitPoints = savedTake?.splits ?? [];
  const clipEdges = [0, ...splitPoints, duration];
  const clipIndex = Math.max(0, clipEdges.findIndex((edge, i) => i > 0 && (position < edge || i === clipEdges.length - 1)) - 1);
  function splitHere() {
    if (activeTake) {
      const at = pausedDraft ? audio.position : engine.getFrame().seconds;
      if (engine.split(at)) {
        setDisplayFrame({ ...engine.getFrame() });
        toast('Clip split');
      } else toast('Move the playhead to a new split point.', 'warn');
      return;
    }
    if (!savedTake) return;
    pause();
    const at = Math.round(position * savedTake.sampleRate) / savedTake.sampleRate;
    if (at <= 0 || at >= duration || splitPoints.some((s) => Math.abs(s - at) < 0.05)) {
      toast('Move the playhead inside a clip to split it.', 'warn');
      return;
    }
    const ok = commitLocalMutation(() => saveTake(id, { ...savedTake, splits: [...splitPoints, at].sort((a,b) => a-b) }));
    toast(ok ? 'Clip split' : 'Could not save split', ok ? undefined : 'warn');
  }
  async function appendClip() {
    if (!savedTake || editingClip || !allowKaraoke) return;
    setEditingClip(true);
    pause();
    try {
      const result = await getDocumentAsync({ type: 'audio/*', multiple: false, copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      const ext = karaokeExtension(asset.name, asset.mimeType);
      if (!ext) throw new Error('Select a WAV, MP3 or M4A file.');
      const next = await appendAudioClip(owner, savedTake, asset.uri, ext);
      const ok = commitLocalMutation(() => {
        const state = useCreatorStudio.getState();
        return state.takes[id] === savedTake && state.activeExport?.projectId !== id && saveTake(id, next);
      });
      if (!ok) { new File(next.uri).delete(); throw new Error('The take changed. Try importing again.'); }
      toast('Audio appended to the take');
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not append audio.', 'warn'); }
    finally { setEditingClip(false); }
  }
  async function deleteClip() {
    const edit = clipEdit;
    if (!edit || editingClip) return;
    setEditingClip(true);
    setClipEdit(null);
    pause();
    try {
      const next = await removeVocalClip(owner, edit.take, edit.start, edit.end);
      const ok = commitLocalMutation(() => {
        const state = useCreatorStudio.getState();
        return state.takes[id] === edit.take && state.activeExport?.projectId !== id && saveTake(id, next);
      });
      if (!ok) { new File(next.uri).delete(); throw new Error('Clip changed'); }
      seek(0);
      toast('Clip deleted');
    } catch { toast('Could not delete the clip. Your original take is still available.', 'warn'); }
    finally { setEditingClip(false); }
  }

  const locked = pickingBeat || editingClip || !!pendingTake;
  const canEdit = !activeTake && !locked && countInBeat === null && status !== 'preparing' && status !== 'processing';
  const stateLabel = pendingTake ? 'Unsaved take' : pausedDraft ? 'Paused' : recording ? 'Recording' :
    status === 'preparing' ? 'Preparing mic' : status === 'processing' ? 'Saving…' : savedTake ? 'Saved on this phone' : 'Ready to record';
  const originalPeaks = useMemo(() => savedTake?.peaks ?? [], [savedTake]);
  const vocalPeaks = useMemo(
    () => (compare === 'enhanced' ? enhancedPeaks(originalPeaks, duration, effects) : originalPeaks),
    [compare, duration, effects, originalPeaks],
  );
  const displayVocalPeaks = useMemo(() => applyGain(vocalPeaks, mix.vocalGain), [mix.vocalGain, vocalPeaks]);
  const displayBeatPeaks = useMemo(() => applyGain(track?.peaks ?? [], mix.karaokeGain), [mix.karaokeGain, track]);
  const activePresetId = matchingVocalPreset(committed);
  const activePresetName = vocalPresets.find((p) => p.id === activePresetId)?.name ?? 'Custom FX';

  return (
    <AppScreen
      scroll
      header={
        <View style={styles.header}>
          <AppHeader
            title={project.name}
            subtitle={activeTake ? stateLabel : savedTake ? `${formatDuration(duration)} · ${activePresetName}` : 'Creator Studio'}
            onBack={backAction}
            fitActions
            right={
              <View style={styles.headerActions}>
                {allowVideo && savedTake && (
                  <ButtonSurface
                    accessibilityLabel="Performance video"
                    disabled={!canEdit}
                    onPress={() => { pause(); router.push(studioRoute(id, media.video ? 'video/sync' : 'video')); }}
                    faceStyle={[styles.headerBtn, activeTake && styles.disabled]}
                  >
                    <StudioIcon name="video" size={icon.inline} color={media.video ? colors.signalCrimson : colors.porcelain} />
                  </ButtonSurface>
                )}
                {savedTake && (
                  <ButtonSurface
                    accessibilityLabel="Export project"
                    disabled={!canEdit}
                    onPress={() => { pause(); router.push(studioRoute(id, 'export')); }}
                    faceStyle={[styles.exportPill, activeTake && styles.disabled]}
                  >
                    <StudioIcon name="download" size={16} color={colors.textOnLight} />
                    <Text style={styles.exportPillText}>Export</Text>
                  </ButtonSurface>
                )}
              </View>
            }
          />
          <View style={styles.statusRow}>
            <View style={styles.route}>
              <StudioIcon name="headphones" size={icon.inline} color={wired ? colors.signalCrimson : colors.mutedSilver} />
              <Text style={[creatorText.caption, styles.routeText]}>{audioRouteLabels[output]}</Text>
            </View>
            {savedTake && !activeTake && (
              <View style={styles.historyRow}>
                <ButtonSurface
                  accessibilityLabel="Undo vocal edit"
                  disabled={!history || history.index === 0}
                  onPress={() => moveHistory(id, -1)}
                  faceStyle={[styles.miniBtn, (!history || history.index === 0) && styles.disabled]}
                >
                  <StudioIcon name="undo" size={16} color={colors.porcelain} />
                </ButtonSurface>
                <ButtonSurface
                  accessibilityLabel="Redo vocal edit"
                  disabled={!history || history.index >= history.snapshots.length - 1}
                  onPress={() => moveHistory(id, 1)}
                  faceStyle={[styles.miniBtn, (!history || history.index >= history.snapshots.length - 1) && styles.disabled]}
                >
                  <StudioIcon name="redo" size={16} color={colors.porcelain} />
                </ButtonSurface>
                <Pressable
                  onPress={() => setLoopEnabled((v) => !v)}
                  style={[styles.loopBadge, loopEnabled && styles.loopBadgeOn]}
                >
                  <Text style={[styles.loopBadgeText, loopEnabled && styles.loopBadgeTextOn]}>LOOP</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      }
      footer={
        <StudioTransportBar
          status={status}
          locked={locked}
          hasTake={!!savedTake}
          playing={playing}
          canPlay={!!previewUri && (pausedDraft || !!savedTake)}
          metronomeOn={metronomeOn}
          bpm={bpm}
          countInBeat={countInBeat}
          monitoring={monitoring}
          monitorDisabled={!allowMonitoring || !wired || status === 'preparing' || status === 'processing'}
          fxDisabled={!savedTake}
          onRewind={() => seek(pausedDraft || compare === 'enhanced' ? 0 : committedTrim.start)}
          onPlayPause={() => {
            if (playing || (audio.loaded && previewUri)) toggle();
            else if (!savedTake) toast('Save a vocal take before playback.', 'warn');
            else if (audio.error || (compare === 'enhanced' && rendered.error)) toast('Preview unavailable. Try the original take.', 'warn');
            else toast('Preparing audio preview…');
          }}
          onRecord={pendingTake ? () => void finalizeTake() : handleRecordPress}
          onPauseResumeRecord={() => { pause(); if (recording) engine.pause(); else engine.start(); }}
          onStopRecord={handleStopRecord}
          onToggleMetronome={() => setMetronomeOn((v) => !v)}
          onOpenMetronomeSheet={() => setMetronomeOpen(true)}
          onToggleMonitor={() => {
            if (!wired) {
              toast('Connect wired or USB earphones for live monitoring.', 'warn');
              return;
            }
            const next = !monitoring;
            void engine.setMonitoring(next).then((enabled) => toast(next && !enabled ? 'Monitoring could not start on this output.' : enabled ? 'Live monitoring on' : 'Live monitoring off'));
          }}
          onOpenFx={() => setFxOpen(true)}
        />
      }
    >
      <View style={styles.page}>
        {denied && (
          <>
            <Banner message="Microphone access is blocked. Enable it in phone settings to record vocals." />
            <SecondaryButton label="Open phone settings" onPress={() => { void Linking.openSettings(); }} />
          </>
        )}
        {allowMonitoring && !wired && !savedTake && !activeTake &&
          <Text style={creatorText.detail}>{nativeAudioRoute ? 'Connect wired or USB earphones for live monitoring.' : 'Live monitoring requires the native Studio APK.'}</Text>}
        {pendingTake && <SecondaryButton label="Retry saving vocal take" onPress={() => void finalizeTake()} />}
        {earphonesDisconnected && <Banner message="Earphones disconnected. Recording paused for safety." />}
        {failure && <Banner message={failure} />}
        {interrupted && !failure && !earphonesDisconnected && <Banner message="Recording paused due to an audio interruption." />}
        {storageLow && <Banner message="Device storage is low (under 100 MB). Free space before recording." />}

        {/* TRACK 1: VOCALS */}
        <MatteCard style={styles.trackCard}>
          <View style={styles.trackHeader}>
            <View style={styles.trackIdentity}>
              <StudioIcon name="mic" size={icon.inline} color={colors.signalCrimson} />
              <Text style={styles.trackTitle}>Vocals</Text>
              {!savedTake && <Text style={creatorText.caption}>· {stateLabel}</Text>}
            </View>
            <View style={styles.trackControls}>
              {savedTake && !activeTake && (
                <Pressable onPress={() => setFxOpen(true)} style={styles.fxChip}>
                  <StudioIcon name="wave" size={14} color={colors.signalCrimson} />
                  <Text style={styles.fxChipText}>{activePresetName}</Text>
                </Pressable>
              )}
              {track && savedTake && !activeTake && (
                <>
                  <ButtonSurface
                    accessibilityLabel="Mute vocals"
                    onPress={() => commitMix({ vocalMute: !mix.vocalMute })}
                    faceStyle={[styles.msBtn, mix.vocalMute && styles.msBtnOn]}
                  >
                    <Text style={[styles.msText, mix.vocalMute && styles.msTextOn]}>M</Text>
                  </ButtonSurface>
                  <ButtonSurface
                    accessibilityLabel="Solo vocals"
                    onPress={() => commitMix({ vocalSolo: !mix.vocalSolo })}
                    faceStyle={[styles.msBtn, mix.vocalSolo && styles.msBtnOn]}
                  >
                    <Text style={[styles.msText, mix.vocalSolo && styles.msTextOn]}>S</Text>
                  </ButtonSurface>
                </>
              )}
            </View>
          </View>

          {activeTake || !savedTake ? (
            <View style={styles.livePane}>
              <RecordingTimer seconds={displayFrame.seconds} state={status} />
              <Text style={styles.format}>{activeTake ? engine.sampleRate / 1000 : preferences.quality} kHz · Mono · WAV</Text>
              {pausedDraft ? <WaveformTimeline studio variant="playback" samples={engine.draftPeaks} splits={engine.draftSplits}
                duration={displayFrame.seconds} zoom={zoom} playhead={audio.position} onSeek={seek} /> : <WaveformTimeline
                studio splits={engine.draftSplits} variant="live"
                liveFrame={frame}
                elapsed={displayFrame.seconds}
                state={status === 'idle' || status === 'processing' || status === 'finished' ? status : undefined}
                liveRecording={recording}
              />}
              <AudioLevelMeter level={level} reading={displayFrame.level} recording={recording} />
              {pausedDraft && <Text style={styles.format}>Preview at {formatDuration(audio.position)} · Resume adds to the end</Text>}
              {recording && displayFrame.level >= 0.98 && <Text style={styles.clipping}>Input is clipping. Move away from the mic.</Text>}
              {activeTake && <View style={styles.tools}>
                <ClipTool glyph="split" label="Split here" onPress={splitHere} />
                <Text style={creatorText.detail}>{engine.draftSplits.length + 1} clips</Text>
                <View style={styles.spacer} />
                {pausedDraft && <ZoomTools zoom={zoom} setZoom={setZoom} />}
                <ClipTool glyph="trash" label="Discard unsaved recording" onPress={() => { pause(); engine.pause(); setDiscardOpen(true); }} />
              </View>}
            </View>
          ) : (
            <View style={styles.recordedPane}>
              <SegmentedControl label="Vocal comparison" options={compareOptions} value={compare} onChange={(v) => { pause(); setCompare(v); }} />
              <WaveformTimeline
                studio variant="trimmed" splits={splitPoints} zoom={zoom}
                samples={displayVocalPeaks}
                duration={duration}
                playhead={position}
                trim={trim}
                onSeek={(sec) => seek(sec - (compare === 'enhanced' ? committedTrim.start : 0))}
                trimActions={{
                  onStart: pause,
                  onPreview: (edge, sec) => setPreview(trimEdit(edge, sec, committedTrim, duration)),
                  onCommit: (edge, sec) => commitEffect(trimEdit(edge, sec, committedTrim, duration)),
                  onCancel: () => setPreview(null),
                }}
              />
              <View style={styles.timeMeta}>
                <Text style={creatorText.caption}>{formatDuration(position)} · Clip {clipIndex + 1}/{clipEdges.length - 1}</Text>
                <Text style={creatorText.caption}>Trim: {formatDuration(trim.start)} – {formatDuration(trim.end)}</Text>
              </View>
              <View style={styles.tools}><ClipTool glyph="split" label="Split at playhead" disabled={editingClip} onPress={splitHere} />
              {splitPoints.length > 0 && <ClipTool glyph="trash" label={`Delete clip ${clipIndex + 1} of ${clipEdges.length - 1}`}
                disabled={editingClip} onPress={() => { pause(); setClipEdit({ take: savedTake, start: clipEdges[clipIndex], end: clipEdges[clipIndex + 1] }); }} />}
              {allowKaraoke && <ClipTool glyph="plus" label={editingClip ? 'Editing clips…' : 'Append audio file'} disabled={editingClip} onPress={() => void appendClip()} />}
              <View style={styles.spacer} />
              <ZoomTools zoom={zoom} setZoom={setZoom} />
              </View>
              <VoiceTakePanel
                projectId={id}
                name={project.name}
                take={savedTake}
                onConfirming={pause}
                onDeleted={() => {
                  pause();
                  engine.clearSavedTake();
                }}
              />
            </View>
          )}
        </MatteCard>

        {/* TRACK 2: BEAT / KARAOKE */}
        {allowKaraoke && !activeTake && (
          <MatteCard style={styles.trackCard}>
            <View style={styles.trackHeader}>
              <View style={styles.trackIdentity}>
                <View style={[styles.trackDot, { backgroundColor: colors.electricCoral }]} />
                <Text style={styles.trackTitle}>Beat / Karaoke</Text>
              </View>
              {track && (
                <ButtonSurface accessibilityLabel="Remove beat track" onPress={() => setRemoveBeatOpen(true)} faceStyle={styles.miniBtn}>
                  <StudioIcon name="trash" size={16} color={colors.mutedSilver} />
                </ButtonSurface>
              )}
            </View>

            {!track ? (
              <View style={styles.emptyBeat}>
                <SecondaryButton icon="plus" label={pickingBeat ? 'Importing…' : 'Import backing track'} disabled={!canEdit} onPress={() => void importBeat()} />
              </View>
            ) : (
              <View style={styles.beatLane}>
                <AudioTrack
                  title={track.name}
                  kind="karaoke"
                  samples={displayBeatPeaks}
                  duration={Math.max(1, duration || 60)}
                  position={position}
                  offset={duration > 0 ? mix.offsetSeconds / duration : 0}
                  trimFraction={duration > 0 ? mix.introSeconds / duration : 0}
                  muted={mix.karaokeMute}
                  solo={mix.karaokeSolo}
                  audible={karaoke}
                  onMute={() => commitMix({ karaokeMute: !mix.karaokeMute })}
                  onSolo={() => commitMix({ karaokeSolo: !mix.karaokeSolo })}
                />
                <EffectSlider label="Trim intro" hint="Skip silence before the beat." min={0} max={30} step={0.1}
                  value={mix.introSeconds} format={(v) => v.toFixed(1) + ' s'}
                  onChange={(v) => commitMix({ introSeconds: v })} />
                <EffectSlider
                  label="Beat volume"
                  hint="Balance backing track under your voice."
                  min={-18}
                  max={6}
                  step={0.5}
                  value={mix.karaokeGain}
                  format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                  onPreview={(v) => setMixPreview(v === null ? null : { karaokeGain: v })}
                  onChange={(v) => commitMix({ karaokeGain: v })}
                />
                <EffectSlider
                  label="Align beat"
                  hint="Nudge earlier or later to lock with vocals."
                  min={-2}
                  max={2}
                  step={0.05}
                  value={mix.offsetSeconds}
                  format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} s`}
                  onPreview={(v) => setMixPreview(v === null ? null : { offsetSeconds: v })}
                  onChange={(v) => commitMix({ offsetSeconds: v })}
                />
              </View>
            )}
          </MatteCard>
        )}

        {activeTake && track && <Text style={styles.format}>{wired && karaoke && media.includeKaraoke ? 'Backing track' : 'Backing muted'} · {track.name}</Text>}
        {!activeTake && <Pressable accessibilityRole="button" disabled={!canEdit} onPress={() => setMetronomeOpen(true)} style={styles.metronomeRow}>
          <Text style={creatorText.detail}>Count-in · {countInEnabled ? '4 beats' : 'Off'}</Text>
          <Text style={styles.metronomeEdit}>Adjust tempo</Text>
        </Pressable>}
      </View>

      {/* VOCAL FX PRESETS & FINE-TUNE SHEET */}
      <VocalFxSheet
        visible={fxOpen}
        committed={committed}
        effects={effects}
        trim={trim}
        committedTrim={committedTrim}
        duration={duration}
        allowNoise={allowNoise}
        allowStrong={allowStrong}
        onPreview={setPreview}
        onCommit={commitEffect}
        onRestoreDefaults={() => setRestoreOpen(true)}
        onClose={() => setFxOpen(false)}
      />

      {/* METRONOME & COUNT-IN SHEET */}
      <BottomSheet visible={metronomeOpen} title="Metronome & Count-In" onClose={() => setMetronomeOpen(false)}>
        <View style={styles.sheetBody}>
          <EffectSlider
            label="Tempo (BPM)"
            hint="Used for metronome click and 4-beat count-in."
            min={minBpm}
            max={maxBpm}
            step={1}
            value={bpm}
            format={(v) => `${Math.round(v)} BPM`}
            onChange={(v) => setBpm(Math.round(v))}
          />
          <View style={styles.switchRow}>
            <View style={styles.switchCopy}>
              <Text style={creatorText.detail}>4-beat count-in</Text>
              <Text style={creatorText.caption}>Plays 1-2-3-4 before recording starts.</Text>
            </View>
            <ToggleSwitch label="4-beat count-in" value={countInEnabled} onChange={setCountInEnabled} />
          </View>
          <View style={styles.switchRow}>
            <View style={styles.switchCopy}>
              <Text style={creatorText.detail}>Click during playback & recording</Text>
              <Text style={creatorText.caption}>Audible metronome tick.</Text>
            </View>
            <ToggleSwitch label="Metronome click" value={metronomeOn} onChange={setMetronomeOn} />
          </View>
        </View>
      </BottomSheet>

      <ConfirmationDialog
        visible={leaveOpen}
        title="Leave this take?"
        body="Your current take has not been saved yet."
        confirmLabel="Save draft"
        cancelLabel="Keep editing"
        onCancel={() => {
          setLeaveOpen(false);
          if (pendingExit.current?.resume) engine.start();
          pendingExit.current = null;
        }}
        onConfirm={() => {
          setLeaveOpen(false);
          const exit = pendingExit.current;
          pendingExit.current = null;
          void finalizeTake().then((saved) => {
            if (!saved) return;
            disableExitGuard();
            if (exit) exit.repeat();
            else router.back();
          });
        }}
      />

      <ConfirmationDialog visible={discardOpen} title="Discard unsaved recording?"
        body="This removes the audio captured since your last save." confirmLabel="Discard" destructive
        onConfirm={() => { setDiscardOpen(false); engine.discardDraft(savedTake); }} onCancel={() => setDiscardOpen(false)} />
      <ConfirmationDialog visible={!!clipEdit} title="Delete selected clip?"
        body="The remaining clips will join together in this take." confirmLabel="Delete clip" destructive
        onConfirm={() => void deleteClip()} onCancel={() => setClipEdit(null)} />

      <ConfirmationDialog
        visible={restoreOpen}
        title="Restore default FX?"
        body="Resets vocal effects to defaults while keeping your trim."
        confirmLabel="Restore"
        onCancel={() => setRestoreOpen(false)}
        onConfirm={() => {
          setRestoreOpen(false);
          restoreEffects(id);
          toast('Vocal FX restored');
        }}
      />

      <ConfirmationDialog
        visible={removeBeatOpen}
        title="Remove beat track?"
        body="Removes the imported beat from this project."
        confirmLabel="Remove"
        destructive
        onCancel={() => setRemoveBeatOpen(false)}
        onConfirm={() => {
          setRemoveBeatOpen(false);
          const ok = commitLocalMutation(() => update((current) => ({ ...current, karaoke: null, includeKaraoke: false, mix: defaultMix })));
          toast(ok ? 'Beat track removed' : 'Could not remove the beat track.', ok ? undefined : 'warn');
        }}
      />
    </AppScreen>
  );
}

function ZoomTools({ zoom, setZoom }: { zoom: number; setZoom: (value: number) => void }) {
  return <View style={styles.historyRow}>
    <ClipTool glyph="minus" label="Zoom out" disabled={zoom === 1} onPress={() => setZoom(zoom / 2)} />
    <Text style={creatorText.caption}>{zoom}×</Text>
    <ClipTool glyph="plus" label="Zoom in" disabled={zoom === 8} onPress={() => setZoom(zoom * 2)} />
  </View>;
}

const styles = StyleSheet.create({
  route: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flex: 1 },
  routeText: { flexShrink: 1 },
  spacer: { flex: 1 },
  format: { ...creatorText.caption, textAlign: 'center' },
  clipping: { ...creatorText.caption, color: colors.electricCoral, textAlign: 'center' },
  tools: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  timecode: { ...creatorText.body, fontVariant: ['tabular-nums'], color: colors.porcelain },
  header: { paddingHorizontal: spacing.screenX, paddingTop: 12, paddingBottom: 6, gap: spacing.xs },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  headerBtn: {
    width: dims.touchTarget,
    height: dims.touchTarget,
    borderRadius: radius.pill,
    backgroundColor: colors.graphiteElevated,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportPill: {
    height: dims.touchTarget,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.porcelain,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  exportPillText: { fontFamily: typography.family.semibold, fontSize: typography.size.caption, color: colors.textOnLight },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  miniBtn: {
    width: dims.touchTarget,
    height: dims.touchTarget,
    borderRadius: radius.pill,
    backgroundColor: colors.graphiteElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loopBadge: {
    minHeight: dims.touchTarget, justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
    backgroundColor: colors.graphite,
  },
  loopBadgeOn: { borderColor: colors.electricCoral, backgroundColor: `${colors.electricCoral}22` },
  loopBadgeText: { fontFamily: typography.family.semibold, fontSize: 11, color: colors.mutedSilver },
  loopBadgeTextOn: { color: colors.electricCoral },
  page: { paddingHorizontal: spacing.screenX, paddingVertical: spacing.md, gap: spacing.md },
  trackCard: { padding: spacing.md, gap: spacing.md },
  trackHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  trackIdentity: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flex: 1 },
  trackDot: { width: 8, height: 8, borderRadius: radius.pill },
  trackTitle: { ...creatorText.detail, color: colors.porcelain, fontFamily: typography.family.semibold },
  trackControls: { flexWrap: 'wrap', maxWidth: '75%', flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  fxChip: {
    minHeight: dims.touchTarget, maxWidth: 118,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.obsidian,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
  },
  fxChipText: { fontFamily: typography.family.medium, fontSize: 12, color: colors.porcelain },
  msBtn: {
    width: dims.touchTarget,
    height: dims.touchTarget,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.ashSilver,
    backgroundColor: colors.graphite,
    alignItems: 'center',
    justifyContent: 'center',
  },
  msBtnOn: { backgroundColor: colors.porcelain, borderColor: colors.porcelain },
  msText: { fontFamily: typography.family.semibold, fontSize: 12, color: colors.mutedSilver },
  msTextOn: { color: colors.textOnLight },
  livePane: { gap: spacing.sm, alignItems: 'stretch' },
  recordCta: { alignSelf: 'stretch' },
  recordedPane: { gap: spacing.md },
  timeMeta: { flexDirection: 'row', justifyContent: 'space-between' },
  emptyBeat: { gap: spacing.md },
  beatLane: { gap: spacing.md },
  metronomeRow: {
    minHeight: dims.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.graphite,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  metronomeEdit: { ...creatorText.caption, color: colors.electricCoral, fontFamily: typography.family.semibold },
  sheetBody: { gap: spacing.md, paddingBottom: spacing.md },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  switchCopy: { flex: 1, gap: 2 },
  disabled: { opacity: 0.4 },
});
