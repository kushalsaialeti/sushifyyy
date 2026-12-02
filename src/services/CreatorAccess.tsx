import { isAuthRetryableFetchError, isAuthSessionMissingError, type Session } from '@supabase/supabase-js';
import { openAuthSessionAsync } from 'expo-web-browser';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { initialStudioData, useCreatorStudio } from '@/store/creatorStudio';

import { offlineWindow, readGrant, sessionIdentity, storeGrant, validGrant, type DeviceGrant } from './offlineAccess';
import { openStudio } from './studioDatabase';
import { supabase } from './supabase';
import { type StudioFeatures } from './studioFeatures';

type Creator = { id: string; email: string; name: string };
type Access =
  | { state: 'checking' | 'signedOut' | 'reauth' | 'setup' | 'offline' | 'storageError' }
  | { state: 'pending' | 'revoked'; creator: Creator }
  | { state: 'approved'; creator: Creator; offline: boolean; features: StudioFeatures };
type SignInResult = 'checked' | 'cancelled' | 'invalid' | 'offline' | 'error';

type CreatorAccess = {
  access: Access;
  retry: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signInWithGoogle: () => Promise<SignInResult>;
  signOut: () => Promise<boolean>;
  commitLocalMutation: (change: () => boolean) => boolean;
};

const redirectTo = 'sushifyyyy://login';
const AccessContext = createContext<CreatorAccess | null>(null);

function creatorFor(session: Session): Creator {
  const { id, email = '', user_metadata } = session.user;
  const displayName = user_metadata.full_name ?? user_metadata.name;
  return { id, email, name: typeof displayName === 'string' && displayName.trim() ? displayName.trim() : email.split('@')[0] || 'Creator' };
}

function signInError(error: { status?: number; code?: string } | null): SignInResult {
  if (error?.code === 'invalid_credentials' || error?.code === 'email_not_confirmed') return 'invalid';
  if (isAuthRetryableFetchError(error) || (error?.status && error.status >= 500)) return 'offline';
  return 'error';
}

