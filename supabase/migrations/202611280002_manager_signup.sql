begin;

create function public.create_my_portfolio(portfolio_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  portfolio uuid;
  clean_name text := pg_catalog.btrim(portfolio_name);
begin
  if account_id is null or not exists (
    select 1 from auth.users u where u.id = account_id and u.email_confirmed_at is not null
  ) then
    raise exception 'A verified account is required' using errcode = '42501';
  end if;
  if clean_name is null or char_length(clean_name) not between 1 and 120 then
    raise exception 'Enter a portfolio name between 1 and 120 characters' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text, 0));
  if exists (select 1 from public.tenant_accounts a where a.user_id = account_id) then
    raise exception 'A tenant account cannot create a manager portfolio' using errcode = '42501';
  end if;
  select m.portfolio_id into portfolio from public.portfolio_managers m
    where m.user_id = account_id order by m.portfolio_id limit 1;
  if portfolio is not null then return portfolio; end if;

  insert into public.portfolios (name) values (clean_name) returning id into portfolio;
  insert into public.portfolio_managers (portfolio_id, user_id) values (portfolio, account_id);
  return portfolio;
end
$$;

revoke all on function public.create_my_portfolio(text) from public, anon, authenticated;
grant execute on function public.create_my_portfolio(text) to authenticated;

commit;
