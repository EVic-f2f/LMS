BEGIN;

ALTER TABLE public.roster_imports
    ADD COLUMN IF NOT EXISTS import_type text NOT NULL DEFAULT 'student';

ALTER TABLE public.roster_imports
    DROP CONSTRAINT IF EXISTS roster_imports_import_type_check;

ALTER TABLE public.roster_imports
    ADD CONSTRAINT roster_imports_import_type_check
    CHECK (import_type IN ('student', 'teacher'));

ALTER TABLE public.roster_claim_codes
    ADD COLUMN IF NOT EXISTS account_role text NOT NULL DEFAULT 'student';

ALTER TABLE public.roster_claim_codes
    DROP CONSTRAINT IF EXISTS roster_claim_codes_account_role_check;

ALTER TABLE public.roster_claim_codes
    ADD CONSTRAINT roster_claim_codes_account_role_check
    CHECK (account_role IN ('student', 'teacher'));

CREATE INDEX IF NOT EXISTS roster_claim_codes_role_status_idx
    ON public.roster_claim_codes(school_id, account_role, used_at, expires_at);

CREATE OR REPLACE FUNCTION public.claim_teacher_roster_invitation(
    p_claim_id uuid,
    p_school_id uuid,
    p_user_id uuid,
    p_email text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    claim_row public.roster_claim_codes%ROWTYPE;
    claimant public.users%ROWTYPE;
    membership_role text;
    account_status text;
BEGIN
    SELECT *
    INTO claim_row
    FROM public.roster_claim_codes
    WHERE id = p_claim_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'This teacher invitation is invalid, expired, or already used.';
    END IF;
    IF claim_row.school_id <> p_school_id
        OR claim_row.account_role <> 'teacher'
        OR lower(claim_row.email) <> lower(p_email)
        OR claim_row.used_at IS NOT NULL
        OR claim_row.expires_at <= now() THEN
        RAISE EXCEPTION 'This teacher invitation is invalid, expired, or already used.';
    END IF;

    SELECT *
    INTO claimant
    FROM public.users
    WHERE id = p_user_id
      AND lower(email) = lower(p_email)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The signed-in account does not match this teacher invitation.';
    END IF;

    IF lower(claimant.status) IN ('administrator', 'admin', 'school administrator', 'school admin', 'sa') THEN
        account_status := claimant.status;
    ELSE
        account_status := 'Teacher';
    END IF;

    UPDATE public.users
    SET status = account_status,
        school_id = COALESCE(school_id, claim_row.school_id)
    WHERE id = claimant.id;

    membership_role := CASE
        WHEN lower(account_status) IN ('administrator', 'admin') THEN 'administrator'
        WHEN lower(account_status) IN ('school administrator', 'school admin', 'sa') THEN 'school_admin'
        ELSE 'teacher'
    END;

    INSERT INTO public.school_memberships AS current_membership (user_id, school_id, role, status)
    VALUES (claimant.id, claim_row.school_id, membership_role, 'active')
    ON CONFLICT (user_id, school_id) DO UPDATE
    SET role = CASE
            WHEN current_membership.role IN ('administrator', 'school_admin')
                THEN current_membership.role
            ELSE EXCLUDED.role
        END,
        status = 'active';

    UPDATE public.roster_claim_codes
    SET used_at = now(), used_by = claimant.id
    WHERE id = claim_row.id;

    RETURN account_status;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_teacher_roster_invitation(uuid, uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_teacher_roster_invitation(uuid, uuid, uuid, text)
TO service_role;

COMMIT;
