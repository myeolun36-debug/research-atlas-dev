// Research Atlas v0.9: authenticated D1 API with opt-in loopback-only development identity.
const enc=new TextEncoder();
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
function decode(segment){const str=segment.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(str+'='.repeat((4-str.length%4)%4)),c=>c.charCodeAt(0));}
async function verify(request,env){
 const jwt=request.headers.get('Cf-Access-Jwt-Assertion');
 if(!jwt||!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD||!env.OWNER_EMAIL)return null;
 const parts=jwt.split('.');if(parts.length!==3)return null;
 try{
  const header=JSON.parse(new TextDecoder().decode(decode(parts[0])));
  const body=JSON.parse(new TextDecoder().decode(decode(parts[1])));
  const issuer='https://'+env.ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//,'').replace(/\/$/,'');
  const now=Math.floor(Date.now()/1000);
  if(header.alg!=='RS256'||!header.kid||body.iss!==issuer||!Array.isArray(body.aud)||!body.aud.includes(env.ACCESS_AUD)||!body.sub||!body.exp||body.exp<=now||body.nbf>now||body.iat>now+60)return null;
  if(typeof body.email!=='string'||body.email.toLowerCase()!==env.OWNER_EMAIL.toLowerCase())return null;
  const keys=await fetch(issuer+'/cdn-cgi/access/certs').then(r=>r.ok?r.json():null).catch(()=>null);
  const key=keys?.keys?.find(k=>k.kid===header.kid);if(!key)return null;
  const publicKey=await crypto.subtle.importKey('jwk',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',publicKey,decode(parts[2]),enc.encode(parts[0]+'.'+parts[1]))?body.sub:null;
 }catch{return null}
}
const validId=s=>typeof s==='string'&&s.length>0&&s.length<=180&&/^[a-zA-Z0-9:_\-.]+$/.test(s);
export default {async fetch(request,env){
 const url=new URL(request.url);
 if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
 // Development-only identity: requires BOTH an explicit CLI flag and loopback host.
 // Never put LOCAL_DEV_AUTH in wrangler.toml or Cloudflare production variables.
 const localTest = env.LOCAL_DEV_AUTH === 'enabled' &&
   ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
 const owner=localTest ? 'local-v09-test-user' : await verify(request,env);
 if(!owner)return response({error:'Access token missing, invalid, or not the configured owner'},401);
 if(!env.DB)return response({error:'D1 binding missing'},503);
 if(request.method==='GET'&&url.pathname==='/api/health'){
  try{const row=await env.DB.prepare('SELECT 1 AS ok').first();return response({ok:row?.ok===1,authenticated:true})}catch{return response({error:'D1 unavailable'},503)}
 }
 if(request.method==='GET'&&url.pathname==='/api/sync'){
  try{const r=await env.DB.prepare('SELECT id,kind,payload,revision,updated_at,deleted_at FROM atlas_records WHERE owner_id=? ORDER BY id LIMIT 2000').bind(owner).all();return response({records:r.results.map(x=>({...x,payload:JSON.parse(x.payload)}))})}catch(e){
  console.error('Research Atlas D1 sync read failed:', e);
  return response({error:'Cloud sync temporarily unavailable'},503);
}
 }
 if(request.method==='POST'&&url.pathname==='/api/sync'){
  let body;try{body=await request.json()}catch{return response({error:'Invalid JSON'},400)}
  if(!Array.isArray(body?.operations)||body.operations.length>50)return response({error:'Expected 0-50 operations'},400);
  const results=[];
  for(const op of body.operations){
   if(!op||!validId(op.id)||!validId(op.operationId)||!['publication','annotation','journal'].includes(op.kind)||!Number.isInteger(op.baseRevision)||op.baseRevision<0||typeof op.payload!=='object'||!op.payload||Array.isArray(op.payload)||JSON.stringify(op.payload).length>150000){results.push({operationId:op?.operationId,status:'invalid'});continue}
   try{
    const seen=await env.DB.prepare('SELECT operation_id FROM atlas_applied_operations WHERE operation_id=? AND owner_id=?').bind(op.operationId,owner).first();
    if(seen){results.push({operationId:op.operationId,status:'already_applied',revision:seen.revision});continue}
    const current=await env.DB.prepare('SELECT revision FROM atlas_records WHERE owner_id=? AND id=?').bind(owner,op.id).first();
    if((current?.revision||0)!==op.baseRevision){results.push({operationId:op.operationId,status:'conflict',serverRevision:current?.revision||0});continue}
    const revision=op.baseRevision+1,now=new Date().toISOString();
    let mutation;
    if(current){mutation=env.DB.prepare('UPDATE atlas_records SET payload=?,kind=?,revision=?,updated_at=? WHERE owner_id=? AND id=? AND revision=?').bind(JSON.stringify(op.payload),op.kind,revision,now,owner,op.id,op.baseRevision)}
    else{mutation=env.DB.prepare('INSERT OR IGNORE INTO atlas_records (id,owner_id,kind,payload,revision,updated_at) VALUES (?,?,?,?,?,?)').bind(op.id,owner,op.kind,JSON.stringify(op.payload),revision,now)}
    const changed=await mutation.run();
    if(changed.meta.changes!==1){results.push({operationId:op.operationId,status:'conflict'});continue}
    await env.DB.prepare('INSERT OR IGNORE INTO atlas_applied_operations (operation_id,owner_id,record_id,revision,applied_at) VALUES (?,?,?,?,?)').bind(op.operationId,owner,op.id,revision,now).run();
    results.push({operationId:op.operationId,status:'applied',revision});
   }catch{results.push({operationId:op.operationId,status:'error'})}
  }
  return response({results});
 }
 return response({error:'Not found'},404);
}};
