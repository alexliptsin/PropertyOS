begin;

-- Run as the SQL Editor's postgres role against the preview database.
-- All fixture rows, including auth identities, are rolled back.
insert into auth.users (id, aud, role, email)
values
  ('fccccccc-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'manager@qa.propertyos.test'),
  ('fccccccc-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'tenant-a@qa.propertyos.test'),
  ('fccccccc-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'tenant-b@qa.propertyos.test');

insert into public.portfolios (id, name) values
  ('fccccccc-0000-4000-8000-000000000010', 'QA portfolio'),
  ('fccccccc-0000-4000-8000-000000000011', 'QA separate portfolio');

insert into public.portfolio_managers (portfolio_id, user_id) values
  ('fccccccc-0000-4000-8000-000000000010', 'fccccccc-0000-4000-8000-000000000001');

insert into public.properties (portfolio_id, id, name, currency) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-property', 'Test house', 'CAD'),
  ('fccccccc-0000-4000-8000-000000000011', 'qa-property', 'Other portfolio house', 'USD');

insert into public.spaces (portfolio_id, id, property_id, name, kind)
select 'fccccccc-0000-4000-8000-000000000010', id, 'qa-property', id, 'room'
from (values ('qa-room-a'), ('qa-room-b')) as fixture(id);

insert into public.tenants (portfolio_id, id, name) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-a', 'Test tenant A'),
  ('fccccccc-0000-4000-8000-000000000010', 'qa-b', 'Test tenant B');

insert into public.tenant_accounts (portfolio_id, tenant_id, user_id) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-a', 'fccccccc-0000-4000-8000-000000000002'),
  ('fccccccc-0000-4000-8000-000000000010', 'qa-b', 'fccccccc-0000-4000-8000-000000000003');

insert into public.leases (portfolio_id, id, space_id, start_date, rent_cents, billing_frequency) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-lease-a', 'qa-room-a', '2026-11-01', 23000, 'weekly'),
  ('fccccccc-0000-4000-8000-000000000010', 'qa-lease-b', 'qa-room-b', '2026-11-01', 99000, 'monthly');

insert into public.lease_tenants (portfolio_id, lease_id, tenant_id) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-lease-a', 'qa-a'),
  ('fccccccc-0000-4000-8000-000000000010', 'qa-lease-b', 'qa-b');

insert into public.invoices (portfolio_id, id, lease_id, reference, issue_date, due_date, currency, amount_cents) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-invoice-a', 'qa-lease-a', 'QA-RLS-A', '2026-11-20', '2026-11-21', 'CAD', 23000),
  ('fccccccc-0000-4000-8000-000000000010', 'qa-invoice-b', 'qa-lease-b', 'QA-RLS-B', '2026-11-20', '2026-11-21', 'CAD', 99000);

insert into public.invoice_tenants (portfolio_id, invoice_id, lease_id, tenant_id) values
  ('fccccccc-0000-4000-8000-000000000010', 'qa-invoice-a', 'qa-lease-a', 'qa-a'),
  ('fccccccc-0000-4000-8000-000000000010', 'qa-invoice-b', 'qa-lease-b', 'qa-b');

set local role authenticated;

do $$
declare
  portfolio constant uuid := 'fccccccc-0000-4000-8000-000000000010';
  fixture record;
begin
  perform set_config('request.jwt.claim.sub', 'fccccccc-0000-4000-8000-000000000001', true);
  if (select count(*) from public.invoices where portfolio_id = portfolio) <> 2
    or exists (select 1 from public.properties where portfolio_id = 'fccccccc-0000-4000-8000-000000000011') then
    raise exception 'Manager access or portfolio isolation failed';
  end if;
  update public.properties set name = 'Manager edit worked' where portfolio_id = portfolio and id = 'qa-property';
  if not found then raise exception 'Manager could not edit own property'; end if;

  for fixture in select * from (values
    ('fccccccc-0000-4000-8000-000000000002', 'a', 23000),
    ('fccccccc-0000-4000-8000-000000000003', 'b', 99000)
  ) as f(user_id, suffix, cents) loop
    perform set_config('request.jwt.claim.sub', fixture.user_id, true);
    if (select array_agg(id) from public.spaces where portfolio_id = portfolio)
        is distinct from array['qa-room-' || fixture.suffix]
      or (select array_agg(id) from public.leases where portfolio_id = portfolio)
        is distinct from array['qa-lease-' || fixture.suffix]
      or (select array_agg(id) from public.invoices where portfolio_id = portfolio)
        is distinct from array['qa-invoice-' || fixture.suffix]
      or (select amount_cents from public.invoices where portfolio_id = portfolio and id = 'qa-invoice-' || fixture.suffix)
        is distinct from fixture.cents::bigint then
      raise exception 'Tenant % received incorrect records', fixture.suffix;
    end if;

    update public.invoices set amount_cents = 1 where portfolio_id = portfolio and id = 'qa-invoice-' || fixture.suffix;
    if found then raise exception 'Tenant % could update invoices', fixture.suffix; end if;
    delete from public.leases where portfolio_id = portfolio and id = 'qa-lease-' || fixture.suffix;
    if found then raise exception 'Tenant % could delete leases', fixture.suffix; end if;

    begin
      insert into public.properties (portfolio_id, id, name, currency)
      values (portfolio, 'qa-forbidden', 'Forbidden insert', 'CAD');
      raise exception 'Tenant % could insert a property', fixture.suffix;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
end
$$;

rollback;
select 'PASS: manager scope, tenant visibility, invoice amounts, and read-only access' as result;
