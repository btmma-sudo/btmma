import { upcomingTrialClasses, trialClassEligible } from "../../data/trial-classes";
import { PNO_SOURCE, reconcilePnoPayment } from "../../lib/parents-night-out.js";
import { SEMINAR_SOURCE, reconcileSeminarPayment } from "../../lib/seminar-payment-reconciliation.js";
import { FLAME_SOURCE, reconcileFlamePayment } from "../../lib/build-a-flame.js";
// Isolated live payment webhook. Public live checkout is not enabled.
// Only reconcile signed, paid, verified checkout sessions tied to LIVE_TRIAL_DB.
export const prerender = false;
const reply = (message, status) => new Response(JSON.stringify({ message }), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" }
});
const encoder = new TextEncoder();
const constantTimeEqual = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};
export async function POST({ request, locals }) {
  const env = locals?.runtime?.env ?? {};
  if (!env.STRIPE_LIVE_WEBHOOK_SECRET || !env.LIVE_TRIAL_DB || !/^((sk|rk)_live_)/.test(String(env.STRIPE_LIVE_SECRET_KEY))) return reply("Webhook not configured", 503);
  const signature = request.headers.get("stripe-signature") || "";
  const timestamp = signature.split(",").find((part) => part.startsWith("t="))?.slice(2);
  const signatures = signature.split(",").filter((part) => part.startsWith("v1=")).map((part) => part.slice(3));
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300 || signatures.length === 0) {
    return reply("Invalid webhook signature", 400);
  }
  const body = await request.text();
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.STRIPE_LIVE_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(timestamp + "." + body)));
  const expected = Array.from(mac, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const verified = signatures.some((value) => /^[0-9a-f]{64}$/i.test(value) &&
    constantTimeEqual(encoder.encode(value.toLowerCase()), encoder.encode(expected)));
  if (!verified) return reply("Invalid webhook signature", 400);
  let event;
  try { event = JSON.parse(body); } catch { return reply("Invalid JSON", 400); }
  if (typeof event.id !== "string" || !event.id.startsWith("evt_")) return reply("Invalid event", 400);
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"].includes(event.type)) return reply("Ignored", 200);
  if (event.livemode !== true || !/^((sk|rk)_live_)/.test(String(env.STRIPE_LIVE_SECRET_KEY))) return reply("Live key required", 503);
  // Build a Flame: no overall attendee cap. Stripe is re-read and paid status
  // reconciled against its dedicated D1 registration record.
  if (event.data?.object?.metadata?.btmma_source === FLAME_SOURCE) {
    const id = event.data?.object?.id;
    if (typeof id !== "string" || !/^cs_live_[A-Za-z0-9_]{10,180}$/.test(id))
      return reply("Invalid Build a Flame checkout reference", 400);
    try {
      const verified = await reconcileFlamePayment(env, id);
      if (!verified.confirmed && event.type !== "checkout.session.async_payment_failed")
        return reply("Workshop payment verification pending", 503);
      await env.LIVE_TRIAL_DB.prepare(
        "INSERT OR IGNORE INTO stripe_webhook_events (event_id,event_type) VALUES (?,?)"
      ).bind(event.id, event.type).run();
      return reply(verified.confirmed ? "Build a Flame payment and seats confirmed" : "Workshop payment not completed", 200);
    } catch (error) {
      console.error("Build a Flame Stripe reconciliation pending", String(error).slice(0, 160));
      return reply("Workshop payment requires verification", 503);
    }
  }
  // Parents Night Out: isolated guardian registration in Airtable.
  // Stripe is independently re-fetched and verified before marking any payment Paid.
  if (event.data?.object?.metadata?.btmma_source === PNO_SOURCE) {
    const id = event.data?.object?.id;
    if (typeof id !== "string" || !/^cs_live_[A-Za-z0-9_]{10,180}$/.test(id))
      return reply("Invalid Parents Night Out checkout reference", 400);
    const failed = event.type === "checkout.session.async_payment_failed";
    try {
      const reconciliation = await reconcilePnoPayment(env, id, failed);
      if (!reconciliation.confirmed && !failed) return reply("Event payment awaiting Stripe confirmation", 503);
      await env.LIVE_TRIAL_DB.prepare(
        "INSERT OR IGNORE INTO stripe_webhook_events (event_id,event_type) VALUES (?,?)"
      ).bind(event.id, event.type).run();
      return reply(reconciliation.confirmed ? "Parents Night Out payment verified" : "Parents Night Out payment failed", 200);
    } catch (error) {
      console.error("Parents Night Out reconciliation pending", String(error).slice(0, 180));
      return reply("Event payment reconciliation pending", 503);
    }
  }
  // Paid seminar tickets: verify Stripe and every signed waiver before updating
  // the separate Seminar Waivers Airtable table. Never touch trial enrollment.
  if (event.data?.object?.metadata?.btmma_source === SEMINAR_SOURCE) {
    const id = event.data?.object?.id;
    if (typeof id !== "string" || !/^cs_live_[A-Za-z0-9_]{10,180}$/.test(id))
      return reply("Invalid seminar checkout reference", 400);
    try {
      const failed = event.type === "checkout.session.async_payment_failed";
      const checked = await reconcileSeminarPayment(env, id, failed);
      // Async methods may complete later. Stripe's async success event will
      // independently trigger the same idempotent reconciliation.
      await env.LIVE_TRIAL_DB.prepare(
        "INSERT OR IGNORE INTO stripe_webhook_events (event_id,event_type) VALUES (?,?)"
      ).bind(event.id, event.type).run();
      return reply(checked.confirmed ? "Seminar payment and signed waivers verified" :
        (checked.failed ? "Seminar payment failed" : "Seminar payment pending"), 200);
    } catch (error) {
      console.error("Seminar payment reconciliation pending", String(error).slice(0, 180));
      return reply("Seminar payment requires reconciliation", 503);
    }
  }
  // Separate birthday deposit fulfillment, verified against Stripe and the saved
  // studio-approved amount. Do not run $29 trial logic for this event.
  if (event.data?.object?.metadata?.btmma_source === "btmma_birthday_deposit_v1") {
    const id = event.data?.object?.id;
    if (typeof id !== "string" || !/^cs_live_[\w]+$/.test(id)) return reply("Invalid birthday checkout", 400);
    const booking = await env.LIVE_TRIAL_DB.prepare("SELECT * FROM birthday_party_requests WHERE stripe_session_id = ?").bind(id).first();
    if (!booking || !Number.isInteger(booking.deposit_cents) || booking.deposit_cents <= 0) return reply("Unknown birthday checkout", 503);
    const already = await env.LIVE_TRIAL_DB.prepare("SELECT event_id FROM stripe_webhook_events WHERE event_id = ?").bind(event.id).first();
    if (already) return reply("Already processed", 200);
    const check = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(id), {
      headers: { Authorization: "Bearer " + env.STRIPE_LIVE_SECRET_KEY }
    });
    if (!check.ok) return reply("Birthday Stripe verification unavailable", 503);
    const session = await check.json();
    if (session.livemode !== true || session.mode !== "payment" || session.currency !== "usd" ||
        session.client_reference_id !== booking.id || session.metadata?.btmma_source !== "btmma_birthday_deposit_v1" ||
        session.amount_total !== booking.deposit_cents) return reply("Birthday deposit mismatch", 409);
    if (session.payment_status === "paid") {
      await env.LIVE_TRIAL_DB.prepare(
        "UPDATE birthday_party_requests SET status='deposit_paid',paid_at=COALESCE(paid_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('approved','checkout_open','deposit_paid')"
      ).bind(booking.id).run();
    }
    await env.LIVE_TRIAL_DB.prepare("INSERT OR IGNORE INTO stripe_webhook_events (event_id,event_type) VALUES (?,?)")
      .bind(event.id,event.type).run();
    return reply(session.payment_status === "paid" ? "Birthday party deposit paid" : "Birthday payment not yet completed",200);
  }
  // Account-level webhook also receives Checkout from unrelated Stripe products.
  // Only this enrollment integration's signed Stripe events are ours.
  if (event.data?.object?.metadata?.btmma_source !== "btmma_29_trial_live_v1")
    return reply("Ignored unrelated checkout", 200);
  // The trial fulfillment path still requires the separate Airtable CRM.
  if (!env.AIRTABLE_API_TOKEN || !env.AIRTABLE_BASE_ID) return reply("Trial CRM is unavailable", 503);
  const sessionId = event.data?.object?.id;
  if (typeof sessionId !== "string" || !sessionId.startsWith("cs_live_")) return reply("Invalid session", 400);
  // Only sessions reserved through the live student-specific checkout flow are eligible.
  const row = await env.LIVE_TRIAL_DB.prepare("SELECT id, airtable_record_id, state FROM trial_registrations WHERE stripe_session_id = ?").bind(sessionId).first();
  if (!row) return reply("Unrecognized checkout session", 503);
  const already = await env.LIVE_TRIAL_DB.prepare("SELECT event_id FROM stripe_webhook_events WHERE event_id = ?").bind(event.id).first();
  if (already) return reply("Already processed", 200);
  // Re-fetch from Stripe: never trust a browser redirect or unsigned session metadata.
  const stripeResponse = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(sessionId), {
    headers: { Authorization: "Bearer " + env.STRIPE_LIVE_SECRET_KEY }
  });
  if (!stripeResponse.ok) return reply("Stripe verification unavailable", 503);
  const session = await stripeResponse.json();
  if (session.livemode !== true || session.mode !== "payment" ||
      session.currency !== "usd" || session.amount_total !== 2900 ||
      session.id !== sessionId || session.metadata?.btmma_source !== "btmma_29_trial_live_v1" ||
      session.client_reference_id !== row.id) return reply("Session mismatch", 503);
  if (event.type === "checkout.session.async_payment_failed") {
    // Do not release the reservation automatically; staff must reconcile failed/late payments.
    await env.LIVE_TRIAL_DB.prepare("UPDATE trial_registrations SET state = 'manual_review', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND state != 'paid'").bind(row.id).run();
  } else {
    if (session.payment_status !== "paid") return reply("Awaiting payment", 503);
    if (row.state !== "paid") {
      // Claim this verified payment before touching the Lead. A simultaneous event
      // yields to the current owner. On retry re-read the Lead before any write.
      const intentId = session.payment_intent;
      if (row.state !== "checkout_open" || typeof intentId !== "string" ||
          !/^pi_[A-Za-z0-9]{10,100}$/.test(intentId)) return reply("Payment requires review", 503);
      const claim = await env.LIVE_TRIAL_DB.prepare(
        "UPDATE trial_registrations SET stripe_payment_intent_id=?, updated_at=CURRENT_TIMESTAMP " +
        "WHERE id=? AND stripe_session_id=? AND state='checkout_open' AND " +
        "(stripe_payment_intent_id IS NULL OR stripe_payment_intent_id='' OR " +
        "(stripe_payment_intent_id=? AND updated_at < datetime('now','-120 seconds')))"
      ).bind(intentId,row.id,sessionId,intentId).run();
      if (claim.meta?.changes !== 1) return reply("Payment review in progress",503);
      const url = "https://api.airtable.com/v0/" + encodeURIComponent(env.AIRTABLE_BASE_ID) + "/tblZCXEuRKXiPZlc7/" + encodeURIComponent(row.airtable_record_id);
      const current = await fetch(url, { headers: { Authorization: "Bearer " + env.AIRTABLE_API_TOKEN } });
      if (!current.ok) return reply("Airtable verification unavailable", 503);
      const student = await current.json();
      // Resolve canonical Airtable field IDs instead of relying on visible labels.
      // The existing checkbox may be spelled "Trial" or "Trail" in the base.
      const schemaResponse = await fetch(
        "https://api.airtable.com/v0/meta/bases/" + encodeURIComponent(env.AIRTABLE_BASE_ID) + "/tables",
        { headers: { Authorization: "Bearer " + env.AIRTABLE_API_TOKEN } }
      );
      if (!schemaResponse.ok) {
        console.error("Airtable schema lookup failed", { status: schemaResponse.status });
        return reply("Airtable field lookup unavailable", 503);
      }
      const schema = await schemaResponse.json();
      const leadTable = schema.tables?.find(t => t.id === "tblZCXEuRKXiPZlc7");
      const paymentField = leadTable?.fields?.find(f => f.name.trim().toLowerCase() === "payment status");
      const checkoutSessionField = leadTable?.fields?.find(f => f.name.trim().toLowerCase() === "stripe checkout session id" && f.type === "singleLineText");
      const trialField = leadTable?.fields?.find(f =>
        /29/.test(f.name) && /tr(?:ia|ai)l/i.test(f.name) && /used/i.test(f.name)
      );
      if (!paymentField || !trialField || trialField.type !== "checkbox") {
        console.error("Airtable fulfillment fields not found", {
          paymentStatusFound: Boolean(paymentField),
          trialCheckboxFound: Boolean(trialField),
          trialFieldType: trialField?.type || "missing"
        });
        return reply("Airtable payment fields require review", 503);
      }
      const f = student.fields;
      if (student.id !== row.airtable_record_id || !f || !f["Student Name"] || !f["Student Date of Birth"] ||
          row.state !== "checkout_open" || /Cash App direct payment selected:|Zelle direct /.test(String(f["Additional Notes"] || "")))
        return reply("Student requires manual review", 503);
      const previous = checkoutSessionField && f[checkoutSessionField.name];
      const reconciled = previous === sessionId && f[trialField.name] === true && f[paymentField.name] === "Paid";
      if (!reconciled && ((previous && previous !== sessionId) || f[trialField.name] ||
          (f[paymentField.name] && f[paymentField.name] !== "Unpaid")))
        return reply("Payment record requires manual review", 503);
      if (!reconciled) {
        const updated = await fetch(url, {
          method: "PATCH",
          headers: { Authorization: "Bearer " + env.AIRTABLE_API_TOKEN, "Content-Type": "application/json" },
          body: JSON.stringify({ fields: { [trialField.id]: true, [paymentField.id]: "Paid", ...(checkoutSessionField ? { [checkoutSessionField.id]: sessionId } : {}) }, typecast: false })
        });
        if (!updated.ok) return reply("Payment reconciliation pending", 503);
        const saved = await updated.json();
        if (saved.id !== student.id || saved.fields?.[paymentField.name] !== "Paid" ||
            saved.fields?.[trialField.name] !== true || (checkoutSessionField && saved.fields?.[checkoutSessionField.name] !== sessionId))
          return reply("Payment verification pending", 503);
      }
      // Record payment once without sending a notification.
      const paidUpdate = await env.LIVE_TRIAL_DB.prepare("UPDATE trial_registrations SET state = 'paid', stripe_payment_intent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND stripe_session_id = ? AND state = 'checkout_open'")
        .bind(typeof session.payment_intent === "string" ? session.payment_intent : null, row.id, sessionId).run();
      if (paidUpdate.meta?.changes !== 1) return reply("Payment reconciliation pending", 503);
      // Linking is supplementary. An uncertain CRM write must never restart paid fulfillment.
      try {
        if (!await linkTrialReceipt(env, row, session, event)) console.warn("Trial receipt requires internal reconciliation");
      } catch {
        console.warn("Trial receipt verification unavailable");
      }
    }
    // Keep verified paid-trial fulfillment independent of delivery.
    // The paid Airtable record supports separate David approval and Brevo-only follow-up.
    // Never send automatically or make Stripe retry because a message needs review.
  }
  await env.LIVE_TRIAL_DB.prepare("INSERT OR IGNORE INTO stripe_webhook_events (event_id, event_type) VALUES (?, ?)")
    .bind(event.id, event.type).run();
  return reply("Processed", 200);
}


