BEGIN;

ALTER TABLE public.school_timetable_day_settings
    ALTER COLUMN lesson_duration_minutes SET DEFAULT 30;

ALTER TABLE public.school_timetable_periods
    DROP CONSTRAINT IF EXISTS school_timetable_periods_period_type_check;

ALTER TABLE public.school_timetable_periods
    ADD CONSTRAINT school_timetable_periods_period_type_check
    CHECK (period_type IN ('lesson', 'break', 'activity'));

ALTER TABLE public.class_timetable_requirements
    ADD COLUMN IF NOT EXISTS max_periods_per_day smallint NOT NULL DEFAULT 3;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'class_timetable_requirements_max_periods_per_day_check'
          AND conrelid = 'public.class_timetable_requirements'::regclass
    ) THEN
        ALTER TABLE public.class_timetable_requirements
            ADD CONSTRAINT class_timetable_requirements_max_periods_per_day_check
            CHECK (max_periods_per_day BETWEEN 1 AND 40);
    END IF;
END;
$$;

COMMIT;
