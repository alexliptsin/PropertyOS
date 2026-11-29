begin;

create table private.tenant_portal_invites (
  portfolio_id uuid not null,
  tenant_id text not null,
  email text not null,
  expires_at timestamptz not null,
  primary key (portfolio_id, tenant_id),
  foreign key (portfolio_id, tenant_id) references public.tenants on delete cascade
);

create function public.prepare_tenant_portal_invite(target uuid, tenant text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  recipient text;
begin
  if not private.is_manager(target) then
    raise exception 'You cannot invite tenants for this portfolio.' using errcode = '42501';
  end if;
  select lower(trim(t.email)) into recipient from public.tenants t
    where t.portfolio_id = target and t.id = tenant for update;
  if recipient is null or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Add a valid email address to the tenant profile first.';
  end if;
  if exists (select 1 from public.tenant_accounts a where a.portfolio_id = target and a.tenant_id = tenant) then
    raise exception 'This tenant already has portal access.';
  end if;
  insert into private.tenant_portal_invites values (target, tenant, recipient, now() + interval '24 hours')
    on conflict (portfolio_id, tenant_id) do update set email = excluded.email, expires_at = excluded.expires_at;
  return recipient;
end;
$$;

create function public.accept_tenant_portal_invite(target uuid, tenant text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  account uuid := auth.uid();
  recipient text;
begin
  select lower(trim(u.email)) into recipient from auth.users u
    where u.id = account and u.email_confirmed_at is not null;
  perform 1 from public.tenants t where t.portfolio_id = target and t.id = tenant
    and lower(trim(t.email)) = recipient for update;
  if not found then
    raise exception 'This invitation is invalid or expired.';
  end if;
  if exists (select 1 from public.tenant_accounts a
    where a.portfolio_id = target and a.tenant_id = tenant and a.user_id = account) then
    return;
  end if;
  delete from private.tenant_portal_invites i
    where i.portfolio_id = target and i.tenant_id = tenant and i.email = recipient and i.expires_at > now();
  if not found then
    raise exception 'This invitation is invalid or expired.';
  end if;
  insert into public.tenant_accounts (portfolio_id, tenant_id, user_id) values (target, tenant, account);
end;
$$;

revoke all on function public.prepare_tenant_portal_invite(uuid, text), public.accept_tenant_portal_invite(uuid, text) from public;
grant execute on function public.prepare_tenant_portal_invite(uuid, text), public.accept_tenant_portal_invite(uuid, text) to authenticated;
commit;
