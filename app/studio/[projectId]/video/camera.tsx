import { requestRecordingPermissionsAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { getPendingResultAsync, launchCameraAsync, requestCameraPermissionsAsync, VideoExportPreset } from 'expo-image-picker';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { Banner } from '@/components/Banner';
import { creatorText } from '@/components/CreatorScreenElements';
import { MatteCard } from '@/components/MatteCard';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { StudioIcon } from '@/components/StudioIcon';
import { StudioMediaFooter, StudioMediaHeader } from '@/components/StudioMediaShell';
import { useStudioBack, useStudioMedia } from '@/hooks/useStudioMedia';
import { studioRoute } from '@/navigation/studioRoutes';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { defaultSync, type ProjectMedia } from '@/services/projectMedia';
import { mediaFile } from '@/services/waveFile';
import { formatDuration } from '@/store/creatorStudio';
import { colors, icon, spacing } from '@/theme/theme';

export default function CameraRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const { project, media, update } = useStudioMedia(projectId);
  const { access } = useCreatorAccess();
  if (access.state !== 'approved') return null;
  if (!project) return <Redirect href="/(tabs)/projects" />;
  if (project.dur <= 0) return <Redirect href={studioRoute(projectId, 'record')} />;
  if (!access.features.video) return <Redirect href={studioRoute(projectId, 'export')} />;
  return <CameraScreen key={projectId} id={projectId} owner={access.creator.id} media={media} update={update} />;
}

