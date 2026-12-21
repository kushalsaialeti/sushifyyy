import { StyleSheet, Text, View } from 'react-native';

import { creatorText } from '@/components/CreatorScreenElements';
import { ListeningButton } from '@/components/ListenerControls';
import { MatteCard } from '@/components/MatteCard';
import { SecondaryButton } from '@/components/SecondaryButton';
import type { useDownloads } from '@/hooks/useDownloads';
import { colors, dims, spacing } from '@/theme/theme';
import type { ListenerPlaylist } from '../../shared/catalog';

type Library = ReturnType<typeof useDownloads>;

export function DownloadProgress({ library }: { library: Library }) {
  const { transfer, message, cancel } = library;
  if (!transfer) return message ? <Text accessibilityLiveRegion="polite" style={creatorText.detail}>{message}</Text> : null;
  const { percent, index, total, title, waiting } = transfer;
  return <MatteCard style={styles.stack}>
    <View style={styles.row}>
      <View style={styles.fill}>
        <Text numberOfLines={1} style={creatorText.cardTitle}>{title}</Text>
        <Text style={creatorText.detail}>{waiting ? 'Waiting to retry…' : `Downloading ${index} of ${total} · ${percent}%`}</Text>
      </View>
      <ListeningButton label="Cancel download" glyph="close" onPress={cancel} />
    </View>
    <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: total * 100, now: (index - 1) * 100 + percent }}>
      <View style={[styles.fillBar, { width: `${((index - 1) * 100 + percent) / total}%` }]} />
    </View>
  </MatteCard>;
}

export function DownloadSummary({ library, group, browse, clear, retry }: {
  library: Library; group?: ListenerPlaylist; browse: () => void; clear: () => void; retry: () => void;
}) {
  const ids = group?.songs;
  const tracks = ids ? ids.flatMap(id => library.byId.get(id) ?? []) : library.songs;
  const size = tracks.reduce((sum, song) => sum + song.bytes, 0);
  const count = ids ? `${tracks.length} of ${ids.length}` : String(tracks.length);
  return <MatteCard style={styles.stack}>
    <View style={styles.row}>
      <View style={styles.fill}>
        <Text style={creatorText.section} accessibilityRole="header" numberOfLines={2}>{group?.name ?? 'Downloads'}</Text>
        <Text style={creatorText.detail}>{count} {tracks.length === 1 && !group ? 'song' : 'songs'} · {(size / 1048576).toFixed(1)} MiB</Text>
      </View>
      {(!!library.songs.length || !!library.playlists.length) && <ListeningButton glyph="trash"
        label={group ? 'Remove downloaded playlist' : 'Remove all downloads'} disabled={!!library.transfer} onPress={clear} />}
    </View>
    <Text style={creatorText.detail}>Original audio and available lyrics on this device</Text>
    {!!library.playlists.length && <SecondaryButton icon="playlist" label={group ? 'Switch downloads' : 'Downloaded playlists'} onPress={browse} />}
    {group && tracks.length < group.songs.length && <SecondaryButton icon="download" label="Download missing songs" disabled={!!library.transfer} onPress={retry} />}
  </MatteCard>;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fill: { flex: 1, minWidth: 0 },
  track: { height: dims.slider.trackHeight, backgroundColor: colors.ashSilver },
  fillBar: { height: '100%', backgroundColor: colors.signalCrimson },
});
