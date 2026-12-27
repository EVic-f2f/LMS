BEGIN;

ALTER TABLE public.roster_imports
    ADD COLUMN IF NOT EXISTS total_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS processed_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.roster_claim_codes
    ADD COLUMN IF NOT EXISTS class_id uuid
        REFERENCES public.classes(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.roster_student_assignments (
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    student_id text,
    form text,
    stream text,
    subjects text[] NOT NULL DEFAULT '{}',
    class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (school_id, user_id)
);

ALTER TABLE public.roster_student_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.roster_student_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.roster_student_assignments TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS roster_import_rows_import_number_idx
    ON public.roster_import_rows(import_id, row_number);

COMMIT;
