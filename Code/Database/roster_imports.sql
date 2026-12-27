BEGIN;

CREATE TABLE IF NOT EXISTS public.roster_imports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    uploaded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    filename text NOT NULL,
    status text NOT NULL DEFAULT 'preview',
    total_count integer NOT NULL DEFAULT 0,
    processed_count integer NOT NULL DEFAULT 0,
    accepted_count integer NOT NULL DEFAULT 0,
    rejected_count integer NOT NULL DEFAULT 0,
    duplicate_count integer NOT NULL DEFAULT 0,
    claim_count integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    CHECK (status IN ('preview', 'processing', 'completed', 'failed', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS public.roster_import_rows (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    import_id uuid NOT NULL REFERENCES public.roster_imports(id) ON DELETE CASCADE,
    row_number integer NOT NULL,
    raw_row jsonb NOT NULL DEFAULT '{}'::jsonb,
    normalized_row jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'pending',
    duplicate_decision text,
    errors jsonb NOT NULL DEFAULT '[]'::jsonb,
    claim_code_hash text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status IN ('pending', 'accepted', 'rejected', 'duplicate', 'imported')),
    CHECK (duplicate_decision IS NULL OR duplicate_decision IN ('skip', 'replace'))
);

CREATE UNIQUE INDEX IF NOT EXISTS roster_import_rows_claim_hash_idx
    ON public.roster_import_rows(claim_code_hash)
    WHERE claim_code_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.roster_claim_codes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    import_row_id uuid NOT NULL REFERENCES public.roster_import_rows(id) ON DELETE CASCADE,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    code_hash text NOT NULL UNIQUE,
    encrypted_code text,
    full_name text NOT NULL,
    email text NOT NULL,
    student_id text,
    form text,
    stream text,
    subjects text[] NOT NULL DEFAULT '{}',
    class_code text,
    class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    used_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.roster_claim_codes
    ADD COLUMN IF NOT EXISTS encrypted_code text;

ALTER TABLE public.roster_claim_codes
    ADD COLUMN IF NOT EXISTS class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL;

ALTER TABLE public.roster_imports
    ADD COLUMN IF NOT EXISTS total_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS processed_count integer NOT NULL DEFAULT 0;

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

CREATE INDEX IF NOT EXISTS roster_claim_codes_school_status_idx
    ON public.roster_claim_codes(school_id, used_at, expires_at);

CREATE INDEX IF NOT EXISTS roster_import_rows_import_status_idx
    ON public.roster_import_rows(import_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS roster_import_rows_import_number_idx
    ON public.roster_import_rows(import_id, row_number);

ALTER TABLE public.roster_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roster_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roster_claim_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.roster_imports FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.roster_import_rows FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.roster_claim_codes FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.roster_imports TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.roster_import_rows TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.roster_claim_codes TO service_role;

COMMIT;
