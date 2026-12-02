import { nativeAudioRoute } from '@/hooks/useAudioRoute';
import { File } from 'expo-file-system';
import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics';
import { Redirect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { AppScreen } from '@/components/AppScreen';
import { creatorText } from '@/components/CreatorScreenElements';
import { ExportForm } from '@/components/ExportForm';
import { ExportProgress } from '@/components/ExportProgress';
import { GlossFill } from '@/components/GlossFill';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { StudioMediaFooter, StudioMediaHeader } from '@/components/StudioMediaShell';
import { StudioIcon } from '@/components/StudioIcon';
import { useStatusToast } from '@/components/StatusToast';
import { useSaveToFiles } from '@/hooks/useSaveToFiles';
import { useStudioBack, useStudioMedia } from '@/hooks/useStudioMedia';
import { studioRoute } from '@/navigation/studioRoutes';
import { describeExport, exportBaseName, type ExportRequest } from '@/services/Exporter';
import { createExporter } from '@/services/LocalExporter';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { stepBack, type ExportSettings, type ProjectMedia } from '@/services/projectMedia';
import { defaultVocalEffects, trimFor } from '@/services/vocalEditor';
import { type Project, useCreatorStudio } from '@/store/creatorStudio';
import { useMotionPreference } from '@/theme/MotionProvider';
import { colors, motion, radius, spacing, typography } from '@/theme/theme';

const enterBadge = ZoomIn.duration(motion.successPop.duration).withInitialValues({ transform: [{ scale: motion.successPop.fromScale }] });

export default function ExportRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const { project, media, update } = useStudioMedia(projectId);
  const { access } = useCreatorAccess();
  if (access.state !== 'approved') return null;
  if (!project) return <Redirect href="/(tabs)/projects" />;
  if (project.dur <= 0) return <Redirect href={studioRoute(projectId, 'record')} />;
  return <ExportScreen key={projectId} project={project} media={media} owner={access.creator.id} canVideo={!!access.features.video} canWav={!!access.features.wav} studioQuality={!!access.features.studio} canKaraoke={!!access.features.karaoke} canNoise={!!access.features.noise} canStrong={!!access.features.strong} update={update} />;
}

