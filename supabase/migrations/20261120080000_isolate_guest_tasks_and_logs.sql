-- Keep guest tasks and logs on the desktop and scope cloud records to signed-in users.
begin;
set local lock_timeout = '5s';

drop policy if exists tasks_anon on public.tasks;
drop policy if exists task_steps_anon on public.task_steps;
drop policy if exists action_logs_anon on public.action_logs;
revoke all privileges on table public.tasks, public.task_steps, public.action_logs from anon;

alter policy tasks_authenticated on public.tasks
  using (
    user_id is not null
    and (user_id = (select auth.uid()) or public.is_workspace_member(workspace_id, (select auth.uid())))
  )
  with check (
    user_id = (select auth.uid())
    and (workspace_id is null or public.is_workspace_member(workspace_id, (select auth.uid())))
  );

alter policy task_steps_authenticated on public.task_steps
  using (
    exists (
      select 1 from public.tasks
      where tasks.id = task_steps.task_id
        and tasks.user_id is not null
        and (tasks.user_id = (select auth.uid())
          or public.is_workspace_member(tasks.workspace_id, (select auth.uid())))
    )
  );

alter policy action_logs_authenticated on public.action_logs
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

commit;
