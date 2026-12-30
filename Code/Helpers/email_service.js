const nodemailer = require("nodemailer");

let cachedTransport = null;
let cachedTransportKey = "";
let cachedZohoToken = null;

function getEmailMode() {
    const mode = String(process.env.EMAIL_MODE || "disabled").trim().toLowerCase();
    if (!["disabled", "staging", "production"].includes(mode)) {
        throw new Error("EMAIL_MODE must be disabled, staging, or production.");
    }
    return mode;
}

function getEmailConfig() {
    const mode = getEmailMode();
    const transport = String(process.env.EMAIL_TRANSPORT || "smtp").trim().toLowerCase();
    const from = String(process.env.MAIL_FROM || "").trim();
    if (transport === "smtp") {
        const port = Number(process.env.SMTP_PORT || 587);
        const host = String(process.env.SMTP_HOST || "").trim().toLowerCase();
        const user = String(process.env.SMTP_USER || "").trim();
        const password = String(process.env.SMTP_PASS || "");
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            throw new Error("SMTP_PORT must be a valid TCP port.");
        }
        if (host && (/^[a-z][a-z0-9+.-]*:\/\//i.test(host) || /[/:]/.test(host))) {
            throw new Error("SMTP_HOST must be a mail-server hostname, such as smtp.zoho.com, not a URL.");
        }
        return { mode, transport, port, host, user, password, from };
    }
    if (transport === "zoho-api") {
        return {
            mode,
            transport,
            from,
            accountId: String(process.env.ZOHO_MAIL_ACCOUNT_ID || "").trim(),
            clientId: String(process.env.ZOHO_OAUTH_CLIENT_ID || "").trim(),
            clientSecret: String(process.env.ZOHO_OAUTH_CLIENT_SECRET || ""),
            refreshToken: String(process.env.ZOHO_OAUTH_REFRESH_TOKEN || "").trim(),
            accountsBaseUrl: getHttpsBaseUrl(
                process.env.ZOHO_ACCOUNTS_BASE_URL,
                "https://accounts.zoho.com",
                "ZOHO_ACCOUNTS_BASE_URL"
            ),
            mailApiBaseUrl: getHttpsBaseUrl(
                process.env.ZOHO_MAIL_API_BASE_URL,
                "https://mail.zoho.com",
                "ZOHO_MAIL_API_BASE_URL"
            )
        };
    }
    throw new Error("EMAIL_TRANSPORT must be smtp or zoho-api.");
}

function getHttpsBaseUrl(value, defaultValue, variableName) {
    let url;
    try {
        url = new URL(String(value || defaultValue).trim());
    } catch (error) {
        throw new Error(`${variableName} must be a valid HTTPS origin.`);
    }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
        || (url.pathname !== "/" && url.pathname !== "")) {
        throw new Error(`${variableName} must be an HTTPS origin without a path.`);
    }
    return url.origin;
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

function isConfigured(config) {
    if (!config.from) return false;
    if (config.transport === "smtp") {
        return Boolean(config.host && config.user && config.password);
    }
    return config.transport === "zoho-api"
        && Boolean(config.accountId && config.clientId && config.clientSecret && config.refreshToken);
}

function getZohoTokenCacheKey(config) {
    return [
        config.accountsBaseUrl,
        config.clientId,
        config.clientSecret,
        config.refreshToken
    ].join("\u0000");
}

