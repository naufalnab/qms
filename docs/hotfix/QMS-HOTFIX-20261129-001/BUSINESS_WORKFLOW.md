# Business Workflow — before / after

## Before (production today)

```
QMS: fill form + MUST pick "Reviewer QMSR Ditugaskan" ──► submit  ✗ fails (duplicate number)
                                                                 ✗ blocked if no reviewer exists
QMS SEC: start review ──► forward to QMSR (reviewer fixed by QMS at submission)
QMSR: approve / revise / reject (only if chosen by QMS)
```

## After (this hotfix)

```
QMS ─────────── create (draft or submit) · NO reviewer · optional attachment
   │                     number allocated by the database (QMS-YYYY-NNNN)
   ▼
QMS SECTION HEAD ── queue "Menunggu Dimulai Review (Tahap 1)"
   │  start review (under_review)
   ├─► request revision (note required) ──► QMS edits & resubmits (no reviewer) ──┐
   │                                                                             │
   │  choose eligible QMSR + "Teruskan ke Review QMSR"   ◄───────────────────────┘
   │  (assignment + status change in ONE transaction)
   ▼
QMSR (assigned only) ── queue "Antrian Review Final QMSR (Tahap 2)"
   ├─► approve  → approval date recorded (Asia/Jakarta)
   ├─► request revision (note) → back to QMS → SEC → (same reviewer preselected)
   └─► reject (note)
   ▼
QMS (owner) / Admin ── close approved document
```

| Step | Who | Reviewer needed? |
|---|---|---|
| Save draft / submit / resubmit | QMS (own documents) | No |
| Start first-stage review / request revision | QMS Section Head, Admin | No |
| Forward to final review | QMS Section Head, Admin | **Yes — chosen here** |
| Approve / revise / reject | Assigned QMSR, Admin | Assigned |
| Close | Owner QMS, Admin | — |

Admin keeps full monitoring, master data, user and reviewer management, archive, and may reassign a reviewer (audited).

The handoff-assignment model is an **implementation decision** pending client confirmation in UAT.
