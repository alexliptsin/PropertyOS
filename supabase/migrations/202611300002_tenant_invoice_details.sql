alter table public.invoices
  add column category text,
  add column description text,
  add column payment_method text;

create function private.refresh_tenant_invoice_details(target uuid, document jsonb)
returns void language sql set search_path = '' as $$
  update public.invoices invoice
  set category = case when details.category = 'Other'
      then coalesce(nullif(entry ->> 'customCategory', ''), details.category)
      else details.category end,
    description = nullif(entry ->> 'note', ''),
    payment_method = case when entry ->> 'method' in ('Cash', 'Cheque', 'E-transfer', 'EFT', 'Other')
      then entry ->> 'method' end,
    settlement_events = coalesce(events.items, '[]'::jsonb)
  from jsonb_array_elements(document -> 'ledger') entry
  cross join lateral (
    select coalesce(nullif(entry ->> 'category', ''),
      (select label from unnest(array['Rent', 'Deposit', 'Utilities', 'Parking', 'Storage', 'Late fee', 'Other']) label
        where lower(label) = lower(btrim(entry ->> 'note'))), 'Other') as category
  ) details
  left join (
    select item ->> 'invoiceId' as invoice_id,
      jsonb_agg(jsonb_build_object(
        'date', item ->> 'date', 'cents', round((item ->> 'amount')::numeric * 100)::bigint,
        'refund', item ->> 'type' = 'Refund', 'type', item ->> 'type',
        'method', case when item ->> 'method' in ('Cash', 'Cheque', 'E-transfer', 'EFT', 'Other')
          then item ->> 'method' end
      ) order by item ->> 'date' desc) as items
    from jsonb_array_elements(document -> 'ledger') item
    where item ->> 'type' in ('Payment', 'Deposit applied', 'Refund')
    group by item ->> 'invoiceId'
  ) events on events.invoice_id = entry ->> 'id'
  where invoice.portfolio_id = target and invoice.id = entry ->> 'id' and entry -> 'invoice' = 'true'::jsonb;
$$;

create function private.sync_tenant_invoice_details()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform private.refresh_tenant_invoice_details(new.portfolio_id, new.workspace);
  return new;
end;
$$;

revoke all on function private.refresh_tenant_invoice_details(uuid,jsonb), private.sync_tenant_invoice_details()
  from public, anon, authenticated;

create trigger sync_tenant_invoice_details after insert or update of workspace on private.manager_workspaces
for each row execute function private.sync_tenant_invoice_details();

select private.refresh_tenant_invoice_details(portfolio_id, workspace) from private.manager_workspaces;
notify pgrst, 'reload schema';
