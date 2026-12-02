import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics';
import { type Href, useRouter } from 'expo-router';

import { type Project, useCreatorStudio } from '@/store/creatorStudio';

import type { StudioStep } from '@/services/projectMedia';

export function studioRoute(projectId: string, step: StudioStep | 'studio' | 'video/camera' | 'video/sync'): Href {
  return { pathname: `/studio/[projectId]/${step}`, params: { projectId } } as Href;
}

export function projectEntryRoute(project: Pick<Project, 'id' | 'dur'>) {
  return studioRoute(project.id, 'studio');
}

export function useStartRecording(withHaptics = true) {
  const router = useRouter();
  const createDraft = useCreatorStudio((state) => state.createDraft);
  const haptics = useCreatorStudio((state) => state.preferences.haptics);
  return (replace = false) => {
    if (withHaptics && haptics) void impactAsync(ImpactFeedbackStyle.Light).catch(() => undefined);
    const route = studioRoute(createDraft().id, 'studio');
    if (replace) router.replace(route);
    else router.push(route);
  };
}
