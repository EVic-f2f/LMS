BEGIN;

ALTER TABLE public.roster_imports
    ADD COLUMN IF NOT EXISTS creation_mode text NOT NULL DEFAULT 'claim';

ALTER TABLE public.roster_imports
    DROP CONSTRAINT IF EXISTS roster_imports_creation_mode_check;

ALTER TABLE public.roster_imports
    ADD CONSTRAINT roster_imports_creation_mode_check
    CHECK (creation_mode IN ('claim', 'direct'));

ALTER TABLE public.roster_claim_codes
    ADD COLUMN IF NOT EXISTS setup_required boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.complete_direct_account_setup(
    p_email text,
    p_code_hash text,
    p_password_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    setup_claim public.roster_claim_codes%ROWTYPE;
    setup_user_id uuid;
BEGIN
    SELECT *
    INTO setup_claim
    FROM public.roster_claim_codes
    WHERE lower(email) = lower(p_email)
      AND code_hash = p_code_hash
      AND setup_required = true
      AND used_at IS NULL
      AND expires_at > now()
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    SELECT id
    INTO setup_user_id
    FROM public.users
    WHERE lower(email) = lower(p_email)
    FOR UPDATE;

    IF NOT FOUND OR NOT EXISTS (
        SELECT 1
        FROM public.school_memberships
        WHERE user_id = setup_user_id
          AND school_id = setup_claim.school_id
          AND role = setup_claim.account_role
          AND status = 'active'
    ) THEN
        RETURN false;
    END IF;

    UPDATE public.users
    SET "passwordHash" = p_password_hash,
        auth_version = COALESCE(auth_version, 0) + 1
    WHERE id = setup_user_id;

    UPDATE public.roster_claim_codes
    SET used_at = now(),
        used_by = setup_user_id
    WHERE id = setup_claim.id;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_direct_account_setup(text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_direct_account_setup(text, text, text)
TO service_role;

COMMIT;
