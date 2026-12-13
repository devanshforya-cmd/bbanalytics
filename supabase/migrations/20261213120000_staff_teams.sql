-- Named teams: a team is a group of staff who see each other's records wherever a role is set to "Their team's".
-- Reporting lines (who reports to whom) keep working as before; a person's team is both together.
-- Only the server reads or writes this table (row level security on, no policies, no grants to the public roles).

create table if not exists public.staff_teams (
  id text primary key,
  name text not null,
  description text not null default '',
  color text not null default '#1470b0',
  member_ids text[] not null default '{}',
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_teams_name_length check (char_length(btrim(name)) between 1 and 60)
);
create unique index if not exists staff_teams_name_unique on public.staff_teams (lower(btrim(name)));
alter table public.staff_teams enable row level security;
revoke all on public.staff_teams from anon, authenticated;

create or replace function public.save_staff_team(p_actor text, p_team jsonb)
returns jsonb
language plpgsql
set search_path to ''
as $$
declare actor public.users%rowtype; saved public.staff_teams%rowtype; members text[];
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
  insert into public.staff_teams (id, name, description, color, member_ids, created_by, updated_at)
  values (p_team->>'id', btrim(p_team->>'name'), coalesce(p_team->>'description', ''), coalesce(p_team->>'color', '#1470b0'), members, p_actor, now())
  on conflict (id) do update set name = excluded.name, description = excluded.description, color = excluded.color, member_ids = excluded.member_ids, updated_at = now()
  returning * into saved;
  return to_jsonb(saved);
end $$;

create or replace function public.delete_staff_team(p_actor text, p_id text)
returns void
language plpgsql
set search_path to ''
as $$
declare actor public.users%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('bb-staff-management'));
  select * into actor from public.users where id = p_actor;
  if not found or actor.is_active is false or not (actor.is_super_admin or actor.role = 'SUPER_ADMIN') then
    raise exception 'Only an active Super Admin can manage teams' using errcode = '22023';
  end if;
  delete from public.staff_teams where id = p_id;
end $$;

revoke all on function public.save_staff_team(text, jsonb) from public, anon, authenticated;
revoke all on function public.delete_staff_team(text, text) from public, anon, authenticated;
