import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';

import { describeExport, type ExportRequest } from '@/services/Exporter';
import { renderWave } from '@/services/LocalExporter';
import type { VocalEffects } from '@/services/vocalEditor';

let sequence = 0;
const settings = { name: 'Preview', format: 'wav', quality: 'std', resolution: '720', location: 'On this phone' } as const;

export function useRenderedWave(source: string | undefined, effects: VocalEffects, karaoke?: ExportRequest['karaoke']) {
  const [rendered, setRendered] = useState<{ source: string; uri: string; effects: VocalEffects; karaoke?: ExportRequest['karaoke'] }>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const file = new File(Paths.cache, `studio-preview-${Date.now()}-${++sequence}.wav`);
    const clean = () => { try { if (file.exists) file.delete(); } catch { /* The cache remains local. */ } };
    void renderWave({
      id: file.name, projectId: '', kind: 'audio', settings, duration: 0, description: describeExport('audio', settings, 0),
      owner: '', source, effects, karaoke,
    }, file, controller.signal, () => undefined).then(() => {
      if (controller.signal.aborted) clean();
      else { setError(false); setRendered({ source, uri: file.uri, effects, karaoke }); }
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
      clean();
    });
    return () => { controller.abort(); };
  }, [effects, karaoke, source]);
  useEffect(() => () => {
    if (!rendered) return;
    try { const previous = new File(rendered.uri); if (previous.exists) previous.delete(); } catch { /* Best effort. */ }
  }, [rendered]);
  return { uri: rendered?.source === source && rendered?.effects === effects && rendered?.karaoke === karaoke ? rendered?.uri : undefined, error };
}
