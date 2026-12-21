import { useEvent } from 'expo';
import { useAudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { Banner } from '@/components/Banner';
import { ButtonSurface } from '@/components/ButtonSurface';
import { creatorText } from '@/components/CreatorScreenElements';
import { EffectSlider } from '@/components/EffectSlider';
import { MatteCard } from '@/components/MatteCard';
import { AudioTrack, PlayDisc, TimelineStrip } from '@/components/MediaTracks';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { StudioMediaFooter, StudioMediaHeader } from '@/components/StudioMediaShell';
import { nativeAudioRoute } from '@/hooks/useAudioRoute';
import { useProjectVocalTrack, useStudioBack, useStudioMedia } from '@/hooks/useStudioMedia';
import { studioRoute } from '@/navigation/studioRoutes';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { stepBack, type ProjectMedia, type VideoSync } from '@/services/projectMedia';
import { formatDuration, type Project } from '@/store/creatorStudio';
import { colors, radius, spacing } from '@/theme/theme';

const stripHeight = 48;
const ms = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(0)} ms`;
const seconds = (value: number) => `${value.toFixed(1)} s`;

export default function SyncRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const { project, media, update } = useStudioMedia(projectId);
  const { access } = useCreatorAccess();
  if (access.state !== 'approved') return null;
  if (!project) return <Redirect href="/(tabs)/projects" />;
  if (project.dur <= 0) return <Redirect href={studioRoute(projectId, 'record')} />;
  if (!access.features.video) return <Redirect href={studioRoute(projectId, 'export')} />;
  if (!media.video) return <Redirect href={studioRoute(projectId, 'video')} />;
  return <SyncScreen key={media.video.uri} project={project} videoDuration={media.video.duration} videoUri={media.video.uri} media={media} update={update} />;
}

function SyncScreen({ project, videoDuration, videoUri, media, update }: {
  project: Project; videoDuration: number; videoUri: string; media: ProjectMedia; update: (fn: (current: ProjectMedia) => ProjectMedia) => boolean;
}) {
  const id = project.id;
  const router = useRouter();
  const vocal = useProjectVocalTrack(project);
  const player = useVideoPlayer(videoUri, (instance) => { instance.timeUpdateEventInterval = 0.1; instance.muted = true; });
  const nativeDuration = useEvent(player, 'sourceLoad')?.duration ?? videoDuration;
  const duration = Math.min(vocal.duration, nativeDuration);
  useEffect(() => {
    if (nativeDuration > 0 && Math.abs(nativeDuration - videoDuration) > 0.05) {
      update((current) => current.video?.uri === videoUri ? { ...current, video: { ...current.video, duration: nativeDuration } } : current);
    }
  }, [nativeDuration, update, videoDuration, videoUri]);
  const maxTrim = Math.min(10, Math.max(0, duration - 0.1));
  const trim = Math.min(maxTrim, media.sync.trimSeconds);
  const [preview, setPreview] = useState<Partial<VideoSync> | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractNotice, setExtractNotice] = useState('');
  const offset = preview?.offsetMs ?? media.sync.offsetMs;

  async function extractAudioFromVideo() {
    if (extracting) return;
    if (!nativeAudioRoute?.decodeToWav) {
      setExtractNotice('Extracting audio directly from video requires the installed Android/iOS build.');
      return;
    }
    setExtracting(true);
    setExtractNotice('');
    try {
      const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 50) || 'video';
      const out = new File(Paths.cache, `${safeName}-extracted-${Date.now()}.wav`);
      await nativeAudioRoute.decodeToWav(videoUri, out.uri);
      if (await isAvailableAsync()) {
        await shareAsync(out.uri, { mimeType: 'audio/wav', dialogTitle: `Save extracted audio — ${project.name}` });
      }
      setExtractNotice('Audio extracted from video and ready to save.');
    } catch {
      setExtractNotice('Could not extract audio from this video.');
    } finally {
      setExtracting(false);
    }
  }
  const displayedTrim = Math.min(maxTrim, preview?.trimSeconds ?? trim);
  const voice = useAudioPlayer(vocal.take?.uri ?? null);
  const { isPlaying: playing } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const position = useEvent(player, 'timeUpdate', { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 })?.currentTime ?? 0;
  const pause = useCallback(() => { player.pause(); voice.pause(); }, [player, voice]);
  useFocusEffect(useCallback(() => pause, [pause]));
  useEffect(() => {
    if (!playing) return;
    const target = position + (vocal.effects.trimStart ?? 0) - offset / 1000;
    if (position >= duration) { pause(); return; }
    if (target < 0) { if (voice.playing) voice.pause(); return; }
    if (Math.abs(voice.currentTime - target) > 0.2) void voice.seekTo(target);
    if (!voice.playing) voice.play();
  }, [duration, offset, pause, playing, position, vocal.effects.trimStart, voice]);
  function toggle() {
    if (playing) pause();
    else { player.seekBy(trim - player.currentTime); player.play(); }
  }
  const audioPeaks = useMemo(() => vocal.peaks.slice(0, Math.max(1, Math.ceil(duration / (vocal.duration || 1) * vocal.peaks.length))),
    [duration, vocal.duration, vocal.peaks]);

  const back = useCallback(() => router.dismissTo(studioRoute(id, stepBack('sync', media))), [id, media, router]);
  useStudioBack(back);

  function save(patch: Partial<VideoSync>) {
    update((current) => ({ ...current, sync: { ...current.sync, ...patch } }));
  }

  return <AppScreen scroll withDock compactDock
    header={<StudioMediaHeader id={id} title="Sync & preview" subtitle="Line up video with your song" backLabel="Back to camera" onBack={back} />}
    footer={<StudioMediaFooter><PrimaryGlossyButton label="Continue to export" style={styles.fill} onPress={() => {
      pause(); update((current) => ({ ...current, exportKind: 'video' })); router.push(studioRoute(id, 'export'));
    }} /></StudioMediaFooter>}>
    <View style={styles.page}>
      <ButtonSurface accessibilityLabel={`${playing ? 'Pause preview' : 'Play preview'}. Check sync`} onPress={toggle} faceStyle={styles.preview}>
        <VideoView player={player} nativeControls={false} style={StyleSheet.absoluteFill} pointerEvents="none" />
        {!playing && <PlayDisc />}
        <View style={styles.previewInfo} pointerEvents="none">
          <Text style={styles.pill}>{formatDuration(position)} / {formatDuration(duration)}</Text>
          <Text accessibilityLiveRegion="polite" style={styles.pill}>{ms(offset)}</Text>
        </View>
      </ButtonSurface>
      <View style={styles.track}>
        <Text style={creatorText.caption}>Video</Text>
        <TimelineStrip dark progress={duration > 0 ? position / duration : 0} trimFraction={duration > 0 ? displayedTrim / duration : 0} marker={colors.signalCrimson}>
          <View style={styles.film} />
        </TimelineStrip>
      </View>
      <AudioTrack title="Audio" kind="vocal" samples={audioPeaks} duration={duration} position={position}
        height={stripHeight} offset={Math.max(-1, Math.min(1, offset / 1000 / (duration || 1) * 6))} />
      <MatteCard style={styles.sliders}>
        <EffectSlider label="Audio offset" hint="Move the audio earlier (−) or later (+)." min={-500} max={500} step={10}
          value={media.sync.offsetMs} format={ms} onPreview={(value) => setPreview(value === null ? null : { offsetMs: value })}
          onChange={(value) => save({ offsetMs: value })} />
        <EffectSlider label="Trim video start" hint="Cut the moment before you begin." min={0} max={maxTrim} step={0.1}
          value={trim} format={seconds} onPreview={(value) => setPreview(value === null ? null : { trimSeconds: value })}
          onChange={(value) => save({ trimSeconds: value })} />
      </MatteCard>
      <Text style={styles.hint}>Bluetooth earphones and some phones add a small delay. If your lips look early or late, nudge the audio offset until it feels right.</Text>
      {!!extractNotice && <Banner message={extractNotice} />}
      <SecondaryButton
        icon="download"
        label={extracting ? 'Extracting audio…' : 'Extract & download audio from video'}
        disabled={extracting}
        onPress={() => void extractAudioFromVideo()}
      />
    </View>
  </AppScreen>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingHorizontal: spacing.screenX, paddingTop: spacing.xs, paddingBottom: spacing.lg, gap: spacing.md },
  preview: { height: 270, borderRadius: radius.panel, overflow: 'hidden', borderWidth: 1, borderColor: colors.hairlineStrong,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.graphite },
  previewInfo: { position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.md,
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  pill: { ...creatorText.caption, color: colors.porcelain, backgroundColor: colors.obsidian, overflow: 'hidden', borderRadius: radius.pill,
    paddingHorizontal: 10, paddingVertical: spacing.xs, fontVariant: ['tabular-nums'] },
  warning: { color: colors.electricCoral },
  track: { gap: 6 },
  film: { height: stripHeight, flexDirection: 'row', gap: spacing.xxs, backgroundColor: colors.obsidian },
  frame: { flex: 1, backgroundColor: colors.graphiteElevated },
  frameAlt: { backgroundColor: colors.hairlineStrong },
  sliders: { gap: 10, borderRadius: 18 },
  hint: { ...creatorText.caption, paddingHorizontal: spacing.xs, lineHeight: 18 },
});
