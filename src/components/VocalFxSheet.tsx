import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/BottomSheet';
import { creatorText } from '@/components/CreatorScreenElements';
import { SecondaryButton } from '@/components/SecondaryButton';
import { SegmentedControl } from '@/components/SegmentedControl';
import { StudioIcon } from '@/components/StudioIcon';
import { VocalEffectGroups } from '@/components/VocalEffectGroups';
import { matchingVocalPreset, vocalPresets, type Trim, type VocalEffects } from '@/services/vocalEditor';
import { colors, dims, icon, radius, spacing, typography } from '@/theme/theme';

const tabs = [
  { value: 'presets', label: 'FX Presets' },
  { value: 'custom', label: 'Fine-Tune' },
] as const;

export function VocalFxSheet({
  visible,
  committed,
  effects,
  trim,
  committedTrim,
  duration,
  allowNoise,
  allowStrong,
  onPreview,
  onCommit,
  onRestoreDefaults,
  onClose,
}: {
  visible: boolean;
  committed: VocalEffects;
  effects: VocalEffects;
  trim: Trim;
  committedTrim: Trim;
  duration: number;
  allowNoise: boolean;
  allowStrong: boolean;
  onPreview: (patch: Partial<VocalEffects> | null) => void;
  onCommit: (patch: Partial<VocalEffects>) => void;
  onRestoreDefaults: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]['value']>('presets');
  const activePreset = matchingVocalPreset(committed);

  return (
    <BottomSheet visible={visible} title="Vocal FX" onClose={onClose}>
      <View style={styles.container}>
        <SegmentedControl label="Vocal FX mode" options={tabs} value={tab} onChange={setTab} />
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {tab === 'presets' ? (
            <View style={styles.presetGrid}>
              {vocalPresets.map((preset) => {
                const selected = activePreset === preset.id;
                return (
                  <Pressable
                    key={preset.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => onCommit(preset.patch)}
                    style={({ pressed }) => [
                      styles.presetCard,
                      selected && styles.presetSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.presetTop}>
                      <StudioIcon
                        name={selected ? 'check' : 'wave'}
                        size={icon.inline}
                        color={selected ? colors.textOnLight : colors.signalCrimson}
                      />
                      <Text style={[styles.presetName, selected && styles.presetNameSelected]}>{preset.name}</Text>
                    </View>
                    <Text style={[styles.presetTagline, selected && styles.presetTaglineSelected]} numberOfLines={2}>
                      {preset.tagline}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={styles.fineTune}>
              <VocalEffectGroups
                committed={committed}
                effects={effects}
                trim={trim}
                committedTrim={committedTrim}
                duration={duration}
                initiallyOpen="space"
                allowNoise={allowNoise}
                allowStrong={allowStrong}
                onPreview={onPreview}
                onCommit={onCommit}
              />
            </View>
          )}
        </ScrollView>
        <SecondaryButton label="Restore defaults" onPress={onRestoreDefaults} />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.md, maxHeight: 480 },
  scroll: { maxHeight: 340 },
  scrollContent: { paddingBottom: spacing.sm },
  presetGrid: { gap: spacing.sm },
  presetCard: {
    minHeight: dims.touchTarget,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
    backgroundColor: colors.graphiteElevated,
    gap: 4,
  },
  presetSelected: {
    backgroundColor: colors.porcelain,
    borderColor: colors.porcelain,
  },
  pressed: { opacity: 0.85 },
  presetTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  presetName: {
    ...creatorText.detail,
    color: colors.porcelain,
    fontFamily: typography.family.semibold,
  },
  presetNameSelected: { color: colors.textOnLight },
  presetTagline: { ...creatorText.caption, color: colors.mutedSilver },
  presetTaglineSelected: { color: colors.textOnLightMuted },
  fineTune: { gap: spacing.xs },
});
