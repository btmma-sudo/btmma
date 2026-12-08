// Isolated Build a Flame workshop checkout. Never uses trial, seminar or portal rows.
export const FLAME_SOURCE = "btmma_build_a_flame_2026_v2";
export const FLAME_PRICE_CENTS = 7500;
export const FLAME_DATE = "2026-12-12";
export const FLAME_DEADLINE = Date.parse("2026-12-13T18:30:00Z"); // Sunday session start.
export const FLAME_DURATION_MINUTES = 60;
const sessions = {
  one: {
    date: FLAME_DATE, time: "11:45", endTime: "12:45",
    label: "Saturday, December 12 • 11:45 AM–12:45 PM ET"
  },
  two: {
    date: "2026-12-13", time: "13:30", endTime: "14:30",
    label: "Sunday, December 13 • 1:30–2:30 PM ET"
  }
};
export const FLAME_SESSIONS = Object.keys(sessions);

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store", "x-content-type-options": "nosniff"
  } });
}
const clean = (v, max = 120) => typeof v === "string" ? v.trim().slice(0, max + 1) : "";
const validEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;

export function flameTimes() {
  return sessions;
}
export function checkoutReady(env) {
  return env.BUILD_A_FLAME_REGISTRATION_ENABLED === "true" &&
    !!env.LIVE_TRIAL_DB && !!env.TURNSTILE_SECRET_KEY &&
    /^(sk|rk)_live_/.test(String(env.STRIPE_LIVE_SECRET_KEY || ""));
}
export function normalizeSubmission(data) {
  const guardian = clean(data?.guardianName);
  const email = clean(data?.email, 254).toLowerCase();
  const phone = clean(data?.phone, 30);
  const session = clean(data?.session, 10);
  const children = Array.isArray(data?.children) ? data.children.map(c => ({
    name: clean(c?.name, 100), age: Number(c?.age)
  })) : [];
  const token = clean(data?.turnstileToken, 2500);
  if (guardian.length < 2 || guardian.length > 120 || /[<>\r\n]/.test(guardian) ||
      !validEmail(email) || !/^[+()\-. \d]{7,30}$/.test(phone) ||
      !FLAME_SESSIONS.includes(session) ||
      children.length < 1 || children.length > 6 ||
      children.some(c => c.name.length < 2 || c.name.length > 100 ||
        /[<>\r\n]/.test(c.name) || !Number.isInteger(c.age) || c.age < 4 || c.age > 17) ||
      data?.guardianConsent !== true || token.length < 5 ||
      token.length > 2500)
    return null;
  return { guardian, email, phone, session, children, qty: children.length, token };
}

const registrationTable = "flame_workshop_registrations_dec12";
const createTable = table => "CREATE TABLE IF NOT EXISTS " + table +
  " (id TEXT PRIMARY KEY, session_id TEXT NOT NULL CHECK(session_id IN ('one','two')), guardian_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, children_json TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 6), amount_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'held' CHECK(status IN ('held','checkout_open','paid','released')), stripe_session_id TEXT UNIQUE, stripe_payment_intent_id TEXT, hold_until INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, paid_at TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)";
const createIndex = "CREATE INDEX IF NOT EXISTS idx_flame_dec12_status ON flame_workshop_registrations_dec12(status,created_at)";

