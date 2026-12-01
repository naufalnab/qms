# Database Migration Report

## Migrations to apply to production (in order)

| ID | File | Status in production | Notes |
|---|---|---|---|
| `202610060001` | `role_workflow_authorization.sql` | **Not applied** (verified by RPC probe) | Already in repo; prerequisite |
| `202611290001` | `hotfix_reviewer_handoff_numbering.sql` | New | Additive; no earlier migration modified |

## What `202611290001` changes

| Object | Change |
|---|---|
| `is_eligible_reviewer(uuid)` | New, `SECURITY DEFINER`, `search_path=public`, EXECUTE: `authenticated` only |
| `list_eligible_reviewers()` | New, returns rows only to Admin / Section Head |
| `can_view_submission` | QMSR: assigned **and not draft** |
| `can_transition_for_current_user` | Re-stated (unchanged rules) |
| `enforce_document_workflow` | Runs on **INSERT and UPDATE**; inserts limited to `draft`/`submitted`; QMS reviewer ignored on insert; reviewer changes only by Section Head/Admin at `under_review→qmsr_review` (Admin any time) and only to eligible reviewers; `qmsr_review` requires an eligible reviewer; archived rows immutable for non-admins; errors carry machine `hint`s |
| `document_workflow_guard` trigger | `BEFORE INSERT OR UPDATE` (was UPDATE only) |
| `log_document_change` | Adds `submitted` event on direct submit, reviewer assignment metadata (`reviewer_id_before/after`, names), audit row for reviewer-only changes |
| `forward_to_qmsr_review(uuid, uuid, text)` | New, `SECURITY INVOKER` (RLS applies), row lock, stale-state check |
| `transition_document` | Row lock + stale-state rejection (`55000`), `hint`s |
| `submission_number_counters` | New table, RLS on, no grants to `anon`/`authenticated`; seeded from **all** rows (archived included), idempotent |
| `allocate_submission_number(int)` | New, `SECURITY DEFINER`, not executable by app roles; skips any number that already exists |
| `generate_submission_number` | `SECURITY DEFINER`; always allocates for non-admin callers (client numbers ignored) |
| `can_add_attachment(uuid)`, `storage_document_id(text)` | New helpers |
| `attachments_add_roles` policy | Uses `can_add_attachment`; `storage_path` must be inside the document's folder |
| `storage.buckets` `qms-attachments` | Upsert: private, 10 MB, PDF/DOC/DOCX/XLS/XLSX/PNG/JPEG |
| `storage.objects` policies | `qms_attachments_read` (document visible), `_insert` (`can_add_attachment`), `_delete` (admin, or uploader while still editable) |

Nothing is dropped except the trigger being recreated and same-named policies being replaced. No data rows are updated except the new counter table.

## Verification (local, disposable Supabase stack — not production)

| Check | Result |
|---|---|
| Clean install of all 8 migrations | Pass |
| Re-applying `202611290001` (idempotency) | Pass |
| **Upgrade path**: DB at `20261004003121` + production-shaped legacy data (5 archived docs, reviewer chosen at submission, history) → apply `202610060001` + `202611290001` | Pass — fingerprints of submissions, history, profiles, reviewers, auth users **identical** before/after |
| Counter after upgrade | Seeded at 5; next insert = `QMS-2026-0006` even when an old client sends `QMS-2026-0001` |
| Rollback script then re-apply forward | Pass, data fingerprints unchanged, 38/38 integration tests after re-apply |

Tools: `scripts/compat/legacy_seed.sql`, `scripts/compat/snapshot.sql`, `scripts/rollback/202611290001_down.sql`.

## Old / new application compatibility during rollout

| Combination | Behaviour |
|---|---|
| Old app + new DB | Submit works (numbers re-allocated, reviewer ignored). Section Head forwarding an unassigned document fails with a clear DB error until the new app is live. |
| New app + old DB | Does **not** work (RPC missing). **Apply the DB first.** |

→ Coordinated release: DB migration, then frontend deploy immediately (minutes apart).

## Before production apply — mandatory pre-checks

1. `select version from supabase_migrations.schema_migrations order by 1;` — confirm level `20261004003121`.
2. `select policyname, cmd, qual from pg_policies where schemaname='storage';` — any **pre-existing broad storage policies** on `qms-attachments` stay active (policies are OR-combined) and must be reviewed.
3. `select id, public, file_size_limit from storage.buckets where id='qms-attachments';` — if the bucket was public and anything relies on public URLs (the app uses signed URLs only), confirm before making it private.
4. Run `scripts/compat/integrity_audit.sql` (read-only) and keep the output.
