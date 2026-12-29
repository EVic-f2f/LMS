const test = require("node:test");
const assert = require("node:assert/strict");
const EmailService = require("../Code/Helpers/email_service");
const PasswordHash = require("../Code/Helpers/password_hash");

test("staging email is limited to exact allowlisted recipients", () => {
    assert.equal(
        EmailService.isRecipientAllowed("peters.matthewjay@gmail.com", "staging", new Set(["peters.matthewjay@gmail.com"])),
        true
    );
    assert.equal(
        EmailService.isRecipientAllowed("other@example.com", "staging", new Set(["peters.matthewjay@gmail.com"])),
        false
    );
    assert.equal(
        EmailService.isRecipientAllowed("other@example.com", "disabled", new Set(["other@example.com"])),
        false
    );
});

test("SMTP host rejects URL configuration", () => {
    const previous = {
        EMAIL_MODE: process.env.EMAIL_MODE,
        EMAIL_TRANSPORT: process.env.EMAIL_TRANSPORT,
        SMTP_HOST: process.env.SMTP_HOST
    };
    process.env.EMAIL_MODE = "staging";
    process.env.EMAIL_TRANSPORT = "smtp";
    process.env.SMTP_HOST = "https://zoho.com";
    try {
        assert.throws(() => EmailService.getEmailConfig(), /mail-server hostname/);
    } finally {
        if (previous.EMAIL_MODE === undefined) delete process.env.EMAIL_MODE;
        else process.env.EMAIL_MODE = previous.EMAIL_MODE;
        if (previous.EMAIL_TRANSPORT === undefined) delete process.env.EMAIL_TRANSPORT;
        else process.env.EMAIL_TRANSPORT = previous.EMAIL_TRANSPORT;
        if (previous.SMTP_HOST === undefined) delete process.env.SMTP_HOST;
        else process.env.SMTP_HOST = previous.SMTP_HOST;
    }
});

test("Zoho API transport sends over HTTPS using a refreshed OAuth token", async () => {
    const envNames = [
        "EMAIL_MODE",
        "EMAIL_TRANSPORT",
        "EMAIL_ALLOWED_RECIPIENTS",
        "MAIL_FROM",
        "ZOHO_MAIL_ACCOUNT_ID",
        "ZOHO_OAUTH_CLIENT_ID",
        "ZOHO_OAUTH_CLIENT_SECRET",
        "ZOHO_OAUTH_REFRESH_TOKEN",
        "ZOHO_ACCOUNTS_BASE_URL",
        "ZOHO_MAIL_API_BASE_URL"
    ];
    const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
    const previousFetch = global.fetch;
    const calls = [];
    Object.assign(process.env, {
        EMAIL_MODE: "staging",
        EMAIL_TRANSPORT: "zoho-api",
        EMAIL_ALLOWED_RECIPIENTS: "test@example.com",
        MAIL_FROM: "sender@example.com",
        ZOHO_MAIL_ACCOUNT_ID: "123456789",
        ZOHO_OAUTH_CLIENT_ID: "client-id",
        ZOHO_OAUTH_CLIENT_SECRET: "client-secret",
        ZOHO_OAUTH_REFRESH_TOKEN: "refresh-token",
        ZOHO_ACCOUNTS_BASE_URL: "https://accounts.zoho.com",
        ZOHO_MAIL_API_BASE_URL: "https://mail.zoho.com"
    });
    global.fetch = async (url, options) => {
        calls.push({ url: String(url), options });
        if (String(url).includes("/oauth/v2/token")) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ access_token: "access-token", expires_in: 3600 })
            };
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({ status: { code: 200, description: "success" } })
        };
    };
    try {
        await EmailService.sendEmail({
            to: "test@example.com",
            subject: "Test",
            text: "Plain text body",
            html: "<p>HTML body</p>"
        });
        assert.equal(calls.length, 2);
        assert.equal(calls[0].url, "https://accounts.zoho.com/oauth/v2/token");
        assert.equal(calls[1].url, "https://mail.zoho.com/api/accounts/123456789/messages");
        assert.equal(calls[1].options.headers.Authorization, "Zoho-oauthtoken access-token");
        assert.deepEqual(JSON.parse(calls[1].options.body), {
            fromAddress: "sender@example.com",
            toAddress: "test@example.com",
            subject: "Test",
            content: "<p>HTML body</p>",
            mailFormat: "html"
        });
    } finally {
        global.fetch = previousFetch;
        for (const name of envNames) {
            if (previousEnv[name] === undefined) delete process.env[name];
            else process.env[name] = previousEnv[name];
        }
    }
});

