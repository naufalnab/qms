# Test Evidence

All runs on 2026-11-29, branch `hotfix/qms-workflow-20261129`. Database and browser tests ran against a **local disposable Supabase stack** (`npx supabase@2.58.5 start`), never production. All accounts and documents are synthetic (`*@example.test`).

## Summary

| Suite | Command | Result |
|---|---|---|
| TypeScript | `pnpm typecheck` | Pass (0 errors) |
| Lint | `pnpm lint` | 0 errors, 1 pre-existing warning (`layout.tsx` custom font) |
| Unit | `pnpm test` | **49 passed** (6 files; 31 pre-existing + 18 new). The 38 DB tests are skipped automatically without a local stack |
| DB integration (authenticated, RLS, triggers, RPC, storage) | `pnpm test:db` | **38 passed / 38** |
| Browser E2E (Playwright, Chromium) | `node scripts/run-e2e.mjs` | **9 passed / 9** |
| Upgrade path (prod schema → hotfix) | `scripts/compat/*` | Pass, data fingerprints identical |
| Rollback → re-apply | `scripts/rollback/202611290001_down.sql` | Pass, data preserved, 38/38 after re-apply |
| Production build | `pnpm build` | Pass (14 routes) |
| Dependency audit | `pnpm audit --prod` | 11 **pre-existing** advisories (`next@16.3.8`, `xlsx@0.18.5`), see SECURITY_REVIEW |

Flakiness note: one E2E run failed on a local auth-server `504` during a data reload. That exposed RC-8 (a transient error shown as "session expired"). It was fixed with a retry and correct classification, and the next full run passed 9/9.

## DB integration coverage (`tests/integration/workflow-db.int.test.ts`)

- **QMS:** draft without reviewer; direct submit without reviewer (+ `submitted` audit event); draft→submit; forged `reviewer_id` and forged number ignored; **newly created account creates & submits twice with distinct numbers**; edits own draft; forged reviewer update rejected; cannot read or modify another QMS user's document; cannot insert `approved`/`qmsr_review` or system dates; cannot approve/forward own document; cannot write history.
- **Section Head:** sees unassigned submission, not drafts; starts review; revision requires a note, and QMS resubmits without a reviewer; forward rejected without a reviewer, with inactive-row / inactive-profile / unregistered / non-QMSR reviewers (state unchanged = atomic); forwards with an eligible reviewer (status + reviewer + audit metadata); cannot change the reviewer outside the handoff; cannot approve; stale forward rejected.
- **QMSR:** sees only assigned documents and only after the handoff; never sees drafts; cannot approve before the final stage (legacy pre-assigned document); an unassigned QMSR cannot approve; full cycle QMSR revision → resubmit → re-forward → approve (approval date = Asia/Jakarta today) → close, with the exact event sequence; reject requires a note; **3 concurrent final decisions → exactly 1 succeeds**.
- **Admin / accounts:** sees drafts; reassigns the reviewer only to an eligible one (audited); archived documents locked for non-admins, history kept; inactive account cannot insert or transition; eligible reviewer list only for SEC/Admin.
- **Numbering:** 30 concurrent inserts from 3 accounts → 30 unique, consecutive numbers; year rollover with an independent sequence; counter table and allocator not reachable by app users.
- **Attachments:** PDF upload + metadata; DOCX/XLSX accepted; HTML and >10 MB rejected; cross-user read/upload denied; author locked after submission; SEC read during stage 1; QMSR read only after assignment; download returns 200; uploader cannot delete after submission; metadata cannot point to another document's folder; bucket is not public.

## Browser E2E (`e2e/workflow.spec.ts`)

1. Admin creates a new QMS account via Master Data → Pengguna.
2. The new QMS account opens the form (no reviewer field, new copy), fills it, uploads a synthetic PDF, **double-clicks** "Kirim Pengajuan" → exactly one record, `reviewer_id = NULL`, status `submitted`, success banner, attachment listed.
3. Section Head sees it in "Antrian Review", starts review, the forward button stays disabled until a QMSR is chosen (2 eligible), chooses one, adds a note, forwards.
4. The assigned QMSR sees it in the queue, downloads the attachment (signed URL, HTTP 200, content verified), approves.
5. QMS sees the approval date and closes the document; the timeline shows Pengajuan dibuat → Diajukan → Review QMS Section Head → Review QMSR → Disetujui → Ditutup.
6. Another QMS user and an unassigned QMSR get "Dokumen tidak ditemukan"; a direct API approval by the unassigned QMSR is rejected and it can't read the row.
7. Secondary: SEC revision → QMS edit (no reviewer field) → resubmit → forward → QMSR revision → resubmit → forward with the **historical reviewer preselected** → approve.
8. / 9. Responsive at 360, 390, 412, 768, 1024, 1440 px in **light and dark**: no reviewer field, submit visible, `data-theme` applied, **no horizontal overflow**; an invalid file shows a readable error and form values are preserved; SEC queue at 360 px.

## Screenshots (`evidence/`)

| File | Shows |
|---|---|
| `01-submission-form-no-reviewer-desktop-light.png` | Form without reviewer, new section copy |
| `02-submission-success.png` | Success banner, status Diajukan, attachment |
| `03-section-head-queue.png` | SEC queue |
| `04-reviewer-handoff.png` | Reviewer selection at handoff |
| `05-qmsr-final-review-queue.png` | QMSR final-review queue |
| `06-approved-document.png` | Approved with approval date |
| `07-document-history.png` | Audit trail |
| `08-mobile-form-{360,412,768}-{light,dark}.png` | Mobile/tablet form |
| `09-validation-error-360-{light,dark}.png` | Readable validation error, values preserved |
| `10-section-head-queue-360-{light,dark}.png` | Mobile queue |

Screenshots contain only synthetic names (`… Uji <runId>`). No client personal data.

## Not executed

- Any test against production or a production clone (no credentials). See DEPLOYMENT_REPORT.md.
- Invitation e-mail flow end-to-end (the local stack has no mail server enabled). Direct creation (`createManagedUser`) was tested; the invite path shares the same profile/reviewer provisioning code.
- Browsers other than Chromium.
