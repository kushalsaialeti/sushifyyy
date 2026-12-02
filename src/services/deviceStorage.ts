import { File, Paths } from 'expo-file-system';

export function diskSpace() {
  const total = Paths.totalDiskSpace;
  const free = Paths.availableDiskSpace;
  const gb = (bytes: number) => (bytes / 1e9).toFixed(1);
  return { label: total > 0 ? `${gb(free)} GB free of ${gb(total)} GB` : 'Storage information unavailable',
    used: total > 0 ? Math.max(0, Math.min(100, (total - free) / total * 100)) : 0 };
}

function previewFiles() {
  return Paths.cache.list().filter((file): file is File => file instanceof File && /^studio-preview-\d+-\d+\.wav$/.test(file.name));
}
export function previewCacheBytes() {
  return previewFiles().reduce((total, file) => total + file.size, 0);
}
export function clearPreviewCache() {
  for (const file of previewFiles()) file.delete();
}
