const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];

async function updateJob(supabase, jobId, values) {
    const { error } = await supabase
        .from("email_outbox")
        .update({ ...values, updated_at: new Date().toISOString() })
        .eq("id", jobId)
        .eq("status", "processing");
    if (error) throw error;
}

async function cancelJob(supabase, job, reason) {
    await updateJob(supabase, job.id, {
        status: "cancelled",
        locked_at: null,
        last_error: reason
    });
}

async function suppressJob(supabase, job, reason) {
    await updateJob(supabase, job.id, {
        status: "suppressed",
        locked_at: null,
        last_error: reason
    });
}

async function failJob(supabase, job, error) {
    const attemptCount = Number(job.attempt_count || 1);
    const isFinalAttempt = attemptCount >= 5;
    const update = {
        status: isFinalAttempt ? "failed" : "queued",
        locked_at: null,
        last_error: String(error?.message || error || "Email delivery failed.").slice(0, 1000)
    };
    if (!isFinalAttempt) {
        const delay = RETRY_DELAYS_MS[Math.min(attemptCount - 1, RETRY_DELAYS_MS.length - 1)];
        update.next_attempt_at = new Date(Date.now() + delay).toISOString();
    }
    await updateJob(supabase, job.id, update);
}

async function sendJob(job, dependencies) {
    const { supabase, emailService, decryptClaimCode, getAppBaseUrl } = dependencies;
    const mode = emailService.getEmailMode();
    if (mode === "disabled") {
        await suppressJob(supabase, job, "Outbound email is disabled.");
        return "suppressed";
    }
    if (!emailService.isRecipientAllowed(job.recipient_email, mode)) {
        await suppressJob(supabase, job, "Recipient is not on the staging email allowlist.");
        return "suppressed";
    }

    const baseUrl = getAppBaseUrl(mode);
    if (!baseUrl) throw new Error("APP_BASE_URL is not configured for email links.");
    if (job.email_type === "roster_invitation") {
        const { data: claim, error } = await supabase
            .from("roster_claim_codes")
            .select("encrypted_code, full_name, account_role, setup_required, expires_at, used_at")
            .eq("id", job.claim_id)
            .maybeSingle();
        if (error) throw error;
        if (!claim || claim.used_at || new Date(claim.expires_at).getTime() <= Date.now()) {
            await cancelJob(supabase, job, "The roster invitation was claimed, expired, or removed before delivery.");
            return "cancelled";
        }
        if (!claim.encrypted_code) throw new Error("The encrypted roster claim code is unavailable.");
        const { data: existingAccount, error: accountError } = await supabase.from("users")
            .select("id")
            .ilike("email", job.recipient_email)
            .maybeSingle();
        if (accountError) throw accountError;
        const claimCode = decryptClaimCode(claim.encrypted_code);
        const inviteParams = new URLSearchParams({
            invite: claimCode,
            email: job.recipient_email,
            role: claim.account_role || "student"
        });
        const accountRole = String(claim.account_role || "student").toLowerCase();
        const accountSetup = claim.setup_required === true;
        const invitePath = accountSetup
            ? "account-setup.html"
            : existingAccount
            ? "sign-in.html"
            : accountRole === "student" ? "student-claim.html" : "sign-up.html";
        if (!existingAccount || accountSetup) inviteParams.set("name", claim.full_name);
        const payload = job.payload && typeof job.payload === "object" ? job.payload : {};
        await emailService.sendRosterInvitationEmail(job.recipient_email, {
            fullName: claim.full_name,
            schoolName: payload.schoolName,
            accountRole,
            claimCode,
            accountExists: Boolean(existingAccount),
            accountSetup,
            inviteUrl: `${baseUrl}/${invitePath}#${inviteParams.toString()}`
        });
    } else if (job.email_type === "announcement") {
        const payload = job.payload && typeof job.payload === "object" ? job.payload : {};
        await emailService.sendSchoolAnnouncementEmail(job.recipient_email, {
            schoolName: payload.schoolName,
            title: payload.title,
            category: payload.category,
            content: payload.content,
            updateUrl: `${baseUrl}/main.html`
        });
    } else {
        throw new Error("The email outbox contains an unsupported email type.");
    }

    await updateJob(supabase, job.id, {
        status: "sent",
        locked_at: null,
        sent_at: new Date().toISOString(),
        last_error: null
    });
    return "sent";
}

async function processEmailOutboxBatch(dependencies, limit = 10) {
    const { supabase } = dependencies;
    const { data: jobs, error } = await supabase.rpc("claim_email_outbox_jobs", {
        p_limit: limit
    });
    if (error) throw error;

    const summary = { claimed: (jobs || []).length, sent: 0, suppressed: 0, cancelled: 0, failed: 0, queuedForRetry: 0 };
    for (const job of jobs || []) {
        try {
            const result = await sendJob(job, dependencies);
            summary[result] += 1;
        } catch (error) {
            try {
                await failJob(supabase, job, error);
                if (Number(job.attempt_count || 1) >= 5) summary.failed += 1;
                else summary.queuedForRetry += 1;
            } catch (updateError) {
                console.error("Could not update email outbox job:", job.id, updateError.message);
            }
        }
    }
    return summary;
}

module.exports = { processEmailOutboxBatch };
