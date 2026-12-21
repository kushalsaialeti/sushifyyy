import type { Session } from '@supabase/supabase-js';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { Banner } from '@/components/Banner';
import { BottomSheet } from '@/components/BottomSheet';
import { DownloadProgress, DownloadSummary } from '@/components/DownloadControls';
import { ListenerFeature, ListenerTrack, ListeningButton } from '@/components/ListenerControls';
import { SegmentedControl } from '@/components/SegmentedControl';
import { creatorInputColors, creatorText, CreatorActionRow } from '@/components/CreatorScreenElements';
import { MatteCard } from '@/components/MatteCard';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { StudioIcon } from '@/components/StudioIcon';
import { useCatalogPlayer } from '@/hooks/useCatalogPlayer';
import { useDownloads } from '@/hooks/useDownloads';
import { VideoReelsFeed } from '@/components/VideoReelsFeed';
import { videoCall } from '@/services/cloudinaryVideos';
import { googleLogin } from '@/services/googleLogin';
import { catalogCall } from '@/services/songCatalog';
import { storedListenerId, supabase } from '@/services/supabase';
import { formatDuration } from '@/store/creatorStudio';
import { colors, dims, radius, spacing, typography } from '@/theme/theme';
import type { PublicSong, ListenerLibrary } from '../shared/catalog';
import type { PublicVideo } from '../shared/videos';

