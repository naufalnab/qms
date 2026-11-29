import { describe, expect, it } from 'vitest';
import {
  canPerformWorkflowAction,
  canUploadAttachment,
  canViewDocument,
  defaultHandoffReviewer,
  requiresReviewerSelection,
  type AppUser,
  type Submission
} from '../src/lib/qms';
import { classifyQmsError, MAX_ATTACHMENT_BYTES, validateAttachment } from '../src/lib/qms-errors';

const qms: AppUser = { id: 'qms', fullName: 'QMS', role: 'qms' };
const sec: AppUser = { id: 'sec', fullName: 'SEC', role: 'qms_section_head' };
const qmsr: AppUser = { id: 'qmsr', fullName: 'QMSR', role: 'qmsr' };
const doc = (overrides: Partial<Submission> = {}): Submission => ({
  id: 'd1', number: 'QMS-2026-0001', requested: '2026-11-29', condition: 'new', company: 'PT. Baramuda Bahari',
  department: 'QA', type: 'SOP', docNo: 'X', title: 'T', revision: '00', reason: '', pic: 'P',
  reviewer: '—', priority: 'medium', sla: 3, due: '2026-12-02', status: 'submitted', remarks: '',
  history: [], followups: [], createdBy: 'qms', ...overrides,
});

describe('QMS-HOTFIX-20261129-001 — frontend rules mirror the database', () => {
  it('QMSR never sees drafts, even when a reviewer is recorded', () => {
    expect(canViewDocument(qmsr, doc({ status: 'draft', reviewerId: 'qmsr' }))).toBe(false);
    expect(canViewDocument(qmsr, doc({ status: 'qmsr_review', reviewerId: 'qmsr' }))).toBe(true);
    expect(canViewDocument(qmsr, doc({ status: 'qmsr_review', reviewerId: 'other' }))).toBe(false);
  });

  it('Section Head sees unassigned submissions but not drafts', () => {
    expect(canViewDocument(sec, doc({ status: 'submitted', reviewerId: undefined }))).toBe(true);
    expect(canViewDocument(sec, doc({ status: 'draft' }))).toBe(false);
  });

  it('QMS can submit without a reviewer; Section Head forwards with reviewer selection', () => {
    expect(canPerformWorkflowAction(qms, doc({ status: 'draft', reviewerId: undefined }), 'submitted')).toBe(true);
    expect(canPerformWorkflowAction(sec, doc({ status: 'under_review' }), 'qmsr_review')).toBe(true);
    expect(requiresReviewerSelection('qmsr_review')).toBe(true);
    expect(requiresReviewerSelection('under_review')).toBe(false);
    expect(canPerformWorkflowAction(qms, doc({ status: 'under_review' }), 'qmsr_review')).toBe(false);
  });

  it('handoff preselects the historical reviewer, else the only eligible reviewer', () => {
    const one = [{ id: 'r1', name: 'A' }];
    const two = [{ id: 'r1', name: 'A' }, { id: 'r2', name: 'B' }];
    expect(defaultHandoffReviewer({ reviewerId: 'r2' }, two)).toBe('r2');
    expect(defaultHandoffReviewer({ reviewerId: undefined }, one)).toBe('r1');
    expect(defaultHandoffReviewer({ reviewerId: undefined }, two)).toBe('');
    expect(defaultHandoffReviewer({ reviewerId: 'gone' }, two)).toBe('');
    expect(defaultHandoffReviewer({ reviewerId: undefined }, [])).toBe('');
  });

  it('attachment upload permission follows the workflow stage', () => {
    expect(canUploadAttachment(qms, doc({ status: 'draft' }))).toBe(true);
    expect(canUploadAttachment(qms, doc({ status: 'submitted' }))).toBe(false);
    expect(canUploadAttachment(qmsr, doc({ status: 'qmsr_review', reviewerId: 'qmsr' }))).toBe(true);
    expect(canUploadAttachment(qmsr, doc({ status: 'qmsr_review', reviewerId: 'x' }))).toBe(false);
  });
});

describe('attachment validation', () => {
  it('accepts PDF, Word, Excel and images up to 10 MB', () => {
    for (const name of ['a.pdf', 'b.DOCX', 'c.doc', 'd.xlsx', 'e.xls', 'f.png', 'g.jpeg']) {
      expect(validateAttachment({ name, size: 1000 })).toBeNull();
    }
    expect(validateAttachment({ name: 'a.pdf', size: MAX_ATTACHMENT_BYTES })).toBeNull();
  });
  it('rejects oversized, empty and unsupported files', () => {
    expect(validateAttachment({ name: 'a.pdf', size: MAX_ATTACHMENT_BYTES + 1 })).toMatch(/10 MB/);
    expect(validateAttachment({ name: 'a.pdf', size: 0 })).toMatch(/kosong/);
    expect(validateAttachment({ name: 'a.exe', size: 10 })).toMatch(/tidak didukung/);
    expect(validateAttachment({ name: 'noext', size: 10 })).toMatch(/tidak didukung/);
  });
});

describe('error classification (no SQL internals shown to users)', () => {
  it.each([
    [{ code: '42501', hint: 'reviewer_required', message: 'Assign an active…' }, 'reviewer_required'],
    [{ code: '42501', hint: 'reviewer_not_eligible', message: 'x' }, 'reviewer_not_eligible'],
    [{ code: '55000', hint: 'stale_status', message: 'x' }, 'stale_status'],
    [{ code: '22023', hint: 'note_required', message: 'x' }, 'note_required'],
    [{ code: '42501', hint: 'inactive_profile', message: 'x' }, 'inactive_profile'],
    [{ code: '23505', message: 'duplicate key value violates unique constraint "document_submissions_submission_number_key"' }, 'duplicate_number'],
    [{ code: '42501', message: 'new row violates row-level security policy' }, 'unauthorized'],
    [{ code: 'PGRST301', message: 'JWT expired' }, 'session_expired'],
    [new TypeError('Failed to fetch'), 'network'],
    [{ statusCode: '413', message: 'Payload too large' }, 'invalid_file'],
    [{ hint: 'master_data' }, 'master_data'],
  ])('%o -> %s', (error, kind) => {
    const info = classifyQmsError(error);
    expect(info.kind).toBe(kind);
    expect(info.message).not.toMatch(/violates|constraint|row-level|JWT|PGRST/);
  });
});
