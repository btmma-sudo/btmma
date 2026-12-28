import {callbackReadiness} from './riley-readiness.mjs';
import { WorkerEntrypoint } from 'cloudflare:workers';
export { default } from './dist/_worker.js/index.js';

// Internal RPC only. Fixed read-only projections for the private owner desk. No outgoing mail.
export class BTInquiryReview extends WorkerEntrypoint {
  async rileyCallbackReadiness(){ return callbackReadiness(this.env); }
  async ownerQueue(){
    const {AIRTABLE_API_TOKEN:token,AIRTABLE_BASE_ID:base}=this.env;
    if(!token||base!=='apptGRToJEGKv0NDa')return null;
    const ids=["fldMnw4NWwJjyq4A6","fldiJPnPtP7etz1R0","fldSp7jvYKpoBfpI4","fldNOxiFeB4eVNxct","fld5NgX4kQ3hG452O","fld45mcg9rN1wKGe8","fldfjcJssguyXTRR9"];
    const url=new URL('https://api.airtable.com/v0/'+base+'/tblSY1Nz0H1e7Ivcx');
    for(const name of ["Item","Review stage","David’s decision","Exact content","Destination","Next step","Version key"])url.searchParams.append('fields[]',name);
    url.searchParams.set('returnFieldsByFieldId','true');
    url.searchParams.set('filterByFormula','OR({Review stage}="Ready for review",{Review stage}="Revise",{Review stage}="Hold")');
    const r=await fetch(url.href,{method:'GET',redirect:'manual',cf:{cacheTtl:0},signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+token,'Cache-Control':'no-store'}});
    if(r.status!==200||r.redirected)return null;
    const page=await r.json();
    if(page.offset||!Array.isArray(page.records))return null;
    const seen=new Set(),items=[];
    for(const row of page.records){
      const [name,stage,decision,copy,destination,next,key]=ids.map(id=>row.fields[id]??'');
      if(![name,stage,decision,copy,destination,next,key].every(v=>typeof v==='string')||
         !['Ready for review','Revise','Hold'].includes(stage)||!name||!copy||!destination||!key||seen.has(key)||!/^rec[a-zA-Z0-9]{14}$/.test(row.id))return null;
      seen.add(key);
      items.push({id:row.id,name,stage,decision,copy,destination,next});
    }
    return items;
  }
  async reviewCandidates(){ return restrictedCandidates(this.env); }
  async consentCounts() {
    try {
      const { AIRTABLE_BASE_ID: base, AIRTABLE_API_TOKEN: token } = this.env;
      if (base !== 'apptGRToJEGKv0NDa' || !token) return null;
      const url = new URL('https://api.airtable.com/v0/' + base + '/tblZCXEuRKXiPZlc7');
      const ids = ['fldYCmlwzsrWKX0NJ','fld4n3GZrViM4x8NQ','fld7FFVyve0tVxyiG','fld9blXot7T8TMtFu','fldSsUxNCyFjeWBPG'];
      for (const name of ["Inquiry email permission","Inquiry contact gate","Do Not Contact","Inquiry permission evidence","Email"]) url.searchParams.append('fields[]', name);
      url.searchParams.set('returnFieldsByFieldId','true');
      const r = await fetch(url.toString(),{method:'GET',headers:{Authorization:'Bearer '+token,'Cache-Control':'no-store'},redirect:'manual',cf:{cacheTtl:0}});
      if ([401,403,422,429].includes(r.status)) return {blocked:r.status};
      if (r.status !== 200) return null;
      const page = await r.json();
      if ('offset' in page || !Array.isArray(page.records) || page.records.length>100) return null;
      let suppressed=0, review=0;
      for (const {fields:f} of page.records) {
        if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
        if (f[ids[2]]) suppressed++;
        else if (f[ids[0]]==='Verified for inquiry only' && f[ids[1]]==='REVIEW ONLY' &&
          typeof f[ids[3]]==='string' && f[ids[3]].trim() && typeof f[ids[4]]==='string' && f[ids[4]].trim()) review++;
      }
      return {total:page.records.length,suppressed,review};
    } catch { return {blocked:0}; }
  }
}

// Restricted service helper for the existing private BTInquiryReview entrypoint.
// Never mount on a public fetch route. Only eligible references leave the service.
async function restrictedCandidates(env){
 try{
  if(env.AIRTABLE_BASE_ID!=='apptGRToJEGKv0NDa'||!env.AIRTABLE_API_TOKEN)return null;
  const url=new URL('https://api.airtable.com/v0/apptGRToJEGKv0NDa/tblZCXEuRKXiPZlc7');
  for(const name of ['Inquiry email permission','Inquiry contact gate','Do Not Contact','Inquiry permission evidence','Email'])url.searchParams.append('fields[]',name);
  url.searchParams.set('returnFieldsByFieldId','true');
  const r=await fetch(url.href,{method:'GET',headers:{Authorization:'Bearer '+env.AIRTABLE_API_TOKEN,'Cache-Control':'no-store'},redirect:'manual',cf:{cacheTtl:0},signal:AbortSignal.timeout(6000)});
  if(r.status!==200)return null;
  const page=await r.json();
  if('offset' in page||!Array.isArray(page.records)||page.records.length>100)return null;
  const key=f=>typeof f.fldSsUxNCyFjeWBPG==='string'?f.fldSsUxNCyFjeWBPG.trim().toLowerCase():'';
  const out=[];
  for(const {id,fields:f} of page.records){
   if(!f||typeof f!=='object'||Array.isArray(f))return null;
   if(!key(f)||f.fldYCmlwzsrWKX0NJ!=='Verified for inquiry only'||f.fld4n3GZrViM4x8NQ!=='REVIEW ONLY'||(f.fld7FFVyve0tVxyiG!==false&&f.fld7FFVyve0tVxyiG!==undefined)||!/^gmail:[a-f0-9]{12,32}$/.test(f.fld9blXot7T8TMtFu))continue;
   if(page.records.filter(row=>key(row.fields)===key(f)).length!==1)continue;
   out.push({id,cellValuesByFieldId:{fldSsUxNCyFjeWBPG:f.fldSsUxNCyFjeWBPG,fldYCmlwzsrWKX0NJ:f.fldYCmlwzsrWKX0NJ,fld4n3GZrViM4x8NQ:f.fld4n3GZrViM4x8NQ,fld9blXot7T8TMtFu:f.fld9blXot7T8TMtFu}});
  }
  return out;
 }catch{return null}
}
