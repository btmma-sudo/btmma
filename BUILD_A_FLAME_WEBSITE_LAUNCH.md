# Build a Flame — January 30–31, 2027: website launch checklist

This workshop registration belongs to the Burning Tree public website, not GoHighLevel.

## Confirmed event

- Public registration address, after publication: https://burningtreemma.com/build-a-flame/
- **Saturday, January 30, 2027 · 11:45 AM–12:45 PM Eastern Time**
- **Sunday, January 31, 2027 · 1:30–2:30 PM Eastern Time**
- **One 60-minute workshop**, with **no fixed overall attendance limit**. Each child is individually registered and charged.
- **$50 per child**, with one parent or guardian included at no extra charge
- **Register and pay by Friday, January 29, 2027 (11:59 PM Eastern)**
- Confidence, emotional regulation, safe responses to bullying, peer pressure, resilience and self-respect

## Production activation

The release branch explicitly enables workshop registration in `wrangler.jsonc`:

`"BUILD_A_FLAME_REGISTRATION_ENABLED": "true"`

This takes effect **only after the branch is merged and the production Cloudflare deployment completes**. The confirmed workshop times are set in `src/lib/build-a-flame.js`.

GitHub CI has passed the automated mock-checkout and build tests. These tests do **not** prove an actual paid live Stripe transaction. The server fails closed if necessary payment or security secrets/bindings are unavailable, and the production deployment/checkout should be verified after merging.

Existing Cloudflare production bindings/secrets required: LIVE_TRIAL_DB, TURNSTILE_SECRET_KEY, STRIPE_LIVE_SECRET_KEY and STRIPE_LIVE_WEBHOOK_SECRET. The existing signed webhook at `/api/stripe-webhook-live` reconciles workshop payments separately from trials, seminars and other products.

## Registration process

1. Parent or guardian enters name, phone, email, and one to six children's names and ages. Choose January 30 or 31 for each registration.
2. The server verifies Cloudflare Turnstile and validates the data.
3. A dedicated Cloudflare D1 table saves each guardian's registration and the registered children's names. No overall capacity or sold-out restriction is imposed.
4. Stripe Checkout takes **$50 per child** (card and supported wallets), with no card details stored on this website.
5. A Stripe-signed webhook and the success page independently verify payment directly with Stripe before recording status `paid`.
6. Abandoned, expired and failed checkouts remain unconfirmed. Paid status is independently verified with Stripe.
7. New online checkout sessions stop in the final 30 minutes of January 29, so Stripe's minimum 30-minute checkout window cannot extend payment beyond the deadline.

## Production verification and follow-up

- [ ] Review mobile and desktop appearance, branding, copy, and both session labels.
- [ ] Confirm Cloudflare Workers production deployment and live D1 and Turnstile secrets are healthy.
- [ ] Verify that the live Stripe checkout can open without paying, and that a separately authorized payment test is eventually reconciled in D1. **Do not claim a real payment was tested.**
- [ ] Test multiple unrelated registrations for the same session; there must be no overall attendance cap or sold-out state.
- [ ] Confirm no interactions with $29 trial, private lessons, women's defense, student portal or seminar checkouts.
- [ ] Confirm child-safety and participation waiver procedure before children attend.
- [ ] Review and approve confirmation and reminder copy before enabling sending.
- [ ] Verify both January dates and the January 29 cutoff on the Events page.

## Owner-review notification drafts — NOT enabled

**Confirmation email subject:** Your Build a Flame registration — Saturday, January 30, 2027

Thank you for registering for Build a Flame at Burning Tree Mixed Martial Arts. Your payment has been verified and your child's seat is confirmed for Saturday, January 30, 2027, from 11:45 AM to 12:45 PM. One parent or guardian is included. Please arrive a few minutes early at 10210 S. Dolfield Rd., Suite C, Owings Mills, MD 21117. Questions? Call or text 410-218-0894. One Tree. One Family.

**24-hour reminder:** Your Build a Flame workshop is tomorrow, Saturday, January 30, 2027, from 11:45 AM to 12:45 PM. Please arrive a few minutes early at Burning Tree Mixed Martial Arts. Questions? 410-218-0894.

**Confirmation email subject:** Your Build a Flame registration — Sunday, January 31, 2027

Thank you for registering for Build a Flame at Burning Tree Mixed Martial Arts. Your payment has been verified and your child's seat is confirmed for Sunday, January 31, 2027, from 1:30 PM to 2:30 PM. One parent or guardian is included. Please arrive a few minutes early at 10210 S. Dolfield Rd., Suite C, Owings Mills, MD 21117. Questions? Call or text 410-218-0894. One Tree. One Family.

**24-hour reminder:** Your Build a Flame workshop is tomorrow, Sunday, January 31, 2027, from 1:30 PM to 2:30 PM. Please arrive a few minutes early at Burning Tree Mixed Martial Arts. Questions? 410-218-0894.

**Unpaid registration reminder:** The Build a Flame registration and payment deadline is January 29 (new checkout sessions stop in the final 30 minutes). Payment must be verified to confirm each child's registration. For help, call or text 410-218-0894.

No new automatic emails or text reminders are enabled by this PR. Parent and child details are stored server-side, not exposed in checkout session metadata.

Review the dedicated `flame_workshop_registrations` table in Cloudflare D1. Only rows with `status='paid'` are confirmed. Parents can register up to six children in one transaction, but there is no limit on overall registrations.