// Only the winner of the existing checkout_open -> paid transition may reconcile.
// Never retry an uncertain write. Unlinked payments remain in Riley's review.
async function linkTrialReceipt(env, row, session, event) {
  const sid = session.id, pi = session.payment_intent, lead = row.airtable_record_id;
  if (env.AIRTABLE_BASE_ID !== "apptGRToJEGKv0NDa" ||
      !/^rec[A-Za-z0-9]{14}$/.test(lead) || !/^cs_live_[A-Za-z0-9]{10,180}$/.test(sid) ||
      typeof pi !== "string" || !/^pi_[A-Za-z0-9]{10,100}$/.test(pi) ||
      session.status !== "complete" || session.payment_status !== "paid" ||
      session.livemode !== true || session.currency !== "usd" || session.amount_total !== 2900 ||
      session.mode !== "payment" || session.client_reference_id !== row.id ||
      session.metadata?.btmma_source !== "btmma_29_trial_live_v1" ||
      event.data?.object?.id !== sid || !/^evt_[A-Za-z0-9]+$/.test(event.id) ||
      !Number.isSafeInteger(event.created) || Math.abs(Date.now()/1000-event.created)>86400) return false;
  const root = "https://api.airtable.com/v0/" + env.AIRTABLE_BASE_ID + "/";
  const signal = AbortSignal.timeout(9000);
  async function crm(path, fields) {
    const res = await fetch(root + path, {
      method:fields ? "PATCH" : "GET", signal, redirect:"error",
      headers:{Authorization:"Bearer "+env.AIRTABLE_API_TOKEN,"Content-Type":"application/json"},
      ...(fields ? {body:JSON.stringify({fields,typecast:false})} : {})
    });
    if (!res.ok) throw Error("Trial link held");
    return res.json();
  }
  async function bookAfterLink(receiptId, verified, recheck=false) {
    if (!verified) return false;
    try {
      const selected=selectedTrialTime(f);
      if (!selected) return true;
      await new Promise(resolve=>setTimeout(resolve,1050));
      if (recheck && !await chargeVerified()) return true;
      const fresh=await crm(path), data=fresh.fields;
      if (fresh.id!==lead || data["Lead Reporting Category"]!=="$29 Trial Registration" ||
          data["Payment Status"]!=="Paid" || data["Stripe Checkout Session ID"]!==sid ||
          data["Linked Stripe Payment Verified as One Paid $29 USD"]!==1 ||
          data["Stripe Payments"]?.length!==1 || data["Stripe Payments"][0]!==receiptId ||
          data["Student Date of Birth"]!==f["Student Date of Birth"] || data["Student Name"]!==f["Student Name"] ||
          selectedTrialTime(data)!==selected) return true;
      // Sole paid transition, one narrow update. Never replay an uncertain booking.
      const saved=await crm(path,{fldThPsGOXS7NFijh:true,fldwAl09VZ8ufRo9N:selected});
      if (saved.id!==lead || saved.fields?.["Trial First Class Booked"]!==true ||
          Date.parse(saved.fields?.["Trial First Class Time"])!==Date.parse(selected))
        console.warn("Trial appointment needs review");
    } catch { console.warn("Trial appointment needs review"); }
    return true;
  }
  const path = "tblZCXEuRKXiPZlc7/" + lead;
  // Separate receipt calls from the lead update burst. Never retry a write.
  await new Promise(resolve => setTimeout(resolve, 1050));
  const student = await crm(path);
  const f = student.fields;
  if (student.id !== lead || f?.["Lead Reporting Category"] !== "$29 Trial Registration" ||
      f["Payment Status"] !== "Paid" || f["Stripe Checkout Session ID"] !== sid ||
      f["Full-Time Enrollment Confirmed"] || f["Do Not Contact"]) return false;
  const q = new URLSearchParams({pageSize:"2",filterByFormula:
    'OR({Stripe Checkout Session ID}="'+sid+'",{Stripe Payment Intent ID}="'+pi+'",{Stripe Event ID}="'+event.id+'",{Stripe Payment Intent Deduplication Key}="'+pi+'")'});
  const payments = await crm("tble7g12Di8Zcea9P?"+q);
  if (payments.offset || !Array.isArray(payments.records) || payments.records.length > 1) return false;
  async function chargeVerified() {
    // Check current charge state, including refunds and disputes, before attaching a receipt.
    const response = await fetch("https://api.stripe.com/v1/payment_intents/"+pi+"?expand[]=latest_charge", {
      headers:{Authorization:"Bearer "+env.STRIPE_LIVE_SECRET_KEY},redirect:"error",signal
    });
    if (!response.ok) return false;
    const intent = await response.json(), charge = intent.latest_charge;
    if (intent.id !== pi || intent.status !== "succeeded" || intent.amount_received !== 2900 ||
        intent.currency !== "usd" || intent.livemode !== true || charge?.payment_intent !== pi ||
        charge.paid !== true || charge.captured !== true || charge.amount_captured !== 2900 ||
        charge.currency !== "usd" || charge.refunded !== false || charge.amount_refunded !== 0 ||
        charge.disputed !== false || charge.livemode !== true) return false;
    return true;
  }
  if (!payments.records.length) {
    // Only enable after reconciling every other Stripe integration and the CRM write allowance.
    if (env.BT_TRIAL_RECEIPT_SINGLE_WRITER !== "verified" || f["Stripe Payments"]?.length ||
        !await chargeVerified()) return false;
    const current = await crm(path);
    if (current.id !== lead || current.fields["Stripe Payments"]?.length ||
        current.fields["Lead Reporting Category"] !== "$29 Trial Registration" ||
        current.fields["Payment Status"] !== "Paid" || current.fields["Stripe Checkout Session ID"] !== sid ||
        current.fields["Full-Time Enrollment Confirmed"] || current.fields["Do Not Contact"]) return false;
    const again = await crm("tble7g12Di8Zcea9P?"+q);
    if (again.offset || !Array.isArray(again.records) || again.records.length) return false;
    const paidAt = new Date(event.created*1000).toISOString();
    const fields = {
      fld9ThSB6c6gRdV4J:sid, fldvg2gwOQ3OlcVbH:pi, fldXEsv435H9KzhFA:pi,
      fldENgtqK8UbVBfaO:event.id, fld3SrDPRL9UX1KR5:[lead], fldfPwUtrhsaAybO3:"Live",
      fldSkFBxowg2UKMZf:"Paid", fldN1lQ14B36S3WEi:29, fldvDr91h0LW6v497:29,
      fldmF0f7qdCoHNhy2:"usd", fldeFADkfmRpc3HkX:paidAt, fldlNclWUVSAq2D75:paidAt
    };
    // One insert with the inverse Lead link. No upsert or overwrite of another receipt.
    const created = await fetch(root+"tble7g12Di8Zcea9P", {
      method:"POST", signal, redirect:"error",
      headers:{Authorization:"Bearer "+env.AIRTABLE_API_TOKEN,"Content-Type":"application/json"},
      body:JSON.stringify({fields,typecast:false})
    });
    if (!created.ok) return false;
    const saved = await created.json();
    // Airtable normally returns field names even when field IDs were sent.
    const names = {
      "fld9ThSB6c6gRdV4J": "Stripe Checkout Session ID",
      "fldvg2gwOQ3OlcVbH": "Stripe Payment Intent ID",
      "fldXEsv435H9KzhFA": "Stripe Payment Intent Deduplication Key",
      "fldENgtqK8UbVBfaO": "Stripe Event ID",
      "fld3SrDPRL9UX1KR5": "Student Lead",
      "fldfPwUtrhsaAybO3": "Stripe Mode",
      "fldSkFBxowg2UKMZf": "Payment Status",
      "fldN1lQ14B36S3WEi": "Payment Amount",
      "fldvDr91h0LW6v497": "Stripe  Payment Amount",
      "fldmF0f7qdCoHNhy2": "Stripe Payment Currency",
      "fldeFADkfmRpc3HkX": "Payment Date",
      "fldlNclWUVSAq2D75": "Stripe Payment Date"
    };
    return bookAfterLink(saved.id, /^rec[A-Za-z0-9]{14}$/.test(saved.id) && Object.keys(fields).every(k =>
      JSON.stringify(saved.fields?.[k] ?? saved.fields?.[names[k]])===JSON.stringify(fields[k])));
  }
  const payment = payments.records[0], p = payment.fields;
  if (!/^rec[A-Za-z0-9]{14}$/.test(payment.id) || p["Stripe Mode"] !== "Live" ||
      p["Payment Status"] !== "Paid" || p["Payment Amount"] !== 29 ||
      (p["Stripe  Payment Amount"] != null && p["Stripe  Payment Amount"] !== 29) ||
      p["Stripe Payment Currency"] !== "usd" || p["Stripe Checkout Session ID"] !== sid ||
      p["Stripe Payment Intent ID"] !== pi || p["Verified roster student"]?.length ||
      (p["Stripe Event ID"] && p["Stripe Event ID"] !== event.id) ||
      (p["Stripe Payment Intent Deduplication Key"] && p["Stripe Payment Intent Deduplication Key"] !== pi)) return false;
  const only = (list,id) => Array.isArray(list) && list.length === 1 && list[0] === id;
  if (f["Stripe Payments"]?.length || p["Student Lead"]?.length)
    return bookAfterLink(payment.id,only(f["Stripe Payments"],payment.id) && only(p["Student Lead"],lead),true);
  if (!await chargeVerified()) return false;
  const latest = await crm("tble7g12Di8Zcea9P/"+payment.id);
  if (latest.id !== payment.id || latest.fields["Student Lead"]?.length ||
      Object.keys({...latest.fields,...p}).some(k=>JSON.stringify(latest.fields[k])!==JSON.stringify(p[k]))) return false;
  const current = await crm(path);
  if (current.id !== lead || current.fields["Stripe Payments"]?.length ||
      current.fields["Payment Status"] !== "Paid" || current.fields["Stripe Checkout Session ID"] !== sid ||
      current.fields["Full-Time Enrollment Confirmed"] || current.fields["Do Not Contact"]) return false;
  await new Promise(resolve => setTimeout(resolve, 1050));
  const linked = await crm("tble7g12Di8Zcea9P/"+payment.id, {fld3SrDPRL9UX1KR5:[lead]});
  return bookAfterLink(payment.id,linked.id === payment.id && only(linked.fields["Student Lead"],lead));
}

