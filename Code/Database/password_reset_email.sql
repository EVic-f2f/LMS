BEGIN;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS auth_version integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_created_idx
    ON public.password_reset_tokens(user_id, created_at DESC);

ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.password_reset_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.password_reset_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.complete_password_reset(
    p_token_hash text,
    p_password_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    reset_user_id uuid;
BEGIN
    SELECT user_id
    INTO reset_user_id
    FROM public.password_reset_tokens
    WHERE token_hash = p_token_hash
      AND used_at IS NULL
      AND expires_at > now()
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    UPDATE public.users
    SET "passwordHash" = p_password_hash,
        auth_version = COALESCE(auth_version, 0) + 1
    WHERE id = reset_user_id;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    UPDATE public.password_reset_tokens
    SET used_at = now()
    WHERE token_hash = p_token_hash;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_password_reset(text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_password_reset(text, text)
TO service_role;

COMMIT;
