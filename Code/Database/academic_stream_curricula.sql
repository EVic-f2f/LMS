BEGIN;

-- Additive academic-stream/curriculum support. Run once after reviewing the target schema.
-- Existing class rows remain valid and continue to own their existing workspace data.

ALTER TABLE public.school_levels
    ADD COLUMN IF NOT EXISTS code text;

ALTER TABLE public.school_academic_settings
    ADD COLUMN IF NOT EXISTS allow_student_class_join_requests boolean NOT NULL DEFAULT true;

ALTER TABLE public.classes
    ADD COLUMN IF NOT EXISTS academic_level_id uuid REFERENCES public.school_levels(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS academic_stream_id uuid,
    ADD COLUMN IF NOT EXISTS academic_subject_id uuid REFERENCES public.school_subjects(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS academic_year_id uuid,
    ADD COLUMN IF NOT EXISTS allow_student_join_requests boolean;
CREATE UNIQUE INDEX IF NOT EXISTS academic_years_school_id_id_uidx
    ON public.academic_years (school_id, id);
ALTER TABLE public.classes
    DROP CONSTRAINT IF EXISTS classes_academic_year_id_fkey,
    ADD CONSTRAINT classes_academic_year_id_fkey
        FOREIGN KEY (school_id, academic_year_id)
        REFERENCES public.academic_years(school_id, id)
        ON DELETE RESTRICT;
CREATE TABLE IF NOT EXISTS public.school_stream_definitions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    code text NOT NULL,
    sort_order integer NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, code)
);

