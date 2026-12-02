// Research Atlas v0.9 — offline-first, conservative synchronization.
// Existing IndexedDB database names and D1 API payloads are intentionally unchanged.
export async function startAtlasSync({store,refresh}) {
  const db = await new Promise((resolve,reject)=>{
    const r=indexedDB.open('research-atlas-sync-v08',1);
    r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('queue'))d.createObjectStore('queue',{keyPath:'operationId'});if(!d.objectStoreNames.contains('meta'))d.createObjectStore('meta')};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  function transaction(name,mode,action) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(name,mode),s=tx.objectStore(name);let request;
      try{request=action(s)}catch(e){reject(e);return}
      tx.oncomplete=()=>resolve(request?.result);
      tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Transaction aborted'));
    });
  }
  const get=(n,k)=>transaction(n,'readonly',s=>s.get(k));
  const put=(n,k,v)=>transaction(n,'readwrite',s=>s.put(v,k));
  const all=n=>transaction(n,'readonly',s=>s.getAll());
  const remove=(n,k)=>transaction(n,'readwrite',s=>s.delete(k));
  const trackable=k=>typeof k==='string'&&(k==='atlas-demo-papers'||k.startsWith('atlas-reader-v2-')||k.startsWith('atlas-note-'));
  const kind=k=>k==='atlas-demo-papers'?'publication':k.startsWith('atlas-note-')?'journal':'annotation';
  const idFor=k=>'kv:'+k;
  const indicator=document.createElement('div');indicator.id='cloudSyncState';indicator.setAttribute('role','status');
  indicator.style.cssText='position:fixed;bottom:16px;left:16px;z-index:150;background:#fffdf8;border:1px solid #dedbd2;border-radius:12px;padding:10px 14px;font:12px system-ui;box-shadow:0 8px 30px #0001;max-width:290px';
  document.body.append(indicator);
  const status=message=>{indicator.textContent='☁ '+message};
  const rawSet=store.setItem.bind(store);
  let writeChain=Promise.resolve(),syncing=false,resync=false,onlineConfirmed=false;
  function keys(){
    const result=new Set(['atlas-demo-papers']);
    let papers=[];try{papers=JSON.parse(store.getItem('atlas-demo-papers')||'[]')}catch{}
    for(const p of Array.isArray(papers)?papers:[])if(p&&typeof p.id==='string'){
      result.add('atlas-reader-v2-'+p.id);result.add('atlas-note-'+p.id);
    }
    return [...result];
  }
  // Serialize edits to the same queue. Never let two concurrent edits delete each other's pending snapshot.
  async function enqueue(key,value){
    const id=idFor(key),meta=(await get('meta',id))||{revision:0};
    const pending=(await all('queue')).filter(op=>op.id===id);
    // Single transaction: remove superseded snapshots and insert the newest snapshot atomically.
    const op={operationId:crypto.randomUUID(),id,kind:kind(key),baseRevision:meta.revision||0,payload:{key,value}};
    await transaction('queue','readwrite',s=>{for(const old of pending)s.delete(old.operationId);return s.put(op)});
    status('Saved on this device · Awaiting sync');
  }
  function schedule(){if(syncing){resync=true;return}if(navigator.onLine)void sync()}
  store.setItem=function(key,value){
    const saved=rawSet(key,value);
    if(trackable(key)){
      // Capture the exact snapshot associated with this edit, not a later value.
      writeChain=writeChain.catch(()=>{}).then(async()=>{await saved;await enqueue(key,String(value))});
      writeChain.then(schedule).catch(e=>{console.error('Atlas local sync queue failed',e);status('Local change needs attention · Export backup')});
    }
    return saved;
  };
  async function request(path,options){
    const r=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
    if(!r.ok)throw new Error('API '+r.status);
    return r.json();
  }
  async function sync(){
    if(syncing){resync=true;return}
    if(!navigator.onLine){status('Offline · Saved on this device');return}
    syncing=true;resync=false;status('Syncing…');
    try{
      await writeChain; // Never read cloud state before local edits have reached the queue.
      const data=await request('/api/sync');onlineConfirmed=true;
      if(!Array.isArray(data.records))throw new Error('Unexpected cloud response');
      const remote=new Map(data.records.filter(r=>r?.payload&&trackable(r.payload.key)&&r.id===idFor(r.payload.key)).map(r=>[r.id,r]));
      let dirty=new Set((await all('queue')).map(q=>q.id));
      let changed=false,conflicts=0;
      for(const rec of remote.values()){
        const key=rec.payload.key,id=rec.id,local=store.getItem(key),meta=(await get('meta',id))||{revision:0};
        if(dirty.has(id)){
          if(rec.revision>meta.revision){
            await put('meta','conflict:'+id,{key,local,remote:rec.payload.value,remoteRevision:rec.revision,at:new Date().toISOString()});conflicts++;
          }
          continue;
        }
        if(local===null){
          await rawSet(key,rec.payload.value);await put('meta',id,{revision:rec.revision,syncedValue:rec.payload.value});changed=true;
        }else if(local===rec.payload.value){
          await put('meta',id,{revision:rec.revision,syncedValue:rec.payload.value});
        }else if(meta.syncedValue!==undefined&&local===meta.syncedValue){
          await rawSet(key,rec.payload.value);await put('meta',id,{revision:rec.revision,syncedValue:rec.payload.value});changed=true;
        }else if(rec.revision===meta.revision){
          // v0.8 may have lost an enqueue; preserve and retry the local snapshot.
          await enqueue(key,local);dirty.add(id);
        }else{
          // Ambiguous history: never silently overwrite local notes.
          await put('meta','conflict:'+id,{key,local,remote:rec.payload.value,remoteRevision:rec.revision,at:new Date().toISOString()});conflicts++;
        }
      }
      for(const key of keys()){
        const id=idFor(key),local=store.getItem(key);
        if(local!==null&&!remote.has(id)&&!dirty.has(id)){
          await enqueue(key,local);dirty.add(id);
        }
      }
      await writeChain;
      const outgoing=(await all('queue')).slice(0,50);
      if(outgoing.length){
        const result=await request('/api/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operations:outgoing})});
        if(!Array.isArray(result.results))throw new Error('Unexpected write response');
        for(const r of result.results){
          const op=outgoing.find(x=>x.operationId===r.operationId);if(!op)continue;
          if(r.status==='applied'||r.status==='already_applied'){
            // Do not remove a newer queued edit for this record.
            await put('meta',op.id,{revision:r.revision||op.baseRevision+1,syncedValue:op.payload.value});
            await transaction('queue','readwrite',s=>s.delete(op.operationId));
          }else if(r.status==='conflict'){
            await put('meta','conflict:'+op.id,{key:op.payload.key,local:store.getItem(op.payload.key),remoteRevision:r.serverRevision,at:new Date().toISOString()});conflicts++;
          }else{throw new Error('Cloud rejected a change ('+r.status+')')}
        }
      }
      const left=(await all('queue')).length;
      const savedConflicts=(await all('meta')).filter(x=>x&&typeof x==='object'&&x.remoteRevision!==undefined).length;
      if(conflicts||savedConflicts)status('Conflict needs review · Local notes preserved');
      else if(left)status(left+' pending changes · Saved locally');
      else status('All tracked changes synced · Cloudflare D1');
      if(changed)refresh();
    }catch(e){console.error('Atlas sync failed',e);status('Saved locally · Cloud unavailable ('+e.message+')')}
    finally{syncing=false;if(resync){resync=false;queueMicrotask(schedule)}}
  }
  // Manual, conservative recovery for a NEW/EMPTY local D1 after moving project folders.
  // Never rewrite a record if the server currently has that ID.
  async function exportBackup(){
    await writeChain;
    const data={format:'research-atlas-v09',exportedAt:new Date().toISOString(),local:Object.fromEntries(keys().filter(k=>store.getItem(k)!==null).map(k=>[k,store.getItem(k)])),queue:await all('queue'),meta:await all('meta')};
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),u=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=u;a.download='research-atlas-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);
  }
  const repair=document.createElement('button');repair.textContent='Repair local sync';repair.className='btn light';
  repair.style.cssText='position:fixed;bottom:56px;right:16px;z-index:150;font-size:12px';
  repair.title='Back up first, then safely recreate only records missing from the currently connected server';
  repair.onclick=async()=>{
    if(syncing){alert('Sync is running. Please try again in a moment.');return}
    repair.disabled=true;syncing=true;
    try{
      await writeChain;
      const initial=await request('/api/sync');if(!Array.isArray(initial.records))throw Error('Unexpected server response');
      const remote=new Map(initial.records.map(r=>[r.id,r]));
      const queue=await all('queue');
      const missing=queue.filter(op=>!remote.has(op.id)&&op.baseRevision>0&&trackable(op.payload?.key));
      const conflictMeta=(await all('meta')).filter(v=>v&&typeof v==='object'&&v.remoteRevision!==undefined);
      if(!missing.length){alert('No missing-server queued records need revision repair. Existing cloud conflicts were not changed.');return}
      const ok=confirm(`Found ${missing.length} pending record(s) absent from this server.\n\nA JSON backup will download first. Only records still absent from the server will be recreated. Existing server records will never be overwritten.\n\nPlease keep the backup file and original PDFs. Continue?`);
      if(!ok)return;
      await exportBackup();
      // Read again after the user's confirmation; reject if the server changed.
      const check=await request('/api/sync');if(!Array.isArray(check.records))throw Error('Unexpected server response');
      const currentIds=new Set(check.records.map(r=>r.id));
      const toRepair=missing.filter(op=>!currentIds.has(op.id));
      let repaired=0,failed=0;
      for(const old of toRepair){
        // Use the freshest local snapshot, including any unsent local edits.
        const local=store.getItem(old.payload.key);
        if(local===null){failed++;continue}
        const op={operationId:crypto.randomUUID(),id:old.id,kind:kind(old.payload.key),baseRevision:0,payload:{key:old.payload.key,value:local}};
        const result=await request('/api/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operations:[op]})});
        const r=result.results?.[0];
        if(r?.status!=='applied'&&r?.status!=='already_applied'){failed++;continue}
        // Verify the server stored the exact snapshot before removing local pending changes.
        const verified=await request('/api/sync');
        const match=verified.records?.find(x=>x.id===old.id&&x.payload?.value===local&&x.revision===r.revision);
        if(!match){failed++;continue}
        await put('meta',old.id,{revision:match.revision,syncedValue:local});
        const pending=(await all('queue')).filter(x=>x.id===old.id);
        // If the user edited while repairing, leave the newer operation for the normal sync.
        for(const item of pending)if(item.payload?.value===local)await remove('queue',item.operationId);
        await remove('meta','conflict:'+old.id);
        repaired++;
      }
      status(`Repair: ${repaired} verified, ${failed} need review`);
      alert(`Repair complete: ${repaired} verified record(s), ${failed} unresolved. Your backup was downloaded. If conflicts remain, do not delete the queue.`);
    }catch(e){console.error('Safe sync repair failed',e);status('Repair stopped · Local notes preserved');alert('Repair stopped safely: '+e.message)}
    finally{syncing=false;repair.disabled=false;queueMicrotask(schedule)}
  };
  document.body.append(repair);
  const backup=document.createElement('button');backup.textContent='Export sync backup';backup.className='btn light';
  backup.style.cssText='position:fixed;bottom:16px;right:16px;z-index:150;font-size:12px';
  backup.onclick=exportBackup;
  document.body.append(backup);
  window.addEventListener('online',schedule);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});
  status('Saved on this device · Checking cloud');schedule();
  return {sync,onlineConfirmed:()=>onlineConfirmed};
}