export async function ensureFlameSchema(db) {
  const table = await db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name=?"
  ).bind(registrationTable).first();
  if (!table) {
    await db.batch([db.prepare(createTable(registrationTable)), db.prepare(createIndex)]);
  } else if (!table.sql.includes("CHECK(session_id IN ('one','two'))")) {
    // D1 runs the batch atomically. Copy all rows before replacing the old
    // Saturday-only constraint, including any checkouts already in progress.
    const revisedTable = registrationTable + "_with_sunday";
    await db.batch([
      db.prepare(createTable(revisedTable)),
      db.prepare("INSERT INTO " + revisedTable + " SELECT * FROM " + registrationTable),
      db.prepare("DROP TABLE " + registrationTable),
      db.prepare("ALTER TABLE " + revisedTable + " RENAME TO " + registrationTable),
      db.prepare(createIndex)
    ]);
  }
}
// Atomic per-session capacity guard; unresolved holds count until safely released.
export async function createFlameRegistration(db, registration, id, now) {
  const result = await db.prepare(
    "INSERT INTO flame_workshop_registrations_dec12 (id,session_id,guardian_name,email,phone,children_json,qty,amount_cents,status,hold_until) " +
    "SELECT ?,?,?,?,?,?,?,?,'held',? WHERE (SELECT COALESCE(SUM(qty),0) FROM flame_workshop_registrations_dec12 WHERE session_id=? AND status IN ('held','checkout_open','paid')) + ? <= 20"
  ).bind(id, registration.session, registration.guardian, registration.email,
    registration.phone, JSON.stringify(registration.children),
    registration.qty, registration.qty * FLAME_PRICE_CENTS,
    now + 42 * 60, registration.session, registration.qty).run();
  return result.meta?.changes === 1;
}
async function loadStripe(env, stripeId) {
  if (!/^cs_live_[A-Za-z0-9_]{10,180}$/.test(stripeId || "")) throw Error("Invalid Stripe checkout reference");
  const r = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(stripeId), {
    headers: { Authorization: "Bearer " + env.STRIPE_LIVE_SECRET_KEY }
  });
  if (!r.ok) throw Error("Stripe checkout verification unavailable");
  return r.json();
}
// Fail closed if an expired hold might actually have been paid.
// Only release after Stripe certifies the checkout expired without payment.
export async function reconcileFlamePayment(env, sessionId) {
  if (!env.LIVE_TRIAL_DB || !/^(sk|rk)_live_/.test(String(env.STRIPE_LIVE_SECRET_KEY || "")))
    throw Error("Payment verification is not configured");
  const session = await loadStripe(env, sessionId);
  const m = session.metadata || {};
  const legacy = m.btmma_source === "btmma_build_a_flame_2026_v1";
  const table = legacy ? "flame_workshop_registrations" : registrationTable;
  const price = legacy ? 5000 : FLAME_PRICE_CENTS;
  const eventSessions = legacy ? {one:{date:"2026-12-05",label:"Saturday, December 5 • 11:45 AM–12:45 PM ET"},two:{date:"2026-12-06",label:"Sunday, December 6 • 1:30–2:30 PM ET"}} : sessions;
  if ((!legacy && m.btmma_source !== FLAME_SOURCE) || !/^[a-f0-9-]{36}$/i.test(m.registration_id || ""))
    throw Error("Unrecognized workshop checkout");
  const row = await env.LIVE_TRIAL_DB.prepare(
    "SELECT * FROM " + table + " WHERE id=? AND stripe_session_id=?"
  ).bind(m.registration_id, sessionId).first();
  if (!row) throw Error("Workshop reservation not found");
  if (session.livemode !== true || session.mode !== "payment" ||
      session.currency !== "usd" || session.client_reference_id !== row.id ||
      session.amount_total !== row.qty * price ||
      Number(m.child_count) !== row.qty || m.session_id !== row.session_id ||
      m.event_date !== eventSessions[row.session_id]?.date || row.amount_cents !== row.qty * price)
    throw Error("Workshop checkout does not match the saved registration");
  if (session.payment_status !== "paid")
    return { confirmed: false, pending: true, session: row.session_id };
  await env.LIVE_TRIAL_DB.prepare(
    "UPDATE " + table + " SET status='paid', stripe_payment_intent_id=?,paid_at=COALESCE(paid_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=? AND stripe_session_id=? AND status IN ('held','checkout_open','paid')"
  ).bind(typeof session.payment_intent === "string" ? session.payment_intent : null, row.id, sessionId).run();
  const updated = await env.LIVE_TRIAL_DB.prepare(
    "SELECT status FROM " + table + " WHERE id=?"
  ).bind(row.id).first();
  if (updated?.status !== "paid") throw Error("Paid checkout requires manual registration reconciliation");
  return { confirmed: true, quantity: row.qty, session: row.session_id, sessionLabel: eventSessions[row.session_id].label, amountCents: row.amount_cents };
}
