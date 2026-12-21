import { useState, type FormEvent } from 'react';
import type { Factor } from '@supabase/supabase-js';
import { client } from './client';

export function PublishingVerification({ factors, refresh }: { factors: Factor[]; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const factorId = factors.length === 1 ? factors[0].id : String(data.get('factor'));
    const code = String(data.get('code')).trim();
    if (!factors.some(f => f.id === factorId) || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError('');
    try {
      const result = await client.auth.mfa.challengeAndVerify({ factorId, code });
      if (result.error) throw result.error;
      refresh();
    } catch {
      setError('Could not verify that code. Check your connection and try the next code from your authenticator.');
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  return <form className="login panel stack" onSubmit={verify}>
    <h2>Verify publishing access</h2>
    <p>Enter the current code from your Sushifyyyy authenticator. This Studio tab has its own sign-in session.</p>
    {factors.length > 1 && <label>Authenticator<select name="factor" disabled={busy}>
      {factors.map((f,i) => <option key={f.id} value={f.id}>{f.friendly_name || 'Authenticator ' + (i+1)}</option>)}
    </select></label>}
    <label>Six-digit code<input name="code" autoComplete="one-time-code" inputMode="numeric"
      pattern="[0-9]{6}" maxLength={6} required disabled={busy} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Verifying…' : 'Verify and continue'}</button>
  </form>;
}