test("roster and announcement email templates escape user-provided content", async () => {
    const envNames = [
        "EMAIL_MODE",
        "EMAIL_TRANSPORT",
        "EMAIL_ALLOWED_RECIPIENTS",
        "MAIL_FROM",
        "ZOHO_MAIL_ACCOUNT_ID",
        "ZOHO_OAUTH_CLIENT_ID",
        "ZOHO_OAUTH_CLIENT_SECRET",
        "ZOHO_OAUTH_REFRESH_TOKEN"
    ];
    const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
    const previousFetch = global.fetch;
    const sentMessages = [];
    Object.assign(process.env, {
        EMAIL_MODE: "staging",
        EMAIL_TRANSPORT: "zoho-api",
        EMAIL_ALLOWED_RECIPIENTS: "test@example.com",
        MAIL_FROM: "sender@example.com",
        ZOHO_MAIL_ACCOUNT_ID: "123456789",
        ZOHO_OAUTH_CLIENT_ID: "client-id",
        ZOHO_OAUTH_CLIENT_SECRET: "client-secret",
        ZOHO_OAUTH_REFRESH_TOKEN: "template-test-token"
    });
    global.fetch = async (url, options) => {
        if (String(url).includes("/oauth/v2/token")) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ access_token: "template-access-token", expires_in: 3600 })
            };
        }
        sentMessages.push(JSON.parse(options.body));
        return {
            ok: true,
            status: 200,
            json: async () => ({ status: { code: 200, description: "success" } })
        };
    };
    try {
        await EmailService.sendRosterInvitationEmail("test@example.com", {
            fullName: "<Student>",
            schoolName: "Example & School",
            accountRole: "teacher",
            claimCode: "CODE<1>",
            accountExists: false,
            inviteUrl: "https://myvic.me/sign-up.html#invite=claim-code"
        });
        await EmailService.sendSchoolAnnouncementEmail("test@example.com", {
            schoolName: "Example & School",
            title: "<Urgent>",
            category: "announcement",
            content: "Line one\n<script>",
            updateUrl: "https://myvic.me/main.html"
        });
        await EmailService.sendRosterInvitationEmail("test@example.com", {
            fullName: "Existing Teacher",
            schoolName: "Example School",
            accountRole: "teacher",
            claimCode: "CODE123",
            accountExists: true,
            inviteUrl: "https://myvic.me/sign-in.html#invite=CODE123"
        });

        assert.equal(sentMessages.length, 3);
        assert.match(sentMessages[0].content, /&lt;Student&gt;/);
        assert.match(sentMessages[0].content, /CODE&lt;1&gt;/);
        assert.match(sentMessages[0].content, /Create your account and accept invitation/);
        assert.match(sentMessages[0].content, /sign-up\.html#invite=claim-code/);
        assert.match(sentMessages[1].content, /&lt;Urgent&gt;/);
        assert.match(sentMessages[1].content, /Line one<br>&lt;script&gt;/);
        assert.match(sentMessages[2].content, /Sign in and accept invitation/);
        assert.match(sentMessages[2].content, /sign-in\.html#invite=CODE123/);
    } finally {
        global.fetch = previousFetch;
        for (const name of envNames) {
            if (previousEnv[name] === undefined) delete process.env[name];
            else process.env[name] = previousEnv[name];
        }
    }
});

test("HTML content is escaped before it is embedded in mail", () => {
    assert.equal(EmailService.escapeHtml('<a href="x">Tom & Jerry</a>'), "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&lt;/a&gt;");
});

test("scrypt password hashes verify without exposing the original password", async () => {
    const storedHash = await PasswordHash.hashPassword("a sufficiently long password");
    assert.match(storedHash, /^scrypt\$/);
    assert.notEqual(storedHash, "a sufficiently long password");
    assert.deepEqual(
        await PasswordHash.verifyPassword("a sufficiently long password", storedHash),
        { valid: true, needsUpgrade: false }
    );
    assert.deepEqual(
        await PasswordHash.verifyPassword("a different password", storedHash),
        { valid: false, needsUpgrade: false }
    );
});

test("legacy SHA-256 password hashes are accepted only for upgrade", async () => {
    const legacyHash = require("node:crypto").createHash("sha256").update("legacy password").digest("hex");
    assert.deepEqual(
        await PasswordHash.verifyPassword("legacy password", legacyHash),
        { valid: true, needsUpgrade: true }
    );
    assert.deepEqual(
        await PasswordHash.verifyPassword("wrong password", legacyHash),
        { valid: false, needsUpgrade: false }
    );
});
