import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { CreatorIconButton, creatorText } from '@/components/CreatorScreenElements';
import { MatteCard } from '@/components/MatteCard';
import { useStatusToast } from '@/components/StatusToast';
import { useSaveToFiles } from '@/hooks/useSaveToFiles';
import type { AudioTake } from '@/services/AudioEngine';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { formatDuration, useCreatorStudio } from '@/store/creatorStudio';
import { spacing } from '@/theme/theme';

export function VoiceTakePanel({ projectId, name, take, onConfirming, onDeleted }: {
  projectId: string; name: string; take: AudioTake; onConfirming?: () => void; onDeleted?: () => void;
}) {
  const [selectedUri, setSelectedUri] = useState<string>();
  const deleteTake = useCreatorStudio((state) => state.deleteTake);
  const exporting = useCreatorStudio((state) => state.activeExport?.projectId === projectId);
  const toast = useStatusToast();
  const saveToFiles = useSaveToFiles();
  const { commitLocalMutation } = useCreatorAccess();
  function confirm() {
    if (!selectedUri) return;
    setSelectedUri(undefined);
    if (commitLocalMutation(() => deleteTake(projectId, selectedUri))) {
      toast('Voice take removed');
      onDeleted?.();
    } else toast('Could not remove the take. Check storage and try again.', 'warn');
  }
  return <MatteCard style={styles.panel}>
    <View style={styles.details}>
      <Text accessibilityRole="header" style={creatorText.cardTitle}>Voice take</Text>
      <Text style={creatorText.caption}>{formatDuration(take.duration)} · {(take.sampleRate / 1000).toLocaleString()} kHz</Text>
    </View>
    <CreatorIconButton label="Save voice take to Files" glyph="share" onPress={() => {
      onConfirming?.();
      void saveToFiles(take.uri, name, 'wav');
    }} />
    {!exporting && <CreatorIconButton label="Delete voice take" glyph="trash" onPress={() => {
      onConfirming?.();
      setSelectedUri(take.uri);
    }} />}
    <ConfirmationDialog visible={!!selectedUri} title="Delete this voice take?"
      body="This removes the recording and its vocal edits from this project. The project, karaoke track, video and previous exports stay on this phone."
      confirmLabel="Delete take" destructive onCancel={() => setSelectedUri(undefined)} onConfirm={confirm} />
  </MatteCard>;
}

const styles = StyleSheet.create({
  panel: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  details: { flex: 1, gap: spacing.xs },
});
