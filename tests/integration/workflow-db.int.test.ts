/**
 * Authenticated database integration tests (QMS-HOTFIX-20261129-001).
 *
 * Runs against a disposable local Supabase stack (`supabase start`), never
 * against production. Every account and document here is synthetic.
 * Skipped automatically when the QMS_IT_* variables are not set.
 *
 *   pnpm test:db
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.QMS_IT_SUPABASE_URL;
const anonKey = process.env.QMS_IT_ANON_KEY;
const serviceKey = process.env.QMS_IT_SERVICE_ROLE_KEY;
const enabled = Boolean(url && anonKey && serviceKey);

type Role = 'admin' | 'qms' | 'qms_section_head' | 'qmsr';
type Actor = { id: string; email: string; client: SupabaseClient };

const runId = Date.now().toString(36);
const password = `It-${runId}-Passw0rd!`;
const jakartaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

let service: SupabaseClient;
let departmentId = '';
let typeId = '';
const actors: Record<string, Actor> = {};

async function createActor(key: string, role: Role, opts: { reviewer?: 'active' | 'inactive'; profileActive?: boolean } = {}) {
  const email = `it-${key}-${runId}@example.test`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `IT ${key}` } });
  if (error || !data.user) throw error ?? new Error('createUser failed');
  const id = data.user.id;
  const profile = await service.from('profiles').upsert({ id, full_name: `IT ${key} ${runId}`, role, is_active: opts.profileActive ?? true });
  if (profile.error) throw profile.error;
  if (opts.reviewer) {
    const reviewer = await service.from('reviewers').upsert({ id, is_active: opts.reviewer === 'active' });
    if (reviewer.error) throw reviewer.error;
  }
  const client = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  actors[key] = { id, email, client };
  return actors[key];
}

function draftPayload(actor: Actor, overrides: Record<string, unknown> = {}) {
  return {
    request_date: jakartaToday,
    document_condition: 'new',
    department_id: departmentId,
    document_type_id: typeId,
    document_number: `IT/${runId}/${Math.random().toString(36).slice(2, 7)}`,
    document_title: `Synthetic integration document ${runId}`,
    revision: '00',
    change_reason: '',
    requestor_name: 'Synthetic PIC',
    priority: 'medium',
    sla_days: 3,
    due_date: jakartaToday,
    status: 'draft',
    remarks: '[PT. Baramuda Bahari] synthetic',
    created_by: actor.id,
    ...overrides,
  };
}

async function insertDoc(actor: Actor, overrides: Record<string, unknown> = {}) {
  const { data, error } = await actor.client.from('document_submissions').insert(draftPayload(actor, overrides)).select('*').single();
  if (error) throw error;
  return data as { id: string; submission_number: string; status: string; reviewer_id: string | null };
}

const transition = (actor: Actor, id: string, next: string, note: string | null = null) =>
  actor.client.rpc('transition_document', { p_document_id: id, p_new_status: next, p_note: note });
const forward = (actor: Actor, id: string, reviewerId: string | null, note: string | null = null) =>
  actor.client.rpc('forward_to_qmsr_review', { p_document_id: id, p_reviewer_id: reviewerId, p_note: note });
const readDoc = async (id: string) => (await service.from('document_submissions').select('*').eq('id', id).single()).data;

/** Takes a new document through submit -> first-stage review. */
async function toUnderReview(owner: Actor, sec: Actor) {
  const doc = await insertDoc(owner, { status: 'submitted' });
  const started = await transition(sec, doc.id, 'under_review');
  expect(started.error).toBeNull();
  return doc;
}

