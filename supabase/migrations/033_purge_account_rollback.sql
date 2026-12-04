-- 033_purge_account_rollback.sql
-- Reverses 033_purge_account.sql (#795). NOT auto-applied. SplitIQ dev only,
-- and NEVER production: 033 never goes to production, so there is nothing to
-- drop there.
--
-- Order of operations: refuse unless the function is on this project, drop it
-- by its full signature with no CASCADE, check it is gone, reload the
-- PostgREST schema cache. 033 created no table, column, policy or row, so the
-- function is all there is to remove. It writes no rows.

begin;

do $$
begin
  if to_regprocedure('public.purge_account(uuid, text, boolean, boolean)') is null then
    raise exception '033 rollback: public.purge_account is not on this project; nothing to drop (dev only, never production)';
  end if;
end $$;

drop function public.purge_account(uuid, text, boolean, boolean);

do $$
begin
  if to_regprocedure('public.purge_account(uuid, text, boolean, boolean)') is not null then
    raise exception '033 rollback: purge_account is still there';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
