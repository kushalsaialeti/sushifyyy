import type { Session } from '@supabase/supabase-js';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { available, client, type Audit, type Creator, type Feature, featureKeys, labels, type Overview, perform, type Permissions } from './api';
import { SplashBranding } from './SplashBranding';
import { SongCatalog } from './SongCatalog';
import { AdminVerification } from './AdminVerification';
import './styles.css';

const routes = ['Overview', 'Creators', 'Features', 'Songs and lyrics', 'Splash branding', 'Audit log'] as const;
const date = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const statusName = { approved: 'Active', pending: 'Pending', revoked: 'Revoked' };
type Route = typeof routes[number];
type Confirmation = { title: string; body: string; label: string; danger?: boolean; run: () => Promise<void> };

function Brand() {
  return <div className="brand"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/></svg><span>Sushifyyyy<small>Studio Admin</small></span></div>;
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); close(); }} aria-label={title}>
    <header className="row between"><h2>{title}</h2><button onClick={close} aria-label="Close">×</button></header>
    {children}
  </dialog>;
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!client);
  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, current) => { setSession(current); setReady(true); });
    return () => subscription?.data.subscription.unsubscribe();
  }, []);
  if (!client) return <main className="login"><Brand/><h1>Admin setup required</h1><p>Set the Supabase URL and publishable key in the admin environment.</p></main>;
  if (!ready) return <main className="login" role="status">Checking session…</main>;
  return session ? <AdminVerification key={session.user.id}><Dashboard email={session.user.email ?? ''} /></AdminVerification> : <Login />;
}

function Login() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      const { error } = await client!.auth.signInWithPassword({ email: String(fields.get('email')), password: String(fields.get('password')) });
      if (error) setError(error.message);
    } catch {
      setError('Could not sign in. Check your connection and try again.');
    } finally { setBusy(false); }
  }
  return <main className="login panel"><Brand/><h1>Super Admin sign-in</h1><form className="stack" onSubmit={submit}>
    <label>Email<input name="email" type="email" autoComplete="username" required /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
  </form></main>;
}

