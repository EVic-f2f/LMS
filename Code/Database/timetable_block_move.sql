BEGIN;

ALTER TABLE public.class_timetable_requirements
    ADD COLUMN IF NOT EXISTS max_periods_per_day smallint NOT NULL DEFAULT 3;

DO $$
DECLARE
    unique_constraint record;
BEGIN
    FOR unique_constraint IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.class_schedule_periods'::regclass
          AND contype = 'u'
          AND (
              pg_get_constraintdef(oid) LIKE 'UNIQUE (timetable_id, time_period_id, class_id)%'
              OR pg_get_constraintdef(oid) LIKE 'UNIQUE (timetable_id, time_period_id, teacher_id)%'
          )
    LOOP
        EXECUTE format(
            'ALTER TABLE public.class_schedule_periods DROP CONSTRAINT %I',
            unique_constraint.conname
        );
    END LOOP;
END;
$$;

ALTER TABLE public.class_schedule_periods
    ADD CONSTRAINT class_schedule_periods_timetable_period_class_unique
        UNIQUE (timetable_id, time_period_id, class_id)
        DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT class_schedule_periods_timetable_period_teacher_unique
        UNIQUE (timetable_id, time_period_id, teacher_id)
        DEFERRABLE INITIALLY DEFERRED;

CREATE OR REPLACE FUNCTION public.move_school_timetable_class_block(
    p_timetable_id uuid,
    p_entry_ids uuid[],
    p_target_period_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_timetable public.school_timetables%ROWTYPE;
    entry_count integer;
    source_day smallint;
    source_start_order smallint;
    source_end_order smallint;
    source_is_contiguous boolean;
    target_day smallint;
    target_start_order smallint;
    target_is_contiguous boolean;
    target_count integer;
    class_count integer;
    teacher_count integer;
    target_class_id uuid;
    target_teacher_id uuid;
    max_periods_per_day integer;
BEGIN
    IF p_entry_ids IS NULL OR cardinality(p_entry_ids) < 1 OR cardinality(p_entry_ids) > 40
        OR cardinality(p_entry_ids) <> (
            SELECT COUNT(DISTINCT ids.entry_id)
            FROM unnest(p_entry_ids) AS ids(entry_id)
        ) THEN
        RAISE EXCEPTION 'Choose a valid class block to move.';
    END IF;

    SELECT *
    INTO target_timetable
    FROM public.school_timetables
    WHERE id = p_timetable_id
    FOR UPDATE;

    IF NOT FOUND OR target_timetable.status <> 'draft' THEN
        RAISE EXCEPTION 'Only a draft timetable can be edited.';
    END IF;

    SELECT COUNT(*), COUNT(DISTINCT class_id), COUNT(DISTINCT teacher_id)
    INTO entry_count, class_count, teacher_count
    FROM public.class_schedule_periods
    WHERE timetable_id = p_timetable_id
      AND id = ANY(p_entry_ids);

    IF entry_count <> cardinality(p_entry_ids) OR class_count <> 1 OR teacher_count <> 1 THEN
        RAISE EXCEPTION 'The selected class block is no longer available. Reload the timetable.';
    END IF;

    SELECT class_id, teacher_id
    INTO target_class_id, target_teacher_id
    FROM public.class_schedule_periods
    WHERE timetable_id = p_timetable_id
      AND id = ANY(p_entry_ids)
    LIMIT 1;

    WITH source_periods AS (
        SELECT period.day_of_week,
               period.period_order,
               period.starts_at,
               period.ends_at,
               period.active,
               period.is_current,
               period.period_type,
               row_number() OVER (ORDER BY period.period_order) AS row_number,
               lag(period.ends_at) OVER (ORDER BY period.period_order) AS previous_end,
               min(period.period_order) OVER () AS first_order,
               min(period.day_of_week) OVER () AS first_day
        FROM public.class_schedule_periods AS entry
        JOIN public.school_timetable_periods AS period
          ON period.id = entry.time_period_id
        WHERE entry.timetable_id = p_timetable_id
          AND entry.id = ANY(p_entry_ids)
    )
    SELECT min(day_of_week),
           min(period_order),
           max(period_order),
           bool_and(
               day_of_week = first_day
               AND period_order = first_order + row_number - 1
               AND (row_number = 1 OR starts_at = previous_end)
               AND active
               AND is_current
               AND period_type = 'lesson'
           )
    INTO source_day, source_start_order, source_end_order, source_is_contiguous
    FROM source_periods;

    IF NOT COALESCE(source_is_contiguous, false)
        OR source_end_order - source_start_order + 1 <> entry_count THEN
        RAISE EXCEPTION 'The selected class periods are no longer one consecutive session.';
    END IF;

    SELECT day_of_week, period_order
    INTO target_day, target_start_order
    FROM public.school_timetable_periods
    WHERE id = p_target_period_id
      AND school_id = target_timetable.school_id
      AND active
      AND is_current
      AND period_type = 'lesson';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Choose an active lesson period in the current school schedule.';
    END IF;

    WITH target_periods AS (
        SELECT day_of_week,
               period_order,
               starts_at,
               ends_at,
               active,
               is_current,
               period_type,
               row_number() OVER (ORDER BY period_order) AS row_number,
               lag(ends_at) OVER (ORDER BY period_order) AS previous_end
        FROM (
            SELECT day_of_week, period_order, starts_at, ends_at, active, is_current, period_type
            FROM public.school_timetable_periods
            WHERE school_id = target_timetable.school_id
              AND day_of_week = target_day
              AND period_order >= target_start_order
            ORDER BY period_order
            LIMIT entry_count
        ) AS selected_periods
    )
    SELECT COUNT(*),
           bool_and(
               period_order = target_start_order + row_number - 1
               AND (row_number = 1 OR starts_at = previous_end)
               AND active
               AND is_current
               AND period_type = 'lesson'
           )
    INTO target_count, target_is_contiguous
    FROM target_periods;

    IF target_count <> entry_count OR NOT COALESCE(target_is_contiguous, false) THEN
        RAISE EXCEPTION 'There is not enough consecutive lesson time at that drop location.';
    END IF;

    SELECT COALESCE(max_periods_per_day, 3)
    INTO max_periods_per_day
    FROM public.class_timetable_requirements
    WHERE school_id = target_timetable.school_id
      AND academic_year_id = target_timetable.academic_year_id
      AND class_id = target_class_id;
    max_periods_per_day := COALESCE(max_periods_per_day, 3);

    IF (
        SELECT COUNT(*)
        FROM public.class_schedule_periods AS entry
        JOIN public.school_timetable_periods AS period
          ON period.id = entry.time_period_id
        WHERE entry.timetable_id = p_timetable_id
          AND entry.class_id = target_class_id
          AND period.day_of_week = target_day
          AND entry.id <> ALL(p_entry_ids)
    ) + entry_count > max_periods_per_day THEN
        RAISE EXCEPTION 'That move would exceed the class daily period limit.';
    END IF;

    IF EXISTS (
        WITH target_periods AS (
            SELECT id
            FROM public.school_timetable_periods
            WHERE school_id = target_timetable.school_id
              AND day_of_week = target_day
              AND period_order BETWEEN target_start_order AND target_start_order + entry_count - 1
        )
        SELECT 1
        FROM public.class_schedule_periods AS other_entry
        JOIN target_periods AS target_period
          ON target_period.id = other_entry.time_period_id
        WHERE other_entry.timetable_id = p_timetable_id
          AND other_entry.id <> ALL(p_entry_ids)
          AND (
              other_entry.class_id = target_class_id
              OR other_entry.teacher_id = target_teacher_id
              OR EXISTS (
                  SELECT 1
                  FROM public.class_members AS target_member
                  JOIN public.class_members AS other_member
                    ON other_member.user_id = target_member.user_id
                   AND other_member.role = 'student'
                  WHERE target_member.class_id = target_class_id
                    AND target_member.role = 'student'
                    AND other_member.class_id = other_entry.class_id
              )
          )
    ) THEN
        RAISE EXCEPTION 'That time conflicts with the class, teacher, or students in this class.';
    END IF;

    WITH source_periods AS (
        SELECT entry.id,
               row_number() OVER (ORDER BY period.period_order) AS row_number
        FROM public.class_schedule_periods AS entry
        JOIN public.school_timetable_periods AS period
          ON period.id = entry.time_period_id
        WHERE entry.timetable_id = p_timetable_id
          AND entry.id = ANY(p_entry_ids)
    ),
    target_periods AS (
        SELECT id,
               row_number() OVER (ORDER BY period_order) AS row_number
        FROM public.school_timetable_periods
        WHERE school_id = target_timetable.school_id
          AND day_of_week = target_day
          AND period_order BETWEEN target_start_order AND target_start_order + entry_count - 1
    )
    UPDATE public.class_schedule_periods AS entry
    SET time_period_id = target_period.id
    FROM source_periods AS source_period
    JOIN target_periods AS target_period USING (row_number)
    WHERE entry.id = source_period.id
      AND entry.timetable_id = p_timetable_id;

    UPDATE public.school_timetables
    SET updated_at = now()
    WHERE id = p_timetable_id;
END;
$$;

REVOKE ALL ON FUNCTION public.move_school_timetable_class_block(uuid, uuid[], uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.move_school_timetable_class_block(uuid, uuid[], uuid)
TO service_role;

COMMIT;
