const test = require("node:test");
const assert = require("node:assert/strict");
const EmailOutboxWorker = require("../Code/Helpers/email_outbox_worker");

function createSupabaseMock(jobs, claim, account = null) {
    const updates = [];
    return {
        updates,
        async rpc() {
            return { data: jobs, error: null };
        },
        from(table) {
            if (table === "roster_claim_codes") {
                return {
                    select() { return this; },
                    eq() { return this; },
                    async maybeSingle() { return { data: claim, error: null }; }
                };
            }
            if (table === "users") {
                return {
                    select() { return this; },
                    ilike() { return this; },
                    async maybeSingle() { return { data: account, error: null }; }
                };
            }
            if (table === "email_outbox") {
                const query = {
                    values: null,
                    update(values) {
                        this.values = values;
                        return this;
                    },
                    eq() { return this; },
                    then(resolve, reject) {
                        updates.push(this.values);
                        return Promise.resolve({ error: null }).then(resolve, reject);
                    }
                };
                return query;
            }
            throw new Error(`Unexpected table: ${table}`);
        }
    };
}

test("outbox worker sends a roster invitation and marks it sent", async () => {
    const supabase = createSupabaseMock([{
        id: "job-1",
        email_type: "roster_invitation",
        recipient_email: "student@example.com",
        claim_id: "claim-1",
        payload: { schoolName: "Example School" },
        attempt_count: 1
    }], {
        full_name: "Student Name",
        account_role: "student",
        encrypted_code: "encrypted",
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        used_at: null
    });
    const sentInvitations = [];
    const emailService = {
        getEmailMode: () => "staging",
        isRecipientAllowed: () => true,
        async sendRosterInvitationEmail(email, invitation) {
            sentInvitations.push({ email, invitation });
        }
    };
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService,
        decryptClaimCode: (code) => code === "encrypted" ? "claim-code" : "",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.sent, 1);
    assert.equal(sentInvitations[0].email, "student@example.com");
    assert.equal(sentInvitations[0].invitation.claimCode, "claim-code");
    assert.equal(sentInvitations[0].invitation.accountExists, false);
    assert.equal(sentInvitations[0].invitation.inviteUrl.split("#")[0], "https://myvic.me/student-claim.html");
    const signupParams = new URLSearchParams(sentInvitations[0].invitation.inviteUrl.split("#")[1]);
    assert.equal(signupParams.get("invite"), "claim-code");
    assert.equal(signupParams.get("email"), "student@example.com");
    assert.equal(signupParams.get("name"), "Student Name");
    assert.equal(signupParams.get("role"), "student");
    assert.equal(supabase.updates[0].status, "sent");
});

test("outbox worker sends existing accounts to sign-in with their invitation", async () => {
    const supabase = createSupabaseMock([{
        id: "job-existing-account",
        email_type: "roster_invitation",
        recipient_email: "teacher@example.com",
        claim_id: "claim-existing-account",
        payload: { schoolName: "Example School" },
        attempt_count: 1
    }], {
        full_name: "Teacher Name",
        account_role: "teacher",
        encrypted_code: "encrypted",
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        used_at: null
    }, { id: "user-1" });
    const sentInvitations = [];
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService: {
            getEmailMode: () => "production",
            isRecipientAllowed: () => true,
            async sendRosterInvitationEmail(email, invitation) {
                sentInvitations.push({ email, invitation });
            }
        },
        decryptClaimCode: () => "teacher-claim",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.sent, 1);
    assert.equal(sentInvitations[0].invitation.accountExists, true);
    assert.equal(sentInvitations[0].invitation.inviteUrl.split("#")[0], "https://myvic.me/sign-in.html");
    const signInParams = new URLSearchParams(sentInvitations[0].invitation.inviteUrl.split("#")[1]);
    assert.equal(signInParams.get("invite"), "teacher-claim");
    assert.equal(signInParams.get("email"), "teacher@example.com");
    assert.equal(signInParams.get("role"), "teacher");
    assert.equal(signInParams.has("name"), false);
});

