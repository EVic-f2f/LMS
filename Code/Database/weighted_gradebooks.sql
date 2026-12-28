BEGIN;

CREATE TABLE IF NOT EXISTS public.school_grade_settings (
    school_id uuid PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
    coursework_name text NOT NULL DEFAULT 'Coursework',
    coursework_weight numeric(7,4) NOT NULL DEFAULT 40 CHECK (coursework_weight >= 0),
    exam_name text NOT NULL DEFAULT 'Exam',
    exam_weight numeric(7,4) NOT NULL DEFAULT 60 CHECK (exam_weight >= 0),
    rounding_places integer NOT NULL DEFAULT 1 CHECK (rounding_places BETWEEN 0 AND 4),
    numeric_scale numeric(7,4) NOT NULL DEFAULT 100 CHECK (numeric_scale > 0),
    weight_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
    report_fields jsonb NOT NULL DEFAULT '["subject_total","coursework_average","exam_result","term_average","overall_average","letter_grade","rank","teacher_comment","printable_report"]'::jsonb,
    letter_scale jsonb NOT NULL DEFAULT '[{"grade":"A","minimum":80},{"grade":"B","minimum":65},{"grade":"C","minimum":50},{"grade":"D","minimum":40},{"grade":"F","minimum":0}]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (coursework_weight + exam_weight = 100)
);

ALTER TABLE public.school_grade_settings
    ADD COLUMN IF NOT EXISTS weight_rules jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.class_grade_settings (
    class_id uuid PRIMARY KEY REFERENCES public.classes(id) ON DELETE CASCADE,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    weight_rule_id text,
    coursework_name text,
    coursework_weight numeric(7,4),
    exam_name text,
    exam_weight numeric(7,4),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (
        coursework_weight IS NULL
        OR exam_weight IS NULL
        OR coursework_weight + exam_weight = 100
    )
);

ALTER TABLE public.class_grade_settings
    ADD COLUMN IF NOT EXISTS weight_rule_id text;

CREATE TABLE IF NOT EXISTS public.grade_assessment_buckets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    class_id uuid REFERENCES public.classes(id) ON DELETE CASCADE,
    name text NOT NULL,
    bucket_type text NOT NULL CHECK (bucket_type IN ('coursework','exam','custom')),
    weight numeric(7,4) NOT NULL CHECK (weight >= 0),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS grade_assessment_buckets_unique_name
    ON public.grade_assessment_buckets(school_id, class_id, lower(name))
    WHERE class_id IS NOT NULL;

ALTER TABLE public.classwork
    ADD COLUMN IF NOT EXISTS grade_bucket_name text;

CREATE TABLE IF NOT EXISTS public.report_card_snapshots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
    reporting_period_id uuid REFERENCES public.reporting_periods(id) ON DELETE SET NULL,
    student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    subject_name text,
    coursework_average numeric(7,4),
    exam_result numeric(7,4),
    subject_total numeric(7,4),
    term_average numeric(7,4),
    overall_average numeric(7,4),
    letter_grade text,
    class_rank integer,
    teacher_comment text,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.school_grade_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_grade_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grade_assessment_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_card_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.school_grade_settings,
    public.class_grade_settings,
    public.grade_assessment_buckets,
    public.report_card_snapshots
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.school_grade_settings,
    public.class_grade_settings,
    public.grade_assessment_buckets,
    public.report_card_snapshots
TO service_role;

COMMIT;
