-- Only trusted function code may spend a request budget. Never store raw IPs or tokens.
create table public.edge_budgets (
  bucket text primary key check (length(bucket) = 64),
  window_start timestamptz not null,
  requests integer not null
);
alter table public.edge_budgets enable row level security;
revoke all on public.edge_budgets from public,anon,authenticated;
create index edge_budgets_expiry on public.edge_budgets(window_start);

create function public.consume_edge_budget(p_bucket text, p_limit integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  stamp timestamptz := date_trunc('minute',clock_timestamp());
  accepted integer;
begin
  if p_limit < 1 or p_limit > 5000 then raise invalid_parameter_value; end if;
  insert into public.edge_budgets as b values (p_bucket, stamp, 1)
    on conflict (bucket) do update set
      requests = case when b.window_start < stamp then 1 else b.requests+1 end,
      window_start = greatest(b.window_start,stamp)
    where b.window_start < stamp or b.requests < p_limit
    returning requests into accepted;
  if random() < 0.02 then
    delete from public.edge_budgets where bucket in
      (select bucket from public.edge_budgets where window_start < stamp - interval '10 minutes'
       limit 500 for update skip locked);
  end if;
  return accepted is not null;
end;
$$;
revoke all on function public.consume_edge_budget(text,integer) from public,anon,authenticated;
grant execute on function public.consume_edge_budget(text,integer) to service_role;

-- Privileges used by the verified Edge services on projects without default table grants.
grant select on public.studio_admins to service_role;
grant select,insert on public.creators to service_role;
