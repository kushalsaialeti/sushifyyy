import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { PublishingVerification } from './PublishingVerification';
import type { Factor, Session } from '@supabase/supabase-js';

import { SongCatalog } from '../../admin-web/src/SongCatalog';
import { callback, client, invoke } from './client';
import { Recorder } from './Recorder';
import { Videos } from './Videos';
import '../../admin-web/src/styles.css';
import './studio.css';

function Login() {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function login(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!client || busy) return;
    setBusy(true); setNotice('');
    try {
      if (!event) {
        const { error } = await client.auth.signInWithOAuth({ provider: 'google',
          options: { redirectTo: callback, queryParams: { prompt: 'select_account' } } });
        if (error) throw error;
        return;
      }
      const form = new FormData(event.currentTarget);
      const credentials = { email: String(form.get('email')).trim(), password: String(form.get('password')) };
      const { error } = signup ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: callback } })
        : await client.auth.signInWithPassword(credentials);
      if (error) throw error;
      if (signup) setNotice('Check your email to confirm the account, then sign in here.');
    } catch { setNotice('Could not sign in. Check your details and connection, then retry.'); }
    finally { setBusy(false); }
  }
  return <div className="entry"><section className="stack">
    <span className="eyebrow">Creator Studio</span>
    <h1>From first take<br/>to final track.</h1>
    <p>Record and edit on this device. Publish your finished music, lyrics and videos when you’re ready.</p>
    <p>Studio access requires approval. Your listener account works independently.</p>
  </section><form className="panel stack" onSubmit={login}>
    <h2>{signup ? 'Create an account' : 'Sign in to Studio'}</h2>
    <button type="button" disabled={busy} onClick={() => void login()}>Continue with Google</button>
    <label>Email<input type="email" name="email" autoComplete="email" required /></label>
    <label>Password<input type="password" name="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 10 : 1} /></label>
    <button className="primary" disabled={busy}>{signup ? 'Create account' : 'Sign in with email'}</button>
    <button type="button" disabled={busy} onClick={() => { setSignup(!signup); setNotice(''); }}>{signup ? 'Already registered? Sign in' : 'Create an email account'}</button>
    <p role="status">{notice}</p>
  </form></div>;
}

type Features = Record<string, boolean>;
function Account({ session }: { session: Session }) {
  const [status, setStatus] = useState('checking');
  const [features, setFeatures] = useState<Features>({});
  const [factors, setFactors] = useState<Factor[]>([]);
  const [revision, setRevision] = useState(0);
  const [mix, setMix] = useState<File>();
  const [page, setPage] = useState('Record');
  const [notice, setNotice] = useState('');
  const id = session.user.id;
  useEffect(() => {
    let active = true, checking = false;
    async function verify() {
      if (!client || checking) return;
      checking = true;
      try {
        const user = await client.auth.getUser();
        if (user.error || user.data.user?.id !== id) throw Error();
        const role = await client.from('creators').select('status').eq('id', id).maybeSingle();
        if (role.error) throw role.error;
        const flags = role.data?.status === 'approved' ? await client.rpc('studio_features') : null;
        if (flags && (flags.error || !flags.data)) throw Error();
        const enrolled = user.data.user.factors?.filter(f => f.factor_type === 'totp' && f.status === 'verified') ?? [];
        const assurance = flags && enrolled.length ? await client.auth.mfa.getAuthenticatorAssuranceLevel() : null;
        if (assurance?.error) throw assurance.error;
        if (active) {
          setFactors(assurance && assurance.data.currentLevel !== 'aal2' ? enrolled : []);
          setFeatures(flags?.data ?? {});
          setStatus(role.data?.status ?? 'new');
        }
      } catch {
        if (active) setStatus(old => old === 'approved' || old === 'offline' ? 'offline' : 'unavailable');
      }
      finally { checking = false; }
    }
    void verify();
    const timer = setInterval(verify, 60000);
    window.addEventListener('focus', verify);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', verify); };
  }, [id, revision]);
  async function request() {
    setStatus('checking');
    try { await invoke('song-catalog', { action: 'requestStudio' }); setRevision(n => n + 1); }
    catch { setStatus('unavailable'); }
  }
  const tabs = features.video ? ['Record', 'Music & lyrics', 'Videos'] : ['Record', 'Music & lyrics'];
  return <>
    <div className="row between wrap"><p>{session.user.email}</p>
      <button onClick={async () => {
        if (!window.confirm('Sign out and close this workspace? Save any unsaved recordings first.')) return;
        const result = await client!.auth.signOut({ scope: 'local' });
        if (result.error) setNotice('Could not sign out. Reconnect and retry.');
      }}>Sign out</button>
    </div>
    {notice && <p role="alert">{notice}</p>}
    {status === 'offline' && <p role="alert">Connection lost. Save a local draft. Publishing requires access verification.</p>}
    {status !== 'approved' && status !== 'offline' ? <section className="panel stack">
      <h1>{{ checking: 'Checking access…', new: 'Request creator access', pending: 'Awaiting admin approval',
        revoked: 'Access revoked', unavailable: 'Reconnect to verify access' }[status] ?? 'Studio unavailable'}</h1>
      {status === 'new' && <button className="primary" onClick={request}>Send request to admin</button>}
      {status === 'pending' && <p>An administrator can approve the request in the Creators panel.</p>}
      {status !== 'checking' && <button onClick={() => setRevision(n => n + 1)}>Check access again</button>}
    </section> : factors.length ? <PublishingVerification factors={factors} refresh={() => setRevision(n => n + 1)} /> : <>
      <nav hidden={status === 'offline'} className="row wrap">{tabs.map(tab => <button key={tab} className={page === tab ? 'primary' : ''} onClick={() => setPage(tab)}>{tab}</button>)}</nav>
      <div hidden={status !== 'offline' && page !== 'Record'}><Recorder owner={id} features={features} onMix={file => { setMix(file); setPage('Music & lyrics'); }} /></div>
      <div hidden={status === 'offline' || page !== 'Music & lyrics'}><SongCatalog client={client!} recording={mix} /></div>
      {status === 'approved' && features.video && page === 'Videos' && <Videos />}
    </>}
  </>;
}

function App() {
  const [session, setSession] = useState<Session | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!client) return;
    const sub = client.auth.onAuthStateChange((event, current) => {
      setSession(current);
      if (event === 'INITIAL_SESSION') {
        setFailed(!current && /[?#&](error|code)=/.test(location.href));
        history.replaceState(null, '', '/');
      }
    });
    return () => sub.data.subscription.unsubscribe();
  }, []);
  return <main className="content">
    <header className="brand"><svg viewBox="0 0 32 32" aria-hidden><path d="M3 14v5m6-11v16m7-21v26m7-19v12m6-8v5"/></svg>Sushifyyyy <small>Creator Studio</small></header>
    {failed && <p role="alert">The sign-in link could not be verified. Start a new sign-in here.</p>}
    {!client ? <p>Configure the Studio connection.</p> : session === undefined ? <p>Opening Studio…</p> :
      session ? <Account key={session.user.id} session={session} /> : <Login />}
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);
