begin;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.portfolios (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0)
);

create table public.portfolio_managers (
  portfolio_id uuid not null references public.portfolios on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (portfolio_id, user_id)
);

create table public.properties (
  portfolio_id uuid not null references public.portfolios,
  id text not null,
  name text not null,
  address text,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  primary key (portfolio_id, id)
);

create table public.spaces (
  portfolio_id uuid not null,
  id text not null,
  property_id text not null,
  name text not null,
  kind text not null check (kind in ('unit', 'room')),
  primary key (portfolio_id, id),
  foreign key (portfolio_id, property_id) references public.properties
);

create table public.tenants (
  portfolio_id uuid not null references public.portfolios,
  id text not null,
  name text not null,
  email text,
  primary key (portfolio_id, id)
);

create table public.tenant_accounts (
  portfolio_id uuid not null,
  tenant_id text not null,
  user_id uuid not null references auth.users on delete cascade,
  primary key (portfolio_id, tenant_id),
  unique (portfolio_id, user_id),
  foreign key (portfolio_id, tenant_id) references public.tenants on delete cascade
);

create table public.leases (
  portfolio_id uuid not null,
  id text not null,
  space_id text not null,
  start_date date not null,
  fixed_end_date date check (fixed_end_date >= start_date),
  confirmed_end_date date check (confirmed_end_date >= start_date),
  rent_cents bigint not null check (rent_cents > 0),
  billing_frequency text not null check (billing_frequency in ('monthly', 'weekly', 'every_two_weeks')),
  primary key (portfolio_id, id),
  foreign key (portfolio_id, space_id) references public.spaces
);

create table public.lease_tenants (
  portfolio_id uuid not null,
  lease_id text not null,
  tenant_id text not null,
  primary key (portfolio_id, lease_id, tenant_id),
  foreign key (portfolio_id, lease_id) references public.leases on delete cascade,
  foreign key (portfolio_id, tenant_id) references public.tenants
);

create table public.invoices (
  portfolio_id uuid not null,
  id text not null,
  lease_id text not null,
  reference text not null,
  issue_date date not null,
  due_date date not null check (due_date >= issue_date),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_cents bigint not null check (amount_cents > 0),
  voided_on date,
  primary key (portfolio_id, id),
  unique (portfolio_id, reference),
  unique (portfolio_id, id, lease_id),
  foreign key (portfolio_id, lease_id) references public.leases
);

-- A shared invoice is visible only to explicitly linked tenants on that lease.
create table public.invoice_tenants (
  portfolio_id uuid not null,
  invoice_id text not null,
  lease_id text not null,
  tenant_id text not null,
  primary key (portfolio_id, invoice_id, tenant_id),
  foreign key (portfolio_id, invoice_id, lease_id) references public.invoices (portfolio_id, id, lease_id) on delete cascade,
  foreign key (portfolio_id, lease_id, tenant_id) references public.lease_tenants
);

create index on public.portfolio_managers (user_id);
create index on public.tenant_accounts (user_id);
create index on public.lease_tenants (portfolio_id, tenant_id);
create index on public.invoice_tenants (portfolio_id, tenant_id);

create function private.is_manager(portfolio uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.portfolio_managers m
    where m.portfolio_id = portfolio and m.user_id = (select auth.uid())
  )
$$;

create function private.my_tenant(portfolio uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select a.tenant_id from public.tenant_accounts a
  where a.portfolio_id = portfolio and a.user_id = (select auth.uid())
$$;

revoke execute on function private.is_manager(uuid), private.my_tenant(uuid) from public;
grant execute on function private.is_manager(uuid), private.my_tenant(uuid) to authenticated;

-- Provisioning portfolio managers and tenant-account links is a trusted server operation.
alter table public.portfolio_managers enable row level security;
alter table public.tenant_accounts enable row level security;
revoke all on public.portfolio_managers, public.tenant_accounts from anon, authenticated;

do $$
declare
  relation text;
begin
  foreach relation in array array['properties', 'spaces', 'tenants', 'leases', 'lease_tenants', 'invoices', 'invoice_tenants'] loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from anon, authenticated', relation);
    execute format('grant select, insert, update, delete on public.%I to authenticated', relation);
    execute format('create policy manager_access on public.%I for all to authenticated using (private.is_manager(portfolio_id)) with check (private.is_manager(portfolio_id))', relation);
  end loop;
end
$$;

alter table public.portfolios enable row level security;
revoke all on public.portfolios from anon, authenticated;
grant select on public.portfolios to authenticated;
create policy manager_portfolio on public.portfolios for select to authenticated using (private.is_manager(id));

create policy tenant_own_contact on public.tenants for select to authenticated
using (id = private.my_tenant(portfolio_id));
create policy tenant_own_lease_links on public.lease_tenants for select to authenticated
using (tenant_id = private.my_tenant(portfolio_id));
create policy tenant_own_leases on public.leases for select to authenticated using (exists (
  select 1 from public.lease_tenants lt where lt.portfolio_id = leases.portfolio_id and lt.lease_id = leases.id
));
create policy tenant_own_spaces on public.spaces for select to authenticated using (exists (
  select 1 from public.leases l where l.portfolio_id = spaces.portfolio_id and l.space_id = spaces.id
));
create policy tenant_own_properties on public.properties for select to authenticated using (exists (
  select 1 from public.spaces s where s.portfolio_id = properties.portfolio_id and s.property_id = properties.id
));
create policy tenant_own_invoice_links on public.invoice_tenants for select to authenticated
using (tenant_id = private.my_tenant(portfolio_id));
create policy tenant_own_invoices on public.invoices for select to authenticated using (exists (
  select 1 from public.invoice_tenants it where it.portfolio_id = invoices.portfolio_id and it.invoice_id = invoices.id
));

commit;
