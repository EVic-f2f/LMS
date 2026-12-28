BEGIN;

CREATE TABLE IF NOT EXISTS public.school_timetable_periods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
    day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    period_order smallint NOT NULL CHECK (period_order > 0),
    starts_at time NOT NULL,
    ends_at time NOT NULL,
    active boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at),
    UNIQUE (school_id, day_of_week, period_order),
    UNIQUE (school_id, day_of_week, starts_at)
);

CREATE TABLE IF NOT EXISTS public.school_timetables (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
    created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS school_timetables_one_draft_per_year_idx
    ON public.school_timetables (school_id, academic_year_id)
    WHERE status = 'draft';

CREATE UNIQUE INDEX IF NOT EXISTS school_timetables_one_published_per_year_idx
    ON public.school_timetables (school_id, academic_year_id)
    WHERE status = 'published';

CREATE TABLE IF NOT EXISTS public.class_timetable_requirements (
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
    class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
    teacher_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    periods_per_week smallint NOT NULL CHECK (periods_per_week BETWEEN 1 AND 40),
    updated_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (academic_year_id, class_id)
);

CREATE TABLE IF NOT EXISTS public.class_schedule_periods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    timetable_id uuid NOT NULL REFERENCES public.school_timetables(id) ON DELETE CASCADE,
    class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
    teacher_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    time_period_id uuid NOT NULL REFERENCES public.school_timetable_periods(id) ON DELETE RESTRICT,
    created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (timetable_id, time_period_id, class_id),
    UNIQUE (timetable_id, time_period_id, teacher_id)
);

CREATE INDEX IF NOT EXISTS class_schedule_periods_timetable_class_idx
    ON public.class_schedule_periods (timetable_id, class_id);

CREATE OR REPLACE FUNCTION public.replace_school_timetable_draft(
    p_timetable_id uuid,
    p_entries jsonb,
    p_created_by uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_timetable public.school_timetables%ROWTYPE;
BEGIN
    SELECT *
    INTO target_timetable
    FROM public.school_timetables
    WHERE id = p_timetable_id
    FOR UPDATE;

    IF NOT FOUND OR target_timetable.status <> 'draft' THEN
        RAISE EXCEPTION 'A draft timetable is required for generating a schedule.';
    END IF;
    IF COALESCE(jsonb_typeof(p_entries), '') <> 'array' THEN
        RAISE EXCEPTION 'Timetable entries must be provided as an array.';
    END IF;

    DELETE FROM public.class_schedule_periods
    WHERE timetable_id = target_timetable.id;

    INSERT INTO public.class_schedule_periods (
        school_id, timetable_id, class_id, teacher_id, time_period_id, created_by
    )
    SELECT
        target_timetable.school_id,
        target_timetable.id,
        (entry->>'classId')::uuid,
        (entry->>'teacherId')::uuid,
        (entry->>'timePeriodId')::uuid,
        p_created_by
    FROM jsonb_array_elements(p_entries) AS items(entry);

    UPDATE public.school_timetables
    SET updated_at = now()
    WHERE id = target_timetable.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_school_timetable(p_timetable_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_timetable public.school_timetables%ROWTYPE;
BEGIN
    SELECT *
    INTO target_timetable
    FROM public.school_timetables
    WHERE id = p_timetable_id
    FOR UPDATE;

    IF NOT FOUND OR target_timetable.status <> 'draft' THEN
        RAISE EXCEPTION 'A draft timetable is required for publishing.';
    END IF;

    UPDATE public.school_timetables
    SET status = 'archived', updated_at = now()
    WHERE school_id = target_timetable.school_id
      AND academic_year_id = target_timetable.academic_year_id
      AND status = 'published';

    UPDATE public.school_timetables
    SET status = 'published', published_at = now(), updated_at = now()
    WHERE id = target_timetable.id
      AND status = 'draft';
END;
$$;

CREATE TABLE IF NOT EXISTS public.class_attendance_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    schedule_period_id uuid NOT NULL
        REFERENCES public.class_schedule_periods(id) ON DELETE RESTRICT,
    session_date date NOT NULL,
    created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (schedule_period_id, session_date)
);

CREATE INDEX IF NOT EXISTS class_attendance_sessions_date_idx
    ON public.class_attendance_sessions (session_date DESC, schedule_period_id);

CREATE TABLE IF NOT EXISTS public.class_attendance_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL
        REFERENCES public.class_attendance_sessions(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    status text CHECK (status IS NULL OR status IN ('present', 'absent', 'late', 'excused')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    updated_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (session_id, student_id)
);

CREATE INDEX IF NOT EXISTS class_attendance_records_student_idx
    ON public.class_attendance_records (student_id, session_id);

ALTER TABLE public.class_attendance_records
    ALTER COLUMN status DROP NOT NULL;

CREATE TABLE IF NOT EXISTS public.class_attendance_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL
        REFERENCES public.class_attendance_sessions(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    previous_status text CHECK (
        previous_status IS NULL OR previous_status IN ('present', 'absent', 'late', 'excused')
    ),
    new_status text CHECK (new_status IS NULL OR new_status IN ('present', 'absent', 'late', 'excused')),
    previous_note text NOT NULL DEFAULT '',
    new_note text NOT NULL DEFAULT '',
    changed_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS class_attendance_history_session_idx
    ON public.class_attendance_history (session_id, changed_at DESC);

ALTER TABLE public.class_attendance_history
    ALTER COLUMN new_status DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.log_class_attendance_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT'
        OR OLD.status IS DISTINCT FROM NEW.status
        OR OLD.note IS DISTINCT FROM NEW.note THEN
        INSERT INTO public.class_attendance_history (
            session_id,
            student_id,
            previous_status,
            new_status,
            previous_note,
            new_note,
            changed_by
        )
        VALUES (
            NEW.session_id,
            NEW.student_id,
            CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
            NEW.status,
            CASE WHEN TG_OP = 'INSERT' THEN '' ELSE OLD.note END,
            NEW.note,
            NEW.updated_by
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS class_attendance_change_audit ON public.class_attendance_records;
CREATE TRIGGER class_attendance_change_audit
    AFTER INSERT OR UPDATE ON public.class_attendance_records
    FOR EACH ROW
    EXECUTE FUNCTION public.log_class_attendance_change();

ALTER TABLE public.school_timetable_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_timetables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_timetable_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_schedule_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_attendance_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.school_timetable_periods,
    public.school_timetables,
    public.class_timetable_requirements,
    public.class_schedule_periods,
    public.class_attendance_sessions,
    public.class_attendance_records,
    public.class_attendance_history
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.school_timetable_periods,
    public.school_timetables,
    public.class_timetable_requirements,
    public.class_schedule_periods,
    public.class_attendance_sessions,
    public.class_attendance_records,
    public.class_attendance_history
TO service_role;

REVOKE ALL ON FUNCTION public.log_class_attendance_change()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.log_class_attendance_change()
TO service_role;

REVOKE ALL ON FUNCTION public.publish_school_timetable(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.publish_school_timetable(uuid)
TO service_role;

REVOKE ALL ON FUNCTION public.replace_school_timetable_draft(uuid, jsonb, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.replace_school_timetable_draft(uuid, jsonb, uuid)
TO service_role;

COMMIT;
