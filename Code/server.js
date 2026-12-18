const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { isDeepStrictEqual } = require("util");
const { legacyIdToUuid } = require("./Helpers/normalized_data_utils");


const { createClient } = require("@supabase/supabase-js");


const PORT = process.env.PORT || 3000;

const rootDir = path.join(__dirname, "..", "");

const storageFolder = path.join(rootDir, "Storage");
const filesFolder = path.join(storageFolder, "files");
const vicThemePath = path.join(__dirname, "vic-theme.json");
const versionPath = path.join(rootDir, "version.json");

fs.mkdirSync(storageFolder, { recursive: true });
fs.mkdirSync(filesFolder, { recursive: true });




const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY =
    process.env.SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SUPABASE_SECRET_KEY =
    process.env.SUPABASE_SECRET_KEY
    || process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "classwork-files";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_SCHOOL_UPDATE_IMAGE_BYTES = 10 * 1024 * 1024;
const SCHOOL_UPDATE_IMAGE_TYPES = new Map([
    ["image/avif", "avif"],
    ["image/gif", "gif"],
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"]
]);


function getSupabaseClientOrNull() {
    const key = SUPABASE_SECRET_KEY || SUPABASE_PUBLISHABLE_KEY;
    if (!SUPABASE_URL || !key) return null;
    return createClient(SUPABASE_URL, key, {
    auth: { persistSession: false }
  });
}


const supabase = getSupabaseClientOrNull();
const realtimeClients = new Set();

function requireSupabase() {
  if (!supabase) {
        throw new Error("Supabase env vars missing. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_SECRET_KEY).");
  }
  return supabase;
}

function getLocalVicTheme() {
    if (!fs.existsSync(vicThemePath)) return {};
    return JSON.parse(fs.readFileSync(vicThemePath, "utf8"));
}

function getVersion() {
    if (!fs.existsSync(versionPath)) {
        throw new Error("VERSION.json is missing.");
    }
    const version = JSON.parse(fs.readFileSync(versionPath, "utf8"));
    const expectedName = `Vic_${version.major}.${version.heavy}.${version.patch}`;
    if (version.version !== expectedName) {
        throw new Error("VERSION.json contains an invalid version name.");
    }
    return version;
}

async function getVicTheme() {
    if (!supabase) return getLocalVicTheme();
    const { data, error } = await supabase
        .from("global_settings")
        .select("value")
        .eq("key", "vic_theme")
        .maybeSingle();
    if (error) throw error;
    if (!data) return getLocalVicTheme();
    if (!data.value || typeof data.value !== "object" || Array.isArray(data.value)) {
        throw new Error("Stored VIC theme is invalid.");
    }
    return data.value;
}

async function requireAdministrator(req) {
    const user = await getAuthenticatedUser(req);
    if (String(user.status) !== "Administrator") {
        throw httpError("Administrator access required.", 403);
    }
    return user;
}

function getAdminSchoolConfiguration(schoolRow, settingsRow, themeRow) {
    const storedConfig = schoolRow.config_json && typeof schoolRow.config_json === "object"
        && !Array.isArray(schoolRow.config_json)
        ? schoolRow.config_json
        : {};
    const storedTheme = storedConfig.theme && typeof storedConfig.theme === "object"
        && !Array.isArray(storedConfig.theme)
        ? storedConfig.theme
        : {};
    const themeColumns = {
        primary: "primary_color",
        secondary: "secondary_color",
        accent: "accent_color",
        success: "success_color",
        warning: "warning_color",
        background: "background_color",
        text: "text_color"
    };
    const normalizedTheme = {};
    Object.entries(themeColumns).forEach(([key, column]) => {
        const value = themeRow?.[column];
        if (typeof value === "string" && value.trim()) normalizedTheme[key] = value;
    });
    const location = typeof settingsRow?.location === "string" && settingsRow.location.trim()
        ? settingsRow.location
        : storedConfig.location;
    const gradeFields = Array.isArray(settingsRow?.grade_fields) && settingsRow.grade_fields.length
        ? settingsRow.grade_fields
        : storedConfig.gradeFields;
    const apiEndpoint = typeof settingsRow?.api_endpoint === "string" && settingsRow.api_endpoint.trim()
        ? settingsRow.api_endpoint
        : storedConfig.apiEndpoint;

    return {
        school: {
            id: schoolRow.id,
            name: schoolRow.name,
            logo_url: schoolRow.logo_url
        },
        config_json: {
            ...storedConfig,
            schoolName: schoolRow.name || storedConfig.schoolName || "",
            location: location ?? "",
            gradeFields: gradeFields ?? [],
            apiEndpoint: apiEndpoint ?? "",
            theme: { ...storedTheme, ...normalizedTheme }
        }
    };
}

async function saveSchoolConfiguration(schoolId, configJson) {
    const theme = configJson.theme && typeof configJson.theme === "object" && !Array.isArray(configJson.theme)
        ? configJson.theme
        : {};
    const normalizedSettings = {
        school_id: schoolId,
        location: typeof configJson.location === "string" ? configJson.location.trim() || null : null,
        grade_fields: Array.isArray(configJson.gradeFields)
            ? configJson.gradeFields.filter((field) => typeof field === "string").map((field) => field.trim()).filter(Boolean)
            : [],
        api_endpoint: typeof configJson.apiEndpoint === "string" ? configJson.apiEndpoint.trim() || null : null
    };
    const normalizedTheme = {
        school_id: schoolId,
        primary_color: typeof theme.primary === "string" ? theme.primary.trim() || null : null,
        secondary_color: typeof theme.secondary === "string" ? theme.secondary.trim() || null : null,
        accent_color: typeof theme.accent === "string" ? theme.accent.trim() || null : null,
        success_color: typeof theme.success === "string" ? theme.success.trim() || null : null,
        warning_color: typeof theme.warning === "string" ? theme.warning.trim() || null : null,
        background_color: typeof theme.background === "string" ? theme.background.trim() || null : null,
        text_color: typeof theme.text === "string" ? theme.text.trim() || null : null
    };
    const { error: settingsError } = await supabase
        .from("school_settings")
        .upsert(normalizedSettings, { onConflict: "school_id" });
    if (settingsError) throw settingsError;
    const { error: themeError } = await supabase
        .from("school_themes")
        .upsert(normalizedTheme, { onConflict: "school_id" });
    if (themeError) throw themeError;

    const schoolUpdates = { config_json: configJson };
    const schoolName = typeof configJson.schoolName === "string" ? configJson.schoolName.trim() : "";
    if (schoolName) schoolUpdates.name = schoolName;
    const { error: schoolError } = await supabase
        .from("schools")
        .update(schoolUpdates)
        .eq("id", schoolId);
    if (schoolError) throw schoolError;
}

async function initializeDatabase() {
    // Only ensure local folders exist. Users are stored in Supabase now.
    fs.mkdirSync(storageFolder, { recursive: true });
    fs.mkdirSync(filesFolder, { recursive: true });
}

async function getPagedRows(queryFactory, orderColumns = []) {
    const pageSize = 500;
    const rows = [];
    for (let from = 0; ; from += pageSize) {
        let query = queryFactory();
        for (const column of orderColumns) {
            query = query.order(column, { ascending: true });
        }
        const { data, error } = await query.range(from, from + pageSize - 1);
        if (error) throw error;
        const page = data || [];
        rows.push(...page);
        if (page.length < pageSize) return rows;
    }
}

async function getAllRows(table, columns, orderColumns) {
    return getPagedRows(() => supabase.from(table).select(columns), orderColumns);
}

async function getAdminUserData(req) {
    const user = await getAuthenticatedUser(req);
    const columns = "id, email, name, status, school_id, createdAt, lastSignedIn";
    if (String(user.status) === "Administrator") {
        const users = await getAllRows("users", columns, ["id"]);
        return users.map((account) => ({ ...account, status: normalizeUserStatus(account.status) }));
    }
    if (String(user.status) !== "School Administrator") {
        throw httpError("Administrator access required.", 403);
    }

    const schoolId = await getAuthorizedSchoolId(req, user, req.headers["x-school-id"]);
    await requireSchoolAdministratorMembership(user, schoolId);
    const memberships = await getPagedRows(
        () => requireSupabase().from("school_memberships")
            .select("user_id")
            .eq("school_id", schoolId)
            .eq("status", "active"),
        ["user_id"]
    );
    const userIds = [...new Set(memberships.map((membership) => String(membership.user_id)))];
    if (!userIds.length) return [];

    const users = await getPagedRows(
        () => requireSupabase().from("users").select(columns).in("id", userIds),
        ["id"]
    );
    return users.map((account) => ({ ...account, status: normalizeUserStatus(account.status) }));
}

function httpError(message, statusCode) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

async function getAuthenticatedUser(req) {
    const email = getSessionEmail(req);
    const { data: user, error } = await requireSupabase()
        .from("users")
        .select("id, email, name, status, school_id, preferences, createdAt, lastSignedIn")
        .ilike("email", email)
        .maybeSingle();
    if (error) throw error;
    if (!user) throw httpError("User account not found.", 401);
    user.status = normalizeUserStatus(user.status);
    return user;
}

function normalizeUserStatus(status) {
    const value = String(status || "Student");
    if (value === "Admin" || value === "Global Administrator") return "Administrator";
    if (value === "SA" || value === "School Admin") return "School Administrator";
    return value;
}

function isGlobalAdministratorUser(user) {
    return String(user?.status || "") === "Administrator";
}

async function getActiveSchoolMembership(userId, schoolId) {
    const { data: membership, error } = await requireSupabase()
        .from("school_memberships")
        .select("school_id, role")
        .eq("user_id", userId)
        .eq("school_id", schoolId)
        .eq("status", "active")
        .maybeSingle();
    if (error) throw error;
    return membership;
}

async function hasSchoolAdministratorAccess(user, schoolId) {
    if (isGlobalAdministratorUser(user)) return true;
    if (String(user.status) !== "School Administrator") return false;
    const membership = await getActiveSchoolMembership(user.id, schoolId);
    return String(membership?.role || "") === "school_admin";
}

async function requireSchoolAdministratorMembership(user, schoolId) {
    if (!await hasSchoolAdministratorAccess(user, schoolId)) {
        throw httpError("School Administrator access is required for this school.", 403);
    }
}

async function getAuthorizedSchoolId(req, user, requestedSchoolId) {
    let schoolId = String(requestedSchoolId || req.headers["x-school-id"] || user.school_id || "").trim();
    if (!schoolId) {
        const { data: membership, error } = await requireSupabase()
            .from("school_memberships")
            .select("school_id")
            .eq("user_id", user.id)
            .eq("status", "active")
            .order("school_id", { ascending: true })
            .limit(1)
            .maybeSingle();
        if (error) throw error;
        schoolId = String(membership?.school_id || "");
    }
    if (!schoolId) throw httpError("Join a school before using classes.", 403);

    const membership = await getActiveSchoolMembership(user.id, schoolId);
    if (!membership) throw httpError("You do not have access to this school.", 403);
    return schoolId;
}

async function readJsonBody(req) {
    const buffer = await readRequestBuffer(req, 2 * 1024 * 1024);
    try {
        return JSON.parse(buffer.toString("utf8") || "{}");
    } catch {
        throw httpError("Invalid JSON request body.", 400);
    }
}

