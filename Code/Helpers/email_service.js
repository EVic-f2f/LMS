const nodemailer = require("nodemailer");

let cachedTransport = null;
let cachedTransportKey = "";

function getEmailMode() {
    const mode = String(process.env.EMAIL_MODE || "disabled").trim().toLowerCase();
    if (!["disabled", "staging", "production"].includes(mode)) {
        throw new Error("EMAIL_MODE must be disabled, staging, or production.");
    }
    return mode;
}

function getEmailConfig() {
    const mode = getEmailMode();
    const port = Number(process.env.SMTP_PORT || 587);
    const host = String(process.env.SMTP_HOST || "").trim().toLowerCase();
    const user = String(process.env.SMTP_USER || "").trim();
    const password = String(process.env.SMTP_PASS || "");
    const from = String(process.env.MAIL_FROM || "").trim();
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("SMTP_PORT must be a valid TCP port.");
    }
    if (host && (/^[a-z][a-z0-9+.-]*:\/\//i.test(host) || /[/:]/.test(host))) {
        throw new Error("SMTP_HOST must be a mail-server hostname, such as smtp.zoho.com, not a URL.");
    }
    return { mode, port, host, user, password, from };
}

function getAllowedRecipients() {
    return new Set(String(process.env.EMAIL_ALLOWED_RECIPIENTS || "")
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean));
}

function isRecipientAllowed(recipients, mode, allowlist = getAllowedRecipients()) {
    if (mode === "disabled") return false;
    if (mode === "production") return true;
    const requested = (Array.isArray(recipients) ? recipients : [recipients])
        .flatMap((recipient) => String(recipient || "").split(","))
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean);
    return requested.length > 0 && requested.every((email) => allowlist.has(email));
}

function getTransport(config) {
    const key = [config.host, config.port, config.user, config.password].join("\u0000");
    if (cachedTransport && cachedTransportKey === key) return cachedTransport;
    if (!config.host || !config.user || !config.password || !config.from) {
        throw new Error("Email is enabled but SMTP_HOST, SMTP_USER, SMTP_PASS, or MAIL_FROM is missing.");
    }
    cachedTransport = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.port === 465,
        requireTLS: config.port === 587,
        disableFileAccess: true,
        disableUrlAccess: true,
        auth: { user: config.user, pass: config.password }
    });
    cachedTransportKey = key;
    return cachedTransport;
}

async function sendEmail({ to, subject, text, html }) {
    const config = getEmailConfig();
    if (!isRecipientAllowed(to, config.mode)) {
        if (config.mode === "disabled") throw new Error("Outbound email is disabled.");
        throw new Error("The recipient is not on the staging email allowlist.");
    }
    if (!String(subject || "").trim() || !String(text || "").trim()) {
        throw new Error("Email subject and plain-text content are required.");
    }
    return getTransport(config).sendMail({
        from: config.from,
        to,
        subject: String(subject),
        text: String(text),
        ...(html ? { html: String(html) } : {})
    });
}

function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

async function sendPasswordResetEmail(email, resetUrl) {
    const safeUrl = String(resetUrl || "");
    await sendEmail({
        to: email,
        subject: "Reset your VIC systems password",
        text: `Use this one-time link to reset your VIC systems password. It expires in 30 minutes.\n\n${safeUrl}\n\nIf you did not request this, you can ignore this email.`,
        html: `<p>Use this one-time link to reset your VIC systems password. It expires in 30 minutes.</p><p><a href="${escapeHtml(safeUrl)}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`
    });
}

module.exports = {
    escapeHtml,
    getEmailConfig,
    getEmailMode,
    getAllowedRecipients,
    isRecipientAllowed,
    sendEmail,
    sendPasswordResetEmail
};
