import { WorkerEntrypoint } from 'cloudflare:workers';
export { default } from './dist/_worker.js/index.js';

// Internal RPC only. No record access, arbitrary parameters or outgoing mail.
export class BTInquiryReview extends WorkerEntrypoint {
  async consentCounts() {
    try {
      const { AIRTABLE_BASE_ID: base, AIRTABLE_API_TOKEN: token } = this.env;
      if (base !== 'apptGRToJEGKv0NDa' || !token) return null;
      const url = new URL('https://api.airtable.com/v0/' + base + '/tblZCXEuRKXiPZlc7');
      const ids = ['fldYCmlwzsrWKX0NJ','fld4n3GZrViM4x8NQ','fld7FFVyve0tVxyiG','fld9blXot7T8TMtFu','fldSsUxNCyFjeWBPG'];
      for (const name of ["Inquiry email permission","Inquiry contact gate","Do Not Contact","Inquiry permission evidence","Email"]) url.searchParams.append('fields[]', name);
      url.searchParams.set('returnFieldsByFieldId','true');
      const r = await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000)});
      if (r.status === 403 || r.status === 401) throw new Error('Access denied');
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
    } catch { throw new Error('Reader unavailable'); }
  }
}
