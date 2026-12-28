-- Idempotency key and original run receipt for a client send. A retry with the
-- same nonce replays the stored message instead of inserting another one or
-- starting another Hermes run.
alter table "messages" add column if not exists "client_nonce" text;
alter table "messages" add column if not exists "send_run_id" uuid;

create unique index if not exists "messages_conversation_client_nonce_uidx"
  on "messages" ("tenant_id", "conversation_id", "client_nonce")
  where "client_nonce" is not null;
