CREATE FUNCTION susi_private.register_workspace_agents(workspace uuid)
RETURNS void
LANGUAGE sql SET search_path = ''
AS $$
  INSERT INTO public.agents (id, workspace_id, name, role, status, color, metadata)
  SELECT workspace::text || ':' || agent.id, workspace, agent.name, agent.role,
    'idle', agent.color, jsonb_build_object('agent_id', agent.id)
  FROM (VALUES
    ('susi', 'SUSI', 'Manager & Orchestrator', '#3B82F6'),
    ('spy', 'SPY', 'Research & Intelligence', '#F59E0B'),
    ('euro', 'EURO', 'Analysis & Insights', '#10B981'),
    ('lex', 'LEX', 'Implementation & Execution', '#8B5CF6')
  ) AS agent(id, name, role, color)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.agents existing
    WHERE existing.workspace_id = workspace AND lower(existing.name) = lower(agent.name)
  )
  ON CONFLICT (id) DO NOTHING;
$$;

CREATE FUNCTION susi_private.register_agents_after_workspace()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM susi_private.register_workspace_agents(NEW.id);
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION susi_private.register_workspace_agents(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION susi_private.register_agents_after_workspace() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER register_workspace_agents
AFTER INSERT ON public.workspaces
FOR EACH ROW EXECUTE FUNCTION susi_private.register_agents_after_workspace();

DO $$
DECLARE
  workspace_id uuid;
BEGIN
  FOR workspace_id IN SELECT id FROM public.workspaces LOOP
    PERFORM susi_private.register_workspace_agents(workspace_id);
  END LOOP;
END;
$$;
