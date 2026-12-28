import test from 'node:test';
import assert from 'node:assert/strict';
const uid='11111111-2222-3333-4444-555555555555';
const sid='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const bytes=new Uint8Array([80,75,3,4,0,0,0]);
const base64=Buffer.from(bytes).toString('base64');
const env={SUPABASE_URL:'https://db.example',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'server',TRANSFER_DOWNLOAD_URL:'https://script.example',TRANSFER_DOWNLOAD_TOKEN:'secret'};
let handle;
globalThis.Deno={env:{get:k=>env[k]},serve:fn=>{handle=fn}};
await import('../supabase/functions/download-transfer-summary/index.ts');
function mock({user=true,admin=true,changed=false,malformed=false,storage=true,revision='a'.repeat(64)}={}){
  let reads=0;
  let stored;
  globalThis.fetch=async (url, opts={})=>{
    if(url.endsWith('/auth/v1/user'))return Response.json({id:uid},{status:user?200:401});
    if(url.endsWith('/rpc/is_inventory_admin'))return Response.json(admin);
    if(url.endsWith('/rpc/transfer_archive_snapshot')){
      assert.equal(opts.headers.Authorization,'Bearer server');
      reads++;
      return Response.json([{transfer:{id:uid,status:changed&&reads>1?'completed':'pending_receipt'},items:[]}]);
    }
    if(url==='https://script.example'){
      assert.equal(JSON.parse(opts.body).token,'secret');
      return Response.json({ok:true,filename:'Перемещения.xlsx',file_base64:base64,bytes:malformed?999:bytes.length,sheet_revision:revision});
    }
    if(url.includes('/transfer_download_snapshots?')){
      assert.equal(opts.headers.Authorization,'Bearer server');
      stored=JSON.parse(opts.body);
      return Response.json(storage?[{id:sid}]:{}, {status:storage?201:500});
    }
    throw Error('unexpected URL '+url);
  };
  return ()=>stored;
}
const req=()=>new Request('https://edge.example',{method:'POST',headers:{Authorization:'Bearer user'}});
test('successful immutable snapshot uses exact XLSX and server identity',async()=>{
  const stored=mock();const r=await handle(req());assert.equal(r.status,200);const body=await r.json();assert.equal(body.snapshot_id,sid);assert.equal(body.file_base64,base64);assert.equal(stored().created_by,uid);assert.equal(stored().file_base64,base64);assert.equal(stored().sheet_revision,'a'.repeat(64));assert.equal(stored().file_sha256,body.sha256);
});
test('legacy Apps Script still downloads but has no revision',async()=>{const stored=mock({revision:null});const r=await handle(req());assert.equal(r.status,200);assert.equal(stored().sheet_revision,null);});
test('unprivileged user cannot export or store',async()=>{const stored=mock({admin:false});assert.equal((await handle(req())).status,403);assert.equal(stored(),undefined);});
test('unauthenticated user rejected',async()=>{const stored=mock({user:false});assert.equal((await handle(req())).status,401);assert.equal(stored(),undefined);});
test('concurrent database edit rejects snapshot',async()=>{const stored=mock({changed:true});assert.equal((await handle(req())).status,409);assert.equal(stored(),undefined);});
test('invalid file rejected without storing',async()=>{const stored=mock({malformed:true});assert.equal((await handle(req())).status,502);assert.equal(stored(),undefined);});
test('storage failure blocks success',async()=>{mock({storage:false});assert.equal((await handle(req())).status,502);});
