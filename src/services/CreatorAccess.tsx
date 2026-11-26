import { isAuthRetryableFetchError, isAuthSessionMissingError, type Session } from '@supabase/supabase-js';
import { openAuthSessionAsync } from 'expo-web-browser';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { demoCreator, initialStudioData, useCreatorStudio } from '@/store/creatorStudio';

import { openStudio } from './studioDatabase';
import { studioDemo, supabase } from './supabase';

type Creator = { id: string; email: string; name: string };
type Access =
  | { state: 'checking' | 'signedOut' | 'setup' | 'offline' | 'storageError' }
  | { state: 'pending' | 'revoked'; creator: Creator }
  | { state: 'approved'; creator: Creator; offline: boolean };
type SignInResult = 'checked' | 'cancelled' | 'invalid' | 'offline' | 'error';

type CreatorAccess = {
  access: Access;
  retry: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signInWithGoogle: () => Promise<SignInResult>;
  signOut: () => Promise<boolean>;
  signInDemo: () => void;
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
  const [access, setAccess] = useState<Access>(supabase ? { state: 'checking' } : { state: studioDemo ? 'signedOut' : 'setup' });
  const [writeFailed, setWriteFailed] = useState(false);
  const current = useRef<Access>(access);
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
      useCreatorStudio.setState({ ...initialStudioData(), activeExport: null, headphones: true, filter: 'all' });
      setWriteFailed(false);
    }
  }, []);

  const approve = useCallback((creator: Creator, demo: boolean) => {
    try {
      if (studio.current?.owner !== creator.id) {
        closeStudio();
        studio.current = { owner: creator.id, database: openStudio(creator.id, demo, setWriteFailed) };
      }
      studio.current.database.flush();
      publish({ state: 'approved', creator, offline: false });
    } catch {
      publish({ state: 'storageError' });
    }
  }, [closeStudio, publish]);

  const refresh = useCallback(async () => {
    const client = supabase;
    if (!client || signingOut.current) return;
    const attempt = ++request.current;
    let session: Session | null = null;
    function unavailable() {
      if (attempt !== request.current) return;
      const previous = current.current;
      if (previous.state === 'approved' && studio.current?.owner === previous.creator.id
        && (!session || session.user.id === previous.creator.id)) {
        studio.current.database.flush();
        publish({ ...previous, offline: true });
      } else if (previous.state !== 'revoked') {
        closeStudio();
        publish({ state: 'offline' });
      }
    }
    try {
      const result = await client.auth.getSession();
      if (attempt !== request.current) return;
      if (result.error && !isAuthSessionMissingError(result.error)) {
        if (isAuthRetryableFetchError(result.error)) unavailable();
        else {
          closeStudio();
          publish({ state: 'signedOut' });
        }
        return;
      }
      session = result.data.session;
      if (!session) {
        closeStudio();
        publish({ state: 'signedOut' });
        return;
      }
      const creator = creatorFor(session);
      const { data, error, status } = await client.from('creators').select('status').eq('id', creator.id).maybeSingle();
      if (attempt !== request.current) return;
      if (error) {
        if (status === 0 || status >= 500) unavailable();
        else {
          closeStudio();
          publish({ state: 'offline' });
        }
        return;
      }
      if (data?.status === 'approved') approve(creator, false);
      else {
        closeStudio();
        publish({ state: data?.status === 'revoked' ? 'revoked' : 'pending', creator });
      }
    } catch {
      unavailable();
    }
  }, [approve, closeStudio, publish]);

  useEffect(() => {
    const client = supabase;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const authListener = client?.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') invalidate();
      clearTimeout(timer);
      // Auth listeners run inside Supabase's session lock.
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
      invalidate();
      clearTimeout(timer);
      authListener?.data.subscription.unsubscribe();
      appListener.remove();
      if (client) void client.auth.stopAutoRefresh();
      closeStudio();
    };
  }, [closeStudio, invalidate, refresh]);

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
      if (supabase) {
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        if (error && !isAuthRetryableFetchError(error)) {
          const { data } = await supabase.auth.getSession();
          if (data.session) return false;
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

  function signInDemo() {
    if (studioDemo) approve({ id: 'demo', ...demoCreator }, true);
  }

  const retry = async () => {
    if (studioDemo) signInDemo();
    else await refresh();
  };

  return <AccessContext.Provider value={{ access, retry, signIn, signInWithGoogle, signOut, signInDemo }}>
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
