-- Hosted operations only. Run as the project database operator.
-- Reapplying under the same owner updates the named job in place.
begin;
create extension if not exists pg_cron;

select cron.schedule(
  'sushify-catalog-health',
  '42 1,7,13,19 * * *',
  $probe$
    select 1 as database_ok,
           exists (select 1 from public.catalog_songs where state = 'published') as has_release;
  $probe$
);
commit;
