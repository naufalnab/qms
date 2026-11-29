-- Synthetic legacy dataset shaped like production as of 2026-11-07
-- (schema at migration 20261004003121): reviewer chosen at submission,
-- archived documents, history rows. LOCAL compatibility testing only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','legacy-admin@example.test','',now(),'{}','{}',now(),now()),
 ('00000000-0000-4000-8000-0000000000b1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','legacy-qms@example.test','',now(),'{}','{}',now(),now()),
 ('00000000-0000-4000-8000-0000000000c1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','legacy-qmsr@example.test','',now(),'{}','{}',now(),now());
insert into public.profiles(id, full_name, role, is_active) values
 ('00000000-0000-4000-8000-0000000000a1','Legacy Admin','admin',true),
 ('00000000-0000-4000-8000-0000000000b1','Legacy QMS','qms',true),
 ('00000000-0000-4000-8000-0000000000c1','Legacy QMSR','qmsr',true);
insert into public.reviewers(id, is_active) values ('00000000-0000-4000-8000-0000000000c1', true);

-- Act as the legacy QMS user so history triggers record an actor.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
insert into public.document_submissions(submission_number, request_date, document_condition, department_id, document_type_id,
  document_number, document_title, revision, requestor_name, reviewer_id, sla_days, due_date, status, created_by, remarks)
select format('QMS-2026-%s', lpad(n::text, 4, '0')), date '2026-10-01' + n, 'new',
  (select id from public.departments where name='QA'), (select id from public.document_types where name='SOP'),
  'LEGACY/' || n, 'Legacy synthetic document ' || n, '00', 'Legacy PIC',
  '00000000-0000-4000-8000-0000000000c1', 7, date '2026-10-10' + n,
  case when n <= 2 then 'draft' else 'submitted' end::public.document_status,
  '00000000-0000-4000-8000-0000000000b1', '[PT. Baramuda Bahari] legacy'
from generate_series(1,5) n;

-- Archive all five, as observed in production on 2026-11-07.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select public.archive_document(id) from public.document_submissions where submission_number like 'QMS-2026-%';
commit;
