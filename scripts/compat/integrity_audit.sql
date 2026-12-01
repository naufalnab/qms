-- QMS-HOTFIX-20261129-001 — DATA INTEGRITY AUDIT (DRY RUN, READ-ONLY)
-- Run in a read-only transaction. Performs no writes.
begin transaction read only;

\echo '== 1. Counts'
select 'submissions_total' k, count(*) v from public.document_submissions
union all select 'submissions_active', count(*) from public.document_submissions where archived_at is null
union all select 'submissions_archived', count(*) from public.document_submissions where archived_at is not null
union all select 'history_rows', count(*) from public.document_history
union all select 'attachments', count(*) from public.document_attachments
union all select 'profiles', count(*) from public.profiles
union all select 'profiles_inactive', count(*) from public.profiles where not is_active
union all select 'reviewers_active', count(*) from public.reviewers where is_active;

\echo '== 2. Status distribution (active documents)'
select status, count(*) from public.document_submissions where archived_at is null group by 1 order by 1;

\echo '== 3. Null reviewer on documents past first-stage review (needs reviewer)'
select id, submission_number, status from public.document_submissions
where reviewer_id is null and status in ('qmsr_review','approved','rejected','closed') order by 2;

\echo '== 4. Assigned reviewer not eligible (inactive / unregistered / wrong role)'
select d.id, d.submission_number, d.status, p.full_name reviewer, p.role, p.is_active profile_active, r.is_active reviewer_active
from public.document_submissions d
left join public.reviewers r on r.id = d.reviewer_id
left join public.profiles p on p.id = d.reviewer_id
where d.reviewer_id is not null and not coalesce(r.is_active and p.is_active and p.role in ('qmsr','admin'), false)
order by 2;

\echo '== 5. Documents whose creator has no profile or an inactive profile'
select d.id, d.submission_number, d.status, p.is_active
from public.document_submissions d left join public.profiles p on p.id = d.created_by
where p.id is null or not p.is_active order by 2;

\echo '== 6. Auth users without profile / profiles without auth user'
select 'auth_without_profile' issue, u.id from auth.users u left join public.profiles p on p.id = u.id where p.id is null
union all
select 'profile_without_auth', p.id from public.profiles p left join auth.users u on u.id = p.id where u.id is null;

\echo '== 7. QMSR profiles not registered as reviewers (cannot be assigned)'
select p.id, p.full_name, p.is_active from public.profiles p left join public.reviewers r on r.id = p.id
where p.role = 'qmsr' and (r.id is null or not r.is_active);

\echo '== 8. Duplicate / malformed submission numbers'
select submission_number, count(*) from public.document_submissions group by 1 having count(*) > 1;
select id, submission_number from public.document_submissions where submission_number !~ '^QMS-[0-9]{4}-[0-9]+$';

\echo '== 9. Counter vs data (after hotfix migration)'
select c.year, c.last_value, max(split_part(d.submission_number,'-',3)::int) max_used
from public.submission_number_counters c
left join public.document_submissions d on d.submission_number like 'QMS-' || c.year || '-%'
group by 1,2 having c.last_value < coalesce(max(split_part(d.submission_number,'-',3)::int),0);

\echo '== 10. Orphaned attachment metadata (no storage object) and storage objects without metadata'
select a.id, a.storage_path from public.document_attachments a
left join storage.objects o on o.bucket_id = 'qms-attachments' and o.name = a.storage_path where o.id is null;
select o.name from storage.objects o
left join public.document_attachments a on a.storage_path = o.name
where o.bucket_id = 'qms-attachments' and a.id is null;

\echo '== 11. Inconsistent workflow dates'
select id, submission_number, status, approval_date, closed_at from public.document_submissions
where (status in ('approved','closed') and approval_date is null)
   or (status = 'closed' and closed_at is null)
   or (status not in ('approved','closed') and closed_at is not null);

\echo '== 12. Documents stuck (no status change for > 14 days, not final)'
select d.submission_number, d.status, max(h.created_at) last_event
from public.document_submissions d join public.document_history h on h.document_id = d.id
where d.archived_at is null and d.status not in ('closed','rejected','draft')
group by 1,2 having max(h.created_at) < now() - interval '14 days' order by 3;

\echo '== 13. History rows referencing missing documents/actors'
select h.id from public.document_history h left join public.document_submissions d on d.id = h.document_id where d.id is null;
select h.id from public.document_history h left join public.profiles p on p.id = h.changed_by where p.id is null;

\echo '== 14. Archived documents (review with the client before any restore)'
select submission_number, status, archived_at from public.document_submissions where archived_at is not null order by archived_at;

rollback;
