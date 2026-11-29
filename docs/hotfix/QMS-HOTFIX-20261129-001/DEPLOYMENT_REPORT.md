# Deployment Report

## Status: **NOT DEPLOYED — blocked on access**

| Requirement | State |
|---|---|
| Vercel project / production URL / current deployment ID | Unknown: Vercel CLI logged out, no `.vercel/project.json` |
| Current production commit | Unknown (needs Vercel access) |
| Production migration state | Verified indirectly (read-only probes): level `20261004003121`; `202610060001` **not applied** |
| Supabase production DB credentials / access token / service key | Not available |
| Verified production backup | Not possible without access |
| GitHub PR | `gh` not installed; branch pushed, PR to be opened from the web |

No production database change, deployment, or production test record was made.

## Branch & commits

- Branch: `hotfix/qms-workflow-20261129` (pushed to `origin`)
- Automatic Vercel deployments are disabled for this branch in `vercel.json` (as for the previous hotfix branch), so an unmigrated database never serves the new frontend through a preview.

## Runbook (when access is granted)

**0. Access**: Vercel team/project access, and a Supabase access token or DB connection string for the **production** project (`lltys…`, confirm the full ref in the dashboard).

**1. Record the baseline**
- Vercel: current production deployment ID + commit SHA.
- `select version from supabase_migrations.schema_migrations order by 1;` (expect `…20261004003121` as the last one; if the table is missing, migrations were applied by hand: record the function bodies of `enforce_document_workflow` and `log_document_change`).
- Run `scripts/compat/integrity_audit.sql` (read-only) and save the output.
- Storage pre-checks (DATABASE_MIGRATION_REPORT.md §pre-checks).

**2. Backup**: Supabase dashboard → Database → Backups (verify a backup/PITR point newer than step 1), plus `pg_dump --schema=public --schema=storage` of schema and data. Verify that the dump file restores into a scratch database.

**3. Rehearse (recommended)**: restore the backup into a branch/scratch project, apply both migrations, run `pnpm test:db`-style smoke tests against it.

**4. Apply the DB** (low-traffic window), in order, in a single session:
`202610060001_role_workflow_authorization.sql`, then `202611290001_hotfix_reviewer_handoff_numbering.sql` (via `supabase db push`, or the SQL editor for each file, recording them in `schema_migrations`).

**5. Deploy the frontend immediately**: merge the PR to `master` (repository convention: production deploys from `master`). Confirm that the Vercel production deployment is built from the merge commit.

**6. Verify production** with synthetic accounts only (`…@example.test` style, created by Admin and deactivated afterwards):
- HTTP 200 on `/login`; login per role; role navigation.
- `/new` shows no reviewer field; synthetic QMS submits with a small PDF; number = next free `QMS-2026-NNNN`.
- SEC sees it, forwards to a QMSR; QMSR approves; attachment downloads.
- `select … from document_history where document_id = <synthetic>` shows the full event chain.
- Supabase logs: no new errors on `rpc/forward_to_qmsr_review`, `rpc/transition_document`, `storage`.
- Archive the synthetic document via Admin → "Hapus" (archive, history kept). Deactivate synthetic users. **Never delete real records.**

**7. Record** the new deployment ID, commit SHA and migration list in this file.
