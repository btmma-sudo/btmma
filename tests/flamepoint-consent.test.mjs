import test from "node:test";
import assert from "node:assert/strict";
import { POST, CONSENT_TEXT, CONSENT_VERSION } from "../src/pages/api/flamepoint-consent.js";
const host="https://burningtreemma.com";
const good={business:"Example Business",email:"Person@Example.invalid",marketingConsent:true,turnstileToken:"fixture"};
const request=(body=good,origin=host)=>new Request(host+"/api/flamepoint-consent",{method:"POST",headers:{"origin":origin,"content-type":"application/json","CF-Connecting-IP":"192.0.2.1"},body:JSON.stringify(body)});
const writes=[],limits=[];
let verification={success:true,hostname:"burningtreemma.com",action:"fp_consent"};
let changes=1,allow=true;
const env={FLAMEPOINT_CONSENT_ENABLED:"true",FLAMEPOINT_CONSENT_TURNSTILE_SECRET:"test-only",SITE_GUIDE_LIMIT:{limit:async({key})=>{limits.push(key);return {success:allow}}},FLAMEPOINT_CONSENT_DB:{prepare(sql){assert.match(sql,/INSERT OR IGNORE INTO flamepoint_marketing_consent/);assert.doesNotMatch(sql,/\bUPDATE\b/i);return {bind(...args){return {run:async()=>{writes.push(args);return {success:true,meta:{changes}}}}}}}}};
const invoke=(req,e=env)=>POST({request:req,locals:{runtime:{env:e}}});
const original=globalThis.fetch;
globalThis.fetch=async(url)=>{assert.equal(url,"https://challenges.cloudflare.com/turnstile/v0/siteverify");return Response.json(verification);};
test("consent only; guard checks and no external messaging",async()=>{
  try{
    assert.equal((await invoke(request(),{})).status,503);
    assert.equal((await invoke(request(),{...env,FLAMEPOINT_CONSENT_ENABLED:"false"})).status,503);
    assert.equal((await invoke(request(good,"https://unauthorized.invalid"))).status,403);
    assert.equal((await invoke(request({...good,marketingConsent:false}))).status,400);
    assert.equal((await invoke(request({...good,email:"not an email"}))).status,400);
    assert.equal((await invoke(request({...good,business:"x".repeat(5000)}))).status,400);
    assert.equal(writes.length,0);
    allow=false;assert.equal((await invoke(request())).status,429);allow=true;
    verification={...verification,action:"wrong"};assert.equal((await invoke(request())).status,400);
    verification={...verification,action:"fp_consent",hostname:"wrong.invalid"};assert.equal((await invoke(request())).status,400);
    assert.equal(writes.length,0);
    verification={...verification,hostname:"burningtreemma.com"};
    const answer=await invoke(request());assert.equal(answer.status,201);assert.equal((await answer.json()).recorded,true);
    assert.equal(writes.length,1);assert.deepEqual(writes[0].slice(0,5),["person@example.invalid","Example Business",CONSENT_TEXT,CONSENT_VERSION,host+"/flamepoint/#founders-club"]);
    assert.ok(limits.every(k=>k.startsWith("fp-consent-")));
    changes=0;const duplicate=await invoke(request());assert.equal(duplicate.status,409);assert.equal((await duplicate.json()).recorded,false);
  }finally{globalThis.fetch=original;}
});
