# Security Review — QMS-HOTFIX-20261129-001

A separate review pass was performed over the final diff (migration, app code, scripts), after implementation and before documentation. Every finding marked resolved was re-tested.

## Findings introduced or exposed by this work

| ID | Sev | Finding | Status | Retest |
|---|---|---|---|---|
| S-1 | P1 | Pre-existing: workflow guard UPDATE-only, so QMS could insert `approved` documents | **Resolved** (guard on INSERT) | DB test "cannot insert … approved" |
| S-2 | P1 | Pre-existing: client fallback direct `UPDATE status` gave false success and bypassed the RPC | **Resolved** (removed) | E2E + code review |
| S-3 | P1 | Pre-existing: client-supplied submission numbers, duplicate/race | **Resolved** (DB allocator, definer, no app grants) | 30-way concurrency test |
| S-4 | P2 | Storage delete policy (first draft) let an uploader delete their file after submission | **Resolved** (only while still editable) | DB test "uploader can remove … only while editable" |
| S-5 | P3 | Attachment metadata could reference another document's storage folder | **Resolved** (folder must match `document_id`) | DB test "metadata must point into …" |
| S-6 | P3 | QMSR could see legacy drafts with a recorded reviewer | **Resolved** | DB + unit tests |
| S-7 | P3 | Stale-status error used SQLSTATE `40001`, which clients auto-retry (request storm) | **Resolved** (`55000`) | DB tests no longer time out |

## Review checklist

| Area | Result |
|---|---|
| RLS bypass | New `SECURITY DEFINER` functions return only booleans or are not executable by app roles; `forward_to_qmsr_review`/`transition_document` are `SECURITY INVOKER` (RLS applies). All definer functions set `search_path=public`; `EXECUTE` revoked from `public`/`anon`. |
| Direct API manipulation | Reviewer forgery, status forgery, system-field changes, history writes, counter access: all rejected (tests). |
| Unauthorized reviewer assignment | Only SEC/Admin, only at the handoff (Admin any time), eligible reviewers only. |
| Race conditions | Row locks (`FOR UPDATE`) + stale-state checks; counter upsert is atomic. |
| Duplicate submissions | DB numbering + UI in-flight lock + redirect once the record exists. |
| Storage | Private bucket, type/size limits server-side, path-scoped policies. |
| Cross-company access | **Unchanged and not enforced in DB** (pre-existing). See P2-1. |
| Migration safety | Additive, idempotent, upgrade path verified with identical data fingerprints; rollback tested. |
| Secrets | None committed. Local stack keys are only read at runtime by the test runners, which refuse non-local URLs. `.env*` remains ignored. |
| Error disclosure | UI shows classified Indonesian messages; console logs only an error *kind*. |

## Remaining findings (not resolved in this hotfix)

| ID | Sev | Finding | Impact / rationale |
|---|---|---|---|
| P1-D | P1 (pre-existing dependency) | `next@16.3.8`: advisories incl. 2 critical RCE (image optimizer with SVG, `use cache`) and a Server Actions DoS (high). | The app does not use `next/image` or `use cache`, and SVG is not enabled, so the RCEs are likely not reachable. The Server Actions DoS **is** applicable (`user-actions.ts`). **Recommend a separate PR upgrading to `next@16.4.5`** with the E2E suite as the gate. Not bundled here to keep the hotfix reviewable. |
| P1-D2 | P1 (pre-existing dependency) | `xlsx@0.18.5`: prototype pollution / ReDoS (no npm fix). | Used for **export only** (writing), not parsing untrusted files, so exposure is low. Replace or vendor the SheetJS CDN build in a follow-up. |
| P2-1 | P2 | No DB-level company isolation (company is a `remarks` prefix). | Section Head and Admin see both companies, as today. A real fix needs a tenant column + RLS. |
| P2-2 | P2 | Production storage policies unknown; pre-existing broad policies would remain effective (OR semantics). | Mandatory pre-deploy check in DATABASE_MIGRATION_REPORT.md. |
| P3-1 | P3 | Signed download URLs are valid for 1 hour once issued. | Standard; unchanged. |
| P3-2 | P3 | All authenticated users can read all profiles (names/roles). | Pre-existing; needed for display names. |

**Implementation review verdict: no unresolved P0/P1 introduced by this change.** The two P1 dependency advisories are pre-existing and need an owner decision (separate PR). Status: **SECURITY_REVIEW_PASS (implementation)**, with dependency follow-ups open.
