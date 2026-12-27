BEGIN;

CREATE TABLE IF NOT EXISTS public.school_teacher_subjects (
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    teacher_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    subject_id uuid NOT NULL REFERENCES public.school_subjects(id) ON DELETE CASCADE,
    assigned_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (school_id, teacher_id, subject_id)
);

CREATE TABLE IF NOT EXISTS public.class_schedule_period_teachers (
    schedule_period_id uuid NOT NULL
        REFERENCES public.class_schedule_periods(id) ON DELETE CASCADE,
    teacher_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    PRIMARY KEY (schedule_period_id, teacher_id)
);

CREATE INDEX IF NOT EXISTS class_schedule_period_teachers_teacher_idx
    ON public.class_schedule_period_teachers (teacher_id, schedule_period_id);

INSERT INTO public.class_schedule_period_teachers (schedule_period_id, teacher_id)
SELECT id, teacher_id
FROM public.class_schedule_periods
ON CONFLICT (schedule_period_id, teacher_id) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'class_timetable_requirements'
          AND column_name = 'teacher_id'
    ) THEN
        EXECUTE 'INSERT INTO public.class_members (class_id, user_id, role)
            SELECT class_id, teacher_id, ''teacher''
            FROM public.class_timetable_requirements
            ON CONFLICT (class_id, user_id) DO UPDATE SET role = ''teacher''';
        EXECUTE 'ALTER TABLE public.class_timetable_requirements DROP COLUMN teacher_id';
    END IF;
END;
$$;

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

    INSERT INTO public.class_schedule_period_teachers (schedule_period_id, teacher_id)
    SELECT schedule_period.id, teacher_ids.teacher_id::uuid
    FROM jsonb_array_elements(p_entries) AS items(entry)
    JOIN public.class_schedule_periods AS schedule_period
      ON schedule_period.timetable_id = target_timetable.id
     AND schedule_period.class_id = (entry->>'classId')::uuid
     AND schedule_period.time_period_id = (entry->>'timePeriodId')::uuid
    CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE
            WHEN jsonb_typeof(entry->'teacherIds') = 'array' THEN entry->'teacherIds'
            ELSE jsonb_build_array(entry->>'teacherId')
        END
    ) AS teacher_ids(teacher_id)
    ON CONFLICT (schedule_period_id, teacher_id) DO NOTHING;

    UPDATE public.school_timetables
    SET updated_at = now()
    WHERE id = target_timetable.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_class_schedule_teacher_availability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_schedule_period_id uuid;
BEGIN
    IF TG_TABLE_NAME = 'class_schedule_period_teachers' THEN
        target_schedule_period_id := NEW.schedule_period_id;
    ELSE
        target_schedule_period_id := NEW.id;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.class_schedule_period_teachers
        WHERE schedule_period_id = target_schedule_period_id
    ) THEN
        RAISE EXCEPTION 'Every scheduled class period must have at least one assigned teacher.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.class_schedule_periods AS target
        JOIN public.class_schedule_period_teachers AS target_teacher
          ON target_teacher.schedule_period_id = target.id
        JOIN public.class_schedule_periods AS other
          ON other.timetable_id = target.timetable_id
         AND other.time_period_id = target.time_period_id
         AND other.id <> target.id
         AND other.class_id <> target.class_id
        JOIN public.class_schedule_period_teachers AS other_teacher
          ON other_teacher.schedule_period_id = other.id
         AND other_teacher.teacher_id = target_teacher.teacher_id
        WHERE target.id = target_schedule_period_id
    ) THEN
        RAISE EXCEPTION 'A teacher cannot be scheduled for two classes at the same time.';
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS class_schedule_period_teacher_availability
    ON public.class_schedule_periods;
CREATE CONSTRAINT TRIGGER class_schedule_period_teacher_availability
    AFTER INSERT OR UPDATE ON public.class_schedule_periods
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.assert_class_schedule_teacher_availability();

DROP TRIGGER IF EXISTS class_schedule_period_teacher_membership_availability
    ON public.class_schedule_period_teachers;
CREATE CONSTRAINT TRIGGER class_schedule_period_teacher_membership_availability
    AFTER INSERT OR UPDATE ON public.class_schedule_period_teachers
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.assert_class_schedule_teacher_availability();

CREATE OR REPLACE FUNCTION public.replace_school_teacher_assignments(
    p_school_id uuid,
    p_teacher_id uuid,
    p_subject_ids uuid[],
    p_class_ids uuid[],
    p_updated_by uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.school_memberships
        WHERE school_id = p_school_id
          AND user_id = p_teacher_id
          AND role = 'teacher'
          AND status = 'active'
    ) THEN
        RAISE EXCEPTION 'Choose an active teacher from this school.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_subject_ids, ARRAY[]::uuid[])) AS requested(subject_id)
        LEFT JOIN public.school_subjects AS subject
          ON subject.id = requested.subject_id
         AND subject.school_id = p_school_id
        WHERE subject.id IS NULL
    ) THEN
        RAISE EXCEPTION 'A selected subject does not belong to this school.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_class_ids, ARRAY[]::uuid[])) AS requested(class_id)
        LEFT JOIN public.classes AS class_row
          ON class_row.id = requested.class_id
         AND class_row.school_id = p_school_id
        WHERE class_row.id IS NULL
    ) THEN
        RAISE EXCEPTION 'A selected class does not belong to this school.';
    END IF;

    DELETE FROM public.school_teacher_subjects
    WHERE school_id = p_school_id
      AND teacher_id = p_teacher_id;

    INSERT INTO public.school_teacher_subjects (school_id, teacher_id, subject_id, assigned_by)
    SELECT p_school_id, p_teacher_id, subject_id, p_updated_by
    FROM unnest(COALESCE(p_subject_ids, ARRAY[]::uuid[])) AS requested(subject_id)
    ON CONFLICT (school_id, teacher_id, subject_id) DO NOTHING;

    DELETE FROM public.class_members AS membership
    USING public.classes AS class_row
    WHERE membership.class_id = class_row.id
      AND class_row.school_id = p_school_id
      AND membership.user_id = p_teacher_id
      AND membership.role = 'teacher'
      AND NOT (class_row.id = ANY(COALESCE(p_class_ids, ARRAY[]::uuid[])));

    INSERT INTO public.class_members (class_id, user_id, role)
    SELECT class_id, p_teacher_id, 'teacher'
    FROM unnest(COALESCE(p_class_ids, ARRAY[]::uuid[])) AS requested(class_id)
    ON CONFLICT (class_id, user_id) DO UPDATE
    SET role = 'teacher';
END;
$$;

ALTER TABLE public.school_teacher_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_schedule_period_teachers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.school_teacher_subjects,
    public.class_schedule_period_teachers
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.school_teacher_subjects,
    public.class_schedule_period_teachers
TO service_role;

REVOKE ALL ON FUNCTION public.replace_school_timetable_draft(uuid, jsonb, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_school_timetable_draft(uuid, jsonb, uuid)
TO service_role;

REVOKE ALL ON FUNCTION public.assert_class_schedule_teacher_availability()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_class_schedule_teacher_availability()
TO service_role;

REVOKE ALL ON FUNCTION public.replace_school_teacher_assignments(uuid, uuid, uuid[], uuid[], uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_school_teacher_assignments(uuid, uuid, uuid[], uuid[], uuid)
TO service_role;

COMMIT;
