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
        SMTP_HOST: process.env.SMTP_HOST
    };
    process.env.EMAIL_MODE = "staging";
    process.env.SMTP_HOST = "https://zoho.com";
    try {
        assert.throws(() => EmailService.getEmailConfig(), /mail-server hostname/);
    } finally {
        if (previous.EMAIL_MODE === undefined) delete process.env.EMAIL_MODE;
        else process.env.EMAIL_MODE = previous.EMAIL_MODE;
        if (previous.SMTP_HOST === undefined) delete process.env.SMTP_HOST;
        else process.env.SMTP_HOST = previous.SMTP_HOST;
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
