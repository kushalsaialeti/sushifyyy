import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ButtonSurface } from '@/components/ButtonSurface';
import { StudioIcon } from '@/components/StudioIcon';
import { downloadVideoAudio } from '@/services/cloudinaryVideos';
import { colors, icon, radius, spacing, typography } from '@/theme/theme';
import type { PublicVideo } from '../../shared/videos';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const REEL_VIEWABILITY = { itemVisiblePercentThreshold: 75 };

function ReelItem({
  video,
  active,
  height,
  onLike,
  onSave,
  onNotice,
}: {
  video: PublicVideo;
  active: boolean;
  height: number;
  onLike: (video: PublicVideo) => void;
  onSave: (video: PublicVideo) => void;
  onNotice: (message: string) => void;
}) {
  const [extracting, setExtracting] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  // Prefer adaptive HLS (.m3u8) for smooth YouTube-style bit-by-bit streaming
  const player = useVideoPlayer(video.hls_url || video.mp4_url, (instance) => {
    instance.loop = true;
    instance.bufferOptions = {
      preferredForwardBufferDuration: 10,
      minBufferForPlayback: 1.5,
    };
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  useEffect(() => {
    if (active && !userPaused) {
      player.play();
    } else {
      player.pause();
    }
  }, [active, player, userPaused]);

  function togglePlay() {
    setUserPaused((prev) => {
      const next = !prev;
      if (next) player.pause();
      else player.play();
      return next;
    });
  }

  async function extractAudio() {
    if (extracting) return;
    setExtracting(true);
    try {
      await downloadVideoAudio(video);
      onNotice('Extracted MP3 ready to save.');
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Could not extract audio.');
    } finally {
      setExtracting(false);
    }
  }

  return (
    <View style={[styles.reel, { height }]}>
      <Pressable onPress={togglePlay} style={StyleSheet.absoluteFill} accessibilityLabel={`Play or pause ${video.title}`}>
        <VideoView
          player={player}
          nativeControls={false}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
        />
      </Pressable>

      {status === 'loading' && active && (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <ActivityIndicator size="large" color={colors.porcelain} />
        </View>
      )}

      {userPaused && (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <View style={styles.pausedBadge}>
            <StudioIcon name="play" size={32} color={colors.porcelain} fill={colors.porcelain} />
          </View>
        </View>
      )}

      {/* Right-side vertical Reels action bar */}
      <View style={styles.actions}>
        <ButtonSurface
          accessibilityLabel={video.liked ? 'Unlike video' : 'Like video'}
          onPress={() => onLike(video)}
          faceStyle={styles.actionBtn}
        >
          <StudioIcon
            name="heart"
            size={icon.nav}
            color={video.liked ? colors.signalCrimson : colors.porcelain}
            fill={video.liked ? colors.signalCrimson : 'none'}
          />
          <Text style={styles.actionCount}>{video.likes_count}</Text>
        </ButtonSurface>

        <ButtonSurface
          accessibilityLabel={video.saved ? 'Unsave video' : 'Save video'}
          onPress={() => onSave(video)}
          faceStyle={styles.actionBtn}
        >
          <StudioIcon
            name="bookmark"
            size={icon.nav}
            color={video.saved ? colors.electricCoral : colors.porcelain}
            fill={video.saved ? colors.electricCoral : 'none'}
          />
          <Text style={styles.actionCount}>{video.saves_count}</Text>
        </ButtonSurface>

        <ButtonSurface
          accessibilityLabel="Extract and download audio from video"
          disabled={extracting}
          onPress={() => void extractAudio()}
          faceStyle={styles.actionBtn}
        >
          {extracting ? (
            <ActivityIndicator size="small" color={colors.porcelain} />
          ) : (
            <StudioIcon name="download" size={icon.nav} color={colors.porcelain} />
          )}
          <Text style={styles.actionCount}>MP3</Text>
        </ButtonSurface>
      </View>

      {/* Bottom-left metadata overlay */}
      <View pointerEvents="none" style={styles.meta}>
        <Text style={styles.artist}>@{video.artist}</Text>
        <Text style={styles.title} numberOfLines={2}>{video.title}</Text>
        {video.caption ? <Text style={styles.caption} numberOfLines={2}>{video.caption}</Text> : null}
        <View style={styles.streamBadge}>
          <Text style={styles.streamBadgeText}>HLS · {(video.bytes / (1024 * 1024)).toFixed(1)} MB source</Text>
        </View>
      </View>
    </View>
  );
}

export function VideoReelsFeed({
  videos,
  loading,
  savedOnly,
  onToggleSavedOnly,
  onLike,
  onSave,
  onNotice,
  onRefresh,
}: {
  videos: PublicVideo[];
  loading: boolean;
  savedOnly: boolean;
  onToggleSavedOnly: () => void;
  onLike: (video: PublicVideo) => void;
  onSave: (video: PublicVideo) => void;
  onNotice: (message: string) => void;
  onRefresh: () => void;
}) {
  const [viewportHeight, setViewportHeight] = useState(Math.max(420, SCREEN_HEIGHT - 190));
  const [activeId, setActiveId] = useState<string | undefined>(videos[0]?.id);
  const currentActiveId = activeId && videos.some((v) => v.id === activeId) ? activeId : videos[0]?.id;

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { item: PublicVideo }[] }) => {
    const first = viewableItems[0]?.item;
    if (first?.id) setActiveId(first.id);
  }, []);

  return (
    <View
      style={styles.wrapper}
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 200 && Math.abs(h - viewportHeight) > 4) setViewportHeight(h);
      }}
    >
      <View style={styles.filterBar}>
        <Pressable
          onPress={onToggleSavedOnly}
          style={[styles.filterPill, savedOnly && styles.filterPillActive]}
        >
          <StudioIcon
            name="bookmark"
            size={14}
            color={savedOnly ? colors.textOnLight : colors.porcelain}
            fill={savedOnly ? colors.textOnLight : 'none'}
          />
          <Text style={[styles.filterText, savedOnly && styles.filterTextActive]}>
            {savedOnly ? 'Saved Videos' : 'All Videos'}
          </Text>
        </Pressable>
      </View>

      {loading && !videos.length ? (
        <View style={styles.empty}>
          <ActivityIndicator size="large" color={colors.porcelain} />
          <Text style={styles.emptyText}>Loading videos…</Text>
        </View>
      ) : !videos.length ? (
        <View style={styles.empty}>
          <StudioIcon name="video" size={40} color={colors.mutedSilver} />
          <Text style={styles.emptyText}>
            {savedOnly ? 'No saved videos yet.' : 'No videos published yet.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={videos}
          keyExtractor={(item) => item.id}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          snapToInterval={viewportHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          refreshing={loading}
          onRefresh={onRefresh}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          removeClippedSubviews
          viewabilityConfig={REEL_VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          renderItem={({ item }) => (
            <ReelItem
              video={item}
              active={item.id === currentActiveId}
              height={viewportHeight}
              onLike={onLike}
              onSave={onSave}
              onNotice={onNotice}
            />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { flex: 1, backgroundColor: colors.obsidian },
  filterBar: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.screenX,
    zIndex: 10,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(8,9,11,0.72)',
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
  },
  filterPillActive: { backgroundColor: colors.porcelain, borderColor: colors.porcelain },
  filterText: { fontFamily: typography.family.semibold, fontSize: 12, color: colors.porcelain },
  filterTextActive: { color: colors.textOnLight },
  reel: { width: '100%', backgroundColor: colors.obsidian, justifyContent: 'flex-end' },
  centerOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pausedBadge: {
    width: 68,
    height: 68,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(8,9,11,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    position: 'absolute',
    right: spacing.md,
    bottom: 92,
    gap: spacing.lg,
    alignItems: 'center',
  },
  actionBtn: {
    width: 52,
    minHeight: 52,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(8,9,11,0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
  },
  actionCount: { fontFamily: typography.family.semibold, fontSize: 11, color: colors.porcelain },
  meta: {
    paddingHorizontal: spacing.screenX,
    paddingBottom: 28,
    paddingRight: 84,
    gap: 4,
    backgroundColor: 'rgba(8,9,11,0.42)',
    paddingTop: spacing.md,
  },
  artist: { fontFamily: typography.family.bold, fontSize: typography.size.body, color: colors.porcelain },
  title: { fontFamily: typography.family.semibold, fontSize: typography.size.bodySmall, color: colors.porcelain },
  caption: { fontFamily: typography.family.regular, fontSize: typography.size.caption, color: colors.mutedSilver },
  streamBadge: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(239,51,73,0.22)',
    borderWidth: 1,
    borderColor: colors.signalCrimson,
  },
  streamBadgeText: { fontFamily: typography.family.medium, fontSize: 10, color: colors.porcelain },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  emptyText: { fontFamily: typography.family.medium, fontSize: typography.size.bodySmall, color: colors.mutedSilver },
});
