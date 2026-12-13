-- A person can be limited to specific stores, branches and chains on their own account (on top of
-- what their teams allow). Stored like a team's store access: {"mode":"ALL"} or {"mode":"SELECTED","ids":[...]}.
alter table public.users add column if not exists store_access jsonb not null default '{"mode":"ALL"}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'users_store_access_valid') then
    alter table public.users add constraint users_store_access_valid check (
      jsonb_typeof(store_access) = 'object' and store_access->>'mode' in ('ALL', 'SELECTED')
      and (store_access->>'mode' = 'ALL' or (jsonb_typeof(store_access->'ids') = 'array' and jsonb_array_length(store_access->'ids') between 1 and 3000))
    );
  end if;
end $$;

create or replace function public.update_staff_user(p_actor text, p_id text, p_patch jsonb)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare actor public.users%rowtype; previous public.users%rowtype; updated public.users%rowtype; ids text[];
begin
  perform pg_advisory_xact_lock(hashtext('bb-staff-management'));
  select * into actor from public.users where id = p_actor for update;
  if not found or actor.is_active is false or not (actor.is_super_admin or actor.role = 'SUPER_ADMIN') then
    raise exception 'Only an active Super Admin can manage staff' using errcode = '22023';
  end if;
  select * into previous from public.users where id = p_id for update;
  if not found then raise exception 'Staff account not found' using errcode = '22023'; end if;
  select * into updated from jsonb_populate_record(previous, p_patch - 'id' - 'created_at');
  -- A personal store list keeps only stores that exist, and must keep at least one.
  if updated.store_access->>'mode' = 'SELECTED' then
    select coalesce(array_agg(distinct r.id order by r.id), '{}') into ids
      from public.workspace_records r
      where r.collection in ('retailers', 'branches', 'distributors')
        and r.id in (select jsonb_array_elements_text(coalesce(updated.store_access->'ids', '[]'::jsonb)));
    if coalesce(array_length(ids, 1), 0) = 0 then
      raise exception 'Pick at least one store or branch, or choose all stores' using errcode = '22023';
    end if;
    updated.store_access := jsonb_build_object('mode', 'SELECTED', 'ids', to_jsonb(ids));
  else
    updated.store_access := '{"mode":"ALL"}'::jsonb;
  end if;
  update public.users set
    name=updated.name, full_name=updated.full_name, email=updated.email, phone=updated.phone,
    password_hash=updated.password_hash, role=updated.role, is_super_admin=updated.is_super_admin,
    reports_to_id=updated.reports_to_id, reports_to_ids=coalesce(updated.reports_to_ids, '{}'), job_title=updated.job_title,
    assigned_brands=updated.assigned_brands,
    assigned_territory=updated.assigned_territory, territory=updated.territory,
    permissions=updated.permissions, custom_permissions=updated.custom_permissions,
    calendar_preference=updated.calendar_preference, is_active=updated.is_active,
    deactivated_at=updated.deactivated_at, store_access=updated.store_access, updated_at=now()
    where id=p_id returning * into updated;
  if not exists (select 1 from public.users where is_active is not false and (is_super_admin or role='SUPER_ADMIN')) then
    raise exception 'The last active Super Admin cannot be deactivated or demoted' using errcode='22023';
  end if;
  return to_jsonb(updated) - 'password_hash';
end $function$;
revoke all on function public.update_staff_user(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.update_staff_user(text, text, jsonb) to service_role;
