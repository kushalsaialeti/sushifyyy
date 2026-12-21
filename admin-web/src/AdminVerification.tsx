import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { client, perform } from './api';

type Factor = { id: string; qr?: string; secret?: string };

export function AdminVerification({ children }: { children: ReactNode }) {
  const [verified, setVerified] = useState(false);
  const [factor, setFactor] = useState<Factor>();
  const [enroll, setEnroll] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    async function check() {
      const result = await perform<{ verified: boolean }>({ action: 'checkAdmin' });
      if (!active) return;
      if (result.verified) { setVerified(true); return; }
      const factors = await client!.auth.mfa.listFactors();
      if (factors.error) throw factors.error;
      if (!active) return;
      const totp = factors.data.totp[0];
      if (totp) setFactor({ id: totp.id });
      else setEnroll(true);
    }
    void check().catch(() => { if (active) setError('Could not verify admin access. Check your account and connection.'); });
    return () => { active = false; };
  }, [retry]);

  async function setup() {
    setError(''); setBusy(true);
    try {
      const result = await client!.auth.mfa.enroll({ factorType: 'totp', issuer: 'Sushifyyyy', friendlyName: 'Studio ' + Date.now() });
      if (result.error) throw result.error;
      setFactor({ id: result.data.id, qr: result.data.totp.qr_code, secret: result.data.totp.secret });
      setEnroll(false);
    } catch { setError('Could not start setup. Check authenticator enrollment in Supabase.'); }
    finally { setBusy(false); }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factor || busy) return;
    const code = String(new FormData(event.currentTarget).get('code')).trim();
    setError(''); setBusy(true);
    try {
      const result = await client!.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (result.error) throw result.error;
      const check = await perform<{ verified: boolean }>({ action: 'checkAdmin' });
      if (!check.verified) throw new Error();
      setFactor(undefined); setVerified(true);
    } catch { setError('Verification failed. Try a fresh code from your authenticator.'); }
    finally { setBusy(false); }
  }

  if (verified) return children;
  return <main className="login panel stack">
    <h1>Verify admin access</h1>
    {error && <p role="alert" className="error">{error}</p>}
    {enroll ? <><p>Set up an authenticator app before opening the admin console.</p>
      <button className="primary" disabled={busy} onClick={() => void setup()}>Set up authenticator</button></>
      : factor ? <form className="stack" onSubmit={verify}>
        {factor.qr && <><p>Scan with your authenticator or enter the setup key manually. Keep this key private.</p>
          <img width="190" height="190" src={factor.qr} alt="Authenticator setup QR code" />
          <details><summary>Show setup key</summary><code>{factor.secret}</code></details></>}
        <label>Six-digit code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>
        <button className="primary" disabled={busy}>Verify</button>
      </form> : error ? <button onClick={() => { setError(''); setRetry((n) => n + 1); }}>Retry</button> : <p>Checking your account…</p>}
    <button disabled={busy} onClick={() => void client!.auth.signOut({ scope: 'local' })}>Sign out</button>
  </main>;
}
