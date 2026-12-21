const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
let allowed=true,handler,role='owner',actor='owner',expected='',bytes=Buffer.alloc(48),signed=0,ops=[];
bytes.write('RIFF',0);bytes.write('WAVE',8);
const digest=async b=>Buffer.from(await crypto.subtle.digest('SHA-256',b)).toString('hex');
const song={id:'10000000-0000-0000-0000-000000000001',owner_id:'owner',path:'private/original.wav',bytes:48,sha256:'',format:'wav',state:'uploading'};
const server = {
  auth: { getUser: async token => (token === 'valid' || token === verified)
    ? { data: { user: { id: actor, identities: [{ provider: role==='email' ? 'email' : 'google' }] } } }
    : { error: { message: 'bad token' }, data: {} } },
  from: table => ({
    select() { return this }, eq() { return this },
    async maybeSingle() {
      return { data: table === 'catalog_songs' ? song
        : table === 'studio_admins' ? (role === 'admin' ? {} : null) : { status: 'approved' } };
    }
  }),
  rpc: async (_, args) => {
    if (_ === 'can_publish_video') return {data:role==='owner'};
    if (_ === 'consume_edge_budget') return {data:allowed};
    if (args.p_action === 'authorize' && role !== 'admin') return {error:{code:'42501'}};
    ops.push(args);
    return { data: args.p_action === 'stream' ? { path: song.path, secondsLeft: 720, startsLeft: 2 } : song };
  },
  storage: { from: () => ({
    download: async () => ({ data: new Blob([bytes]) }),
    remove: async () => ({}),
    createSignedUploadUrl: async () => ({ data: { token: 'upload' } }),
    createSignedUrl: async () => { signed++; return { data: { signedUrl: 'https://audio.test/signed' } } }
  }) }
};
const verified = 'header.' + Buffer.from(JSON.stringify({sub:'owner',aal:'aal2'})).toString('base64url') + '.signature';
function bundle(path) {
  const exports = {};
  const source=ts.transpileModule(fs.readFileSync('supabase/functions/'+path+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source, {
    require:name=>name.startsWith('npm:')?{createClient:()=>server}:name.includes('guard')?bundle('_shared/guard'):name.includes('videos')?require('../shared/videos.ts'):require('../shared/catalog.ts'),
    exports,Deno:{env:{get:k=>k==='SUPABASE_ANON_KEY'?'anon':k==='SUSHIFY_WEB_ORIGINS'?'https://console.test':'configured'},serve:f=>handler=f},
    Response,Request,TextEncoder,TextDecoder,Uint8Array,crypto,console,atob
  });
  return exports;
}
bundle('song-catalog/index');
const call=async(body,token='valid')=>handler(new Request('https://local.test',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)}));
(async()=>{song.sha256=await digest(bytes);
assert.equal((await call({action:'finish',id:song.id})).status,200);assert.equal(ops.at(-1).p_payload.sha256,song.sha256);
bytes[47]=1;assert.equal((await call({action:'finish',id:song.id})).status,409);bytes[47]=0;
actor='stranger';assert.equal((await call({action:'finish',id:song.id})).status,403);actor='owner';
assert.equal((await call({action:'library'},null)).status,403);assert.equal((await call({action:'library'},'broken')).status,401);
assert.equal((await call({action:'list'},null)).status,200);
const download={action:'download',id:song.id};
assert.equal((await call(download,null)).status,403);
role='email';assert.equal((await call(download)).status,403);role='owner';
assert.equal((await call({...download,id:'invalid'})).status,400);
assert.equal((await call(download)).status,404);
song.state='hidden';assert.equal((await call(download)).status,404);assert.equal(signed,0);
song.state='published';song.lyrics='Verse one';
const ticket=await (await call(download)).json();
assert.equal(ticket.sha256,song.sha256);assert.equal(ticket.lyrics,song.lyrics);
assert.equal(ticket.song.id,song.id);assert.equal(ticket.url,'https://audio.test/signed');
assert.equal(ticket.song.path,undefined);assert.equal(ticket.song.owner_id,undefined);assert.equal(signed,1);
console.log('PASS Google-only downloads, published state, checksum, lyrics and original URL');
assert.equal((await call({action:'stream',id:song.id,playId:song.id,listened:0,guestToken:'a'.repeat(64)},null)).status,200);assert.equal(ops.at(-1).p_actor,null);assert.equal(ops.at(-1).p_payload.tokenHash,await digest(new TextEncoder().encode('a'.repeat(64))));
assert.equal((await call({action:'stream',id:song.id,playId:song.id,listened:-1,guestToken:'a'.repeat(64)},null)).status,400);
assert.equal((await call({action:'list',scope:'manage'},null)).status,401);
assert.equal((await call({action:'list',search:'a'.repeat(161)})).status,400);
assert.equal((await call({action:'list',filler:'a'.repeat(300000)})).status,413);
assert.equal((await handler(new Request('https://local.test',{method:'POST',headers:{Origin:'https://other.test'}}))).status,403);
allowed=false; assert.equal((await call({action:'list'})).status,429); allowed=true;
role='admin';
assert.equal((await call({action:'list',scope:'manage'})).status,403);
assert.equal((await call({action:'list',scope:'manage'},verified)).status,200);
bundle('cloudinary-videos/index');
const manageVideos = {action:'list',scope:'manage'};
for (const body of [manageVideos,{action:'signUpload',bytes:42}]) {
  assert.equal((await call(body,null)).status,401);
  role='admin';
  assert.equal((await call(body)).status,403);
  assert.equal((await call(body,verified)).status,200);
  role='owner';
  assert.equal((await call(body)).status,200);
  role='listener';
  assert.equal((await call(body)).status,403);
}
role='owner';
const {uploadOriginal}=require('../creator-web/src/upload.ts');
const {videoChunkBytes}=require('../shared/videos.ts');
const sig=await (await call({action:'signUpload',uploadMode:'original',bytes:42})).json();
assert.match(sig.publicId,/^sushifyyyy\/videos\/owner\/[a-f0-9-]+$/);
assert(!sig.eager && !sig.folder);
assert.equal(sig.signature,require('node:crypto').createHash('sha1').update('public_id='+sig.publicId+'&timestamp='+sig.timestamp+'configured').digest('hex'));
const originalFetch=global.fetch;
try {
  const requests=[];
  global.fetch=async(url,req)=>{
    requests.push(req);
    assert.equal(url,'https://api.cloudinary.com/v1_1/configured/video/upload');
    assert.deepEqual([...req.body.keys()].sort(),['api_key','file','public_id','signature','timestamp']);
    assert.equal(req.body.get('public_id'),sig.publicId);
    assert.equal(req.body.get('signature'),sig.signature);
    return Response.json(requests.length===2?{done:false}:{public_id:sig.publicId});
  };
  const video=size=>new File([new Uint8Array(size)],'take.mp4',{type:'video/mp4'});
  assert.equal(await uploadOriginal(video(42),sig,()=>{}),sig.publicId);
  assert.deepEqual(requests[0].headers,{});
  const n=videoChunkBytes;
  assert.equal(await uploadOriginal(video(n+1),sig,()=>{}),sig.publicId);
  assert.equal(requests[1].headers['Content-Range'],'bytes 0-'+(n-1)+'/'+(n+1));
  assert.equal(requests[2].headers['Content-Range'],'bytes '+n+'-'+n+'/'+(n+1));
  assert.equal(requests[1].headers['X-Unique-Upload-Id'],requests[2].headers['X-Unique-Upload-Id']);
  global.fetch=async()=>Response.json({error:{message:'File size too large. Maximum is 104857600 bytes'}},{status:400});
  await assert.rejects(uploadOriginal(video(42),sig,()=>{}),/100.0 MiB/);
  global.fetch=async()=>Response.json({error:{message:'Invalid Signature PRIVATE'}},{status:400});
  await assert.rejects(uploadOriginal(video(42),sig,()=>{}),e=>e.message.includes('credentials')&&!e.message.includes('PRIVATE'));
  global.fetch=async()=>Response.json({public_id:'other'});
  await assert.rejects(uploadOriginal(video(42),sig,()=>{}),/confirm/);
} finally {global.fetch=originalFetch}
console.log('PASS signed original video, multipart fields, chunk boundaries, rejection messages and final ID');
role='admin';
console.log('PASS video list and upload authorization for guests, creators, listeners and admins with and without MFA');
for(const path of ['studio-admin','creator-access']){
  bundle(path+'/index');
  const grant={action:'grant',creatorId:song.id};
  assert.equal((await call(grant,null)).status,401);
  assert.equal((await call(grant)).status,403);
  assert.equal((await call(grant,verified)).status,200);
}
console.log('PASS budgets, request validation and second factor enforcement');
console.log('PASS original-byte checksum, changed-byte rejection, ownership before download, Google library gate, token validation, public browse and hashed guest playback');})().catch(e=>{console.error(e);process.exitCode=1});
