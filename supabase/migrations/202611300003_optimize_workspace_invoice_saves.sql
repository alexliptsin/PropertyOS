do $migration$
declare
  definition text := pg_get_functiondef('public.save_manager_workspace(uuid,bigint,jsonb)'::regprocedure);
  old_join text := $old$cross join lateral (
    select coalesce(sum(round((x ->> 'amount')::numeric * 100)::bigint)$old$;
  start_at integer := strpos(definition, old_join);
  end_marker text := $end$) totals
  where i -> 'invoice' = 'true'::jsonb;$end$;
  end_at integer := strpos(definition, end_marker);
begin
  if start_at = 0 or end_at <= start_at then
    raise exception 'Unexpected workspace save function definition';
  end if;
  definition := overlay(definition placing $join$left join (
    select x ->> 'invoiceId' as invoice_id,
      coalesce(sum(round((x ->> 'amount')::numeric * 100)::bigint) filter (
        where x ->> 'type' in ('Payment', 'Deposit applied')), 0) as paid,
      coalesce(sum(round((x ->> 'amount')::numeric * 100)::bigint) filter (
        where x ->> 'type' = 'Refund'), 0) as refunded,
      jsonb_agg(jsonb_build_object(
        'date', x ->> 'date', 'cents', round((x ->> 'amount')::numeric * 100)::bigint,
        'refund', x ->> 'type' = 'Refund'
      )) as events
    from jsonb_array_elements(document -> 'ledger') x
    where x ->> 'invoiceId' is not null and x ->> 'type' in ('Payment', 'Deposit applied', 'Refund')
    group by x ->> 'invoiceId'
  ) totals on totals.invoice_id = i ->> 'id'
  where i -> 'invoice' = 'true'::jsonb;$join$ from start_at for end_at + length(end_marker) - start_at);
  execute replace(definition, ' - totals.paid end, totals.refunded, totals.events',
    ' - coalesce(totals.paid, 0) end, coalesce(totals.refunded, 0), coalesce(totals.events, ''[]''::jsonb)');
end
$migration$;
