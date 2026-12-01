begin;

create function private.preserve_maintenance_request_owner()
returns trigger language plpgsql set search_path = '' as $$
begin
  select jsonb_set(new.workspace, '{maintenance}', coalesce(jsonb_agg(
    case when previous.entry ? 'requestedByTenant'
      then current.entry || jsonb_build_object('requestedByTenant', previous.entry -> 'requestedByTenant')
      else current.entry end order by current.ordinality
  ), '[]'::jsonb)) into new.workspace
  from jsonb_array_elements(new.workspace -> 'maintenance') with ordinality as current(entry, ordinality)
  left join jsonb_array_elements(old.workspace -> 'maintenance') as previous(entry)
    on previous.entry ->> 'id' = current.entry ->> 'id';
  return new;
end;
$$;
revoke all on function private.preserve_maintenance_request_owner() from public, anon, authenticated;
create trigger preserve_maintenance_request_owner before update of workspace on private.manager_workspaces
for each row when ((old.workspace -> 'maintenance') is distinct from (new.workspace -> 'maintenance'))
execute function private.preserve_maintenance_request_owner();

create function public.my_maintenance_requests(target uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', entry ->> 'id', 'name', entry ->> 'name', 'space', entry ->> 'space',
    'category', entry ->> 'category', 'description', entry ->> 'description',
    'priority', entry ->> 'priority', 'status', entry ->> 'status'
  ) order by ordinality desc), '[]'::jsonb)
  from private.manager_workspaces w
  cross join lateral jsonb_array_elements(w.workspace -> 'maintenance') with ordinality as items(entry, ordinality)
  where w.portfolio_id = target and entry ->> 'requestedByTenant' = private.my_tenant(target);
$$;

create function public.create_my_maintenance_request(target uuid, request_id uuid, rental_space text,
  issue text, category text, description text, priority text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  requester text;
  existing jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(target::text, 1));
  requester := private.my_tenant(target);
  if requester is null then raise exception 'Tenant access denied' using errcode = '42501'; end if;
  if request_id is null or coalesce(length(btrim(issue)), 0) not between 1 and 200
    or coalesce(length(description), 0) > 4000
    or category is null or category not in ('Plumbing', 'Electrical', 'HVAC', 'General', 'Appliance')
    or priority is null or priority not in ('Low', 'Medium', 'High', 'Emergency') then
    raise exception 'Invalid maintenance request' using errcode = '22023';
  end if;
  select entry into existing from private.manager_workspaces w
  cross join lateral jsonb_array_elements(w.workspace -> 'maintenance') entry
  where w.portfolio_id = target and entry ->> 'id' = request_id::text;
  if existing is not null then
    if existing ->> 'requestedByTenant' = requester then return; end if;
    raise exception 'Request ID is already in use' using errcode = '23505';
  end if;
  if not exists (
    select 1 from public.leases l join public.lease_tenants lt
      on lt.portfolio_id = l.portfolio_id and lt.lease_id = l.id
    where l.portfolio_id = target and l.space_id = rental_space and lt.tenant_id = requester
      and (l.confirmed_end_date is null or l.confirmed_end_date >= current_date)
  ) then raise exception 'Choose a rental linked to a current or scheduled lease' using errcode = '42501'; end if;
  update private.manager_workspaces w
  set workspace = jsonb_set(w.workspace, '{maintenance}', (w.workspace -> 'maintenance') || jsonb_build_array(
    jsonb_build_object('id', request_id::text, 'requestedByTenant', requester, 'space', rental_space,
      'name', btrim(issue), 'category', category, 'description', btrim(coalesce(description, '')),
      'priority', priority, 'status', 'Open')
  )), revision = w.revision + 1
  where w.portfolio_id = target;
  if not found then raise exception 'Workspace unavailable' using errcode = '42501'; end if;
end;
$$;

revoke all on function public.my_maintenance_requests(uuid),
  public.create_my_maintenance_request(uuid,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.my_maintenance_requests(uuid),
  public.create_my_maintenance_request(uuid,uuid,text,text,text,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