async function getZohoAccessToken(config, forceRefresh = false) {
    const key = getZohoTokenCacheKey(config);
    if (!forceRefresh && cachedZohoToken && cachedZohoToken.key === key
        && cachedZohoToken.expiresAt > Date.now() + 60_000) {
        return cachedZohoToken.value;
    }
    const response = await fetch(`${config.accountsBaseUrl}/oauth/v2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: config.clientId,
            client_secret: config.clientSecret,
            refresh_token: config.refreshToken
        }),
        signal: AbortSignal.timeout(15_000)
    });
    let payload;
    try {
        payload = await response.json();
    } catch (error) {
        throw new Error(`Zoho OAuth token refresh returned invalid JSON (HTTP ${response.status}).`);
    }
    if (!response.ok || !payload.access_token) {
        throw new Error(`Zoho OAuth token refresh failed (HTTP ${response.status}).`);
    }
    const expiresIn = Number(payload.expires_in) || 3600;
    cachedZohoToken = {
        key,
        value: payload.access_token,
        expiresAt: Date.now() + Math.max(0, expiresIn - 60) * 1000
    };
    return cachedZohoToken.value;
}

async function sendViaZohoApi(config, { to, subject, text, html }) {
    const toAddress = Array.isArray(to) ? to.join(",") : String(to);
    const mailFormat = html ? "html" : "plaintext";
    const body = JSON.stringify({
        fromAddress: config.from,
        toAddress,
        subject: String(subject),
        content: String(html || text),
        mailFormat
    });
    const url = `${config.mailApiBaseUrl}/api/accounts/${encodeURIComponent(config.accountId)}/messages`;
    let token = await getZohoAccessToken(config);
    let response = await fetch(url, {
        method: "POST",
        headers: {
            Accept: "application/json",
            Authorization: `Zoho-oauthtoken ${token}`,
            "Content-Type": "application/json"
        },
        body,
        signal: AbortSignal.timeout(15_000)
    });
    if (response.status === 401) {
        token = await getZohoAccessToken(config, true);
        response = await fetch(url, {
            method: "POST",
            headers: {
                Accept: "application/json",
                Authorization: `Zoho-oauthtoken ${token}`,
                "Content-Type": "application/json"
            },
            body,
            signal: AbortSignal.timeout(15_000)
        });
    }
    let payload;
    try {
        payload = await response.json();
    } catch (error) {
        throw new Error(`Zoho Mail API returned invalid JSON (HTTP ${response.status}).`);
    }
    const statusCode = Number(payload?.status?.code);
    if (!response.ok || ![200, 201].includes(statusCode)) {
        throw new Error(`Zoho Mail API send failed (HTTP ${response.status}, status ${Number.isFinite(statusCode) ? statusCode : "unknown"}).`);
    }
    return payload;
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
    if (!isConfigured(config)) {
        throw new Error(`Email is enabled but required ${config.transport} settings or MAIL_FROM are missing.`);
    }
    if (config.transport === "zoho-api") {
        return sendViaZohoApi(config, { to, subject, text, html });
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

async function sendRosterInvitationEmail(email, invitation) {
    const fullName = String(invitation.fullName || "there");
    const schoolName = String(invitation.schoolName || "your school");
    const roleLabel = invitation.accountRole === "teacher" ? "teacher" : "student";
    const claimCode = String(invitation.claimCode || "");
    const inviteUrl = String(invitation.inviteUrl || "");
    const accountExists = invitation.accountExists === true;
    const accountSetup = invitation.accountSetup === true;
    const actionLabel = accountSetup
        ? "Set your VIC systems password"
        : accountExists ? "Sign in and accept invitation" : "Create your account and accept invitation";
    const accountInstructions = accountSetup
        ? "Your school account is ready. Use the one-time code to set your password and access your account."
        : accountExists
        ? "Sign in with the invited email address to continue."
        : "Create an account from the link below. Your name and email address will be filled in for you.";
    const text = [
        `Hello ${fullName},`,
        "",
        accountSetup
            ? `${schoolName} created your VIC systems ${roleLabel} account.`
            : `${schoolName} invited you to join VIC systems as a ${roleLabel}.`,
        accountInstructions,
        `${accountSetup ? "Password setup" : "Invitation"} link: ${inviteUrl}`,
        "",
        accountSetup
            ? "Enter this one-time code to set your password:"
            : "If needed, enter this one-time claim code after signing in:",
        "",
        claimCode,
        "",
        `This code expires in 7 days. If you did not expect this ${accountSetup ? "account" : "invitation"}, you can ignore this email.`
    ].join("\n");
    await sendEmail({
        to: email,
        subject: accountSetup
            ? `Your ${schoolName} VIC systems account is ready`
            : `${schoolName} invited you to VIC systems`,
        text,
        html: `<p>Hello ${escapeHtml(fullName)},</p><p>${escapeHtml(accountSetup
            ? `${schoolName} created your VIC systems ${roleLabel} account.`
            : `${schoolName} invited you to join VIC systems as a ${roleLabel}.`)}</p><p>${escapeHtml(accountInstructions)}</p><p><a href="${escapeHtml(inviteUrl)}">${escapeHtml(actionLabel)}</a></p><p>${accountSetup ? "Enter this one-time code to set your password:" : "If needed, enter this one-time claim code after signing in:"}</p><p><strong>${escapeHtml(claimCode)}</strong></p><p>This code expires in 7 days. If you did not expect this ${accountSetup ? "account" : "invitation"}, you can ignore this email.</p>`
    });
}

async function sendSchoolAnnouncementEmail(email, announcement) {
    const schoolName = String(announcement.schoolName || "Your school");
    const title = String(announcement.title || "");
    const category = String(announcement.category || "announcement");
    const content = String(announcement.content || "");
    const updateUrl = String(announcement.updateUrl || "");
    const contentHtml = escapeHtml(content).replace(/\r?\n/g, "<br>");
    const text = [
        schoolName,
        `${category.charAt(0).toUpperCase()}${category.slice(1)}`,
        title,
        "",
        content,
        "",
        `View in VIC systems: ${updateUrl}`
    ].join("\n");
    await sendEmail({
        to: email,
        subject: `${schoolName}: ${title}`,
        text,
        html: `<p><strong>${escapeHtml(schoolName)}</strong> · ${escapeHtml(category)}</p><h2>${escapeHtml(title)}</h2><p>${contentHtml}</p><p><a href="${escapeHtml(updateUrl)}">View in VIC systems</a></p>`
    });
}

module.exports = {
    escapeHtml,
    getEmailConfig,
    getEmailMode,
    getAllowedRecipients,
    isRecipientAllowed,
    isConfigured,
    sendEmail,
    sendPasswordResetEmail,
    sendRosterInvitationEmail,
    sendSchoolAnnouncementEmail
};
