BEGIN;

CREATE TABLE IF NOT EXISTS public.email_outbox (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    import_id uuid REFERENCES public.roster_imports(id) ON DELETE SET NULL,
    claim_id uuid REFERENCES public.roster_claim_codes(id) ON DELETE CASCADE,
    announcement_id uuid REFERENCES public.school_announcements(id) ON DELETE CASCADE,
    email_type text NOT NULL CHECK (email_type IN ('roster_invitation', 'announcement')),
    recipient_email text NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    dedupe_key text NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'processing', 'sent', 'failed', 'suppressed', 'cancelled')),
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    locked_at timestamptz,
    sent_at timestamptz,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (
        (email_type = 'roster_invitation' AND claim_id IS NOT NULL AND announcement_id IS NULL)
        OR (email_type = 'announcement' AND claim_id IS NULL AND announcement_id IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS email_outbox_ready_idx
    ON public.email_outbox (status, next_attempt_at, created_at);

CREATE INDEX IF NOT EXISTS email_outbox_school_created_idx
    ON public.email_outbox (school_id, created_at DESC);

CREATE INDEX IF NOT EXISTS email_outbox_import_idx
    ON public.email_outbox (import_id, created_at DESC)
    WHERE import_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS email_outbox_announcement_idx
    ON public.email_outbox (announcement_id, created_at DESC)
    WHERE announcement_id IS NOT NULL;

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.email_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.claim_email_outbox_jobs(p_limit integer DEFAULT 20)
RETURNS SETOF public.email_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
BEGIN
    UPDATE public.email_outbox
    SET status = 'failed',
        locked_at = NULL,
        last_error = COALESCE(last_error, 'Email worker lease expired after the final attempt.'),
        updated_at = now()
    WHERE status = 'processing'
      AND attempt_count >= 5
      AND locked_at < now() - interval '10 minutes';

    RETURN QUERY
    WITH candidates AS (
        SELECT id
        FROM public.email_outbox
        WHERE (
            (status = 'queued' AND next_attempt_at <= now() AND attempt_count < 5)
            OR (status = 'processing' AND attempt_count < 5 AND locked_at < now() - interval '10 minutes')
        )
        ORDER BY created_at
        LIMIT v_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.email_outbox AS jobs
    SET status = 'processing',
        attempt_count = jobs.attempt_count + 1,
        locked_at = now(),
        updated_at = now()
    FROM candidates
    WHERE jobs.id = candidates.id
    RETURNING jobs.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_email_outbox_jobs(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_outbox_jobs(integer) TO service_role;

COMMIT;
