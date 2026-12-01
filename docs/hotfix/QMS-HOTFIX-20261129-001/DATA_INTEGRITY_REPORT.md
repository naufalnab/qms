# Data Integrity Report (dry run)

## Status

**Production data has not been audited in this engagement**: no database credentials were available. No production data was read beyond the anonymous RLS probes in BASELINE_AUDIT.md, and nothing was written.

A complete, **read-only** audit script is ready: `scripts/compat/integrity_audit.sql` (wrapped in `begin transaction read only … rollback`). It reports:

1. Totals (active/archived submissions, history, attachments, profiles, active reviewers)
2. Status distribution of active documents
3. Documents past first-stage review with **no reviewer**
4. Assigned reviewers that are **not eligible** (inactive / unregistered / wrong role)
5. Documents whose creator profile is missing or inactive
6. Auth users without profile, profiles without auth user
7. QMSR profiles **not registered** as reviewers (they cannot be assigned)
8. Duplicate / malformed submission numbers
9. Counter lower than the highest used number (after migration)
10. Orphaned attachment metadata and storage objects without metadata
11. Inconsistent workflow dates (approved without approval date, etc.)
12. Documents stuck > 14 days in a non-final status
13. History rows referencing missing documents/actors
14. Archived documents (for review with the client)

## Dry run on the production-shaped local dataset

All checks returned 0 issues, except item 14 (5 archived documents, as in production on 2026-11-07).

## Remediation policy

- **No automatic rewrite of historical data** is included in the migration.
- Archived documents: restoring them is a client decision (pending since 2026-11-07); `archive_document` keeps history.
- QMSR accounts listed by item 7: register them in Master Data → Reviewer (admin UI). New QMSR accounts are now registered automatically on creation.
- Documents in `submitted`/`under_review` with no reviewer are **valid** under the new workflow. No repair is needed.
- If item 4 lists documents in `qmsr_review` with an ineligible reviewer, an Admin must pick the new reviewer (business decision). The trigger allows Admin reassignment only to eligible reviewers, and every change is audited (`document_updated` + metadata). Report these as exceptions for the administrator; do not choose a reviewer automatically.
