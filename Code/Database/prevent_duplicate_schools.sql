-- Prevent duplicate school names, ignoring surrounding/collapsed whitespace and letter case.
CREATE UNIQUE INDEX IF NOT EXISTS schools_unique_normalized_name_idx
ON public.schools (
    lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))
);
