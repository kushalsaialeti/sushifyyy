import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, FadeIn, FadeInUp, type SharedValue, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { AppScreen } from '@/components/AppScreen';
import { StudioIcon } from '@/components/StudioIcon';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { supabase } from '@/services/supabase';
import { useMotionPreference } from '@/theme/MotionProvider';
import { colors, motion, radius, spacing, typography } from '@/theme/theme';

const imageEntrance = FadeIn.duration(motion.splash.imageInMs);
const titleEntrance = FadeInUp.duration(motion.splash.titleInMs).delay(motion.splash.titleDelayMs);

export default function LaunchRoute() {
  const router = useRouter();
  const { access } = useCreatorAccess();
  const signedIn = access.state === 'approved';
  const { reduceMotion } = useMotionPreference();
  const didContinue = useRef(false);
  const [shownAt] = useState(Date.now);
  const [skipRequested, setSkipRequested] = useState(false);
  const [image, setImage] = useState<string>();
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    void supabase.rpc('studio_splash_image').abortSignal(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted && typeof data === 'string'
        && data.length <= 131095 && data.startsWith('data:image/jpeg;base64,')) setImage(data);
    });
    return () => controller.abort();
  }, []);
  const next = useCallback(() => {
    if (didContinue.current) return;
    didContinue.current = true;
    router.replace(signedIn ? '/(tabs)/home' : '/(auth)/login');
  }, [router, signedIn]);

  useEffect(() => {
    if (access.state === 'checking') return;
    const skip = skipRequested || access.state === 'revoked' || access.state === 'offline' || access.state === 'storageError';
    const greetingHold = access.state === 'approved' ? motion.splash.greetingHoldMs : 0;
    const remaining = skip ? 0 : Math.max(greetingHold, motion.splash.holdMs - (Date.now() - shownAt));
    const timer = setTimeout(next, remaining);
    return () => clearTimeout(timer);
  }, [access.state, next, shownAt, skipRequested]);

  return <AppScreen>
    <Pressable accessibilityRole="button" accessibilityLabel="Continue" onPress={() => setSkipRequested(true)} style={styles.launch}>
      <Animated.Image source={require('../assets/studio-splash.png')} style={styles.image} resizeMode="contain"
        accessible={false} entering={reduceMotion ? undefined : imageEntrance} />
      <View style={styles.branding} aria-hidden>
        {image
          ? <Image source={{ uri: image }} style={styles.tile} resizeMode="cover" onError={() => setImage(undefined)} />
          : <View style={[styles.tile, styles.placeholder]}><StudioIcon name="wave" size={22} color={colors.mutedSilver} /></View>}
        <SplashSignal reduceMotion={reduceMotion} />
      </View>
      <Animated.View entering={reduceMotion ? undefined : titleEntrance} style={styles.copy}>
        <Text style={styles.wordmark}>Sushifyyyy</Text>
        <Text style={styles.tagline}>{access.state === 'approved' ? `Welcome back, ${access.creator.name.split(/\s+/)[0]}.` : 'Your Voice. Your Vibe. Your Stage.'}</Text>
      </Animated.View>
    </Pressable>
  </AppScreen>;
}

const signalHeights = [8, 14, 21, 26, 19, 13, 8];

function SplashSignal({ reduceMotion }: { reduceMotion: boolean }) {
  const phase = useSharedValue(0);
  useEffect(() => {
    phase.set(0);
    if (!reduceMotion) phase.set(withRepeat(withTiming(1, { duration: motion.splash.signalCycleMs, easing: Easing.linear }), -1));
    return () => cancelAnimation(phase);
  }, [phase, reduceMotion]);
  return <View style={styles.signal}>
    {signalHeights.map((height, index) => <SplashBar key={index} height={height} index={index} phase={phase} reduceMotion={reduceMotion} />)}
  </View>;
}

function SplashBar({ index, height, phase, reduceMotion }: { index: number; height: number; phase: SharedValue<number>; reduceMotion: boolean }) {
  const animated = useAnimatedStyle(() => ({
    transform: [{ scaleY: reduceMotion ? 1 : 0.65 + 0.35 * Math.sin(phase.get() * Math.PI * 2 + index * 0.9) }],
  }));
  return <Animated.View style={[styles.bar, { height }, animated]} />;
}

const styles = StyleSheet.create({
  launch: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, paddingHorizontal: spacing.screenX },
  image: { width: '86%', maxWidth: 340, maxHeight: '49%', aspectRatio: 1, borderRadius: radius.panel, overflow: 'hidden' },
  branding: { alignItems: 'center', gap: spacing.sm },
  tile: { height: 48, width: 48, borderRadius: radius.panel, borderWidth: 1, borderColor: colors.hairlineStrong },
  placeholder: { backgroundColor: colors.graphite, alignItems: 'center', justifyContent: 'center' },
  signal: { height: 26, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  bar: { width: spacing.xxs, borderRadius: radius.pill, backgroundColor: colors.electricCoral },
  copy: { alignItems: 'center', gap: spacing.sm },
  wordmark: {
    color: colors.porcelain,
    fontFamily: typography.family.semibold,
    fontSize: typography.size.display,
    letterSpacing: typography.letterSpacing.display * typography.size.display,
  },
  tagline: { textAlign: 'center', color: colors.mutedSilver, fontFamily: typography.family.regular, fontSize: typography.size.label },
});
