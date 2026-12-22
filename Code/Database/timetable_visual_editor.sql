BEGIN;

ALTER TABLE public.school_timetable_periods
    ADD COLUMN IF NOT EXISTS period_type text NOT NULL DEFAULT 'lesson';

ALTER TABLE public.school_timetable_periods
    ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'school_timetable_periods_period_type_check'
          AND conrelid = 'public.school_timetable_periods'::regclass
    ) THEN
        ALTER TABLE public.school_timetable_periods
            ADD CONSTRAINT school_timetable_periods_period_type_check
            CHECK (period_type IN ('lesson', 'break'));
    END IF;
END;
$$;

ALTER TABLE public.school_timetable_periods
    DROP CONSTRAINT IF EXISTS school_timetable_periods_school_id_day_of_week_period_order_key;

ALTER TABLE public.school_timetable_periods
    DROP CONSTRAINT IF EXISTS school_timetable_periods_school_id_day_of_week_starts_at_key;

CREATE UNIQUE INDEX IF NOT EXISTS school_timetable_periods_current_order_idx
    ON public.school_timetable_periods (school_id, day_of_week, period_order)
    WHERE is_current;

CREATE UNIQUE INDEX IF NOT EXISTS school_timetable_periods_current_start_idx
    ON public.school_timetable_periods (school_id, day_of_week, starts_at)
    WHERE is_current;

CREATE TABLE IF NOT EXISTS public.school_timetable_day_settings (
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    is_school_day boolean NOT NULL DEFAULT true,
    starts_at time NOT NULL DEFAULT '08:00',
    ends_at time NOT NULL DEFAULT '15:00',
    period_mode text NOT NULL DEFAULT 'manual'
        CHECK (period_mode IN ('duration', 'count', 'manual')),
    lesson_duration_minutes smallint NOT NULL DEFAULT 40
        CHECK (lesson_duration_minutes BETWEEN 5 AND 240),
    periods_per_day smallint NOT NULL DEFAULT 8
        CHECK (periods_per_day BETWEEN 1 AND 40),
    updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (school_id, day_of_week),
    CHECK (ends_at > starts_at)
);

ALTER TABLE public.school_timetable_day_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.school_timetable_day_settings
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.school_timetable_day_settings
TO service_role;

CREATE OR REPLACE FUNCTION public.replace_school_timetable_configuration(
    p_school_id uuid,
    p_day_settings jsonb,
    p_periods jsonb,
    p_updated_by uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF COALESCE(jsonb_typeof(p_day_settings), '') <> 'array'
        OR jsonb_array_length(p_day_settings) <> 7
        OR COALESCE(jsonb_typeof(p_periods), '') <> 'array'
        OR jsonb_array_length(p_periods) > 200 THEN
        RAISE EXCEPTION 'Provide settings for all seven days and no more than 200 timetable blocks.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_day_settings) AS item
        WHERE COALESCE((item->>'dayOfWeek')::integer, -1) NOT BETWEEN 0 AND 6
            OR COALESCE((item->>'isSchoolDay')::boolean, false)
                AND (item->>'endsAt')::time <= (item->>'startsAt')::time
            OR COALESCE(item->>'periodMode', '') NOT IN ('duration', 'count', 'manual')
            OR COALESCE((item->>'lessonDurationMinutes')::integer, 0) NOT BETWEEN 5 AND 240
            OR COALESCE((item->>'periodsPerDay')::integer, 0) NOT BETWEEN 1 AND 40
    ) THEN
        RAISE EXCEPTION 'A school day has invalid hours or period settings.';
    END IF;

    IF (
        SELECT COUNT(DISTINCT (item->>'dayOfWeek')::integer)
        FROM jsonb_array_elements(p_day_settings) AS item
    ) <> 7 THEN
        RAISE EXCEPTION 'School day settings must contain each weekday exactly once.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_periods) AS left_item
        JOIN jsonb_array_elements(p_periods) AS right_item
          ON (left_item->>'dayOfWeek')::integer = (right_item->>'dayOfWeek')::integer
         AND (left_item->>'periodOrder')::integer < (right_item->>'periodOrder')::integer
        WHERE (left_item->>'startsAt')::time < (right_item->>'endsAt')::time
          AND (left_item->>'endsAt')::time > (right_item->>'startsAt')::time
    ) THEN
        RAISE EXCEPTION 'Timetable blocks on the same day cannot overlap.';
    END IF;

    UPDATE public.school_timetable_periods
    SET is_current = false
    WHERE school_id = p_school_id
      AND is_current;

    INSERT INTO public.school_timetable_periods (
        school_id,
        label,
        day_of_week,
        period_order,
        starts_at,
        ends_at,
        active,
        period_type,
        is_current,
        created_by
    )
    SELECT
        p_school_id,
        item->>'label',
        (item->>'dayOfWeek')::smallint,
        (item->>'periodOrder')::smallint,
        (item->>'startsAt')::time,
        (item->>'endsAt')::time,
        CASE WHEN item->>'periodType' = 'break' THEN false
            ELSE COALESCE((item->>'active')::boolean, true)
        END,
        COALESCE(item->>'periodType', 'lesson'),
        true,
        p_updated_by
    FROM jsonb_array_elements(p_periods) AS item;

    INSERT INTO public.school_timetable_day_settings (
        school_id,
        day_of_week,
        is_school_day,
        starts_at,
        ends_at,
        period_mode,
        lesson_duration_minutes,
        periods_per_day,
        updated_by,
        updated_at
    )
    SELECT
        p_school_id,
        (item->>'dayOfWeek')::smallint,
        COALESCE((item->>'isSchoolDay')::boolean, false),
        (item->>'startsAt')::time,
        (item->>'endsAt')::time,
        item->>'periodMode',
        (item->>'lessonDurationMinutes')::smallint,
        (item->>'periodsPerDay')::smallint,
        p_updated_by,
        now()
    FROM jsonb_array_elements(p_day_settings) AS item
    ON CONFLICT (school_id, day_of_week) DO UPDATE SET
        is_school_day = EXCLUDED.is_school_day,
        starts_at = EXCLUDED.starts_at,
        ends_at = EXCLUDED.ends_at,
        period_mode = EXCLUDED.period_mode,
        lesson_duration_minutes = EXCLUDED.lesson_duration_minutes,
        periods_per_day = EXCLUDED.periods_per_day,
        updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_school_timetable_configuration(uuid, jsonb, jsonb, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.replace_school_timetable_configuration(uuid, jsonb, jsonb, uuid)
TO service_role;

COMMIT;
