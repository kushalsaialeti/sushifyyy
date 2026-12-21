import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { Banner } from '@/components/Banner';
import { creatorInputColors, creatorText, ScreenTitle } from '@/components/CreatorScreenElements';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { SegmentedControl } from '@/components/SegmentedControl';
import { downloadVideoAudio, uploadVideoToCloudinary, videoCall } from '@/services/cloudinaryVideos';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { catalogCall, uploadSong } from '@/services/songCatalog';
import { colors, radius, spacing } from '@/theme/theme';
import type { CatalogSong } from '../shared/catalog';
import type { CatalogVideo } from '../shared/videos';

export default function PublishRoute() {
  const router = useRouter();
  const { access } = useCreatorAccess();
  const [kind, setKind] = useState<'voices' | 'videos'>('voices');
  const [file, setFile] = useState<DocumentPickerAsset>();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState(access.state === 'approved' ? access.creator.name : '');
  const [lyrics, setLyrics] = useState('');
  const [caption, setCaption] = useState('');
  const [editing, setEditing] = useState<CatalogSong>();
  const [songs, setSongs] = useState<CatalogSong[]>([]);
  const [videos, setVideos] = useState<CatalogVideo[]>([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  usePreventRemove(busy, () => setMessage('Wait for the upload or change to finish.'));

  const reloadSongs = useCallback(async () => {
    setSongs(await catalogCall<CatalogSong[]>({ action: 'list', scope: 'manage' }));
  }, []);
  const reloadVideos = useCallback(async () => {
    setVideos(await videoCall<CatalogVideo[]>({ action: 'list', scope: 'manage' }));
  }, []);

  useEffect(() => {
    let current = true;
    void catalogCall<CatalogSong[]>({ action: 'list', scope: 'manage' }).then((data) => {
      if (current) setSongs(data);
    }).catch((error: Error) => { if (current) setMessage(error.message); });
    void videoCall<CatalogVideo[]>({ action: 'list', scope: 'manage' }).then((data) => {
      if (current) setVideos(data);
    }).catch(() => undefined);
    return () => { current = false; };
  }, []);

  async function run(change: () => Promise<unknown>, notice: string, refreshVideos = false) {
    setBusy(true); setMessage('');
    try {
      await change(); setMessage(notice);
      try {
        if (refreshVideos) await reloadVideos();
        else await reloadSongs();
      } catch {
        setMessage(`${notice} Reopen this screen to refresh the list.`);
      }
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not complete request.');
      return false;
    } finally {
      setBusy(false);
      setUploadProgress(0);
    }
  }

  async function saveVoice() {
    if (!title.trim() || !artist.trim() || (!file && !editing)) {
      setMessage('Choose audio and enter the title and artist.');
      return;
    }
    const ok = await run(() => editing
      ? catalogCall({ action: 'edit', id: editing.id, title, artist, lyrics, state: editing.state })
      : uploadSong(file!.uri, file!.name, title, artist, lyrics), 'Song published.');
    if (ok) { setFile(undefined); setEditing(undefined); setTitle(''); setLyrics(''); }
  }

  async function saveVideo() {
    if (!file || !title.trim() || !artist.trim()) {
      setMessage('Choose a video (up to 500 MB) and enter the title and artist.');
      return;
    }
    const ok = await run(
      () => uploadVideoToCloudinary({
        uri: file.uri,
        name: file.name,
        mimeType: file.mimeType,
        title: title.trim(),
        artist: artist.trim(),
        caption: caption.trim(),
        onProgress: setUploadProgress,
      }),
      'Video uploaded to Cloudinary. Adaptive HLS streaming & MP3 audio extraction are ready.',
      true,
    );
    if (ok) { setFile(undefined); setTitle(''); setCaption(''); }
  }

  return (
    <AppScreen scroll keyboardAvoiding scrollContentStyle={styles.page}>
      <SecondaryButton icon="back" label="Back to listening" onPress={() => router.dismissTo('/listen')} disabled={busy} />
      <ScreenTitle
        title={kind === 'voices' ? 'Publish a voice' : 'Publish a video'}
        description={kind === 'voices'
          ? 'Select the finished audio you want listeners to hear.'
          : 'Upload videos up to 500 MB via Cloudinary with adaptive HLS streaming & MP3 extraction.'}
      />
      <SegmentedControl
        label="Publish type"
        value={kind}
        options={[{ label: 'Voices', value: 'voices' }, { label: 'Videos', value: 'videos' }]}
        onChange={(next) => {
          if (busy) return;
          setKind(next);
          setFile(undefined);
          setEditing(undefined);
          setMessage('');
        }}
      />
      {message ? <Banner message={message} /> : null}

      {kind === 'voices' ? (
        <>
          {!editing && (
            <SecondaryButton icon="plus" label={file?.name ?? 'Choose audio'} disabled={busy} onPress={() => {
              void getDocumentAsync({ type: ['audio/*', 'application/octet-stream'], copyToCacheDirectory: true }).then((result) => {
                if (!result.canceled) setFile(result.assets[0]);
              }).catch(() => setMessage('Could not open the audio picker.'));
            }} />
          )}
          <Text style={creatorText.body}>Title</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Song title" value={title} onChangeText={setTitle} maxLength={160} editable={!busy} style={styles.input} />
          <Text style={creatorText.body}>Artist</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Artist" value={artist} onChangeText={setArtist} maxLength={120} editable={!busy} style={styles.input} />
          <Text style={creatorText.body}>Lyrics</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Song lyrics" value={lyrics} onChangeText={setLyrics} multiline maxLength={60000} editable={!busy} style={[styles.input, styles.lyrics]} />
          <Text style={creatorText.caption}>Uploads preserve the original file. Choose WAV or FLAC for a lossless source. Maximum 50 MiB.</Text>
          <PrimaryGlossyButton label={busy ? 'Saving…' : editing ? 'Save song details' : 'Upload and publish'} disabled={busy} onPress={() => void saveVoice()} />
          {editing && <SecondaryButton label="Cancel edit" disabled={busy} onPress={() => { setEditing(undefined); setTitle(''); setLyrics(''); }} />}
          <Text accessibilityRole="header" style={creatorText.cardTitle}>My voice uploads</Text>
          {!songs.length && <Text style={creatorText.caption}>Your published songs and unfinished uploads appear here.</Text>}
          {songs.map((song) => (
            <View key={song.id} style={styles.song}>
              <Text style={creatorText.cardTitle}>{song.title}</Text>
              <Text style={creatorText.caption}>{song.artist} · {song.state} · {song.format.toUpperCase()}</Text>
              {song.state === 'uploading' ? (
                <SecondaryButton label="Verify and publish uploaded file" disabled={busy} onPress={() => void run(() => catalogCall({ action: 'finish', id: song.id }), 'Song published.')} />
              ) : (
                <>
                  <SecondaryButton icon="edit" label="Edit title and lyrics" disabled={busy} onPress={() => { setEditing(song); setTitle(song.title); setArtist(song.artist); setLyrics(song.lyrics); }} />
                  <SecondaryButton label={song.state === 'hidden' ? 'Publish again' : 'Hide from listeners'} disabled={busy} onPress={() => void run(() => catalogCall({ ...song, action: 'edit', state: song.state === 'hidden' ? 'published' : 'hidden' }), 'Visibility updated.')} />
                </>
              )}
              <SecondaryButton icon="trash" tone="danger" label="Delete uploaded song" disabled={busy} onPress={() => Alert.alert('Delete this uploaded song?', 'This removes it from the listening catalog.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: () => void run(() => catalogCall({ action: 'delete', id: song.id }), 'Song deleted.') },
              ])} />
            </View>
          ))}
        </>
      ) : (
        <>
          <SecondaryButton icon="video" label={file?.name ?? 'Choose video (up to 500 MB)'} disabled={busy} onPress={() => {
            void getDocumentAsync({ type: ['video/*'], copyToCacheDirectory: true }).then((result) => {
              if (!result.canceled) setFile(result.assets[0]);
            }).catch(() => setMessage('Could not open the video picker.'));
          }} />
          <Text style={creatorText.body}>Title</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Video title" value={title} onChangeText={setTitle} maxLength={160} editable={!busy} style={styles.input} />
          <Text style={creatorText.body}>Artist</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Video artist" value={artist} onChangeText={setArtist} maxLength={120} editable={!busy} style={styles.input} />
          <Text style={creatorText.body}>Caption</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Video caption" value={caption} onChangeText={setCaption} multiline maxLength={1000} editable={!busy} style={[styles.input, styles.captionInput]} />
          <Text style={creatorText.caption}>Uploaded in 6 MB chunks directly to Cloudinary. Automatically transcoded to lowest-size adaptive HLS (.m3u8) for smooth Reels/Shorts playback and instant MP3 audio extraction.</Text>
          {busy && uploadProgress > 0 && (
            <View style={styles.progressWrap}>
              <View style={[styles.progressFill, { width: `${Math.round(uploadProgress * 100)}%` }]} />
              <Text style={creatorText.caption}>Uploading… {Math.round(uploadProgress * 100)}%</Text>
            </View>
          )}
          <PrimaryGlossyButton label={busy ? `Uploading ${Math.round(uploadProgress * 100)}%…` : 'Upload & publish video'} disabled={busy} onPress={() => void saveVideo()} />
          <Text accessibilityRole="header" style={creatorText.cardTitle}>My videos</Text>
          {!videos.length && <Text style={creatorText.caption}>Your published Reels/Shorts videos appear here.</Text>}
          {videos.map((video) => (
            <View key={video.id} style={styles.song}>
              <Text style={creatorText.cardTitle}>{video.title}</Text>
              <Text style={creatorText.caption}>
                {video.artist} · {video.state} · {(video.bytes / (1024 * 1024)).toFixed(1)} MB · {video.likes_count} likes · {video.saves_count} saves
              </Text>
              <SecondaryButton icon="download" label="Extract & download MP3 audio" disabled={busy} onPress={() => void run(() => downloadVideoAudio(video), 'Extracted MP3 ready to save.', true)} />
              <SecondaryButton
                label={video.state === 'hidden' ? 'Publish again' : 'Hide from feed'}
                disabled={busy}
                onPress={() => void run(() => videoCall({ action: 'toggleState', id: video.id, state: video.state === 'hidden' ? 'published' : 'hidden' }), 'Video visibility updated.', true)}
              />
              <SecondaryButton icon="trash" tone="danger" label="Delete video" disabled={busy} onPress={() => Alert.alert('Delete this video?', 'This removes it from Cloudinary and the Reels feed.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: () => void run(() => videoCall({ action: 'delete', id: video.id }), 'Video deleted.', true) },
              ])} />
            </View>
          ))}
        </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  page: { padding: spacing.screenX, gap: spacing.md, paddingBottom: spacing.xxxl },
  input: { ...creatorText.input, padding: spacing.md, borderWidth: 1, borderColor: colors.hairlineStrong, borderRadius: radius.input },
  lyrics: { minHeight: 180, textAlignVertical: 'top' },
  captionInput: { minHeight: 90, textAlignVertical: 'top' },
  song: { backgroundColor: colors.graphite, borderRadius: radius.card, padding: spacing.md, gap: spacing.sm },
  progressWrap: { gap: spacing.xs, backgroundColor: colors.graphite, borderRadius: radius.control, padding: spacing.sm, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: colors.signalCrimson, borderRadius: radius.pill },
});
