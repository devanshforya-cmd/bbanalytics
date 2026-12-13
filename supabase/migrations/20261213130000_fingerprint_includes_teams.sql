-- Named teams change who sees whose records, so a team edit must also make devices refresh
-- (otherwise they answer "unchanged" until some unrelated record moves).
create or replace function public.workspace_fingerprint()
returns text
language sql stable security definer set search_path = public as $$
  select md5(
    coalesce((select string_agg(collection || ':' || id || ':' || version || ':' || coalesce(last_mutation_id, '') || ':' || coalesce(updated_at::text, ''), ',' order by collection, id) from workspace_records), '')
    || '|' || coalesce((select string_agg(md5(u::text), ',' order by u.id) from users u), '')
    || '|' || coalesce((select string_agg(md5(b::text), ',' order by b.id) from brands b), '')
    || '|' || coalesce((select string_agg(md5(t::text), ',' order by t.id) from staff_teams t), '')
  );
$$;
revoke all on function public.workspace_fingerprint() from public, anon, authenticated;
grant execute on function public.workspace_fingerprint() to service_role;
