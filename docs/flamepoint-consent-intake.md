# FlamePoint page consent intake — staged only

The existing FlamePoint marketing page has no signup form and its current $499 payment button is disabled. This targeted change adds an optional standalone marketing signup. It preserves the payment button and all school pages, routes, customer data, integrations and HALT settings.

## Release gate
- The endpoint returns 503 unless `FLAMEPOINT_CONSENT_ENABLED=true`, a dedicated `FLAMEPOINT_CONSENT_DB` binding, the existing rate limiter and Turnstile secret are present.
- **Do not bind either Burning Tree payment database or the private 4,000-prospect archive to the public site worker.** Reuse an independently isolated FlamePoint consent-only storage path once confirmed by Chat 1. No new paid resource is authorized.
- `docs/flamepoint-consent-intake.sql` is a manual schema for that consent-only store, not a Burning Tree migration. Do not apply it to the school database. Verify storage/usage limits and a no-overage deployment before enabling the flag.
- Validate the current live page and preserve any newer Founders Club button/payment implementation. Run website build, local synthetic endpoint checks and isolated staging validation (no real submissions/emails). Verify the consent copy and privacy/withdrawal contact are correct before publication.
- A consent record is a self-entered request, not proof that its email mailbox exists. The record is always on hold; no existing prospects are updated, no confirmation email, automatic Brevo import, sender, AI activation or campaign is configured. Human reconciliation and individual owner approval remain mandatory.

No deployment, database writes, configuration change or outreach was performed to prepare this branch. Local mocked endpoint and in-memory SQLite schema checks passed.
