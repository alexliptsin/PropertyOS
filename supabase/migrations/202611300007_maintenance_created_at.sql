create or replace function private.preserve_maintenance_request_owner()
returns trigger language plpgsql set search_path = '' as $$
begin
  select jsonb_set(new.workspace, '{maintenance}', coalesce(jsonb_agg(
    case when previous.entry is null
      then current.entry || jsonb_build_object('createdAt', statement_timestamp())
      else (current.entry - 'createdAt') ||
        case when previous.entry ? 'createdAt'
          then jsonb_build_object('createdAt', previous.entry -> 'createdAt') else '{}'::jsonb end ||
        case when previous.entry ? 'requestedByTenant'
          then jsonb_build_object('requestedByTenant', previous.entry -> 'requestedByTenant') else '{}'::jsonb end
    end order by current.ordinality
  ), '[]'::jsonb)) into new.workspace
  from jsonb_array_elements(new.workspace -> 'maintenance') with ordinality as current(entry, ordinality)
  left join jsonb_array_elements(old.workspace -> 'maintenance') as previous(entry)
    on previous.entry ->> 'id' = current.entry ->> 'id';
  return new;
end;
$$;