function CameraScreen({ id, owner, media, update }: {
  id: string; owner: string; media: ProjectMedia; update: (fn: (value: ProjectMedia) => ProjectMedia) => boolean;
}) {
  const router = useRouter();
  const { commitLocalMutation } = useCreatorAccess();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const pending = useRef<number | null>(null);
  const revision = useRef(0);
  const back = useCallback(() => router.dismissTo(studioRoute(id, 'video')), [id, router]);
  useStudioBack(back);
  useFocusEffect(useCallback(() => () => {
    ++revision.current;
    pending.current = null;
    setBusy(false);
  }, []));

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const intentFile = new File(Paths.cache, 'sushifyyyy-pending-camera.json');
    if (!intentFile.exists) return;
    void (async () => {
      try {
        const raw = await intentFile.text();
        const savedIntent = JSON.parse(raw) as { projectId?: string; owner?: string };
        intentFile.delete();
        if (savedIntent.projectId !== id || savedIntent.owner !== owner) return;
        const pendingResult = await getPendingResultAsync();
        if (!pendingResult || !('canceled' in pendingResult) || pendingResult.canceled || !pendingResult.assets?.length) return;
        const asset = pendingResult.assets[0];
        if (!asset || (asset.type && asset.type !== 'video')) return;
        const candidate = asset.fileName ?? asset.uri.split('?')[0];
        const extension = /\.mov$/i.test(candidate) || asset.mimeType === 'video/quicktime' ? 'mov' : 'mp4';
        const duration = typeof asset.duration === 'number' && asset.duration > 0 ? asset.duration / 1000 : 0;
        const dest = mediaFile(owner, 'videos', `video-${Date.now()}-recovered.${extension}`);
        await new File(asset.uri).copy(dest);
        commitLocalMutation(() =>
          update((current) => ({ ...current, video: { uri: dest.uri, duration, facing: 'system' }, sync: defaultSync })),
        );
      } catch {
        // Ignore stale or unreadable pending camera recovery metadata.
      }
    })();
  }, [commitLocalMutation, id, owner, update]);

  async function capture() {
    if (pending.current !== null) return;
    const attempt = ++revision.current;
    pending.current = attempt;
    setBusy(true);
    setError('');
    setBlocked(false);
    let file: File | undefined;
    let attached = false;
    const intentFile = new File(Paths.cache, 'sushifyyyy-pending-camera.json');
    try {
      const camera = await requestCameraPermissionsAsync();
      if (revision.current !== attempt) return;
      const permission = camera.granted && Platform.OS === 'ios' ? await requestRecordingPermissionsAsync() : camera;
      if (revision.current !== attempt) return;
      if (!permission.granted) {
        setBlocked(!permission.canAskAgain);
        setError(camera.granted ? 'Allow microphone access to record video with sound.' : 'Allow camera access to record a performance video.');
        return;
      }
      if (Platform.OS === 'android') {
        intentFile.create({ overwrite: true });
        intentFile.write(JSON.stringify({ projectId: id, owner }));
      }
      const capture = await launchCameraAsync({
        mediaTypes: ['videos'],
        allowsEditing: false,
        videoExportPreset: VideoExportPreset.Passthrough,
      });
      if (intentFile.exists) intentFile.delete();
      if (capture.canceled || revision.current !== attempt) return;
      const asset = capture.assets[0];
      if (!asset || (asset.type && asset.type !== 'video')) throw new Error('The camera did not return a video.');
      const candidate = asset.fileName ?? asset.uri.split('?')[0];
      const extension = /\.mov$/i.test(candidate) || asset.mimeType === 'video/quicktime' ? 'mov' : 'mp4';
      const duration = typeof asset.duration === 'number' && asset.duration > 0 ? asset.duration / 1000 : 0;
      file = mediaFile(owner, 'videos', `video-${Date.now()}-${attempt}.${extension}`);
      await new File(asset.uri).copy(file);
      const uri = file.uri;
      if (revision.current !== attempt) return;
      attached = commitLocalMutation(() =>
        update((current) => ({ ...current, video: { uri, duration, facing: 'system' }, sync: defaultSync })),
      );
      if (!attached) setError('Could not save the video to this project. Check available storage and try again.');
    } catch {
      if (revision.current === attempt) setError('Could not save the camera recording. Check available storage and try again.');
    } finally {
      try { if (!attached && file?.exists) file.delete(); } catch { /* A partial copy remains in the app sandbox. */ }
      if (pending.current === attempt) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return <AppScreen scroll withDock compactDock
    header={<StudioMediaHeader id={id} title="Performance camera" onBack={back} />}
    footer={<StudioMediaFooter><PrimaryGlossyButton label={media.video ? 'Continue to preview' : 'Open phone camera'}
      style={styles.fill} disabled={busy} loading={busy} onPress={() => {
        if (media.video) router.push(studioRoute(id, 'video/sync'));
        else void capture();
      }} /></StudioMediaFooter>}>
    <View style={styles.page}>
      <MatteCard style={styles.camera}>
        <StudioIcon name="video" size={icon.hero} color={colors.porcelain} />
        <Text accessibilityRole="header" style={creatorText.section}>{media.video ? 'Video saved on this phone' : 'Record with your phone camera'}</Text>
        <Text style={[creatorText.detail, styles.copy]}>{media.video
          ? media.video.duration ? `Recorded video · ${formatDuration(media.video.duration)}` : 'Open the preview to load video details.'
          : 'Use the camera controls available on your phone. Sushifyyyy opens the camera and saves the recording you choose to keep.'}</Text>
      </MatteCard>
      {error && <Banner message={error} />}
      {blocked && <SecondaryButton label="Open phone settings" onPress={() => { void Linking.openSettings(); }} />}
      {media.video && <SecondaryButton label="Record another video" disabled={busy} onPress={() => { void capture(); }} />}
      <SecondaryButton label="Continue without video" disabled={busy} onPress={() => {
        update((current) => ({ ...current, exportKind: 'audio' }));
        router.dismissTo(studioRoute(id, 'export'));
      }} />
    </View>
  </AppScreen>;
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.screenX, paddingTop: spacing.lg, gap: spacing.md },
  camera: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xxxl },
  copy: { textAlign: 'center' },
  fill: { flex: 1 },
});
