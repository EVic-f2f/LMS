BEGIN;

-- Existing academic tables are the source of truth for the prior LMS schema.
-- This migration is intentionally additive/compatibility-only.

ALTER TABLE public.academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reporting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.level_subject_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_rule_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_rule_template_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_academic_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_academic_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_class_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_prior_averages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_student_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.academic_years,
    public.reporting_periods,
    public.school_levels,
    public.school_streams,
    public.school_subjects,
    public.level_subject_rules,
    public.subject_rule_templates,
    public.subject_rule_template_items,
    public.school_academic_settings,
    public.school_academic_audit,
    public.academic_class_sections,
    public.student_prior_averages,
    public.student_import_batches,
    public.student_import_rows,
    public.school_student_records
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.academic_years,
    public.reporting_periods,
    public.school_levels,
    public.school_streams,
    public.school_subjects,
    public.level_subject_rules,
    public.subject_rule_templates,
    public.subject_rule_template_items,
    public.school_academic_settings,
    public.school_academic_audit,
    public.academic_class_sections,
    public.student_prior_averages,
    public.student_import_batches,
    public.student_import_rows,
    public.school_student_records
TO service_role;

COMMIT;
