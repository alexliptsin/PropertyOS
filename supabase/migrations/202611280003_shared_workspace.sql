begin;

alter table public.invoices
  add column remaining_cents bigint,
  add column refunded_cents bigint not null default 0,
  add column settlement_events jsonb not null default '[]'::jsonb;

create table private.manager_workspaces (
  portfolio_id uuid primary key references public.portfolios on delete cascade,
  revision bigint not null check (revision > 0),
  workspace jsonb not null
);

-- Preview starts with an empty workspace. Existing table data needs an explicit import.
create function public.load_manager_workspace(target uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not private.is_manager(target) then
    raise exception 'Portfolio access denied' using errcode = '42501';
  end if;
  select jsonb_build_object('revision', w.revision, 'workspace', w.workspace)
    into result from private.manager_workspaces w where w.portfolio_id = target;
  if result is null and exists (select 1 from public.properties p where p.portfolio_id = target) then
    raise exception 'Existing records require migration before activating the manager workspace';
  end if;
  return coalesce(result, '{"revision":0,"workspace":{"properties":[],"spaces":[],"tenants":[],"leases":[],"ledger":[],"maintenance":[],"schedules":[]}}'::jsonb);
end
$$;

create function public.save_manager_workspace(target uuid, expected_revision bigint, document jsonb)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  section text;
  current_revision bigint;
begin
  if not private.is_manager(target) then
    raise exception 'Portfolio access denied' using errcode = '42501';
  end if;
  if document is null or jsonb_typeof(document) <> 'object' then
    raise exception 'Invalid workspace' using errcode = '22023';
  end if;
  foreach section in array array['properties','spaces','tenants','leases','ledger','maintenance','schedules'] loop
    if jsonb_typeof(document -> section) is distinct from 'array' then
      raise exception 'Invalid workspace section %', section using errcode = '22023';
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtextextended(target::text, 1));
  select w.revision into current_revision from private.manager_workspaces w where w.portfolio_id = target;
  if current_revision is null and exists (select 1 from public.properties p where p.portfolio_id = target) then
    raise exception 'Existing records require migration before activating the manager workspace';
  end if;
  current_revision := coalesce(current_revision, 0);
  if expected_revision is distinct from current_revision then
    raise exception 'Refresh the workspace before saving again' using errcode = '40001';
  end if;

  -- Rebuild tenant-visible projections atomically with the full manager record.
  delete from public.invoice_tenants where portfolio_id = target;
  delete from public.invoices where portfolio_id = target;
  delete from public.lease_tenants where portfolio_id = target;
  delete from public.leases where portfolio_id = target;
  delete from public.spaces where portfolio_id = target;
  delete from public.properties where portfolio_id = target;
  if exists (
    select 1 from public.tenant_accounts a where a.portfolio_id = target and not exists (
      select 1 from jsonb_array_elements(document -> 'tenants') t where t ->> 'id' = a.tenant_id
    )
  ) then
    raise exception 'Revoke the linked tenant account before removing the tenant' using errcode = '23503';
  end if;
  delete from public.tenants t where t.portfolio_id = target and not exists (
    select 1 from jsonb_array_elements(document -> 'tenants') x where x ->> 'id' = t.id
  );

  insert into public.properties (portfolio_id, id, name, address, currency)
  select target, p ->> 'id', p ->> 'name', p ->> 'address', p ->> 'currency'
    from jsonb_array_elements(document -> 'properties') p;

  insert into public.spaces (portfolio_id, id, property_id, name, kind)
  select target, s ->> 'id', s ->> 'property', s ->> 'name', case when s ->> 'type' = 'Room' then 'room' else 'unit' end
    from jsonb_array_elements(document -> 'spaces') s;

  insert into public.tenants (portfolio_id, id, name, email)
  select target, t ->> 'id', t ->> 'name', t ->> 'email'
    from jsonb_array_elements(document -> 'tenants') t
  on conflict (portfolio_id, id) do update set name = excluded.name, email = excluded.email;

  insert into public.leases (portfolio_id, id, space_id, start_date, fixed_end_date, confirmed_end_date, rent_cents, billing_frequency)
  select target, l ->> 'id', l ->> 'space', (l ->> 'start')::date, nullif(l ->> 'end','')::date,
    nullif(l ->> 'tenancyEnd','')::date, round((l ->> 'rent')::numeric * 100)::bigint,
    case l ->> 'frequency' when 'Weekly' then 'weekly' when 'Every two weeks' then 'every_two_weeks' else 'monthly' end
    from jsonb_array_elements(document -> 'leases') l;

  insert into public.lease_tenants (portfolio_id, lease_id, tenant_id)
  select distinct target, l ->> 'id', member.tenant_id
    from jsonb_array_elements(document -> 'leases') l
    cross join lateral (
      select l ->> 'tenant' as tenant_id
      union
      select jsonb_array_elements_text(coalesce(l -> 'additionalTenants', '[]'::jsonb))
    ) member;

  insert into public.invoices (portfolio_id, id, lease_id, reference, issue_date, due_date, currency, amount_cents, voided_on, remaining_cents, refunded_cents, settlement_events)
  select target, i ->> 'id', i ->> 'lease', coalesce(nullif(i ->> 'reference', ''), 'INV-' || (i ->> 'id')),
    coalesce(nullif(i ->> 'issueDate',''), i ->> 'date')::date, (i ->> 'date')::date,
    p.currency, round((i ->> 'amount')::numeric * 100)::bigint, nullif(i ->> 'voidedOn','')::date,
    case when nullif(i ->> 'voidedOn','') is not null then 0 else
      round((i ->> 'amount')::numeric * 100)::bigint - totals.paid end, totals.refunded, totals.events
  from jsonb_array_elements(document -> 'ledger') i
  join public.leases l on l.portfolio_id = target and l.id = i ->> 'lease'
  join public.spaces s on s.portfolio_id = target and s.id = l.space_id
  join public.properties p on p.portfolio_id = target and p.id = s.property_id
  cross join lateral (
    select coalesce(sum(round((x ->> 'amount')::numeric * 100)::bigint) filter (
      where x ->> 'type' in ('Payment', 'Deposit applied')), 0) as paid,
      coalesce(sum(round((x ->> 'amount')::numeric * 100)::bigint) filter (
      where x ->> 'type' = 'Refund'), 0) as refunded,
      coalesce(jsonb_agg(jsonb_build_object(
        'date', x ->> 'date', 'cents', round((x ->> 'amount')::numeric * 100)::bigint,
        'refund', x ->> 'type' = 'Refund'
      )) filter (where x ->> 'type' in ('Payment', 'Deposit applied', 'Refund')), '[]'::jsonb) as events
    from jsonb_array_elements(document -> 'ledger') x
    where x ->> 'invoiceId' = i ->> 'id'
  ) totals
  where i -> 'invoice' = 'true'::jsonb;

  -- A lease-wide invoice is automatically visible only on a single-tenant lease.
  insert into public.invoice_tenants (portfolio_id, invoice_id, lease_id, tenant_id)
  select target, invoice.id, invoice.lease_id, lt.tenant_id
    from jsonb_array_elements(document -> 'ledger') i
    join public.invoices invoice on invoice.portfolio_id = target and invoice.id = i ->> 'id'
    join public.lease_tenants lt on lt.portfolio_id = target and lt.lease_id = invoice.lease_id
    where lt.tenant_id = i ->> 'billedTenant' or (
      nullif(i ->> 'billedTenant','') is null and not exists (
        select 1 from public.lease_tenants other where other.portfolio_id = target
          and other.lease_id = lt.lease_id and other.tenant_id <> lt.tenant_id
      )
    );

  insert into private.manager_workspaces (portfolio_id, revision, workspace)
    values (target, current_revision + 1, document)
  on conflict (portfolio_id) do update set revision = excluded.revision, workspace = excluded.workspace;
  return current_revision + 1;
end
$$;

revoke all on function public.load_manager_workspace(uuid), public.save_manager_workspace(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.load_manager_workspace(uuid), public.save_manager_workspace(uuid,bigint,jsonb) to authenticated;
revoke insert, update, delete on public.properties, public.spaces, public.tenants, public.leases, public.lease_tenants, public.invoices, public.invoice_tenants from authenticated;

commit;
