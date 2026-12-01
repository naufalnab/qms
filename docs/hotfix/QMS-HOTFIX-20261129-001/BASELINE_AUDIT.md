# Baseline Audit — QMS-HOTFIX-20261129-001

Date: 2026-11-29 · Branch: `hotfix/qms-workflow-20261129` (from `master` @ `9332a90`)

## Repository

| Item | Finding |
|---|---|
| Default branch | `master`, in sync with `origin/master` at `9332a90` (merge of local `9ed06df` with remote `53d97ce`) |
| Uncommitted work before hotfix | None (working tree clean after merge) |
| Other branches | `hotfix/restore-dashboard` (separate worktree, merged state unchanged), `docs/user-manuals-20261107`, `fix/remove-sheets-and-empty-states-20261107`, `hotfix/private-sheets-20261107` |
| Package manager | pnpm (lockfile `pnpm-lock.yaml`), Node 25.8.1 locally |
| Framework | Next.js 16.3.8 (App Router, `proxy.ts`), React 19.2.8, `@supabase/ssr` 0.12.7, `@supabase/supabase-js` ^2.117.2 |
| Scripts | `dev`, `build`, `start`, `lint`, `typecheck`, `test` (vitest) |
| Tests before hotfix | 5 files / 31 tests, all helper-level (no database) |
| Local env | `.env.local` holds only `NEXT_PUBLIC_SUPABASE_URL` and publishable key — no service key, no DB password |

## Tooling / access available to this engagement

| Capability | Status |
|---|---|
| Vercel CLI | Installed, **logged out** — no project link (`.vercel/` absent), production URL and deployment ID not obtainable |
| Supabase CLI | Not installed globally; used via `npx supabase@2.58.5` for a **local disposable stack only** |
| Production DB credentials / service key / access token | **Not available** |
| GitHub CLI (`gh`) | Not installed — PR cannot be opened from this machine |
| Docker | Available (used for the local Supabase stack) |

## Production database — read-only probes (publishable key, no writes)

| Probe | Result | Meaning |
|---|---|---|
| `rpc/can_view_submission`, `rpc/can_transition_for_current_user` | `PGRST202` not found | Migration `202610060001_role_workflow_authorization.sql` **is not applied** |
| `document_history.actor_role` | `42703` column does not exist | Confirms the above |
| `rpc/archive_document` (anon) | "Only active admins can delete documents" | Function body from `202610030004` |
| `rpc/transition_document` (anon) | "Document not found or access denied" | Pre-`202610060001` body |
| Tables via anon | `[]` (RLS) | RLS active |
| Storage bucket `qms-attachments` (anon) | "Bucket not found" | Private or absent — **cannot be distinguished without credentials** |

Effective production schema level: **`20261004003121`** (all migrations up to and including it). Pending: `202610060001`, `202611290001` (new).

Last recorded production data snapshot (release note of 2026-11-07, read-only): 5 submissions, **0 active / 5 archived**, 33 history rows, 3 profiles.

## Schema / policy inventory (repo migrations, as applied in production)

- Roles enum `app_role`: `admin`, `qms`, `qms_section_head`, `qmsr`.
- Statuses: `draft → submitted → under_review → qmsr_review → approved → closed`, with `need_revision`, `resubmitted`, `rejected`.
- `document_submissions.submission_number` is `UNIQUE`; trigger `generate_submission_number` only fills an **empty** number and is **not** `SECURITY DEFINER`.
- `document_workflow_guard` trigger is **`BEFORE UPDATE` only** in every migration → the INSERT branch of `enforce_document_workflow()` never runs.
- Production read policy (`202610030004`): admin & Section Head see all rows; others see `created_by = uid` or `reviewer_id = uid`.
- Reviewer eligibility: `reviewers` row (`id = profiles.id`) must exist and be active; new QMSR accounts are **not** auto-registered.
- Company is encoded as a prefix in `remarks` (`[PT. …]`), not a column; there is no database-level company isolation.
- No storage bucket or storage policy is defined in any migration (README: configured manually).

## Route authorization

`requireRouteRoles` (server) guards `/new` (`admin`, `qms`), `/master-data`, `/analytics`; other pages rely on RLS + client helpers in `src/lib/qms.ts` (`canViewDocument`, `canPerformWorkflowAction`, …).
