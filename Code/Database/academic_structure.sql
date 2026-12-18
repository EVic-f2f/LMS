BEGIN;

CREATE TABLE IF NOT EXISTS public.academic_years (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    starts_on date,
    ends_on date,
    active boolean NOT NULL DEFAULT true,
    is_current boolean NOT NULL DEFAULT false,
    is_archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, name)
);

CREATE UNIQUE INDEX IF NOT EXISTS academic_years_one_current_idx
    ON public.academic_years(school_id)
    WHERE is_current;

CREATE TABLE IF NOT EXISTS public.reporting_periods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
    name text NOT NULL,
    starts_on date,
    ends_on date,
    weight numeric(7,4),
    sequence integer NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (academic_year_id, name)
);

CREATE TABLE IF NOT EXISTS public.school_forms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    short_code text,
    grade_level text,
    maximum_students integer,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, name)
);

CREATE TABLE IF NOT EXISTS public.school_form_streams (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    form_id uuid NOT NULL REFERENCES public.school_forms(id) ON DELETE CASCADE,
    name text NOT NULL,
    short_code text,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (form_id, name)
);

CREATE TABLE IF NOT EXISTS public.school_subjects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    short_code text,
    description text,
    department text,
    academic_type text,
    active boolean NOT NULL DEFAULT true,
    form_eligibility jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, name)
);

CREATE TABLE IF NOT EXISTS public.school_subject_pools (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    description text,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, name)
);

CREATE TABLE IF NOT EXISTS public.school_subject_pool_members (
    pool_id uuid NOT NULL REFERENCES public.school_subject_pools(id) ON DELETE CASCADE,
    subject_id uuid NOT NULL REFERENCES public.school_subjects(id) ON DELETE CASCADE,
    PRIMARY KEY (pool_id, subject_id)
);

CREATE TABLE IF NOT EXISTS public.school_form_subject_pools (
    form_id uuid NOT NULL REFERENCES public.school_forms(id) ON DELETE CASCADE,
    pool_id uuid NOT NULL REFERENCES public.school_subject_pools(id) ON DELETE CASCADE,
    PRIMARY KEY (form_id, pool_id)
);

CREATE TABLE IF NOT EXISTS public.school_grade_buckets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    short_code text,
    weight numeric(7,4) NOT NULL DEFAULT 0,
    sequence integer NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, name)
);

CREATE TABLE IF NOT EXISTS public.school_grade_weight_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    scope_type text NOT NULL,
    reporting_period_id uuid REFERENCES public.reporting_periods(id) ON DELETE CASCADE,
    form_id uuid REFERENCES public.school_forms(id) ON DELETE CASCADE,
    subject_id uuid REFERENCES public.school_subjects(id) ON DELETE CASCADE,
    buckets jsonb NOT NULL DEFAULT '[]'::jsonb,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (scope_type IN ('school', 'period', 'form', 'subject', 'form_subject'))
);

ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reporting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_form_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_subject_pools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_subject_pool_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_form_subject_pools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_grade_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_grade_weight_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.academic_years,
    public.reporting_periods,
    public.school_forms,
    public.school_form_streams,
    public.school_subjects,
    public.school_subject_pools,
    public.school_subject_pool_members,
    public.school_form_subject_pools,
    public.school_grade_buckets,
    public.school_grade_weight_rules
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.academic_years,
    public.reporting_periods,
    public.school_forms,
    public.school_form_streams,
    public.school_subjects,
    public.school_subject_pools,
    public.school_subject_pool_members,
    public.school_form_subject_pools,
    public.school_grade_buckets,
    public.school_grade_weight_rules
TO service_role;

COMMIT;
