import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { BackHandler } from 'react-native';

import { useCreatorAccess } from '@/services/CreatorAccess';
import { defaultMedia, furthestStep, type ProjectMedia, type StudioStep } from '@/services/projectMedia';
import { defaultVocalEffects, enhancedPeaks, trimFor } from '@/services/vocalEditor';
import { type Project, useCreatorStudio } from '@/store/creatorStudio';

export function useStudioBack(back: () => void) {
  useFocusEffect(useCallback(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => listener.remove();
  }, [back]));
}

export function useStudioMedia(id: string) {
  const project = useCreatorStudio((state) => state.projects.find((item) => item.id === id));
  const media = useCreatorStudio((state) => state.projectMedia[id] ?? defaultMedia);
  const updateMedia = useCreatorStudio((state) => state.updateProjectMedia);
  const update = useCallback((fn: (current: ProjectMedia) => ProjectMedia) => updateMedia(id, fn), [id, updateMedia]);
  return { project, media, update };
}

export function useReachedStudioStep(id: string, current: StudioStep, minimum: StudioStep = current) {
  const reached = useCreatorStudio((state) => state.projects.find((project) => project.id === id)?.reachedStep ?? 'record');
  const reachStep = useCreatorStudio((state) => state.reachStep);
  useFocusEffect(useCallback(() => {
    reachStep(id, minimum);
  }, [id, minimum, reachStep]));
  return furthestStep(reached, minimum);
}

export function useProjectVocalTrack({ id, dur }: Project) {
  const take = useCreatorStudio((state) => state.takes[id]);
  const history = useCreatorStudio((state) => state.editorHistories[id]);
  const { access } = useCreatorAccess();
  const allowNoise = access.state === 'approved' && !!access.features.noise;
  const allowStrong = access.state === 'approved' && !!access.features.strong;
  const effects = history?.snapshots[history.index] ?? defaultVocalEffects;
  return useMemo(() => {
    const source = take?.peaks ?? [];
    const { start, end } = trimFor(effects, dur);
    const duration = end - start;
    if (dur <= 0) return { duration: 0, peaks: [], take, effects };
    const peaks = enhancedPeaks(source, dur, effects).slice(Math.floor(start / dur * source.length), Math.ceil(end / dur * source.length));
    return { duration, peaks, take, effects: { ...effects, noise: !allowNoise ? 'natural' as const : !allowStrong && effects.noise === 'strong' ? 'clean' as const : effects.noise } };
  }, [dur, effects, take, allowNoise, allowStrong]);
}