function parseCsvText(csvText) {
    const text = String(csvText || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (character === "\"") {
            if (inQuotes && text[index + 1] === "\"") {
                field += "\"";
                index += 1;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (character === "," && !inQuotes) {
            row.push(field);
            field = "";
        } else if ((character === "\n" || character === "\r") && !inQuotes) {
            if (character === "\r" && text[index + 1] === "\n") index += 1;
            row.push(field);
            if (row.some((value) => String(value).trim())) rows.push(row);
            row = [];
            field = "";
        } else {
            field += character;
        }
    }

    if (inQuotes) throw httpError("The CSV contains an unterminated quoted field.", 400);
    row.push(field);
    if (row.some((value) => String(value).trim())) rows.push(row);
    if (!rows.length) throw httpError("The CSV is empty.", 400);

    const headers = rows.shift().map((header, index) =>
        String(header || `column_${index + 1}`).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")
    );
    if (new Set(headers).size !== headers.length) {
        throw httpError("The CSV contains duplicate column names.", 400);
    }

    return rows.map((values, index) => {
        const record = { __rowNumber: index + 2 };
        headers.forEach((header, columnIndex) => {
            record[header] = String(values[columnIndex] || "").trim();
        });
        return record;
    });
}

function normalizeRosterRow(record, columnMap = {}) {
    const get = (canonicalName) => {
        const sourceName = columnMap[canonicalName] || canonicalName;
        return String(record[sourceName] || "").trim();
    };
    return {
        full_name: get("full_name"),
        email: get("email").toLowerCase(),
        student_id: get("student_id"),
        form: get("form"),
        stream: get("stream"),
        subjects: get("subjects").split(",").map((value) => value.trim()).filter(Boolean),
        class_code: get("class_code"),
        phone: get("phone"),
        preferred_name: get("preferred_name")
    };
}

function generateClaimCode() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.randomBytes(10);
    return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function encryptClaimCode(code) {
    const key = crypto.createHash("sha256").update(getSessionSecret()).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(String(code), "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([iv, authTag, encrypted]).toString("base64");
}

function decryptClaimCode(encryptedCode) {
    const buffer = Buffer.from(String(encryptedCode || ""), "base64");
    if (buffer.length < 28) throw httpError("The stored claim code is invalid.", 500);
    const candidates = [
        process.env.CLAIM_CODE_ENCRYPTION_KEY,
        process.env.SESSION_SECRET,
        SUPABASE_SECRET_KEY,
        process.env.SUPABASE_SERVICE_ROLE_KEY
    ].filter(Boolean);
    const iv = buffer.subarray(0, 12);
    const authTag = buffer.subarray(12, 28);
    const encrypted = buffer.subarray(28);
    let lastError = null;
    for (const secret of [...new Set(candidates)]) {
        try {
            const key = crypto.createHash("sha256").update(String(secret)).digest();
            const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
            decipher.setAuthTag(authTag);
            return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
        } catch (error) {
            lastError = error;
        }
    }
    console.error("Claim code decryption failed:", lastError?.message || "Unknown key mismatch");
    throw httpError("The claim code could not be decrypted. The server encryption key changed.", 500);
}

async function listClassesForUser(user, schoolId) {
    const isStudent = String(user.status) === "Student";
    const isAdministrator = await hasSchoolAdministratorAccess(user, schoolId);
    const classRows = await getPagedRows(() => {
        let query = requireSupabase()
            .from("classes")
            .select("id, school_id, name, subject, created_by, created_at")
            .eq("school_id", schoolId);
        if (!isStudent && !isAdministrator) query = query.eq("created_by", user.id);
        return query;
    }, ["id"]);
    const classIds = classRows.map((classRow) => classRow.id);
    if (!classIds.length) return [];

    const [members, requests] = await Promise.all([
        getPagedRows(
            () => requireSupabase().from("class_members").select("class_id, user_id, role").in("class_id", classIds),
            ["class_id", "user_id"]
        ),
        getPagedRows(() => {
            let query = requireSupabase()
                .from("class_join_requests")
                .select("id, class_id, student_id, status, requested_at")
                .in("class_id", classIds);
            if (isStudent) query = query.eq("student_id", user.id);
            else query = query.eq("status", "pending");
            return query;
        }, ["class_id", "requested_at"])
    ]);

    const userIds = [...new Set([
        ...classRows.map((classRow) => String(classRow.created_by)),
        ...members.map((member) => String(member.user_id)),
        ...requests.map((request) => String(request.student_id))
    ])];
    const relatedUsers = userIds.length
        ? await getPagedRows(
            () => requireSupabase().from("users").select("id, email, name, status").in("id", userIds),
            ["id"]
        )
        : [];
    const usersById = new Map(relatedUsers.map((relatedUser) => [String(relatedUser.id), relatedUser]));
    const membersByClass = new Map();
    for (const member of members) {
        const classId = String(member.class_id);
        if (!membersByClass.has(classId)) membersByClass.set(classId, []);
        membersByClass.get(classId).push(member);
    }
    const requestsByClass = new Map();
    for (const request of requests) {
        const classId = String(request.class_id);
        if (!requestsByClass.has(classId)) requestsByClass.set(classId, []);
        requestsByClass.get(classId).push(request);
    }

    return classRows.map((classRow) => {
        const classId = String(classRow.id);
        const classMembers = membersByClass.get(classId) || [];
        const classRequests = requestsByClass.get(classId) || [];
        const teacher = usersById.get(String(classRow.created_by));
        return {
            id: classRow.id,
            school_id: classRow.school_id,
            name: classRow.name,
            subject: classRow.subject || "",
            createdAt: classRow.created_at,
            teacher: teacher ? { email: teacher.email, name: teacher.name } : null,
            studentCount: classMembers.filter((member) => String(member.role).toLowerCase() === "student").length,
            isEnrolled: classMembers.some((member) =>
                String(member.user_id) === String(user.id) && String(member.role).toLowerCase() === "student"
            ),
            hasPendingRequest: classRequests.some((request) =>
                String(request.student_id) === String(user.id) && request.status === "pending"
            ),
            pendingRequests: isStudent ? [] : classRequests
                .filter((request) => request.status === "pending")
                .map((request) => {
                    const student = usersById.get(String(request.student_id));
                    return {
                        id: request.id,
                        studentEmail: student?.email || "",
                        studentName: student?.name || student?.email || "Student",
                        requestedAt: request.requested_at
                    };
                })
        };
    });
}

async function getClassDetails(classRow, viewer) {
    const [members, classwork, quizzes] = await Promise.all([
        getPagedRows(
            () => requireSupabase().from("class_members").select("user_id, role").eq("class_id", classRow.id),
            ["user_id"]
        ),
        getPagedRows(
            () => requireSupabase().from("classwork").select("id, title").eq("class_id", classRow.id),
            ["title", "id"]
        ),
        getPagedRows(
            () => requireSupabase().from("quizzes")
                .select("id, grade_field, show_grades, published, version, created_at")
                .eq("class_id", classRow.id)
                .eq("published", true),
            ["created_at", "id"]
        )
    ]);
    const isOwner = String(classRow.created_by) === String(viewer.id);
    const isAdministrator = await hasSchoolAdministratorAccess(viewer, classRow.school_id);
    const canManage = isOwner || isAdministrator;
    const viewerMembership = members.find((member) => String(member.user_id) === String(viewer.id));
    if (!canManage && !viewerMembership) throw httpError("You do not have access to this class.", 403);

    const requestQuery = () => {
        let query = requireSupabase()
            .from("class_join_requests")
            .select("id, student_id, status, requested_at")
            .eq("class_id", classRow.id);
        query = query.eq("status", "pending");
        if (!canManage) query = query.eq("student_id", viewer.id);
        return query;
    };
    const [requests, grades, quizAttempts] = await Promise.all([
        getPagedRows(requestQuery, ["requested_at", "id"]),
        classwork.length
            ? getPagedRows(() => {
                let query = requireSupabase()
                    .from("grades")
                    .select("classwork_id, student_id, score")
                    .in("classwork_id", classwork.map((item) => item.id));
                if (!canManage) query = query.eq("student_id", viewer.id);
                return query;
            }, ["student_id", "classwork_id"])
            : Promise.resolve([]),
        quizzes.length
            ? getPagedRows(() => {
                let query = requireSupabase()
                    .from("quiz_attempts")
                    .select("quiz_id, student_id, version, points_earned, points_possible");
                if (!canManage) query = query.eq("student_id", viewer.id);
                return query.in("quiz_id", quizzes.map((quiz) => quiz.id));
            }, ["quiz_id", "student_id", "version"])
            : Promise.resolve([])
    ]);

    const userIds = [...new Set([
        String(classRow.created_by),
        ...members.map((member) => String(member.user_id)),
        ...requests.map((request) => String(request.student_id))
    ])];
    const relatedUsers = await getPagedRows(
        () => requireSupabase().from("users").select("id, email, name, status").in("id", userIds),
        ["id"]
    );
    const usersById = new Map(relatedUsers.map((user) => [String(user.id), user]));
    const teacher = usersById.get(String(classRow.created_by));
    const studentGrades = {};
    const classworkById = new Map(classwork.map((item) => [String(item.id), item]));
    for (const grade of grades) {
        const student = usersById.get(String(grade.student_id));
        const work = classworkById.get(String(grade.classwork_id));
        if (!student?.email || !work?.title) continue;
        const email = String(student.email).toLowerCase();
        if (!studentGrades[email]) studentGrades[email] = {};
        studentGrades[email][work.title] = grade.score === null || grade.score === undefined ? "" : String(grade.score);
    }

    const currentQuizzes = new Map(quizzes.map((quiz) => [String(quiz.id), quiz]));
    const quizGradeFields = [...new Set(quizzes.map((quiz) => String(quiz.grade_field)))];
    const quizTotals = new Map();
    for (const member of members.filter((item) => String(item.role).toLowerCase() === "student")) {
        const student = usersById.get(String(member.user_id));
        if (!student?.email) continue;
        const email = String(student.email).toLowerCase();
        if (!studentGrades[email]) studentGrades[email] = {};
        quizGradeFields.forEach((field) => delete studentGrades[email][field]);
    }
    for (const attempt of quizAttempts) {
        const quiz = currentQuizzes.get(String(attempt.quiz_id));
        if (!quiz || Number(attempt.version) !== Number(quiz.version) || (!canManage && !quiz.show_grades)) continue;
        const key = `${attempt.student_id}:${quiz.grade_field}`;
        const total = quizTotals.get(key) || { studentId: attempt.student_id, field: quiz.grade_field, earned: 0, possible: 0 };
        total.earned += Number(attempt.points_earned);
        total.possible += Number(attempt.points_possible);
        quizTotals.set(key, total);
    }
    for (const total of quizTotals.values()) {
        const student = usersById.get(String(total.studentId));
        if (!student?.email || total.possible <= 0) continue;
        const email = String(student.email).toLowerCase();
        if (!studentGrades[email]) studentGrades[email] = {};
        studentGrades[email][total.field] = String(Number(((total.earned / total.possible) * 100).toFixed(2)));
    }
    const hiddenQuizGradeFields = canManage
        ? []
        : [...new Set(quizzes.filter((quiz) => !quiz.show_grades).map((quiz) => String(quiz.grade_field)))];
    if (!canManage) {
        const email = String(viewer.email).toLowerCase();
        hiddenQuizGradeFields.forEach((field) => {
            if (studentGrades[email]) delete studentGrades[email][field];
        });
    }

    return {
        id: classRow.id,
        school_id: classRow.school_id,
        name: classRow.name,
        subject: classRow.subject || "",
        createdAt: classRow.created_at,
        teacher: teacher ? { id: teacher.id, email: teacher.email, name: teacher.name } : null,
        canManage,
        quizGradeFields,
        hiddenQuizGradeFields,
        students: canManage ? members
            .filter((member) => String(member.role).toLowerCase() === "student")
            .map((member) => usersById.get(String(member.user_id)))
            .filter(Boolean)
            .map((student) => ({ id: student.id, email: student.email, name: student.name })) : [],
        pendingRequests: canManage ? requests.filter((request) => request.status === "pending").map((request) => {
            const student = usersById.get(String(request.student_id));
            return { id: request.id, studentEmail: student?.email || "", studentName: student?.name || "Student", requestedAt: request.requested_at };
        }) : [],
        isEnrolled: Boolean(viewerMembership && String(viewerMembership.role).toLowerCase() === "student"),
        studentGrades
    };
}

async function getQuizAccess(user, classRow) {
    const isOwner = String(classRow.created_by) === String(user.id);
    const canManage = isOwner || await hasSchoolAdministratorAccess(user, classRow.school_id);
    const { data: membership, error } = await requireSupabase()
        .from("class_members")
        .select("role")
        .eq("class_id", classRow.id)
        .eq("user_id", user.id)
        .maybeSingle();
    if (error) throw error;
    const isStudent = String(membership?.role || "").toLowerCase() === "student"
        && String(user.status) === "Student";
    if (!canManage && !isStudent) throw httpError("You do not have access to this class's quizzes.", 403);
    return { canManage, isStudent };
}

async function getWeightedGradeConfiguration(schoolId, classId = null) {
    const [{ data: schoolSettings, error: schoolError }, { data: classSettings, error: classError }] = await Promise.all([
        requireSupabase().from("school_grade_settings").select("*").eq("school_id", schoolId).maybeSingle(),
        classId
            ? requireSupabase().from("class_grade_settings").select("*").eq("class_id", classId).maybeSingle()
            : Promise.resolve({ data: null, error: null })
    ]);
    if (schoolError) throw schoolError;
    if (classError) throw classError;
    const schoolConfig = schoolSettings || {
        coursework_name: "Coursework",
        coursework_weight: 40,
        exam_name: "Exam",
        exam_weight: 60,
        rounding_places: 1,
        numeric_scale: 100,
        letter_scale: [
            { grade: "A", minimum: 80 },
            { grade: "B", minimum: 65 },
            { grade: "C", minimum: 50 },
            { grade: "D", minimum: 40 },
            { grade: "F", minimum: 0 }
        ],
        report_fields: ["subject_total", "coursework_average", "exam_result", "term_average", "overall_average", "letter_grade", "rank", "teacher_comment", "printable_report"]
    };
    return {
        courseworkName: classSettings?.coursework_name || schoolConfig.coursework_name,
        courseworkWeight: classSettings?.coursework_weight === null || classSettings?.coursework_weight === undefined
            ? Number(schoolConfig.coursework_weight)
            : Number(classSettings.coursework_weight),
        examName: classSettings?.exam_name || schoolConfig.exam_name,
        examWeight: classSettings?.exam_weight === null || classSettings?.exam_weight === undefined
            ? Number(schoolConfig.exam_weight)
            : Number(classSettings.exam_weight),
        roundingPlaces: Number(schoolConfig.rounding_places),
        numericScale: Number(schoolConfig.numeric_scale),
        letterScale: Array.isArray(schoolConfig.letter_scale) ? schoolConfig.letter_scale : [],
        reportFields: Array.isArray(schoolConfig.report_fields) ? schoolConfig.report_fields : []
    };
}

function validateWeightTotal(courseworkWeight, examWeight) {
    const total = Number(courseworkWeight) + Number(examWeight);
    if (total !== 100) throw httpError("Coursework and Exam weights must add up to 100%.", 400);
}

function roundGrade(value, places = 1) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0;
    const factor = 10 ** Number(places);
    return Math.round((numeric + Number.EPSILON) * factor) / factor;
}

function getLetterGrade(score, letterScale) {
    for (const entry of [...letterScale].sort((a, b) => Number(b.minimum) - Number(a.minimum))) {
        if (Number(score) >= Number(entry.minimum)) return String(entry.grade);
    }
    return "";
}

async function getClassWeightedGradeData(classRow, studentGrades, quizTotals) {
    const config = await getWeightedGradeConfiguration(classRow.school_id, classRow.id);
    validateWeightTotal(config.courseworkWeight, config.examWeight);
    const rows = [];
    for (const [email, grades] of Object.entries(studentGrades)) {
        const courseworkValues = [];
        const examValues = [];
        for (const [field, score] of Object.entries(grades || {})) {
            const numeric = Number(score);
            if (!Number.isFinite(numeric)) continue;
            if (String(field).toLowerCase() === String(config.courseworkName).toLowerCase()) courseworkValues.push(numeric);
            else if (String(field).toLowerCase() === String(config.examName).toLowerCase()) examValues.push(numeric);
        }
        const courseworkAverage = courseworkValues.length
            ? roundGrade(courseworkValues.reduce((sum, value) => sum + value, 0) / courseworkValues.length, config.roundingPlaces)
            : null;
        const examResult = examValues.length
            ? roundGrade(examValues.reduce((sum, value) => sum + value, 0) / examValues.length, config.roundingPlaces)
            : null;
        const subjectTotal = roundGrade(
            (courseworkAverage === null ? 0 : courseworkAverage * config.courseworkWeight / 100)
            + (examResult === null ? 0 : examResult * config.examWeight / 100),
            config.roundingPlaces
        );
        rows.push({
            email,
            courseworkAverage,
            examResult,
            subjectTotal,
            letterGrade: getLetterGrade(subjectTotal, config.letterScale)
        });
    }
    rows.sort((a, b) => b.subjectTotal - a.subjectTotal);
    rows.forEach((row, index) => { row.classRank = index + 1; });
    return { config, rows };
}

async function getSchoolGradeFields(schoolId) {
    const [{ data: school, error: schoolError }, { data: settings, error: settingsError }] = await Promise.all([
        requireSupabase().from("schools").select("config_json").eq("id", schoolId).maybeSingle(),
        requireSupabase().from("school_settings").select("grade_fields").eq("school_id", schoolId).maybeSingle()
    ]);
    if (schoolError) throw schoolError;
    if (settingsError) throw settingsError;
    const storedFields = school?.config_json?.gradeFields;
    const rawFields = Array.isArray(settings?.grade_fields) && settings.grade_fields.length
        ? settings.grade_fields
        : Array.isArray(storedFields) && storedFields.length
            ? storedFields
            : ["Test", "Test1", "Test2", "Test3", "Exam"];
    return [...new Set(rawFields.map((field) => String(field || "").trim()).filter(Boolean))];
}

function normalizeQuizQuestions(questions) {
    if (!Array.isArray(questions) || questions.length < 1 || questions.length > 50) {
        throw httpError("A quiz must contain between 1 and 50 questions.", 400);
    }
    return questions.map((question, index) => {
        const prompt = typeof question?.prompt === "string" ? question.prompt.trim() : "";
        const options = Array.isArray(question?.options)
            ? question.options.map((option) => typeof option === "string" ? option.trim() : "")
            : [];
        const correctIndex = question?.correctIndex;
        const points = question?.points;
        if (!prompt || prompt.length > 1000) {
            throw httpError(`Question ${index + 1} needs a prompt of 1 to 1000 characters.`, 400);
        }
        if (options.length !== 4 || options.some((option) => !option || option.length > 500)) {
            throw httpError(`Question ${index + 1} needs four answer choices, each no longer than 500 characters.`, 400);
        }
        if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
            throw httpError(`Choose the correct answer for question ${index + 1}.`, 400);
        }
        if (!Number.isFinite(points) || points <= 0 || points > 10000) {
            throw httpError(`Question ${index + 1} must be worth more than 0 and no more than 10,000 points.`, 400);
        }
        return { id: crypto.randomUUID(), prompt, options, correctIndex, points };
    });
}

function normalizeQuizDate(value, label) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    if (typeof value !== "string") throw httpError(`${label} must be a valid date and time.`, 400);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw httpError(`${label} must be a valid date and time.`, 400);
    return date.toISOString();
}

function isQuizOpen(quiz, now = Date.now()) {
    const opensAt = quiz.open_at ? new Date(quiz.open_at).getTime() : null;
    const closesAt = quiz.close_at ? new Date(quiz.close_at).getTime() : null;
    return (!opensAt || now >= opensAt) && (!closesAt || now <= closesAt);
}


function setCorsHeaders(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-File-Name, X-School-Id, X-Class-Id");
}

function sendJson(res, statusCode, data) {
    const body = JSON.stringify(data, null, 4);
    res.writeHead(statusCode, {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body, "utf8"),
        "Access-Control-Allow-Origin": "*"
    });
    res.end(body);
}

function hashPassword(password) {
    return crypto.createHash("sha256").update(String(password)).digest("hex");
}

function getSessionSecret() {
    const secret = process.env.SESSION_SECRET || SUPABASE_SECRET_KEY;
    if (!secret) throw new Error("Set SESSION_SECRET or SUPABASE_SECRET_KEY to enable signed sessions.");
    return secret;
}

function createSessionToken(email) {
    const encodedClaims = Buffer.from(JSON.stringify({
        email: String(email).toLowerCase(),
        expiresAt: Date.now() + (7 * 24 * 60 * 60 * 1000)
    })).toString("base64url");
    const signature = crypto.createHmac("sha256", getSessionSecret()).update(encodedClaims).digest("base64url");
    return `${encodedClaims}.${signature}`;
}

