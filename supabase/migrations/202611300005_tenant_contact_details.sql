begin;

create function private.tenant_contact_details(record jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_object_agg(key, coalesce(record ->> key, ''))
  from unnest(array['name','email','phone','alternateEmail','alternatePhone','emergency','forwardingAddress']) as fields(key);
$$;
revoke all on function private.tenant_contact_details(jsonb) from public, anon, authenticated;

create function public.my_tenant_contact(target uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.tenant_contact_details(entry)
  from private.manager_workspaces w
  cross join lateral jsonb_array_elements(w.workspace -> 'tenants') entry
  where w.portfolio_id = target and entry ->> 'id' = private.my_tenant(target);
$$;

create function public.save_my_tenant_contact(target uuid, expected jsonb, details jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  tenant_id text;
  tenant_index integer;
  existing jsonb;
  cleaned jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(target::text, 1));
  tenant_id := private.my_tenant(target);
  if tenant_id is null then
    raise exception 'Tenant access denied' using errcode = '42501';
  end if;
  select entry, (ordinality - 1)::integer into existing, tenant_index
  from private.manager_workspaces w
  cross join lateral jsonb_array_elements(w.workspace -> 'tenants') with ordinality as t(entry, ordinality)
  where w.portfolio_id = target and entry ->> 'id' = tenant_id;
  if existing is null then raise exception 'Tenant profile unavailable' using errcode = '42501'; end if;
  if private.tenant_contact_details(existing) is distinct from expected then
    raise exception 'Contact details changed. Reload your profile before saving.' using errcode = '40001';
  end if;
  if jsonb_typeof(details) is distinct from 'object' or length(details::text) > 5000 then
    raise exception 'Invalid contact details' using errcode = '22023';
  end if;
  select jsonb_object_agg(key, btrim(value)) into cleaned
  from jsonb_each_text(private.tenant_contact_details(details));
  if cleaned ->> 'name' = '' or exists (
    select 1 from jsonb_each_text(cleaned) where length(value) > 500
  ) or exists (
    select 1 from jsonb_each_text(cleaned)
    where key in ('email','alternateEmail') and value <> '' and value !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  ) then raise exception 'Enter a name and valid contact details' using errcode = '22023'; end if;
  update public.tenants t set name = cleaned ->> 'name', email = cleaned ->> 'email'
  where t.portfolio_id = target and t.id = tenant_id;
  update private.manager_workspaces w
  set workspace = jsonb_set(w.workspace, array['tenants', tenant_index::text], existing || cleaned),
    revision = w.revision + 1
  where w.portfolio_id = target and existing is distinct from existing || cleaned;
  return cleaned;
end;
$$;

revoke all on function public.my_tenant_contact(uuid), public.save_my_tenant_contact(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.my_tenant_contact(uuid), public.save_my_tenant_contact(uuid,jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
