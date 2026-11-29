# Implementation Plan (as executed) — QMS-HOTFIX-20261129-001

## Implementation decision: reviewer assignment at the internal handoff

> This is an **implementation decision** taken under the hotfix brief, **not** an explicitly client-confirmed requirement. Please confirm during UAT.

- Initial submission and resubmission: `reviewer_id` may be `NULL`; QMS never selects a reviewer. A `reviewer_id` sent by a QMS client is ignored (set to `NULL`) rather than rejected, so that older app versions keep working during rollout.
- QMS Section Head (or Admin) assigns an **eligible** reviewer when forwarding `under_review → qmsr_review`, in one transaction (`forward_to_qmsr_review`).
- Eligible reviewer = active `reviewers` row **and** active profile **and** role `qmsr` or `admin` (admins as reviewers already existed in Master Data). There is no company/department scoping for reviewers in the schema, so eligibility is global.
- UI preselection: the historical reviewer (re-review after revision) when still eligible; otherwise the only eligible reviewer; otherwise an explicit choice is required.
- No eligible reviewer: only the final handoff is blocked, with an actionable message ("Minta Admin mendaftarkan akun QMSR di Master Data → Reviewer"). Creation and first-stage review are unaffected.
- Revision: `reviewer_id` is preserved through `need_revision`/`resubmitted`; the documented sequence (SEC review → QMSR review) is kept.
- Admin may reassign the reviewer at any stage (to an eligible reviewer only); this is audited.

## Work items

| # | Area | Change | Files |
|---|---|---|---|
| 1 | DB | Additive migration `202611290001` (eligibility, visibility, guard on INSERT+UPDATE, handoff RPC, locked transitions, history metadata, numbering counter, storage bucket/policies) | `supabase/migrations/202611290001_hotfix_reviewer_handoff_numbering.sql` |
| 2 | Form | Remove reviewer field/validation/fallback names; new section copy; draft→attachment→submit; double-submit guard; file validation | `src/app/new/new-submission-client.tsx`, `src/lib/qms-data.ts` |
| 3 | Detail | Remove reviewer from edit; handoff picker; remove direct-update fallback; upload gating; creation/recovery banner | `src/app/documents/[id]/page.tsx`, `src/app/globals.css` |
| 4 | Visibility | QMSR ≠ drafts; dashboard queue not period-limited | `src/lib/qms.ts`, `src/app/page.tsx` |
| 5 | Errors | Classified Indonesian messages, no SQL internals; provider reports session/profile causes; transient auth retry | `src/lib/qms-errors.ts`, `src/components/qms-data-provider.tsx` |
| 6 | Accounts | Auto-register QMSR as reviewer on create/invite/role change (insert-only) | `src/app/master-data/user-actions.ts`, `master-data-client.tsx` |
| 7 | Tests | Unit, authenticated DB integration, Playwright E2E, upgrade path, rollback | `tests/`, `e2e/`, `scripts/` |

## Release sequence (coordinated, DB first)

1. Backup → 2. apply `202610060001` + `202611290001` → 3. deploy frontend immediately → 4. smoke test. See DEPLOYMENT_REPORT.md and ROLLBACK_PLAN.md.
