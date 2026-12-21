import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { useFonts } from 'expo-font';
import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Linking, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { supabase } from '@/services/supabase';
import { resumeGoogleLogin } from '@/services/googleLogin';
import { StatusToastProvider, useStatusToast } from '@/components/StatusToast';
import { MotionProvider } from '@/theme/MotionProvider';
import { colors, typography } from '@/theme/theme';

SplashScreen.preventAutoHideAsync().catch(() => {
  // The native splash may already be hidden during development refreshes.
});

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    [typography.family.regular]: Inter_400Regular,
    [typography.family.medium]: Inter_500Medium,
    [typography.family.semibold]: Inter_600SemiBold,
    [typography.family.bold]: Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) SplashScreen.hide();
    if (fontError) console.warn('Could not load Inter fonts.', fontError);
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar style="light" />
      <MotionProvider>
        <StatusToastProvider>
          <ListenerNavigation />
        </StatusToastProvider>
      </MotionProvider>
    </GestureHandlerRootView>
  );
}

function ListenerNavigation() {
  const toast = useStatusToast();
  useEffect(() => {
    const receive = (url: string | null | undefined) => {
      if (!url?.startsWith('sushifyyyy://listen?')) return;
      void resumeGoogleLogin(url).catch(() => toast('Sign in again to continue.', 'warn'));
    };
    void Linking.getInitialURL().then(receive).catch(() => undefined);
    const links = Linking.addEventListener('url', event => receive(event.url));
    const sync = (state: string) => {
      if (state === 'active') void supabase?.auth.startAutoRefresh();
      else void supabase?.auth.stopAutoRefresh();
    };
    sync(AppState.currentState ?? "active");
    const app = AppState.addEventListener('change', sync);
    return () => { app.remove(); links.remove(); void supabase?.auth.stopAutoRefresh(); };
  }, [toast]);
  return <Stack screenOptions={{ headerShown: false, animation: 'none', contentStyle: styles.root }}>
    <Stack.Screen name="index" />
    <Stack.Screen name="listen" />
  </Stack>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.obsidian },
});