export function CreatorAccessProvider({ children }: PropsWithChildren) {
  const [access, setAccess] = useState<Access>(supabase ? { state: 'checking' } : { state: 'setup' });
  const [writeFailed, setWriteFailed] = useState(false);
  const current = useRef<Access>(access);
  const deadline = useRef(0);
  const request = useRef(0);
  const signingOut = useRef(false);
  const studio = useRef<{ owner: string; database: ReturnType<typeof openStudio> } | null>(null);

  const invalidate = useCallback(() => { ++request.current; }, []);

  const publish = useCallback((next: Access) => {
    current.current = next;
    setAccess(next);
  }, []);

  const closeStudio = useCallback(() => {
    const open = studio.current;
    if (!open) return;
    studio.current = null;
    try {
      open.database.close();
    } catch {
      // Route access must still be removed if the native handle fails to close.
    } finally {
      useCreatorStudio.setState({ ...initialStudioData(), activeExport: null, filter: 'all' });
      setWriteFailed(false);
    }
  }, []);

  const approve = useCallback((creator: Creator, features: StudioFeatures, offline = false) => {
    try {
      if (studio.current?.owner !== creator.id) {
        closeStudio();
        studio.current = { owner: creator.id, database: openStudio(creator.id, setWriteFailed) };
      }
      studio.current.database.flush();
      publish({ state: 'approved', creator, features, offline });
    } catch {
      publish({ state: 'storageError' });
    }
  }, [closeStudio, publish]);

  const refresh = useCallback(async () => {
    const client = supabase;
    if (!client || signingOut.current) return;
    const attempt = ++request.current;
    let session: Session | null = null;
    let cached: DeviceGrant | null = null;
    function lock(state: 'signedOut' | 'reauth' = 'signedOut') {
      deadline.current = 0;
      closeStudio();
      publish({ state });
    }
    function unavailable() {
      if (attempt !== request.current) return;
      if (cached && validGrant(cached) && (!session || (session.user.id === cached.creator.id &&
          sessionIdentity(session.access_token).sessionId === cached.sessionId))) {
        deadline.current = cached.authenticatedAt + offlineWindow;
        approve(cached.creator, cached.features, true);
      } else if (cached) lock('reauth');
      else { closeStudio(); publish({ state: 'offline' }); }
    }
    try {
      cached = await readGrant();
      if (attempt !== request.current) return;
      if (cached && !validGrant(cached)) {
        lock('reauth');
        cached = { ...cached, blocked: true };
        await storeGrant(cached);
        if (attempt !== request.current) return;
      }
      const result = await client.auth.getSession();
      if (attempt !== request.current) return;
      if (result.error && !isAuthSessionMissingError(result.error)) {
        if (isAuthRetryableFetchError(result.error)) unavailable();
        else {
          await storeGrant(null);
          if (attempt === request.current) lock();
        }
        return;
      }
      session = result.data.session;
      if (!session) {
        await storeGrant(null);
        if (attempt === request.current) lock();
        return;
      }
      const identity = sessionIdentity(session.access_token);
      const now = Date.now();
      if (!identity.sessionId || !identity.authenticatedAt || now < identity.authenticatedAt ||
          Math.max(now, identity.issuedAt) >= identity.authenticatedAt + offlineWindow ||
          (cached?.sessionId === identity.sessionId && (cached.blocked || cached.checkedAt > now))) {
        lock('reauth');
        return;
      }
      if (cached && (cached.creator.id !== session.user.id || cached.sessionId !== identity.sessionId)) {
        cached = null;
        closeStudio();
        publish({ state: 'checking' });
        await storeGrant(null);
        if (attempt !== request.current) return;
      }
      const creator = creatorFor(session);
      const { data, error, status } = await client.from('creators').select('status').eq('id', creator.id).maybeSingle();
      if (attempt !== request.current) return;
      if (error) {
        if (status === 0 || status >= 500) unavailable();
        else {
          cached = null;
          await storeGrant(null);
          if (attempt === request.current) lock();
        }
        return;
      }
      if (data?.status === 'approved') {
        const flags = await client.rpc('studio_features');
        if (attempt !== request.current) return;
        if (flags.error) {
          if (flags.status === 0 || flags.status >= 500) unavailable();
          else { cached = null; await storeGrant(null); if (attempt === request.current) lock(); }
          return;
        }
        if (flags.data) {
          const grant = { creator, features: flags.data as StudioFeatures, ...identity, checkedAt: Date.now() };
          if (!validGrant(grant)) { lock(); return; }
          await storeGrant(grant);
          if (attempt !== request.current) return;
          deadline.current = identity.authenticatedAt + offlineWindow;
          approve(creator, grant.features);
        }
        else {
          const latest = await client.from('creators').select('status').eq('id', creator.id).maybeSingle();
          if (attempt !== request.current) return;
          closeStudio();
          cached = null;
          await storeGrant(null);
          if (attempt !== request.current) return;
          publish({ state: latest.data?.status === 'revoked' ? 'revoked' : 'pending', creator });
        }
      }
      else {
        closeStudio();
        cached = null;
        await storeGrant(null);
        if (attempt !== request.current) return;
        publish({ state: data?.status === 'revoked' ? 'revoked' : 'pending', creator });
      }
    } catch (error) {
      if (attempt !== request.current) return;
      if (isAuthRetryableFetchError(error) || (error instanceof TypeError && /network|fetch/i.test(error.message))) unavailable();
      else { closeStudio(); publish({ state: 'storageError' }); }
    }
  }, [approve, closeStudio, publish]);

  useEffect(() => {
    const client = supabase;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let mounted = true;
    async function acceptInvite(value: string | null | undefined) {
      if (!mounted || !client || !value) return;
      const url = new URL(value);
      if (url.protocol !== 'sushifyyyy:' || url.hostname !== 'login') return;
      const invite = new URLSearchParams(url.hash.slice(1));
      const token_hash = url.searchParams.get('token_hash');
      if (url.searchParams.get('type') !== 'invite' && invite.get('type') !== 'invite') return;
      const { data } = await client.auth.getSession();
      if (!mounted || data.session) return;
      if (token_hash && url.searchParams.get('type') === 'invite') {
        await client.auth.verifyOtp({ type: 'invite', token_hash });
      } else if (invite.get('type') === 'invite') {
        const access_token = invite.get('access_token');
        const refresh_token = invite.get('refresh_token');
        if (access_token && refresh_token) await client.auth.setSession({ access_token, refresh_token });
      }
    }
    void Linking.getInitialURL().then(acceptInvite).catch(() => undefined);
    const links = Linking.addEventListener('url', ({ url }) => { void acceptInvite(url).catch(() => undefined); });
    const authListener = client?.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        invalidate();
        deadline.current = 0;
        closeStudio();
        publish({ state: 'signedOut' });
        void storeGrant(null).catch(() => undefined);
      }
      clearTimeout(timer);
      // Let Supabase finish notifying listeners before reading the session again.
      timer = setTimeout(() => void refresh(), 0);
    });
    const appListener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (client) void client.auth.startAutoRefresh();
        studio.current?.database.flush();
        void refresh();
      } else if (state === 'background') {
        if (client) void client.auth.stopAutoRefresh();
        studio.current?.database.flush();
      }
    });
    if (client && AppState.currentState === 'active') void client.auth.startAutoRefresh();
    return () => {
      mounted = false;
      links.remove();
      invalidate();
      clearTimeout(timer);
      authListener?.data.subscription.unsubscribe();
      appListener.remove();
      if (client) void client.auth.stopAutoRefresh();
      closeStudio();
    };
  }, [closeStudio, invalidate, publish, refresh]);

  useEffect(() => {
    if (access.state !== 'approved') return;
    const expire = () => {
      invalidate();
      deadline.current = 0;
      closeStudio();
      publish({ state: 'reauth' });
    };
    const expiry = setTimeout(expire, Math.max(0, deadline.current - Date.now()));
    const check = setInterval(() => {
      if (AppState.currentState === 'active') {
        if (Date.now() >= deadline.current) expire();
        else void refresh();
      }
    }, 60_000);
    return () => { clearTimeout(expiry); clearInterval(check); };
  }, [access, closeStudio, invalidate, publish, refresh]);

  async function signIn(email: string, password: string): Promise<SignInResult> {
    if (!supabase) return 'error';
    if (!email.trim() || !password) return 'invalid';
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return signInError(error);
      await refresh();
      return 'checked';
    } catch {
      return 'error';
    }
  }

  async function signInWithGoogle(): Promise<SignInResult> {
    if (!supabase) return 'error';
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } });
      if (error || !data.url) return signInError(error);
      const result = await openAuthSessionAsync(data.url, redirectTo);
      if (result.type !== 'success') return 'cancelled';
      const callback = new URL(result.url);
      if (callback.protocol !== 'sushifyyyy:' || callback.hostname !== 'login' || (callback.pathname && callback.pathname !== '/')) return 'error';
      const code = callback.searchParams.get('code');
      if (!code) return 'error';
      const exchange = await supabase.auth.exchangeCodeForSession(code);
      if (exchange.error) return signInError(exchange.error);
      await refresh();
      return 'checked';
    } catch {
      return 'error';
    }
  }

  async function signOut() {
    if (signingOut.current) return false;
    if (studio.current && !studio.current.database.flush()) return false;
    signingOut.current = true;
    invalidate();
    try {
      const grant = await readGrant();
      await storeGrant(grant ? { ...grant, blocked: true } : null);
      deadline.current = 0;
      if (supabase) {
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        if (error && !isAuthRetryableFetchError(error)) {
          const { data } = await supabase.auth.getSession();
          if (data.session) { closeStudio(); publish({ state: 'signedOut' }); return true; }
        }
      }
      closeStudio();
      publish({ state: 'signedOut' });
      return true;
    } catch {
      return false;
    } finally {
      signingOut.current = false;
    }
  }

  function commitLocalMutation(change: () => boolean) {
    const open = studio.current;
    if (!open || Date.now() >= deadline.current || !open.database.flush()) return false;
    const original = useCreatorStudio.getState();
    if (!change()) return false;
    if (open.database.flush()) return true;
    useCreatorStudio.setState(original);
    return false;
  }

  return <AccessContext.Provider value={{ access, retry: refresh, signIn, signInWithGoogle, signOut, commitLocalMutation }}>
    <StudioWriteStatus.Provider value={writeFailed}>{children}</StudioWriteStatus.Provider>
  </AccessContext.Provider>;
}

const StudioWriteStatus = createContext(false);

export function useCreatorAccess() {
  const context = useContext(AccessContext);
  if (!context) throw new Error('CreatorAccessProvider is missing');
  return context;
}

export function useStudioWriteFailed() {
  return useContext(StudioWriteStatus);
}
