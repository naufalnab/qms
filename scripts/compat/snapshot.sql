-- Deterministic fingerprint of data that the hotfix must preserve.
select 'submissions' as item, count(*)::text as n,
  md5(string_agg(concat_ws('|', id, submission_number, status, reviewer_id, created_by, archived_at, approval_date, closed_at, document_title, remarks), ',' order by id)) as fingerprint
from public.document_submissions
union all
select 'history', count(*)::text,
  md5(string_agg(concat_ws('|', id, document_id, event_type, previous_status, new_status, changed_by, notes, created_at), ',' order by id))
from public.document_history
union all
select 'profiles', count(*)::text, md5(string_agg(concat_ws('|', id, full_name, role, is_active), ',' order by id)) from public.profiles
union all
select 'reviewers', count(*)::text, md5(string_agg(concat_ws('|', id, is_active), ',' order by id)) from public.reviewers
union all
select 'auth_users', count(*)::text, md5(string_agg(id::text, ',' order by id)) from auth.users
order by 1;
