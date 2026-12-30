BEGIN;

ALTER TABLE public.roster_student_assignments
    ADD COLUMN IF NOT EXISTS preferred_name text,
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
    ADD COLUMN IF NOT EXISTS privacy_accepted_at timestamptz;

COMMIT;
