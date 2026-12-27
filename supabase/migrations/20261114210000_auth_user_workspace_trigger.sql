-- ==============================================================================
-- Migration: 20261114210000_auth_user_workspace_trigger.sql
-- Description: Enhances public.handle_new_user() trigger function to automatically
--              create a default workspace and workspace_members record upon signup.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workspace_id uuid;
  v_workspace_name text;
  v_base_slug text;
  v_slug text;
BEGIN
  -- 1. Insert Profile
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''),
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', '')
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = CASE WHEN profiles.full_name IS NULL OR profiles.full_name = '' THEN EXCLUDED.full_name ELSE profiles.full_name END;

  -- 2. Insert User Settings
  INSERT INTO public.user_settings (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  -- 3. Automatically Create Default Workspace if user has none
  IF NOT EXISTS (SELECT 1 FROM public.workspaces WHERE owner_id = NEW.id) THEN
    v_workspace_name := COALESCE(NEW.raw_user_meta_data->>'workspace_name', 'Personal Workspace');
    v_base_slug := lower(regexp_replace(v_workspace_name, '[^a-zA-Z0-9]+', '-', 'g'));
    v_base_slug := trim(both '-' from v_base_slug);
    IF v_base_slug = '' THEN
      v_base_slug := 'workspace';
    END IF;
    v_slug := v_base_slug || '-' || substr(replace(NEW.id::text, '-', ''), 1, 8);

    INSERT INTO public.workspaces (name, slug, owner_id, plan)
    VALUES (v_workspace_name, v_slug, NEW.id, 'starter')
    RETURNING id INTO v_workspace_id;

    -- 4. Add owner membership
    INSERT INTO public.workspace_members (workspace_id, user_id, role)
    VALUES (v_workspace_id, NEW.id, 'owner')
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Prevent unhandled errors in trigger from aborting user registration
  RAISE WARNING 'handle_new_user exception for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

