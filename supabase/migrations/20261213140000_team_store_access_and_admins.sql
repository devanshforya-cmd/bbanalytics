-- Teams can now (a) be limited to specific stores and branches, (b) belong to one division
-- (everything, D2C or B2B), and (c) record which administrators were taken out of the team.
-- Super Admins are in every team automatically; only the removals are stored.
-- Additive: existing teams keep working unchanged (all stores, everything, nobody removed).

alter table public.staff_teams add column if not exists division text not null default 'ALL';
alter table public.staff_teams add column if not exists removed_admin_ids text[] not null default '{}';
alter table public.staff_teams add column if not exists store_access jsonb not null default '{"mode":"ALL"}'::jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'staff_teams_division_valid') then
    alter table public.staff_teams add constraint staff_teams_division_valid check (division in ('ALL', 'D2C', 'B2B'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_teams_store_access_shape') then
    alter table public.staff_teams add constraint staff_teams_store_access_shape check (
      jsonb_typeof(store_access) = 'object' and store_access->>'mode' in ('ALL', 'SELECTED')
      and (store_access->>'mode' = 'ALL' or (jsonb_typeof(store_access->'ids') = 'array' and jsonb_array_length(store_access->'ids') between 1 and 3000))
    );
  end if;
end $$;

create or replace function public.save_staff_team(p_actor text, p_team jsonb)
returns jsonb
language plpgsql
set search_path to ''
as $$
declare actor public.users%rowtype; saved public.staff_teams%rowtype; members text[]; removed text[]; access jsonb; ids text[]; mode text; div text;
begin
  perform pg_advisory_xact_lock(hashtext('bb-staff-management'));
  select * into actor from public.users where id = p_actor;
  if not found or actor.is_active is false or not (actor.is_super_admin or actor.role = 'SUPER_ADMIN') then
    raise exception 'Only an active Super Admin can manage teams' using errcode = '22023';
  end if;
  -- Only people who exist can be members; duplicates collapse.
  select coalesce(array_agg(distinct u.id order by u.id), '{}') into members
    from public.users u
    where u.id in (select jsonb_array_elements_text(coalesce(p_team->'memberIds', '[]'::jsonb)));
  select coalesce(array_agg(distinct u.id order by u.id), '{}') into removed
    from public.users u
    where u.id in (select jsonb_array_elements_text(coalesce(p_team->'removedAdminIds', '[]'::jsonb)));
  div := coalesce(p_team->>'division', 'ALL');
  if div not in ('ALL', 'D2C', 'B2B') then raise exception 'Choose Everything, D2C or B2B for the team' using errcode = '22023'; end if;
  mode := coalesce(p_team->'storeAccess'->>'mode', 'ALL');
  if mode = 'SELECTED' then
    -- Only stores that exist count; a limited team must keep at least one.
    select coalesce(array_agg(distinct r.id order by r.id), '{}') into ids
      from public.workspace_records r
      where r.collection in ('retailers', 'branches', 'distributors')
        and r.id in (select jsonb_array_elements_text(coalesce(p_team->'storeAccess'->'ids', '[]'::jsonb)));
    if coalesce(array_length(ids, 1), 0) = 0 then
      raise exception 'Pick at least one store or branch, or choose All stores' using errcode = '22023';
    end if;
    access := jsonb_build_object('mode', 'SELECTED', 'ids', to_jsonb(ids));
  elsif mode = 'ALL' then
    access := '{"mode":"ALL"}'::jsonb;
  else
    raise exception 'Invalid store access' using errcode = '22023';
  end if;
  insert into public.staff_teams (id, name, description, color, member_ids, division, removed_admin_ids, store_access, created_by, updated_at)
  values (p_team->>'id', btrim(p_team->>'name'), coalesce(p_team->>'description', ''), coalesce(p_team->>'color', '#1470b0'), members, div, removed, access, p_actor, now())
  on conflict (id) do update set name = excluded.name, description = excluded.description, color = excluded.color, member_ids = excluded.member_ids,
    division = excluded.division, removed_admin_ids = excluded.removed_admin_ids, store_access = excluded.store_access, updated_at = now()
  returning * into saved;
  return to_jsonb(saved);
end $$;
revoke all on function public.save_staff_team(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_staff_team(text, jsonb) to service_role;
