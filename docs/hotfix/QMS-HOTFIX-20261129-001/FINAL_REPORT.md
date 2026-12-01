# Final Report — QMS-HOTFIX-20261129-001

## Status

| Label | Evidence-backed? |
|---|---|
| INVESTIGATION_COMPLETE | ✅ |
| IMPLEMENTATION_COMPLETE | ✅ |
| TESTED_PASS | ✅ locally (unit 49, DB 38, E2E 9, upgrade path, rollback, build) |
| SECURITY_REVIEW_PASS | ✅ for the implementation; 2 pre-existing dependency P1s open (separate PR) |
| PRODUCTION_DEPLOYED | ❌ blocked: no Vercel/Supabase production access |
| PRODUCTION_VERIFIED | ❌ |
| CLIENT_UAT_PENDING | ⏳ guide ready (`CLIENT_UAT_GUIDE_ID.md`), after deployment |

## Confirmed root causes

1. **Client-side numbering under RLS** → duplicate key for QMS users. Reproduced on the production schema; affects *all* QMS accounts, not only new ones.
2. **Reviewer mandatory at submission** (form + DB), and new QMSR accounts not registered as reviewers.
3. **Queues empty for SEC/QMSR**: no successful submissions + all 5 existing documents archived + QMSR visibility tied to assignment + dashboard queue limited to the current month + generic errors hiding causes.
4. Also fixed: QMS could insert `approved` documents (guard was UPDATE-only); a false-success fallback on transition errors; silent attachment failures.
5. Production drift: `202610060001` was never applied.

## Git

- Branch: `hotfix/qms-workflow-20261129`
- `b5a7f56` fix(db): reviewer handoff, DB-owned submission numbers, insert guard
- `58766ac` fix(app): remove reviewer from submission, add Section Head handoff
- `a3bba3d` test: authenticated DB integration, Playwright E2E and upgrade-path checks
- docs/rollback/vercel commit: branch HEAD
- Migrations: `202610060001` (pending in prod), `202611290001` (new)
- PR: not created (`gh` unavailable). Open from GitHub: `compare/master...hotfix/qms-workflow-20261129`

## Acceptance criteria

| Criterion | Status |
|---|---|
| Reviewer field absent from submission form | ✅ E2E + screenshot |
| New QMS account can create a document | ✅ DB + E2E (account created via Admin UI) |
| Save draft / submit without reviewer | ✅ |
| Submission numbers concurrency-safe | ✅ 30 concurrent inserts, year rollover |
| QMS SEC receives submitted documents | ✅ |
| QMS SEC completes first-stage review | ✅ |
| Reviewer assignment at internal handoff (atomic) | ✅ |
| QMSR receives assigned final-review documents | ✅ |
| QMSR completes authorized final review | ✅ approve / revise / reject |
| Revision and resubmission | ✅ both stages |
| Approval date recorded correctly | ✅ Asia/Jakarta date |
| Attachments work throughout the workflow | ✅ upload/download/permissions by stage |
| Role-based security preserved | ✅ |
| Company boundaries preserved | ✅ unchanged (UI-level only, pre-existing limitation) |
| Existing documents / history / users intact | ✅ verified on the production-shaped upgrade path (identical fingerprints); ⏳ on production |
| Mobile and desktop UI | ✅ 360–1440 px, light + dark |
| Existing regression tests pass | ✅ 31/31 |
| Database integration tests pass | ✅ 38/38 |
| Browser E2E pass | ✅ 9/9 |
| Production build passes | ✅ |
| Security review: zero unresolved P0/P1 (implementation) | ✅ (dependency P1s pre-existing, open) |
| Production migration verified | ❌ blocked |
| Production deployment verified | ❌ blocked |
| Client UAT guide ready | ✅ |

## Remaining blockers / limitations

1. **Access needed**: Vercel project access and Supabase production credentials (access token or DB connection string). Then follow DEPLOYMENT_REPORT.md.
2. Production data not audited. Run `scripts/compat/integrity_audit.sql` (read-only) first, particularly QMSR accounts not registered as reviewers and the 5 archived documents.
3. Pre-existing dependency advisories: upgrade `next` to 16.4.5 (separate PR); `xlsx` is export-only.
4. Company isolation is UI-only (pre-existing).
5. Reviewer assignment at the handoff is an implementation decision awaiting client confirmation.
6. The invitation e-mail path was not exercised end-to-end locally (it shares provisioning code with the tested direct-creation path).

## WhatsApp update for the client (Indonesian)

> Selamat siang Bu Rosa,
>
> Update perbaikan QMS atas laporan 27–28 Nov:
>
> 1. Kolom *Reviewer QMSR Ditugaskan* sudah dihapus dari form pengajuan. Reviewer QMSR kini dipilih oleh QMS Section Head saat meneruskan dokumen ke review final.
> 2. Penyebab akun QMS tidak bisa mengirim pengajuan sudah ditemukan: nomor pengajuan bentrok dengan nomor yang sudah ada. Sekarang nomor dibuat otomatis oleh sistem dan sudah diuji untuk akun baru maupun pengajuan bersamaan.
> 3. Dokumen yang tidak muncul di QMS Section Head dan QMSR terjadi karena pengajuan baru selalu gagal tersimpan dan antrian di dashboard terbatas pada bulan berjalan. Keduanya sudah diperbaiki, termasuk alur revisi dan lampiran.
>
> Seluruh alur (QMS → Section Head → QMSR → disetujui/ditutup) sudah lolos pengujian internal, termasuk tampilan HP. Saat ini kami menunggu akses server produksi untuk penerapan. Setelah live, kami kirimkan panduan uji (UAT) agar tim Ibu bisa mencoba langsung.
>
> Terima kasih.
