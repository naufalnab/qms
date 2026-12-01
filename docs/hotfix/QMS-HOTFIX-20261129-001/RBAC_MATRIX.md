# RBAC Matrix (enforced in the database; UI mirrors it)

Legend: ✓ allowed · ✗ rejected by DB · "own" = `created_by = me` · "assigned" = `reviewer_id = me`

## Visibility (`can_view_submission`)

| Document | admin | qms | qms_section_head | qmsr |
|---|---|---|---|---|
| Draft | ✓ | own | ✗ | ✗ (even if a reviewer is recorded) |
| Submitted / resubmitted / under_review | ✓ | own | ✓ | assigned (legacy only) |
| qmsr_review / approved / rejected / closed / need_revision | ✓ | own | ✓ | assigned |
| History, follow-ups, attachments | follow document visibility | | | |

## Transitions

| From → To | admin | qms | qms_section_head | qmsr |
|---|---|---|---|---|
| (insert) draft / submitted | ✓ | ✓ own, reviewer ignored | ✗ | ✗ |
| (insert) any other status | ✗ | ✗ | ✗ | ✗ |
| draft → submitted | ✓ | own | ✗ | ✗ |
| submitted/resubmitted → under_review | ✓ | ✗ | ✓ | ✗ |
| under_review → need_revision (note) | ✓ | ✗ | ✓ | ✗ |
| under_review → qmsr_review (+ eligible reviewer, atomic) | ✓ | ✗ | ✓ | ✗ |
| qmsr_review → approved / need_revision / rejected (note for revise/reject) | ✓ | ✗ | ✗ | assigned |
| need_revision → resubmitted (no reviewer) | ✓ | own | ✗ | ✗ |
| approved → closed | ✓ | own | ✗ | ✗ |

Inactive profile → no role → every action rejected. Archived documents → immutable for non-admins.

## Field-level

| Action | admin | qms | qms_section_head | qmsr |
|---|---|---|---|---|
| Edit metadata | ✓ | own, draft/need_revision | ✗ | ✗ |
| Set / change reviewer | ✓ eligible only | ✗ | only at the handoff, eligible only | ✗ |
| System fields (number, dates, archive, creator) | ✓ | ✗ | ✗ | ✗ |
| Submission number | allocated by DB (admin may supply an unused one) | allocated by DB | — | — |

## Attachments (storage + metadata)

| Action | admin | qms | qms_section_head | qmsr |
|---|---|---|---|---|
| Upload | ✓ | own, draft/need_revision | submitted/resubmitted/under_review | assigned, qmsr_review |
| Download | ✓ | own | any non-draft | assigned |
| Delete object | ✓ | own upload while still editable | own upload while still editable | own upload while still editable |
| Delete metadata | ✓ | ✗ | ✗ | ✗ |

Bucket is private, 10 MB, PDF/DOC/DOCX/XLS/XLSX/PNG/JPEG; downloads use 1-hour signed URLs.

## Master data / users

Admin only: departments, document types, reviewers, users. `list_eligible_reviewers()` returns rows to Admin and Section Head only. Profiles remain readable by all authenticated users (pre-existing, see SECURITY_REVIEW P3-2).

## Company boundary

Company is stored as a `remarks` prefix and filtered in the UI only. There is **no database-level company isolation** (pre-existing; unchanged by this hotfix).
