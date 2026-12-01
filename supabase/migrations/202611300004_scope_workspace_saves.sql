begin;

create function private.changed_invoice_ids(before_ledger jsonb, after_ledger jsonb)
returns text[] language sql immutable set search_path = '' as $$
  with changed as (
    select old_entry, new_entry
    from jsonb_array_elements(before_ledger) old_entry
    full join jsonb_array_elements(after_ledger) new_entry
      on old_entry ->> 'id' = new_entry ->> 'id'
    where old_entry is distinct from new_entry
  )
  select coalesce(array_agg(distinct id) filter (where id is not null), array[]::text[])
  from changed cross join lateral (
    values (case when old_entry -> 'invoice' = 'true'::jsonb then old_entry ->> 'id' end),
      (case when new_entry -> 'invoice' = 'true'::jsonb then new_entry ->> 'id' end),
      (old_entry ->> 'invoiceId'), (new_entry ->> 'invoiceId')
  ) invoice(id);
$$;

revoke all on function private.changed_invoice_ids(jsonb,jsonb) from public, anon, authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.save_manager_workspace(uuid,bigint,jsonb)'::regprocedure);
  marker text := '  -- Rebuild tenant-visible projections atomically with the full manager record.';
  save_marker text := '  insert into private.manager_workspaces (portfolio_id, revision, workspace)';
begin
  if strpos(definition, marker) = 0 or strpos(definition, save_marker) = 0
    or strpos(definition, '  delete from public.lease_tenants where portfolio_id = target;') = 0
    or strpos(definition, '  insert into public.invoices (') = 0 then
    raise exception 'Unexpected workspace save function definition';
  end if;
  definition := replace(definition, '  current_revision bigint;', $decl$  current_revision bigint;
  previous_document jsonb;
  structure_changed boolean;
  invoices_changed boolean;
  affected_invoices text[];$decl$);
  definition := replace(definition, 'select w.revision into current_revision',
    'select w.revision, w.workspace into current_revision, previous_document');
  definition := replace(definition, marker, $scope$  structure_changed := previous_document is null or
    (previous_document -> 'properties', previous_document -> 'spaces', previous_document -> 'leases')
    is distinct from (document -> 'properties', document -> 'spaces', document -> 'leases');
  if not structure_changed and (previous_document -> 'ledger') is distinct from (document -> 'ledger') then
    affected_invoices := private.changed_invoice_ids(previous_document -> 'ledger', document -> 'ledger');
  end if;
  invoices_changed := structure_changed or coalesce(cardinality(affected_invoices), 0) > 0;

  if invoices_changed then$scope$);
  definition := replace(definition, '  delete from public.lease_tenants where portfolio_id = target;',
    E'  end if;\n  if structure_changed then\n  delete from public.lease_tenants where portfolio_id = target;');
  definition := replace(definition, '  if exists (' || chr(10) || '    select 1 from public.tenant_accounts',
    E'  end if;\n  if structure_changed or (previous_document -> ''tenants'') is distinct from (document -> ''tenants'') then\n  if exists (\n    select 1 from public.tenant_accounts');
  definition := replace(definition, '  insert into public.properties (', $tenant$  insert into public.tenants (portfolio_id, id, name, email)
  select target, t ->> 'id', t ->> 'name', t ->> 'email'
    from jsonb_array_elements(document -> 'tenants') t
  on conflict (portfolio_id, id) do update set name = excluded.name, email = excluded.email
    where (tenants.name, tenants.email) is distinct from (excluded.name, excluded.email);
  end if;
  if structure_changed then
  insert into public.properties ($tenant$);
  definition := replace(definition, $original$  insert into public.tenants (portfolio_id, id, name, email)
  select target, t ->> 'id', t ->> 'name', t ->> 'email'
    from jsonb_array_elements(document -> 'tenants') t
  on conflict (portfolio_id, id) do update set name = excluded.name, email = excluded.email;

$original$, '');
  definition := replace(definition, '  insert into public.invoices (', E'  end if;\n  if invoices_changed then\n  insert into public.invoices (');
  definition := replace(definition, 'delete from public.invoice_tenants where portfolio_id = target;',
    'delete from public.invoice_tenants where portfolio_id = target and (structure_changed or invoice_id = any(affected_invoices));');
  definition := replace(definition, 'delete from public.invoices where portfolio_id = target;',
    'delete from public.invoices where portfolio_id = target and (structure_changed or id = any(affected_invoices));');
  definition := replace(definition, $filter$where i -> 'invoice' = 'true'::jsonb;$filter$,
    $filter$where i -> 'invoice' = 'true'::jsonb and (structure_changed or i ->> 'id' = any(affected_invoices));$filter$);
  definition := replace(definition, 'where lt.tenant_id = i ->> ''billedTenant'' or (',
    'where (structure_changed or invoice.id = any(affected_invoices)) and (lt.tenant_id = i ->> ''billedTenant'' or (');
  definition := replace(definition, save_marker, '  end if;' || chr(10) || save_marker);
  definition := replace(definition, E'      )\n    );\n\n  end if;', E'      )\n    ));\n\n  end if;');
  execute definition;
end
$migration$;

create or replace function private.sync_tenant_invoice_details()
returns trigger language plpgsql set search_path = '' as $$
declare
  affected text[];
  ledger jsonb;
begin
  if tg_op = 'INSERT' or (old.workspace -> 'properties',
    old.workspace -> 'spaces', old.workspace -> 'leases') is distinct from
    (new.workspace -> 'properties', new.workspace -> 'spaces', new.workspace -> 'leases') then
    perform private.refresh_tenant_invoice_details(new.portfolio_id, new.workspace);
  elsif (old.workspace -> 'ledger') is distinct from (new.workspace -> 'ledger') then
    affected := private.changed_invoice_ids(old.workspace -> 'ledger', new.workspace -> 'ledger');
    if cardinality(affected) > 0 then
      select coalesce(jsonb_agg(entry), '[]'::jsonb) into ledger
      from jsonb_array_elements(new.workspace -> 'ledger') entry
      where entry ->> 'id' = any(affected) or entry ->> 'invoiceId' = any(affected);
      perform private.refresh_tenant_invoice_details(new.portfolio_id, jsonb_build_object('ledger', ledger));
    end if;
  end if;
  return new;
end;
$$;

commit;
