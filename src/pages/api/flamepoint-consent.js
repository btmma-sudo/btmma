// Consent capture only. Must be enabled on an isolated FlamePoint consent store.
// No calls to CRM, payments, messaging systems or AI; HALT is not changed.
export const prerender = false;
export const CONSENT_TEXT = "I agree to receive emails from FlamePoint about the Founders Club, product updates and offers. I can unsubscribe at any time.";
export const CONSENT_VERSION = "fp-marketing-2026-12-27-v1";
const MAX_BYTES = 4096;
const HOSTS = new Set(["burningtreemma.com", "www.burningtreemma.com"]);
const reply = (status, message, recorded = false) => new Response(JSON.stringify({ recorded, message }), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
});
const unavailable = (code = "FP01") => reply(503, `FlamePoint signup is temporarily unavailable. No permission was recorded. (${code})`);
async function readBounded(request) {
  if (Number(request.headers.get("content-length") || 0) > MAX_BYTES || !request.body) throw new Error("size");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, raw = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) { await reader.cancel(); throw new Error("size"); }
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } finally { reader.releaseLock(); }
}

// Siteverify's idempotency key allows a retry of the same redemption after a transient
// failure. Never persist, echo, or log visitor tokens, IP addresses, secrets or emails.
async function verifyTurnstile(secret, token) {
  const payload = JSON.stringify({ secret, response: token, idempotency_key: crypto.randomUUID() });
  for (let attempt = 0; attempt < 2; attempt++) {
    let stage = "network";
    try {
      const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "content-type": "application/json", "accept": "application/json" },
        body: payload,
        // Manual mode is supported on the existing compatibility date; never follow redirects.
        redirect: "manual",
        ...(typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(8000) } : {}),
      });
      stage = "http";
      if (response.redirected || (response.status >= 300 && response.status < 400)) {
        console.warn("FP_CONSENT_SITEVERIFY", { attempt: attempt + 1, stage: "redirect_rejected", status: response.status });
        return null;
      }
      if (!response.ok) {
        console.warn("FP_CONSENT_SITEVERIFY", { attempt: attempt + 1, stage, status: response.status });
        if (attempt === 0 && (response.status === 429 || response.status >= 500)) continue;
        return null;
      }
      stage = "parse";
      const result = await response.json();
      if (!result || typeof result !== "object") throw new Error("invalid response");
      if (result.success !== true && Array.isArray(result["error-codes"]) && result["error-codes"].includes("internal-error")) {
        console.warn("FP_CONSENT_SITEVERIFY", { attempt: attempt + 1, stage: "provider_internal_error" });
        if (attempt === 0) continue;
        return null;
      }
      return result;
    } catch {
      console.warn("FP_CONSENT_SITEVERIFY", { attempt: attempt + 1, stage });
      if (attempt === 1) return null;
    }
  }
  return null;
}

export async function POST({ request, locals }) {
  const url = new URL(request.url);
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname) || request.headers.get("origin") !== url.origin) {
    return reply(403, "Submit from the FlamePoint page.");
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(415, "Invalid signup format.");
  const env = locals?.runtime?.env ?? {};
  if (env.FLAMEPOINT_CONSENT_ENABLED !== "true" || !env.FLAMEPOINT_CONSENT_DB || !env.SITE_GUIDE_LIMIT || !env.FLAMEPOINT_CONSENT_TURNSTILE_SECRET) return unavailable();
  let data;
  try { data = await readBounded(request); } catch { return reply(400, "Invalid signup."); }
  if (!data || typeof data !== "object" || Array.isArray(data) || data.marketingConsent !== true) return reply(400, "Please explicitly choose to receive FlamePoint email updates.");
  const business = typeof data.business === "string" ? data.business.trim() : "";
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  const token = typeof data.turnstileToken === "string" ? data.turnstileToken : "";
  if (!business || business.length > 120 || /[<>\x00-\x1f\x7f]/.test(business) || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || !token || token.length > 2048) return reply(400, "Check the business name, email and security verification.");
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return unavailable("FP02");
  let failureCode = "FP03";
  try {
    // Separate keys keep existing school guide rate-limit counters untouched.
    const local = await env.SITE_GUIDE_LIMIT.limit({ key: "fp-consent-ip-v1:" + ip });
    const total = await env.SITE_GUIDE_LIMIT.limit({ key: "fp-consent-global-v1" });
    if (!local.success || !total.success) return reply(429, "Please wait before trying again.");
    failureCode = "FP04";
    const result = await verifyTurnstile(env.FLAMEPOINT_CONSENT_TURNSTILE_SECRET, token);
    if (!result) return unavailable("FP04");
    if (result.success !== true || result.hostname !== url.hostname || result.action !== "fp_consent") return reply(400, "Complete the security verification and try again.");
    // Atomic bounded insertion preserves earlier evidence and never updates existing prospect rows.
    failureCode = "FP05";
    const saved = await env.FLAMEPOINT_CONSENT_DB.prepare(
      "INSERT OR IGNORE INTO flamepoint_marketing_consent (email,business,consent_text,consent_version,source,consented_at,mailbox_status,owner_approval,outbound_hold) SELECT ?,?,?,?,?,?,'unverified','not_approved',1 WHERE (SELECT COUNT(*) FROM flamepoint_marketing_consent)<4000"
    ).bind(email,business,CONSENT_TEXT,CONSENT_VERSION,url.origin+"/flamepoint/#founders-club",new Date().toISOString()).run();
    if (saved?.success !== true) return unavailable("FP05");
    if (saved.meta?.changes !== 1) return reply(409,"We could not record a new signup. If you already signed up, no further action is needed.");
    return reply(201, "Signup recorded. No email or payment was sent.", true);
  } catch { return unavailable(failureCode); }
}