// Match only the existing site-generated selection against the current school calendar.
function selectedTrialTime(f, now = new Date()) {
  const dob = f["Student Date of Birth"], notes = String(f["Additional Notes"] || "").split(/\r?\n/);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || !Number.isFinite(Date.parse(dob)) ||
      new Date(dob).toISOString().slice(0,10)!==dob || f["Lead Source"]!=="/29-trial/" ||
      notes.filter(line=>line.startsWith("Preferred first class:")).length!==1 ||
      f["Full-Time Enrollment Confirmed"] || f["Do Not Contact"] || f["Trial Family Responded"] ||
      f["AI Follow-Up Required"] || f["SMS Opted Out"] || f["Inquiry contact gate"]==="SUPPRESSED" ||
      ["Do Not Contact","Signed","Enrolled","Closed Won","Closed Lost","No Show"].includes(f.Stage) ||
      ["Trial First Class Booked","Trial First Class Time","First Trial Class Result","First Class Attended Date",
       "Trial Second Class Time","Second Trial Class Completed","Trial Booking Confirmation Sent For",
       "Trial Booking Reminder Sent","First Trial Reschedule Email Sent For"].some(key=>f[key])) return null;
  const matches=upcomingTrialClasses(now).filter(s=>trialClassEligible(dob,s) &&
    notes[0]==="Requested program: "+s.program+". Submitted through the $29 New Student Special." &&
    notes[1]==="Preferred first class: "+s.label+" ("+s.id.slice(0,10)+"). Awaiting Coach David's confirmation.");
  if (matches.length!==1) return null;
  const local=matches[0].id.slice(0,16);
  const eastern=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const valid=["-04:00","-05:00"].map(offset=>new Date(local+offset))
    .filter(d=>d>now && eastern.format(d).replace(" ","T")===local);
  return valid.length===1 ? valid[0].toISOString() : null;
}
