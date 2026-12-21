import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { Banner } from '@/components/Banner';
import { creatorInputColors, creatorText, ScreenTitle } from '@/components/CreatorScreenElements';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { catalogCall, uploadSong } from '@/services/songCatalog';
import { colors, radius, spacing } from '@/theme/theme';
import type { CatalogSong } from '../shared/catalog';

export default function PublishRoute() {
  const router = useRouter();
  const { access } = useCreatorAccess();
  const [file, setFile] = useState<DocumentPickerAsset>();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState(access.state === 'approved' ? access.creator.name : '');
  const [lyrics, setLyrics] = useState('');
  const [editing, setEditing] = useState<CatalogSong>();
  const [songs, setSongs] = useState<CatalogSong[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  usePreventRemove(busy, () => setMessage('Wait for the upload or change to finish.'));
  const reload = useCallback(async () => {
    setSongs(await catalogCall<CatalogSong[]>({ action: 'list', scope: 'manage' }));
  }, []);
  useEffect(() => {
    let current = true;
    void catalogCall<CatalogSong[]>({ action: 'list', scope: 'manage' }).then((data) => {
      if (current) setSongs(data);
    }).catch((error: Error) => { if (current) setMessage(error.message); });
    return () => { current = false; };
  }, []);
  async function run(change: () => Promise<unknown>, notice: string) {
    setBusy(true); setMessage('');
    try {
      await change(); setMessage(notice);
      try { await reload(); } catch { setMessage(`${notice} Reopen My uploads to refresh the list.`); }
      return true;
    }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save the song.'); return false; }
    finally { setBusy(false); }
  }
  async function save() {
    if (!title.trim() || !artist.trim() || (!file && !editing)) { setMessage('Choose audio and enter the title and artist.'); return; }
    const ok = await run(() => editing
      ? catalogCall({ action: 'edit', id: editing.id, title, artist, lyrics, state: editing.state })
      : uploadSong(file!.uri, file!.name, title, artist, lyrics), 'Song published.');
    if (ok) { setFile(undefined); setEditing(undefined); setTitle(''); setLyrics(''); }
  }
  return <AppScreen scroll keyboardAvoiding scrollContentStyle={styles.page}>
    <SecondaryButton icon="back" label="Back to listening" onPress={() => router.dismissTo('/listen')} disabled={busy} />
    <ScreenTitle title="Publish a song" description="Select the finished audio you want listeners to hear." />
    {message ? <Banner message={message} /> : null}
    {!editing && <SecondaryButton icon="plus" label={file?.name ?? 'Choose audio'} disabled={busy} onPress={() => {
      void getDocumentAsync({ type: ['audio/*', 'application/octet-stream'], copyToCacheDirectory: true }).then((result) => {
        if (!result.canceled) setFile(result.assets[0]);
      }).catch(() => setMessage('Could not open the audio picker.'));
    }} />}
    <Text style={creatorText.body}>Title</Text>
    <TextInput {...creatorInputColors} accessibilityLabel="Song title" value={title} onChangeText={setTitle} maxLength={160} editable={!busy} style={styles.input} />
    <Text style={creatorText.body}>Artist</Text>
    <TextInput {...creatorInputColors} accessibilityLabel="Artist" value={artist} onChangeText={setArtist} maxLength={120} editable={!busy} style={styles.input} />
    <Text style={creatorText.body}>Lyrics</Text>
    <TextInput {...creatorInputColors} accessibilityLabel="Song lyrics" value={lyrics} onChangeText={setLyrics} multiline maxLength={60000} editable={!busy} style={[styles.input, styles.lyrics]} />
    <Text style={creatorText.caption}>Uploads preserve the original file. Choose WAV or FLAC for a lossless source. Maximum 50 MiB.</Text>
    <PrimaryGlossyButton label={busy ? 'Saving…' : editing ? 'Save song details' : 'Upload and publish'} disabled={busy} onPress={() => void save()} />
    {editing && <SecondaryButton label="Cancel edit" disabled={busy} onPress={() => { setEditing(undefined); setTitle(''); setLyrics(''); }} />}
    <Text accessibilityRole="header" style={creatorText.cardTitle}>My uploads</Text>
    {!songs.length && <Text style={creatorText.caption}>Your published songs and unfinished uploads appear here.</Text>}
    {songs.map((song) => <View key={song.id} style={styles.song}>
      <Text style={creatorText.cardTitle}>{song.title}</Text><Text style={creatorText.caption}>{song.artist} · {song.state} · {song.format.toUpperCase()}</Text>
      {song.state === 'uploading' ? <SecondaryButton label="Verify and publish uploaded file" disabled={busy} onPress={() => void run(() => catalogCall({ action: 'finish', id: song.id }), 'Song published.')} /> : <>
        <SecondaryButton icon="edit" label="Edit title and lyrics" disabled={busy} onPress={() => { setEditing(song); setTitle(song.title); setArtist(song.artist); setLyrics(song.lyrics); }} />
        <SecondaryButton label={song.state === 'hidden' ? 'Publish again' : 'Hide from listeners'} disabled={busy} onPress={() => void run(() => catalogCall({ ...song, action: 'edit', state: song.state === 'hidden' ? 'published' : 'hidden' }), 'Visibility updated.')} />
      </>}
      <SecondaryButton icon="trash" tone="danger" label="Delete uploaded song" disabled={busy} onPress={() => Alert.alert('Delete this uploaded song?', 'This removes it from the listening catalog.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run(() => catalogCall({ action: 'delete', id: song.id }), 'Song deleted.') },
      ])} />
    </View>)}
  </AppScreen>;
}

const styles = StyleSheet.create({
  page: { padding: spacing.screenX, gap: spacing.md, paddingBottom: spacing.xxxl },
  input: { ...creatorText.input, padding: spacing.md, borderWidth: 1, borderColor: colors.hairlineStrong, borderRadius: radius.input },
  lyrics: { minHeight: 180, textAlignVertical: 'top' },
  song: { backgroundColor: colors.graphite, borderRadius: radius.card, padding: spacing.md, gap: spacing.sm },
});
