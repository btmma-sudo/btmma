// Private Worker RPC only. Aggregate reasons for review, never clearance to dial.
const scope='burning-tree:adult-class-inquiry:one-ai-callback';
const base='apptGRToJEGKv0NDa';
const fields=[
 ['tblZCXEuRKXiPZlc7',['Name','Phone Number','Walk-In Information & Interest','Do Not Contact','Stage','SMS Opted Out','Membership Holds and Cancellations','Additional Notes','Notes','AI Preferred Callback Time','AI Call Reason','Retell Call ID','Inquiry contact gate','Lead Source','Email','Enrollment review','Lead Reporting Category','Inquiry email permission','Riley review','AI Follow-Up Required']],
 ['tblMJMwrSasASZtk6',['Visitor / Parent Name','Phone','CRM Lead','Do Not Contact','Preferred Contact Method','Inquiry Status','Last Contacted','Questions / Concerns','Consent Notes / Source','Next Action','Staff Notes','Inquiry Channel','Email','Student Age']]
];
const number=n=>typeof n==='string'&&/^[+(). 0-9-]+$/.test(n)?n.replace(/\D/g,'').replace(/^1(?=\d{10}$)/,''):'';
const record=r=>typeof r==='string'&&/^rec[a-zA-Z0-9]{14}$/.test(r);
const wording="I’m 18 or older and this is my number. I request one automated call from Riley, Burning Tree Mixed Martial Arts’ AI voice assistant, about this class inquiry only. I agree to live AI processing, transcription and recording of this call. I’ll be in the Eastern time zone and can take the call between 9 a.m. and 6 p.m. within the next 48 hours. Optional. Leave unchecked for a human reply. You can inquire or enroll without agreeing to an AI call. To withdraw your request, call (410) 218-0894.";
const path='/29-trial/#help-find-a-class';
async function readAll(token,idx){
 const [table,names]=fields[idx],seen=new Set(),rows=[];
 let offset='';
 for(let i=0;i<12;i++){
  const u=new URL('https://api.airtable.com/v0/'+base+'/'+table);
  for(const name of names)u.searchParams.append('fields[]',name);
  if(offset)u.searchParams.set('offset',offset);
  const res=await fetch(u.href,{method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000),headers:{Authorization:'Bearer '+token}});
  if(res.status!==200||res.redirected)throw Error('crm');
  const page=await res.json();
  if(!Array.isArray(page.records))throw Error('page');
  for(const r of page.records){
   if(!record(r.id)||!r.fields||typeof r.fields!=='object'||Array.isArray(r.fields)||seen.has(r.id))throw Error('row');
   seen.add(r.id);
   const links=r.fields[names[2]]??[];
   if(!Array.isArray(links)||!links.every(record))throw Error('links');
   rows.push({idx,id:r.id,f:r.fields,links,number:number(r.fields[names[1]])});
  }
  if(page.offset===undefined)return rows;
  if(typeof page.offset!=='string'||!page.offset||seen.has(page.offset))throw Error('cursor');
  offset=page.offset;seen.add(offset);
 }
 throw Error('incomplete');
}
function related(rows,q){
 const ids=new Set([q.lead_id,q.interest_id]),nums=new Set();
 for(let prev=-1;prev!==ids.size+nums.size;){
  prev=ids.size+nums.size;
  for(const row of rows){
   if(!ids.has(row.id)&&!row.links.some(x=>ids.has(x))&&!nums.has(row.number))continue;
   ids.add(row.id);
   for(const id of row.links)ids.add(id);
   if(row.number)nums.add(row.number);
  }
 }
 const all=rows.filter(r=>ids.has(r.id));
 if(all.length!==ids.size||nums.size!==1||all.some(r=>!r.number))throw Error('missing link');
 return all;
}
async function phoneLock(phone){
 if(typeof phone!=='string'||!/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(phone))throw Error('invalid US number');
 const data=new TextEncoder().encode('burning-tree:callback-phone:v1:'+phone);
 const bytes=await crypto.subtle.digest('SHA-256',data);
 return 'phone-v1:'+Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
async function reason(rows,attempted,q){
 const all=related(rows,q);
 if(all.some(r=>attempted.has(r.id)||r.f['Retell Call ID']||r.f['Last Contacted']))return 'attempted';
 if(all.some(r=>r.f['Do Not Contact']||r.f['SMS Opted Out']||r.f['Stage']==='Do Not Contact'||r.f['Inquiry contact gate']==='SUPPRESSED'||['Withdrawn or STOP','Suppressed or bounced'].includes(r.f['Inquiry email permission'])))return 'suppressed';
 const l=all.find(r=>!r.idx&&r.id===q.lead_id),w=all.find(r=>r.idx&&r.id===q.interest_id);
 if(!l||!w||!l.links.includes(w.id)||!w.links.includes(l.id)||!/^([2-9]\d{2}){2}\d{4}$/.test(l.number)||
   !l.f.Name||l.f.Name!==w.f['Visitor / Parent Name']||l.f['Lead Source']!==path||w.f['Preferred Contact Method']!=='Phone Call'||
   w.f['Inquiry Status']!=='Follow-Up Needed'||w.f['Inquiry Channel']!=='Website — Help Me Find a Class')return 'conflict';
 // A phone-only match is a hold, not proof that two people are the same.
 if(attempted.has(await phoneLock('+1'+l.number)))return 'contactHold';
 const fingerprint=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([l.id,w.id,l.f.Name.trim(),'+1'+l.number])));
 if(q.identity_digest!==Array.from(new Uint8Array(fingerprint),v=>v.toString(16).padStart(2,'0')).join('')||
    q.wording_version!=='bt-class-2026-12-28-v1'||q.wording!==wording||
    !['https://burningtreemma.com'+path,'https://www.burningtreemma.com'+path].includes(q.source))return 'conflict';
 if(q.revoked_utc!==null)return 'revoked';
 // Separate phone path for the exact first-party form only. Preserve the email gate.
 // Unexpected notes and any additional linked or phone-matched records require review.
 if(all.length!==2||l.links.length!==1||w.links.length!==1||
    l.f.Stage!=='New'||l.f['Enrollment review']!=='Review inquiry'||
    l.f['Lead Reporting Category']!=='$29 Trial Registration'||
    l.f['Riley review']!=='Non-call review — Review inquiry'||
    l.f['Inquiry contact gate']!=='HOLD — missing email'||l.f.Email||w.f.Email||
    l.f['Membership Holds and Cancellations']?.length||l.f.Notes||
    l.f['AI Preferred Callback Time']||l.f['AI Call Reason']||l.f['AI Follow-Up Required']||
    w.f['Questions / Concerns']||w.f['Consent Notes / Source']||w.f['Next Action'])return 'contactHold';
 const age=w.f['Student Age'];
 if(!Number.isInteger(age)||age<0||age>120||
   l.f['Additional Notes']!==['Class inquiry','Student age: '+age+' years','Preferred contact: Phone call','Riley AI callback requested. Verify the separate permission record and all contact holds before any call.'].join('\n')||
   w.f['Staff Notes']!==['Submitted through the website class inquiry form.','Page: '+path,'Student age: '+age+' years','Riley AI callback requested. Permission and hold checks pending.'].join('\n'))return 'contactHold';
 // The student's age checks integrity of the original notes only.
 if(q.evidence_complete!==1||!q.verification_reference?.trim()||!Number.isInteger(q.verified_utc)||q.verified_utc<q.requested_utc||
   q.verified_utc>Date.now()/1000||q.expires_utc!==q.requested_utc+172800||q.expires_utc<=Date.now()/1000)return 'unverified';
 const proof=JSON.parse(q.verification_reference);
 if(!/^[a-zA-Z0-9_-]{8,128}$/.test(proof.evidence)||!/^[a-zA-Z0-9_-]{3,96}$/.test(proof.verifier))return 'unverified';
 // A preflight never treats free text or a gate label as approval.
 return 'review';
}
export async function callbackReadiness(env){
 try{
  const db=env.BT_RILEY_CALLBACKS;
  if(!db||env.AIRTABLE_BASE_ID!==base||!env.AIRTABLE_API_TOKEN)return null;
  const parts=await db.batch([
   db.prepare('SELECT owner_clearance,emergency_stop,cap_cents,revision FROM bt_callback_control WHERE scope=?').bind(scope),
   db.prepare('SELECT record_id,attempt_key,dispatch_state,reserved_cents FROM bt_riley_attempts LIMIT 5001'),
   db.prepare('SELECT * FROM bt_callback_review_v1 WHERE expires_utc>unixepoch() ORDER BY requested_utc DESC LIMIT 101')
  ]);
  if(parts.length!==3||parts.some(r=>!r.success||!Array.isArray(r.results)))return null;
  const [controls,attempts,requests]=parts.map(r=>r.results);
  if(controls.length!==1||requests.length>100||attempts.length>5000)return null;
  const c=controls[0],reserved=attempts.reduce((n,a)=>n+a.reserved_cents,0);
  if(!Number.isSafeInteger(c.cap_cents)||c.cap_cents<0||c.cap_cents>2307||reserved>c.cap_cents||attempts.some(a=>!Number.isSafeInteger(a.reserved_cents)||a.reserved_cents<0||!['manual','reserved','submitted','unknown'].includes(a.dispatch_state))||!Number.isSafeInteger(reserved)||reserved<0)return null;
  const exclusions=['rec2EgYW3pxwaL1V9','recU3G0BtuAzpG2w1','recDjg7cT24HOPI6G'];
  if(!attempts.some(a=>a.attempt_key==='manual_dec28_2026'&&a.dispatch_state==='manual'&&/^phone-v1:[a-f0-9]{64}$/.test(a.record_id)&&a.reserved_cents===0))return null;
  if(!exclusions.every(id=>attempts.some(a=>a.record_id===id&&a.attempt_key==='manual_dec28_2026'&&a.dispatch_state==='manual')))return null;
  const out={version:1,stopped:c.emergency_stop!==0||c.owner_clearance!==1,cap:c.cap_cents,reserved,
    attempts:new Set(attempts.map(a=>a.attempt_key)).size,requests:requests.length,attempted:0,suppressed:0,conflict:0,revoked:0,contactHold:0,unverified:0,review:0};
  if(requests.length){
   const rows=(await Promise.all([0,1].map(i=>readAll(env.AIRTABLE_API_TOKEN,i)))).flat();
   const ids=new Set(attempts.map(a=>a.record_id));
   for(const q of requests)out[await reason(rows,ids,q)]++;
  }
  return out;
 }catch{return null}
}
