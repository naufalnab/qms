# Rollback & Forward-Recovery Plan

## Principles

- No step deletes documents, history, users or attachments.
- Prefer **forward-recovery** (a small corrective migration or app fix) over rollback: the hotfix is additive and its data effects are limited to the new counter table and new history rows.

## Frontend

- Vercel → Deployments → previous production deployment → **Promote / Instant Rollback**.
- Note: the previous frontend against the **new** DB still submits documents (numbers re-allocated, reviewer ignored), but Section Head cannot forward **unassigned** documents to QMSR (the old UI has no reviewer picker). Roll the frontend back only together with the DB, or fix forward.

## Database

| Situation | Action |
|---|---|
| Migration fails midway | `supabase db push` / SQL editor runs each file in a transaction, so nothing is applied. Fix and retry. |
| Behavioural problem after apply | Forward fix preferred. Emergency: run `scripts/rollback/202611290001_down.sql` (tested: data fingerprints unchanged, forward migration re-applies cleanly). It restores the `202610060001` behaviour: reviewer required at submission again, UPDATE-only guard, original numbering. |
| Need to return to the exact pre-deploy schema (`20261004003121`) | Restore the pre-deploy backup/PITR into a new project or after hours. **This loses data written after the backup**: export documents/history created since then first (`pg_dump --data-only -t document_submissions -t document_history -t document_attachments -t document_followups`). |

After an emergency rollback with the down script:
- Documents created under the hotfix with `reviewer_id = NULL` in `submitted`/`under_review` remain valid. The old UI requires a reviewer only at submission/resubmission, and the old DB requires one at resubmission.
- The counter table and bucket remain; they are harmless and reused if the hotfix is re-applied.

## Decision owner

The project owner (deployment authority) decides on rollback. Inform Rosa via the agreed channel before and after.
