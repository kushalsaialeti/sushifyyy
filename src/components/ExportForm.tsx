import { nativeAudioRoute } from '@/hooks/useAudioRoute';
import type { PropsWithChildren } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { creatorInputColors, creatorText } from '@/components/CreatorScreenElements';
import { MatteCard } from '@/components/MatteCard';
import { SegmentedControl } from '@/components/SegmentedControl';
import { StudioIcon } from '@/components/StudioIcon';
import type { ExportDescription } from '@/services/Exporter';
import { type ExportKind, type ExportSettings } from '@/services/projectMedia';
import { formatDuration } from '@/store/creatorStudio';
import { colors, dims, icon, radius, spacing, typography } from '@/theme/theme';

const qualities = [{ value: 'std', label: 'Standard' }, { value: 'high', label: 'High' }, { value: 'studio', label: 'Studio' }] as const;
const formats = [{ value: 'wav', label: 'WAV (Lossless)' }, { value: 'm4a', label: 'M4A (AAC)' }] as const;

function Field({ label, children }: PropsWithChildren<{ label: string }>) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text>{children}</View>;
}

export function ExportForm({ settings, kind, showVideo, hasVideo, duration, description, allowWav, studioQuality, onSettings, onKind }: {
  settings: ExportSettings; kind: ExportKind; hasVideo: boolean; duration: number; description: ExportDescription; allowWav: boolean; studioQuality: boolean;
  showVideo: boolean;
  onSettings: (patch: Partial<ExportSettings>) => void; onKind: (kind: ExportKind) => void;
}) {
  const kinds = [{ value: 'audio', label: 'Audio only' }, { value: 'video', label: 'Video', disabled: !hasVideo }] as const;
  const availableFormats = formats.filter(({ value }) => value === 'wav' ? allowWav : !!nativeAudioRoute?.encodeM4a);
  const estimate = [['Format', description.format], ['Length', formatDuration(duration)], ['Est. size', description.estimatedSize]];

  return <View style={styles.page}>
    <Field label="File name">
      <TextInput {...creatorInputColors} accessibilityLabel="File name" value={settings.name} onChangeText={(name) => onSettings({ name })}
        autoCorrect={false} returnKeyType="done" style={creatorText.input} />
    </Field>
    {showVideo && <Field label="What to export">
      <SegmentedControl label="What to export" options={kinds} value={kind} onChange={onKind} />
      {!hasVideo && <Text style={styles.hint}>{"Video export appears once you've recorded a performance video."}</Text>}
    </Field>}
    {kind === 'video' ? <Text style={styles.hint}>Bakes your enhanced vocal & beat mix with sync trim/offset into MP4 when supported, or saves the original camera file.</Text> :
      <Field label="Format">{availableFormats.length > 0 ? <SegmentedControl label="Format" options={availableFormats} value={settings.format} onChange={(format) => onSettings({ format })} /> : <Text style={creatorText.body}>Audio export is unavailable for this account.</Text>}</Field>}
    {kind === 'audio' && availableFormats.length > 0 && <Field label="Quality">
      <SegmentedControl label="Quality" options={studioQuality ? qualities : qualities.slice(0, 2)} value={settings.quality} onChange={(quality) => onSettings({ quality })} />
    </Field>}

    <View style={styles.location}>
      <StudioIcon name="folder" size={icon.button} color={colors.mutedSilver} />
      <View style={styles.locationCopy}>
        <Text style={creatorText.caption}>Save to</Text>
        <Text style={styles.locationName}>{settings.location}</Text>
      </View>
    </View>
    <MatteCard inset style={styles.estimate}>
      {estimate.map(([label, value]) => <View key={label} style={styles.metric}>
        <Text style={styles.hint}>{label}</Text><Text style={styles.metricValue}>{value}</Text>
      </View>)}
    </MatteCard>
    <Text style={styles.note}>Your editable project stays in Projects, so you can come back and change it later.</Text>
  </View>;
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.screenX, paddingTop: spacing.sm, paddingBottom: spacing.lg, gap: 14 },
  field: { gap: spacing.sm },
  label: { ...creatorText.detail, fontFamily: typography.family.medium },
  hint: creatorText.caption,
  location: { minHeight: dims.touchTarget, paddingVertical: spacing.md, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center',
    gap: spacing.md, borderRadius: radius.button, backgroundColor: colors.graphite, borderColor: colors.hairlineStrong, borderWidth: 1 },
  locationCopy: { flex: 1, gap: spacing.xxs },
  locationName: { ...creatorText.body, fontSize: typography.size.bodySmall },
  estimate: { flexDirection: 'row', gap: spacing.sm, borderRadius: radius.button, borderColor: colors.hairline },
  metric: { flex: 1, gap: spacing.xs },
  metricValue: { ...creatorText.body, fontFamily: typography.family.semibold, fontSize: typography.size.bodySmall, fontVariant: ['tabular-nums'] },
  note: { ...creatorText.caption, lineHeight: typography.size.caption * typography.lineHeight.body },
});
