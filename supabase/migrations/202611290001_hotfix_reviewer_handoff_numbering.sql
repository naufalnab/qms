-- QMS-HOTFIX-20261129-001
-- Additive hotfix migration. Does not rewrite earlier migrations and does not
-- delete or rewrite existing documents, history, attachments or users.
--
-- 1. Reviewer assignment moves from submission (QMS) to the internal handoff
--    under_review -> qmsr_review (QMS Section Head / Admin), atomically.
-- 2. Submission numbers (QMS-YYYY-NNNN) are allocated by the database from a
--    per-year counter, independent of RLS visibility and safe under concurrency.
-- 3. The workflow guard now also runs on INSERT (it was UPDATE-only before, so
--    insert-time checks were never enforced).
-- 4. QMSR never sees drafts; Section Head never sees drafts.
-- 5. Private attachment bucket + storage policies aligned with document access.
--
-- Depends on 202610060001_role_workflow_authorization.sql (applied first).

-- ---------------------------------------------------------------------------
-- 0. Safety: columns introduced by 202610060001 (idempotent)
-- ---------------------------------------------------------------------------
alter table public.document_history add column if not exists actor_role public.app_role;

-- ---------------------------------------------------------------------------
-- 1. Reviewer eligibility (single source of truth)
-- ---------------------------------------------------------------------------
-- Eligible = registered and active in reviewer master data, linked profile is
-- active, and profile role is qmsr or admin (admins may be reviewers, as the
-- existing master-data module documents). Reviewer scope is global: the schema
-- has no company/department scoping for reviewers.
create or replace function public.is_eligible_reviewer(p_reviewer_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(exists(
    select 1
    from public.reviewers r
    join public.profiles p on p.id = r.id
    where r.id = p_reviewer_id
      and r.is_active
      and p.is_active
      and p.role in ('qmsr', 'admin')
  ), false)
$$;
revoke all on function public.is_eligible_reviewer(uuid) from public, anon;
grant execute on function public.is_eligible_reviewer(uuid) to authenticated;

-- Eligible reviewer list for the Section Head / Admin handoff UI.
create or replace function public.list_eligible_reviewers()
returns table(id uuid, full_name text, role public.app_role)
language sql stable security definer set search_path = public
as $$
  select p.id, p.full_name, p.role
  from public.reviewers r
  join public.profiles p on p.id = r.id
  where public.current_app_role() in ('admin', 'qms_section_head')
    and r.is_active and p.is_active and p.role in ('qmsr', 'admin')
  order by p.full_name
$$;
revoke all on function public.list_eligible_reviewers() from public, anon;
grant execute on function public.list_eligible_reviewers() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Visibility and transition rules
-- ---------------------------------------------------------------------------
create or replace function public.can_view_submission(
  p_created_by uuid,
  p_reviewer_id uuid,
  p_status public.document_status
)
returns boolean
language sql stable security invoker set search_path = public
as $$
  select coalesce(case public.current_app_role()
    when 'admin' then true
    when 'qms' then p_created_by = auth.uid()
    -- QMSR: only documents assigned to this reviewer, never drafts.
    when 'qmsr' then p_reviewer_id = auth.uid() and p_status <> 'draft'
    -- Section Head work is shared (no per-user Section Head assignment column).
    -- Drafts stay private to their author.
    when 'qms_section_head' then p_status <> 'draft'
    else false
  end, false)
$$;
revoke all on function public.can_view_submission(uuid, uuid, public.document_status) from public, anon;
grant execute on function public.can_view_submission(uuid, uuid, public.document_status) to authenticated;

create or replace function public.can_transition_for_current_user(
  p_from public.document_status,
  p_to public.document_status,
  p_created_by uuid,
  p_reviewer_id uuid
)
returns boolean
language sql stable security invoker set search_path = public
as $$
  select coalesce(public.valid_status_transition(p_from, p_to) and case public.current_app_role()
    when 'admin' then true
    when 'qms' then p_created_by = auth.uid() and (
      (p_from = 'draft' and p_to = 'submitted') or
      (p_from = 'need_revision' and p_to = 'resubmitted') or
      (p_from = 'approved' and p_to = 'closed')
    )
    when 'qms_section_head' then
      (p_from in ('submitted', 'resubmitted') and p_to = 'under_review') or
      (p_from = 'under_review' and p_to in ('need_revision', 'qmsr_review'))
    when 'qmsr' then p_reviewer_id = auth.uid() and p_from = 'qmsr_review' and
      p_to in ('need_revision', 'approved', 'rejected')
    else false
  end, false)
$$;
revoke all on function public.can_transition_for_current_user(public.document_status, public.document_status, uuid, uuid) from public, anon;
grant execute on function public.can_transition_for_current_user(public.document_status, public.document_status, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Workflow guard (INSERT + UPDATE)
-- ---------------------------------------------------------------------------
create or replace function public.enforce_document_workflow()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  actor_role public.app_role;
begin
  actor_role := public.current_app_role();
  if actor_role is null then
    raise exception using errcode = '42501', hint = 'inactive_profile',
      message = 'An active authenticated QMS profile is required';
  end if;

  if tg_op = 'INSERT' then
    if actor_role not in ('admin', 'qms') then
      raise exception using errcode = '42501', hint = 'forbidden',
        message = 'Only QMS users can create submissions';
    end if;
    if new.created_by is distinct from auth.uid() and actor_role <> 'admin' then
      raise exception using errcode = '42501', hint = 'forbidden',
        message = 'Cannot create a submission for another user';
    end if;
    if new.status not in ('draft', 'submitted') then
      raise exception using errcode = '42501', hint = 'invalid_transition',
        message = 'New submissions must start as draft or submitted';
    end if;
    if actor_role <> 'admin' and (new.approval_date is not null or new.closed_at is not null or new.archived_at is not null) then
      raise exception using errcode = '42501', hint = 'forbidden',
        message = 'Workflow dates and archive state are system managed';
    end if;
    -- Reviewer assignment is an internal handoff responsibility. A QMS user can
    -- never assign a reviewer. Older clients still send a reviewer id; it is
    -- ignored (not rejected) so they keep working during the rollout.
    if actor_role = 'qms' then
      new.reviewer_id := null;
    elsif new.reviewer_id is not null and not public.is_eligible_reviewer(new.reviewer_id) then
      raise exception using errcode = '42501', hint = 'reviewer_not_eligible',
        message = 'The selected reviewer is not an active registered QMSR reviewer';
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE ------------------------------------------------------------------
  if actor_role <> 'admin' and (
    new.id is distinct from old.id or
    new.submission_number is distinct from old.submission_number or
    new.created_by is distinct from old.created_by or
    new.created_at is distinct from old.created_at or
    new.approval_date is distinct from old.approval_date or
    new.closed_at is distinct from old.closed_at or
    new.archived_at is distinct from old.archived_at
  ) then
    raise exception using errcode = '42501', hint = 'forbidden',
      message = 'System managed submission fields cannot be changed by this role';
  end if;

  if actor_role <> 'admin' and old.archived_at is not null then
    raise exception using errcode = '42501', hint = 'forbidden',
      message = 'Archived submissions cannot be changed';
  end if;

  -- Reviewer assignment rules.
  if new.reviewer_id is distinct from old.reviewer_id then
    if not (
      (actor_role in ('admin', 'qms_section_head') and old.status = 'under_review' and new.status = 'qmsr_review')
      or actor_role = 'admin'
    ) then
      raise exception using errcode = '42501', hint = 'reviewer_assignment_forbidden',
        message = 'Reviewer can only be assigned by QMS Section Head or Admin when forwarding to QMSR review';
    end if;
    if new.reviewer_id is not null and not public.is_eligible_reviewer(new.reviewer_id) then
      raise exception using errcode = '42501', hint = 'reviewer_not_eligible',
        message = 'The selected reviewer is not an active registered QMSR reviewer';
    end if;
  end if;

  -- Metadata rules (reviewer_id handled above).
  if actor_role = 'qms' then
    if old.created_by is distinct from auth.uid() then
      raise exception using errcode = '42501', hint = 'forbidden',
        message = 'QMS users can only edit their own submissions';
    end if;
    if old.status not in ('draft', 'need_revision') and
      (new.document_condition,new.department_id,new.document_type_id,new.document_number,new.document_title,new.revision,new.change_reason,new.requestor_name,new.priority,new.sla_days,new.due_date,new.request_date,new.remarks)
      is distinct from
      (old.document_condition,old.department_id,old.document_type_id,old.document_number,old.document_title,old.revision,old.change_reason,old.requestor_name,old.priority,old.sla_days,old.due_date,old.request_date,old.remarks) then
      raise exception using errcode = '42501', hint = 'metadata_locked',
        message = 'Submission metadata is locked at this workflow stage';
    end if;
  elsif actor_role in ('qms_section_head', 'qmsr') and
    (new.document_condition,new.department_id,new.document_type_id,new.document_number,new.document_title,new.revision,new.change_reason,new.requestor_name,new.priority,new.sla_days,new.due_date,new.request_date,new.remarks)
    is distinct from
    (old.document_condition,old.department_id,old.document_type_id,old.document_number,old.document_title,old.revision,old.change_reason,old.requestor_name,old.priority,old.sla_days,old.due_date,old.request_date,old.remarks) then
    raise exception using errcode = '42501', hint = 'metadata_locked',
      message = 'Reviewers cannot edit submission metadata';
  end if;

  if new.status is distinct from old.status then
    if not public.valid_status_transition(old.status, new.status) then
      raise exception using errcode = '42501', hint = 'invalid_transition',
        message = format('Invalid QMS status transition: %s -> %s', old.status, new.status);
    end if;
    if not public.can_transition_for_current_user(old.status, new.status, old.created_by, old.reviewer_id) then
      raise exception using errcode = '42501', hint = 'forbidden',
        message = 'This user is not authorized for the current workflow step';
    end if;
    if new.status = 'qmsr_review' and not public.is_eligible_reviewer(new.reviewer_id) then
      raise exception using errcode = '42501', hint = 'reviewer_required',
        message = 'Assign an active registered QMSR reviewer before forwarding to final review';
    end if;
    if new.status in ('need_revision', 'rejected') and length(trim(coalesce(current_setting('app.review_note', true), ''))) = 0 then
      raise exception using errcode = '22023', hint = 'note_required', message = 'Review note is required';
    end if;
    if new.status = 'approved' then
      new.approval_date := coalesce(new.approval_date, (now() at time zone 'Asia/Jakarta')::date);
    end if;
    if new.status = 'closed' then
      new.closed_at := coalesce(new.closed_at, now());
    end if;
  end if;

  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists document_workflow_guard on public.document_submissions;
create trigger document_workflow_guard before insert or update on public.document_submissions
for each row execute function public.enforce_document_workflow();

-- ---------------------------------------------------------------------------
-- 4. History: record actor, role, status change and reviewer assignment
-- ---------------------------------------------------------------------------
create or replace function public.log_document_change()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  event public.history_action;
  actor_name text;
  meta jsonb := '{}'::jsonb;
begin
  actor_name := (select full_name from public.profiles where id = auth.uid());

  if tg_op = 'INSERT' then
    insert into public.document_history(document_id,event_type,new_status,changed_by,reviewer_name,actor_role,metadata)
    values(new.id,'document_created',new.status,auth.uid(),actor_name,public.current_app_role(),
      jsonb_build_object('submission_number', new.submission_number));
    -- A direct submit is recorded as its own audit event.
    if new.status = 'submitted' then
      insert into public.document_history(document_id,event_type,previous_status,new_status,changed_by,reviewer_name,actor_role)
      values(new.id,'submitted','draft','submitted',auth.uid(),actor_name,public.current_app_role());
    end if;
    return new;
  end if;

  if new.reviewer_id is distinct from old.reviewer_id then
    meta := jsonb_build_object(
      'reviewer_id_before', old.reviewer_id,
      'reviewer_id_after', new.reviewer_id,
      'reviewer_name_before', (select full_name from public.profiles where id = old.reviewer_id),
      'reviewer_name_after', (select full_name from public.profiles where id = new.reviewer_id)
    );
  end if;

  if new.status is distinct from old.status then
    event := (case new.status
      when 'submitted' then 'submitted'
      when 'under_review' then 'review_started'
      when 'qmsr_review' then 'qmsr_review_started'
      when 'need_revision' then 'need_revision'
      when 'resubmitted' then 'resubmitted'
      when 'approved' then 'approved'
      when 'rejected' then 'rejected'
      when 'closed' then 'closed'
      else 'document_updated'
    end)::public.history_action;
    if new.status = 'qmsr_review' and new.reviewer_id is not null and meta = '{}'::jsonb then
      meta := jsonb_build_object(
        'reviewer_id_after', new.reviewer_id,
        'reviewer_name_after', (select full_name from public.profiles where id = new.reviewer_id)
      );
    end if;
    insert into public.document_history(document_id,event_type,previous_status,new_status,changed_by,reviewer_name,notes,actor_role,metadata)
    values(new.id,event,old.status,new.status,auth.uid(),actor_name,nullif(current_setting('app.review_note', true),''),public.current_app_role(),meta);
  elsif meta <> '{}'::jsonb then
    insert into public.document_history(document_id,event_type,previous_status,new_status,changed_by,reviewer_name,notes,actor_role,metadata)
    values(new.id,'document_updated',old.status,new.status,auth.uid(),actor_name,'Reviewer QMSR diperbarui.',public.current_app_role(),meta);
  elsif (new.document_condition,new.department_id,new.document_type_id,new.document_number,new.document_title,new.revision,new.change_reason,new.requestor_name,new.priority,new.sla_days,new.due_date,new.request_date,new.remarks)
    is distinct from
    (old.document_condition,old.department_id,old.document_type_id,old.document_number,old.document_title,old.revision,old.change_reason,old.requestor_name,old.priority,old.sla_days,old.due_date,old.request_date,old.remarks) then
    insert into public.document_history(document_id,event_type,previous_status,new_status,changed_by,reviewer_name,notes,actor_role)
    values(new.id,'document_updated',old.status,new.status,auth.uid(),actor_name,'Metadata dokumen diperbarui.',public.current_app_role());
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Atomic reviewer assignment + forward to final review
-- ---------------------------------------------------------------------------
-- SECURITY INVOKER: RLS and the workflow guard both apply to the caller.
create or replace function public.forward_to_qmsr_review(
  p_document_id uuid,
  p_reviewer_id uuid,
  p_note text default null
)
returns public.document_submissions
language plpgsql security invoker set search_path = public
as $$
declare
  target public.document_submissions;
  actor_role public.app_role;
begin
  actor_role := public.current_app_role();
  if auth.uid() is null or actor_role is null then
    raise exception using errcode = '42501', hint = 'inactive_profile', message = 'Authentication required';
  end if;
  if actor_role not in ('admin', 'qms_section_head') then
    raise exception using errcode = '42501', hint = 'forbidden',
      message = 'Only QMS Section Head or Admin can forward documents to QMSR review';
  end if;
  if p_reviewer_id is null then
    raise exception using errcode = '22023', hint = 'reviewer_required',
      message = 'Select an active registered QMSR reviewer';
  end if;

  select * into target from public.document_submissions where id = p_document_id for update;
  if target.id is null then
    raise exception using errcode = '42501', hint = 'not_found', message = 'Document not found or access denied';
  end if;
  if target.archived_at is not null then
    raise exception using errcode = '42501', hint = 'forbidden', message = 'Archived submissions cannot be changed';
  end if;
  if target.status <> 'under_review' then
    raise exception using errcode = '55000', hint = 'stale_status',
      message = format('Document is no longer in first-stage review (current status: %s)', target.status);
  end if;
  if not public.is_eligible_reviewer(p_reviewer_id) then
    raise exception using errcode = '42501', hint = 'reviewer_not_eligible',
      message = 'The selected reviewer is not an active registered QMSR reviewer';
  end if;

  perform set_config('app.review_note', coalesce(p_note, ''), true);
  update public.document_submissions
     set reviewer_id = p_reviewer_id, status = 'qmsr_review'
   where id = p_document_id
  returning * into target;
  return target;
end
$$;
revoke all on function public.forward_to_qmsr_review(uuid, uuid, text) from public, anon;
grant execute on function public.forward_to_qmsr_review(uuid, uuid, text) to authenticated;

-- transition_document: row lock + stale-state protection (prevents two
-- concurrent final decisions from both succeeding).
create or replace function public.transition_document(
  p_document_id uuid,
  p_new_status public.document_status,
  p_note text default null
)
returns public.document_submissions
language plpgsql security invoker set search_path = public
as $$
declare
  target public.document_submissions;
begin
  if auth.uid() is null or public.current_app_role() is null then
    raise exception using errcode = '42501', hint = 'inactive_profile', message = 'Authentication required';
  end if;
  if p_new_status in ('need_revision', 'rejected') and length(trim(coalesce(p_note, ''))) = 0 then
    raise exception using errcode = '22023', hint = 'note_required', message = 'Review note is required';
  end if;
  select * into target from public.document_submissions where id = p_document_id for update;
  if target.id is null then
    raise exception using errcode = '42501', hint = 'not_found', message = 'Document not found or access denied';
  end if;
  if target.status = p_new_status or not public.valid_status_transition(target.status, p_new_status) then
    raise exception using errcode = '55000', hint = 'stale_status',
      message = format('Invalid QMS status transition: %s -> %s', target.status, p_new_status);
  end if;
  if not public.can_transition_for_current_user(target.status, p_new_status, target.created_by, target.reviewer_id) then
    raise exception using errcode = '42501', hint = 'forbidden', message = 'This user is not authorized for the current workflow step';
  end if;
  perform set_config('app.review_note', coalesce(p_note, ''), true);
  update public.document_submissions set status = p_new_status where id = p_document_id returning * into target;
  return target;
end
$$;
revoke all on function public.transition_document(uuid, public.document_status, text) from public, anon;
grant execute on function public.transition_document(uuid, public.document_status, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Concurrency-safe submission numbering
-- ---------------------------------------------------------------------------
create table if not exists public.submission_number_counters (
  year integer primary key check (year between 2000 and 2999),
  last_value integer not null check (last_value >= 0),
  updated_at timestamptz not null default now()
);
alter table public.submission_number_counters enable row level security;
revoke all on public.submission_number_counters from public, anon, authenticated;

-- Seed counters from ALL existing submissions (archived included) so numbers
-- are never reused. Idempotent: only ever raises a counter.
insert into public.submission_number_counters(year, last_value)
select split_part(submission_number, '-', 2)::int, max(split_part(submission_number, '-', 3)::int)
from public.document_submissions
where submission_number ~ '^QMS-[0-9]{4}-[0-9]+$'
group by 1
on conflict (year) do update
  set last_value = greatest(public.submission_number_counters.last_value, excluded.last_value),
      updated_at = now();

create or replace function public.allocate_submission_number(p_year integer)
returns text
language plpgsql volatile security definer set search_path = public
as $$
declare
  next_value integer;
  candidate text;
begin
  loop
    insert into public.submission_number_counters(year, last_value)
    values (p_year, 1)
    on conflict (year) do update
      set last_value = public.submission_number_counters.last_value + 1, updated_at = now()
    returning last_value into next_value;
    candidate := format('QMS-%s-%s', p_year, lpad(next_value::text, greatest(4, length(next_value::text)), '0'));
    -- Defensive: skip any number that already exists (e.g. inserted manually).
    exit when not exists (select 1 from public.document_submissions where submission_number = candidate);
  end loop;
  return candidate;
end
$$;
revoke all on function public.allocate_submission_number(integer) from public, anon, authenticated;

-- The number is always allocated by the database for non-admin callers. A
-- client-supplied number (older app versions computed one from the rows they
-- could see, which collided under RLS) is ignored.
create or replace function public.generate_submission_number()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.submission_number is null
     or new.submission_number = ''
     or coalesce(public.current_app_role()::text, '') <> 'admin'
     or exists (select 1 from public.document_submissions where submission_number = new.submission_number) then
    new.submission_number := public.allocate_submission_number(
      extract(year from coalesce(new.request_date, (now() at time zone 'Asia/Jakarta')::date))::int
    );
  end if;
  return new;
end
$$;
drop trigger if exists submission_number_trigger on public.document_submissions;
create trigger submission_number_trigger before insert on public.document_submissions
for each row execute function public.generate_submission_number();

-- ---------------------------------------------------------------------------
-- 7. Attachments: table policy + private storage bucket and policies
-- ---------------------------------------------------------------------------
create or replace function public.can_add_attachment(p_document_id uuid)
returns boolean
language sql stable security invoker set search_path = public
as $$
  select coalesce(exists (
    select 1 from public.document_submissions d
    where d.id = p_document_id and d.archived_at is null and
      (public.current_app_role() = 'admin' or
        (public.current_app_role() = 'qms' and d.created_by = auth.uid() and d.status in ('draft','need_revision')) or
        (public.current_app_role() = 'qms_section_head' and d.status in ('submitted','resubmitted','under_review')) or
        (public.current_app_role() = 'qmsr' and d.reviewer_id = auth.uid() and d.status = 'qmsr_review'))
  ), false)
$$;
revoke all on function public.can_add_attachment(uuid) from public, anon;
grant execute on function public.can_add_attachment(uuid) to authenticated;

create or replace function public.storage_document_id(p_name text)
returns uuid
language plpgsql immutable set search_path = public
as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end
$$;
revoke all on function public.storage_document_id(text) from public, anon;
grant execute on function public.storage_document_id(text) to authenticated;

drop policy if exists attachments_add_roles on public.document_attachments;
create policy attachments_add_roles on public.document_attachments for insert to authenticated
with check (
  uploaded_by = auth.uid()
  and public.can_add_attachment(document_id)
  -- metadata must point into this document's own storage folder
  and public.storage_document_id(storage_path) = document_id
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qms-attachments', 'qms-attachments', false, 10485760, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png',
  'image/jpeg'
])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists qms_attachments_read on storage.objects;
create policy qms_attachments_read on storage.objects for select to authenticated
using (
  bucket_id = 'qms-attachments' and exists (
    select 1 from public.document_submissions d
    where d.id = public.storage_document_id(name)
  )
);

drop policy if exists qms_attachments_insert on storage.objects;
create policy qms_attachments_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'qms-attachments' and public.can_add_attachment(public.storage_document_id(name))
);

-- Uploaders may remove their own object only while they could still upload to
-- that document (cleanup after a failed metadata insert). Files attached to a
-- document that has moved on in the workflow cannot be removed by the uploader.
-- Admins may remove any attachment object.
drop policy if exists qms_attachments_delete on storage.objects;
create policy qms_attachments_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'qms-attachments' and (
    public.current_app_role() = 'admin'
    or (owner_id = auth.uid()::text and public.can_add_attachment(public.storage_document_id(name)))
  )
);