CREATE UNIQUE INDEX IF NOT EXISTS school_levels_school_id_id_uidx
    ON public.school_levels (school_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS school_subjects_school_id_id_uidx
    ON public.school_subjects (school_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS school_stream_definitions_school_id_id_uidx
    ON public.school_stream_definitions (school_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS classes_school_id_id_uidx
    ON public.classes (school_id, id);

CREATE TABLE IF NOT EXISTS public.school_level_streams (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    level_id uuid NOT NULL REFERENCES public.school_levels(id) ON DELETE CASCADE,
    stream_id uuid NOT NULL REFERENCES public.school_stream_definitions(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (level_id, stream_id),
    FOREIGN KEY (school_id, level_id) REFERENCES public.school_levels(school_id, id) ON DELETE CASCADE,
    FOREIGN KEY (school_id, stream_id) REFERENCES public.school_stream_definitions(school_id, id) ON DELETE CASCADE
);

-- Copy existing level-scoped streams into the reusable catalog without deleting or
-- changing the legacy rows. Repeated stream names across levels become one definition.
INSERT INTO public.school_stream_definitions (school_id, name, code, sort_order, active)
SELECT
    legacy.school_id,
    min(trim(legacy.name)),
    lower(regexp_replace(trim(legacy.name), '[^A-Za-z0-9]+', '', 'g')),
    0,
    true
FROM public.school_streams AS legacy
WHERE nullif(trim(legacy.name), '') IS NOT NULL
  AND nullif(regexp_replace(trim(legacy.name), '[^A-Za-z0-9]+', '', 'g'), '') IS NOT NULL
GROUP BY legacy.school_id, lower(regexp_replace(trim(legacy.name), '[^A-Za-z0-9]+', '', 'g'))
ON CONFLICT (school_id, code) DO NOTHING;

INSERT INTO public.school_level_streams (school_id, level_id, stream_id)
SELECT DISTINCT legacy.school_id, legacy.level_id, definition.id
FROM public.school_streams AS legacy
JOIN public.school_stream_definitions AS definition
  ON definition.school_id = legacy.school_id
 AND definition.code = lower(regexp_replace(trim(legacy.name), '[^A-Za-z0-9]+', '', 'g'))
WHERE legacy.level_id IS NOT NULL
ON CONFLICT (level_id, stream_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.school_curricula (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    academic_year_id uuid,
    level_id uuid NOT NULL REFERENCES public.school_levels(id) ON DELETE RESTRICT,
    stream_id uuid NOT NULL REFERENCES public.school_stream_definitions(id) ON DELETE RESTRICT,
    required_subject_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
    choice_groups jsonb NOT NULL DEFAULT '[]'::jsonb,
    student_choices_enabled boolean NOT NULL DEFAULT true,
    minimum_total_subjects integer,
    maximum_total_subjects integer,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (minimum_total_subjects IS NULL OR minimum_total_subjects >= 0),
    CHECK (maximum_total_subjects IS NULL OR maximum_total_subjects >= 0),
    CHECK (
        minimum_total_subjects IS NULL OR maximum_total_subjects IS NULL
        OR minimum_total_subjects <= maximum_total_subjects
    ),
    CHECK (jsonb_typeof(required_subject_ids) = 'array'),
    CHECK (jsonb_typeof(choice_groups) = 'array'),
    FOREIGN KEY (school_id, level_id) REFERENCES public.school_levels(school_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (school_id, stream_id) REFERENCES public.school_stream_definitions(school_id, id) ON DELETE RESTRICT
);

ALTER TABLE public.school_curricula
    ADD COLUMN IF NOT EXISTS academic_year_id uuid;
ALTER TABLE public.school_curricula
    ADD COLUMN IF NOT EXISTS student_choices_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.school_curricula
    DROP CONSTRAINT IF EXISTS school_curricula_choice_mode_check,
    ADD CONSTRAINT school_curricula_choice_mode_check
        CHECK (
            student_choices_enabled
            OR (jsonb_array_length(required_subject_ids) > 0 AND choice_groups = '[]'::jsonb)
        );
ALTER TABLE public.school_curricula
    DROP CONSTRAINT IF EXISTS school_curricula_academic_year_id_fkey,
    ADD CONSTRAINT school_curricula_academic_year_id_fkey
        FOREIGN KEY (school_id, academic_year_id)
        REFERENCES public.academic_years(school_id, id)
        ON DELETE RESTRICT;
ALTER TABLE public.school_curricula
    DROP CONSTRAINT IF EXISTS school_curricula_level_id_stream_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS school_curricula_level_stream_year_uidx
    ON public.school_curricula (level_id, stream_id, academic_year_id)
    WHERE academic_year_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS school_curricula_school_id_id_uidx
    ON public.school_curricula (school_id, id);

CREATE TABLE IF NOT EXISTS public.academic_subject_offerings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    academic_year_id uuid,
    level_id uuid NOT NULL REFERENCES public.school_levels(id) ON DELETE RESTRICT,
    stream_id uuid NOT NULL REFERENCES public.school_stream_definitions(id) ON DELETE RESTRICT,
    subject_id uuid NOT NULL REFERENCES public.school_subjects(id) ON DELETE RESTRICT,
    class_id uuid NOT NULL UNIQUE REFERENCES public.classes(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (school_id, level_id) REFERENCES public.school_levels(school_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (school_id, stream_id) REFERENCES public.school_stream_definitions(school_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (school_id, subject_id) REFERENCES public.school_subjects(school_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (school_id, class_id) REFERENCES public.classes(school_id, id) ON DELETE CASCADE
);

ALTER TABLE public.academic_subject_offerings
    ADD COLUMN IF NOT EXISTS academic_year_id uuid;
ALTER TABLE public.academic_subject_offerings
    DROP CONSTRAINT IF EXISTS academic_subject_offerings_academic_year_id_fkey,
    ADD CONSTRAINT academic_subject_offerings_academic_year_id_fkey
        FOREIGN KEY (school_id, academic_year_id)
        REFERENCES public.academic_years(school_id, id)
        ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS academic_subject_offerings_year_subject_class_uidx
    ON public.academic_subject_offerings (school_id, academic_year_id, level_id, stream_id, subject_id, class_id)
    WHERE academic_year_id IS NOT NULL;

ALTER TABLE public.classes
    DROP CONSTRAINT IF EXISTS classes_academic_stream_id_fkey,
    ADD CONSTRAINT classes_academic_stream_id_fkey
        FOREIGN KEY (academic_stream_id)
        REFERENCES public.school_stream_definitions(id)
        ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS school_level_streams_school_idx
    ON public.school_level_streams (school_id, level_id, stream_id);
CREATE INDEX IF NOT EXISTS school_curricula_school_idx
    ON public.school_curricula (school_id, active, level_id, stream_id);
CREATE INDEX IF NOT EXISTS academic_subject_offerings_lookup_idx
    ON public.academic_subject_offerings (school_id, academic_year_id, level_id, stream_id, subject_id);

CREATE TABLE IF NOT EXISTS public.student_subject_choices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    curriculum_id uuid NOT NULL REFERENCES public.school_curricula(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    subject_ids jsonb NOT NULL,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (jsonb_typeof(subject_ids) = 'array'),
    FOREIGN KEY (school_id, curriculum_id) REFERENCES public.school_curricula(school_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.school_student_placements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    student_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
    level_id uuid NOT NULL REFERENCES public.school_levels(id) ON DELETE RESTRICT,
    stream_id uuid NOT NULL REFERENCES public.school_stream_definitions(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, student_id, academic_year_id),
    FOREIGN KEY (school_id, academic_year_id) REFERENCES public.academic_years(school_id, id) ON DELETE CASCADE,
    FOREIGN KEY (school_id, level_id) REFERENCES public.school_levels(school_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (school_id, stream_id) REFERENCES public.school_stream_definitions(school_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS student_subject_choices_one_pending_idx
    ON public.student_subject_choices (curriculum_id, student_id)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS student_subject_choices_school_status_idx
    ON public.student_subject_choices (school_id, status, created_at);

CREATE OR REPLACE FUNCTION public.sync_fixed_curriculum_enrollments(
    p_school_id uuid,
    p_academic_year_id uuid,
    p_level_id uuid,
    p_stream_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    UPDATE public.student_subject_choices AS choice
    SET status = 'rejected',
        reviewed_at = now()
    FROM public.school_curricula AS curriculum
    WHERE curriculum.id = choice.curriculum_id
      AND curriculum.school_id = p_school_id
      AND curriculum.academic_year_id = p_academic_year_id
      AND curriculum.level_id = p_level_id
      AND curriculum.stream_id = p_stream_id
      AND curriculum.student_choices_enabled = false
      AND choice.school_id = p_school_id
      AND choice.status = 'pending';

    IF EXISTS (
        SELECT 1
        FROM public.school_student_placements AS placement
        JOIN public.school_memberships AS membership
          ON membership.school_id = placement.school_id
         AND membership.user_id = placement.student_id
         AND membership.role = 'student'
         AND membership.status = 'active'
        JOIN public.school_curricula AS curriculum
          ON curriculum.school_id = placement.school_id
         AND curriculum.academic_year_id = placement.academic_year_id
         AND curriculum.level_id = placement.level_id
         AND curriculum.stream_id = placement.stream_id
         AND curriculum.active = true
         AND curriculum.student_choices_enabled = false
        JOIN LATERAL jsonb_array_elements_text(curriculum.required_subject_ids) AS required(subject_id)
          ON true
        JOIN public.academic_subject_offerings AS offering
          ON offering.school_id = placement.school_id
         AND offering.academic_year_id = placement.academic_year_id
         AND offering.level_id = placement.level_id
         AND offering.stream_id = placement.stream_id
         AND offering.subject_id = required.subject_id::uuid
        JOIN public.class_members AS member
          ON member.class_id = offering.class_id
         AND member.user_id = placement.student_id
        WHERE placement.school_id = p_school_id
          AND placement.academic_year_id = p_academic_year_id
          AND placement.level_id = p_level_id
          AND placement.stream_id = p_stream_id
          AND coalesce(lower(member.role), '') <> 'student'
    ) THEN
        RAISE EXCEPTION 'A student has a conflicting role in a fixed-subject class.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.class_members (class_id, user_id, role)
    SELECT DISTINCT offering.class_id, placement.student_id, 'student'
    FROM public.school_student_placements AS placement
    JOIN public.school_memberships AS membership
      ON membership.school_id = placement.school_id
     AND membership.user_id = placement.student_id
     AND membership.role = 'student'
     AND membership.status = 'active'
    JOIN public.school_curricula AS curriculum
      ON curriculum.school_id = placement.school_id
     AND curriculum.academic_year_id = placement.academic_year_id
     AND curriculum.level_id = placement.level_id
     AND curriculum.stream_id = placement.stream_id
     AND curriculum.active = true
     AND curriculum.student_choices_enabled = false
    JOIN public.academic_years AS year
      ON year.school_id = curriculum.school_id
     AND year.id = curriculum.academic_year_id
     AND year.status <> 'archived'
    JOIN LATERAL jsonb_array_elements_text(curriculum.required_subject_ids) AS required(subject_id)
      ON true
    JOIN public.academic_subject_offerings AS offering
      ON offering.school_id = placement.school_id
     AND offering.academic_year_id = placement.academic_year_id
     AND offering.level_id = placement.level_id
     AND offering.stream_id = placement.stream_id
     AND offering.subject_id = required.subject_id::uuid
    WHERE placement.school_id = p_school_id
      AND placement.academic_year_id = p_academic_year_id
      AND placement.level_id = p_level_id
      AND placement.stream_id = p_stream_id
    ON CONFLICT (class_id, user_id) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_school_student_placement(
    p_school_id uuid,
    p_student_id uuid,
    p_academic_year_id uuid,
    p_level_id uuid,
    p_stream_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    INSERT INTO public.school_student_placements (
        school_id, student_id, academic_year_id, level_id, stream_id, updated_at
    )
    VALUES (
        p_school_id, p_student_id, p_academic_year_id, p_level_id, p_stream_id, now()
    )
    ON CONFLICT (school_id, student_id, academic_year_id)
    DO UPDATE SET level_id = EXCLUDED.level_id,
                  stream_id = EXCLUDED.stream_id,
                  updated_at = now();

    PERFORM public.sync_fixed_curriculum_enrollments(
        p_school_id, p_academic_year_id, p_level_id, p_stream_id
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.review_student_subject_choice(
    p_choice_id uuid,
    p_school_id uuid,
    p_reviewer_id uuid,
    p_action text,
    p_enrollments jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    requested_choice public.student_subject_choices%ROWTYPE;
    configured_curriculum public.school_curricula%ROWTYPE;
    expected_subject_count integer;
    valid_enrollment_count integer;
BEGIN
    IF p_action IS NULL OR p_action NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'Choose approve or reject.' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO requested_choice
    FROM public.student_subject_choices
    WHERE id = p_choice_id
      AND school_id = p_school_id
      AND status = 'pending'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'This subject choice request has already been reviewed.' USING ERRCODE = 'P0001';
    END IF;

    IF p_action = 'approve' THEN
        IF p_enrollments IS NULL OR jsonb_typeof(p_enrollments) <> 'array' THEN
            RAISE EXCEPTION 'A complete class assignment is required for approval.' USING ERRCODE = 'P0001';
        END IF;

        SELECT * INTO configured_curriculum
        FROM public.school_curricula
        WHERE id = requested_choice.curriculum_id
          AND school_id = p_school_id;

        IF NOT FOUND OR configured_curriculum.academic_year_id IS NULL OR NOT configured_curriculum.active THEN
            RAISE EXCEPTION 'The curriculum is no longer available for an academic year.' USING ERRCODE = 'P0001';
        END IF;
        IF NOT configured_curriculum.student_choices_enabled THEN
            RAISE EXCEPTION 'This curriculum uses automatic fixed-subject enrollment and does not accept student choices.' USING ERRCODE = 'P0001';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.school_memberships AS membership
            WHERE membership.school_id = p_school_id
              AND membership.user_id = requested_choice.student_id
              AND membership.role = 'student'
              AND membership.status = 'active'
        ) THEN
            RAISE EXCEPTION 'The student is no longer active in this school.' USING ERRCODE = 'P0001';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.school_student_placements AS placement
            WHERE placement.school_id = p_school_id
              AND placement.student_id = requested_choice.student_id
              AND placement.academic_year_id = configured_curriculum.academic_year_id
              AND placement.level_id = configured_curriculum.level_id
              AND placement.stream_id = configured_curriculum.stream_id
        ) THEN
            RAISE EXCEPTION 'The student placement changed after this request was submitted.' USING ERRCODE = 'P0001';
        END IF;

        expected_subject_count := jsonb_array_length(requested_choice.subject_ids);
        IF jsonb_array_length(p_enrollments) <> expected_subject_count THEN
            RAISE EXCEPTION 'Assign one class to every selected subject before approval.' USING ERRCODE = 'P0001';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM jsonb_to_recordset(p_enrollments) AS item(subject_id uuid, class_id uuid)
            GROUP BY subject_id
            HAVING count(*) <> 1
        ) OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(requested_choice.subject_ids) AS selected(subject_id)
            WHERE NOT EXISTS (
                SELECT 1
                FROM jsonb_to_recordset(p_enrollments) AS item(subject_id uuid, class_id uuid)
                WHERE item.subject_id = selected.subject_id::uuid
            )
        ) THEN
            RAISE EXCEPTION 'Class assignments must match each selected subject exactly once.' USING ERRCODE = 'P0001';
        END IF;

        SELECT count(*) INTO valid_enrollment_count
        FROM jsonb_to_recordset(p_enrollments) AS item(subject_id uuid, class_id uuid)
        JOIN public.academic_subject_offerings AS offering
          ON offering.school_id = p_school_id
         AND offering.academic_year_id = configured_curriculum.academic_year_id
         AND offering.level_id = configured_curriculum.level_id
         AND offering.stream_id = configured_curriculum.stream_id
         AND offering.subject_id = item.subject_id
         AND offering.class_id = item.class_id;

        IF valid_enrollment_count <> expected_subject_count THEN
            RAISE EXCEPTION 'One or more selected subjects do not have a matching class offering.' USING ERRCODE = 'P0001';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM jsonb_to_recordset(p_enrollments) AS item(subject_id uuid, class_id uuid)
            JOIN public.class_members AS member
              ON member.class_id = item.class_id
             AND member.user_id = requested_choice.student_id
            WHERE coalesce(lower(member.role), '') <> 'student'
        ) THEN
            RAISE EXCEPTION 'The student has a conflicting role in one of the selected classes.' USING ERRCODE = 'P0001';
        END IF;

        INSERT INTO public.class_members (class_id, user_id, role)
        SELECT DISTINCT item.class_id, requested_choice.student_id, 'student'
        FROM jsonb_to_recordset(p_enrollments) AS item(subject_id uuid, class_id uuid)
        ON CONFLICT (class_id, user_id) DO NOTHING;
    END IF;

    UPDATE public.student_subject_choices
    SET status = CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
        reviewed_by = p_reviewer_id,
        reviewed_at = now()
    WHERE id = requested_choice.id;
END;
$function$;

ALTER TABLE public.school_stream_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_level_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_curricula ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_subject_offerings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_subject_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_student_placements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.school_stream_definitions,
    public.school_level_streams,
    public.school_curricula,
    public.academic_subject_offerings,
    public.student_subject_choices,
    public.school_student_placements
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.school_stream_definitions,
    public.school_level_streams,
    public.school_curricula,
    public.academic_subject_offerings,
    public.student_subject_choices,
    public.school_student_placements
TO service_role;

GRANT UPDATE (code) ON public.school_levels TO service_role;
GRANT UPDATE (allow_student_class_join_requests) ON public.school_academic_settings TO service_role;
GRANT UPDATE (academic_level_id, academic_stream_id, academic_subject_id, academic_year_id, allow_student_join_requests)
    ON public.classes TO service_role;
REVOKE ALL ON FUNCTION public.review_student_subject_choice(uuid, uuid, uuid, text, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_student_subject_choice(uuid, uuid, uuid, text, jsonb)
    TO service_role;
REVOKE ALL ON FUNCTION public.sync_fixed_curriculum_enrollments(uuid, uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_fixed_curriculum_enrollments(uuid, uuid, uuid, uuid)
    TO service_role;
REVOKE ALL ON FUNCTION public.set_school_student_placement(uuid, uuid, uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_school_student_placement(uuid, uuid, uuid, uuid, uuid)
    TO service_role;

COMMIT;
