const assert = require('node:assert/strict');
const Module = require('node:module');
const { createClient } = require('@supabase/supabase-js');
const saved = new Map();
const store = {
  getItem: (k) => saved.get(k) ?? null,
  setItem: (k,v) => { saved.set(k,v); },
  removeItem: (k) => { saved.delete(k); },
};
const local = createClient('https://login.example.test','test-publishable', {
  auth: { flowType: 'pkce', storage: store, autoRefreshToken: false, detectSessionInUrl: false },
});
let consent, exchanges = 0, approvals = 0;
const supabase = {
  auth: {
    signInWithOAuth: (options) => local.auth.signInWithOAuth(options),
    async exchangeCodeForSession(code, options) {
      assert.equal(code, 'approved');
      assert(options.flowId && [...saved.keys()].some((k) => k.includes(options.flowId)));
      exchanges++;
      return { data: { user: { identities: [{provider:'google'}] } } };
    },
  },
  functions: { invoke: async (name, req) => {
    assert.equal(name, 'song-catalog');
    assert.equal(req.body.action, 'requestStudio');
    approvals++;
    return {};
  } },
};
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'expo-web-browser') return { openAuthSessionAsync: (...params) => consent(...params) };
  if (name === 'expo-secure-store') return {
    setItemAsync: store.setItem, getItemAsync: store.getItem, deleteItemAsync: async (k) => store.removeItem(k),
  };
  if (name === './supabase') return { supabase };
  return load.call(this, name, ...args);
};
const { googleLogin, resumeGoogleLogin } = require('../src/services/googleLogin.ts');
const success = url => ({type:'success', url});
(async () => {
  consent = (start, callback) => {
    const query = new URL(start).searchParams;
    assert.equal(query.get('provider'), 'google');
    assert.equal(query.get('redirect_to'), callback);
    assert.equal(query.get('code_challenge_method'), 's256');
    assert(query.get('code_challenge'));
    return success(callback + '?code=approved');
  };
  assert(await googleLogin('listener'));
  assert.equal(approvals, 0);
  assert.equal(await googleLogin('studio'), false);
  assert.equal(approvals, 0);
  for (const url of ['sushifyyyy://login?code=approved', 'sushifyyyy://listen/other?code=approved',
    'sushifyyyy://listen?code=approved&code=duplicate', 'sushifyyyy://listen?code=approved#token', 'https://listen?code=approved']) {
    consent = () => success(url);
    await assert.rejects(googleLogin('listener'));
  }
  consent = () => ({ type: 'cancel' });
  assert.equal(await googleLogin('listener'), false);
  await resumeGoogleLogin('sushifyyyy://listen?code=approved');
  assert.equal(exchanges, 1);
  const flow = await local.auth.signInWithOAuth({ provider: 'google', options: { skipBrowserRedirect: true } });
  store.setItem('sushify.oauth.pending', JSON.stringify({purpose:'listener',flowId:flow.data.flowId,createdAt:Date.now()}));
  await resumeGoogleLogin('sushifyyyy://listen?code=approved');
  assert.equal(exchanges, 2);
  assert.equal(approvals, 0);
  assert(!saved.has('sushify.oauth.pending'));
  console.log('PASS Supabase S256 launch, listener/studio separation, callback validation, cancellation and cold return');
})().catch(error => { console.error(error); process.exitCode = 1; });
