import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { File } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { BottomSheet } from '@/components/BottomSheet';
import { CreatorActionRow, creatorText, ScreenTitle } from '@/components/CreatorScreenElements';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { ExportCard } from '@/components/ExportCard';
import { useStatusToast } from '@/components/StatusToast';
import { useSaveToFiles } from '@/hooks/useSaveToFiles';
import { formatDuration, type StudioExport, useCreatorStudio } from '@/store/creatorStudio';
import { colors, spacing, typography } from '@/theme/theme';

export default function ExportsRoute() {
  const exports = useCreatorStudio((state) => state.exports);
  const { commitLocalMutation } = useCreatorAccess();
  const toast = useStatusToast();
  const saveToFiles = useSaveToFiles();
  const [preview, setPreview] = useState<StudioExport | null>(null);
  const [info, setInfo] = useState<StudioExport | null>(null);
  const playingVideo = preview && (preview.fmtShort === 'MP4' || preview.fmtShort === 'MOV');
  const audio = useAudioPlayer(playingVideo ? null : preview?.result.uri ?? null, { updateInterval: 100 });
  const playback = useAudioPlayerStatus(audio);
  useFocusEffect(useCallback(() => () => { setPreview(null); setInfo(null); }, []));
  useEffect(() => { if (preview && !playingVideo && playback.isLoaded) audio.play(); }, [audio, playback.isLoaded, playingVideo, preview]);
  useEffect(() => {
    const subscription = audio.addListener('playbackStatusUpdate', (status) => {
      if (status.error) toast('Could not play this export.', 'warn');
      if (status.didJustFinish || status.error) setPreview(null);
    });
    return () => subscription.remove();
  }, [audio, toast]);
  function play(item: StudioExport) {
    if (!new File(item.result.uri).size) {
      toast('This export is missing or empty. Export the project again.', 'warn');
      return;
    }
    audio.pause();
    setPreview((current) => current?.id === item.id ? null : item);
  }
  function share(item: StudioExport) {
    setInfo(null);
    void shareAsync(item.result.uri).catch(() => toast('Could not share this file.', 'warn'));
  }

  const infoRows = info ? [
    ['Format', info.fmt], ['Length', formatDuration(info.dur)], ['Size', info.size],
    ['Exported', info.date], ['Location', info.loc],
  ] : [];

  return <AppScreen scroll withDock>
    <View style={styles.page}>
      <ScreenTitle title="Exports" description="Finished files saved to your phone" />
      {exports.map((item) => <ExportCard key={item.id} export={item} playing={preview?.id === item.id}
        position={preview?.id === item.id ? playback.currentTime : 0} onToggle={() => play(item)} onInfo={() => setInfo(item)} onShare={() => share(item)} />)}
      {exports.length === 0 && <Text style={styles.empty}>{"No exports yet. Finish a recording and export it — it'll show up here."}</Text>}
    </View>
    {playingVideo && <BottomSheet visible title={preview.name} onClose={() => setPreview(null)}><ExportVideo uri={preview.result.uri} /></BottomSheet>}
    <BottomSheet visible={info !== null} title={info?.name ?? ''} onClose={() => setInfo(null)}>
      {infoRows.map(([label, value]) => <View key={label} style={styles.infoRow}>
        <Text style={styles.infoLabel}>{label}</Text><Text style={styles.infoValue}>{value}</Text>
      </View>)}
      {info && <CreatorActionRow label="Save to Files" glyph="share" onPress={() => {
        setInfo(null);
        const extension = info.fmtShort === 'MP4' ? 'mp4' : info.fmtShort === 'MOV' ? 'mov' : info.fmtShort === 'M4A' ? 'm4a' : 'wav';
        void saveToFiles(info.result.uri, info.name, extension);
      }} />}
      {info && <CreatorActionRow label="Share file" glyph="share" onPress={() => share(info)} />}
      {info && <CreatorActionRow label="Delete studio export" glyph="trash" onPress={() => {
        const selected = info;
        Alert.alert('Delete studio export?', 'Copies saved to Files or sent to someone else stay with their owner.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => {
            if (preview?.id === selected.id) { audio.pause(); setPreview(null); }
            const ok = commitLocalMutation(() => {
              const current = useCreatorStudio.getState().exports;
              if (!current.some((item) => item.id === selected.id)) return false;
              useCreatorStudio.setState({ exports: current.filter((item) => item.id !== selected.id) });
              return true;
            });
            setInfo(null);
            toast(ok ? 'Studio export deleted' : 'Could not delete export', ok ? undefined : 'warn');
          } },
        ]);
      }} />}
    </BottomSheet>
  </AppScreen>;
}

function ExportVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (player) => player.play());
  return <VideoView player={player} style={styles.video} />;
}

const styles = StyleSheet.create({
  video: { height: 260 },
  page: { paddingHorizontal: spacing.screenX, paddingTop: spacing.screenTop, gap: 14 },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md,
    paddingHorizontal: spacing.xs, paddingVertical: spacing.md, borderBottomWidth: 1, borderColor: colors.graphiteElevated },
  infoLabel: { ...creatorText.detail, fontSize: typography.size.bodySmall },
  infoValue: { ...creatorText.body, fontSize: typography.size.bodySmall, flexShrink: 1, textAlign: 'right' },
  empty: { ...creatorText.detail, fontSize: typography.size.bodySmall, textAlign: 'center', paddingVertical: spacing.xxxl, paddingHorizontal: spacing.xl },
});
