begin;

create schema if not exists susi_private;
revoke all on schema susi_private from public;

create or replace function susi_private.passes_account_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal' = 'aal2', false)
    or not exists (
      select 1
      from auth.mfa_factors
      where user_id = (select auth.uid()) and status = 'verified'
    );
$$;

revoke all on function susi_private.passes_account_mfa() from public;
grant execute on function susi_private.passes_account_mfa() to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles', 'workspaces', 'workspace_members', 'user_settings', 'conversations',
    'messages', 'tasks', 'task_steps', 'provider_connections', 'action_logs',
    'agents', 'agent_runs', 'agent_messages', 'agent_memory', 'agent_events'
  ] loop
    execute format('drop policy if exists susi_requires_account_mfa on public.%I', table_name);
    execute format(
      'create policy susi_requires_account_mfa on public.%I as restrictive for all to authenticated
       using ((select susi_private.passes_account_mfa()))
       with check ((select susi_private.passes_account_mfa()))',
      table_name
    );
  end loop;
end;
$$;

commit;
