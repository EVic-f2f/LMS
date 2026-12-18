BEGIN;

ALTER TABLE public.academic_years
    DROP CONSTRAINT IF EXISTS academic_years_calendar_template_check;

ALTER TABLE public.academic_years
    ADD CONSTRAINT academic_years_calendar_template_check
    CHECK (
        calendar_template IS NULL
        OR char_length(btrim(calendar_template)) BETWEEN 1 AND 100
    );

COMMIT;
