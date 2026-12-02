import { Directory, File, FileMode } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { useRef } from 'react';
import { Alert, Platform } from 'react-native';

import { useStatusToast } from '@/components/StatusToast';
import { exportBaseName } from '@/services/Exporter';

const mimeTypes = { wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime' } as const;
type Extension = keyof typeof mimeTypes;

export function useSaveToFiles() {
  const toast = useStatusToast();
  const saving = useRef(false);
  return async (uri: string, name: string, extension: Extension) => {
    if (saving.current) return;
    saving.current = true;
    let copy: File | undefined;
    try {
      const source = new File(uri);
      const size = source.size;
      if (size <= (extension === 'wav' ? 44 : 0)) throw new Error('The source file is empty or missing');
      if (Platform.OS !== 'android') {
        await shareAsync(source.uri, { dialogTitle: 'Save to Files', mimeType: mimeTypes[extension] });
        return;
      }
      const folder = await Directory.pickDirectoryAsync();
      const filename = `${exportBaseName(name, 'Sushifyyyy').slice(0, 100)}.${extension}`;
      copy = folder.createFile(filename, mimeTypes[extension]);
      const input = source.open(FileMode.ReadOnly);
      try {
        const output = copy.open(FileMode.WriteOnly);
        try {
          let written = 0;
          while (written < size) {
            const chunk = await input.readBytes(Math.min(256 * 1024, size - written));
            if (!chunk.length) throw new Error('The file ended before the copy was complete');
            await output.writeBytes(chunk);
            written += chunk.length;
          }
        } finally { output.close(); }
      } finally { input.close(); }
      if (!copy.exists || copy.size !== size) throw new Error('The copy could not be verified');
      const verified = copy;
      Alert.alert('Copy saved to Files', verified.name, [
        { text: 'Keep copy', style: 'cancel' },
        { text: 'Delete this copy', style: 'destructive', onPress: () => {
          try { verified.delete(); toast('Copy deleted from Files'); }
          catch { toast('Open Files to remove the copy from that folder.', 'warn'); }
        } },
      ]);
    } catch (error) {
      if (copy) {
        try { if (copy.exists) copy.delete(); } catch { /* The document provider may have revoked access. */ }
      } else if (error instanceof Error && /cancelled|canceled/i.test(error.message)) return;
      toast('Could not save a copy. Choose a writable folder and try again.', 'warn');
    } finally {
      saving.current = false;
    }
  };
}