function Dashboard({ email }: { email: string }) {
  const [page, setPage] = useState<Route>('Overview');
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Creator>();
  const [inviting, setInviting] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [draft, setDraft] = useState<Record<string, Feature>>({});
  useEffect(() => {
    let active = true;
    const reload = () => {
      void perform<Overview>({ action: 'overview' }).then((data) => {
        if (active) { setOverview(data); setError(''); }
      }).catch((error: Error) => {
        if (active) { setOverview(undefined); setError(error.message); }
      });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  async function refresh() {
    try { setOverview(await perform<Overview>({ action: 'overview' })); setError(''); }
    catch (error) { setOverview(undefined); setError((error as Error).message); }
  }
  async function change(body: Record<string, unknown>, message: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await perform(body);
      setConfirmation(undefined);
      setNotice(message);
      await refresh();
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    } finally { setBusy(false); }
  }
  function access(creator: Creator, action: 'grant' | 'revoke' | 'decline') {
    const run = async () => { await change({ action, creatorId: creator.id }, action === 'grant' ? 'Access granted' : action === 'decline' ? 'Request declined' : 'Access revoked'); };
    if (action === 'grant') void run();
    else setConfirmation({
      title: action === 'revoke' ? `Revoke ${creator.name}’s access?` : `Decline ${creator.name}’s request?`,
      body: 'Their projects stay on their phone. You can grant access again later.',
      label: action === 'revoke' ? 'Revoke access' : 'Decline request', danger: true, run,
    });
  }
  const logout = () => void client?.auth.signOut();
  if (!overview) return <main className="login panel"><Brand/><h1>Studio administration</h1>
    {error ? <><p className="error" role="alert">{error}</p><button onClick={() => void refresh()}>Retry</button></> : <p role="status">Checking admin access…</p>}
    <button onClick={logout}>Sign out</button></main>;
  const { creators, features, audit } = overview;
  const pending = creators.filter((creator) => creator.status === 'pending');
  const changes = Object.values(draft).filter((feature) => {
    const current = features.find((item) => item.feature_key === feature.feature_key);
    return !current || feature.visibility !== current.visibility ||
      [...feature.allowed_creator_ids].sort().join() !== [...current.allowed_creator_ids].sort().join();
  });
  return <div className="shell">
    <aside className="sidebar"><Brand/><nav aria-label="Studio administration">
      {routes.map((item) => <button key={item} aria-current={page === item ? 'page' : undefined} onClick={() => setPage(item)}>{item}</button>)}
    </nav><button className="primary" onClick={() => setInviting(true)}>Invite creator</button>
    <footer><span>{email}</span><button onClick={logout}>Sign out</button></footer></aside>
    <main className="content">
      <header className="page-header"><div><p className="eyebrow">Super Admin</p><h1>{page === 'Overview' ? 'Studio overview' : page}</h1></div><button onClick={() => void refresh()} disabled={busy}>Refresh</button></header>
      {error && <p role="alert" className="callout error">{error}</p>}
      {notice && <p role="status" className="callout">{notice}</p>}
      {page === 'Overview' && <>
        <div className="metrics">{[
          ['Active creators', creators.filter((creator) => creator.status === 'approved').length],
          ['Pending requests', pending.length], ['Hidden features', features.filter((feature) => feature.visibility === 'hidden').length],
        ].map(([label, count]) => <section className="panel metric" key={label}><span>{label}</span><strong>{count}</strong></section>)}</div>
        <div className="split"><section className="panel"><h2>Pending requests</h2>
          {pending.length ? pending.map((creator) => <article key={creator.id} className="row record between"><Identity creator={creator}/>
            <div className="row wrap"><button className="primary" disabled={busy} onClick={() => access(creator, 'grant')}>Grant</button>
              <button disabled={busy} onClick={() => access(creator, 'decline')}>Decline</button></div></article>) : <p>No requests waiting.</p>}
          <h2 className="section-gap">Feature visibility</h2>
          {features.map((feature) => <div key={feature.feature_key} className="row record between"><span>{labels[feature.feature_key]}</span><span className="pill">{visibilityLabel(feature.visibility)}</span></div>)}
        </section><section className="panel"><h2>Recent activity</h2><AuditList entries={audit.slice(0, 6)} creators={creators}/><button onClick={() => setPage('Audit log')}>View audit log</button></section></div>
      </>}
      {page === 'Creators' && <CreatorList creators={creators} features={features} onSelect={setSelected} />}
      {page === 'Features' && <section className="panel stack"><p>Set who can use each feature. Changes take effect when published.</p>
        {features.map((feature) => {
          const current = draft[feature.feature_key] ?? feature;
          const edit = (next: Feature) => setDraft((state) => ({ ...state, [feature.feature_key]: next }));
          return <article key={feature.feature_key} className="feature record stack">
            <label>{labels[feature.feature_key]}<select value={current.visibility} onChange={(event) => {
              const visibility = event.target.value as Feature['visibility'];
              edit({ ...current, visibility, allowed_creator_ids: visibility === 'selected' ? current.allowed_creator_ids : [] });
            }}><option value="all">Everyone</option><option value="selected">Selected creators</option><option value="hidden">Hidden</option></select></label>
            {current.visibility === 'selected' && <fieldset><legend>Creators who can use {labels[feature.feature_key]}</legend><div className="choices">
              {creators.length ? creators.map((creator) => <label key={creator.id} className="check">
                <input type="checkbox" checked={current.allowed_creator_ids.includes(creator.id)} onChange={(event) => edit({
                  ...current, allowed_creator_ids: event.target.checked ? [...current.allowed_creator_ids, creator.id] : current.allowed_creator_ids.filter((id) => id !== creator.id),
                })}/>{creator.name}</label>) : <p>No creators yet.</p>}
            </div></fieldset>}
            {changes.some((item) => item.feature_key === feature.feature_key) && <span className="pill dirty">Unpublished</span>}
          </article>;
        })}
        {!!changes.length && <div className="row wrap"><button disabled={busy} onClick={() => setDraft({})}>Discard changes</button>
          <button className="primary" disabled={busy} onClick={() => setConfirmation({
            title: 'Publish feature changes?', body: 'The updated visibility will apply when creators reopen the Studio.',
            label: `Publish ${changes.length} changes`, run: async () => {
              if (await change({ action: 'publish', features: changes }, 'Feature changes published')) setDraft({});
            },
          })}>`Publish ${changes.length} changes`</button></div>}
      </section>}
      {page === 'Splash branding' && <SplashBranding />}
      {page === 'Songs and lyrics' && <SongCatalog client={client!} />}
      {page === 'Audit log' && <AuditPanel entries={audit} creators={creators} />}
    </main>
    {selected && <CreatorDialog creator={selected} features={features} busy={busy} error={error} close={() => setSelected(undefined)}
      save={(permissions, status) => {
        const run = async () => { if (await change({ action: 'saveCreator', creatorId: selected.id, permissions, status }, 'Creator permissions saved')) setSelected(undefined); };
        if (status === 'revoked') setConfirmation({ title: `Revoke ${selected.name}’s access?`, body: 'Their projects stay on their phone.', label: 'Revoke access', danger: true, run });
        else void run();
      }} />}
    {inviting && <InviteDialog busy={busy} error={error} close={() => { setInviting(false); setError(''); }}
      submit={async (name, email, permissions) => { if (await change({ action: 'invite', name, email, permissions }, 'Invitation sent')) setInviting(false); }} />}
    {confirmation && <Dialog title={confirmation.title} close={() => setConfirmation(undefined)}>
      <p>{confirmation.body}</p>{error && <p role="alert" className="error">{error}</p>}<div className="row wrap">
        <button onClick={() => setConfirmation(undefined)} disabled={busy}>Cancel</button>
        <button className={confirmation.danger ? 'danger' : 'primary'} disabled={busy} onClick={() => void confirmation.run()}>{confirmation.label}</button>
      </div></Dialog>}
  </div>;
}

function Identity({ creator }: { creator: Creator }) {
  return <div className="identity"><span aria-hidden="true" className="avatar">{creator.name.slice(0, 1).toUpperCase()}</span>
    <div><strong>{creator.name}</strong><span>{creator.email}</span></div></div>;
}

function CreatorList({ creators, features, onSelect }: { creators: Creator[]; features: Feature[]; onSelect: (creator: Creator) => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const visible = creators.filter((creator) => (filter === 'all' || creator.status === filter) &&
    `${creator.name} ${creator.email ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="panel stack"><div className="row filters">
    <label>Search creators<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or email"/></label>
    <label>Status<select value={filter} onChange={(event) => setFilter(event.target.value)}>
      <option value="all">All</option><option value="approved">Active</option><option value="pending">Pending</option><option value="revoked">Revoked</option>
    </select></label></div>
    {visible.length ? visible.map((creator) => {
      const off = features.filter((feature) => !available(feature, creator.id) || creator.permissions[feature.feature_key] === false);
      return <article key={creator.id} className="record creator-row"><Identity creator={creator}/>
        <div><span className="pill">{statusName[creator.status]}</span><p>{off.length ? `Off · ${off.map((feature) => labels[feature.feature_key]).join(', ')}` : 'Every available feature'}</p></div>
        <button onClick={() => onSelect(creator)}>Manage</button></article>;
    }) : <p>No creators match.</p>}
  </section>;
}

function CreatorDialog({ creator, features, close, save, busy, error }: {
  creator: Creator; features: Feature[]; close: () => void; save: (permissions: Permissions, status?: Creator['status']) => void; busy: boolean; error: string;
}) {
  const [approved, setApproved] = useState(creator.status === 'approved');
  const [permissions, setPermissions] = useState<Permissions>(creator.permissions);
  const status = approved === (creator.status === 'approved') ? undefined : approved ? 'approved' : 'revoked';
  const changed = Object.fromEntries(featureKeys.filter((key) => (permissions[key] ?? true) !== (creator.permissions[key] ?? true))
    .map((key) => [key, permissions[key]]));
  const count = Object.keys(changed).length + Number(!!status);
  return <Dialog title="Creator permissions" close={close}><Identity creator={creator}/>
    <label className="check record"><input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)}/>Studio access</label>
    {!approved && creator.status === 'pending' && <p>Pending request</p>}
    <fieldset><legend>Studio features</legend>{features.map((feature) => {
      const enabled = available(feature, creator.id);
      return <label className="check" key={feature.feature_key}><input type="checkbox" checked={enabled && (permissions[feature.feature_key] ?? true)}
        disabled={!enabled} onChange={(event) => setPermissions((state) => ({ ...state, [feature.feature_key]: event.target.checked }))}/>
        {labels[feature.feature_key]}{!enabled && <small>Unavailable under global visibility</small>}</label>;
    })}</fieldset>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={!count || busy} onClick={() => save(changed, status)}>Save {count} {count === 1 ? 'change' : 'changes'}</button>
  </Dialog>;
}

function InviteDialog({ close, submit, busy, error }: {
  close: () => void; submit: (name: string, email: string, permissions: Permissions) => Promise<void>; busy: boolean; error: string;
}) {
  const [preset, setPreset] = useState('full');
  const [custom, setCustom] = useState<Permissions>({});
  return <Dialog title="Invite a creator" close={close}><form className="stack" onSubmit={(event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const permissions = preset === 'full' ? {} : preset === 'audio' ? { karaoke: false, video: false }
      : Object.fromEntries(featureKeys.map((key) => [key, custom[key] ?? false]));
    void submit(String(fields.get('name')), String(fields.get('email')), permissions);
  }}>
    <label>Name<input name="name" autoComplete="name" maxLength={120} required /></label>
    <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
    <label>Starting features<select value={preset} onChange={(event) => setPreset(event.target.value)}>
      <option value="full">Full studio</option><option value="audio">Audio only</option><option value="custom">Custom</option>
    </select></label>
    {preset === 'custom' && <fieldset><legend>Allowed features</legend>{featureKeys.map((key) => <label key={key} className="check">
      <input type="checkbox" checked={custom[key] ?? false} onChange={(event) => setCustom((state) => ({ ...state, [key]: event.target.checked }))}/>{labels[key]}</label>)}</fieldset>}
    <p>Invited creators appear under Pending until you grant Studio access.</p>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send invite'}</button>
  </form></Dialog>;
}

function visibilityLabel(visibility: Feature['visibility']) {
  return { all: 'Everyone', selected: 'Selected creators', hidden: 'Hidden' }[visibility];
}
function AuditList({ entries, creators }: { entries: Audit[]; creators: Creator[] }) {
  const names = new Map(creators.map((creator) => [creator.id, creator.name]));
  if (!entries.length) return <p>No activity yet.</p>;
  return <ol className="audit">{entries.map((entry, index) => {
    const target = entry.creator_id ? names.get(entry.creator_id) ?? entry.details.email ?? 'Creator' : '';
    const feature = labels[entry.details.feature as keyof typeof labels] ?? labels[entry.details.feature_key as keyof typeof labels] ?? 'Feature';
    const message = entry.action === 'access' ? `${entry.details.status === 'approved' ? 'Granted access to' : entry.details.previous === 'pending' ? 'Declined request from' : 'Revoked access for'} ${target}`
      : entry.action === 'permission' ? `${entry.details.enabled ? 'Enabled' : 'Disabled'} ${feature} for ${target}`
      : entry.action === 'invite' ? `Invited ${target}`
      : entry.action === 'splash' ? entry.details.published ? 'Published splash image' : 'Restored splash placeholder'
      : `${feature} · ${visibilityLabel(entry.details.visibility as Feature['visibility'])}`;
    return <li className="record" key={`${entry.changed_at}-${index}`}><strong>{message}</strong>
      <small>{date(entry.changed_at)} · {names.get(entry.actor_id) ?? 'Super Admin'}</small></li>;
  })}</ol>;
}
function AuditPanel({ entries, creators }: { entries: Audit[]; creators: Creator[] }) {
  const [filter, setFilter] = useState('all');
  const categories: Record<string, string> = { access: 'access', invite: 'access', permission: 'features', publish: 'features', splash: 'branding' };
  const filtered = entries.filter((entry) => filter === 'all' || categories[entry.action] === filter);
  return <section className="panel"><label>Activity type<select value={filter} onChange={(event) => setFilter(event.target.value)}>
    <option value="all">All</option><option value="access">Access</option><option value="features">Features</option><option value="branding">Splash branding</option>
  </select></label><AuditList entries={filtered} creators={creators}/></section>;
}

createRoot(document.getElementById('root')!).render(<App />);