export default function ListenRoute() {
  const [session, setSession] = useState<Session | null>(null);
  const memberId = session?.user.identities?.some((i) => i.provider === 'google') ? session.user.id : undefined;
  const [cachedId, setCachedId] = useState<string>();
  const owner = session ? memberId : cachedId;
  const downloads = useDownloads(owner);
  const [localListId, setLocalListId] = useState<string>();
  const [localPicker, setLocalPicker] = useState(false);
  const [songs, setSongs] = useState<PublicSong[]>([]);
  const [library, setLibrary] = useState<ListenerLibrary>();
  const [view, setView] = useState('all');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [lyricsSong, setLyricsSong] = useState<PublicSong & { saved?: string }>();
  const [menu, setMenu] = useState<PublicSong>();
  const [playlistsOpen, setPlaylistsOpen] = useState(false);
  const [lyrics, setLyrics] = useState('');
  const [adding, setAdding] = useState<PublicSong>();
  const [playlistName, setPlaylistName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [mode, setMode] = useState<'voices' | 'videos'>('voices');
  const [videos, setVideos] = useState<PublicVideo[]>([]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [savedVideosOnly, setSavedVideosOnly] = useState(false);
  const offline = view === 'downloads' && !!owner;
  const audio = useCatalogPlayer(memberId, setError, { owner, uri: downloads.uri, only: offline });

  const loadVideos = useCallback(async (onlySaved = savedVideosOnly) => {
    setVideosLoading(true);
    setError('');
    try {
      const data = await videoCall<PublicVideo[]>({ action: 'list', savedOnly: onlySaved });
      setVideos(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load videos.');
    } finally {
      setVideosLoading(false);
    }
  }, [savedVideosOnly]);

  useEffect(() => {
    if (mode !== 'videos') return;
    let active = true;
    void videoCall<PublicVideo[]>({ action: 'list', savedOnly: savedVideosOnly })
      .then((data) => { if (active) { setVideos(data); setVideosLoading(false); } })
      .catch((e) => { if (active) { setError(e instanceof Error ? e.message : 'Could not load videos.'); setVideosLoading(false); } });
    return () => { active = false; };
  }, [mode, savedVideosOnly]);

  async function toggleVideoLike(video: PublicVideo) {
    if (!memberId) { await login(); return; }
    try {
      const res = await videoCall<{ liked: boolean; likes_count: number }>({ action: 'like', id: video.id });
      setVideos((rows) => rows.map((v) => v.id === video.id ? { ...v, liked: res.liked, likes_count: res.likes_count } : v));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update like.');
    }
  }

  async function toggleVideoSave(video: PublicVideo) {
    if (!memberId) { await login(); return; }
    try {
      const res = await videoCall<{ saved: boolean; saves_count: number }>({ action: 'save', id: video.id });
      setVideos((rows) => {
        const updated = rows.map((v) => v.id === video.id ? { ...v, saved: res.saved, saves_count: res.saves_count } : v);
        return savedVideosOnly && !res.saved ? updated.filter((v) => v.id !== video.id) : updated;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update save.');
    }
  }

  useEffect(() => {
    let currentRead = true;
    void storedListenerId().then(id => { if (currentRead) setCachedId(id); });
    const sub = supabase?.auth.onAuthStateChange((event, current) => {
      if (current || event === 'SIGNED_OUT') { currentRead = false; setCachedId(undefined); }
      setSession(current);
    });
    return () => { currentRead = false; sub?.data.subscription.unsubscribe(); };
  }, []);
  const previousOwner = useRef(owner);
  useEffect(() => {
    if (previousOwner.current !== owner) {
      previousOwner.current = owner;
      setSavedVideosOnly(false); setVideos([]); setMode('voices');
      setLibrary(undefined); setDisplayName(''); setBio(''); setProfileOpen(false);
      setLyricsSong(undefined); setMenu(undefined); setLyrics(''); setLocalPicker(false); setLocalListId(undefined);
      setSongs([]); setSearch(''); setError('');
      setAdding(undefined); setPlaylistsOpen(false); setView('all'); setPlaylistName('');
    }
  }, [owner]);
  const fetchId = useRef(0);
  const reload = useCallback(async (offset = 0) => {
    if (view === 'downloads') return;
    const request = ++fetchId.current;
    setLoading(true); setError(''); setLoadFailed(false);
    try {
      const data = await catalogCall<PublicSong[]>({
        action: 'list', search: search.trim(), offset, favorites: view === 'favorites',
        playlist: view === 'all' || view === 'favorites' ? undefined : view,
      });
      if (request !== fetchId.current) return;
      setSongs((current) => offset ? [...current, ...data.filter((row) => !current.some((s) => s.id === row.id))] : data);
      setHasMore(data.length === 100);
    } catch {
      if (request === fetchId.current) { setLoadFailed(true); setError('Could not load songs. Check your connection and try again.'); }
    } finally { if (request === fetchId.current) setLoading(false); }
  }, [search, view]);
  useFocusEffect(useCallback(() => {
    if (offline) { setLoading(false); setHasMore(false); setLoadFailed(false); setError(''); return; }
    setLoading(true); setSongs([]); setHasMore(false);
    const timer = setTimeout(() => void reload(), search ? 350 : 0);
    return () => { ++fetchId.current; clearTimeout(timer); };
  }, [offline, reload, search]));
  const pause = audio.pause;
  useFocusEffect(useCallback(() => () => pause(), [pause]));
  useEffect(() => {
    if (!lyricsSong || lyricsSong.saved !== undefined) return;
    let active = true;
    void catalogCall<{ lyrics: string }>({ action: 'lyrics', id: lyricsSong.id })
      .then((result) => { if (active) setLyrics(result.lyrics || 'Lyrics have not been added yet.'); })
      .catch(() => { if (active) setLyrics('Could not load the lyrics. Reconnect and try again.'); });
    return () => { active = false; };
  }, [lyricsSong]);
  useEffect(() => {
    if (!memberId) return;
    let current = true;
    void catalogCall<ListenerLibrary>({ action: 'library' }).then((data) => {
      if (current) { setLibrary(data); setDisplayName(data.profile.display_name); setBio(data.profile.bio); }
    }).catch(() => { if (current) setLibrary(undefined); });
    return () => { current = false; };
  }, [memberId]);
  async function login() {
    if (authBusy) return;
    audio.closeGate(); audio.pause(); setAuthBusy(true); setError('');
    try {
      await googleLogin('listener');
    } catch {
      setError('Could not complete Google sign-in. Please try again.');
    } finally { setAuthBusy(false); }
  }
  async function change(body: Record<string, unknown>) {
    if (!memberId) { await login(); return false; }
    if (changing) return false;
    setChanging(true); setError('');
    const account = memberId;
    try {
      const data = await catalogCall<ListenerLibrary>(body);
      const { data: current } = await supabase!.auth.getSession();
      if (current.session?.user.id === account) {
        setLibrary(data);
        if (view !== 'all' && body.enabled === false) setSongs((rows) => rows.filter((row) =>
          view === 'favorites' ? data.favorites.includes(row.id) : data.playlists.some((p) => p.id === view && p.songs.includes(row.id))));
        return true;
      }
      return false;
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save your library.'); return false; }
    finally { setChanging(false); }
  }
  const playlist = library?.playlists.find((p) => p.id === view);
  const group = downloads.playlists.find(p => p.id === localListId);
  const visible = useMemo(() => {
    if (!offline) return songs;
    const all = group ? group.songs.flatMap(id => downloads.byId.get(id) ?? []) : downloads.songs;
    const term = search.trim().toLowerCase();
    return term ? all.filter(s => (s.title + ' ' + s.artist).toLowerCase().includes(term)) : all;
  }, [offline, group, downloads.byId, downloads.songs, songs, search]);
  const nextInQueue = useRef<PublicSong | undefined>(undefined);
  const startNext = useRef(audio.start);
  const advanced = useRef(false);
  useEffect(() => {
    const index = visible.findIndex((s) => s.id === audio.song?.id);
    nextInQueue.current = (playlist || offline) && index >= 0 ? visible[index + 1] : undefined;
    startNext.current = audio.start;
  }, [audio.song?.id, audio.start, playlist, offline, visible]);
  useEffect(() => {
    if (!audio.status.didJustFinish) { advanced.current = false; return; }
    if (advanced.current || !nextInQueue.current) return;
    advanced.current = true;
    void startNext.current(nextInQueue.current);
  }, [audio.status.didJustFinish]);
  const now = audio.song;
  const status = audio.status;
  const featured = view === 'all' && !search ? visible[0] : undefined;
  const currentIndex = visible.findIndex((s) => s.id === now?.id);
  const signedIn = !!memberId;
  function play(song: PublicSong) {
    if (audio.busy) return;
    setError('');
    if (now?.id === song.id) void audio.toggle();
    else void audio.start(song);
  }
  function read(song: PublicSong) {
    setMenu(undefined);
    const saved = downloads.lyrics(song.id);
    setLyrics(saved === undefined ? 'Loading lyrics…' : saved || 'Lyrics have not been added yet.');
    setLyricsSong({ ...song, saved });
  }
  function openLocal(id?: string) {
    setLocalPicker(false); setLocalListId(id); setSearch(''); setView('downloads'); setError('');
  }
  function removeLocal(song?: PublicSong) {
    const selected = song ? undefined : group;
    Alert.alert(song ? 'Remove this download?' : selected ? 'Remove downloaded playlist?' : 'Remove all downloads?',
      song ? `Remove “${song.title}” and its lyrics from this device and every offline playlist? Your online library stays unchanged.` :
        selected ? 'Songs saved separately or in other downloads will stay. Your online playlist stays unchanged.' :
        'Remove all downloaded audio, lyrics and playlist copies from this device for this account? Your online library stays unchanged.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => {
          downloads.remove(song ? { song: song.id } : selected ? { playlist: selected.id } : 'all', audio.stop);
          if (!song) openLocal();
        } },
      ]);
  }
  function choosePlaylist(song?: PublicSong) {
    setMenu(undefined);
    if (!memberId) { void login(); return; }
    setAdding(song); setPlaylistsOpen(true);
  }
  function closePlaylists() { setPlaylistsOpen(false); setAdding(undefined); setPlaylistName(''); }
  const trial = audio.allowance;
  const google = <PrimaryGlossyButton label={authBusy ? 'Signing in…' : 'Continue with Google'} loading={authBusy} compact onPress={() => void login()} />;
  const transport = now && <View style={styles.player}>
    <View style={styles.progress}><View style={[styles.filled, { width: `${Math.max(0, Math.min(100, 100 * status.currentTime / (status.duration || 1)))}%` }]} /></View>
    <View style={styles.row}>
      <View style={styles.fill}>
        <Text style={creatorText.cardTitle} numberOfLines={1}>{now.title}</Text>
        <Text style={creatorText.detail} numberOfLines={1}>{now.artist}</Text>
      </View>
      <ListeningButton label="Read lyrics" glyph="lyrics" onPress={() => read(now)} />
      {offline ? <ListeningButton label="Song options" glyph="more" onPress={() => setMenu(now)} /> :
        <ListeningButton label="Add to playlist" glyph="playlist" onPress={() => choosePlaylist(now)} />}
    </View>
    <View style={styles.row}>
      <Text style={[creatorText.caption, styles.fill]}>{audio.busy || status.isBuffering ? 'Loading…' : formatDuration(status.currentTime) + ' / ' + formatDuration(status.duration)}</Text>
      <ListeningButton label="Seek back 15 seconds" glyph="undo" disabled={audio.busy} onPress={() => void audio.seek(Math.max(0, status.currentTime - 15)).catch(() => setError('Cannot seek here.'))} />
      <ListeningButton label={status.playing ? 'Pause song' : 'Resume song'} glyph={status.playing ? 'pause' : 'play'} primary disabled={audio.busy} onPress={() => play(now)} />
      <ListeningButton label="Seek forward 15 seconds" glyph="redo" disabled={audio.busy} onPress={() => void audio.seek(Math.min(status.duration, status.currentTime + 15)).catch(() => setError('Cannot seek here.'))} />
      <ListeningButton label="Next song" glyph="next" disabled={currentIndex < 0 || !visible[currentIndex + 1] || audio.busy} onPress={() => play(visible[currentIndex + 1])} />
    </View>
  </View>;
  const header = <View style={styles.stack}>
    <View style={styles.row}>
      <StudioIcon name="wave" color={colors.electricCoral} size={typography.size.display} />
      <Text style={[creatorText.section, styles.fill]} numberOfLines={1}>Sushifyyyy</Text>
      {signedIn && <ListeningButton label="My listener profile" glyph="user" onPress={() => setProfileOpen(true)} />}
    </View>
    {view === 'all' && !search && <ListenerFeature song={featured} playing={!!featured && featured.id === now?.id && status.playing}
      busy={audio.busy} unavailable={loadFailed} onPlay={() => featured ? play(featured) : void reload()} />}
    {!!owner && <SecondaryButton icon={offline ? 'back' : 'download'} label={offline ? 'Back to catalog' : `Downloads · ${downloads.songs.length}`}
      onPress={() => { if (!offline) openLocal(); else { setSearch(''); setLocalListId(undefined); setView('all'); } }} />}
    {offline && <DownloadSummary library={downloads} group={group} browse={() => setLocalPicker(true)}
      clear={() => removeLocal()} retry={() => { if (group) void downloads.download(group, audio.stop); }} />}
    {!!owner && !downloads.transfer && <DownloadProgress library={downloads} />}
    {!signedIn && !offline && <MatteCard style={styles.stack}>
      <Text style={creatorText.body}>{trial ? `${trial.starts} new plays left · ${formatDuration(trial.seconds)} remaining` : 'Listen free for 3 songs or 12 minutes'}</Text>
      <Text style={creatorText.detail}>Sign in to keep listening, save favorites and build playlists.</Text>
      {google}
    </MatteCard>}
    {!!error && <Banner message={error} />}
    <View style={styles.search}>
      <StudioIcon name="search" color={colors.mutedSilver} />
      <TextInput {...creatorInputColors} style={[creatorText.body, styles.fill, styles.searchText]} accessibilityLabel="Search songs and artists"
        placeholder="Search songs and artists" placeholderTextColor={colors.mutedSilver} value={search} onChangeText={setSearch} maxLength={160} returnKeyType="search" />
      {!!search && <ListeningButton glyph="close" label="Clear search" onPress={() => setSearch('')} />}
    </View>
    {!offline && <><SegmentedControl label="Your music" reselect="playlists" value={playlist ? 'playlists' : view}
      options={[{ label: 'All songs', value: 'all' }, { label: 'Favorites', value: 'favorites' }, { label: 'Playlists', value: 'playlists' }]}
      onChange={(v) => { if (v === 'playlists') choosePlaylist(); else if (v === 'favorites' && !memberId) void login(); else setView(v); }} />
    <View style={styles.row}>
      <Text accessibilityRole="header" numberOfLines={1} style={[creatorText.section, styles.fill]}>{playlist?.name ?? (view === 'favorites' ? 'Favorites' : search ? 'Search results' : 'New releases')}</Text>
      {playlist && <>
        <ListeningButton label="Switch playlist" glyph="playlist" onPress={() => choosePlaylist()} />
        <ListeningButton label="Delete selected playlist" glyph="trash" disabled={changing} onPress={() => Alert.alert('Delete this playlist?', playlist.name, [
          { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void change({ action: 'playlist', id: playlist.id, delete: true }).then((ok) => { if (ok) setView('all'); }) },
        ])} />
      </>}
      <ListeningButton label="Refresh songs" glyph="refresh" disabled={loading} onPress={() => void reload()} />
    </View>
    {playlist && <SecondaryButton icon="download" label={downloads.playlists.some(p => p.id === playlist.id) ? 'Update playlist download' : 'Download entire playlist'}
      disabled={!playlist.songs.length || !!downloads.transfer} onPress={() => void downloads.download(playlist, audio.stop)} />}
    </>}
  </View>;

  const footer = downloads.transfer ? <View style={styles.player}>
    <DownloadProgress library={downloads} />
    {transport}
  </View> : transport;
  const modeSwitcher = (
    <View style={styles.modeRow}>
      <View style={styles.fill}>
        {mode === 'voices'
          ? <PrimaryGlossyButton label="Voices" icon="mic" compact onPress={() => setMode('voices')} />
          : <SecondaryButton label="Voices" icon="mic" onPress={() => setMode('voices')} />}
      </View>
      <View style={styles.fill}>
        {mode === 'videos'
          ? <PrimaryGlossyButton label="Videos" icon="video" compact onPress={() => { pause(); setMode('videos'); }} />
          : <SecondaryButton label="Videos" icon="video" onPress={() => { pause(); setVideosLoading(true); setMode('videos'); }} />}
      </View>
    </View>
  );

  if (mode === 'videos') {
    return (
      <AppScreen>
        <View style={styles.videosTopBar}>
          <View style={styles.row}>
            <StudioIcon name="wave" color={colors.electricCoral} size={typography.size.display} />
            <Text style={[creatorText.section, styles.fill]} numberOfLines={1}>Sushifyyyy</Text>
          </View>
          {modeSwitcher}
          {!!error && <Banner message={error} />}
        </View>
        <VideoReelsFeed
          videos={videos}
          loading={videosLoading}
          savedOnly={savedVideosOnly}
          onToggleSavedOnly={() => {
            if (!savedVideosOnly && !memberId) { void login(); return; }
            setSavedVideosOnly((v) => !v);
          }}
          onLike={(v) => void toggleVideoLike(v)}
          onSave={(v) => void toggleVideoSave(v)}
          onNotice={setError}
          onRefresh={() => void loadVideos(savedVideosOnly)}
        />
      </AppScreen>
    );
  }

  return <AppScreen keyboardAvoiding footer={footer}>
    <FlatList data={visible} keyExtractor={(s) => s.id} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={styles.stack}>{modeSwitcher}{header}</View>}
      ListEmptyComponent={<Text style={creatorText.detail} accessibilityLiveRegion="polite">{offline ? search ? 'No matching downloads.' : group ? 'No songs saved yet. Download missing songs when online.' : 'Open a song menu or a playlist in the catalog to download music and lyrics.' :
        loading ? 'Loading songs…' : loadFailed ? 'Tap refresh to reconnect.' :
        search ? 'No matching songs or artists.' : playlist ? 'Use the menu on a song to add it here.' : view === 'favorites' ? 'Tap a heart to save a song here.' : 'The first creator release will appear here.'}</Text>}
      renderItem={({ item }) => <ListenerTrack song={item} selected={item.id === now?.id} playing={item.id === now?.id && status.playing}
        liked={!!library?.favorites.includes(item.id)} onPlay={() => play(item)} onMenu={() => setMenu(item)}
        downloaded={downloads.byId.has(item.id)} onFavorite={offline ? undefined : () => void change({ action: 'favorite', id: item.id, enabled: !library?.favorites.includes(item.id) })} />}
      ListFooterComponent={!offline && hasMore ? <SecondaryButton label={loading ? 'Loading…' : 'More songs'} disabled={loading} onPress={() => void reload(songs.length)} /> : undefined} />
    <BottomSheet visible={localPicker} title="Downloaded music" onClose={() => setLocalPicker(false)}>
      <CreatorActionRow glyph="download" label="All downloads" onPress={() => openLocal()} />
      {downloads.playlists.map(p => <CreatorActionRow key={p.id} glyph="playlist" label={p.name}
        detail={`${p.songs.filter(id => downloads.byId.has(id)).length} of ${p.songs.length} songs saved`} onPress={() => openLocal(p.id)} />)}
    </BottomSheet>
    <BottomSheet visible={audio.gate && !memberId} title="Keep listening" onClose={audio.closeGate}>
      <Text style={creatorText.body}>You’ve reached the guest limit. Sign in to play more music or keep browsing as a guest.</Text>
      {google}
      <SecondaryButton label="Keep browsing" onPress={audio.closeGate} />
    </BottomSheet>
    <BottomSheet visible={!!menu} title={menu?.title ?? 'Song'} onClose={() => setMenu(undefined)}>
      {menu && <>
        <Text style={creatorText.detail}>{menu.artist} · {menu.format.toUpperCase()} · {(menu.bytes / 1048576).toFixed(1)} MiB</Text>
        <CreatorActionRow glyph="lyrics" label="Read lyrics" onPress={() => read(menu)} />
        {downloads.byId.has(menu.id) ?
          <CreatorActionRow glyph="trash" danger label="Remove download" disabled={!!downloads.transfer}
            onPress={() => { setMenu(undefined); removeLocal(menu); }} /> :
          <CreatorActionRow glyph="download" label="Download song" disabled={!!downloads.transfer}
            detail={memberId ? 'Original quality with available lyrics' : 'Sign in with Google to listen offline'}
            onPress={() => {
              setMenu(undefined);
              if (!memberId) void login();
              else void downloads.download(menu, audio.stop);
            }} />}
        {!offline && <CreatorActionRow glyph="playlist" label="Add to playlist" onPress={() => choosePlaylist(menu)} />}
        {playlist && <CreatorActionRow glyph="minus" label="Remove from this playlist" disabled={changing} onPress={() => {
          setMenu(undefined); void change({ action: 'playlist', id: playlist.id, songId: menu.id, enabled: false });
        }} />}
      </>}
    </BottomSheet>
    <BottomSheet visible={!!lyricsSong} title={lyricsSong?.title ?? 'Lyrics'} onClose={() => setLyricsSong(undefined)}>
      <Text style={creatorText.detail}>{lyricsSong?.artist}</Text>
      <Text selectable style={styles.lyrics}>{lyrics}</Text>
    </BottomSheet>
    <BottomSheet visible={playlistsOpen} title={adding ? 'Add to playlist' : 'My playlists'} onClose={closePlaylists}>
      {!!error && <Banner message={error} />}
      <TextInput {...creatorInputColors} style={creatorText.input} placeholderTextColor={colors.mutedSilver} accessibilityLabel="New playlist name" placeholder="New playlist name" maxLength={80} value={playlistName} onChangeText={setPlaylistName} />
      <SecondaryButton label="Create playlist" icon="plus" disabled={changing || !playlistName.trim()} onPress={() => {
        void change({ action: 'playlist', name: playlistName }).then((ok) => { if (ok) setPlaylistName(''); });
      }} />
      {library?.playlists.map((p) => <CreatorActionRow key={p.id} glyph="music" label={p.name} detail={p.songs.length + ' songs'} disabled={changing} onPress={() => {
        if (adding) void change({ action: 'playlist', id: p.id, songId: adding.id, enabled: true }).then((ok) => { if (ok) closePlaylists(); });
        else { setSearch(''); setView(p.id); closePlaylists(); }
      }} />)}
    </BottomSheet>
    <BottomSheet visible={profileOpen} title="My listener profile" onClose={() => setProfileOpen(false)}>
      <Text style={creatorText.detail}>{session?.user.email}</Text>
      {!!error && <Banner message={error} />}
      <TextInput {...creatorInputColors} style={creatorText.input} accessibilityLabel="Display name" placeholder="Your name" placeholderTextColor={colors.mutedSilver} value={displayName} maxLength={80} onChangeText={setDisplayName} />
      <TextInput {...creatorInputColors} style={creatorText.input} accessibilityLabel="Bio" placeholder="About you" placeholderTextColor={colors.mutedSilver} value={bio} multiline maxLength={500} onChangeText={setBio} />
      <PrimaryGlossyButton label="Save profile" disabled={changing || !displayName.trim()} onPress={() => void change({ action: 'profile', display_name: displayName, bio }).then((ok) => { if (ok) setProfileOpen(false); })} />
      <SecondaryButton label="Sign out" disabled={changing} onPress={() => { audio.pause(); void supabase?.auth.signOut({ scope: 'local' }).then(({ error }) => { if (!error) setProfileOpen(false); else setError('Could not sign out. Reconnect and retry.'); }); }} />
    </BottomSheet>
  </AppScreen>;
}

const styles = StyleSheet.create({
  page: { padding: spacing.screenX, paddingBottom: spacing.xxxl },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  modeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  videosTopBar: { paddingHorizontal: spacing.screenX, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm, backgroundColor: colors.obsidian },
  fill: { flex: 1, minWidth: 0 }, stack: { gap: spacing.md },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md,
    backgroundColor: colors.graphite, borderWidth: 1, borderColor: colors.hairlineStrong, borderRadius: radius.input },
  searchText: { minHeight: dims.input.height },
  lyrics: { ...creatorText.body, lineHeight: typography.size.screenTitle },
  player: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, backgroundColor: colors.footer },
  progress: { height: dims.slider.trackHeight, backgroundColor: colors.ashSilver },
  filled: { height: '100%', backgroundColor: colors.signalCrimson },
});
