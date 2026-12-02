-- Teacher-authored multiple-choice quizzes and versioned student attempts.
-- The application accesses these tables through its server-side service role.

CREATE TABLE IF NOT EXISTS public.quizzes (
    id uuid PRIMARY KEY,
    class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
    grade_field text NOT NULL CHECK (char_length(grade_field) BETWEEN 1 AND 120),
    questions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(questions) = 'array'),
    open_at timestamptz,
    close_at timestamptz,
    show_grades boolean NOT NULL DEFAULT true,
    published boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (open_at IS NULL OR close_at IS NULL OR close_at > open_at)
);

CREATE INDEX IF NOT EXISTS quizzes_class_grade_idx
    ON public.quizzes (class_id, grade_field, published);

CREATE TABLE IF NOT EXISTS public.quiz_attempts (
    quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    version integer NOT NULL CHECK (version > 0),
    answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
    points_earned numeric NOT NULL CHECK (points_earned >= 0),
    points_possible numeric NOT NULL CHECK (points_possible > 0),
    score numeric NOT NULL CHECK (score >= 0 AND score <= 100),
    submitted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (quiz_id, student_id, version),
    CHECK (points_earned <= points_possible)
);

CREATE INDEX IF NOT EXISTS quiz_attempts_student_idx
    ON public.quiz_attempts (student_id, quiz_id, version);

ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;
