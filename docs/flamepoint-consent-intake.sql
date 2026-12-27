-- Apply only to an isolated FlamePoint consent database, never either Burning Tree payment database.
CREATE TABLE IF NOT EXISTS flamepoint_marketing_consent (
  email TEXT PRIMARY KEY NOT NULL,
  business TEXT NOT NULL,
  consent_text TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  source TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  mailbox_status TEXT NOT NULL CHECK(mailbox_status='unverified'),
  owner_approval TEXT NOT NULL CHECK(owner_approval='not_approved'),
  outbound_hold INTEGER NOT NULL CHECK(outbound_hold=1)
) STRICT;
