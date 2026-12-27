CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;

CREATE TABLE public.account_provider_vault (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_id uuid NOT NULL UNIQUE REFERENCES vault.secrets(id),
  revision uuid NOT NULL
);

ALTER TABLE public.account_provider_vault ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_provider_vault FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.read_provider_connections(p_owner uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_owner OR NOT susi_private.passes_account_mfa() THEN
    RAISE EXCEPTION 'Account mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object('revision', p.revision::text, 'connections', s.decrypted_secret::jsonb)
  INTO v_result
  FROM public.account_provider_vault p JOIN vault.decrypted_secrets s ON s.id = p.secret_id
  WHERE p.owner_id = auth.uid();

  RETURN coalesce(v_result, '{"revision":"","connections":[]}'::jsonb);
END;
$$;

CREATE FUNCTION public.write_provider_connections(p_owner uuid, p_revision text, p_connections jsonb)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_secret uuid;
  v_current uuid;
  v_next uuid := gen_random_uuid();
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_owner OR NOT susi_private.passes_account_mfa() THEN
    RAISE EXCEPTION 'Account mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_connections IS NULL OR jsonb_typeof(p_connections) <> 'array'
      OR octet_length(p_connections::text) > 65536 THEN
    RAISE EXCEPTION 'Invalid provider connections' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_connections) > 10 THEN
    RAISE EXCEPTION 'Too many provider connections' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('susi-provider:' || p_owner::text, 0));
  SELECT p.secret_id, p.revision INTO v_secret, v_current
  FROM public.account_provider_vault p WHERE p.owner_id = p_owner;
  IF p_revision IS DISTINCT FROM coalesce(v_current::text, '') THEN
    RAISE EXCEPTION 'Provider settings changed elsewhere' USING ERRCODE = '40001';
  END IF;

  IF v_secret IS NULL THEN
    v_secret := vault.create_secret(p_connections::text);
    INSERT INTO public.account_provider_vault(owner_id, secret_id, revision)
    VALUES (p_owner, v_secret, v_next);
  ELSE
    PERFORM vault.update_secret(v_secret, p_connections::text);
    UPDATE public.account_provider_vault SET revision = v_next WHERE owner_id = p_owner;
  END IF;
  RETURN v_next::text;
END;
$$;

CREATE FUNCTION public.remove_account_provider_secret()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM vault.secrets WHERE id = OLD.secret_id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER account_provider_secret_cleanup
AFTER DELETE ON public.account_provider_vault
FOR EACH ROW EXECUTE FUNCTION public.remove_account_provider_secret();

REVOKE EXECUTE ON FUNCTION public.read_provider_connections(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.write_provider_connections(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.remove_account_provider_secret() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_provider_connections(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.write_provider_connections(uuid, text, jsonb) TO authenticated;