describe.skipIf(!enabled)('QMS workflow — authenticated database integration', () => {
  beforeAll(async () => {
    service = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    departmentId = (await service.from('departments').select('id').eq('name', 'QA').single()).data!.id;
    typeId = (await service.from('document_types').select('id').eq('name', 'SOP').single()).data!.id;
    await createActor('admin', 'admin');
    await createActor('qms1', 'qms');
    await createActor('qms2', 'qms');
    await createActor('sec', 'qms_section_head');
    await createActor('qmsr1', 'qmsr', { reviewer: 'active' });
    await createActor('qmsr4', 'qmsr', { reviewer: 'active' });
    await createActor('qmsrInactiveRow', 'qmsr', { reviewer: 'inactive' });
    await createActor('qmsrInactiveProfile', 'qmsr', { reviewer: 'active' });
    await createActor('qmsrUnregistered', 'qmsr');
    // Deactivate after sign-in so the session exists but the profile is inactive.
    await service.from('profiles').update({ is_active: false }).eq('id', actors.qmsrInactiveProfile.id);
  }, 120_000);

  afterAll(async () => {
    for (const actor of Object.values(actors)) await actor.client.auth.signOut();
  });

  // ------------------------------------------------------------------ QMS
  describe('QMS', () => {
    it('creates a draft without a reviewer; number is allocated by the database', async () => {
      const doc = await insertDoc(actors.qms1);
      expect(doc.status).toBe('draft');
      expect(doc.reviewer_id).toBeNull();
      expect(doc.submission_number).toMatch(/^QMS-\d{4}-\d{4,}$/);
    });

    it('submits directly without a reviewer and records a submitted audit event', async () => {
      const doc = await insertDoc(actors.qms1, { status: 'submitted' });
      expect(doc.status).toBe('submitted');
      const history = await service.from('document_history').select('event_type,changed_by,actor_role').eq('document_id', doc.id);
      expect(history.data!.map(h => h.event_type).sort()).toEqual(['document_created', 'submitted']);
      expect(history.data!.every(h => h.changed_by === actors.qms1.id && h.actor_role === 'qms')).toBe(true);
    });

    it('submits a draft via transition without selecting a reviewer', async () => {
      const doc = await insertDoc(actors.qms1);
      const { error } = await transition(actors.qms1, doc.id, 'submitted');
      expect(error).toBeNull();
      expect((await readDoc(doc.id)).status).toBe('submitted');
    });

    it('ignores a forged reviewer_id and a forged submission number on insert', async () => {
      const existing = await insertDoc(actors.qms2);
      const doc = await insertDoc(actors.qms1, { reviewer_id: actors.qmsr1.id, submission_number: existing.submission_number, status: 'submitted' });
      expect(doc.reviewer_id).toBeNull();
      expect(doc.submission_number).not.toBe(existing.submission_number);
    });

    it('a newly activated QMS account can create and submit (root cause of issue #3)', async () => {
      const fresh = await createActor(`newqms`, 'qms');
      const doc = await insertDoc(fresh, { status: 'submitted' });
      expect(doc.status).toBe('submitted');
      const again = await insertDoc(fresh, { status: 'submitted' });
      expect(again.submission_number).not.toBe(doc.submission_number);
    });

    it('edits its own draft but cannot assign a reviewer through the API', async () => {
      const doc = await insertDoc(actors.qms1);
      const edit = await actors.qms1.client.from('document_submissions').update({ document_title: 'Edited synthetic title' }).eq('id', doc.id).select('id');
      expect(edit.error).toBeNull();
      expect(edit.data).toHaveLength(1);
      const forged = await actors.qms1.client.from('document_submissions').update({ reviewer_id: actors.qmsr1.id }).eq('id', doc.id);
      expect(forged.error?.hint).toBe('reviewer_assignment_forbidden');
      expect((await readDoc(doc.id)).reviewer_id).toBeNull();
    });

    it('cannot see or modify another QMS user’s submissions', async () => {
      const other = await insertDoc(actors.qms2, { status: 'submitted' });
      const read = await actors.qms1.client.from('document_submissions').select('id').eq('id', other.id);
      expect(read.data).toHaveLength(0);
      const write = await actors.qms1.client.from('document_submissions').update({ document_title: 'x' }).eq('id', other.id).select('id');
      expect(write.data ?? []).toHaveLength(0);
      const rpc = await transition(actors.qms1, other.id, 'under_review');
      expect(rpc.error).not.toBeNull();
    });

    it('cannot insert a document in an approved/advanced state or with system dates', async () => {
      await expect(insertDoc(actors.qms1, { status: 'approved' })).rejects.toMatchObject({ hint: 'invalid_transition' });
      await expect(insertDoc(actors.qms1, { status: 'qmsr_review' })).rejects.toBeTruthy();
      await expect(insertDoc(actors.qms1, { approval_date: jakartaToday })).rejects.toMatchObject({ code: '42501' });
    });

    it('cannot approve, review, or forward its own document', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      expect((await transition(actors.qms1, doc.id, 'qmsr_review')).error).not.toBeNull();
      expect((await forward(actors.qms1, doc.id, actors.qmsr1.id)).error?.hint).toBe('forbidden');
      const direct = await actors.qms1.client.from('document_submissions').update({ status: 'approved' }).eq('id', doc.id);
      expect(direct.error).not.toBeNull();
      expect((await readDoc(doc.id)).status).toBe('under_review');
    });

    it('cannot write audit history directly', async () => {
      const doc = await insertDoc(actors.qms1);
      const forged = await actors.qms1.client.from('document_history').insert({ document_id: doc.id, event_type: 'approved', changed_by: actors.qms1.id });
      expect(forged.error).not.toBeNull();
    });
  });

  // ------------------------------------------------------- Section Head
  describe('QMS Section Head', () => {
    it('sees unassigned submitted documents but never another user’s draft', async () => {
      const submitted = await insertDoc(actors.qms1, { status: 'submitted' });
      const draft = await insertDoc(actors.qms1);
      const read = await actors.sec.client.from('document_submissions').select('id,reviewer_id').in('id', [submitted.id, draft.id]);
      expect(read.data!.map(r => r.id)).toEqual([submitted.id]);
      expect(read.data![0].reviewer_id).toBeNull();
    });

    it('starts first-stage review on an unassigned document', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      expect((await readDoc(doc.id)).status).toBe('under_review');
    });

    it('requests revision (note required); QMS resubmits without choosing a reviewer', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      expect((await transition(actors.sec, doc.id, 'need_revision')).error?.hint).toBe('note_required');
      expect((await transition(actors.sec, doc.id, 'need_revision', 'Perbaiki klausul 4.2')).error).toBeNull();
      const edit = await actors.qms1.client.from('document_submissions').update({ revision: '01' }).eq('id', doc.id).select('id');
      expect(edit.data).toHaveLength(1);
      expect((await transition(actors.qms1, doc.id, 'resubmitted')).error).toBeNull();
      expect((await readDoc(doc.id)).status).toBe('resubmitted');
    });

    it('cannot forward to QMSR without an eligible reviewer', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      expect((await transition(actors.sec, doc.id, 'qmsr_review')).error?.hint).toBe('reviewer_required');
      expect((await forward(actors.sec, doc.id, null)).error?.hint).toBe('reviewer_required');
      for (const ineligible of [actors.qmsrInactiveRow, actors.qmsrInactiveProfile, actors.qmsrUnregistered, actors.qms2]) {
        const result = await forward(actors.sec, doc.id, ineligible.id);
        expect(result.error?.hint).toBe('reviewer_not_eligible');
      }
      const direct = await actors.sec.client.from('document_submissions').update({ status: 'qmsr_review', reviewer_id: actors.qmsrInactiveRow.id }).eq('id', doc.id);
      expect(direct.error?.hint).toBe('reviewer_not_eligible');
      const after = await readDoc(doc.id);
      expect(after.status).toBe('under_review');
      expect(after.reviewer_id).toBeNull();
    });

    it('assigns an eligible reviewer and forwards atomically, with audit metadata', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      const { error } = await forward(actors.sec, doc.id, actors.qmsr1.id, 'Lolos review tahap 1');
      expect(error).toBeNull();
      const after = await readDoc(doc.id);
      expect(after.status).toBe('qmsr_review');
      expect(after.reviewer_id).toBe(actors.qmsr1.id);
      const history = await service.from('document_history').select('event_type,changed_by,actor_role,metadata,notes')
        .eq('document_id', doc.id).eq('event_type', 'qmsr_review_started').single();
      expect(history.data).toMatchObject({ changed_by: actors.sec.id, actor_role: 'qms_section_head', notes: 'Lolos review tahap 1' });
      expect(history.data!.metadata).toMatchObject({ reviewer_id_after: actors.qmsr1.id });
    });

    it('cannot change the reviewer outside the handoff or perform final approval', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      const meta = await actors.sec.client.from('document_submissions').update({ reviewer_id: actors.qmsr1.id }).eq('id', doc.id);
      expect(meta.error?.hint).toBe('reviewer_assignment_forbidden');
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      expect((await transition(actors.sec, doc.id, 'approved')).error).not.toBeNull();
      expect((await readDoc(doc.id)).status).toBe('qmsr_review');
    });

    it('cannot forward a document that is no longer in first-stage review (stale)', async () => {
      const doc = await insertDoc(actors.qms1, { status: 'submitted' });
      expect((await forward(actors.sec, doc.id, actors.qmsr1.id)).error?.hint).toBe('stale_status');
    });
  });

  // ------------------------------------------------------------------ QMSR
  describe('QMSR', () => {
    it('sees only documents assigned to them, at the final stage', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      expect((await actors.qmsr1.client.from('document_submissions').select('id').eq('id', doc.id)).data).toHaveLength(0);
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      expect((await actors.qmsr1.client.from('document_submissions').select('id').eq('id', doc.id)).data).toHaveLength(1);
      expect((await actors.qmsr4.client.from('document_submissions').select('id').eq('id', doc.id)).data).toHaveLength(0);
    });

    it('never sees drafts, even when a reviewer is recorded on them', async () => {
      const draft = await insertDoc(actors.admin, { reviewer_id: actors.qmsr1.id });
      expect(draft.reviewer_id).toBe(actors.qmsr1.id);
      expect((await actors.qmsr1.client.from('document_submissions').select('id').eq('id', draft.id)).data).toHaveLength(0);
    });

    it('cannot approve before the final-review stage (legacy pre-assigned document)', async () => {
      const legacy = await insertDoc(actors.admin, { status: 'submitted', reviewer_id: actors.qmsr1.id });
      await transition(actors.sec, legacy.id, 'under_review');
      const early = await transition(actors.qmsr1, legacy.id, 'approved');
      expect(early.error).not.toBeNull();
      expect((await readDoc(legacy.id)).status).toBe('under_review');
    });

    it('unassigned QMSR cannot approve an assigned document', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      expect((await transition(actors.qmsr4, doc.id, 'approved')).error).not.toBeNull();
      expect((await readDoc(doc.id)).status).toBe('qmsr_review');
    });

    it('full cycle: QMSR revision -> resubmit -> re-forward (reviewer preserved) -> approve -> close', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      expect((await transition(actors.qmsr1, doc.id, 'need_revision', 'Lengkapi lampiran')).error).toBeNull();
      expect((await readDoc(doc.id)).reviewer_id).toBe(actors.qmsr1.id);
      expect((await transition(actors.qms1, doc.id, 'resubmitted')).error).toBeNull();
      expect((await transition(actors.sec, doc.id, 'under_review')).error).toBeNull();
      expect((await forward(actors.sec, doc.id, actors.qmsr1.id)).error).toBeNull();
      expect((await transition(actors.qmsr1, doc.id, 'approved')).error).toBeNull();
      const approved = await readDoc(doc.id);
      expect(approved.status).toBe('approved');
      expect(approved.approval_date).toBe(jakartaToday);
      expect((await transition(actors.qms1, doc.id, 'closed')).error).toBeNull();
      const closed = await readDoc(doc.id);
      expect(closed.status).toBe('closed');
      expect(closed.closed_at).not.toBeNull();
      const events = (await service.from('document_history').select('event_type').eq('document_id', doc.id).order('created_at')).data!.map(e => e.event_type);
      expect(events).toEqual(['document_created', 'submitted', 'review_started', 'qmsr_review_started', 'need_revision', 'resubmitted', 'review_started', 'qmsr_review_started', 'approved', 'closed']);
    });

    it('rejects with a mandatory note', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      expect((await transition(actors.qmsr1, doc.id, 'rejected')).error?.hint).toBe('note_required');
      expect((await transition(actors.qmsr1, doc.id, 'rejected', 'Tidak sesuai standar')).error).toBeNull();
      expect((await readDoc(doc.id)).status).toBe('rejected');
    });

    it('concurrent final decisions: exactly one succeeds', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      const results = await Promise.all([
        transition(actors.qmsr1, doc.id, 'approved'),
        transition(actors.qmsr1, doc.id, 'rejected', 'parallel'),
        transition(actors.qmsr1, doc.id, 'approved'),
      ]);
      expect(results.filter(r => !r.error)).toHaveLength(1);
      const finalEvents = (await service.from('document_history').select('event_type').eq('document_id', doc.id).in('event_type', ['approved', 'rejected'])).data!;
      expect(finalEvents).toHaveLength(1);
    });
  });

  // ------------------------------------------------------------- Admin
  describe('Admin and account state', () => {
    it('admin sees all workflow documents, including drafts', async () => {
      const draft = await insertDoc(actors.qms2);
      expect((await actors.admin.client.from('document_submissions').select('id').eq('id', draft.id)).data).toHaveLength(1);
    });

    it('admin can reassign the reviewer of a final-review document to another eligible reviewer only', async () => {
      const doc = await toUnderReview(actors.qms1, actors.sec);
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      const bad = await actors.admin.client.from('document_submissions').update({ reviewer_id: actors.qmsrInactiveRow.id }).eq('id', doc.id);
      expect(bad.error?.hint).toBe('reviewer_not_eligible');
      const ok = await actors.admin.client.from('document_submissions').update({ reviewer_id: actors.qmsr4.id }).eq('id', doc.id).select('id');
      expect(ok.error).toBeNull();
      expect((await actors.qmsr4.client.from('document_submissions').select('id').eq('id', doc.id)).data).toHaveLength(1);
      const audit = await service.from('document_history').select('metadata').eq('document_id', doc.id).eq('event_type', 'document_updated');
      expect(audit.data!.some(row => (row.metadata as Record<string, string>).reviewer_id_after === actors.qmsr4.id)).toBe(true);
    });

    it('archived documents cannot be changed by non-admins; archive keeps history', async () => {
      const doc = await insertDoc(actors.qms1, { status: 'submitted' });
      expect((await actors.admin.client.rpc('archive_document', { p_document_id: doc.id })).error).toBeNull();
      expect((await transition(actors.sec, doc.id, 'under_review')).error).not.toBeNull();
      const events = (await service.from('document_history').select('event_type').eq('document_id', doc.id)).data!.map(e => e.event_type);
      expect(events).toContain('archived');
      expect(events).toContain('document_created');
    });

    it('inactive accounts cannot perform workflow actions', async () => {
      const temp = await createActor('tempqms', 'qms');
      const doc = await insertDoc(temp);
      await service.from('profiles').update({ is_active: false }).eq('id', temp.id);
      await expect(insertDoc(temp)).rejects.toBeTruthy();
      expect((await transition(temp, doc.id, 'submitted')).error).not.toBeNull();
      expect((await forward(actors.qmsrInactiveProfile, doc.id, actors.qmsr1.id)).error).not.toBeNull();
    });

    it('eligible reviewer list is available to Section Head/Admin only', async () => {
      const sec = await actors.sec.client.rpc('list_eligible_reviewers');
      const ids = (sec.data as { id: string }[]).map(r => r.id);
      expect(ids).toContain(actors.qmsr1.id);
      expect(ids).not.toContain(actors.qmsrInactiveRow.id);
      expect(ids).not.toContain(actors.qmsrInactiveProfile.id);
      expect(ids).not.toContain(actors.qmsrUnregistered.id);
      const qms = await actors.qms1.client.rpc('list_eligible_reviewers');
      expect(qms.data).toEqual([]);
    });
  });

  // -------------------------------------------------------- Numbering
  describe('Submission numbering', () => {
    it('allocates unique numbers under concurrent submissions from multiple accounts', async () => {
      const creators = [actors.qms1, actors.qms2, actors.newqms];
      const results = await Promise.all(Array.from({ length: 30 }, (_, i) =>
        creators[i % creators.length].client.from('document_submissions')
          .insert(draftPayload(creators[i % creators.length], { status: i % 2 ? 'submitted' : 'draft' }))
          .select('submission_number').single()));
      expect(results.filter(r => r.error)).toEqual([]);
      const numbers = results.map(r => r.data!.submission_number);
      expect(new Set(numbers).size).toBe(30);
      const seqs = numbers.map(n => Number(n.split('-')[2])).sort((a, b) => a - b);
      expect(seqs[seqs.length - 1] - seqs[0]).toBe(29);
    });

    it('handles year rollover with an independent sequence per year', async () => {
      const year = 2900 + Math.floor(Math.random() * 90);
      const first = await insertDoc(actors.qms1, { request_date: `${year}-01-02`, due_date: `${year}-01-05` });
      const second = await insertDoc(actors.qms2, { request_date: `${year}-12-31`, due_date: `${year + 1}-01-05` });
      expect(first.submission_number).toBe(`QMS-${year}-0001`);
      expect(second.submission_number).toBe(`QMS-${year}-0002`);
    });

    it('the counter table is not reachable by application users', async () => {
      const read = await actors.admin.client.from('submission_number_counters').select('*');
      expect(read.error).not.toBeNull();
      const rpc = await actors.qms1.client.rpc('allocate_submission_number', { p_year: 2026 });
      expect(rpc.error).not.toBeNull();
    });
  });

  // ------------------------------------------------------ Attachments
  describe('Attachments (storage + metadata)', () => {
    const pdf = new Blob(['%PDF-1.4\n% synthetic test file\n'], { type: 'application/pdf' });

    async function upload(actor: Actor, documentId: string, body: Blob, contentType: string, name = 'synthetic.pdf') {
      const path = `${documentId}/${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${name}`;
      const res = await actor.client.storage.from('qms-attachments').upload(path, body, { contentType, upsert: false });
      return { path, error: res.error };
    }

    it('QMS uploads a PDF to its own draft and stores metadata', async () => {
      const doc = await insertDoc(actors.qms1);
      const { path, error } = await upload(actors.qms1, doc.id, pdf, 'application/pdf');
      expect(error).toBeNull();
      const meta = await actors.qms1.client.from('document_attachments').insert({
        document_id: doc.id, file_name: 'synthetic.pdf', storage_path: path, file_type: 'application/pdf', file_size: pdf.size, uploaded_by: actors.qms1.id,
      }).select('id').single();
      expect(meta.error).toBeNull();
    });

    it('accepts Word and Excel; rejects other types and files over 10 MB', async () => {
      const doc = await insertDoc(actors.qms1);
      const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      expect((await upload(actors.qms1, doc.id, new Blob(['w'], { type: docx }), docx, 'a.docx')).error).toBeNull();
      expect((await upload(actors.qms1, doc.id, new Blob(['x'], { type: xlsx }), xlsx, 'a.xlsx')).error).toBeNull();
      expect((await upload(actors.qms1, doc.id, new Blob(['t'], { type: 'text/html' }), 'text/html', 'a.html')).error).not.toBeNull();
      const big = new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: 'application/pdf' });
      expect((await upload(actors.qms1, doc.id, big, 'application/pdf', 'big.pdf')).error).not.toBeNull();
    });

    it('enforces attachment access across roles and workflow stages', async () => {
      const doc = await insertDoc(actors.qms1);
      const { path } = await upload(actors.qms1, doc.id, pdf, 'application/pdf');
      // Another QMS user cannot read or add files.
      expect((await actors.qms2.client.storage.from('qms-attachments').createSignedUrl(path, 60)).error).not.toBeNull();
      expect((await upload(actors.qms2, doc.id, pdf, 'application/pdf')).error).not.toBeNull();
      await transition(actors.qms1, doc.id, 'submitted');
      // Locked for the author after submission.
      expect((await upload(actors.qms1, doc.id, pdf, 'application/pdf')).error).not.toBeNull();
      await transition(actors.sec, doc.id, 'under_review');
      // Section Head can read during first-stage review.
      expect((await actors.sec.client.storage.from('qms-attachments').createSignedUrl(path, 60)).error).toBeNull();
      expect((await actors.qmsr1.client.storage.from('qms-attachments').createSignedUrl(path, 60)).error).not.toBeNull();
      await forward(actors.sec, doc.id, actors.qmsr1.id);
      // Assigned reviewer can download; another reviewer cannot.
      const signed = await actors.qmsr1.client.storage.from('qms-attachments').createSignedUrl(path, 60);
      expect(signed.error).toBeNull();
      const downloaded = await fetch(signed.data!.signedUrl);
      expect(downloaded.status).toBe(200);
      expect((await actors.qmsr4.client.storage.from('qms-attachments').createSignedUrl(path, 60)).error).not.toBeNull();
      // Author still reads their own document's file.
      expect((await actors.qms1.client.storage.from('qms-attachments').createSignedUrl(path, 60)).error).toBeNull();
    });

    it('uploader can remove a file only while the document is still editable (security review P2)', async () => {
      const exists = async (p: string) => !(await service.storage.from('qms-attachments').createSignedUrl(p, 60)).error;
      const doc = await insertDoc(actors.qms1);
      const draftFile = await upload(actors.qms1, doc.id, pdf, 'application/pdf');
      await actors.qms1.client.storage.from('qms-attachments').remove([draftFile.path]);
      expect(await exists(draftFile.path)).toBe(false);
      const kept = await upload(actors.qms1, doc.id, pdf, 'application/pdf');
      await transition(actors.qms1, doc.id, 'submitted');
      await actors.qms1.client.storage.from('qms-attachments').remove([kept.path]);
      expect(await exists(kept.path)).toBe(true);
    });

    it('attachment metadata must point into the document’s own folder (security review P3)', async () => {
      const mine = await insertDoc(actors.qms1);
      const other = await insertDoc(actors.qms1);
      const { path } = await upload(actors.qms1, other.id, pdf, 'application/pdf');
      const forged = await actors.qms1.client.from('document_attachments').insert({
        document_id: mine.id, file_name: 'x.pdf', storage_path: path, file_type: 'application/pdf', file_size: 1, uploaded_by: actors.qms1.id,
      });
      expect(forged.error).not.toBeNull();
    });

    it('bucket is private (no public URL access)', async () => {
      const doc = await insertDoc(actors.qms1);
      const { path } = await upload(actors.qms1, doc.id, pdf, 'application/pdf');
      const publicUrl = actors.qms1.client.storage.from('qms-attachments').getPublicUrl(path).data.publicUrl;
      expect((await fetch(publicUrl)).status).toBeGreaterThanOrEqual(400);
    });
  });
});
