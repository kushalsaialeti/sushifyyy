const {PGlite}=require('@electric-sql/pglite');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
const db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql as $$select null::uuid$$;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
for(const file of fs.readdirSync('supabase/migrations').sort())await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
const admin='10000000-0000-0000-0000-000000000001',creator='10000000-0000-0000-0000-000000000002',listener='10000000-0000-0000-0000-000000000003';
for(const id of [admin,creator,listener])await db.query('insert into auth.users(id) values($1)',[id]);
assert.equal((await db.query('select * from public.creators')).rows.length,0);
await db.query('insert into public.studio_admins values($1)',[admin]);
const call=async(actor,action,p={})=>(await db.query('select public.catalog_operation($1,$2,$3) result',[actor,action,JSON.stringify(p)])).rows[0].result;
await call(creator,'requestStudio');await db.query("update public.creators set status='approved' where id=$1",[creator]);await assert.rejects(call(listener,'reserve',{}));
for (const role of ['anon','authenticated','service_role']) {
  for (const fn of ['public.video_operation(uuid,text,jsonb)','public.can_publish_video(uuid)']) {
    const privilege = await db.query('select has_function_privilege($1::name,$2::text, $3::text) ok',[role,fn,'EXECUTE']);
    assert.equal(privilege.rows[0].ok,role==='service_role');
  }
}
const videos = async id => (await db.query('select public.can_publish_video($1) ok',[id])).rows[0].ok;
await db.exec('set role service_role');
assert.equal(await videos(listener),false);
assert.equal(await videos(creator),true);
await db.exec('reset role');
await db.exec("update public.feature_flags set visibility='hidden' where feature_key='video'");
assert.equal(await videos(creator),false);
await db.exec("update public.feature_flags set visibility='all' where feature_key='video'");
const input={title:'A real song',artist:'Artist',lyrics:'Lyric',format:'wav',path:creator+'/original.wav',bytes:48,sha256:'a'.repeat(64)};const song=await call(creator,'reserve',input);
assert.deepEqual(await call(null,'list'),[]);await assert.rejects(call(listener,'edit',{...song,state:'published'}));await assert.rejects(call(creator,'finish',{id:song.id,sha256:'b'.repeat(64),bytes:48}));await call(creator,'finish',{id:song.id,sha256:input.sha256,bytes:48});assert.equal((await call(null,'list')).length,1);
await call(listener,'profile',{display_name:'Listener',bio:'Music'});await call(listener,'favorite',{id:song.id,enabled:true});const lib=await call(listener,'playlist',{name:'My songs'});const list=lib.playlists[0];await call(listener,'playlist',{id:list.id,songId:song.id,enabled:true});await assert.rejects(call(creator,'playlist',{id:list.id,delete:true}));assert.equal((await call(creator,'library')).favorites.length,0);
const [published] = await call(null,'list',{search:'REAL'});
assert.equal(published.id,song.id);
for (const privateField of ['owner_id','sha256','path','lyrics']) assert(!(privateField in published));
assert.equal((await call(null,'lyrics',{id:song.id})).lyrics,'Lyric');
assert.deepEqual(await call(null,'list',{search:'no match'}),[]);
assert.equal((await call(listener,'list',{playlist:list.id})).length,1);
assert.equal((await call(creator,'list',{playlist:list.id})).length,0);
assert.equal((await call(listener,'list',{favorites:true})).length,1);
await assert.rejects(call(listener,'list',{scope:'manage'}));
const budget = () => db.query('select public.consume_edge_budget($1,1) as allowed',['c'.repeat(64)]);
assert((await budget()).rows[0].allowed);
assert(!(await budget()).rows[0].allowed);
const tokenHash='b'.repeat(64),ids=[];for(let i=1;i<=3;i++){const playId='20000000-0000-0000-0000-00000000000'+i;ids.push(playId);await call(null,'stream',{id:song.id,playId,tokenHash,listened:0});}await assert.rejects(call(null,'stream',{id:song.id,playId:'20000000-0000-0000-0000-000000000004',tokenHash,listened:0}));await call(null,'stream',{id:song.id,playId:ids[0],tokenHash,listened:0});assert.equal((await db.query('select starts from public.catalog_guests')).rows[0].starts,3);
await db.exec("update public.catalog_guest_plays set last_report_at=now()-interval '13 minutes'");assert.equal((await call(null,'stream',{id:song.id,playId:ids[0],tokenHash,listened:720})).secondsLeft,0);assert.equal((await db.query('select listened from public.catalog_guests')).rows[0].listened,720);
await call(admin,'edit',{...song,state:'hidden'});assert.equal((await call(null,'list')).length,0);await assert.rejects(call(null,'stream',{id:song.id,playId:ids[0],tokenHash,listened:720}));await db.exec('set role anon');await assert.rejects(db.query('select * from public.catalog_songs'));await assert.rejects(call(listener,'library'));await assert.rejects(budget());await db.exec('reset role');console.log('PASS migrations, ownership, publication, checksum mismatch, private libraries, 3-start limit, idempotent replay, persistent 720-second expiry, hide and anonymous denial');await db.close();})().catch(e=>{console.error(e.message);process.exitCode=1});
