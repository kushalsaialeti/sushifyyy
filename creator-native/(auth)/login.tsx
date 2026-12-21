import { Redirect, useRouter } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';

import { AppScreen } from '@/components/AppScreen';
import { Banner } from '@/components/Banner';
import { ButtonSurface } from '@/components/ButtonSurface';
import { creatorInputColors, creatorText } from '@/components/CreatorScreenElements';
import { MatteCard } from '@/components/MatteCard';
import { PrimaryGlossyButton } from '@/components/PrimaryGlossyButton';
import { SecondaryButton } from '@/components/SecondaryButton';
import { StudioIcon } from '@/components/StudioIcon';
import { useStatusToast } from '@/components/StatusToast';
import { useCreatorAccess } from '@/services/CreatorAccess';
import { useMotionPreference } from '@/theme/MotionProvider';
import { colors, dims, icon, radius, spacing, typography } from '@/theme/theme';

type LoginState = 'idle' | 'loading' | 'error' | 'invalid' | 'offline';

export default function LoginRoute() {
  const router = useRouter();
  const { access, retry, signIn, signInWithGoogle, signOut, requestStudioAccess } = useCreatorAccess();
  const toast = useStatusToast();
  const { reduceMotion } = useMotionPreference();
  const passwordField = useRef<ComponentRef<typeof TextInput>>(null);
  const pendingRequest = useRef(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<LoginState>('idle');
  const loading = state === 'loading' || access.state === 'checking';

  if (access.state === 'approved') return <Redirect href="/(tabs)/home" />;

  async function submit(method: 'email' | 'google') {
    if (loading || pendingRequest.current || access.state === 'setup') return;
    Keyboard.dismiss();
    pendingRequest.current = true;
    setState('loading');
    try {
      const result = method === 'email' ? await signIn(email, password) : await signInWithGoogle();
      if (result === 'checked') setPassword('');
      setState(result === 'checked' || result === 'cancelled' ? 'idle' : result);
    } finally {
      pendingRequest.current = false;
    }
  }

  async function useAnotherAccount() {
    if (await signOut()) {
      setEmail('');
      setPassword('');
      setState('idle');
    } else toast('Could not sign out. Try again.', 'warn');
  }

  if (access.state === 'revoked') {
    return <AppScreen>
      <View style={styles.revoked}>
        <View style={styles.revokedLock}><StudioIcon name="lock" size={icon.hero} color={colors.electricCoral} /></View>
        <Text accessibilityRole="header" style={styles.revokedTitle}>Studio access was removed</Text>
        <Text style={styles.revokedCopy}>Your projects are still on this phone, but recording and exporting are paused. Contact the Super Admin if this is a mistake.</Text>
        <SecondaryButton label="Sign out" onPress={useAnotherAccount} />
      </View>
    </AppScreen>;
  }

  const pendingEmail = access.state === 'pending' || access.state === 'listener' ? access.creator.email : email.trim();
  const unavailable = access.state === 'setup' || access.state === 'storageError';
  const fieldStyle = [creatorText.input, state === 'invalid' && styles.invalidInput];
  return <AppScreen scroll keyboardAvoiding scrollContentStyle={styles.scroll}>
    <View style={styles.page}>
      <View style={styles.brand}>
        <View style={styles.brandIcon}><StudioIcon name="wave" size={icon.hero} color={colors.signalCrimson} /></View>
        <View style={styles.field}>
          <Text accessibilityRole="header" style={styles.wordmark}>Sushifyyyy</Text>
          <Text style={styles.tagline}>Your Voice. Your Vibe. Your Stage.</Text>
        </View>
      </View>

      {access.state === 'checking' ? <View style={styles.checking} accessibilityLiveRegion="polite">
        {!reduceMotion && <ActivityIndicator color={colors.porcelain} />}
        <Text style={creatorText.detail}>Checking access…</Text>
      </View> : access.state === 'pending' || access.state === 'listener' ? <MatteCard padding={22} style={styles.pending}>
        <View style={styles.lockTile}><StudioIcon name="lock" size={icon.nav} /></View>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.pendingTitle}>{access.state === 'pending' ? 'Studio access is pending' : 'Become a creator'}</Text>
        <Text style={styles.pendingCopy}>{pendingEmail} · {access.state === 'pending' ? 'Your request is with the admin. You can keep listening while you wait.' : 'Ask the admin for recording and publishing access with this account.'}</Text>
        {access.state === 'pending' ? <SecondaryButton label="Check approval" onPress={retry} /> : <SecondaryButton label="Request creator access" onPress={() => {
          void requestStudioAccess().then(() => toast('Creator request sent to the admin')).catch((error: Error) => toast(error.message, 'warn'));
        }} />}
        <PrimaryGlossyButton label="Use another account" onPress={useAnotherAccount} />
      </MatteCard> : <View style={styles.form}>
        {access.state === 'reauth' && <Banner icon="lock" message="Connect to the internet and sign in again to renew access on this phone for 14 days." />}
        {(state === 'offline' || access.state === 'offline') && <Banner icon="wifiOff" message="Can't reach Sushifyyyy right now. Check your connection and try again." />}
        {access.state === 'offline' && <SecondaryButton label="Retry access check" onPress={retry} />}
        {state === 'error' && <Banner message="Could not sign in. Try again or use another sign-in method." />}
        {access.state === 'setup' && <Banner message="Sign-in isn’t configured for this build. Contact the Super Admin." />}
        {access.state === 'storageError' && <>
          <Banner message="Could not open this Studio’s local storage. Check the available space on your phone and try again." />
          <PrimaryGlossyButton label="Try again" onPress={retry} />
          <SecondaryButton label="Use another account" onPress={useAnotherAccount} />
        </>}
        <View style={styles.field}>
          <Text style={styles.label}>Email</Text>
          <TextInput {...creatorInputColors} accessibilityLabel="Email" style={fieldStyle} value={email} onChangeText={setEmail} keyboardType="email-address"
            spellCheck={false} autoCapitalize="none" autoCorrect={false} autoComplete="email" editable={!loading && !unavailable}
            returnKeyType="next" onSubmitEditing={() => passwordField.current?.focus()} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Password</Text>
          <TextInput {...creatorInputColors} ref={passwordField} accessibilityLabel="Password" style={fieldStyle} value={password} onChangeText={setPassword}
            placeholder="Your password" placeholderTextColor={colors.textTertiary} secureTextEntry autoComplete="off"
            autoCapitalize="none" editable={!loading && !unavailable} returnKeyType="go" onSubmitEditing={() => void submit('email')} />
        </View>
        {state === 'invalid' && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{"That email and password don't match. Try again."}</Text>}
        <PrimaryGlossyButton label={loading ? 'Checking access…' : 'Sign in'} loading={loading} disabled={unavailable} onPress={() => void submit('email')} />
        <View style={styles.or} aria-hidden><View style={styles.divider} /><Text style={styles.quiet}>or</Text><View style={styles.divider} /></View>
        <ButtonSurface accessibilityLabel="Continue with Google" disabled={loading || unavailable} onPress={() => void submit('google')} faceStyle={styles.google}>
          <View style={styles.googleBadge} aria-hidden><Text style={styles.googleLetter}>G</Text></View>
          <Text style={creatorText.body}>Continue with Google</Text>
        </ButtonSurface>
        <MatteCard inset padding={14} style={styles.privacy}>
          <StudioIcon name="lock" size={16} color={colors.mutedSilver} />
          <Text style={styles.privacyCopy}>Signing in here requests creator access. You can listen without Studio approval.</Text>
        </MatteCard>
      </View>}
      <SecondaryButton icon="music" label="Back to listening" onPress={() => router.dismissTo('/listen')} />

    </View>
  </AppScreen>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1 },
  page: { flexGrow: 1, paddingHorizontal: spacing.xxl, paddingTop: dims.transportSecondary, paddingBottom: spacing.xxxl, gap: 22 },
  brand: { gap: 14, alignItems: 'flex-start' },
  brandIcon: { width: dims.input.height, height: dims.input.height, borderRadius: radius.button, backgroundColor: colors.graphite,
    borderColor: colors.hairlineStrong, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  wordmark: { color: colors.porcelain, fontFamily: typography.family.semibold, fontSize: typography.size.display,
    letterSpacing: typography.letterSpacing.display * typography.size.display },
  tagline: { color: colors.mutedSilver, fontFamily: typography.family.regular, fontSize: typography.size.body },
  form: { gap: 14 },
  field: { gap: 6 },
  label: { ...creatorText.detail, fontFamily: typography.family.medium },
  invalidInput: { borderColor: colors.signalCrimson },
  error: { ...creatorText.detail, color: colors.electricCoral },
  or: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  divider: { flex: 1, height: 1, backgroundColor: colors.hairlineStrong },
  quiet: { ...creatorText.caption, color: colors.textTertiary },
  google: { minHeight: dims.input.height, borderRadius: radius.button, borderWidth: 1, borderColor: colors.ashSilver,
    backgroundColor: colors.graphite, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, padding: spacing.sm },
  googleBadge: { width: icon.nav, height: icon.nav, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.porcelain, alignItems: 'center', justifyContent: 'center' },
  googleLetter: { ...creatorText.caption, color: colors.porcelain, fontFamily: typography.family.bold },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: radius.input },
  privacyCopy: { ...creatorText.caption, flex: 1, lineHeight: typography.size.caption * typography.lineHeight.body },
  pending: { gap: spacing.md, borderRadius: spacing.xxl, borderColor: colors.hairlineStrong },
  lockTile: { width: dims.touchTarget, height: dims.touchTarget, borderRadius: radius.input, backgroundColor: colors.graphiteElevated, alignItems: 'center', justifyContent: 'center' },
  pendingTitle: { ...creatorText.section, fontSize: 20 },
  pendingCopy: { ...creatorText.detail, fontSize: typography.size.bodySmall, lineHeight: typography.size.bodySmall * typography.lineHeight.body },
  checking: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  revoked: { flex: 1, padding: spacing.xxl, gap: spacing.md, alignItems: 'center', justifyContent: 'center' },
  revokedLock: { width: dims.createButton.size, height: dims.createButton.size, borderRadius: radius.pill,
    backgroundColor: colors.graphiteElevated, borderColor: colors.ashSilver, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  revokedTitle: { ...creatorText.section, textAlign: 'center' },
  revokedCopy: { ...creatorText.caption, textAlign: 'center', lineHeight: typography.size.caption * typography.lineHeight.body },
});
