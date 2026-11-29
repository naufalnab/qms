# Root Cause Analysis — QMS-HOTFIX-20261129-001

Status: **INVESTIGATION_COMPLETE** (code + production-shaped local reproduction). Live production data could not be inspected (no credentials); see Limitations.

## Issue 3 — "A newly created QMS account cannot submit documents"

**RC-1 (confirmed, reproduced): client-side submission numbering under RLS.**
`new-submission-client.tsx` computed `QMS-YYYY-NNNN` by reading the highest number *visible to the user* and sent it explicitly. A QMS user can only read their own rows, so a new account always computed `QMS-2026-0001`. The DB trigger only generates a number when the value is empty, and `submission_number` is `UNIQUE`. Production already contains `QMS-2026-0001 … 0005` (archived rows still count), so the insert fails with `duplicate key value violates unique constraint "document_submissions_submission_number_key"`.

Reproduction on the production schema level (`20261004003121`) with a production-shaped dataset:

```
-- new QMS user
rows_visible_to_new_qms = 0
ERROR: duplicate key value violates unique constraint "document_submissions_submission_number_key"
```

Impact is wider than reported: **every QMS-role account** fails as soon as its own maximum is below the global maximum. Concurrent submissions could also collide even for users who see everything.

**RC-2 (confirmed): mandatory reviewer at submission.** The form required `reviewerId`, and the DB (`202610030004`) rejects `submitted`/`resubmitted` without a reviewer. A freshly created QMSR is not in `reviewers`, so the dropdown can be empty, which blocks submission entirely.

**RC-3 (confirmed, contributing): silent attachment failures.** Upload errors after creation were caught and only logged (`console.error`), and the user was redirected as if everything succeeded. With migration `202610060001` (pending in prod) the QMS attachment policy only allows `draft`/`need_revision`, so attaching to a directly-`submitted` document would always fail silently.

## Issue 1 — "Remove mandatory 'Reviewer QMSR Ditugaskan'"

Required in three places: the form field (`required`), client validation (`Pilih reviewer QMSR…`), and the DB guard (`Assign a QMSR reviewer before submission` on submit/resubmit). The edit form also exposed reviewer selection to QMS. Fixed as a workflow change, not a cosmetic one (see IMPLEMENTATION_PLAN.md).

## Issue 2 — "Documents not appearing for QMS SEC and QMSR"

Causes found, in order of impact:

1. **No new documents can reach the queues** (RC-1/RC-2). With QMS submissions failing, nothing is `submitted`.
2. **All existing documents are archived.** Release note 2026-11-07: 0 active / 5 archived. The UI lists only `archived_at IS NULL`.
3. **QMSR visibility depends entirely on `reviewer_id`** and new QMSR accounts are not registered as reviewers, so they cannot be assigned and see nothing.
4. **Dashboard queue limited to the current month (confirmed in code).** `src/app/page.tsx` built the review queue from period-filtered rows; anything requested in an earlier month disappeared from the SEC/QMSR dashboard queue.
5. **Generic error masking.** Any load failure (expired session, missing/inactive profile, RLS) showed "Data dokumen gagal dimuat…", hiding permission/profile problems.

Ruled out: Section Head RLS (production policy grants Section Head read on all rows); role enum mapping (4 roles present and consistent between DB and client).

Not verifiable without credentials: live profile/reviewer rows (e.g., whether Rosa's QMSR accounts are active and registered). The read-only `scripts/compat/integrity_audit.sql` reports exactly these items once run on production.

## Additional defects found during the audit

| ID | Finding | Severity |
|---|---|---|
| RC-4 | Workflow guard is `BEFORE UPDATE` only: a QMS user can **insert a document directly as `approved`** (reproduced on prod schema). | P1 security |
| RC-5 | Detail page fell back to a direct `UPDATE … SET status` when the RPC failed; a 0-row RLS update returns no error, so the UI reported **false success**. | P1 integrity |
| RC-6 | Migration drift: `202610060001` exists in the repo but was never applied to production. | P2 process |
| RC-7 | QMSR could see legacy drafts that had a reviewer recorded. | P3 |
| RC-8 | A transient auth-server error was reported as "session expired" and cleared the page. Found by E2E. | P3 |
