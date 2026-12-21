import { memo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { ButtonSurface } from '@/components/ButtonSurface';
import { creatorText } from '@/components/CreatorScreenElements';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { StudioIcon, type StudioIconName } from '@/components/StudioIcon';
import { colors, dims, icon, radius, spacing, typography } from '@/theme/theme';
import type { PublicSong } from '../../shared/catalog';

export function ListeningButton({ label, glyph, onPress, selected, disabled, primary }: {
  label: string; glyph: StudioIconName; onPress: () => void; selected?: boolean; disabled?: boolean; primary?: boolean;
}) {
  const color = primary ? colors.textOnLight : selected ? colors.electricCoral : colors.porcelain;
  return <ButtonSurface accessibilityLabel={label} accessibilityState={{ selected, disabled }} onPress={onPress} disabled={disabled}
    faceStyle={[styles.button, primary && styles.primary, disabled && styles.disabled]}>
    <StudioIcon name={glyph} size={icon.nav} color={color} fill={glyph === 'play' || (glyph === 'heart' && selected) ? color : undefined} />
  </ButtonSurface>;
}

export function ListenerFeature({ song, playing, onPlay, busy, unavailable }: {
  song?: PublicSong; playing: boolean; onPlay: () => void; busy: boolean; unavailable: boolean;
}) {
  return <View style={styles.hero}>
    <Image source={require('../../assets/studio-splash.png')} style={styles.art} resizeMode="contain" accessible={false} />
    <View style={styles.heroCopy}>
      <Text style={styles.kicker}>{song ? 'LATEST RELEASE' : 'SUSHIFYYYY ORIGINALS'}</Text>
      <Text style={creatorText.title} numberOfLines={2}>{song?.title ?? 'Listen'}</Text>
      <Text style={creatorText.detail} numberOfLines={2}>{song?.artist ?? 'Music from independent creators'}</Text>
      {song && <PrimaryGlossyButton compact style={styles.cta} disabled={busy} label={playing ? 'Pause' : 'Play'} icon={playing ? 'pause' : 'play'} onPress={onPlay} />}
      {!song && unavailable && <PrimaryGlossyButton compact style={styles.cta} icon="refresh" label="Retry" onPress={onPlay} />}
    </View>
  </View>;
}

export const ListenerTrack = memo(function ListenerTrack({ song, selected, playing, liked, downloaded, onPlay, onFavorite, onMenu }: {
  song: PublicSong; selected: boolean; playing: boolean; liked: boolean; downloaded?: boolean;
  onPlay: () => void; onFavorite?: () => void; onMenu: () => void;
}) {
  return <View style={[styles.row, selected && styles.active]}>
    <ButtonSurface style={styles.fill} faceStyle={styles.song} onPress={onPlay} accessibilityLabel={(playing ? 'Pause ' : 'Play ') + song.title + ' by ' + song.artist}>
      <View style={styles.disc}>
        <StudioIcon name={playing ? 'pause' : 'play'} size={icon.inline} color={colors.porcelain} fill={playing ? undefined : colors.porcelain} />
      </View>
      <View style={styles.fill}>
        <Text numberOfLines={1} style={[creatorText.cardTitle, selected && styles.current]}>{song.title}</Text>
        <Text numberOfLines={1} style={creatorText.detail}>{song.artist} · {song.format.toUpperCase()}</Text>
      </View>
    </ButtonSurface>
    {downloaded && <StudioIcon name="check" color={colors.electricCoral} size={icon.inline} />}
    {onFavorite && <ListeningButton label={`Favorite ${song.title}`} glyph="heart" selected={liked} onPress={onFavorite} />}
    <ListeningButton label={`Lyrics and options for ${song.title}`} glyph="more" onPress={onMenu} />
  </View>;
});

const styles = StyleSheet.create({
  button: { width: dims.touchTarget, height: dims.touchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  primary: { backgroundColor: colors.porcelain },
  disabled: { opacity: 0.45 },
  hero: { minHeight: dims.timeline.recorderHeight, justifyContent: 'center', backgroundColor: colors.obsidian,
    borderRadius: radius.panel, overflow: 'hidden', borderWidth: 1, borderColor: colors.hairlineStrong },
  heroCopy: { gap: spacing.xs, width: '60%', padding: spacing.lg, alignItems: 'flex-start' },
  kicker: { color: colors.electricCoral, fontSize: typography.size.caption, fontFamily: typography.family.semibold, letterSpacing: 1 },
  art: { position: 'absolute', right: '-7%', width: '57%', height: '112%' },
  cta: { marginTop: spacing.sm },
  fill: { flex: 1, minWidth: 0, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: dims.timeline.trackHeight,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.ashSilver },
  active: { backgroundColor: colors.graphite, borderRadius: radius.input },
  current: { color: colors.electricCoral },
  song: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  disc: { width: dims.touchTarget, height: dims.touchTarget, borderRadius: radius.pill, backgroundColor: colors.graphiteElevated,
    alignItems: 'center', justifyContent: 'center', borderColor: colors.ashSilver, borderWidth: 1 },
});
