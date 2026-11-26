import { createContext, type PropsWithChildren, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useCreatorStudio } from '@/store/creatorStudio';

type MotionPreference = {
  reduceMotion: boolean;
  preference: boolean;
  setPreference: (value: boolean) => void;
};

const MotionContext = createContext<MotionPreference>({
  reduceMotion: false,
  preference: false,
  setPreference: () => undefined,
});

export function MotionProvider({ children }: PropsWithChildren) {
  const initialSystemSetting = useReducedMotion();
  const [systemReduced, setSystemReduced] = useState(initialSystemSetting);
  const preference = useCreatorStudio((state) => state.preferences.reduceMotion);
  const setPreferences = useCreatorStudio((state) => state.setPreferences);

  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      pending = false;
      setSystemReduced(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (pending) setSystemReduced(enabled);
    }).catch(() => undefined);
    return () => {
      pending = false;
      subscription.remove();
    };
  }, []);

  return <MotionContext.Provider value={{ reduceMotion: systemReduced || preference, preference, setPreference: (value) => setPreferences({ reduceMotion: value }) }}>
    {children}
  </MotionContext.Provider>;
}

export function useMotionPreference() {
  return useContext(MotionContext);
}
