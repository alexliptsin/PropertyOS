begin;

create function public.tenant_portal_invite_status(target uuid, tenant text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_manager(target) then
    raise exception 'You cannot view invitations for this portfolio.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.tenant_accounts a
    where a.portfolio_id = target and a.tenant_id = tenant
  ) then
    return 'accepted';
  end if;

  return coalesce((
    select case when u.email_confirmed_at is null then 'pending' else 'started' end
    from public.tenants t
    join auth.users u on lower(trim(u.email)) = lower(trim(t.email))
    where t.portfolio_id = target and t.id = tenant and u.invited_at is not null
      and u.raw_user_meta_data #>> '{portal_invite,target}' = target::text
      and u.raw_user_meta_data #>> '{portal_invite,tenant}' = tenant
    order by u.invited_at desc
    limit 1
  ), 'new');
end;
$$;

revoke all on function public.tenant_portal_invite_status(uuid, text) from public;
grant execute on function public.tenant_portal_invite_status(uuid, text) to authenticated;
commit;