function getSessionEmail(req) {
    const authorization = String(req.headers.authorization || "");
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const [encodedClaims, signature, extra] = token.split(".");
    if (!encodedClaims || !signature || extra) {
        const error = new Error("Sign in to access this resource.");
        error.statusCode = 401;
        throw error;
    }

    const expected = crypto.createHmac("sha256", getSessionSecret()).update(encodedClaims).digest();
    let supplied;
    try {
        supplied = Buffer.from(signature, "base64url");
    } catch {
        supplied = Buffer.alloc(0);
    }
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
        const error = new Error("Invalid sign-in session.");
        error.statusCode = 401;
        throw error;
    }

    try {
        const claims = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8"));
        if (!claims.email || claims.expiresAt < Date.now()) throw new Error("Expired session");
        return String(claims.email).toLowerCase();
    } catch {
        const error = new Error("Sign in again to access this resource.");
        error.statusCode = 401;
        throw error;
    }
}

async function getStorageScope(req) {
    const user = await getAuthenticatedUser(req);
    const schoolId = await getAuthorizedSchoolId(req, user, req.headers["x-school-id"]);

    const classId = String(req.headers["x-class-id"] || "").trim();
    const isAdministrator = await hasSchoolAdministratorAccess(user, schoolId);
    if (!classId) {
        return { user, schoolId, prefix: `schools/${schoolId}/users/${user.id}`, canWrite: true };
    }
    if (!isUuid(classId)) throw httpError("Invalid class identifier.", 400);

    const [{ data: classRow, error: classError }, { data: membership, error: membershipError }] = await Promise.all([
        supabase.from("classes").select("id, school_id, created_by").eq("id", classId).maybeSingle(),
        supabase.from("class_members").select("class_id, role").eq("class_id", classId).eq("user_id", user.id).maybeSingle()
    ]);
    if (classError) throw classError;
    if (membershipError) throw membershipError;
    if (!classRow || String(classRow.school_id) !== String(schoolId)) {
        const error = new Error("Class not found in this school.");
        error.statusCode = 404;
        throw error;
    }

    const ownsClass = String(classRow.created_by) === String(user.id);
    const isMember = Boolean(membership);
    if (!ownsClass && !isMember && !isAdministrator) {
        const error = new Error("You do not have access to this class.");
        error.statusCode = 403;
        throw error;
    }
    if (req.method === "POST" && !ownsClass && !isAdministrator) {
        const error = new Error("Only the class teacher or a school administrator can upload class files.");
        error.statusCode = 403;
        throw error;
    }
    if (req.method === "DELETE" && !ownsClass && !isAdministrator) {
        const error = new Error("Only the class teacher or a school administrator can delete class files.");
        error.statusCode = 403;
        throw error;
    }

    return {
        user,
        schoolId,
        prefix: `schools/${schoolId}/classes/${classId}`,
        canWrite: ownsClass || isAdministrator
    };
}

function validateSchoolUpdateImagePath(value, schoolId) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const imagePath = String(value || "").trim();
    const prefix = `schools/${schoolId}/announcements/`;
    const filename = imagePath.startsWith(prefix) ? imagePath.slice(prefix.length) : "";
    if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..") || imagePath.length > 500) {
        throw httpError("A valid image for this school is required.", 400);
    }
    return imagePath;
}

function hasValidSchoolUpdateImageSignature(buffer, contentType) {
    if (contentType === "image/jpeg") {
        return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }
    if (contentType === "image/png") {
        return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (contentType === "image/gif") {
        return buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6));
    }
    if (contentType === "image/webp") {
        return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
    }
    if (contentType === "image/avif") {
        const brand = buffer.toString("ascii", 8, 12);
        return buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp" && ["avif", "avis"].includes(brand);
    }
    return false;
}

async function requireSchoolUpdateAdministrator(user, schoolId) {
    if (String(user.status) !== "School Administrator") {
        throw httpError("Only school administrators can manage school updates.", 403);
    }
    const { data: membership, error } = await supabase
        .from("school_memberships")
        .select("role")
        .eq("user_id", user.id)
        .eq("school_id", schoolId)
        .eq("status", "active")
        .maybeSingle();
    if (error) throw error;
    if (String(membership?.role || "") !== "school_admin") {
        throw httpError("School administrator membership is required to manage updates.", 403);
    }
}

function readRequestBuffer(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let exceeded = false;
        req.on("data", (chunk) => {
            if (exceeded) return;
            size += chunk.length;
            if (size > maxBytes) {
                exceeded = true;
                const error = new Error(`Files must be ${Math.floor(maxBytes / (1024 * 1024))} MB or smaller.`);
                error.statusCode = 413;
                reject(error);
                req.resume();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => {
            if (!exceeded) resolve(Buffer.concat(chunks));
        });
        req.on("error", reject);
    });
}

function getSchoolMembershipRole(status) {
    const roleMap = {
        Student: "student",
        Teacher: "teacher",
        "School Administrator": "school_admin",
        Administrator: "administrator"
    };
    return roleMap[normalizeUserStatus(status)] || null;
}

function sanitizeUserForClient(user) {
    if (!user || typeof user !== 'object') return null;
    const sanitized = {
        email: String(user.email || "").toLowerCase(),
        name: String(user.name || ""),
        status: normalizeUserStatus(user.status),
        school_id: user.school_id || null,
        preferences: typeof user.preferences === 'object' ? user.preferences : {},
        createdAt: String(user.createdAt || ""),
        lastSignedIn: String(user.lastSignedIn || "")
    };
    return sanitized;
}

function sendStaticFile(res, filePath) {
    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(404, { "Content-Type": "text/plain" });
            res.end("Not found");
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = {
            ".html": "text/html",
            ".js": "application/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".mp4": "video/mp4",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".gif": "image/gif",
            ".svg": "image/svg+xml"
        }[ext] || "application/octet-stream";

        const headers = { "Content-Type": contentType };
        if (ext === ".html" || ext === ".js") headers["Cache-Control"] = "no-cache, must-revalidate";
        res.writeHead(200, headers);
        res.end(content);
    });
}

function sanitizeFileName(filename) {
    if (typeof filename !== "string") {
        throw new Error("Filename must be a string");
    }
    const safeName = path.basename(filename);
    if (!safeName || safeName !== filename || safeName.includes("..") || safeName.includes("/") || safeName.includes("\\")) {
        throw new Error("Invalid filename");
    }
    return safeName;
}

function getFilePath(filename) {
    const cleanName = sanitizeFileName(filename);
    return path.join(filesFolder, cleanName);
}

function listStoredFiles() {
    return fs.readdirSync(filesFolder).filter((item) => {
        const itemPath = path.join(filesFolder, item);
        return fs.existsSync(itemPath) && fs.statSync(itemPath).isFile();
    });
}

function saveFileFromBase64(filename, base64Data) {
    const filePath = getFilePath(filename);
    const buffer = Buffer.from(base64Data || "", "base64");
    fs.writeFileSync(filePath, buffer);
    return { filename, size: buffer.length };
}

function readFileAsBase64(filename) {
    const filePath = getFilePath(filename);
    if (!fs.existsSync(filePath)) {
        throw new Error("File not found");
    }
    const fileBuffer = fs.readFileSync(filePath);
    return fileBuffer.toString("base64");
}

function deleteStoredFile(filename) {
    const filePath = getFilePath(filename);
    if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
    }
}

function broadcastRealtimeChange(change) {
    const row = change.new && Object.keys(change.new).length ? change.new : (change.old || {});
    const schoolId = row.school_id || (change.table === "schools" ? row.id : null);
    for (const client of realtimeClients) {
        if (!schoolId || String(client.schoolId) === String(schoolId)) {
            client.response.write("event: update\ndata: {}\n\n");
        }
    }
}

function initializeRealtime() {
    if (!supabase) return;
    const tables = [
        "users",
        "schools",
        "school_memberships",
        "school_join_requests",
        "classes",
        "class_members",
        "class_join_requests",
        "classwork",
        "grades",
        "school_settings",
        "school_themes",
        "school_announcements"
    ];
    let channel = supabase.channel("lms-live-updates");
    tables.forEach((table) => {
        channel = channel.on("postgres_changes", {
            event: "*",
            schema: "public",
            table
        }, broadcastRealtimeChange);
    });
    channel.subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            console.error(`Supabase Realtime subscription status: ${status}`);
        } else if (status === "SUBSCRIBED") {
            console.log("Supabase Realtime connected.");
        }
    });
}

function handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === "/favicon.ico") {
        res.writeHead(204, { "Content-Type": "image/x-icon" });
        res.end();
        return;
    }

    if (pathname === "/Docs/doc.html" || pathname.startsWith("/Docs/")) {
        const relativePath = pathname.replace(/^\/Docs\//, "");
        const docsFile = path.resolve(rootDir, "Docs", relativePath);
        if (!docsFile.startsWith(path.resolve(rootDir, "Docs") + path.sep)) {
            res.writeHead(403, { "Content-Type": "text/plain" });
            res.end("Forbidden");
            return;
        }
        if (fs.existsSync(docsFile) && fs.statSync(docsFile).isFile()) {
            sendStaticFile(res, docsFile);
            return;
        }
    }

    if (pathname === "/Storage/Image_assets" || pathname.startsWith("/Storage/Image_assets/")) {
        const relativePath = pathname.replace(/^\/Storage\/Image_assets\/?/, "");
        const assetsRoot = path.resolve(rootDir, "Storage", "Image_assets");
        const assetFile = path.resolve(assetsRoot, relativePath);
        if (!assetFile.startsWith(assetsRoot + path.sep)) {
            res.writeHead(403, { "Content-Type": "text/plain" });
            res.end("Forbidden");
            return;
        }
        if (fs.existsSync(assetFile) && fs.statSync(assetFile).isFile()) {
            sendStaticFile(res, assetFile);
            return;
        }
    }



    if (url.pathname === "/api/auth/register") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            const body = await readJsonBody(req);
            const email = String(body.email || "").trim().toLowerCase();
            const name = String(body.name || "").trim();
            const password = String(body.password || "");
            if (!email || !email.includes("@") || !name || !password) {
                throw httpError("A valid email, name, and password are required.", 400);
            }

            const supabaseClient = requireSupabase();
            const { data: existingUser, error: existingError } = await supabaseClient
                .from("users")
                .select("id")
                .ilike("email", email)
                .maybeSingle();
            if (existingError) throw existingError;
            if (existingUser) throw httpError("An account with that email already exists.", 409);

            const requestedStatus = String(body.status || "Student");
            const status = ["Student", "Guest"].includes(requestedStatus) ? requestedStatus : "Student";
            const preferences = {
                autoLogin: Boolean(body.preferences?.autoLogin),
                notifications: Boolean(body.preferences?.notifications)
            };
            const now = new Date().toISOString();
            const { data: user, error: insertError } = await supabaseClient
                .from("users")
                .insert({
                    email,
                    name,
                    status,
                    preferences,
                    passwordHash: hashPassword(password),
                    school_id: null,
                    createdAt: now,
                    lastSignedIn: now
                })
                .select("id, email, name, status, preferences, school_id, createdAt, lastSignedIn")
                .single();
            if (insertError) {
                if (insertError.code === "23505") throw httpError("An account with that email already exists.", 409);
                throw insertError;
            }
            sendJson(res, 201, {
                success: true,
                user: sanitizeUserForClient(user),
                token: createSessionToken(user.email)
            });
        })().catch((error) => {
            console.error("User registration failed:", error);
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/auth/login") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            const body = await readJsonBody(req);
            const email = String(body.email || "").trim().toLowerCase();
            const password = String(body.password || "");
            if (!email || !password) throw httpError("Email and password are required.", 400);

            const { data: user, error } = await requireSupabase()
                .from("users")
                .select("id, email, name, status, preferences, passwordHash, school_id, createdAt, lastSignedIn")
                .ilike("email", email)
                .maybeSingle();
            if (error) throw error;
            if (!user || hashPassword(password) !== user.passwordHash) {
                throw httpError("Invalid email or password.", 401);
            }

            const lastSignedIn = new Date().toISOString();
            const { error: updateError } = await requireSupabase()
                .from("users")
                .update({ lastSignedIn })
                .eq("id", user.id);
            if (updateError) throw updateError;

            user.lastSignedIn = lastSignedIn;
            sendJson(res, 200, {
                success: true,
                user: sanitizeUserForClient(user),
                token: createSessionToken(user.email)
            });
        })().catch((error) => {
            console.error("User login failed:", error);
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/users") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method === "GET") {
            getAuthenticatedUser(req)
                .then((user) => sendJson(res, 200, [sanitizeUserForClient(user)]))
                .catch((error) => sendJson(res, error.statusCode || 500, { success: false, error: error.message }));
            return;
        }
        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/admin/users") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        getAdminUserData(req)
            .then((users) => sendJson(res, 200, users.map(sanitizeUserForClient)))
            .catch((error) => sendJson(res, error.statusCode || 500, { success: false, error: error.message }));
        return;
    }

    const classApiMatch = pathname === "/api/classes"
        || /^\/api\/classes\/[^/]+(?:\/join-requests(?:\/[^/]+\/respond)?|\/grades)?$/.test(pathname)
        || /^\/api\/classes\/[^/]+\/quizzes(?:\/[^/]+(?:\/submit)?)?$/.test(pathname);
    if (classApiMatch) {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        (async () => {
            const segments = pathname.split("/").filter(Boolean);
            if (req.method === "GET" && segments.length === 2) {
                const user = await getAuthenticatedUser(req);
                const schoolId = await getAuthorizedSchoolId(req, user, url.searchParams.get("schoolId"));
                sendJson(res, 200, await listClassesForUser(user, schoolId));
                return;
            }

            if (req.method === "POST" && segments.length === 2) {
                const user = await getAuthenticatedUser(req);
                const body = await readJsonBody(req);
                const name = String(body.name || "").trim();
                const subject = String(body.subject || "").trim();
                if (!name || !subject) throw httpError("Class name and subject are required.", 400);
                if (name.length > 120 || subject.length > 120) throw httpError("Class name and subject must be 120 characters or fewer.", 400);
                const schoolId = await getAuthorizedSchoolId(req, user, body.schoolId);
                const membership = await getActiveSchoolMembership(user.id, schoolId);
                const canCreateClass = isGlobalAdministratorUser(user)
                    || await hasSchoolAdministratorAccess(user, schoolId)
                    || (String(user.status) === "Teacher" && String(membership?.role || "") === "teacher");
                if (!canCreateClass) {
                    throw httpError("Only a teacher or school administrator for this school can create classes.", 403);
                }
                const classId = crypto.randomUUID();
                const supabaseClient = requireSupabase();
                const { error: classError } = await supabaseClient.from("classes").insert({
                    id: classId,
                    school_id: schoolId,
                    name,
                    subject,
                    created_by: user.id
                });
                if (classError) throw classError;
                const { error: memberError } = await supabaseClient.from("class_members").upsert(
                    { class_id: classId, user_id: user.id, role: "teacher" },
                    { onConflict: "class_id,user_id" }
                );
                if (memberError) {
                    const { error: cleanupError } = await supabaseClient.from("classes").delete().eq("id", classId);
                    if (cleanupError) console.error("Could not remove class after membership creation failed:", cleanupError.message);
                    throw memberError;
                }
                sendJson(res, 201, { success: true, id: classId });
                return;
            }

            if (segments.length < 3) throw httpError("Method not allowed.", 405);
            const classId = segments[2];
            if (!isUuid(classId)) throw httpError("Invalid class identifier.", 400);
            const supabaseClient = requireSupabase();
            const user = await getAuthenticatedUser(req);
            const { data: classRow, error: classError } = await supabaseClient
                .from("classes")
                .select("id, school_id, name, subject, created_by, created_at")
                .eq("id", classId)
                .maybeSingle();
            if (classError) throw classError;
            if (!classRow) throw httpError("Class not found.", 404);
            await getAuthorizedSchoolId(req, user, classRow.school_id);

            if (segments[3] === "quizzes") {
                if (!SUPABASE_SECRET_KEY) {
                    throw httpError("Quiz features require SUPABASE_SECRET_KEY on the server.", 503);
                }
                const { canManage, isStudent } = await getQuizAccess(user, classRow);
                const quizId = segments[4];
                const isSubmitRequest = segments.length === 6 && segments[5] === "submit";

                if (segments.length === 4 && req.method === "GET") {
                    const quizzes = await getPagedRows(() => {
                        let query = supabaseClient.from("quizzes")
                            .select("id, title, grade_field, open_at, close_at, show_grades, published, version, created_at, updated_at")
                            .eq("class_id", classId);
                        if (!canManage) query = query.eq("published", true);
                        return query;
                    }, ["created_at", "id"]);
                    const quizIds = quizzes.map((quiz) => quiz.id);
                    const attempts = isStudent && quizIds.length
                        ? await getPagedRows(
                            () => supabaseClient.from("quiz_attempts")
                                .select("quiz_id, version, score, points_earned, points_possible, submitted_at")
                                .eq("student_id", user.id)
                                .in("quiz_id", quizIds),
                            ["quiz_id", "version"]
                        )
                        : [];
                    const quizzesById = new Map(quizzes.map((quiz) => [String(quiz.id), quiz]));
                    const attemptsByQuiz = new Map();
                    attempts.forEach((attempt) => {
                        const quiz = quizzesById.get(String(attempt.quiz_id));
                        if (quiz && Number(attempt.version) === Number(quiz.version)) {
                            attemptsByQuiz.set(String(attempt.quiz_id), attempt);
                        }
                    });
                    const now = Date.now();
                    sendJson(res, 200, {
                        success: true,
                        quizzes: quizzes.map((quiz) => {
                            const attempt = attemptsByQuiz.get(String(quiz.id));
                            const hasAttempt = Boolean(attempt && Number(attempt.version) === Number(quiz.version));
                            let state = quiz.published ? "available" : "draft";
                            if (quiz.published && quiz.open_at && now < new Date(quiz.open_at).getTime()) state = "upcoming";
                            else if (quiz.published && quiz.close_at && now > new Date(quiz.close_at).getTime()) state = "closed";
                            if (hasAttempt) state = "completed";
                            return {
                                id: quiz.id,
                                title: quiz.title,
                                gradeField: quiz.grade_field,
                                openAt: quiz.open_at,
                                closeAt: quiz.close_at,
                                showGrades: Boolean(quiz.show_grades),
                                published: Boolean(quiz.published),
                                state,
                                canTake: isStudent && quiz.published && !hasAttempt && isQuizOpen(quiz, now),
                                submittedAt: hasAttempt ? attempt.submitted_at : null,
                                score: hasAttempt && quiz.show_grades ? Number(attempt.score) : null,
                                pointsEarned: hasAttempt && quiz.show_grades ? Number(attempt.points_earned) : null,
                                pointsPossible: hasAttempt && quiz.show_grades ? Number(attempt.points_possible) : null
                            };
                        })
                    });
                    return;
                }

                if (segments.length === 4 && req.method === "POST") {
                    if (!canManage) throw httpError("Only the class teacher or a school administrator can create quizzes.", 403);
                    const body = await readJsonBody(req);
                    const title = typeof body.title === "string" ? body.title.trim() : "";
                    const gradeField = typeof body.gradeField === "string" ? body.gradeField.trim() : "";
                    if (!title || title.length > 160) throw httpError("Quiz title must be between 1 and 160 characters.", 400);
                    if (body.showGrades !== undefined && typeof body.showGrades !== "boolean") {
                        throw httpError("Choose whether quiz grades are visible to students.", 400);
                    }
                    if (body.published !== undefined && typeof body.published !== "boolean") {
                        throw httpError("Choose whether to publish this quiz.", 400);
                    }
                    const gradeFields = await getSchoolGradeFields(classRow.school_id);
                    if (!gradeFields.includes(gradeField)) throw httpError("Choose a valid grade field for this school.", 400);
                    const questions = normalizeQuizQuestions(body.questions);
                    const openAt = normalizeQuizDate(body.openAt, "Open time");
                    const closeAt = normalizeQuizDate(body.closeAt, "Close time");
                    if (openAt && closeAt && new Date(closeAt) <= new Date(openAt)) {
                        throw httpError("Close time must be after open time.", 400);
                    }
                    const { data: createdQuiz, error: createError } = await supabaseClient.from("quizzes")
                        .insert({
                            id: crypto.randomUUID(),
                            class_id: classId,
                            title,
                            grade_field: gradeField,
                            questions,
                            open_at: openAt,
                            close_at: closeAt,
                            show_grades: body.showGrades === undefined ? true : body.showGrades,
                            published: body.published === true,
                            version: 1,
                            created_by: user.id
                        })
                        .select("id")
                        .single();
                    if (createError) throw createError;
                    sendJson(res, 201, { success: true, id: createdQuiz.id });
                    return;
                }

                if (!isUuid(quizId)) throw httpError("Invalid quiz identifier.", 400);
                const { data: quiz, error: quizError } = await supabaseClient.from("quizzes")
                    .select("id, class_id, title, grade_field, questions, open_at, close_at, show_grades, published, version, created_by, created_at, updated_at")
                    .eq("id", quizId)
                    .eq("class_id", classId)
                    .maybeSingle();
                if (quizError) throw quizError;
                if (!quiz) throw httpError("Quiz not found.", 404);

                if (req.method === "GET" && segments.length === 5 && canManage) {
                    sendJson(res, 200, { success: true, quiz });
                    return;
                }

                if (req.method === "GET" && segments.length === 5 && isStudent) {
                    if (!quiz.published) throw httpError("This quiz is not available.", 404);
                    if (!isQuizOpen(quiz)) {
                        throw httpError(quiz.open_at && Date.now() < new Date(quiz.open_at).getTime()
                            ? "This quiz has not opened yet."
                            : "This quiz is closed.", 403);
                    }
                    const { data: existingAttempt, error: attemptError } = await supabaseClient
                        .from("quiz_attempts")
                        .select("quiz_id")
                        .eq("quiz_id", quiz.id)
                        .eq("student_id", user.id)
                        .eq("version", quiz.version)
                        .maybeSingle();
                    if (attemptError) throw attemptError;
                    if (existingAttempt) throw httpError("You have already submitted this quiz.", 409);
                    sendJson(res, 200, {
                        success: true,
                        quiz: {
                            id: quiz.id,
                            title: quiz.title,
                            showGrades: Boolean(quiz.show_grades),
                            questions: quiz.questions.map(({ id, prompt, options, points }) => ({ id, prompt, options, points }))
                        }
                    });
                    return;
                }

                if (req.method === "PUT" && segments.length === 5 && canManage) {
                    const body = await readJsonBody(req);
                    const title = typeof body.title === "string" ? body.title.trim() : "";
                    const gradeField = typeof body.gradeField === "string" ? body.gradeField.trim() : "";
                    if (!title || title.length > 160) throw httpError("Quiz title must be between 1 and 160 characters.", 400);
                    if (body.showGrades !== undefined && typeof body.showGrades !== "boolean") {
                        throw httpError("Choose whether quiz grades are visible to students.", 400);
                    }
                    if (body.published !== undefined && typeof body.published !== "boolean") {
                        throw httpError("Choose whether to publish this quiz.", 400);
                    }
                    const gradeFields = await getSchoolGradeFields(classRow.school_id);
                    if (!gradeFields.includes(gradeField)) throw httpError("Choose a valid grade field for this school.", 400);
                    const questions = normalizeQuizQuestions(body.questions);
                    const openAt = normalizeQuizDate(body.openAt, "Open time");
                    const closeAt = normalizeQuizDate(body.closeAt, "Close time");
                    if (openAt && closeAt && new Date(closeAt) <= new Date(openAt)) {
                        throw httpError("Close time must be after open time.", 400);
                    }
                    const { data: updatedQuiz, error: updateError } = await supabaseClient.from("quizzes")
                        .update({
                            title,
                            grade_field: gradeField,
                            questions,
                            open_at: openAt,
                            close_at: closeAt,
                            show_grades: body.showGrades === undefined ? Boolean(quiz.show_grades) : body.showGrades,
                            published: body.published === undefined ? quiz.published : body.published === true,
                            version: Number(quiz.version) + 1,
                            updated_at: new Date().toISOString()
                        })
                        .eq("id", quiz.id)
                        .eq("version", quiz.version)
                        .select("id, version")
                        .maybeSingle();
                    if (updateError) throw updateError;
                    if (!updatedQuiz) throw httpError("This quiz changed in another session. Reload and try again.", 409);
                    sendJson(res, 200, { success: true, id: updatedQuiz.id, version: updatedQuiz.version });
                    return;
                }

                if (req.method === "POST" && isSubmitRequest && isStudent) {
                    if (!quiz.published) throw httpError("This quiz is not available.", 404);
                    if (!isQuizOpen(quiz)) {
                        throw httpError(quiz.open_at && Date.now() < new Date(quiz.open_at).getTime()
                            ? "This quiz has not opened yet."
                            : "This quiz is closed.", 403);
                    }
                    const body = await readJsonBody(req);
                    const answers = body.answers;
                    if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
                        throw httpError("Submit one answer for every question.", 400);
                    }
                    const questionIds = quiz.questions.map((question) => String(question.id));
                    if (Object.keys(answers).length !== questionIds.length
                        || questionIds.some((questionId) => !Object.prototype.hasOwnProperty.call(answers, questionId))) {
                        throw httpError("Answer every question before submitting.", 400);
                    }
                    let pointsEarned = 0;
                    const pointsPossible = quiz.questions.reduce((total, question) => total + Number(question.points), 0);
                    for (const question of quiz.questions) {
                        const selected = Number(answers[String(question.id)]);
                        if (!Number.isInteger(selected) || selected < 0 || selected >= question.options.length) {
                            throw httpError("One or more answers are invalid.", 400);
                        }
                        if (selected === Number(question.correctIndex)) pointsEarned += Number(question.points);
                    }
                    const score = Number(((pointsEarned / pointsPossible) * 100).toFixed(2));
                    const { error: submitError } = await supabaseClient.from("quiz_attempts").insert({
                        quiz_id: quiz.id,
                        student_id: user.id,
                        version: quiz.version,
                        answers,
                        points_earned: pointsEarned,
                        points_possible: pointsPossible,
                        score
                    });
                    if (submitError) {
                        if (submitError.code === "23505") throw httpError("You have already submitted this quiz.", 409);
                        throw submitError;
                    }
                    sendJson(res, 201, {
                        success: true,
                        ...(quiz.show_grades ? { score, pointsEarned, pointsPossible } : {})
                    });
                    return;
                }

                throw httpError("Method not allowed.", 405);
            }

            if (req.method === "GET" && segments.length === 3) {
                sendJson(res, 200, await getClassDetails(classRow, user));
                return;
            }

            if (req.method === "POST" && segments.length === 4 && segments[3] === "join-requests") {
                if (String(user.status) !== "Student") throw httpError("Only students can request to join a class.", 403);
                const { data: existingMember, error: memberCheckError } = await supabaseClient
                    .from("class_members")
                    .select("class_id")
                    .eq("class_id", classId)
                    .eq("user_id", user.id)
                    .maybeSingle();
                if (memberCheckError) throw memberCheckError;
                if (existingMember) throw httpError("You are already enrolled in this class.", 409);

                const { data: pendingRequest, error: requestCheckError } = await supabaseClient
                    .from("class_join_requests")
                    .select("id")
                    .eq("class_id", classId)
                    .eq("student_id", user.id)
                    .eq("status", "pending")
                    .maybeSingle();
                if (requestCheckError) throw requestCheckError;
                if (pendingRequest) throw httpError("You already have a pending request for this class.", 409);

                const { error: insertError } = await supabaseClient.from("class_join_requests").insert({
                    class_id: classId,
                    student_id: user.id,
                    status: "pending"
                });
                if (insertError) {
                    if (insertError.code === "23505") throw httpError("You already have a pending request for this class.", 409);
                    throw insertError;
                }
                sendJson(res, 201, { success: true });
                return;
            }

            if (req.method === "POST" && segments.length === 6 && segments[3] === "join-requests" && segments[5] === "respond") {
                const body = await readJsonBody(req);
                const action = String(body.action || "").toLowerCase();
                if (action !== "accept" && action !== "reject") throw httpError("Choose accept or reject.", 400);
                const isOwner = String(classRow.created_by) === String(user.id);
                const isAdministrator = await hasSchoolAdministratorAccess(user, classRow.school_id);
                if (!isOwner && !isAdministrator) throw httpError("Only the class teacher or a school administrator can review requests.", 403);

                const requestId = segments[4];
                if (!isUuid(requestId)) throw httpError("Invalid join request identifier.", 400);
                const { data: joinRequest, error: requestError } = await supabaseClient
                    .from("class_join_requests")
                    .select("id, student_id, status")
                    .eq("id", requestId)
                    .eq("class_id", classId)
                    .eq("status", "pending")
                    .maybeSingle();
                if (requestError) throw requestError;
                if (!joinRequest) throw httpError("Pending join request not found.", 404);

                const { data: updatedRequest, error: updateError } = await supabaseClient
                    .from("class_join_requests")
                    .update({
                        status: action === "accept" ? "accepted" : "rejected",
                        reviewed_at: new Date().toISOString(),
                        reviewed_by: user.id
                    })
                    .eq("id", joinRequest.id)
                    .eq("status", "pending")
                    .select("id")
                    .maybeSingle();
                if (updateError) throw updateError;
                if (!updatedRequest) throw httpError("This join request has already been reviewed.", 409);

                if (action === "accept") {
                    const { error: memberError } = await supabaseClient.from("class_members").upsert(
                        { class_id: classId, user_id: joinRequest.student_id, role: "student" },
                        { onConflict: "class_id,user_id" }
                    );
                    if (memberError) {
                        const { error: rollbackError } = await supabaseClient
                            .from("class_join_requests")
                            .update({ status: "pending", reviewed_at: null, reviewed_by: null })
                            .eq("id", joinRequest.id)
                            .eq("status", "accepted");
                        if (rollbackError) console.error("Could not reopen join request after enrollment failed:", rollbackError.message);
                        throw memberError;
                    }
                }
                sendJson(res, 200, { success: true });
                return;
            }

            if (req.method === "PUT" && segments.length === 4 && segments[3] === "grades") {
                const isOwner = String(classRow.created_by) === String(user.id);
                const isAdministrator = await hasSchoolAdministratorAccess(user, classRow.school_id);
                if (!isOwner && !isAdministrator) throw httpError("Only the class teacher or a school administrator can save grades.", 403);

                const body = await readJsonBody(req);
                const studentGrades = body.studentGrades;
                if (!studentGrades || typeof studentGrades !== "object" || Array.isArray(studentGrades)) {
                    throw httpError("Student grades must be an object.", 400);
                }
                const fields = [...new Set(Object.keys(studentGrades).flatMap((email) =>
                    studentGrades[email] && typeof studentGrades[email] === "object"
                        ? Object.keys(studentGrades[email])
                        : []
                ))];
                if (fields.some((field) => !field.trim() || field.length > 120)) {
                    throw httpError("Grade field names must be 1 to 120 characters.", 400);
                }
                const quizGradeFields = await getPagedRows(
                    () => supabaseClient.from("quizzes")
                        .select("grade_field")
                        .eq("class_id", classId)
                        .eq("published", true),
                    ["grade_field"]
                );
                const lockedQuizFields = new Set(quizGradeFields.map((quiz) => String(quiz.grade_field)));
                const attemptedLockedField = fields.find((field) => lockedQuizFields.has(field));
                if (attemptedLockedField) {
                    throw httpError(`The ${attemptedLockedField} grade field is calculated from quiz scores.`, 400);
                }
                const [members, existingWork] = await Promise.all([
                    getPagedRows(
                        () => supabaseClient.from("class_members").select("user_id, role").eq("class_id", classId),
                        ["user_id"]
                    ),
                    getPagedRows(
                        () => supabaseClient.from("classwork").select("id, title").eq("class_id", classId),
                        ["title", "id"]
                    )
                ]);
                const enrolledIds = new Set((members || [])
                    .filter((member) => String(member.role).toLowerCase() === "student")
                    .map((member) => String(member.user_id)));
                const students = enrolledIds.size
                    ? await getPagedRows(
                        () => supabaseClient.from("users").select("id, email").in("id", [...enrolledIds]),
                        ["id"]
                    )
                    : [];
                const studentsByEmail = new Map((students || []).map((student) => [String(student.email).toLowerCase(), student]));
                const workByTitle = new Map((existingWork || []).map((work) => [String(work.title), work]));
                const workRows = [];
                for (const field of fields) {
                    if (!workByTitle.has(field)) {
                        const work = {
                            id: legacyIdToUuid(`${classId}:grade:${field}`),
                            class_id: classId,
                            title: field,
                            description: "Grade field",
                            created_by: user.id
                        };
                        workByTitle.set(field, work);
                        workRows.push(work);
                    }
                }
                if (workRows.length) {
                    const { error } = await supabaseClient.from("classwork").upsert(workRows, { onConflict: "id" });
                    if (error) throw error;
                }

                const studentIds = [...studentsByEmail.values()]
                    .filter((student) => enrolledIds.has(String(student.id)))
                    .map((student) => student.id);
                const workIds = [...workByTitle.values()].map((work) => work.id);
                const existingGrades = studentIds.length && workIds.length
                    ? await getPagedRows(
                        () => supabaseClient.from("grades")
                            .select("id, classwork_id, student_id")
                            .in("classwork_id", workIds)
                            .in("student_id", studentIds),
                        ["classwork_id", "student_id"]
                    )
                    : [];
                const existingGradeIds = new Map(existingGrades.map((grade) => [
                    `${grade.classwork_id}:${grade.student_id}`,
                    grade.id
                ]));
                const gradeRows = [];
                const updatedAt = new Date().toISOString();
                for (const [emailKey, gradesByField] of Object.entries(studentGrades)) {
                    const student = studentsByEmail.get(String(emailKey).trim().toLowerCase());
                    if (!student || !enrolledIds.has(String(student.id))) {
                        throw httpError(`Student ${emailKey} is not enrolled in this class.`, 400);
                    }
                    if (!gradesByField || typeof gradesByField !== "object" || Array.isArray(gradesByField)) {
                        throw httpError(`Grades for ${emailKey} must be an object.`, 400);
                    }
                    for (const [field, rawScore] of Object.entries(gradesByField)) {
                        const cleanedScore = String(rawScore ?? "").trim();
                        const score = cleanedScore === "" ? null : Number(cleanedScore);
                        if (score !== null && (!Number.isFinite(score) || score < 0 || score > 100)) {
                            throw httpError(`Grade for ${emailKey} in ${field} must be between 0 and 100.`, 400);
                        }
                        const work = workByTitle.get(field);
                        if (!work) throw httpError(`Unknown grade field: ${field}.`, 400);
                        const gradeKey = `${work.id}:${student.id}`;
                        gradeRows.push({
                            id: existingGradeIds.get(gradeKey) || legacyIdToUuid(`${work.id}:student:${student.id}`),
                            classwork_id: work.id,
                            student_id: student.id,
                            score,
                            updated_at: updatedAt
                        });
                    }
                }
                if (gradeRows.length) {
                    const { error } = await supabaseClient.from("grades").upsert(gradeRows, { onConflict: "id" });
                    if (error) throw error;
                }
                sendJson(res, 200, { success: true });
                return;
            }

            throw httpError("Method not allowed.", 405);
        })().catch((error) => {
            console.error("Class API request failed:", error);
            sendJson(res, error.statusCode || 500, { success: false, error: error.message || "Class request failed." });
        });
        return;
    }

    if (url.pathname === "/api/config") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method === "POST") {
            (async () => {
                await requireAdministrator(req);
                const updatedConfig = await readJsonBody(req);
                const configPath = path.join(__dirname, "config.json");
                fs.writeFileSync(configPath, JSON.stringify(updatedConfig, null, 2));
                sendJson(res, 200, { success: true, message: "Config saved" });
            })().catch((error) => {
                sendJson(res, error.statusCode || 500, { success: false, error: error.message });
            });
            return;
        }

        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/version") {
        setCorsHeaders(res);
        if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        res.setHeader("Cache-Control", "no-store");
        try {
            sendJson(res, 200, getVersion());
        } catch (error) {
            sendJson(res, 500, { success: false, error: error.message });
        }
        return;
    }

    if (url.pathname === "/api/vic-theme") {
        setCorsHeaders(res);
        if (req.method === "GET") {
            res.setHeader("Cache-Control", "no-store");
            getVicTheme()
                .then((theme) => sendJson(res, 200, theme))
                .catch((err) => sendJson(res, err.statusCode || 500, { success: false, error: err.message }));
            return;
        }
        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/admin/vic-theme") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            await requireAdministrator(req);
            const payload = await readJsonBody(req);
            const allowedKeys = ["primary", "secondary", "accent", "background", "surface", "text"];
            const theme = {};
            allowedKeys.forEach((key) => {
                if (typeof payload.theme?.[key] === "string" && payload.theme[key].trim()) {
                    theme[key] = payload.theme[key].trim();
                }
            });
            const { error } = await requireSupabase()
                .from("global_settings")
                .upsert({
                    key: "vic_theme",
                    value: theme,
                    updated_at: new Date().toISOString()
                }, { onConflict: "key" });
            if (error) throw error;
            sendJson(res, 200, { success: true, theme });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    // --- Supabase-backed school config (theme/logo) ---


    if (url.pathname === "/api/schools/by-user") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method === "GET") {
            (async () => {
                try {
                    requireSupabase();
                    const requestedSchoolId = url.searchParams.get("schoolId");
                    const user = await getAuthenticatedUser(req);
                    const schoolId = await getAuthorizedSchoolId(req, user, requestedSchoolId);

                    const [
                        { data: schoolRow, error: schoolErr },
                        { data: settingsRow, error: settingsErr },
                        { data: themeRow, error: themeErr }
                    ] = await Promise.all([
                        supabase.from("schools")
                            .select("id, name, logo_url, config_json")
                            .eq("id", schoolId)
                            .maybeSingle(),
                        supabase.from("school_settings")
                            .select("location, grade_fields, api_endpoint")
                            .eq("school_id", schoolId)
                            .maybeSingle(),
                        supabase.from("school_themes")
                            .select("primary_color, secondary_color, accent_color, success_color, warning_color, background_color, text_color")
                            .eq("school_id", schoolId)
                            .maybeSingle()
                    ]);

                    if (schoolErr) throw schoolErr;
                    if (settingsErr) throw settingsErr;
                    if (themeErr) throw themeErr;
                    if (!schoolRow) {
                        sendJson(res, 404, { success: false, error: "School not found" });
                        return;
                    }

                    const storedConfig = schoolRow.config_json && typeof schoolRow.config_json === "object"
                        && !Array.isArray(schoolRow.config_json)
                        ? schoolRow.config_json
                        : {};
                    const storedTheme = storedConfig.theme && typeof storedConfig.theme === "object"
                        && !Array.isArray(storedConfig.theme)
                        ? storedConfig.theme
                        : {};
                    const normalizedTheme = {};
                    const themeColumns = {
                        primary: "primary_color",
                        secondary: "secondary_color",
                        accent: "accent_color",
                        success: "success_color",
                        warning: "warning_color",
                        background: "background_color",
                        text: "text_color"
                    };
                    Object.entries(themeColumns).forEach(([key, column]) => {
                        const value = themeRow?.[column];
                        if (typeof value === "string" && value.trim()) normalizedTheme[key] = value;
                    });
                    const normalizedLocation = typeof settingsRow?.location === "string" && settingsRow.location.trim()
                        ? settingsRow.location
                        : storedConfig.location;
                    const normalizedGradeFields = Array.isArray(settingsRow?.grade_fields) && settingsRow.grade_fields.length
                        ? settingsRow.grade_fields
                        : storedConfig.gradeFields;
                    const normalizedApiEndpoint = typeof settingsRow?.api_endpoint === "string" && settingsRow.api_endpoint.trim()
                        ? settingsRow.api_endpoint
                        : storedConfig.apiEndpoint;
                    const configJson = {
                        ...storedConfig,
                        schoolName: schoolRow.name || storedConfig.schoolName || "",
                        location: normalizedLocation ?? "",
                        gradeFields: normalizedGradeFields ?? [],
                        apiEndpoint: normalizedApiEndpoint ?? "",
                        theme: { ...storedTheme, ...normalizedTheme }
                    };

                    sendJson(res, 200, {
                        success: true,
                        school: {
                            id: schoolRow.id,
                            name: schoolRow.name,
                            logo_url: schoolRow.logo_url
                        },
                        config_json: configJson
                    });
                    return;
                } catch (err) {
                    sendJson(res, err.statusCode || 500, { success: false, error: err.message });
                    return;
                }
            })();
            return;
        }

        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/schools/for-user") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method === "GET") {
            (async () => {
                try {
                    requireSupabase();
                    const user = await getAuthenticatedUser(req);

                    const schoolIds = new Set();
                    if (user.school_id) schoolIds.add(String(user.school_id));
                    const { data: memberships, error: membershipsError } = await supabase
                        .from("school_memberships")
                        .select("school_id, role, status")
                        .eq("user_id", user.id)
                        .eq("status", "active");
                    if (membershipsError) throw membershipsError;
                    (memberships || []).forEach((membership) => schoolIds.add(String(membership.school_id)));

                    if (!schoolIds.size) {
                        sendJson(res, 200, { success: true, schools: [] });
                        return;
                    }
                    const { data: schools, error: schoolsError } = await supabase
                        .from("schools")
                        .select("id, name, logo_url")
                        .in("id", [...schoolIds])
                        .order("name");
                    if (schoolsError) throw schoolsError;
                    sendJson(res, 200, { success: true, schools: schools || [] });
                } catch (err) {
                    sendJson(res, err.statusCode || 500, { success: false, error: err.message });
                }
            })();
            return;
        }
        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (/^\/api\/classes\/[^/]+\/report$/.test(url.pathname)) {
        setCorsHeaders(res);
        if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);
            const classId = url.pathname.split("/")[3];
            if (!isUuid(classId)) throw httpError("A valid class is required.", 400);
            const { data: classRow, error: classError } = await supabase
                .from("classes")
                .select("id, school_id, name, subject")
                .eq("id", classId)
                .maybeSingle();
            if (classError) throw classError;
            if (!classRow) throw httpError("Class not found.", 404);
            await getAuthorizedSchoolId(req, user, classRow.school_id);

            const [{ data: members, error: memberError }, { data: workRows, error: workError }, gradeResult] = await Promise.all([
                supabase.from("class_members").select("user_id, role").eq("class_id", classId),
                supabase.from("classwork").select("id, title").eq("class_id", classId),
                supabase.from("grades").select("classwork_id, student_id, score")
            ]);
            if (memberError) throw memberError;
            if (workError) throw workError;
            if (gradeResult.error) throw gradeResult.error;
            const gradeRows = gradeResult.data;

            const studentIds = (members || []).filter((member) => member.role === "student").map((member) => member.user_id);
            const workById = new Map((workRows || []).map((work) => [work.id, work]));
            const studentGrades = {};
            for (const grade of gradeRows || []) {
                if (!studentIds.includes(grade.student_id)) continue;
                const work = workById.get(grade.classwork_id);
                if (!work) continue;
                if (!studentGrades[grade.student_id]) studentGrades[grade.student_id] = [];
                studentGrades[grade.student_id].push(Number(grade.score));
            }
            const config = await getWeightedGradeConfiguration(classRow.school_id, classId);
            const rows = [];
            for (const studentId of studentIds) {
                const values = studentGrades[studentId] || [];
                const average = values.length
                    ? roundGrade(values.reduce((sum, value) => sum + value, 0) / values.length, config.roundingPlaces)
                    : 0;
                rows.push({
                    studentId,
                    courseworkAverage: average,
                    examResult: null,
                    subjectTotal: roundGrade(average, config.roundingPlaces),
                    letterGrade: getLetterGrade(average, config.letterScale)
                });
            }
            rows.sort((a, b) => b.subjectTotal - a.subjectTotal);
            rows.forEach((row, index) => { row.classRank = index + 1; });
            sendJson(res, 200, { success: true, config, reportFields: config.reportFields, rows });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/roster-import") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            requireSupabase();
            const payload = await readJsonBody(req);
            const rawAction = payload.action || payload.mode || payload.operation || "";
            let action = String(rawAction).trim().toLowerCase();
            if (["import", "submit", "execute", "run"].includes(action)) action = "confirm";
            if (!action && Array.isArray(payload.rows) && payload.rows.length) action = "confirm";
            if (!action) action = "preview";
            const user = await getAuthenticatedUser(req);
            const isGlobalAdministrator = isGlobalAdministratorUser(user);
            const isSchoolAdministrator = String(user.status) === "School Administrator";
            if (!isGlobalAdministrator && !isSchoolAdministrator) {
                throw httpError("Only global or school administrators can import rosters.", 403);
            }

            let schoolId = String(payload.schoolId || user.school_id || "").trim();
            if (isSchoolAdministrator) {
                schoolId = await getAuthorizedSchoolId(req, user, schoolId);
                await requireSchoolAdministratorMembership(user, schoolId);
            }
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);

            if (action === "list") {
                const { data, error } = await supabase
                    .from("roster_imports")
                    .select("id, filename, status, accepted_count, rejected_count, duplicate_count, claim_count, created_at, completed_at")
                    .eq("school_id", schoolId)
                    .order("created_at", { ascending: false })
                    .limit(100);
                if (error) throw error;
                sendJson(res, 200, { success: true, imports: data || [] });
                return;
            }

            if (action === "claims") {
                let claimSchoolIds = [schoolId];
                if (isGlobalAdministrator) {
                    const { data: allSchools, error: schoolsError } = await supabase
                        .from("schools")
                        .select("id");
                    if (schoolsError) throw schoolsError;
                    claimSchoolIds = (allSchools || []).map((school) => school.id);
                } else {
                    const { data: memberships, error: membershipsError } = await supabase
                        .from("school_memberships")
                        .select("school_id")
                        .eq("user_id", user.id)
                        .eq("status", "active");
                    if (membershipsError) throw membershipsError;
                    claimSchoolIds = [...new Set((memberships || []).map((membership) => membership.school_id))];
                }
                const { data, error } = await supabase
                    .from("roster_claim_codes")
                    .select("id, full_name, email, student_id, form, stream, subjects, class_code, expires_at, used_at, used_by")
                    .in("school_id", claimSchoolIds)
                    .order("created_at", { ascending: false })
                    .limit(500);
                if (error) throw error;
                sendJson(res, 200, { success: true, claims: data || [] });
                return;
            }

            if (action === "claim-code") {
                const claimId = String(payload.claimId || "").trim();
                if (!isUuid(claimId)) throw httpError("A valid claim record is required.", 400);
                const { data: claim, error } = await supabase
                    .from("roster_claim_codes")
                    .select("id, school_id, encrypted_code, used_at, expires_at")
                    .eq("id", claimId)
                    .eq("school_id", schoolId)
                    .maybeSingle();
                if (error) throw error;
                if (!claim) throw httpError("Claim record not found.", 404);
                if (claim.used_at) throw httpError("This claim code has already been used.", 400);
                if (new Date(claim.expires_at).getTime() <= Date.now()) throw httpError("This claim code has expired.", 400);
                if (!claim.encrypted_code) throw httpError("This claim code is not available for reveal.", 404);
                sendJson(res, 200, {
                    success: true,
                    claimCode: decryptClaimCode(claim.encrypted_code)
                });
                return;
            }

            if (action === "preview") {
                const records = parseCsvText(payload.csv);
                const columnMap = payload.columnMap && typeof payload.columnMap === "object"
                    ? payload.columnMap
                    : {};
                const [existingUsersResult, classesResult] = await Promise.all([
                    supabase.from("users").select("id, email, name").limit(10000),
                    supabase.from("classes").select("id, name, subject").eq("school_id", schoolId)
                ]);
                if (existingUsersResult.error) throw existingUsersResult.error;
                if (classesResult.error) throw classesResult.error;

                const existingEmails = new Map(
                    (existingUsersResult.data || []).map((account) => [
                        String(account.email || "").trim().toLowerCase(),
                        account
                    ])
                );
                const classMatches = new Set((classesResult.data || []).flatMap((classRow) => [
                    String(classRow.id || "").trim().toLowerCase(),
                    String(classRow.name || "").trim().toLowerCase(),
                    String(classRow.subject || "").trim().toLowerCase()
                ]));

                const rows = records.map((record) => {
                    const normalized = normalizeRosterRow(record, columnMap);
                    const errors = [];
                    const warnings = [];
                    if (!normalized.full_name) errors.push("Full name is required.");
                    if (!normalized.email || !normalized.email.includes("@")) errors.push("A valid email is required.");
                    if (!normalized.subjects.length) warnings.push("No subjects were listed.");
                    if (normalized.class_code && !classMatches.has(normalized.class_code.toLowerCase())) {
                        warnings.push("Class code must be reviewed by the School Administrator.");
                    }

                    const existing = normalized.email ? existingEmails.get(normalized.email) : null;
                    return {
                        rowNumber: record.__rowNumber,
                        raw: record,
                        normalized,
                        errors,
                        warnings,
                        duplicate: existing
                            ? { id: existing.id, name: existing.name, email: existing.email }
                            : null,
                        status: errors.length ? "rejected" : existing ? "duplicate" : "accepted"
                    };
                });

                sendJson(res, 200, {
                    success: true,
                    filename: String(payload.filename || "roster.csv").trim(),
                    rows,
                    summary: {
                        total: rows.length,
                        accepted: rows.filter((row) => row.status === "accepted").length,
                        rejected: rows.filter((row) => row.status === "rejected").length,
                        duplicates: rows.filter((row) => row.status === "duplicate").length
                    }
                });
                return;
            }

            if (action !== "confirm") {
                throw httpError("Choose preview or confirm.", 400);
            }
            const sourceRows = Array.isArray(payload.rows) ? payload.rows : [];
            if (!sourceRows.length) throw httpError("No roster rows were provided.", 400);

            const importRow = await supabase
                .from("roster_imports")
                .insert({
                    school_id: schoolId,
                    uploaded_by: user.id,
                    filename: String(payload.filename || "roster.csv").trim(),
                    status: "processing",
                    duplicate_count: sourceRows.filter((row) => row.status === "duplicate").length
                })
                .select("id")
                .single();
            if (importRow.error) throw importRow.error;
            const importId = importRow.data.id;

            let acceptedCount = 0;
            let rejectedCount = 0;
            let claimCount = 0;
            const claims = [];
            for (const source of sourceRows) {
                const normalized = source.normalized && typeof source.normalized === "object"
                    ? source.normalized
                    : {};
                const duplicateDecision = source.status === "duplicate"
                    ? String(source.duplicateDecision || "skip")
                    : null;
                const errors = Array.isArray(source.errors) ? source.errors : [];
                const shouldImport = errors.length === 0
                    && (source.status !== "duplicate" || duplicateDecision === "replace");

                if (!shouldImport) {
                    rejectedCount += 1;
                } else {
                    acceptedCount += 1;
                }

                const { data: storedRow, error: rowError } = await supabase
                    .from("roster_import_rows")
                    .insert({
                        import_id: importId,
                        row_number: Number(source.rowNumber || 0),
                        raw_row: source.raw || {},
                        normalized_row: normalized,
                        status: shouldImport ? "accepted" : source.status === "duplicate" ? "duplicate" : "rejected",
                        duplicate_decision: duplicateDecision,
                        errors
                    })
                    .select("id")
                    .single();
                if (rowError) throw rowError;

                if (shouldImport) {
                    const code = generateClaimCode();
                    const codeHash = crypto.createHash("sha256").update(code).digest("hex");
                    const { error: hashUpdateError } = await supabase
                        .from("roster_import_rows")
                        .update({ claim_code_hash: codeHash })
                        .eq("id", storedRow.id);
                    if (hashUpdateError) throw hashUpdateError;
                    const { error: claimError } = await supabase
                        .from("roster_claim_codes")
                        .insert({
                            import_row_id: storedRow.id,
                            school_id: schoolId,
                            code_hash: codeHash,
                            encrypted_code: encryptClaimCode(code),
                            full_name: String(normalized.full_name || "").trim(),
                            email: String(normalized.email || "").trim().toLowerCase(),
                            student_id: String(normalized.student_id || "").trim() || null,
                            form: String(normalized.form || "").trim() || null,
                            stream: String(normalized.stream || "").trim() || null,
                            subjects: Array.isArray(normalized.subjects) ? normalized.subjects : [],
                            class_code: String(normalized.class_code || "").trim() || null,
                            expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
                        });
                    if (claimError) throw claimError;
                    claimCount += 1;
                    claims.push({
                        email: String(normalized.email || "").trim().toLowerCase(),
                        fullName: String(normalized.full_name || "").trim(),
                        code,
                        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
                    });
                }
            }

            const { error: completionError } = await supabase
                .from("roster_imports")
                .update({
                    status: "completed",
                    accepted_count: acceptedCount,
                    rejected_count: rejectedCount,
                    claim_count: claimCount,
                    completed_at: new Date().toISOString()
                })
                .eq("id", importId);
            if (completionError) throw completionError;

            sendJson(res, 200, {
                success: true,
                importId,
                summary: {
                    accepted: acceptedCount,
                    rejected: rejectedCount,
                    claimsCreated: claimCount
                },
                claims
            });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/schools/academic/structure") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (!["GET", "POST"].includes(req.method)) {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);
            let schoolId = "";
            let payload = null;
            if (req.method === "GET") {
                schoolId = String(url.searchParams.get("schoolId") || user.school_id || "").trim();
            } else {
                payload = await readJsonBody(req);
                schoolId = String(payload.schoolId || user.school_id || "").trim();
            }
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);
            if (!isGlobalAdministratorUser(user)) {
                await requireSchoolAdministratorMembership(user, schoolId);
            }

            if (req.method === "GET") {
                const tableNames = {
                    academicYears: "academic_years",
                    reportingPeriods: "reporting_periods",
                    levels: "school_levels",
                    streams: "school_streams",
                    subjects: "school_subjects",
                    levelSubjectRules: "level_subject_rules",
                    settings: "school_academic_settings",
                    audit: "school_academic_audit"
                };
                const structure = {};
                for (const [key, table] of Object.entries(tableNames)) {
                    let query = supabase.from(table).select("*");
                    if (table === "school_academic_audit") {
                        query = query.eq("school_id", schoolId).order("created_at", { ascending: false }).limit(500);
                    } else if (table === "school_academic_settings") {
                        query = query.eq("school_id", schoolId).maybeSingle();
                    } else if (table === "reporting_periods") {
                        const { data: yearRows, error: yearError } = await supabase
                            .from("academic_years")
                            .select("id")
                            .eq("school_id", schoolId);
                        if (yearError) throw yearError;
                        const yearIds = (yearRows || []).map((row) => row.id);
                        query = yearIds.length
                            ? query.in("academic_year_id", yearIds)
                            : query.eq("academic_year_id", "00000000-0000-0000-0000-000000000000");
                    } else {
                        query = query.eq("school_id", schoolId);
                    }
                    const { data, error } = await query;
                    if (error) throw error;
                    if (table === "school_academic_settings") {
                        structure[key] = data ? { ...data, school_id: schoolId } : { school_id: schoolId };
                    } else {
                        structure[key] = (data || []).map((row) =>
                            row.school_id ? row : { ...row, school_id: schoolId }
                        );
                    }
                }
                sendJson(res, 200, { success: true, structure });
                return;
            }

            const structure = payload.structure && typeof payload.structure === "object" ? payload.structure : {};
            const tableConfig = {
                academicYears: "academic_years",
                reportingPeriods: "reporting_periods",
                levels: "school_levels",
                streams: "school_streams",
                subjects: "school_subjects",
                levelSubjectRules: "level_subject_rules",
                settings: "school_academic_settings"
            };
            const structureResult = {};
            for (const [key, table] of Object.entries(tableConfig)) {
                if (key === "settings" && structure[key] && typeof structure[key] === "object") {
                    const settingsRow = { ...structure[key], school_id: schoolId };
                    const { error } = await supabase
                        .from(table)
                        .upsert(settingsRow, { onConflict: "school_id" });
                    if (error) throw error;
                    const { data, error: readError } = await supabase
                        .from(table)
                        .select("*")
                        .eq("school_id", schoolId)
                        .maybeSingle();
                    if (readError) throw readError;
                    structureResult[key] = data ? { ...data, school_id: schoolId } : { school_id: schoolId };
                    continue;
                }
                if (!Array.isArray(structure[key])) continue;
                let rows = structure[key];
                if (table === "reporting_periods") {
                    rows = rows.map((row) => {
                        const sanitized = { ...row };
                        delete sanitized.school_id;
                        if (!sanitized.id) delete sanitized.id;
                        return sanitized;
                    });
                } else {
                    rows = rows.map((row) => {
                        const sanitized = { ...row, school_id: schoolId };
                        if (!sanitized.id) delete sanitized.id;
                        return sanitized;
                    });
                }

                let existingQuery = supabase.from(table).select("id");
                if (table === "reporting_periods") {
                    const { data: yearRows, error: yearError } = await supabase
                        .from("academic_years")
                        .select("id")
                        .eq("school_id", schoolId);
                    if (yearError) throw yearError;
                    const yearIds = (yearRows || []).map((row) => row.id);
                    existingQuery = yearIds.length
                        ? existingQuery.in("academic_year_id", yearIds)
                        : existingQuery.eq("academic_year_id", "00000000-0000-0000-0000-000000000000");
                } else {
                    existingQuery = existingQuery.eq("school_id", schoolId);
                }
                const { data: existingRows, error: existingError } = await existingQuery;
                if (existingError) throw existingError;

                if (rows.length) {
                    const { error } = await supabase.from(table).upsert(rows).select("*");
                    if (error) throw error;
                }

                const submittedIds = new Set(rows.map((row) => row.id).filter(Boolean));
                const removedIds = (existingRows || [])
                    .map((row) => row.id)
                    .filter((id) => id && !submittedIds.has(id));
                if (removedIds.length) {
                    const { error } = await supabase.from(table).delete().in("id", removedIds);
                    if (error) throw error;
                }

                let reloadQuery = supabase.from(table).select("*");
                if (table === "reporting_periods") {
                    const { data: yearRows, error: yearError } = await supabase
                        .from("academic_years")
                        .select("id")
                        .eq("school_id", schoolId);
                    if (yearError) throw yearError;
                    const yearIds = (yearRows || []).map((row) => row.id);
                    reloadQuery = yearIds.length
                        ? reloadQuery.in("academic_year_id", yearIds)
                        : reloadQuery.eq("academic_year_id", "00000000-0000-0000-0000-000000000000");
                } else {
                    reloadQuery = reloadQuery.eq("school_id", schoolId);
                }
                const { data: savedRows, error: reloadError } = await reloadQuery;
                if (reloadError) throw reloadError;
                structureResult[key] = (savedRows || []).map((row) =>
                    row.school_id ? row : { ...row, school_id: schoolId }
                );
            }
            sendJson(res, 200, { success: true, structure: structureResult });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/grade-settings") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (!["GET", "POST"].includes(req.method)) {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);
            let payload = null;
            let schoolId = "";
            let classId = "";
            if (req.method === "GET") {
                schoolId = String(url.searchParams.get("schoolId") || user.school_id || "").trim();
                classId = String(url.searchParams.get("classId") || "").trim();
            } else {
                payload = await readJsonBody(req);
                schoolId = String(payload.schoolId || user.school_id || "").trim();
                classId = String(payload.classId || "").trim();
            }
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);
            if (!isGlobalAdministratorUser(user)) {
                await requireSchoolAdministratorMembership(user, schoolId);
            }
            if (req.method === "GET") {
                const config = await getWeightedGradeConfiguration(schoolId, classId || null);
                sendJson(res, 200, { success: true, config });
                return;
            }
            if (payload.scope === "school" || !classId) {
                const courseworkWeight = Number(payload.courseworkWeight);
                const examWeight = Number(payload.examWeight);
                validateWeightTotal(courseworkWeight, examWeight);
                const { error } = await supabase
                    .from("school_grade_settings")
                    .upsert({
                        school_id: schoolId,
                        coursework_name: String(payload.courseworkName || "Coursework").trim(),
                        coursework_weight: courseworkWeight,
                        exam_name: String(payload.examName || "Exam").trim(),
                        exam_weight: examWeight,
                        rounding_places: Number(payload.roundingPlaces ?? 1),
                        numeric_scale: Number(payload.numericScale ?? 100),
                        report_fields: Array.isArray(payload.reportFields) ? payload.reportFields : [],
                        letter_scale: Array.isArray(payload.letterScale) ? payload.letterScale : [],
                        updated_at: new Date().toISOString()
                    }, { onConflict: "school_id" });
                if (error) throw error;
            } else {
                if (!isUuid(classId)) throw httpError("A valid class is required.", 400);
                const courseworkWeight = Number(payload.courseworkWeight);
                const examWeight = Number(payload.examWeight);
                validateWeightTotal(courseworkWeight, examWeight);
                const { error } = await supabase
                    .from("class_grade_settings")
                    .upsert({
                        class_id: classId,
                        school_id: schoolId,
                        coursework_name: String(payload.courseworkName || "").trim() || null,
                        coursework_weight: courseworkWeight,
                        exam_name: String(payload.examName || "").trim() || null,
                        exam_weight: examWeight,
                        updated_at: new Date().toISOString()
                    }, { onConflict: "class_id" });
                if (error) throw error;
            }
            sendJson(res, 200, { success: true });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/list") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method === "GET") {
            (async () => {
                try {
                    requireSupabase();
                    const { data, error } = await supabase.from("schools").select("id, name").order("name");
                    if (error) throw error;
                    sendJson(res, 200, { success: true, schools: data || [] });
                } catch (err) {
                    sendJson(res, 500, { success: false, error: err.message });
                }
            })();
            return;
        }
        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/schools/import-match") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            requireSupabase();
            const payload = await readJsonBody(req);
            const user = await getAuthenticatedUser(req);
            const email = String(user.email || "").trim().toLowerCase();
            const { data: claims, error } = await supabase
                .from("roster_claim_codes")
                .select("school_id")
                .eq("email", email)
                .is("used_at", null)
                .gt("expires_at", new Date().toISOString())
                .limit(1);
            if (error) throw error;
            const match = (claims || [])[0];
            if (!match) {
                sendJson(res, 200, { success: true, matched: false });
                return;
            }
            const { data: school, error: schoolError } = await supabase
                .from("schools")
                .select("id, name")
                .eq("id", match.school_id)
                .maybeSingle();
            if (schoolError) throw schoolError;
            sendJson(res, 200, {
                success: true,
                matched: Boolean(school),
                schoolId: school?.id || null,
                schoolName: school?.name || "this school"
            });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/request-join") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method === "POST") {
            let body = "";
            req.on("data", (chunk) => { body += chunk.toString(); });
            req.on("end", async () => {
                try {
                    requireSupabase();
                    const payload = JSON.parse(body || "{}");
                    const schoolId = String(payload.schoolId || "").trim();
                    if (!schoolId) {
                        sendJson(res, 400, { success: false, error: "SchoolId is required" });
                        return;
                    }

                    const user = await getAuthenticatedUser(req);
                    const email = String(user.email).trim().toLowerCase();
                    const membershipRole = getSchoolMembershipRole(user.status);
                    if (!membershipRole) {
                        sendJson(res, 400, { success: false, error: "Guest accounts cannot join a school" });
                        return;
                    }
                    const isGlobalAdministrator = isGlobalAdministratorUser(user);
                    const { data: school, error: schoolError } = await supabase.from("schools").select("id, config_json").eq("id", schoolId).maybeSingle();
                    if (schoolError) throw schoolError;
                    if (!school) {
                        sendJson(res, 404, { success: false, error: "School not found" });
                        return;
                    }

                    const { data: existingMembership, error: existingMembershipError } = await supabase
                        .from("school_memberships")
                        .select("school_id")
                        .eq("user_id", user.id)
                        .eq("school_id", school.id)
                        .eq("status", "active")
                        .maybeSingle();
                    if (existingMembershipError) throw existingMembershipError;
                    if (existingMembership) {
                        sendJson(res, 200, { success: true, joined: true, alreadyMember: true, school_id: school.id });
                        return;
                    }

                    const claimCode = String(payload.claimCode || "").trim().replace(/\s+/g, "").toUpperCase();
                    if (claimCode) {
                        const codeHash = crypto.createHash("sha256").update(claimCode).digest("hex");
                        const { data: claim, error: claimError } = await supabase
                            .from("roster_claim_codes")
                            .select("id, email, expires_at, used_at")
                            .eq("school_id", school.id)
                            .eq("email", email)
                            .eq("code_hash", codeHash)
                            .maybeSingle();
                        if (claimError) throw claimError;
                        if (!claim) throw httpError("Invalid claim code for this school.", 400);
                        if (claim.used_at) throw httpError("This claim code has already been used.", 400);
                        if (new Date(claim.expires_at).getTime() <= Date.now()) throw httpError("This claim code has expired.", 400);

                        const { error: membershipError } = await supabase
                            .from("school_memberships")
                            .upsert({
                                user_id: user.id,
                                school_id: school.id,
                                role: "student",
                                status: "active"
                            }, { onConflict: "user_id,school_id" });
                        if (membershipError) throw membershipError;
                        if (!user.school_id) {
                            const { error: legacyUpdateError } = await supabase
                                .from("users")
                                .update({ school_id: school.id })
                                .eq("id", user.id);
                            if (legacyUpdateError) throw legacyUpdateError;
                        }
                        const { error: claimUpdateError } = await supabase
                            .from("roster_claim_codes")
                            .update({ used_at: new Date().toISOString(), used_by: user.id })
                            .eq("id", claim.id);
                        if (claimUpdateError) throw claimUpdateError;
                        sendJson(res, 200, {
                            success: true,
                            joined: true,
                            claimed: true,
                            school_id: school.id
                        });
                        return;
                    }

                    const { data: matchingClaim, error: matchingClaimError } = await supabase
                        .from("roster_claim_codes")
                        .select("id")
                        .eq("school_id", school.id)
                        .eq("email", email)
                        .is("used_at", null)
                        .gt("expires_at", new Date().toISOString())
                        .limit(1)
                        .maybeSingle();
                    if (matchingClaimError) throw matchingClaimError;
                    if (matchingClaim) {
                        if (!payload.schoolConfirmed) {
                            sendJson(res, 200, {
                                success: true,
                                requiresSchoolConfirmation: true,
                                school_id: school.id,
                                message: "This email matches an imported roster record. Confirm that this is your school."
                            });
                            return;
                        }
                        sendJson(res, 200, {
                            success: true,
                            requiresClaim: true,
                            school_id: school.id,
                            message: "This email matches an imported roster record. Enter the claim code sent to you."
                        });
                        return;
                    }

                    if (isGlobalAdministrator) {
                        const { error: membershipError } = await supabase
                            .from("school_memberships")
                            .upsert({
                                user_id: user.id,
                                school_id: school.id,
                                role: membershipRole,
                                status: "active"
                            }, { onConflict: "user_id,school_id" });
                        if (membershipError) throw membershipError;
                        if (!user.school_id) {
                            const { error: legacyUpdateError } = await supabase
                                .from("users")
                                .update({ school_id: school.id })
                                .eq("id", user.id);
                            if (legacyUpdateError) throw legacyUpdateError;
                        }
                        sendJson(res, 200, { success: true, joined: true, school_id: school.id });
                        return;
                    }

                    const config = school.config_json || {};
                    const legacyRequests = Array.isArray(config.joinRequests) ? config.joinRequests : [];
                    if (legacyRequests.some((request) => request.email === email && request.status === "pending")) {
                        sendJson(res, 400, { success: false, error: "Join request already pending" });
                        return;
                    }
                    const { data: existingRequest, error: existingRequestError } = await supabase
                        .from("school_join_requests")
                        .select("id")
                        .eq("user_id", user.id)
                        .eq("school_id", school.id)
                        .eq("status", "pending")
                        .limit(1)
                        .maybeSingle();
                    if (existingRequestError) throw existingRequestError;
                    if (existingRequest) {
                        sendJson(res, 400, { success: false, error: "Join request already pending" });
                        return;
                    }
                    const { error: insertRequestError } = await supabase
                        .from("school_join_requests")
                        .insert({ user_id: user.id, school_id: school.id, status: "pending" });
                    if (insertRequestError) throw insertRequestError;
                    sendJson(res, 200, { success: true });
                } catch (err) {
                    sendJson(res, err.statusCode || 500, { success: false, error: err.message });
                }
            });
            return;
        }
        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/schools/join-requests" || url.pathname === "/api/schools/join-requests/respond") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== (url.pathname.endsWith("/respond") ? "POST" : "GET")) {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        const handleRequests = async (payload) => {
            requireSupabase();
            const approver = await getAuthenticatedUser(req);
            const isGlobalAdministrator = isGlobalAdministratorUser(approver);
            const isSchoolAdministrator = String(approver.status) === "School Administrator";
            if (!isGlobalAdministrator && !isSchoolAdministrator) {
                throw httpError("School Administrator access required.", 403);
            }
            const requestedSchoolId = String(payload.schoolId || "").trim();
            let schoolId = requestedSchoolId || approver.school_id;
            if (isSchoolAdministrator) {
                schoolId = await getAuthorizedSchoolId(req, approver, schoolId);
                await requireSchoolAdministratorMembership(approver, schoolId);
            } else if (!schoolId) {
                throw httpError("Select a school to manage.", 400);
            }

            const { data: school, error: schoolError } = await supabase.from("schools").select("id, config_json").eq("id", schoolId).maybeSingle();
            if (schoolError) throw schoolError;
            if (!school) throw httpError("School not found.", 404);
            const config = school.config_json || {};
            const legacyRequests = Array.isArray(config.joinRequests) ? config.joinRequests : [];
            const { data: normalizedRows, error: normalizedError } = await supabase
                .from("school_join_requests")
                .select("id, user_id, status")
                .eq("school_id", school.id)
                .eq("status", "pending");
            if (normalizedError) throw normalizedError;

            const requesterIds = [...new Set((normalizedRows || []).map((request) => request.user_id))];
            const requestersById = new Map();
            if (requesterIds.length) {
                const { data: requesters, error: requestersError } = await supabase
                    .from("users")
                    .select("id, email, name")
                    .in("id", requesterIds);
                if (requestersError) throw requestersError;
                (requesters || []).forEach((requester) => requestersById.set(String(requester.id), requester));
            }
            const normalizedRequests = (normalizedRows || []).map((request) => {
                const requester = requestersById.get(String(request.user_id));
                return requester ? {
                    email: requester.email,
                    name: requester.name || requester.email,
                    status: request.status,
                    source: "normalized",
                    requestId: request.id
                } : null;
            }).filter(Boolean);
            const pendingRequests = new Map();
            legacyRequests.filter((request) => request.status === "pending").forEach((request) => {
                pendingRequests.set(String(request.email).toLowerCase(), { ...request, source: "legacy" });
            });
            normalizedRequests.forEach((request) => {
                const key = String(request.email).toLowerCase();
                if (!pendingRequests.has(key)) pendingRequests.set(key, request);
            });

            if (url.pathname.endsWith("/respond")) {
                const requesterEmail = String(payload.requesterEmail || "").trim().toLowerCase();
                const decision = payload.decision === "accept" ? "accepted" : payload.decision === "reject" ? "rejected" : "";
                const legacyRequest = legacyRequests.find((item) => String(item.email).toLowerCase() === requesterEmail && item.status === "pending");
                const pendingNormalizedRequest = normalizedRequests.find((item) => String(item.email).toLowerCase() === requesterEmail);
                if ((!legacyRequest && !pendingNormalizedRequest) || !decision) throw new Error("Pending request not found");
                if (legacyRequest) {
                    legacyRequest.status = decision;
                    legacyRequest.resolvedAt = new Date().toISOString();
                }
                if (decision === "accepted") {
                    const { data: requester, error: requesterError } = await supabase
                        .from("users")
                        .select("id, status, school_id")
                        .ilike("email", requesterEmail)
                        .maybeSingle();
                    if (requesterError) throw requesterError;
                    if (!requester) throw new Error("Requesting user not found");
                    const membershipRole = getSchoolMembershipRole(requester.status);
                    if (!membershipRole) throw new Error("Guest accounts cannot join a school");
                    const { error: membershipError } = await supabase
                        .from("school_memberships")
                        .upsert({
                            user_id: requester.id,
                            school_id: school.id,
                            role: membershipRole,
                            status: "active"
                        }, { onConflict: "user_id,school_id" });
                    if (membershipError) throw membershipError;
                    if (!requester.school_id) {
                        const { error: assignError } = await supabase.from("users").update({ school_id: school.id }).eq("id", requester.id);
                        if (assignError) throw assignError;
                    }
                }
                if (pendingNormalizedRequest) {
                    const { error: updateNormalizedError } = await supabase
                        .from("school_join_requests")
                        .update({ status: decision, reviewed_by: approver.id })
                        .eq("id", pendingNormalizedRequest.requestId);
                    if (updateNormalizedError) throw updateNormalizedError;
                }
                if (legacyRequest) {
                    const { error: updateLegacyError } = await supabase
                        .from("schools")
                        .update({ config_json: { ...config, joinRequests: legacyRequests } })
                        .eq("id", school.id);
                    if (updateLegacyError) throw updateLegacyError;
                }
                return { success: true };
            }

            return { success: true, requests: [...pendingRequests.values()], schoolId: school.id };
        };

        if (req.method === "GET") {
            (async () => {
                try {
                    sendJson(res, 200, await handleRequests({
                        email: url.searchParams.get("email"),
                        schoolId: url.searchParams.get("schoolId")
                    }));
                }
                catch (err) { sendJson(res, err.statusCode || 500, { success: false, error: err.message }); }
            })();
        } else {
            readJsonBody(req)
                .then((payload) => handleRequests(payload))
                .then((result) => sendJson(res, 200, result))
                .catch((error) => sendJson(res, error.statusCode || 500, { success: false, error: error.message }));
        }
        return;
    }

    if (url.pathname === "/api/schools/create-and-assign") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        readJsonBody(req)
            .then(async (payload) => {
                const user = await getAuthenticatedUser(req);
                const schoolName = String(payload.schoolName || "").trim().replace(/\s+/g, " ");
                if (!schoolName) throw httpError("School name is required.", 400);
                const membershipRole = getSchoolMembershipRole(user.status);
                if (!membershipRole) throw httpError("Guest accounts cannot create or join a school.", 403);

                const { data: existingSchools, error: duplicateLookupError } = await supabase
                    .from("schools")
                    .select("id, name")
                    .ilike("name", schoolName);
                if (duplicateLookupError) throw duplicateLookupError;
                const duplicate = (existingSchools || []).find((school) =>
                    String(school.name || "").trim().replace(/\s+/g, " ").toLowerCase() === schoolName.toLowerCase()
                );
                if (duplicate) {
                    throw httpError("A school with this name already exists.", 409);
                }

                const { data: school, error: createError } = await supabase
                    .from("schools")
                    .insert({ name: schoolName, config_json: {} })
                    .select("id")
                    .single();
                if (createError) throw createError;

                const { error: membershipError } = await supabase
                    .from("school_memberships")
                    .insert({
                        user_id: user.id,
                        school_id: school.id,
                        role: membershipRole,
                        status: "active"
                    });
                if (membershipError) throw membershipError;

                if (!user.school_id) {
                    const { error: updateError } = await supabase
                        .from("users")
                        .update({ school_id: school.id })
                        .eq("id", user.id)
                        .is("school_id", null);
                    if (updateError) throw updateError;
                }
                return { success: true, school_id: school.id };
            })
            .then((result) => sendJson(res, 201, result))
            .catch((error) => sendJson(res, error.statusCode || 500, { success: false, error: error.message }));
        return;
    }

    if (url.pathname === "/api/schools/update-config") {
        setCorsHeaders(res);

        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method === "POST") {
            (async () => {
                try {
                    const payload = await readJsonBody(req);
                    const config_json = payload.config_json;
                    if (!config_json || typeof config_json !== "object" || Array.isArray(config_json)) {
                        throw httpError("A valid config_json object is required", 400);
                    }

                    const user = await getAuthenticatedUser(req);
                    let schoolId = String(payload.schoolId || user.school_id || "").trim();
                    if (!isGlobalAdministratorUser(user)) {
                        schoolId = await getAuthorizedSchoolId(req, user, schoolId);
                        const membership = await getActiveSchoolMembership(user.id, schoolId);
                        const allowedRole = user.status === "Teacher"
                            ? "teacher"
                            : user.status === "School Administrator"
                                ? "school_admin"
                                : null;
                        if (!allowedRole || String(membership?.role || "") !== allowedRole) {
                            throw httpError("Teacher or School Administrator access is required for this school.", 403);
                        }
                    }
                    if (!schoolId) throw httpError("A school is required.", 400);

                    await saveSchoolConfiguration(schoolId, config_json);
                    sendJson(res, 200, { success: true });
                } catch (error) {
                    sendJson(res, error.statusCode || 500, { success: false, error: error.message });
                }
            })();

            return;
        }

        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/schools/announcements") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);

            if (req.method === "GET") {
                const schoolId = await getAuthorizedSchoolId(req, user, url.searchParams.get("schoolId"));
                const { data, error } = await supabase
                    .from("school_announcements")
                    .select("id, school_id, title, category, content, image_path, created_by, created_at, updated_at")
                    .eq("school_id", schoolId)
                    .order("created_at", { ascending: false })
                    .limit(6);
                if (error) throw error;
                sendJson(res, 200, { success: true, announcements: data || [] });
                return;
            }

            if (req.method !== "POST") throw httpError("Method not allowed.", 405);
            const payload = await readJsonBody(req);
            const schoolId = await getAuthorizedSchoolId(req, user, payload.schoolId);
            await requireSchoolUpdateAdministrator(user, schoolId);

            const action = String(payload.action || "create").toLowerCase();
            if (action === "delete") {
                if (!isUuid(payload.id)) throw httpError("A valid update id is required.", 400);
                const { data, error } = await supabase
                    .from("school_announcements")
                    .delete()
                    .eq("id", payload.id)
                    .eq("school_id", schoolId)
                    .select("id, image_path")
                    .maybeSingle();
                if (error) throw error;
                if (!data) throw httpError("School update not found.", 404);
                sendJson(res, 200, { success: true, imagePath: data.image_path || null });
                return;
            }

            const title = String(payload.title || "").trim();
            const content = String(payload.content || "").trim();
            const category = String(payload.category || "news").trim().toLowerCase();
            if (!title || title.length > 150) {
                throw httpError("A title between 1 and 150 characters is required.", 400);
            }
            if (!content || content.length > 4000) {
                throw httpError("Update content must be between 1 and 4000 characters.", 400);
            }
            if (!["news", "announcement", "event", "alert"].includes(category)) {
                throw httpError("Choose a valid update category.", 400);
            }
            const hasImagePath = Object.prototype.hasOwnProperty.call(payload, "imagePath");
            const imagePath = hasImagePath
                ? validateSchoolUpdateImagePath(payload.imagePath, schoolId)
                : null;

            const values = {
                title,
                content,
                category,
                updated_at: new Date().toISOString()
            };
            if (hasImagePath) values.image_path = imagePath;
            if (action === "update") {
                if (!isUuid(payload.id)) throw httpError("A valid update id is required.", 400);
                const { data, error } = await supabase
                    .from("school_announcements")
                    .update(values)
                    .eq("id", payload.id)
                    .eq("school_id", schoolId)
                    .select("id, school_id, title, category, content, image_path, created_by, created_at, updated_at")
                    .maybeSingle();
                if (error) throw error;
                if (!data) throw httpError("School update not found.", 404);
                sendJson(res, 200, { success: true, announcement: data });
                return;
            }
            if (action !== "create") throw httpError("Choose create, update, or delete.", 400);

            const { data, error } = await supabase
                .from("school_announcements")
                .insert({ ...values, image_path: imagePath, school_id: schoolId, created_by: user.id })
                .select("id, school_id, title, category, content, image_path, created_by, created_at, updated_at")
                .single();
            if (error) throw error;
            sendJson(res, 201, { success: true, announcement: data });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/schools/announcements/images") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (!["GET", "POST", "DELETE"].includes(req.method)) {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }

        (async () => {
            requireSupabase();
            if (!SUPABASE_SECRET_KEY) {
                throw httpError("School update images require SUPABASE_SECRET_KEY.", 503);
            }
            const user = await getAuthenticatedUser(req);

            if (req.method === "GET") {
                const schoolId = await getAuthorizedSchoolId(req, user, url.searchParams.get("schoolId"));
                const imagePath = validateSchoolUpdateImagePath(url.searchParams.get("path"), schoolId);
                if (!imagePath) throw httpError("An image path is required.", 400);
                const { data, error } = await supabase.storage.from(SUPABASE_STORAGE_BUCKET).download(imagePath);
                if (error) throw error;
                const contentType = String(data.type || "").toLowerCase();
                if (!SCHOOL_UPDATE_IMAGE_TYPES.has(contentType)) {
                    throw httpError("The stored file is not a supported school update image.", 415);
                }
                const buffer = Buffer.from(await data.arrayBuffer());
                res.writeHead(200, {
                    "Content-Type": contentType,
                    "Content-Length": buffer.length,
                    "Content-Disposition": `inline; filename="${path.basename(imagePath)}"`,
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff"
                });
                res.end(buffer);
                return;
            }

            const payload = req.method === "DELETE" ? await readJsonBody(req) : null;
            const schoolId = await getAuthorizedSchoolId(
                req,
                user,
                payload?.schoolId || req.headers["x-school-id"]
            );
            await requireSchoolUpdateAdministrator(user, schoolId);
            const bucket = supabase.storage.from(SUPABASE_STORAGE_BUCKET);

            if (req.method === "POST") {
                const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
                const extension = SCHOOL_UPDATE_IMAGE_TYPES.get(contentType);
                if (!extension) throw httpError("Choose a JPEG, PNG, GIF, WebP, or AVIF image.", 415);
                const buffer = await readRequestBuffer(req, MAX_SCHOOL_UPDATE_IMAGE_BYTES);
                if (!buffer.length) throw httpError("The selected image is empty.", 400);
                if (!hasValidSchoolUpdateImageSignature(buffer, contentType)) {
                    throw httpError("The uploaded file does not match its image type.", 400);
                }

                const imagePath = `schools/${schoolId}/announcements/${crypto.randomUUID()}.${extension}`;
                const { error } = await bucket.upload(imagePath, buffer, { contentType, upsert: false });
                if (error) throw error;
                sendJson(res, 201, { success: true, imagePath });
                return;
            }

            const imagePath = validateSchoolUpdateImagePath(payload.imagePath, schoolId);
            if (!imagePath) throw httpError("An image path is required.", 400);
            const { error } = await bucket.remove([imagePath]);
            if (error) throw error;
            sendJson(res, 200, { success: true });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }


    if (url.pathname === "/api/admin/schools/config") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            requireSupabase();
            await requireAdministrator(req);
            const schoolId = String(url.searchParams.get("schoolId") || "").trim();
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(schoolId)) {
                throw httpError("A valid school id is required.", 400);
            }
            const { data: school, error: schoolError } = await supabase
                .from("schools")
                .select("id, name, logo_url, config_json")
                .eq("id", schoolId)
                .maybeSingle();
            if (schoolError) throw schoolError;
            if (!school) throw httpError("School not found.", 404);
            const [
                { data: settings, error: settingsError },
                { data: theme, error: themeError }
            ] = await Promise.all([
                supabase.from("school_settings")
                    .select("location, grade_fields, api_endpoint")
                    .eq("school_id", schoolId)
                    .maybeSingle(),
                supabase.from("school_themes")
                    .select("primary_color, secondary_color, accent_color, success_color, warning_color, background_color, text_color")
                    .eq("school_id", schoolId)
                    .maybeSingle()
            ]);
            if (settingsError) throw settingsError;
            if (themeError) throw themeError;
            sendJson(res, 200, { success: true, ...getAdminSchoolConfiguration(school, settings, theme) });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/admin/search") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method === "GET") {
            (async () => {
                try {
                    requireSupabase();
                    const admin = await getAuthenticatedUser(req);
                    const isGlobalAdministrator = isGlobalAdministratorUser(admin);
                    const isSchoolAdministrator = String(admin.status) === "School Administrator";
                    if (!isGlobalAdministrator && !isSchoolAdministrator) {
                        throw httpError("Administrator access required.", 403);
                    }
                    const query = String(url.searchParams.get("q") || "").trim().toLowerCase();
                    let schoolId = null;
                    let schoolMemberIds = null;
                    if (isSchoolAdministrator) {
                        schoolId = await getAuthorizedSchoolId(req, admin, url.searchParams.get("schoolId"));
                        await requireSchoolAdministratorMembership(admin, schoolId);
                        const { data: memberships, error: membershipsError } = await supabase
                            .from("school_memberships")
                            .select("user_id")
                            .eq("school_id", schoolId)
                            .eq("status", "active");
                        if (membershipsError) throw membershipsError;
                        schoolMemberIds = (memberships || []).map((membership) => membership.user_id);
                    }
                    const [users, schools] = await Promise.all([
                        schoolMemberIds && schoolMemberIds.length === 0
                            ? Promise.resolve([])
                            : getPagedRows(() => {
                            let userQuery = supabase.from("users").select("email, name, status, school_id, lastSignedIn");
                            if (schoolMemberIds) userQuery = userQuery.in("id", schoolMemberIds);
                            return userQuery;
                        }, ["id"]),
                        getPagedRows(() => {
                            let schoolQuery = supabase.from("schools").select("id, name, logo_url, config_json");
                            if (schoolId) schoolQuery = schoolQuery.eq("id", schoolId);
                            return schoolQuery;
                        }, ["id"])
                    ]);

                    const normalizedUsers = (users || []).map((user) => ({
                        ...user,
                        status: normalizeUserStatus(user.status)
                    }));
                    const userRows = normalizedUsers.filter((user) => {
                        if (!query) return true;
                        return [user.email, user.name, user.status, user.school_id]
                            .some((value) => String(value || "").toLowerCase().includes(query));
                    });
                    const schoolRows = schools.map((school) => {
                        const creator = normalizedUsers.find((user) => user.school_id === school.id) || null;
                        return { ...school, creator };
                    }).filter((school) => {
                        if (!query) return true;
                        return [school.id, school.name, school.creator?.name, school.creator?.email]
                            .some((value) => String(value || "").toLowerCase().includes(query));
                    });

                    sendJson(res, 200, { success: true, users: userRows, schools: schoolRows });
                } catch (err) {
                    sendJson(res, err.statusCode || 500, { success: false, error: err.message });
                }
            })();
            return;
        }

        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/admin/users/update" || url.pathname === "/api/admin/users/delete"
        || url.pathname === "/api/admin/schools/update" || url.pathname === "/api/admin/schools/delete") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            requireSupabase();
            const payload = await readJsonBody(req);

            if (url.pathname === "/api/admin/users/update") {
                const admin = await requireAdministrator(req);
                const email = String(payload.email || "").trim().toLowerCase();
                const status = String(payload.status || "").trim();
                const validGlobalRoles = ["Student", "Teacher", "School Administrator", "Administrator", "Guest"];
                if (!email || !validGlobalRoles.includes(status)) {
                    throw httpError("Valid email and role are required.", 400);
                }
                if (String(admin.email).toLowerCase() === email) {
                    throw httpError("You cannot change your own role.", 400);
                }
                const { data: target, error: targetError } = await supabase
                    .from("users")
                    .select("id, school_id")
                    .ilike("email", email)
                    .maybeSingle();
                if (targetError) throw targetError;
                if (!target) throw httpError("User account not found.", 404);
                const { error: updateError } = await supabase.from("users").update({ status }).eq("id", target.id);
                if (updateError) throw updateError;

                if (target.school_id) {
                    const membershipRole = getSchoolMembershipRole(status);
                    const membershipQuery = supabase
                        .from("school_memberships")
                        .select("user_id")
                        .eq("user_id", target.id)
                        .eq("school_id", target.school_id)
                        .maybeSingle();
                    const { data: existingMembership, error: membershipLookupError } = await membershipQuery;
                    if (membershipLookupError) throw membershipLookupError;

                    if (membershipRole) {
                        if (existingMembership) {
                            const { error: membershipUpdateError } = await supabase
                                .from("school_memberships")
                                .update({ role: membershipRole, status: "active" })
                                .eq("user_id", target.id)
                                .eq("school_id", target.school_id);
                            if (membershipUpdateError) throw membershipUpdateError;
                        } else {
                            const { error: membershipInsertError } = await supabase
                                .from("school_memberships")
                                .insert({
                                    user_id: target.id,
                                    school_id: target.school_id,
                                    role: membershipRole,
                                    status: "active"
                                });
                            if (membershipInsertError) throw membershipInsertError;
                        }
                    } else {
                        const { error: membershipUpdateError } = await supabase
                            .from("school_memberships")
                            .update({ status: "inactive" })
                            .eq("user_id", target.id)
                            .eq("school_id", target.school_id);
                        if (membershipUpdateError) throw membershipUpdateError;
                    }
                }
            } else if (url.pathname === "/api/admin/users/delete") {
                const adminUser = await requireAdministrator(req);
                const email = String(payload.email || "").trim().toLowerCase();
                if (!email || email === String(adminUser.email).toLowerCase()) {
                    throw httpError("A different user email is required.", 400);
                }
                const { data: target, error: targetError } = await supabase
                    .from("users")
                    .select("id")
                    .ilike("email", email)
                    .maybeSingle();
                if (targetError) throw targetError;
                if (!target) throw httpError("User account not found.", 404);
                const { error: deleteError } = await supabase.from("users").delete().eq("id", target.id);
                if (deleteError) throw deleteError;
            } else if (url.pathname === "/api/admin/schools/delete") {
                await requireAdministrator(req);
                const schoolId = String(payload.schoolId || "").trim();
                const confirmName = String(payload.confirmName || "").trim();
                if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(schoolId)) {
                    throw httpError("A valid school id is required.", 400);
                }
                const { data: school, error: schoolError } = await supabase
                    .from("schools")
                    .select("id, name")
                    .eq("id", schoolId)
                    .maybeSingle();
                if (schoolError) throw schoolError;
                if (!school) throw httpError("School not found.", 404);
                if (!confirmName || confirmName !== String(school.name || "").trim()) {
                    throw httpError("The school name confirmation did not match.", 400);
                }
                const { error: deleteError } = await supabase.from("schools").delete().eq("id", schoolId);
                if (deleteError) throw deleteError;
            } else {
                await requireAdministrator(req);
                const schoolId = String(payload.schoolId || "").trim();
                if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(schoolId)) {
                    throw httpError("A valid school id is required.", 400);
                }
                if (!payload.config_json || typeof payload.config_json !== "object") {
                    throw httpError("School configuration is required.", 400);
                }
                if (Array.isArray(payload.config_json)) {
                    throw httpError("School configuration must be an object.", 400);
                }
                await saveSchoolConfiguration(schoolId, payload.config_json);
            }

            sendJson(res, 200, { success: true });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }


    if (url.pathname === "/api/events") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            const scope = await getStorageScope(req);
            res.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no"
            });
            res.write("retry: 3000\nevent: ready\ndata: {}\n\n");
            const client = { schoolId: String(scope.schoolId), response: res };
            realtimeClients.add(client);
            const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 25000);
            heartbeat.unref?.();
            res.on("close", () => {
                clearInterval(heartbeat);
                realtimeClients.delete(client);
            });
        })().catch((error) => {
            if (!res.headersSent) sendJson(res, error.statusCode || 500, { success: false, error: error.message });
            else res.end();
        });
        return;
    }

    if (url.pathname === "/api/files") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        const respondWithError = (error) => {
            if (res.headersSent) return;
            sendJson(res, error.statusCode || 500, { success: false, error: error.message || "File storage failed." });
        };

        if (!["GET", "POST", "DELETE"].includes(req.method)) {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }

        (async () => {
            if (!SUPABASE_SECRET_KEY) {
                const error = new Error("File storage requires SUPABASE_SECRET_KEY in the server environment.");
                error.statusCode = 503;
                throw error;
            }
            const scope = await getStorageScope(req);
            const bucket = requireSupabase().storage.from(SUPABASE_STORAGE_BUCKET);
            const objectPath = url.searchParams.get("path");
            const objectName = objectPath?.startsWith(`${scope.prefix}/`)
                ? objectPath.slice(scope.prefix.length + 1)
                : "";
            const validObjectPath = Boolean(objectName) && !objectName.includes("/") && !objectName.includes("..") && objectName !== ".";

            if (req.method === "GET" && objectPath && url.searchParams.get("download") === "true") {
                if (!validObjectPath) {
                    const error = new Error("You do not have access to this file.");
                    error.statusCode = 403;
                    throw error;
                }
                const { data, error } = await bucket.download(objectPath);
                if (error) throw error;
                const buffer = Buffer.from(await data.arrayBuffer());
                res.writeHead(200, {
                    "Content-Type": data.type || "application/octet-stream",
                    "Content-Length": buffer.length,
                    "Content-Disposition": `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(path.basename(objectPath).replace(/^[^_]+__/, ""))}`,
                    "Cache-Control": "private, no-store"
                });
                res.end(buffer);
                return;
            }

            if (req.method === "GET") {
                const { data, error } = await bucket.list(scope.prefix, {
                    limit: 100,
                    sortBy: { column: "created_at", order: "desc" }
                });
                if (error) throw error;
                const files = (data || []).filter((item) => item.id).map((item) => ({
                    filename: item.name.includes("__") ? item.name.split("__").slice(1).join("__") : item.name,
                    path: `${scope.prefix}/${item.name}`,
                    size: item.metadata?.size || 0,
                    mimeType: item.metadata?.mimetype || "application/octet-stream",
                    createdAt: item.created_at || null
                }));
                sendJson(res, 200, { success: true, files });
                return;
            }

            if (req.method === "POST") {
                let filename = "";
                try {
                    filename = decodeURIComponent(String(req.headers["x-file-name"] || "").trim());
                } catch {
                    const error = new Error("Invalid file name encoding.");
                    error.statusCode = 400;
                    throw error;
                }
                const safeName = sanitizeFileName(filename);
                const buffer = await readRequestBuffer(req, MAX_UPLOAD_BYTES);
                if (!buffer.length) {
                    const error = new Error("The uploaded file is empty.");
                    error.statusCode = 400;
                    throw error;
                }
                const contentType = String(req.headers["content-type"] || "application/octet-stream");
                const safeContentType = /^[\w.+-]+\/[\w.+-]+$/.test(contentType) ? contentType : "application/octet-stream";
                const storagePath = `${scope.prefix}/${crypto.randomUUID()}__${safeName}`;
                const { error } = await bucket.upload(storagePath, buffer, {
                    contentType: safeContentType,
                    upsert: false
                });
                if (error) throw error;
                sendJson(res, 201, { success: true, filename: safeName, path: storagePath, size: buffer.length });
                return;
            }

            if (!objectPath) {
                const error = new Error("Missing file path.");
                error.statusCode = 400;
                throw error;
            }
            if (!validObjectPath) {
                const error = new Error("You do not have access to this file.");
                error.statusCode = 403;
                throw error;
            }
            const { error } = await bucket.remove([objectPath]);
            if (error) throw error;
            sendJson(res, 200, { success: true, path: objectPath });
        })().catch(respondWithError);
        return;
    }

    let filePath = path.join(rootDir, pathname === "/" ? "main.html" : pathname);
    if (!filePath.startsWith(rootDir)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden");
        return;
    }

    if (!fs.existsSync(filePath)) {
        const fallbackPath = path.join(rootDir, "web", pathname === "/" ? "main.html" : pathname.replace(/^\/+/, ""));
        if (fallbackPath.startsWith(rootDir) && fs.existsSync(fallbackPath)) {
            filePath = fallbackPath;
        }
    }

    if (fs.existsSync(filePath)) {
        sendStaticFile(res, filePath);
    } else {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
    }

}




(async function startServer() {
    try {
        await initializeDatabase();
        requireSupabase();
        initializeRealtime();
        const server = http.createServer(handleRequest);
        server.listen(PORT, "0.0.0.0", () => {
            console.log(`LMS ${getVersion().version} running at http://localhost:${PORT}`);
            console.log(`Use Ctrl+C to stop.`);
        });
    } catch (error) {
        console.error("Failed to initialize LMS server:", error);
        process.exit(1);
    }
})();