function ExportScreen({ project, media, update, owner, canVideo, canWav, studioQuality, canKaraoke, canNoise, canStrong }: {
  owner: string; canVideo: boolean; canWav: boolean; studioQuality: boolean; canKaraoke: boolean; canNoise: boolean; canStrong: boolean;
  project: Project; media: ProjectMedia; update: (update: (current: ProjectMedia) => ProjectMedia) => boolean;
}) {
  const { id, name, dur } = project;
  const router = useRouter();
  const toast = useStatusToast();
  const saveToFiles = useSaveToFiles();
  const { commitLocalMutation } = useCreatorAccess();
  const { reduceMotion } = useMotionPreference();
  const preferences = useCreatorStudio((state) => state.preferences);
  const history = useCreatorStudio((state) => state.editorHistories[id]);
  const beginExport = useCreatorStudio((state) => state.beginExport);
  const releaseExport = useCreatorStudio((state) => state.releaseExport);
  const completeExport = useCreatorStudio((state) => state.completeExport);
  const [exporter] = useState(createExporter);
  const take = useCreatorStudio((state) => state.takes[id]);
  const activeJob = useRef<string | null>(null);
  const snapshot = useSyncExternalStore(exporter.subscribe, exporter.getSnapshot);
  const running = snapshot.state === 'running';
  const form = snapshot.state === 'form';

  const initialSettings: ExportSettings = { name, format: 'wav', quality: 'high', resolution: '1080', location: 'On this phone' };
  const saved = media.exportSettings ?? initialSettings;
  const settings: ExportSettings = { ...saved, format: (!canWav || saved.format === 'm4a') && nativeAudioRoute?.encodeM4a ? 'm4a' : 'wav', location: 'On this phone', quality: saved.quality === 'studio' && !studioQuality ? 'high' : saved.quality };
  const kind = canVideo && media.video ? media.exportKind : 'audio';
  const source = kind === 'video' ? media.video?.uri : take?.uri;
  const committed = history?.snapshots[history.index] ?? defaultVocalEffects;
  const effects = { ...committed, noise: !canNoise ? 'natural' as const : !canStrong && committed.noise === 'strong' ? 'clean' as const : committed.noise };
  const trim = trimFor(effects, dur);
  const duration = kind === 'video' ? media.video?.duration ?? 0 : trim.end - trim.start;
  const size = source ? new File(source).size : 0;
  const extension = source?.toLowerCase().endsWith('.mov') ? 'mov' as const : 'mp4' as const;
  const format = extension === 'mov' ? 'MOV' as const : 'MP4' as const;
  const mixedVideo = !!(take?.uri && nativeAudioRoute?.muxVideoWithAudio);
  const description = kind === 'video' ? { extension: mixedVideo ? 'mp4' as const : extension, format: mixedVideo ? 'MP4' as const : format, formatDetails: mixedVideo ? 'MP4 · Studio mix' : `${format} · Original camera audio`, estimatedSize: (size / 1048576).toFixed(1) + ' MB' } : describeExport(kind, settings, duration);

  useEffect(() => () => {
    exporter.dispose();
    if (activeJob.current) {
      releaseExport(activeJob.current);
      activeJob.current = null;
    }
  }, [exporter, releaseExport]);

  const back = useCallback(() => {
    const previous = canVideo ? stepBack('export', media) : canKaraoke && media.karaoke ? 'karaoke' : 'enhance';
    if (exporter.getSnapshot().state !== 'running') router.dismissTo(studioRoute(id, previous));
  }, [canKaraoke, canVideo, exporter, id, media, router]);
  useStudioBack(back);
  usePreventRemove(running, () => toast('Wait for the export to finish', 'warn'));

  function start() {
    if (!source || (kind === 'audio' && settings.format === 'wav' && !canWav)) return;
    const jobId = beginExport(id);
    if (!jobId) return;
    activeJob.current = jobId;
    Keyboard.dismiss();
    if (preferences.haptics) void impactAsync(ImpactFeedbackStyle.Light).catch(() => undefined);
    const request: ExportRequest = {
      id: jobId, projectId: id, kind, duration, description, settings: { ...settings, name: exportBaseName(settings.name, name) },
      owner, source, vocalSource: take?.uri, videoSync: media.sync, effects,
      karaoke: canKaraoke && media.includeKaraoke && media.karaoke ? { uri: media.karaoke.localUri, mix: media.mix } : undefined,
    };
    const started = exporter.start(request, (settlement) => {
      if (settlement.state === 'complete') {
        if (!commitLocalMutation(() => completeExport(settlement.request, settlement.result))) {
          throw new Error('Could not save the export to your studio. Check available storage and try again.');
        }
      }
      else releaseExport(settlement.request.id);
      activeJob.current = null;
    });
    if (!started) {
      releaseExport(jobId);
      activeJob.current = null;
    }
  }

  return <AppScreen scroll withDock compactDock keyboardAvoiding scrollContentStyle={styles.scroll}
    header={<StudioMediaHeader id={id} title="Export" step="export" onBack={back} locked={running} />}
    footer={form && <StudioMediaFooter><PrimaryGlossyButton label={kind === 'video' ? (mixedVideo ? 'Export mixed video' : 'Save original video') : 'Export audio'} style={styles.fill} disabled={!source || (kind === 'audio' && settings.format === 'wav' && !canWav)} onPress={start} /></StudioMediaFooter>}>
    {form && <ExportForm settings={settings} kind={kind} showVideo={canVideo} hasVideo={canVideo && !!media.video} allowWav={canWav} studioQuality={studioQuality} duration={duration} description={description}
      onSettings={(patch) => update((current) => ({ ...current, exportSettings: { ...(current.exportSettings ?? initialSettings), ...patch } }))}
      onKind={(value) => update((current) => value === 'video' && !current.video ? current : { ...current, exportKind: value })} />}
    {snapshot.state === 'running' && <ExportProgress progress={snapshot.progress} phase={snapshot.phase} cancellable={snapshot.phase !== 'saving'}
      detail={`${snapshot.request.settings.name}.${snapshot.request.description.extension} · ${snapshot.request.description.estimatedSize}`}
      onCancel={() => { if (exporter.cancel()) toast('Cancelling export�', 'warn'); }} />}
    {snapshot.state === 'complete' && <View style={styles.result}>
      <Animated.View entering={reduceMotion ? undefined : enterBadge} style={styles.successBadge} aria-hidden>
        <GlossFill /><StudioIcon name="check" size={38} strokeWidth={2.4} color={colors.textOnLight} />
      </Animated.View>
      <Text accessibilityRole="header" style={styles.title}>Export complete</Text>
      <Text accessibilityLiveRegion="polite" style={styles.copy}>{snapshot.request.settings.name}.{snapshot.request.description.extension} was saved in Sushifyyyy.</Text>
      <PrimaryGlossyButton label="View in Exports" style={styles.primaryResult} onPress={() => router.dismissTo('/(tabs)/exports')} />
      <SecondaryButton label="Save to Files" style={styles.fullWidth} onPress={() => {
        void saveToFiles(snapshot.result.uri, snapshot.request.settings.name, snapshot.request.description.extension);
      }} />
      <SecondaryButton label="Back to Home" style={styles.fullWidth} onPress={() => router.dismissTo('/(tabs)/home')} />
    </View>}
    {snapshot.state === 'failed' && <View style={styles.result}>
      <Animated.View entering={reduceMotion ? undefined : enterBadge} style={styles.failureBadge} aria-hidden>
        <StudioIcon name="alert" size={36} color={colors.electricCoral} />
      </Animated.View>
      <Text accessibilityRole="header" style={styles.title}>{"Export didn't finish"}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.copy}>{snapshot.reason}</Text>
      <PrimaryGlossyButton label="Try again" style={styles.primaryResult} onPress={start} />
      <SecondaryButton label="Change settings" style={styles.fullWidth} onPress={() => exporter.reset()} />
    </View>}
  </AppScreen>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1 },
  fill: { flex: 1 },
  result: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xxl },
  successBadge: { width: 84, height: 84, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.porcelain,
    alignItems: 'center', justifyContent: 'center' },
  failureBadge: { width: 84, height: 84, borderRadius: radius.pill, borderColor: colors.ashSilver, borderWidth: 1,
    backgroundColor: colors.graphiteElevated, alignItems: 'center', justifyContent: 'center' },
  title: { ...creatorText.title, fontSize: 26, textAlign: 'center' },
  copy: { ...creatorText.detail, fontSize: typography.size.bodySmall, lineHeight: typography.size.bodySmall * typography.lineHeight.body,
    maxWidth: 300, textAlign: 'center' },
  fullWidth: { alignSelf: 'stretch' },
  primaryResult: { alignSelf: 'stretch', marginTop: spacing.sm },
});
