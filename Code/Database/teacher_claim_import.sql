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
    claimant_id uuid;
    membership_role text;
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

    SELECT id
    INTO claimant_id
    FROM public.users
    WHERE id = p_user_id
      AND lower(email) = lower(p_email)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The signed-in account does not match this teacher invitation.';
    END IF;

    INSERT INTO public.school_memberships AS current_membership (user_id, school_id, role, status)
    VALUES (claimant_id, claim_row.school_id, 'teacher', 'active')
    ON CONFLICT (user_id, school_id) DO UPDATE
    SET role = CASE
            WHEN current_membership.status = 'active'
                AND current_membership.role IN ('administrator', 'school_admin')
                THEN current_membership.role
            ELSE 'teacher'
        END,
        status = 'active'
    RETURNING role INTO membership_role;

    UPDATE public.roster_claim_codes
    SET used_at = now(), used_by = claimant_id
    WHERE id = claim_row.id;

    RETURN membership_role;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_teacher_roster_invitation(uuid, uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_teacher_roster_invitation(uuid, uuid, uuid, text)
TO service_role;

COMMIT;