test("outbox worker sends direct accounts to first-password setup", async () => {
    const supabase = createSupabaseMock([{
        id: "job-account-setup",
        email_type: "roster_invitation",
        recipient_email: "student@example.com",
        claim_id: "claim-account-setup",
        payload: { schoolName: "Example School" },
        attempt_count: 1
    }], {
        full_name: "Student Name",
        account_role: "student",
        setup_required: true,
        encrypted_code: "encrypted",
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        used_at: null
    }, { id: "user-direct" });
    const sentInvitations = [];
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService: {
            getEmailMode: () => "production",
            isRecipientAllowed: () => true,
            async sendRosterInvitationEmail(email, invitation) {
                sentInvitations.push({ email, invitation });
            }
        },
        decryptClaimCode: () => "setup-code",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.sent, 1);
    assert.equal(sentInvitations[0].invitation.accountSetup, true);
    assert.equal(sentInvitations[0].invitation.accountExists, true);
    assert.equal(sentInvitations[0].invitation.inviteUrl.split("#")[0], "https://myvic.me/account-setup.html");
    const setupParams = new URLSearchParams(sentInvitations[0].invitation.inviteUrl.split("#")[1]);
    assert.equal(setupParams.get("invite"), "setup-code");
    assert.equal(setupParams.get("email"), "student@example.com");
    assert.equal(setupParams.get("name"), "Student Name");
});

test("outbox worker sends an announcement using its queued snapshot", async () => {
    const supabase = createSupabaseMock([{
        id: "job-announcement",
        email_type: "announcement",
        recipient_email: "teacher@example.com",
        payload: {
            schoolName: "Example School",
            title: "Term dates",
            category: "news",
            content: "The new term starts Monday."
        },
        attempt_count: 1
    }], null);
    const sentAnnouncements = [];
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService: {
            getEmailMode: () => "production",
            isRecipientAllowed: () => true,
            async sendSchoolAnnouncementEmail(email, announcement) {
                sentAnnouncements.push({ email, announcement });
            }
        },
        decryptClaimCode: () => "",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.sent, 1);
    assert.equal(sentAnnouncements[0].email, "teacher@example.com");
    assert.equal(sentAnnouncements[0].announcement.title, "Term dates");
    assert.equal(sentAnnouncements[0].announcement.updateUrl, "https://myvic.me/main.html");
    assert.equal(supabase.updates[0].status, "sent");
});

test("outbox worker cancels an expired roster invitation", async () => {
    const supabase = createSupabaseMock([{
        id: "job-expired",
        email_type: "roster_invitation",
        recipient_email: "student@example.com",
        claim_id: "claim-expired",
        payload: {},
        attempt_count: 1
    }], {
        full_name: "Student Name",
        account_role: "student",
        encrypted_code: "encrypted",
        expires_at: new Date(Date.now() - 60_000).toISOString(),
        used_at: null
    });
    let sendCount = 0;
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService: {
            getEmailMode: () => "production",
            isRecipientAllowed: () => true,
            async sendRosterInvitationEmail() { sendCount += 1; }
        },
        decryptClaimCode: () => "claim-code",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.cancelled, 1);
    assert.equal(sendCount, 0);
    assert.equal(supabase.updates[0].status, "cancelled");
});

test("outbox worker suppresses recipients outside the staging allowlist", async () => {
    const supabase = createSupabaseMock([{
        id: "job-2",
        email_type: "announcement",
        recipient_email: "other@example.com",
        payload: {}
    }], null);
    let sendCount = 0;
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService: {
            getEmailMode: () => "staging",
            isRecipientAllowed: () => false,
            async sendSchoolAnnouncementEmail() { sendCount += 1; }
        },
        decryptClaimCode: () => "",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.suppressed, 1);
    assert.equal(sendCount, 0);
    assert.equal(supabase.updates[0].status, "suppressed");
});

test("outbox worker schedules retries for transient delivery errors", async () => {
    const supabase = createSupabaseMock([{
        id: "job-3",
        email_type: "announcement",
        recipient_email: "staff@example.com",
        payload: {},
        attempt_count: 2
    }], null);
    const before = Date.now();
    const summary = await EmailOutboxWorker.processEmailOutboxBatch({
        supabase,
        emailService: {
            getEmailMode: () => "production",
            isRecipientAllowed: () => true,
            async sendSchoolAnnouncementEmail() {
                throw new Error("Temporary provider failure.");
            }
        },
        decryptClaimCode: () => "",
        getAppBaseUrl: () => "https://myvic.me"
    });

    assert.equal(summary.queuedForRetry, 1);
    assert.equal(supabase.updates[0].status, "queued");
    assert.match(supabase.updates[0].last_error, /Temporary provider failure/);
    assert.ok(Date.parse(supabase.updates[0].next_attempt_at) > before);
});
