const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { isDeepStrictEqual } = require("util");
const { legacyIdToUuid } = require("./Helpers/normalized_data_utils");
const EmailService = require("./Helpers/email_service");
const EmailOutboxWorker = require("./Helpers/email_outbox_worker");
const PasswordHash = require("./Helpers/password_hash");
const RosterImportUtils = require("./Helpers/roster_import_utils");
const StudentClaimUtils = require("./Helpers/student_claim_utils");
const { getScheduledTimetableRequirements } = require("./Helpers/timetable_utils");


const { createClient } = require("@supabase/supabase-js");


const PORT = process.env.PORT || 3000;
const passwordResetRequestBuckets = new Map();
let emailOutboxWorkerRunning = false;
let lastEmailOutboxWorkerErrorAt = 0;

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
    const isGlobalAdministrator = isGlobalAdministratorUser(user);
    let schoolId = String(req.headers["x-school-id"] || "").trim();
    if (!isGlobalAdministrator) {
        schoolId = await getAuthorizedSchoolId(req, user, schoolId);
        await requireSchoolAdministratorMembership(user, schoolId);
    }
    if (!schoolId && isGlobalAdministrator) {
        const users = await getAllRows("users", columns, ["id"]);
        return users.map((account) => ({ ...account, status: normalizeUserStatus(account.status) }));
    }

    const memberships = await getPagedRows(
        () => requireSupabase().from("school_memberships")
            .select("user_id, role")
            .eq("school_id", schoolId)
            .eq("status", "active"),
        ["user_id"]
    );
    const userIds = [...new Set(memberships.map((membership) => String(membership.user_id)))];
    if (!userIds.length) return [];

    const schoolRoles = new Map(memberships.map((membership) => [
        String(membership.user_id),
        String(membership.role || "").toLowerCase()
    ]));
    const users = await getPagedRows(
        () => requireSupabase().from("users").select(columns).in("id", userIds),
        ["id"]
    );
    return users.map((account) => ({
        ...account,
        status: normalizeUserStatus(account.status),
        school_role: schoolRoles.get(String(account.id)) || null
    }));
}

function httpError(message, statusCode) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function normalizeSubjectIdList(values, label = "Subject IDs") {
    if (!Array.isArray(values)) throw httpError(`${label} must be a list.`, 400);
    const ids = [...new Set(values.map((value) => String(value || "").trim()))];
    if (ids.some((id) => !isUuid(id))) throw httpError(`${label} must contain valid subject identifiers.`, 400);
    return ids;
}

function validateCurriculumShape(curriculum) {
    const requiredSubjectIds = normalizeSubjectIdList(curriculum.required_subject_ids || [], "Required subjects");
    const studentChoicesEnabled = curriculum.student_choices_enabled !== false;
    const choiceGroups = curriculum.choice_groups || [];
    if (!Array.isArray(choiceGroups)) throw httpError("Choice groups must be a list.", 400);
    const usedIds = new Set(requiredSubjectIds);
    const normalizedGroups = choiceGroups.map((group) => {
        if (!group || typeof group !== "object" || Array.isArray(group)) {
            throw httpError("Each choice group must be an object.", 400);
        }
        const subjectIds = normalizeSubjectIdList(group.subject_ids || [], "Choice group subjects");
        const minimum = Number(group.minimum_selections ?? 0);
        const maximum = Number(group.maximum_selections ?? subjectIds.length);
        if (!subjectIds.length || !Number.isInteger(minimum) || !Number.isInteger(maximum)
            || minimum < 0 || maximum < minimum || maximum > subjectIds.length) {
            throw httpError("Each choice group needs valid subjects and selection minimum/maximum values.", 400);
        }
        subjectIds.forEach((id) => {
            if (usedIds.has(id)) throw httpError("A subject can only appear once in a curriculum.", 400);
            usedIds.add(id);
        });
        return {
            name: String(group.name || "").trim().slice(0, 120),
            subject_ids: subjectIds,
            minimum_selections: minimum,
            maximum_selections: maximum
        };
    });
    if (!studentChoicesEnabled && (!requiredSubjectIds.length || normalizedGroups.length)) {
        throw httpError("A fixed-subject curriculum needs one or more required subjects and cannot have student choice groups.", 400);
    }
    if (studentChoicesEnabled && !requiredSubjectIds.length && normalizedGroups.every((group) => !group.subject_ids.length)) {
        throw httpError("Add at least one required or choice-group subject to a curriculum.", 400);
    }
    const totalMinimum = curriculum.minimum_total_subjects === "" || curriculum.minimum_total_subjects == null
        ? null : Number(curriculum.minimum_total_subjects);
    const totalMaximum = curriculum.maximum_total_subjects === "" || curriculum.maximum_total_subjects == null
        ? null : Number(curriculum.maximum_total_subjects);
    if ((totalMinimum !== null && (!Number.isInteger(totalMinimum) || totalMinimum < 0))
        || (totalMaximum !== null && (!Number.isInteger(totalMaximum) || totalMaximum < 0))
        || (totalMinimum !== null && totalMaximum !== null && totalMinimum > totalMaximum)) {
        throw httpError("The total-subject minimum and maximum must be valid and in order.", 400);
    }
    const requiredSelections = requiredSubjectIds.length
        + normalizedGroups.reduce((total, group) => total + group.minimum_selections, 0);
    const maximumSelections = requiredSubjectIds.length
        + normalizedGroups.reduce((total, group) => total + group.maximum_selections, 0);
    if ((totalMinimum !== null && totalMinimum > maximumSelections)
        || (totalMaximum !== null && totalMaximum < requiredSelections)) {
        throw httpError("The configured total-subject range cannot be satisfied by the required subjects and choice groups.", 400);
    }
    return {
        required_subject_ids: requiredSubjectIds,
        choice_groups: normalizedGroups,
        student_choices_enabled: studentChoicesEnabled,
        minimum_total_subjects: studentChoicesEnabled ? totalMinimum : null,
        maximum_total_subjects: studentChoicesEnabled ? totalMaximum : null
    };
}

function isMissingSchemaColumn(error) {
    return error?.code === "42703"
        || error?.code === "PGRST204"
        || error?.code === "PGRST205"
        || /column .* does not exist|could not find the .* column/i.test(String(error?.message || ""));
}

function isMissingSchemaTable(error) {
    return error?.code === "42P01"
        || error?.code === "PGRST205"
        || /relation .* does not exist|could not find the table/i.test(String(error?.message || ""));
}

function getAcademicMigrationError(error) {
    if (isMissingSchemaTable(error) || isMissingSchemaColumn(error)
        || error?.code === "PGRST202"
        || /function .* does not exist|could not find the function/i.test(String(error?.message || ""))) {
        return httpError("Apply Code/Database/academic_stream_curricula.sql before using this academic feature.", 503);
    }
    return error;
}

function getAcademicEnrollmentError(error) {
    if (error?.code === "P0001") return httpError(error.message, 409);
    return error;
}

async function getAuthenticatedUser(req) {
    const claims = getSessionClaims(req);
    const { data: user, error } = await requireSupabase()
        .from("users")
        .select("id, email, name, status, school_id, preferences, createdAt, lastSignedIn, auth_version")
        .ilike("email", claims.email)
        .maybeSingle();
    if (error) throw error;
    if (!user) throw httpError("User account not found.", 401);
    if (claims.authVersion !== Number(user.auth_version || 0)) {
        throw httpError("Your password changed. Sign in again.", 401);
    }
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

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
    const buffer = await readRequestBuffer(req, maxBytes);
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

function normalizeTeacherRow(record, columnMap = {}) {
      const get = (canonicalName) => {
          const sourceName = columnMap[canonicalName] || canonicalName;
          return String(record[sourceName] || "").trim();
      };
      return {
          full_name: get("full_name"),
          email: get("email").toLowerCase()
      };
}

function normalizeClaimCode(code) {
      return String(code || "").replace(/[\s-]+/g, "").toUpperCase();
}

function generateClaimCode() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.randomBytes(10);
    return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function generateTeacherClaimCode() {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const symbols = Array.from(crypto.randomBytes(32), (byte) => alphabet[byte & 31]).join("");
      return symbols.match(/.{1,4}/g).join("-");
}

async function createDirectSchoolAccount(supabase, {
      schoolId,
      accountRole,
      fullName,
      email,
      studentId
}) {
      const { data: existingUser, error: existingUserError } = await supabase
          .from("users")
          .select("id")
          .eq("email", email)
          .maybeSingle();
      if (existingUserError) throw existingUserError;
      if (existingUser) throw httpError("An account with this email already exists.", 409);

      const now = new Date().toISOString();
      const { data: account, error: accountError } = await supabase
          .from("users")
          .insert({
              email,
              name: fullName,
              status: "Student",
              preferences: { autoLogin: false, notifications: false },
              passwordHash: "",
              school_id: schoolId,
              createdAt: now,
              lastSignedIn: null
          })
          .select("id, email, name")
          .single();
      if (accountError) {
          if (accountError.code === "23505") throw httpError("An account with this email already exists.", 409);
          throw accountError;
      }

      try {
          const { error: membershipError } = await supabase
              .from("school_memberships")
              .insert({
                  user_id: account.id,
                  school_id: schoolId,
                  role: accountRole,
                  status: "active"
              });
          if (membershipError) throw membershipError;

          let assignedStudentId = "";
          if (accountRole === "student") {
              assignedStudentId = String(studentId || "").trim()
                  || StudentClaimUtils.generateSchoolStudentId(account.id);
              if (assignedStudentId.length > 64) {
                  throw httpError("Student ID must be 64 characters or fewer.", 400);
              }
              const { error: assignmentError } = await supabase
                  .from("roster_student_assignments")
                  .insert({
                      school_id: schoolId,
                      user_id: account.id,
                      student_id: assignedStudentId,
                      updated_at: now
                  });
              if (assignmentError) throw assignmentError;
          }

          return { account, studentId: assignedStudentId };
      } catch (error) {
          const { error: membershipCleanupError } = await supabase
              .from("school_memberships")
              .delete()
              .eq("user_id", account.id)
              .eq("school_id", schoolId);
          if (membershipCleanupError) {
              console.error("Could not remove a partial direct account membership:", membershipCleanupError.message);
          }
          const { error: assignmentCleanupError } = await supabase
              .from("roster_student_assignments")
              .delete()
              .eq("user_id", account.id)
              .eq("school_id", schoolId);
          if (assignmentCleanupError) {
              console.error("Could not remove a partial direct student assignment:", assignmentCleanupError.message);
          }
          const { error: accountCleanupError } = await supabase.from("users").delete().eq("id", account.id);
          if (accountCleanupError) {
              console.error("Could not remove a partial direct account:", accountCleanupError.message);
          }
          throw error;
      }
}

async function removeDirectSchoolAccount(supabase, schoolId, accountId) {
      const { error: assignmentError } = await supabase
          .from("roster_student_assignments")
          .delete()
          .eq("school_id", schoolId)
          .eq("user_id", accountId);
      if (assignmentError) throw assignmentError;
      const { error: membershipError } = await supabase
          .from("school_memberships")
          .delete()
          .eq("school_id", schoolId)
          .eq("user_id", accountId);
      if (membershipError) throw membershipError;
      const { error: userError } = await supabase.from("users").delete().eq("id", accountId);
      if (userError) throw userError;
}

function encryptClaimCode(code) {
      const secret = process.env.CLAIM_CODE_ENCRYPTION_KEY || getSessionSecret();
      const key = crypto.createHash("sha256").update(secret).digest();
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
    const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);
    const schoolRole = String(schoolMembership?.role || "").toLowerCase();
    const isStudent = schoolRole === "student";
    const isTeacher = schoolRole === "teacher";
    const isAdministrator = await hasSchoolAdministratorAccess(user, schoolId);
    let schoolJoinRequestsAllowed = true;
    if (isStudent) {
        const settingsResult = await requireSupabase().from("school_academic_settings")
            .select("allow_student_class_join_requests")
            .eq("school_id", schoolId)
            .maybeSingle();
        if (settingsResult.error && !isMissingSchemaColumn(settingsResult.error)) throw settingsResult.error;
        schoolJoinRequestsAllowed = settingsResult.data?.allow_student_class_join_requests !== false;
    }
    let visibleClassIds = null;
    if (!isStudent && !isAdministrator) {
        const [createdClasses, teacherMemberships] = await Promise.all([
            getPagedRows(() => requireSupabase().from("classes")
                .select("id")
                .eq("school_id", schoolId)
                .eq("created_by", user.id), ["id"]),
            isTeacher
                ? getPagedRows(() => requireSupabase().from("class_members")
                    .select("class_id")
                    .eq("user_id", user.id)
                    .eq("role", "teacher"), ["class_id"])
                : Promise.resolve([])
        ]);
        visibleClassIds = [...new Set([
            ...createdClasses.map((classRow) => String(classRow.id)),
            ...teacherMemberships.map((membership) => String(membership.class_id))
        ])];
        if (!visibleClassIds.length) return [];
    }
    let classRows;
    try {
        classRows = await getPagedRows(() => {
            let query = requireSupabase()
                .from("classes")
                .select("id, school_id, name, subject, created_by, created_at, allow_student_join_requests")
                .eq("school_id", schoolId);
            if (visibleClassIds) query = query.in("id", visibleClassIds);
            return query;
        }, ["id"]);
    } catch (error) {
        if (!isMissingSchemaColumn(error)) throw error;
        classRows = await getPagedRows(() => {
        let query = requireSupabase()
            .from("classes")
            .select("id, school_id, name, subject, created_by, created_at")
            .eq("school_id", schoolId);
        if (visibleClassIds) query = query.in("id", visibleClassIds);
        return query;
        }, ["id"]);
        classRows.forEach((classRow) => { classRow.allow_student_join_requests = null; });
    }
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
            allowStudentJoinRequests: classRow.allow_student_join_requests,
            canRequestJoin: classRow.allow_student_join_requests == null
                ? schoolJoinRequestsAllowed
                : classRow.allow_student_join_requests === true,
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

async function isAssignedClassTeacher(user, classId) {
    const [{ data: classRow, error: classError }, { data: classMembership, error: classMembershipError }] = await Promise.all([
        requireSupabase().from("classes").select("school_id").eq("id", classId).maybeSingle(),
        requireSupabase()
        .from("class_members")
        .select("role")
        .eq("class_id", classId)
        .eq("user_id", user.id)
        .maybeSingle()
    ]);
    if (classError) throw classError;
    if (classMembershipError) throw classMembershipError;
    if (!classRow) return false;
    const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
    return String(schoolMembership?.role || "").toLowerCase() === "teacher"
        && String(classMembership?.role || "").toLowerCase() === "teacher";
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
    const viewerMembership = members.find((member) => String(member.user_id) === String(viewer.id));
    const [membershipRole, schoolMembership] = [
        String(viewerMembership?.role || "").toLowerCase(),
        await getActiveSchoolMembership(viewer.id, classRow.school_id)
    ];
    const schoolRole = String(schoolMembership?.role || "").toLowerCase();
    const isAssignedTeacher = schoolRole === "teacher" && membershipRole === "teacher";
    const isEnrolledStudent = schoolRole === "student" && membershipRole === "student";
    const authorizedOwner = isOwner && schoolRole === "teacher";
    const canManage = authorizedOwner || isAdministrator || isAssignedTeacher;
    if (!canManage && !isEnrolledStudent) throw httpError("You do not have access to this class.", 403);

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
        isEnrolled: isEnrolledStudent,
        studentGrades
    };
}

async function getQuizAccess(user, classRow) {
    const isOwner = String(classRow.created_by) === String(user.id);
    const { data: membership, error } = await requireSupabase()
        .from("class_members")
        .select("role")
        .eq("class_id", classRow.id)
        .eq("user_id", user.id)
        .maybeSingle();
    if (error) throw error;
    const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
    const schoolRole = String(schoolMembership?.role || "").toLowerCase();
    const isAssignedTeacher = schoolRole === "teacher"
        && String(membership?.role || "").toLowerCase() === "teacher";
    const authorizedOwner = isOwner && schoolRole === "teacher";
    const canManage = authorizedOwner || isAssignedTeacher || await hasSchoolAdministratorAccess(user, classRow.school_id);
    const isStudent = String(membership?.role || "").toLowerCase() === "student"
        && schoolRole === "student";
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
    const weightRules = Array.isArray(schoolConfig.weight_rules) && schoolConfig.weight_rules.length
        ? schoolConfig.weight_rules
        : [{
            id: "",
            name: "School default",
            scope: "school",
            isDefault: true,
            reportingPeriodId: "",
            levelId: "",
            subjectId: "",
            buckets: [
                { name: schoolConfig.coursework_name || "Coursework", type: "coursework", weight: Number(schoolConfig.coursework_weight ?? 40) },
                { name: schoolConfig.exam_name || "Exam", type: "exam", weight: Number(schoolConfig.exam_weight ?? 60) }
            ]
        }];
    const selectedWeightRuleId = classSettings?.weight_rule_id || "";
    const selectedWeightRule = weightRules.find((rule) => rule.id === selectedWeightRuleId);
    const activeWeightRule = selectedWeightRule || weightRules.find((rule) => rule.isDefault) || weightRules[0];
    if (!activeWeightRule) throw httpError("No grade weight rule is available for this school.", 409);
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
        reportFields: Array.isArray(schoolConfig.report_fields) ? schoolConfig.report_fields : [],
        weightRules,
        selectedWeightRuleId: activeWeightRule.id || "",
        activeWeightRule,
        weightRuleWarning: selectedWeightRuleId && !selectedWeightRule
            ? "The previously selected class rule was removed. The school default is being used; choose a current rule."
            : ""
    };
}

function validateWeightTotal(courseworkWeight, examWeight) {
    const total = Number(courseworkWeight) + Number(examWeight);
    if (!Number.isFinite(total) || Math.abs(total - 100) > 0.0001) {
        throw httpError("Coursework and Exam weights must add up to 100%.", 400);
    }
}

async function validateGradeWeightRuleTargets(schoolId, rules) {
    const periodIds = [...new Set(rules.map((rule) => rule.reportingPeriodId).filter(Boolean))];
    const levelIds = [...new Set(rules.map((rule) => rule.levelId).filter(Boolean))];
    const subjectIds = [...new Set(rules.map((rule) => rule.subjectId).filter(Boolean))];
    const db = requireSupabase();
    const [yearResult, levelResult, subjectResult] = await Promise.all([
        periodIds.length
            ? db.from("academic_years").select("id").eq("school_id", schoolId)
            : Promise.resolve({ data: [], error: null }),
        levelIds.length
            ? db.from("school_levels").select("id").eq("school_id", schoolId).in("id", levelIds)
            : Promise.resolve({ data: [], error: null }),
        subjectIds.length
            ? db.from("school_subjects").select("id").eq("school_id", schoolId).in("id", subjectIds)
            : Promise.resolve({ data: [], error: null })
    ]);
    if (yearResult.error) throw yearResult.error;
    if (levelResult.error) throw levelResult.error;
    if (subjectResult.error) throw subjectResult.error;
    const yearIds = (yearResult.data || []).map((row) => row.id);
    const periodResult = periodIds.length && yearIds.length
        ? await db.from("reporting_periods").select("id").in("academic_year_id", yearIds).in("id", periodIds)
        : { data: [], error: null };
    if (periodResult.error) throw periodResult.error;
    if ((periodResult.data || []).length !== periodIds.length) {
        throw httpError("Each reporting period must belong to this school.", 400);
    }
    if ((levelResult.data || []).length !== levelIds.length) {
        throw httpError("Each form must belong to this school.", 400);
    }
    if ((subjectResult.data || []).length !== subjectIds.length) {
        throw httpError("Each subject must belong to this school.", 400);
    }
}

function normalizeGradeWeightRules(rawRules) {
    if (!Array.isArray(rawRules) || rawRules.length < 1 || rawRules.length > 100) {
        throw httpError("Add between 1 and 100 grade weight rules.", 400);
    }
    const scopes = new Set(["school", "reporting_period", "form", "subject", "form_subject"]);
    const ruleIds = new Set();
    const ruleNames = new Set();
    let defaultCount = 0;
    const rules = rawRules.map((rawRule) => {
        const rule = rawRule && typeof rawRule === "object" && !Array.isArray(rawRule) ? rawRule : {};
        const id = String(rule.id || crypto.randomUUID()).trim();
        const name = String(rule.name || "").trim();
        const scope = String(rule.scope || "");
        const isDefault = rule.isDefault === true;
        if (!isUuid(id) || ruleIds.has(id)) throw httpError("Each weight rule needs a unique valid ID.", 400);
        if (!name || name.length > 100 || ruleNames.has(name.toLowerCase())) {
            throw httpError("Weight rule names must be unique and 1 to 100 characters.", 400);
        }
        if (!scopes.has(scope)) throw httpError(`Choose a valid scope for "${name}".`, 400);
        ruleIds.add(id);
        ruleNames.add(name.toLowerCase());
        if (isDefault) defaultCount += 1;
        const reportingPeriodId = String(rule.reportingPeriodId || "").trim();
        const levelId = String(rule.levelId || "").trim();
        const subjectId = String(rule.subjectId || "").trim();
        if (scope.includes("reporting_period") && !isUuid(reportingPeriodId)) {
            throw httpError(`Choose a valid reporting period for "${name}".`, 400);
        }
        if (scope.includes("form") && !isUuid(levelId)) throw httpError(`Choose a valid form for "${name}".`, 400);
        if (scope.includes("subject") && !isUuid(subjectId)) throw httpError(`Choose a valid subject for "${name}".`, 400);
        if (!scope.includes("reporting_period") && reportingPeriodId) {
            throw httpError(`Remove the reporting period target from "${name}".`, 400);
        }
        if (!scope.includes("form") && levelId) throw httpError(`Remove the form target from "${name}".`, 400);
        if (!scope.includes("subject") && subjectId) throw httpError(`Remove the subject target from "${name}".`, 400);
        if (!Array.isArray(rule.buckets) || rule.buckets.length < 2 || rule.buckets.length > 20) {
            throw httpError(`Rule "${name}" needs between 2 and 20 buckets.`, 400);
        }
        const bucketNames = new Set();
        let weightTotal = 0;
        const buckets = rule.buckets.map((rawBucket) => {
            const bucket = rawBucket && typeof rawBucket === "object" && !Array.isArray(rawBucket) ? rawBucket : {};
            const bucketName = String(bucket.name || "").trim();
            const type = String(bucket.type || "");
            const weight = Number(bucket.weight);
            if (!bucketName || bucketName.length > 100 || bucketNames.has(bucketName.toLowerCase())) {
                throw httpError(`Bucket names in "${name}" must be unique and 1 to 100 characters.`, 400);
            }
            if (!["coursework", "exam", "custom"].includes(type)
                || !Number.isFinite(weight) || weight < 0 || weight > 100) {
                throw httpError(`Every bucket in "${name}" needs a valid category and weight from 0 to 100.`, 400);
            }
            bucketNames.add(bucketName.toLowerCase());
            weightTotal += weight;
            return { name: bucketName, type, weight };
        });
        if (Math.abs(weightTotal - 100) > 0.0001) {
            throw httpError(`The bucket weights in "${name}" must add up to 100%.`, 400);
        }
        return {
            id,
            name,
            scope,
            isDefault,
            reportingPeriodId,
            levelId,
            subjectId,
            buckets
        };
    });
    if (defaultCount !== 1 || rules.some((rule) => rule.isDefault && rule.scope !== "school")) {
        throw httpError("Choose exactly one school-wide rule as the default.", 400);
    }
    return rules;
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

function calculateWeightedReportRows(studentIds, gradeRows, workRows, weightRule, roundingPlaces, letterScale) {
    const workById = new Map((workRows || []).map((work) => [work.id, work]));
    const gradesByStudentAndBucket = new Map();
    for (const grade of gradeRows || []) {
        if (!studentIds.includes(grade.student_id)) continue;
        const work = workById.get(grade.classwork_id);
        if (!work?.grade_bucket_name) continue;
        const score = Number(grade.score);
        if (!Number.isFinite(score)) continue;
        const key = `${grade.student_id}:${work.grade_bucket_name.toLowerCase()}`;
        const values = gradesByStudentAndBucket.get(key) || [];
        values.push(score);
        gradesByStudentAndBucket.set(key, values);
    }

    const buckets = weightRule?.buckets || [];
    const rows = studentIds.map((studentId) => {
        let weightedTotal = 0;
        let gradedWeight = 0;
        const bucketResults = buckets.map((bucket) => {
            const values = gradesByStudentAndBucket.get(`${studentId}:${String(bucket.name).toLowerCase()}`) || [];
            const average = values.length
                ? roundGrade(values.reduce((sum, value) => sum + value, 0) / values.length, roundingPlaces)
                : null;
            if (average !== null) {
                weightedTotal += average * Number(bucket.weight);
                gradedWeight += Number(bucket.weight);
            }
            return { name: bucket.name, type: bucket.type, weight: Number(bucket.weight), average };
        });
        const categoryAverage = (type) => {
            const matching = bucketResults.filter((bucket) => bucket.type === type && bucket.average !== null);
            const categoryWeight = matching.reduce((sum, bucket) => sum + bucket.weight, 0);
            return categoryWeight
                ? roundGrade(matching.reduce((sum, bucket) => sum + bucket.average * bucket.weight, 0) / categoryWeight, roundingPlaces)
                : null;
        };
        const subjectTotal = gradedWeight
            ? roundGrade(weightedTotal / gradedWeight, roundingPlaces)
            : null;
        return {
            studentId,
            bucketResults,
            courseworkAverage: categoryAverage("coursework"),
            examResult: categoryAverage("exam"),
            subjectTotal,
            letterGrade: subjectTotal === null ? "" : getLetterGrade(subjectTotal, letterScale),
            classRank: null
        };
    });
    rows.sort((a, b) => (b.subjectTotal ?? -1) - (a.subjectTotal ?? -1));
    let rank = 0;
    let previousScore = null;
    rows.forEach((row, index) => {
        if (row.subjectTotal === null) return;
        if (previousScore !== row.subjectTotal) rank = index + 1;
        row.classRank = rank;
        previousScore = row.subjectTotal;
    });
    return rows;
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

function isValidDateOnly(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function getClassAttendanceAccess(user, classRow) {
    const { data: membership, error } = await requireSupabase()
        .from("class_members")
        .select("role")
        .eq("class_id", classRow.id)
        .eq("user_id", user.id)
        .maybeSingle();
    if (error) throw error;

    const memberRole = String(membership?.role || "").toLowerCase();
    const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
    const schoolRole = String(schoolMembership?.role || "").toLowerCase();
    const isTeacher = schoolRole === "teacher" && memberRole === "teacher";
    const isStudent = schoolRole === "student" && memberRole === "student";
    const authorizedOwner = String(classRow.created_by) === String(user.id) && schoolRole === "teacher";
    const canManage = authorizedOwner
        || await hasSchoolAdministratorAccess(user, classRow.school_id)
        || isTeacher;
    if (!canManage && !isStudent) throw httpError("You do not have access to attendance for this class.", 403);
    return { canManage, isStudent };
}

async function getClassAttendanceData(classRow, user, access) {
    const db = requireSupabase();
    const [{ data: timetableRows, error: timetableError }, members] = await Promise.all([
        db.from("school_timetables")
            .select("id, status, academic_year_id")
            .eq("school_id", classRow.school_id)
            .in("status", ["published", "archived"]),
        access.canManage
            ? getPagedRows(() => db.from("class_members")
                .select("user_id, role")
                .eq("class_id", classRow.id)
                .eq("role", "student"), ["user_id"])
            : Promise.resolve([])
    ]);
    if (timetableError) throw timetableError;

    const timetableIds = (timetableRows || []).map((timetable) => timetable.id);
    const academicYearIds = [...new Set((timetableRows || []).map((timetable) => timetable.academic_year_id).filter(Boolean))];
    const academicYears = academicYearIds.length
        ? await getPagedRows(() => db.from("academic_years")
            .select("id, start_date, end_date")
            .in("id", academicYearIds), ["id"])
        : [];
    const academicYearById = new Map(academicYears.map((year) => [String(year.id), year]));
    const timetableById = new Map((timetableRows || []).map((timetable) => [
        String(timetable.id),
        { ...timetable, academicYear: academicYearById.get(String(timetable.academic_year_id)) }
    ]));
    const scheduleEntries = timetableIds.length
        ? await getPagedRows(() => db.from("class_schedule_periods")
            .select("id, school_id, timetable_id, class_id, teacher_id, time_period_id")
            .eq("class_id", classRow.id)
            .in("timetable_id", timetableIds), ["time_period_id", "id"])
        : [];
    const timePeriodIds = [...new Set(scheduleEntries.map((entry) => entry.time_period_id))];
    const timePeriods = timePeriodIds.length
        ? await getPagedRows(() => db.from("school_timetable_periods")
            .select("id, label, day_of_week, period_order, starts_at, ends_at, active")
            .in("id", timePeriodIds), ["day_of_week", "period_order"])
        : [];
    const timePeriodsById = new Map(timePeriods.map((period) => [String(period.id), period]));
    const schedulePeriods = scheduleEntries.map((entry) => {
        const timePeriod = timePeriodsById.get(String(entry.time_period_id));
        return {
            ...entry,
            label: timePeriod?.label || "",
            day_of_week: timePeriod?.day_of_week,
            period_order: timePeriod?.period_order,
            starts_at: timePeriod?.starts_at,
            ends_at: timePeriod?.ends_at,
            academic_year_start_date: timetableById.get(String(entry.timetable_id))?.academicYear?.start_date || null,
            academic_year_end_date: timetableById.get(String(entry.timetable_id))?.academicYear?.end_date || null,
            active: timetableById.get(String(entry.timetable_id))?.status === "published" && Boolean(timePeriod?.active)
        };
    });
    const scheduleIds = schedulePeriods.map((period) => period.id);
    const classSessions = scheduleIds.length
        ? await getPagedRows(() => db.from("class_attendance_sessions")
            .select("id, schedule_period_id, session_date, created_at")
            .in("schedule_period_id", scheduleIds),
        ["session_date", "id"])
        : [];
    const sessionIds = classSessions.map((session) => session.id);
    const records = sessionIds.length
        ? await getPagedRows(() => {
            let query = db.from("class_attendance_records")
                .select("session_id, student_id, status, note, updated_at")
                .in("session_id", sessionIds);
            if (access.isStudent) query = query.eq("student_id", user.id);
            return query;
        }, ["session_id", "student_id"])
        : [];

    const scheduleById = new Map(schedulePeriods.map((period) => [String(period.id), period]));
    const sessionById = new Map(classSessions.map((session) => [String(session.id), session]));
    if (access.isStudent) {
        return {
            canManage: false,
            schedulePeriods,
            sessions: classSessions,
            summary: summarizeAttendance(records),
            entries: records.map((record) => ({
                ...record,
                sessionDate: sessionById.get(String(record.session_id))?.session_date || null,
                schedulePeriod: scheduleById.get(String(sessionById.get(String(record.session_id))?.schedule_period_id)) || null
            }))
        };
    }

    const userIds = [...new Set(members.map((member) => String(member.user_id)))];
    const users = userIds.length
        ? await getPagedRows(() => db.from("users")
            .select("id, name")
            .in("id", userIds), ["id"])
        : [];
    const usersById = new Map(users.map((row) => [String(row.id), row]));
    const students = members.map((member) => ({
        id: member.user_id,
        name: usersById.get(String(member.user_id))?.name || "Student"
    }));
    const summaries = new Map(students.map((student) => [String(student.id), {
        studentId: student.id,
        name: student.name,
        present: 0,
        absent: 0,
        late: 0,
        excused: 0,
        marked: 0,
        attendanceRate: null
    }]));
    for (const record of records) {
        const summary = summaries.get(String(record.student_id));
        if (!summary || !["present", "absent", "late", "excused"].includes(record.status)) continue;
        summary[record.status] += 1;
        summary.marked += 1;
    }
    for (const summary of summaries.values()) {
        const denominator = summary.present + summary.absent + summary.late;
        summary.attendanceRate = denominator
            ? Number((((summary.present + summary.late) / denominator) * 100).toFixed(1))
            : null;
    }
    return {
        canManage: true,
        schedulePeriods,
        sessions: classSessions,
        records,
        students,
        summaries: [...summaries.values()]
    };
}

function summarizeAttendance(records) {
    const summary = { present: 0, absent: 0, late: 0, excused: 0, marked: 0, attendanceRate: null };
    for (const record of records) {
        if (!["present", "absent", "late", "excused"].includes(record.status)) continue;
        summary[record.status] += 1;
        summary.marked += 1;
    }
    const denominator = summary.present + summary.absent + summary.late;
    summary.attendanceRate = denominator
        ? Number((((summary.present + summary.late) / denominator) * 100).toFixed(1))
        : null;
    return summary;
}


function setCorsHeaders(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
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

function isPasswordResetEmailReady() {
    try {
        const mode = EmailService.getEmailMode();
        if (mode === "disabled") return false;
        const config = EmailService.getEmailConfig();
        return process.env.ENABLE_PASSWORD_RESET_MAIL === "true"
            && EmailService.isConfigured(config)
            && (config.mode !== "staging" || EmailService.getAllowedRecipients().size > 0)
            && Boolean(getApplicationBaseUrl(config.mode));
    } catch (error) {
        console.error("Email configuration is invalid:", error.message);
        return false;
    }
}

function getApplicationBaseUrl(mode) {
    try {
        const url = new URL(String(process.env.APP_BASE_URL || "").trim());
        if (url.username || url.password || url.search || url.hash) return "";
        const localHttp = mode === "staging"
            && url.protocol === "http:"
            && ["localhost", "127.0.0.1"].includes(url.hostname);
        if (url.protocol !== "https:" && !localHttp) return "";
        return url.toString().replace(/\/+$/, "");
    } catch {
        return "";
    }
}

function isPasswordResetRequestAllowed(key, now = Date.now()) {
    const windowMs = 15 * 60 * 1000;
    const limit = 3;
    const previous = passwordResetRequestBuckets.get(key);
    const bucket = !previous || previous.resetAt <= now
        ? { count: 0, resetAt: now + windowMs }
        : previous;
    bucket.count += 1;
    passwordResetRequestBuckets.set(key, bucket);
    if (passwordResetRequestBuckets.size > 20000) {
        for (const [bucketKey, stored] of passwordResetRequestBuckets) {
            if (stored.resetAt <= now) passwordResetRequestBuckets.delete(bucketKey);
        }
    }
    return bucket.count <= limit;
}

async function processEmailOutbox() {
    if (!supabase || emailOutboxWorkerRunning) return;
    emailOutboxWorkerRunning = true;
    try {
        const summary = await EmailOutboxWorker.processEmailOutboxBatch({
            supabase,
            emailService: EmailService,
            decryptClaimCode,
            getAppBaseUrl: getApplicationBaseUrl
        });
        if (summary.sent || summary.failed || summary.suppressed || summary.cancelled) {
            console.log("Email outbox processed:", summary);
        }
    } catch (error) {
        const now = Date.now();
        if (now - lastEmailOutboxWorkerErrorAt >= 60_000) {
            console.error("Email outbox worker failed:", error.message);
            lastEmailOutboxWorkerErrorAt = now;
        }
    } finally {
        emailOutboxWorkerRunning = false;
    }
}

function startEmailOutboxWorker() {
    const timer = setInterval(() => {
        void processEmailOutbox();
    }, 15_000);
    if (typeof timer.unref === "function") timer.unref();
    void processEmailOutbox();
}

async function queueEmailOutboxJobs(jobs, emailMode) {
    const records = jobs.map((job) => {
        const allowed = EmailService.isRecipientAllowed(job.recipient_email, emailMode);
        const status = allowed ? "queued" : "suppressed";
        return {
            ...job,
            status,
            last_error: allowed
                ? null
                : emailMode === "disabled"
                    ? "Outbound email is disabled."
                    : "Recipient is not on the staging email allowlist."
        };
    });
    for (let offset = 0; offset < records.length; offset += 100) {
        const { error } = await supabase.from("email_outbox")
            .upsert(records.slice(offset, offset + 100), {
                onConflict: "dedupe_key",
                ignoreDuplicates: true
            });
        if (error) throw error;
    }
    return {
        queued: records.filter((job) => job.status === "queued").length,
        suppressed: records.filter((job) => job.status === "suppressed").length
    };
}

function requireEmailDeliveryMode() {
    let config;
    try {
        config = EmailService.getEmailConfig();
    } catch (error) {
        throw httpError(error.message, 503);
    }
    if (config.mode === "disabled" || !EmailService.isConfigured(config)) {
        throw httpError("Email delivery is not configured.", 503);
    }
    if (config.mode === "staging" && EmailService.getAllowedRecipients().size === 0) {
        throw httpError("Add at least one staging email recipient before sending.", 503);
    }
    if (!getApplicationBaseUrl(config.mode)) {
        throw httpError("APP_BASE_URL must be configured before sending email.", 503);
    }
    return config.mode;
}

async function getAnnouncementEmailRecipients(schoolId) {
    const memberships = await getPagedRows(() => supabase.from("school_memberships")
        .select("user_id")
        .eq("school_id", schoolId)
        .eq("status", "active")
        .in("role", ["teacher", "school_admin", "administrator"]), ["user_id"]);
    const userIds = [...new Set(memberships.map((membership) => String(membership.user_id)).filter(Boolean))];
    const accounts = [];
    for (let offset = 0; offset < userIds.length; offset += 100) {
        const batch = userIds.slice(offset, offset + 100);
        accounts.push(...await getPagedRows(() => supabase.from("users")
            .select("id, email")
            .in("id", batch), ["id"]));
    }
    const uniqueEmails = new Map();
    for (const account of accounts) {
        const email = String(account.email || "").trim().toLowerCase();
        if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) uniqueEmails.set(email, email);
    }
    return [...uniqueEmails.values()];
}

async function queueAnnouncementEmailDelivery(schoolId, announcement, emailMode) {
    const recipients = await getAnnouncementEmailRecipients(schoolId);
    if (!recipients.length) {
        return { status: "no_recipients", total: 0, queued: 0, suppressed: 0 };
    }
    const { data: school, error } = await supabase.from("schools")
        .select("name")
        .eq("id", schoolId)
        .maybeSingle();
    if (error) throw error;
    const deliveryBatchId = crypto.randomUUID();
    const jobs = recipients.map((email) => ({
        school_id: schoolId,
        announcement_id: announcement.id,
        email_type: "announcement",
        recipient_email: email,
        payload: {
            schoolName: school?.name || "Your school",
            title: announcement.title,
            category: announcement.category,
            content: announcement.content
        },
        dedupe_key: `announcement:${announcement.id}:${deliveryBatchId}:${crypto.createHash("sha256").update(email).digest("hex").slice(0, 16)}`
    }));
    const queuedCounts = await queueEmailOutboxJobs(jobs, emailMode);
    return {
        status: queuedCounts.queued ? "queued" : "suppressed",
        total: jobs.length,
        queued: queuedCounts.queued,
        suppressed: queuedCounts.suppressed
    };
}

async function safelyQueueAnnouncementEmailDelivery(schoolId, announcement, emailMode) {
    try {
        return await queueAnnouncementEmailDelivery(schoolId, announcement, emailMode);
    } catch (error) {
        console.error("Could not queue school announcement emails:", error.message);
        return {
            status: "queue_failed",
            total: 0,
            queued: 0,
            suppressed: 0,
            message: "The update was saved, but its email notifications could not be queued."
        };
    }
}

function getSessionSecret() {
    const secret = process.env.SESSION_SECRET || SUPABASE_SECRET_KEY;
    if (!secret) throw new Error("Set SESSION_SECRET or SUPABASE_SECRET_KEY to enable signed sessions.");
    return secret;
}

function createSessionToken(email, authVersion = 0) {
    const encodedClaims = Buffer.from(JSON.stringify({
        email: String(email).toLowerCase(),
        authVersion: Number(authVersion) || 0,
        expiresAt: Date.now() + (7 * 24 * 60 * 60 * 1000)
    })).toString("base64url");
    const signature = crypto.createHmac("sha256", getSessionSecret()).update(encodedClaims).digest("base64url");
    return `${encodedClaims}.${signature}`;
}

function getSessionClaims(req) {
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
        return {
            email: String(claims.email).toLowerCase(),
            authVersion: Number(claims.authVersion || 0)
        };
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
    const memberRole = String(membership?.role || "").toLowerCase();
    const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);
    const schoolRole = String(schoolMembership?.role || "").toLowerCase();
    const isAssignedTeacher = schoolRole === "teacher" && memberRole === "teacher";
    const isStudentMember = schoolRole === "student" && memberRole === "student";
    const authorizedOwner = ownsClass && schoolRole === "teacher";
    const canManage = authorizedOwner || isAdministrator || isAssignedTeacher;
    if (!canManage && !isStudentMember) {
        const error = new Error("You do not have access to this class.");
        error.statusCode = 403;
        throw error;
    }
    if (req.method === "POST" && !canManage) {
        const error = new Error("Only the class teacher or a school administrator can upload class files.");
        error.statusCode = 403;
        throw error;
    }
    if (req.method === "DELETE" && !canManage) {
        const error = new Error("Only the class teacher or a school administrator can delete class files.");
        error.statusCode = 403;
        throw error;
    }

    return {
        user,
        schoolId,
        prefix: `schools/${schoolId}/classes/${classId}`,
        canWrite: canManage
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
    await requireSchoolAdministratorMembership(user, schoolId);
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
    if (Object.prototype.hasOwnProperty.call(user, "school_role")) {
        sanitized.school_role = String(user.school_role || "").toLowerCase() || null;
    }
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



    if (url.pathname === "/api/auth/password-reset/status") {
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
        sendJson(res, 200, { success: true, enabled: isPasswordResetEmailReady() });
        return;
    }

    if (url.pathname === "/api/auth/password-reset/request" || url.pathname === "/api/auth/password-reset/complete") {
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
            if (url.pathname.endsWith("/request")) {
                if (!isPasswordResetEmailReady()) {
                    throw httpError("Password reset email is not configured.", 503);
                }
                const email = String(body.email || "").trim().toLowerCase();
                if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
                    sendJson(res, 202, {
                        success: true,
                        message: "If an account matches that email, a reset link will be sent."
                    });
                    return;
                }
                const address = String(req.socket?.remoteAddress || "unknown");
                const allowed = isPasswordResetRequestAllowed(`ip:${address}`)
                    && isPasswordResetRequestAllowed(`email:${email}`);
                if (!allowed) {
                    sendJson(res, 202, {
                        success: true,
                        message: "If an account matches that email, a reset link will be sent."
                    });
                    return;
                }
                const { data: user, error: userError } = await requireSupabase()
                    .from("users")
                    .select("id, email")
                    .ilike("email", email)
                    .maybeSingle();
                if (userError) throw userError;
                if (user) {
                    const database = requireSupabase();
                    const cooldownStart = new Date(Date.now() - 15 * 60 * 1000).toISOString();
                    const { data: recentTokens, error: recentError } = await database
                        .from("password_reset_tokens")
                        .select("id")
                        .eq("user_id", user.id)
                        .gte("created_at", cooldownStart)
                        .limit(1);
                    if (recentError) throw recentError;
                    if (!(recentTokens || []).length) {
                        const token = crypto.randomBytes(32).toString("base64url");
                        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
                        const { error: invalidateError } = await database
                            .from("password_reset_tokens")
                            .update({ used_at: new Date().toISOString() })
                            .eq("user_id", user.id)
                            .is("used_at", null);
                        if (invalidateError) throw invalidateError;
                        const { data: resetToken, error: insertError } = await database
                            .from("password_reset_tokens")
                            .insert({
                                user_id: user.id,
                                token_hash: tokenHash,
                                expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString()
                            })
                            .select("id")
                            .single();
                        if (insertError) throw insertError;
                        const baseUrl = getApplicationBaseUrl(EmailService.getEmailMode());
                        const resetUrl = `${baseUrl}/reset-password.html#token=${encodeURIComponent(token)}`;
                        try {
                            await EmailService.sendPasswordResetEmail(user.email, resetUrl);
                        } catch (error) {
                            const { error: cleanupError } = await database
                                .from("password_reset_tokens")
                                .delete()
                                .eq("id", resetToken.id)
                                .is("used_at", null);
                            if (cleanupError) console.error("Could not remove an unsent password reset token:", cleanupError.message);
                            console.error("Password reset delivery failed:", error.message);
                        }
                    }
                }
                sendJson(res, 202, {
                    success: true,
                    message: "If an account matches that email, a reset link will be sent."
                });
                return;
            }

            const token = String(body.token || "").trim();
            const password = String(body.password || "");
            if (token.length < 40 || token.length > 128) {
                throw httpError("This reset link is invalid or expired. Request a new one.", 400);
            }
            if (password.length < 12 || password.length > 1024) {
                throw httpError("Choose a password with at least 12 characters.", 400);
            }
            const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
            const passwordHash = await PasswordHash.hashPassword(password);
            const { data: completed, error } = await requireSupabase().rpc("complete_password_reset", {
                p_token_hash: tokenHash,
                p_password_hash: passwordHash
            });
            if (error) throw error;
            if (completed !== true) {
                throw httpError("This reset link is invalid or expired. Request a new one.", 400);
            }
            sendJson(res, 200, { success: true, message: "Password updated. Sign in with your new password." });
        })().catch((error) => {
            console.error("Password reset request failed:", error.message);
            sendJson(res, error.statusCode || 500, {
                success: false,
                error: error.statusCode ? error.message : "Password reset could not be completed."
            });
        });
        return;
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
                    passwordHash: await PasswordHash.hashPassword(password),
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
                token: createSessionToken(user.email, user.auth_version)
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
                .select("id, email, name, status, preferences, passwordHash, school_id, createdAt, lastSignedIn, auth_version")
                .ilike("email", email)
                .maybeSingle();
            if (error) throw error;
            const passwordVerification = await PasswordHash.verifyPassword(password, user?.passwordHash || PasswordHash.dummyPasswordHash);
            if (!user || !passwordVerification.valid) {
                throw httpError("Invalid email or password.", 401);
            }

            const lastSignedIn = new Date().toISOString();
            const updates = { lastSignedIn };
            if (passwordVerification.needsUpgrade) {
                updates.passwordHash = await PasswordHash.hashPassword(password);
            }
            const { error: updateError } = await requireSupabase()
                .from("users")
                .update(updates)
                .eq("id", user.id);
            if (updateError) throw updateError;

            user.lastSignedIn = lastSignedIn;
            sendJson(res, 200, {
                success: true,
                user: sanitizeUserForClient(user),
                token: createSessionToken(user.email, user.auth_version)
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
            .then((users) => sendJson(res, 200, users.map((user) => ({
                ...sanitizeUserForClient(user),
                id: String(user.id || "")
            }))))
            .catch((error) => sendJson(res, error.statusCode || 500, { success: false, error: error.message }));
        return;
    }

    if (url.pathname === "/api/attendance/reports") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "GET") {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }
        (async () => {
            const user = await getAuthenticatedUser(req);
            const schoolId = await getAuthorizedSchoolId(req, user, url.searchParams.get("schoolId"));
            const isAdministrator = await hasSchoolAdministratorAccess(user, schoolId);
            const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);
            if (!isAdministrator && String(schoolMembership?.role || "").toLowerCase() !== "teacher") {
                throw httpError("Teacher or School Administrator access is required for attendance reports.", 403);
            }

            const today = new Date().toISOString().slice(0, 10);
            const until = String(url.searchParams.get("until") || today).trim();
            const defaultFromDate = new Date(`${until}T00:00:00.000Z`);
            defaultFromDate.setUTCDate(defaultFromDate.getUTCDate() - 29);
            const from = String(url.searchParams.get("from") || defaultFromDate.toISOString().slice(0, 10)).trim();
            if (!isValidDateOnly(from) || !isValidDateOnly(until) || from > until) {
                throw httpError("Choose a valid attendance report date range.", 400);
            }

            const allClasses = await getPagedRows(() => requireSupabase()
                .from("classes")
                .select("id, name, created_by")
                .eq("school_id", schoolId), ["name", "id"]);
            let reportClasses = allClasses;
            if (!isAdministrator) {
                const classIds = allClasses.map((classRow) => classRow.id);
                const taughtMemberships = classIds.length
                    ? await getPagedRows(() => requireSupabase().from("class_members")
                        .select("class_id")
                        .eq("user_id", user.id)
                        .eq("role", "teacher")
                        .in("class_id", classIds), ["class_id"])
                    : [];
                const taughtIds = new Set(taughtMemberships.map((member) => String(member.class_id)));
                reportClasses = allClasses.filter((classRow) =>
                    String(classRow.created_by) === String(user.id) || taughtIds.has(String(classRow.id))
                );
            }

            const reportClassIds = reportClasses.map((classRow) => classRow.id);
            const reportTimetables = await getPagedRows(() => requireSupabase().from("school_timetables")
                .select("id")
                .eq("school_id", schoolId)
                .in("status", ["published", "archived"]), ["id"]);
            const timetableIds = reportTimetables.map((timetable) => timetable.id);
            const schedulePeriods = reportClassIds.length && timetableIds.length
                ? await getPagedRows(() => requireSupabase().from("class_schedule_periods")
                    .select("id, class_id")
                    .in("class_id", reportClassIds)
                    .in("timetable_id", timetableIds), ["id"])
                : [];
            const scheduleById = new Map(schedulePeriods.map((period) => [String(period.id), period]));
            const scheduleIds = schedulePeriods.map((period) => period.id);
            const sessions = scheduleIds.length
                ? await getPagedRows(() => requireSupabase().from("class_attendance_sessions")
                    .select("id, schedule_period_id, session_date")
                    .in("schedule_period_id", scheduleIds)
                    .gte("session_date", from)
                    .lte("session_date", until), ["session_date", "id"])
                : [];
            const sessionById = new Map(sessions.map((session) => [String(session.id), session]));
            const sessionIds = sessions.map((session) => session.id);
            const records = sessionIds.length
                ? await getPagedRows(() => requireSupabase().from("class_attendance_records")
                    .select("session_id, student_id, status")
                    .in("session_id", sessionIds), ["session_id", "student_id"])
                : [];
            const userIds = [...new Set(records.map((record) => String(record.student_id)))];
            const users = userIds.length
                ? await getPagedRows(() => requireSupabase().from("users")
                    .select("id, name")
                    .in("id", userIds), ["id"])
                : [];
            const usersById = new Map(users.map((row) => [String(row.id), row]));
            const classById = new Map(reportClasses.map((classRow) => [String(classRow.id), classRow]));
            const classSummaries = new Map(reportClasses.map((classRow) => [String(classRow.id), {
                classId: classRow.id,
                className: classRow.name,
                sessionCount: 0,
                ...summarizeAttendance([])
            }]));
            for (const session of sessions) {
                const schedule = scheduleById.get(String(session.schedule_period_id));
                const summary = schedule ? classSummaries.get(String(schedule.class_id)) : null;
                if (summary) summary.sessionCount += 1;
            }

            const studentSummaries = new Map();
            for (const record of records) {
                const session = sessionById.get(String(record.session_id));
                const schedule = scheduleById.get(String(session?.schedule_period_id));
                if (!schedule) continue;
                const classKey = String(schedule.class_id);
                const studentKey = `${classKey}:${record.student_id}`;
                const classSummary = classSummaries.get(classKey);
                if (classSummary) classSummary[record.status] += 1;
                let studentSummary = studentSummaries.get(studentKey);
                if (!studentSummary) {
                    studentSummary = {
                        classId: schedule.class_id,
                        className: classById.get(classKey)?.name || "Class",
                        studentId: record.student_id,
                        studentName: usersById.get(String(record.student_id))?.name || "Student",
                        ...summarizeAttendance([])
                    };
                    studentSummaries.set(studentKey, studentSummary);
                }
                studentSummary[record.status] += 1;
            }

            const calculateAttendanceRate = (summary) => {
                const denominator = summary.present + summary.absent + summary.late;
                summary.marked = summary.present + summary.absent + summary.late + summary.excused;
                summary.attendanceRate = denominator
                    ? Number((((summary.present + summary.late) / denominator) * 100).toFixed(1))
                    : null;
            };
            const classes = [...classSummaries.values()];
            classes.forEach(calculateAttendanceRate);
            const students = [...studentSummaries.values()];
            students.forEach(calculateAttendanceRate);
            const overall = {
                sessionCount: sessions.length,
                ...summarizeAttendance(records)
            };
            sendJson(res, 200, { success: true, from, until, overall, classes, students });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    const classApiMatch = pathname === "/api/classes"
        || /^\/api\/classes\/[^/]+(?:\/join-requests(?:\/[^/]+\/respond)?|\/join-settings|\/grades)?$/.test(pathname)
        || /^\/api\/classes\/[^/]+\/quizzes(?:\/[^/]+(?:\/submit)?)?$/.test(pathname)
        || /^\/api\/classes\/[^/]+\/attendance(?:\/sessions(?:\/[^/]+(?:\/records)?)?)?$/.test(pathname);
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
                    || String(membership?.role || "").toLowerCase() === "teacher";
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
            let classResult = await supabaseClient
                .from("classes")
                .select("id, school_id, name, subject, created_by, created_at, allow_student_join_requests")
                .eq("id", classId)
                .maybeSingle();
            if (isMissingSchemaColumn(classResult.error)) {
                classResult = await supabaseClient.from("classes")
                    .select("id, school_id, name, subject, created_by, created_at")
                    .eq("id", classId)
                    .maybeSingle();
                if (classResult.data) classResult.data.allow_student_join_requests = null;
            }
            const classRow = classResult.data;
            const classError = classResult.error;
            if (classError) throw classError;
            if (!classRow) throw httpError("Class not found.", 404);
            await getAuthorizedSchoolId(req, user, classRow.school_id);

            if (segments.length === 4 && segments[3] === "join-settings" && req.method === "PUT") {
                if (!await hasSchoolAdministratorAccess(user, classRow.school_id)) {
                    throw httpError("Only a School Administrator can change class join-request settings.", 403);
                }
                const body = await readJsonBody(req);
                if (typeof body.allowStudentJoinRequests !== "boolean" && body.allowStudentJoinRequests !== null) {
                    throw httpError("Choose whether student class requests are on, off, or inherited.", 400);
                }
                const { error } = await supabaseClient.from("classes")
                    .update({ allow_student_join_requests: body.allowStudentJoinRequests })
                    .eq("id", classRow.id)
                    .eq("school_id", classRow.school_id);
                if (error) throw error;
                sendJson(res, 200, { success: true });
                return;
            }

            if (segments[3] === "attendance") {
                const access = await getClassAttendanceAccess(user, classRow);
                const attendanceRoute = segments[4] || "";

                if (segments.length === 4 && req.method === "GET") {
                    sendJson(res, 200, await getClassAttendanceData(classRow, user, access));
                    return;
                }

                if (attendanceRoute === "sessions" && segments.length === 5 && req.method === "POST") {
                    if (!access.canManage) throw httpError("Only an authorized teacher or administrator can create attendance sessions.", 403);
                    const body = await readJsonBody(req);
                    if (!body || typeof body !== "object" || Array.isArray(body)) {
                        throw httpError("Attendance session details are required.", 400);
                    }
                    const schedulePeriodId = String(body.schedulePeriodId || "").trim();
                    const sessionDate = String(body.sessionDate || "").trim();
                    if (!isUuid(schedulePeriodId) || !isValidDateOnly(sessionDate)) {
                        throw httpError("Choose a valid scheduled period and session date.", 400);
                    }
                    const { data: schedulePeriod, error: periodError } = await supabaseClient.from("class_schedule_periods")
                        .select("id, timetable_id, time_period_id")
                        .eq("id", schedulePeriodId)
                        .eq("class_id", classRow.id)
                        .maybeSingle();
                    if (periodError) throw periodError;
                    if (!schedulePeriod) throw httpError("That scheduled period was not found for this class.", 404);
                    const [{ data: timetable, error: timetableError }, { data: timePeriod, error: timePeriodError }] = await Promise.all([
                        supabaseClient.from("school_timetables")
                            .select("id, school_id, academic_year_id, status")
                            .eq("id", schedulePeriod.timetable_id)
                            .eq("school_id", classRow.school_id)
                            .maybeSingle(),
                        supabaseClient.from("school_timetable_periods")
                            .select("id, day_of_week, active")
                            .eq("id", schedulePeriod.time_period_id)
                            .eq("school_id", classRow.school_id)
                            .maybeSingle()
                    ]);
                    if (timetableError) throw timetableError;
                    if (timePeriodError) throw timePeriodError;
                    if (timetable?.status !== "published" || !timePeriod?.active) {
                        throw httpError("Attendance can only be opened for an active, published timetable period.", 409);
                    }
                    const { data: academicYear, error: academicYearError } = await supabaseClient.from("academic_years")
                        .select("start_date, end_date")
                        .eq("id", timetable.academic_year_id)
                        .eq("school_id", classRow.school_id)
                        .maybeSingle();
                    if (academicYearError) throw academicYearError;
                    if (!academicYear) throw httpError("The timetable academic year was not found.", 409);
                    const date = new Date(`${sessionDate}T00:00:00.000Z`);
                    if (date.getUTCDay() !== Number(timePeriod.day_of_week)
                        || sessionDate < academicYear.start_date
                        || sessionDate > academicYear.end_date) {
                        throw httpError("The selected date does not match this scheduled class period.", 400);
                    }

                    let { data: session, error: sessionError } = await supabaseClient.from("class_attendance_sessions")
                        .select("id, schedule_period_id, session_date, created_at")
                        .eq("schedule_period_id", schedulePeriodId)
                        .eq("session_date", sessionDate)
                        .maybeSingle();
                    if (sessionError) throw sessionError;
                    if (!session) {
                        const created = await supabaseClient.from("class_attendance_sessions")
                            .insert({
                                schedule_period_id: schedulePeriodId,
                                session_date: sessionDate,
                                created_by: user.id
                            })
                            .select("id, schedule_period_id, session_date, created_at")
                            .single();
                        session = created.data;
                        sessionError = created.error;
                        if (sessionError?.code === "23505") {
                            const retry = await supabaseClient.from("class_attendance_sessions")
                                .select("id, schedule_period_id, session_date, created_at")
                                .eq("schedule_period_id", schedulePeriodId)
                                .eq("session_date", sessionDate)
                                .maybeSingle();
                            session = retry.data;
                            sessionError = retry.error;
                        }
                        if (sessionError) throw sessionError;
                        sendJson(res, 201, { success: true, session });
                        return;
                    }
                    sendJson(res, 200, { success: true, session });
                    return;
                }

                if (attendanceRoute === "sessions" && segments.length === 7
                    && segments[6] === "records" && req.method === "PATCH") {
                    if (!access.canManage) throw httpError("Only an authorized teacher or administrator can edit attendance.", 403);
                    const sessionId = segments[5];
                    if (!isUuid(sessionId)) throw httpError("Invalid attendance session identifier.", 400);
                    const body = await readJsonBody(req);
                    if (!body || typeof body !== "object" || Array.isArray(body)
                        || !Object.prototype.hasOwnProperty.call(body, "status")
                        || typeof body.note !== "string") {
                        throw httpError("Attendance status and note are required.", 400);
                    }
                    const studentId = String(body.studentId || "").trim();
                    const status = body.status === null || body.status === ""
                        ? null
                        : String(body.status).toLowerCase();
                    const note = body.note.trim();
                    if (!isUuid(studentId)) throw httpError("Choose a valid student.", 400);
                    if (status !== null && !["present", "absent", "late", "excused"].includes(status)) {
                        throw httpError("Choose a valid attendance status.", 400);
                    }
                    if (note.length > 500) throw httpError("Attendance notes must be 500 characters or fewer.", 400);
                    const { data: session, error: sessionError } = await supabaseClient.from("class_attendance_sessions")
                        .select("id, schedule_period_id")
                        .eq("id", sessionId)
                        .maybeSingle();
                    if (sessionError) throw sessionError;
                    if (!session) throw httpError("Attendance session not found.", 404);
                    const { data: schedulePeriod, error: periodError } = await supabaseClient.from("class_schedule_periods")
                        .select("id")
                        .eq("id", session.schedule_period_id)
                        .eq("class_id", classRow.id)
                        .maybeSingle();
                    if (periodError) throw periodError;
                    if (!schedulePeriod) throw httpError("Attendance session not found for this class.", 404);
                    const { data: membership, error: membershipError } = await supabaseClient.from("class_members")
                        .select("user_id")
                        .eq("class_id", classRow.id)
                        .eq("user_id", studentId)
                        .eq("role", "student")
                        .maybeSingle();
                    if (membershipError) throw membershipError;
                    if (!membership) throw httpError("That student is not enrolled in this class.", 400);
                    const { data: record, error: recordError } = await supabaseClient.from("class_attendance_records")
                        .upsert({
                            session_id: session.id,
                            student_id: studentId,
                            status,
                            note,
                            updated_by: user.id,
                            updated_at: new Date().toISOString()
                        }, { onConflict: "session_id,student_id" })
                        .select("session_id, student_id, status, note, updated_at")
                        .single();
                    if (recordError) throw recordError;
                    sendJson(res, 200, { success: true, record });
                    return;
                }

                if (attendanceRoute === "sessions" && segments.length === 6
                    && ["GET", "PUT"].includes(req.method)) {
                    const sessionId = segments[5];
                    if (!isUuid(sessionId)) throw httpError("Invalid attendance session identifier.", 400);
                    const { data: session, error: sessionError } = await supabaseClient.from("class_attendance_sessions")
                        .select("id, schedule_period_id, session_date, created_at")
                        .eq("id", sessionId)
                        .maybeSingle();
                    if (sessionError) throw sessionError;
                    if (!session) throw httpError("Attendance session not found.", 404);
                    const { data: schedulePeriod, error: periodError } = await supabaseClient.from("class_schedule_periods")
                        .select("id, class_id, timetable_id, teacher_id, time_period_id")
                        .eq("id", session.schedule_period_id)
                        .eq("class_id", classRow.id)
                        .maybeSingle();
                    if (periodError) throw periodError;
                    if (!schedulePeriod) throw httpError("Attendance session not found for this class.", 404);
                    const { data: timePeriod, error: timePeriodError } = await supabaseClient.from("school_timetable_periods")
                        .select("label, day_of_week, period_order, starts_at, ends_at")
                        .eq("id", schedulePeriod.time_period_id)
                        .maybeSingle();
                    if (timePeriodError) throw timePeriodError;
                    if (!timePeriod) throw httpError("Scheduled period not found for this attendance session.", 404);
                    const scheduleDetails = { ...schedulePeriod, ...timePeriod };

                    if (req.method === "PUT") {
                        if (!access.canManage) throw httpError("Only an authorized teacher or administrator can edit attendance.", 403);
                        const body = await readJsonBody(req);
                        if (!body || typeof body !== "object" || Array.isArray(body)) {
                            throw httpError("Attendance entries are required.", 400);
                        }
                        if (!Array.isArray(body.entries) || body.entries.length > 1000) {
                            throw httpError("Attendance entries must be an array of up to 1,000 students.", 400);
                        }
                        const members = await getPagedRows(() => supabaseClient.from("class_members")
                            .select("user_id")
                            .eq("class_id", classRow.id)
                            .eq("role", "student"), ["user_id"]);
                        const studentIds = new Set(members.map((member) => String(member.user_id)));
                        const entryIds = new Set();
                        const allowedStatuses = new Set(["present", "absent", "late", "excused"]);
                        const entries = body.entries.map((entry) => {
                            if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
                                throw httpError("Each attendance entry must contain a student and status.", 400);
                            }
                            const studentId = String(entry.studentId || "").trim();
                            const status = String(entry.status || "").toLowerCase();
                            const note = String(entry.note || "").trim();
                            if (!isUuid(studentId) || !studentIds.has(studentId)) {
                                throw httpError("An attendance entry refers to a student who is not enrolled in this class.", 400);
                            }
                            if (entryIds.has(studentId)) throw httpError("Each student can appear only once in an attendance update.", 400);
                            if (!allowedStatuses.has(status)) throw httpError("Choose a valid attendance status for every student.", 400);
                            if (note.length > 500) throw httpError("Attendance notes must be 500 characters or fewer.", 400);
                            entryIds.add(studentId);
                            return {
                                session_id: session.id,
                                student_id: studentId,
                                status,
                                note,
                                updated_by: user.id
                            };
                        });
                        if (entryIds.size !== studentIds.size) {
                            throw httpError("Submit an attendance status for every currently enrolled student.", 400);
                        }
                        if (entries.length) {
                            const { error } = await supabaseClient.from("class_attendance_records")
                                .upsert(entries, { onConflict: "session_id,student_id" });
                            if (error) throw error;
                        }
                        sendJson(res, 200, { success: true });
                        return;
                    }

                    const [records, members] = await Promise.all([
                        getPagedRows(() => {
                            let query = supabaseClient.from("class_attendance_records")
                                .select("student_id, status, note, updated_at")
                                .eq("session_id", session.id);
                            if (access.isStudent) query = query.eq("student_id", user.id);
                            return query;
                        }, ["student_id"]),
                        access.canManage
                            ? getPagedRows(() => supabaseClient.from("class_members")
                                .select("user_id, role")
                                .eq("class_id", classRow.id)
                                .eq("role", "student"), ["user_id"])
                            : Promise.resolve([])
                    ]);
                    const userIds = access.canManage
                        ? [...new Set(members.map((member) => String(member.user_id)))]
                        : [];
                    const students = userIds.length
                        ? await getPagedRows(() => supabaseClient.from("users")
                            .select("id, name")
                            .in("id", userIds), ["id"])
                        : [];
                    const usersById = new Map(students.map((student) => [String(student.id), student]));
                    const attendanceRecords = access.canManage
                        ? members.map((member) => ({
                            studentId: member.user_id,
                            studentName: usersById.get(String(member.user_id))?.name || "Student",
                            ...(records.find((record) => String(record.student_id) === String(member.user_id)) || {})
                        }))
                        : [{
                          studentId: user.id,
                          studentName: "You",
                          ...(records[0] || {})
                        }];
                    sendJson(res, 200, {
                        success: true,
                        canManage: access.canManage,
                        session,
                        schedulePeriod: scheduleDetails,
                        records: attendanceRecords
                    });
                    return;
                }

                throw httpError("Method not allowed.", 405);
            }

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
                const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
                if (String(schoolMembership?.role || "").toLowerCase() !== "student") {
                    throw httpError("Only students in this school can request to join a class.", 403);
                }
                let settingsResult = await supabaseClient
                    .from("school_academic_settings")
                    .select("allow_student_class_join_requests")
                    .eq("school_id", classRow.school_id)
                    .maybeSingle();
                if (isMissingSchemaColumn(settingsResult.error)) settingsResult = { data: null, error: null };
                const academicSettings = settingsResult.data;
                const settingsError = settingsResult.error;
                if (settingsError) throw settingsError;
                const joinRequestsAllowed = classRow.allow_student_join_requests == null
                    ? academicSettings?.allow_student_class_join_requests !== false
                    : classRow.allow_student_join_requests === true;
                if (!joinRequestsAllowed) {
                    throw httpError("Student class requests are turned off for this school or class. Contact a School Administrator for enrollment.", 403);
                }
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
                const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
                const schoolRole = String(schoolMembership?.role || "").toLowerCase();
                const authorizedOwner = isOwner && schoolRole === "teacher";
                const isAdministrator = await hasSchoolAdministratorAccess(user, classRow.school_id);
                const isAssignedTeacher = !authorizedOwner && !isAdministrator
                    && await isAssignedClassTeacher(user, classId);
                if (!authorizedOwner && !isAdministrator && !isAssignedTeacher) throw httpError("Only the class teacher or a school administrator can review requests.", 403);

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
                const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
                const schoolRole = String(schoolMembership?.role || "").toLowerCase();
                const authorizedOwner = isOwner && schoolRole === "teacher";
                const isAdministrator = await hasSchoolAdministratorAccess(user, classRow.school_id);
                const isAssignedTeacher = !authorizedOwner && !isAdministrator
                    && await isAssignedClassTeacher(user, classId);
                if (!authorizedOwner && !isAdministrator && !isAssignedTeacher) throw httpError("Only the class teacher or a school administrator can save grades.", 403);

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
                    const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);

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
                            logo_url: schoolRow.logo_url,
                            role: String(schoolMembership?.role || "").toLowerCase()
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
                .select("id, school_id, name, subject, created_by")
                .eq("id", classId)
                .maybeSingle();
            if (classError) throw classError;
            if (!classRow) throw httpError("Class not found.", 404);
            await getAuthorizedSchoolId(req, user, classRow.school_id);

            const [{ data: members, error: memberError }, { data: workRows, error: workError }] = await Promise.all([
                supabase.from("class_members").select("user_id, role").eq("class_id", classId),
                supabase.from("classwork").select("id, title, grade_bucket_name").eq("class_id", classId)
            ]);
            if (memberError) throw memberError;
            if (workError) throw workError;
            const isReportAdministrator = await hasSchoolAdministratorAccess(user, classRow.school_id);
            const schoolMembership = await getActiveSchoolMembership(user.id, classRow.school_id);
            const schoolRole = String(schoolMembership?.role || "").toLowerCase();
            const isClassTeacher = schoolRole === "teacher" && (members || []).some((member) =>
                String(member.user_id) === String(user.id) && String(member.role).toLowerCase() === "teacher"
            );
            const authorizedOwner = String(classRow.created_by) === String(user.id) && schoolRole === "teacher";
            if (!isReportAdministrator && !isClassTeacher && !authorizedOwner) {
                throw httpError("Only the class teacher or a School Administrator can view class reports.", 403);
            }
            const workIds = (workRows || []).map((work) => work.id);
            const gradeRows = workIds.length
                ? await getPagedRows(
                    () => supabase.from("grades")
                        .select("classwork_id, student_id, score")
                        .in("classwork_id", workIds),
                    ["classwork_id", "student_id"]
                )
                : [];
            const studentIds = (members || []).filter((member) => member.role === "student").map((member) => member.user_id);
            const config = await getWeightedGradeConfiguration(classRow.school_id, classId);
            const canAssignRule = await hasSchoolAdministratorAccess(user, classRow.school_id);
            const canAssignBuckets = canAssignRule
                || (String(classRow.created_by) === String(user.id) && schoolRole === "teacher")
                || await isAssignedClassTeacher(user, classId);
            const rows = calculateWeightedReportRows(
                studentIds,
                gradeRows,
                workRows || [],
                config.activeWeightRule,
                config.roundingPlaces,
                config.letterScale
            );
            sendJson(res, 200, {
                success: true,
                config,
                reportFields: config.reportFields,
                canAssignRule,
                canAssignBuckets,
                classwork: workRows || [],
                rows
            });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/accounts/direct") {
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
            const supabase = requireSupabase();
            const payload = await readJsonBody(req);
            const user = await getAuthenticatedUser(req);
            const accountRole = String(payload.accountRole || "").trim().toLowerCase();
            const fullName = String(payload.fullName || "").trim();
            const email = String(payload.email || "").trim().toLowerCase();
            const studentId = String(payload.studentId || "").trim();
            if (!["student", "teacher"].includes(accountRole)) {
                throw httpError("Choose student or teacher for the new account.", 400);
            }
            if (!fullName || fullName.length > 120) {
                throw httpError("A name of 1 to 120 characters is required.", 400);
            }
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
                throw httpError("Enter a valid email address.", 400);
            }
            if (accountRole === "student" && studentId.length > 64) {
                throw httpError("Student ID must be 64 characters or fewer.", 400);
            }

            let schoolId = String(payload.schoolId || user.school_id || "").trim();
            if (!isGlobalAdministratorUser(user)) {
                schoolId = await getAuthorizedSchoolId(req, user, schoolId);
                await requireSchoolAdministratorMembership(user, schoolId);
            }
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);

            const { data: school, error: schoolError } = await supabase
                .from("schools")
                .select("name")
                .eq("id", schoolId)
                .maybeSingle();
            if (schoolError) throw schoolError;
            if (!school) throw httpError("School not found.", 404);
            const { data: matchingAccount, error: matchingAccountError } = await supabase
                .from("users")
                .select("id")
                .eq("email", email)
                .maybeSingle();
            if (matchingAccountError) throw matchingAccountError;
            if (matchingAccount) throw httpError("An account with this email already exists.", 409);

            const { data: importRecord, error: importError } = await supabase
                .from("roster_imports")
                .insert({
                    school_id: schoolId,
                    uploaded_by: user.id,
                    import_type: accountRole,
                    creation_mode: "direct",
                    filename: "manual_account_creation",
                    status: "processing",
                    total_count: 1
                })
                .select("id")
                .single();
            if (importError) throw importError;

            const normalized = {
                full_name: fullName,
                email,
                student_id: accountRole === "student" ? studentId || null : null
            };
            const { data: importRow, error: importRowError } = await supabase
                .from("roster_import_rows")
                .insert({
                    import_id: importRecord.id,
                    row_number: 2,
                    raw_row: normalized,
                    normalized_row: normalized,
                    status: "accepted"
                })
                .select("id")
                .single();
            if (importRowError) throw importRowError;

            const code = generateTeacherClaimCode();
            const codeHash = crypto.createHash("sha256").update(normalizeClaimCode(code)).digest("hex");
            let account;
            let assignedStudentId = "";
            let claimCreated = false;
            try {
                const created = await createDirectSchoolAccount(supabase, {
                    schoolId,
                    accountRole,
                    fullName,
                    email,
                    studentId
                });
                account = created.account;
                assignedStudentId = created.studentId;
                const { data: claim, error: claimError } = await supabase
                    .from("roster_claim_codes")
                    .insert({
                        import_row_id: importRow.id,
                        school_id: schoolId,
                        code_hash: codeHash,
                        encrypted_code: encryptClaimCode(code),
                        account_role: accountRole,
                        full_name: fullName,
                        email,
                        student_id: assignedStudentId || null,
                        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
                        setup_required: true
                    })
                    .select("id")
                    .single();
                if (claimError) throw claimError;
                claimCreated = true;

                let emailDelivery = { status: "queue_failed", queued: 0 };
                try {
                    const emailConfig = EmailService.getEmailConfig();
                    if (emailConfig.mode !== "disabled" && !EmailService.isConfigured(emailConfig)) {
                        emailDelivery = { status: "not_configured", queued: 0 };
                    } else {
                        const queued = await queueEmailOutboxJobs([{
                            school_id: schoolId,
                            import_id: importRecord.id,
                            claim_id: claim.id,
                            email_type: "roster_invitation",
                            recipient_email: email,
                            payload: { schoolName: school.name },
                            dedupe_key: `roster:${claim.id}`
                        }], emailConfig.mode);
                        emailDelivery = {
                            status: queued.queued ? "queued" : "suppressed",
                            queued: queued.queued
                        };
                    }
                } catch (error) {
                    console.error("Could not queue direct account setup email:", error.message);
                }

                const completedAt = new Date().toISOString();
                const { error: rowUpdateError } = await supabase
                    .from("roster_import_rows")
                    .update({
                        status: "imported",
                        claim_code_hash: codeHash,
                        normalized_row: { ...normalized, student_id: assignedStudentId || null }
                    })
                    .eq("id", importRow.id);
                const { error: importUpdateError } = await supabase
                    .from("roster_imports")
                    .update({
                        status: "completed",
                        processed_count: 1,
                        accepted_count: 1,
                        claim_count: 1,
                        completed_at: completedAt
                    })
                    .eq("id", importRecord.id);
                const auditWarning = rowUpdateError || importUpdateError
                    ? "The account was created, but the audit record could not be fully updated."
                    : "";
                if (rowUpdateError) console.error("Could not update direct account import row:", rowUpdateError.message);
                if (importUpdateError) console.error("Could not complete the direct account import record:", importUpdateError.message);
                sendJson(res, 201, {
                    success: true,
                    account: { id: account.id, name: fullName, email, accountRole },
                    studentId: assignedStudentId || null,
                    emailDelivery,
                    auditWarning
                });
            } catch (error) {
                if (account && !claimCreated) {
                    try {
                        await removeDirectSchoolAccount(supabase, schoolId, account.id);
                    } catch (cleanupError) {
                        console.error("Could not roll back a direct account after setup-code failure:", cleanupError.message);
                    }
                }
                if (!claimCreated) {
                    const { error: rowFailureError } = await supabase
                        .from("roster_import_rows")
                        .update({ status: "rejected", errors: [error.message || "Account creation failed."] })
                        .eq("id", importRow.id);
                    if (rowFailureError) console.error("Could not mark failed direct account row:", rowFailureError.message);
                    const { error: importFailureError } = await supabase
                        .from("roster_imports")
                        .update({ status: "failed", rejected_count: 1, completed_at: new Date().toISOString() })
                        .eq("id", importRecord.id);
                    if (importFailureError) console.error("Could not mark failed direct account import:", importFailureError.message);
                }
                throw error;
            }
        })().catch((error) => {
            console.error("Direct school account creation failed:", error.message);
            sendJson(res, error.statusCode || 500, {
                success: false,
                error: error.statusCode ? error.message : "The school account could not be created."
            });
        });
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

        let payload = {};
        let action = "";
        let user = null;
        let schoolId = "";
        (async () => {
            requireSupabase();
            payload = await readJsonBody(req, 8 * 1024 * 1024);
            if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
                throw httpError("A roster import request is required.", 400);
            }
            const rawAction = payload.action || payload.mode || payload.operation || "";
            action = String(rawAction).trim().toLowerCase();
            if (["import", "submit", "execute", "run"].includes(action)) action = "confirm";
            if (!action && Array.isArray(payload.rows) && payload.rows.length) action = "confirm";
            if (!action) action = "preview";
            user = await getAuthenticatedUser(req);
            const isGlobalAdministrator = isGlobalAdministratorUser(user);
            const importType = String(payload.importType || "student").trim().toLowerCase();
            if (!["student", "teacher"].includes(importType)) {
                throw httpError("Choose a supported CSV import type.", 400);
            }
            const creationMode = String(payload.creationMode || "claim").trim().toLowerCase();
            if (!["claim", "direct"].includes(creationMode)) {
                throw httpError("Choose claim-code invitations or direct account creation.", 400);
            }

            schoolId = String(payload.schoolId || user.school_id || "").trim();
            if (!isGlobalAdministrator) {
                schoolId = await getAuthorizedSchoolId(req, user, schoolId);
                await requireSchoolAdministratorMembership(user, schoolId);
            }
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);

            if (action === "list") {
                const { data, error } = await supabase
                    .from("roster_imports")
                    .select("id, filename, import_type, status, total_count, processed_count, accepted_count, rejected_count, duplicate_count, claim_count, created_at, completed_at")
                    .eq("school_id", schoolId)
                    .order("created_at", { ascending: false })
                    .limit(100);
                if (error) throw error;
                sendJson(res, 200, { success: true, imports: data || [] });
                return;
            }

            if (action === "start") {
                const totalCount = Number(payload.totalCount);
                const duplicateCount = Number(payload.duplicateCount || 0);
                if (!Number.isInteger(totalCount) || totalCount < 1 || totalCount > 10000
                    || (creationMode === "direct" && totalCount > 1000)
                    || !Number.isInteger(duplicateCount) || duplicateCount < 0 || duplicateCount > totalCount) {
                    throw httpError(creationMode === "direct"
                        ? "Direct account imports must contain 1,000 rows or fewer."
                        : "The roster import has an invalid row count.", 400);
                }
                const { data: importRow, error } = await supabase
                    .from("roster_imports")
                    .insert({
                        school_id: schoolId,
                        uploaded_by: user.id,
                        import_type: importType,
                        creation_mode: creationMode,
                        filename: String(payload.filename || `${importType}_import.csv`).trim(),
                        status: "processing",
                        total_count: totalCount,
                        duplicate_count: duplicateCount
                    })
                    .select("id")
                    .single();
                if (error) throw error;
                sendJson(res, 200, { success: true, importId: importRow.id });
                return;
            }

            if (action === "progress") {
                const importId = String(payload.importId || "").trim();
                if (!isUuid(importId)) throw httpError("A valid roster import is required.", 400);
                const { data: importRow, error } = await supabase
                    .from("roster_imports")
                    .select("id, status, total_count, processed_count, accepted_count, rejected_count, duplicate_count, claim_count")
                    .eq("id", importId)
                    .eq("school_id", schoolId)
                    .maybeSingle();
                if (error) throw error;
                if (!importRow) throw httpError("Roster import not found.", 404);
                sendJson(res, 200, { success: true, progress: {
                    status: importRow.status,
                    total: Number(importRow.total_count || 0),
                    processed: Number(importRow.processed_count || 0),
                    summary: {
                        processed: Number(importRow.processed_count || 0),
                        accepted: Number(importRow.accepted_count || 0),
                        rejected: Number(importRow.rejected_count || 0),
                        claimsCreated: Number(importRow.claim_count || 0)
                    }
                } });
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
                    .select("id, full_name, email, account_role, student_id, form, stream, subjects, class_code, class_id, expires_at, used_at, used_by")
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
                    .select("id, school_id, encrypted_code, account_role, used_at, expires_at")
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
                    claimCode: decryptClaimCode(claim.encrypted_code),
                    accountRole: claim.account_role || "student"
                });
                return;
            }

            if (action === "preview") {
                if (Buffer.byteLength(String(payload.csv || ""), "utf8") > 2 * 1024 * 1024) {
                    throw httpError("CSV files must be 2 MB or smaller.", 413);
                }
                const records = parseCsvText(payload.csv);
                const columnMap = payload.columnMap && typeof payload.columnMap === "object"
                    ? payload.columnMap
                    : {};
                const [existingUsersResult, classesResult, schoolMembershipsResult] = await Promise.all([
                    supabase.from("users").select("id, email, name").limit(10000),
                    importType === "student" && creationMode === "claim"
                        ? getPagedRows(() => supabase.from("classes")
                            .select("id, name, subject")
                            .eq("school_id", schoolId), ["id"]).then((data) => ({ data, error: null }))
                        : Promise.resolve({ data: [], error: null }),
                    getPagedRows(() => supabase.from("school_memberships")
                        .select("user_id, role, status")
                        .eq("school_id", schoolId), ["user_id"]).then((data) => ({ data, error: null }))
                ]);
                if (existingUsersResult.error) throw existingUsersResult.error;
                if (classesResult.error) throw classesResult.error;
                if (schoolMembershipsResult.error) throw schoolMembershipsResult.error;
                const { existingAccountsByEmail, activeTeacherEmails } =
                    RosterImportUtils.getSchoolRosterAccountIndex(
                        existingUsersResult.data || [],
                        schoolMembershipsResult.data || []
                    );
                const allAccountsByEmail = new Map((existingUsersResult.data || [])
                    .map((account) => [String(account.email || "").trim().toLowerCase(), account])
                    .filter(([accountEmail]) => Boolean(accountEmail)));
                const classes = (classesResult.data || []).map((classRow) => ({
                    id: String(classRow.id),
                    name: String(classRow.name || ""),
                    subject: String(classRow.subject || ""),
                    label: `${classRow.name || "Class"}${classRow.subject ? ` · ${classRow.subject}` : ""}`
                }));
                const classMatchesByName = new Map();
                classes.forEach((classRow) => {
                    const key = classRow.name.trim().toLowerCase();
                    if (!key) return;
                    const matches = classMatchesByName.get(key) || [];
                    matches.push(classRow);
                    classMatchesByName.set(key, matches);
                });

                const seenEmails = new Set();
                const rows = records.map((record) => {
                    const normalized = importType === "teacher"
                        ? normalizeTeacherRow(record, columnMap)
                        : normalizeRosterRow(record, columnMap);
                    const errors = [];
                    const warnings = [];
                    if (!normalized.full_name) errors.push("Full name is required.");
                    if (!normalized.email) warnings.push("Email is missing; this row cannot receive an invitation.");
                    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized.email)) errors.push("A valid email is required.");
                    const duplicateInFile = normalized.email && seenEmails.has(normalized.email);
                    if (duplicateInFile) errors.push("This email appears more than once in the CSV.");
                    if (normalized.email) seenEmails.add(normalized.email);
                    if (importType === "student" && !normalized.subjects.length) warnings.push("No subjects were listed.");
                    let matchedClass = null;
                    if (importType === "student" && normalized.class_code) {
                        matchedClass = classes.find((classRow) =>
                            classRow.id.toLowerCase() === normalized.class_code.toLowerCase()
                        ) || null;
                        const nameMatches = classMatchesByName.get(normalized.class_code.toLowerCase()) || [];
                        if (!matchedClass && nameMatches.length === 1) matchedClass = nameMatches[0];
                    }
                    normalized.class_id = matchedClass?.id || null;

                    const existing = normalized.email
                        ? (creationMode === "direct"
                            ? allAccountsByEmail.get(normalized.email)
                            : existingAccountsByEmail.get(normalized.email)) || null
                        : null;
                    const alreadyActiveTeacher = importType === "teacher"
                        && activeTeacherEmails.has(normalized.email);
                    return {
                        rowNumber: record.__rowNumber,
                        raw: record,
                        normalized,
                        errors,
                        warnings,
                        duplicate: existing
                            ? { id: existing.id, name: existing.name, email: existing.email }
                            : null,
                        alreadyActiveTeacher: Boolean(alreadyActiveTeacher),
                        classAssignmentReviewed: importType !== "student"
                            || !normalized.class_code
                            || Boolean(matchedClass),
                        status: errors.length ? "rejected" : existing ? "duplicate" : "accepted"
                    };
                });

                sendJson(res, 200, {
                    success: true,
                    filename: String(payload.filename || `${importType}_import.csv`).trim(),
                    classOptions: classes.map(({ id, label }) => ({ id, label })),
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
            if (sourceRows.length > 10000) throw httpError("A CSV import cannot contain more than 10,000 rows.", 400);
            if (creationMode === "direct" && sourceRows.length > 1000) {
                throw httpError("Direct account imports must contain 1,000 rows or fewer.", 400);
            }
            if (sourceRows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
                throw httpError("Each CSV row must contain its mapped account details.", 400);
            }
            const importId = String(payload.importId || "").trim();
            if (!isUuid(importId)) throw httpError("A valid roster import is required.", 400);
            const { data: importRecord, error: importRecordError } = await supabase
                .from("roster_imports")
                .select("id, status, import_type, creation_mode, total_count, uploaded_by")
                .eq("id", importId)
                .eq("school_id", schoolId)
                .maybeSingle();
            if (importRecordError) throw importRecordError;
            if (!importRecord || importRecord.status !== "processing"
                || importRecord.import_type !== importType
                || String(importRecord.creation_mode || "claim") !== creationMode
                || String(importRecord.uploaded_by) !== String(user.id)
                || Number(importRecord.total_count) !== sourceRows.length) {
                throw httpError("The roster import is unavailable or its row count changed. Start the import again.", 409);
            }
            const { data: schoolRecord, error: schoolRecordError } = await supabase
                .from("schools")
                .select("name")
                .eq("id", schoolId)
                .maybeSingle();
            if (schoolRecordError) throw schoolRecordError;
            const rowNumbers = sourceRows.map((source, index) => Number(source.rowNumber || index + 2));
            if (rowNumbers.some((rowNumber) => !Number.isInteger(rowNumber) || rowNumber < 2)
                || new Set(rowNumbers).size !== rowNumbers.length) {
                throw httpError("Each roster row must have a unique valid CSV row number.", 400);
            }

            const sourceEmails = [...new Set(sourceRows.map((row) =>
                    String(row?.normalized?.email || "").trim().toLowerCase()
                ).filter(Boolean))];
            const existingAccounts = [];
            for (let index = 0; index < sourceEmails.length; index += 100) {
                const { data, error } = await supabase.from("users")
                    .select("id, email")
                    .in("email", sourceEmails.slice(index, index + 100));
                if (error) throw error;
                existingAccounts.push(...(data || []));
            }
            const existingUserIds = existingAccounts.map((account) => account.id);
            const schoolMemberships = [];
            for (let index = 0; index < existingUserIds.length; index += 100) {
                const userIds = existingUserIds.slice(index, index + 100);
                const { data, error } = await supabase.from("school_memberships")
                    .select("user_id, role, status")
                    .eq("school_id", schoolId)
                    .in("user_id", userIds);
                if (error) throw error;
                schoolMemberships.push(...(data || []));
            }
            const { existingAccountsByEmail, activeTeacherEmails } =
                RosterImportUtils.getSchoolRosterAccountIndex(existingAccounts, schoolMemberships);
            const allAccountsByEmail = new Map(existingAccounts
                .map((account) => [String(account.email || "").trim().toLowerCase(), account])
                .filter(([accountEmail]) => Boolean(accountEmail)));

            const requestedClassIds = [...new Set(sourceRows.map((source) =>
                String(source.normalized?.class_id || "").trim()
            ).filter(Boolean))];
            const assignedClasses = [];
            for (let index = 0; index < requestedClassIds.length; index += 100) {
                const classIdBatch = requestedClassIds.slice(index, index + 100);
                const rows = await getPagedRows(() => supabase.from("classes")
                    .select("id")
                    .eq("school_id", schoolId)
                    .in("id", classIdBatch), ["id"]);
                assignedClasses.push(...rows);
            }
            const validClassIds = new Set(assignedClasses.map((classRow) => String(classRow.id)));
            const claims = [];
            const invitationQueueItems = [];
            const failures = [];
            const seenEmails = new Set();
            let acceptedCount = 0;
            let rejectedCount = 0;
            let claimCount = 0;
            let processedCount = 0;
            const batchSize = 100;
            for (let offset = 0; offset < sourceRows.length; offset += batchSize) {
                const batch = sourceRows.slice(offset, offset + batchSize).map((source, batchIndex) => {
                    const normalized = source.normalized && typeof source.normalized === "object"
                        ? source.normalized
                        : {};
                    const email = String(normalized.email || "").trim().toLowerCase();
                    const fullName = String(normalized.full_name || "").trim();
                    const errors = [
                        ...(!fullName ? ["Full name is required."] : []),
                        ...(creationMode === "direct" && fullName.length > 120
                            ? ["Full name must be 120 characters or fewer."]
                            : []),
                        ...(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
                            || (creationMode === "direct" && email.length > 254)
                            ? ["A valid email is required."]
                            : []),
                        ...(creationMode === "direct" && importType === "student"
                            && String(normalized.student_id || "").trim().length > 64
                            ? ["Student ID must be 64 characters or fewer."]
                            : []),
                        ...(email && seenEmails.has(email) ? ["This email appears more than once in the CSV."] : [])
                    ];
                    if (email) seenEmails.add(email);
                    const classId = String(normalized.class_id || "").trim();
                    if (creationMode === "claim" && importType === "student" && normalized.class_code
                        && !source.classAssignmentReviewed) {
                        errors.push("Choose a class assignment or explicitly leave the student unassigned.");
                    }
                    if (creationMode === "claim" && classId && !validClassIds.has(classId)) {
                        errors.push("The selected class does not belong to this school.");
                    }
                    const isDuplicate = creationMode === "direct"
                        ? allAccountsByEmail.has(email)
                        : existingAccountsByEmail.has(email);
                    const duplicateDecision = isDuplicate && creationMode === "claim"
                        ? String(source.duplicateDecision || "skip")
                        : isDuplicate ? "skip" : null;
                    const alreadyActiveTeacher = importType === "teacher" && activeTeacherEmails.has(email);
                    const shouldImport = errors.length === 0
                        && !alreadyActiveTeacher
                        && (!isDuplicate || (creationMode === "claim" && duplicateDecision === "replace"));
                    if (isDuplicate && !shouldImport && !errors.length) errors.push("Duplicate row skipped by administrator.");
                    if (alreadyActiveTeacher) errors.push("This person is already an active teacher in the school.");
                    const code = shouldImport
                        ? creationMode === "direct" || importType === "teacher"
                            ? generateTeacherClaimCode()
                            : generateClaimCode()
                        : null;
                    const codeHash = code
                        ? crypto.createHash("sha256").update(normalizeClaimCode(code)).digest("hex")
                        : null;
                    const rowNumber = rowNumbers[offset + batchIndex];
                    return {
                        source,
                        normalized,
                        email,
                        fullName,
                        classId: creationMode === "claim" && importType === "student" && classId ? classId : null,
                        rowNumber,
                        errors,
                        isDuplicate,
                        duplicateDecision,
                        shouldImport,
                        code,
                        codeHash,
                        storedRow: null,
                        imported: false
                    };
                });
                const rowPayload = batch.map((item) => ({
                    import_id: importId,
                    row_number: item.rowNumber,
                    raw_row: item.source.raw || {},
                    normalized_row: item.normalized,
                    status: item.shouldImport ? "accepted" : item.isDuplicate ? "duplicate" : "rejected",
                    duplicate_decision: item.duplicateDecision,
                    errors: item.errors,
                    claim_code_hash: item.codeHash
                }));
                const { data: insertedRows, error: insertBatchError } = await supabase
                    .from("roster_import_rows")
                    .insert(rowPayload)
                    .select("id, row_number");
                if (!insertBatchError) {
                    const rowIdByNumber = new Map((insertedRows || []).map((row) => [Number(row.row_number), row.id]));
                    batch.forEach((item) => { item.storedRow = { id: rowIdByNumber.get(item.rowNumber) }; });
                } else {
                    for (let index = 0; index < batch.length; index += 1) {
                        const { data: storedRow, error: rowError } = await supabase
                            .from("roster_import_rows")
                            .insert(rowPayload[index])
                            .select("id")
                            .single();
                        if (rowError) {
                            batch[index].errors.push(`Could not save import row: ${rowError.message}`);
                            failures.push({
                                rowNumber: batch[index].rowNumber,
                                email: batch[index].email,
                                errors: batch[index].errors
                            });
                        } else {
                            batch[index].storedRow = storedRow;
                        }
                    }
                }

                const claimItems = batch.filter((item) => item.shouldImport && item.storedRow?.id);
                if (creationMode === "direct") {
                    for (let directOffset = 0; directOffset < claimItems.length; directOffset += 10) {
                        await Promise.all(claimItems.slice(directOffset, directOffset + 10).map(async (item) => {
                            let createdAccount = null;
                            try {
                                const created = await createDirectSchoolAccount(supabase, {
                                    schoolId,
                                    accountRole: importType,
                                    fullName: item.fullName,
                                    email: item.email,
                                    studentId: item.normalized.student_id
                                });
                                createdAccount = created.account;
                                const { data: claim, error: claimError } = await supabase
                                    .from("roster_claim_codes")
                                    .insert({
                                        import_row_id: item.storedRow.id,
                                        school_id: schoolId,
                                        code_hash: item.codeHash,
                                        encrypted_code: encryptClaimCode(item.code),
                                        account_role: importType,
                                        full_name: item.fullName,
                                        email: item.email,
                                        student_id: created.studentId || null,
                                        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
                                        setup_required: true
                                    })
                                    .select("id")
                                    .single();
                                if (claimError) throw claimError;
                                item.claimId = claim.id;
                                item.assignedStudentId = created.studentId;
                                item.imported = true;
                                const { error: rowUpdateError } = await supabase
                                    .from("roster_import_rows")
                                    .update({
                                        status: "imported",
                                        normalized_row: {
                                            ...item.normalized,
                                            student_id: created.studentId || null
                                        }
                                    })
                                    .eq("id", item.storedRow.id);
                                if (rowUpdateError) {
                                    console.error("Could not save generated direct account student ID:", rowUpdateError.message);
                                }
                            } catch (error) {
                                if (createdAccount) {
                                    try {
                                        await removeDirectSchoolAccount(supabase, schoolId, createdAccount.id);
                                    } catch (cleanupError) {
                                        console.error("Could not roll back a direct account after claim creation failed:", cleanupError.message);
                                    }
                                }
                                item.errors.push(error.statusCode ? error.message : "Could not create the direct account or setup code.");
                                const { error: rowUpdateError } = await supabase
                                    .from("roster_import_rows")
                                    .update({ status: "rejected", errors: item.errors, claim_code_hash: null })
                                    .eq("id", item.storedRow.id);
                                if (rowUpdateError) item.errors.push(`Could not update import history: ${rowUpdateError.message}`);
                                failures.push({ rowNumber: item.rowNumber, email: item.email, errors: item.errors });
                            }
                        }));
                    }
                } else {
                    const claimPayload = claimItems.map((item) => ({
                        import_row_id: item.storedRow.id,
                        school_id: schoolId,
                        code_hash: item.codeHash,
                        encrypted_code: encryptClaimCode(item.code),
                        account_role: importType,
                        full_name: item.fullName,
                        email: item.email,
                        student_id: String(item.normalized.student_id || "").trim() || null,
                        form: String(item.normalized.form || "").trim() || null,
                        stream: String(item.normalized.stream || "").trim() || null,
                        subjects: Array.isArray(item.normalized.subjects) ? item.normalized.subjects : [],
                        class_code: String(item.normalized.class_code || "").trim() || null,
                        class_id: item.classId,
                        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
                    }));
                    let claimInsertError = null;
                    if (claimPayload.length) {
                        const { data: insertedClaims, error } = await supabase.from("roster_claim_codes")
                            .insert(claimPayload)
                            .select("id, import_row_id");
                        claimInsertError = error;
                        if (!claimInsertError) {
                            const claimIdByRowId = new Map((insertedClaims || [])
                                .map((claim) => [String(claim.import_row_id), claim.id]));
                            for (const item of claimItems) {
                                item.claimId = claimIdByRowId.get(String(item.storedRow.id)) || null;
                            }
                        }
                    }
                    if (!claimPayload.length || claimInsertError) {
                        for (let index = 0; index < claimItems.length; index += 1) {
                            const item = claimItems[index];
                            if (!claimInsertError) break;
                            const { data: insertedClaim, error } = await supabase.from("roster_claim_codes")
                                .insert(claimPayload[index])
                                .select("id")
                                .single();
                            if (error) {
                                item.errors.push(`Could not create claim code: ${error.message}`);
                                const { error: rowUpdateError } = await supabase.from("roster_import_rows")
                                    .update({ status: "rejected", errors: item.errors })
                                    .eq("id", item.storedRow.id);
                                if (rowUpdateError) item.errors.push(`Could not update import history: ${rowUpdateError.message}`);
                                failures.push({ rowNumber: item.rowNumber, email: item.email, errors: item.errors });
                                continue;
                            }
                            item.claimId = insertedClaim.id;
                            item.imported = true;
                        }
                    } else {
                        claimItems.forEach((item) => {
                            item.imported = Boolean(item.claimId);
                            if (!item.imported) item.errors.push("Claim code record could not be confirmed.");
                        });
                    }
                }
                for (const item of batch) {
                    if (item.imported) {
                        acceptedCount += 1;
                        claimCount += 1;
                        claims.push({
                            email: item.email,
                            fullName: item.fullName,
                            accountRole: importType,
                            code: item.code,
                            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
                        });
                        invitationQueueItems.push({
                            claimId: item.claimId,
                            email: item.email
                        });
                    } else {
                        rejectedCount += 1;
                        if (!failures.some((failure) => failure.rowNumber === item.rowNumber)) {
                            failures.push({
                                rowNumber: item.rowNumber,
                                email: item.email,
                                errors: item.errors.length ? item.errors : ["Row was not imported."]
                            });
                        }
                    }
                }
                processedCount += batch.length;
                const { error: progressError } = await supabase.from("roster_imports")
                    .update({
                        processed_count: processedCount,
                        accepted_count: acceptedCount,
                        rejected_count: rejectedCount,
                        claim_count: claimCount
                    })
                    .eq("id", importId)
                    .eq("school_id", schoolId)
                    .eq("status", "processing");
                if (progressError) throw progressError;
            }

            let emailDelivery = {
                status: "no_invitations",
                total: invitationQueueItems.length,
                queued: 0,
                suppressed: 0,
                failed: 0
            };
            if (invitationQueueItems.length) {
                try {
                    const emailConfig = EmailService.getEmailConfig();
                    if (emailConfig.mode !== "disabled" && !EmailService.isConfigured(emailConfig)) {
                        emailDelivery = {
                            status: "not_configured",
                            total: invitationQueueItems.length,
                            queued: 0,
                            suppressed: 0,
                            failed: invitationQueueItems.length
                        };
                    } else {
                        const emailJobs = invitationQueueItems.map((item) => ({
                            school_id: schoolId,
                            import_id: importId,
                            claim_id: item.claimId,
                            email_type: "roster_invitation",
                            recipient_email: item.email,
                            payload: { schoolName: schoolRecord?.name || "your school" },
                            dedupe_key: `roster:${item.claimId}`
                        }));
                        const queuedCounts = await queueEmailOutboxJobs(emailJobs, emailConfig.mode);
                        emailDelivery = {
                            status: queuedCounts.queued ? "queued" : "suppressed",
                            total: emailJobs.length,
                            queued: queuedCounts.queued,
                            suppressed: queuedCounts.suppressed,
                            failed: 0
                        };
                    }
                } catch (error) {
                    console.error("Could not queue roster invitation emails:", error.message);
                    emailDelivery = {
                        status: "queue_failed",
                        total: invitationQueueItems.length,
                        queued: 0,
                        suppressed: 0,
                        failed: invitationQueueItems.length,
                        message: "Invitation emails could not be queued. Claim codes remain available for administrator download."
                    };
                }
            }

            const { error: completionError } = await supabase
                .from("roster_imports")
                .update({
                    status: "completed",
                    accepted_count: acceptedCount,
                    rejected_count: rejectedCount,
                    claim_count: claimCount,
                    processed_count: processedCount,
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
                    claimsCreated: claimCount,
                    processed: processedCount
                },
                emailDelivery,
                claims,
                failures
            });
        })().catch(async (error) => {
            const failedImportId = String(payload?.importId || "").trim();
            if (action === "confirm" && user && isUuid(failedImportId)) {
                const { error: statusError } = await supabase.from("roster_imports")
                    .update({ status: "failed", completed_at: new Date().toISOString() })
                    .eq("id", failedImportId)
                    .eq("school_id", schoolId)
                    .eq("uploaded_by", user.id)
                    .eq("status", "processing");
                if (statusError) console.error("Could not mark roster import as failed:", statusError.message);
            }
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/schools/students/placement") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "PUT") {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }
        (async () => {
            const user = await getAuthenticatedUser(req);
            const body = await readJsonBody(req);
            const schoolId = String(body.schoolId || user.school_id || "").trim();
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);
            await requireSchoolAdministratorMembership(user, schoolId);
            const studentId = String(body.studentId || "").trim();
            const academicYearId = String(body.academicYearId || "").trim();
            const levelId = String(body.levelId || "").trim();
            const streamId = String(body.streamId || "").trim();
            if (![studentId, academicYearId, levelId, streamId].every(isUuid)) {
                throw httpError("Choose a student, academic year, level, and stream.", 400);
            }
            const { data: membership, error: membershipError } = await supabase.from("school_memberships")
                .select("user_id")
                .eq("school_id", schoolId)
                .eq("user_id", studentId)
                .eq("role", "student")
                .eq("status", "active")
                .maybeSingle();
            if (membershipError) throw membershipError;
            if (!membership) throw httpError("The selected account is not an active student in this school.", 404);
            const [
                { data: year, error: yearError },
                { data: level, error: levelError },
                { data: stream, error: streamError },
                { data: homeroom, error: homeroomError }
            ] = await Promise.all([
                supabase.from("academic_years").select("id, status").eq("id", academicYearId).eq("school_id", schoolId).maybeSingle(),
                supabase.from("school_levels").select("id").eq("id", levelId).eq("school_id", schoolId).eq("active", true).maybeSingle(),
                supabase.from("school_stream_definitions").select("id").eq("id", streamId).eq("school_id", schoolId).eq("active", true).maybeSingle(),
                supabase.from("school_level_streams").select("id").eq("school_id", schoolId)
                    .eq("level_id", levelId).eq("stream_id", streamId).maybeSingle()
            ]);
            if (yearError) throw yearError;
            if (levelError) throw levelError;
            if (streamError) throw streamError;
            if (homeroomError) throw homeroomError;
            if (!year || !level || !stream || !homeroom) {
                throw httpError("Choose a year and a valid level/stream homeroom configured for this school.", 400);
            }
            if (year.status === "archived") throw httpError("Choose a year that is not archived for new student placements.", 409);
            const { error: placementError } = await supabase.rpc("set_school_student_placement", {
                p_school_id: schoolId,
                p_student_id: studentId,
                p_academic_year_id: academicYearId,
                p_level_id: levelId,
                p_stream_id: streamId
            });
            if (placementError) throw getAcademicEnrollmentError(placementError);
            sendJson(res, 200, { success: true });
        })().catch((rawError) => {
            const error = getAcademicMigrationError(rawError);
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/schools/students") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "GET") {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }
        (async () => {
            const supabaseClient = requireSupabase();
            const user = await getAuthenticatedUser(req);
            const schoolId = String(url.searchParams.get("schoolId") || user.school_id || "").trim();
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);
            if (!isGlobalAdministratorUser(user)) await requireSchoolAdministratorMembership(user, schoolId);

            const memberships = await getPagedRows(() => supabaseClient.from("school_memberships")
                .select("user_id")
                .eq("school_id", schoolId)
                .eq("role", "student")
                .eq("status", "active"), ["user_id"]);
            const studentIds = [...new Set(memberships.map((membership) => String(membership.user_id)))];
            const isMissingTableError = (error) => ["42P01", "PGRST205"].includes(String(error?.code || ""));
            let placementOptionsAvailable = true;
            let placementOptions = { academicYears: [], levels: [], streams: [], levelStreams: [] };
            try {
                const [
                    { data: academicYears, error: yearsError },
                    { data: levels, error: levelsError },
                    { data: streams, error: streamsError },
                    { data: levelStreams, error: levelStreamsError }
                ] = await Promise.all([
                    supabaseClient.from("academic_years").select("id, name, status").eq("school_id", schoolId).order("start_date", { ascending: false }),
                    supabaseClient.from("school_levels").select("id, name, code, active").eq("school_id", schoolId).eq("active", true).order("sort_order", { ascending: true }),
                    supabaseClient.from("school_stream_definitions").select("id, name, code, active").eq("school_id", schoolId).eq("active", true).order("sort_order", { ascending: true }),
                    supabaseClient.from("school_level_streams").select("level_id, stream_id").eq("school_id", schoolId)
                ]);
                if (yearsError) throw yearsError;
                if (levelsError) throw levelsError;
                if (streamsError) throw streamsError;
                if (levelStreamsError) throw levelStreamsError;
                placementOptions = { academicYears: academicYears || [], levels: levels || [], streams: streams || [], levelStreams: levelStreams || [] };
            } catch (error) {
                if (!isMissingTableError(error) && !isMissingSchemaColumn(error)) throw error;
                placementOptionsAvailable = false;
                console.warn("Structured student placement options are unavailable:", error.message);
            }
            const getRowsForIds = async (ids, queryFactory, orderColumns = []) => {
                const rows = [];
                for (let offset = 0; offset < ids.length; offset += 200) {
                    const idChunk = ids.slice(offset, offset + 200);
                    rows.push(...await getPagedRows(() => queryFactory(idChunk), orderColumns));
                }
                return rows;
            };
            if (!studentIds.length) {
                sendJson(res, 200, {
                    success: true,
                    students: [],
                    attendanceWindow: { from: null, until: null, days: 30 },
                    academicYears: placementOptions.academicYears,
                    placementOptions: placementOptions,
                    availability: { assignments: true, placements: placementOptionsAvailable, reports: true, attendance: true }
                });
                return;
            }

            const [studentRows, classMemberships, classes] = await Promise.all([
                getRowsForIds(studentIds, (ids) => supabaseClient.from("users")
                    .select("id, name, email, lastSignedIn")
                    .in("id", ids), ["name", "id"]),
                getRowsForIds(studentIds, (ids) => supabaseClient.from("class_members")
                    .select("class_id, user_id")
                    .eq("role", "student")
                    .in("user_id", ids), ["class_id", "user_id"]),
                getPagedRows(() => supabaseClient.from("classes")
                    .select("id, name, subject")
                    .eq("school_id", schoolId), ["name", "id"])
            ]);
            const classIdsByStudent = new Map();
            for (const membership of classMemberships) {
                const key = String(membership.user_id);
                const ids = classIdsByStudent.get(key) || [];
                ids.push(String(membership.class_id));
                classIdsByStudent.set(key, ids);
            }
            const classesById = new Map(classes.map((classRow) => [String(classRow.id), classRow]));

            let assignmentsAvailable = true;
            let assignments = [];
            try {
                assignments = await getRowsForIds(studentIds, (ids) => supabaseClient.from("roster_student_assignments")
                    .select("user_id, student_id, form, stream")
                    .eq("school_id", schoolId)
                    .in("user_id", ids), ["user_id"]);
            } catch (error) {
                if (!isMissingTableError(error)) throw error;
                assignmentsAvailable = false;
                console.warn("Student roster assignment summaries are unavailable:", error.message);
            }
            const assignmentsByStudent = new Map(assignments.map((row) => [String(row.user_id), row]));
            let structuredPlacementsAvailable = placementOptionsAvailable;
            let structuredPlacements = [];
            try {
                structuredPlacements = await getRowsForIds(studentIds, (ids) => supabaseClient.from("school_student_placements")
                    .select("student_id, academic_year_id, level_id, stream_id")
                    .eq("school_id", schoolId)
                    .in("student_id", ids), ["student_id", "academic_year_id"]);
            } catch (error) {
                if (!isMissingTableError(error)) throw error;
                structuredPlacementsAvailable = false;
                console.warn("Structured student placements are unavailable:", error.message);
            }
            const yearsById = new Map(placementOptions.academicYears.map((row) => [String(row.id), row]));
            const levelsById = new Map(placementOptions.levels.map((row) => [String(row.id), row]));
            const streamsById = new Map(placementOptions.streams.map((row) => [String(row.id), row]));
            const placementsByStudent = new Map();
            for (const placement of structuredPlacements) {
                const key = String(placement.student_id);
                const list = placementsByStudent.get(key) || [];
                list.push({
                    academicYearId: placement.academic_year_id,
                    academicYearName: yearsById.get(String(placement.academic_year_id))?.name || "",
                    levelId: placement.level_id,
                    levelName: levelsById.get(String(placement.level_id))?.name || "",
                    streamId: placement.stream_id,
                    streamName: streamsById.get(String(placement.stream_id))?.name || ""
                });
                placementsByStudent.set(key, list);
            }

            let reportsAvailable = true;
            let reportSnapshots = [];
            try {
                reportSnapshots = await getRowsForIds(studentIds, (ids) => supabaseClient.from("report_card_snapshots")
                    .select("student_id, reporting_period_id, overall_average, term_average, letter_grade, created_at, updated_at")
                    .eq("school_id", schoolId)
                    .in("student_id", ids), ["updated_at", "id"]);
            } catch (error) {
                if (!isMissingTableError(error)) throw error;
                reportsAvailable = false;
                console.warn("Student report summaries are unavailable:", error.message);
            }
            const reportPeriodIds = [...new Set(reportSnapshots
                .map((row) => String(row.reporting_period_id || ""))
                .filter(Boolean))];
            let reportPeriods = [];
            try {
                if (reportPeriodIds.length) {
                    reportPeriods = await getRowsForIds(reportPeriodIds, (ids) => supabaseClient.from("reporting_periods")
                        .select("id, name")
                        .in("id", ids), ["id"]);
                }
            } catch (error) {
                if (!isMissingTableError(error)) throw error;
                console.warn("Student report period labels are unavailable:", error.message);
            }
            const reportPeriodNames = new Map(reportPeriods.map((period) => [String(period.id), period.name]));
            const reportGroupsByStudent = new Map();
            for (const snapshot of reportSnapshots) {
                const studentKey = String(snapshot.student_id);
                const periodKey = String(snapshot.reporting_period_id || "no-period");
                const key = `${studentKey}:${periodKey}`;
                const group = reportGroupsByStudent.get(key) || {
                    studentId: studentKey,
                    periodId: snapshot.reporting_period_id ? String(snapshot.reporting_period_id) : "",
                    updatedAt: "",
                    rows: []
                };
                group.rows.push(snapshot);
                const updatedAt = String(snapshot.updated_at || snapshot.created_at || "");
                if (updatedAt > group.updatedAt) group.updatedAt = updatedAt;
                reportGroupsByStudent.set(key, group);
            }
            const reportsByStudent = new Map();
            for (const group of reportGroupsByStudent.values()) {
                const previous = reportsByStudent.get(group.studentId);
                if (previous && previous.updatedAt >= group.updatedAt) continue;
                const values = group.rows
                    .map((row) => row.overall_average ?? row.term_average)
                    .filter((value) => value !== null && value !== undefined && value !== "")
                    .map(Number)
                    .filter(Number.isFinite);
                const letterGrades = [...new Set(group.rows
                    .map((row) => String(row.letter_grade || "").trim())
                    .filter(Boolean))];
                reportsByStudent.set(group.studentId, {
                    status: "available",
                    periodName: reportPeriodNames.get(group.periodId) || "",
                    average: values.length
                        ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1))
                        : null,
                    letterGrade: letterGrades.length === 1 ? letterGrades[0] : ""
                });
            }

            const until = new Date().toISOString().slice(0, 10);
            const fromDate = new Date(`${until}T00:00:00.000Z`);
            fromDate.setUTCDate(fromDate.getUTCDate() - 29);
            const from = fromDate.toISOString().slice(0, 10);
            let attendanceAvailable = true;
            const attendanceByStudent = new Map();
            try {
                const timetables = await getPagedRows(() => supabaseClient.from("school_timetables")
                    .select("id")
                    .eq("school_id", schoolId)
                    .in("status", ["published", "archived"]), ["id"]);
                const timetableIds = timetables.map((timetable) => String(timetable.id));
                const schedulePeriods = timetableIds.length
                    ? await getRowsForIds(timetableIds, (ids) => supabaseClient.from("class_schedule_periods")
                        .select("id")
                        .eq("school_id", schoolId)
                        .in("timetable_id", ids), ["id"])
                    : [];
                const schedulePeriodIds = schedulePeriods.map((period) => String(period.id));
                const sessions = schedulePeriodIds.length
                    ? await getRowsForIds(schedulePeriodIds, (ids) => supabaseClient.from("class_attendance_sessions")
                        .select("id")
                        .in("schedule_period_id", ids)
                        .gte("session_date", from)
                        .lte("session_date", until), ["id"])
                    : [];
                const sessionIds = sessions.map((session) => String(session.id));
                const records = [];
                for (let sessionOffset = 0; sessionOffset < sessionIds.length; sessionOffset += 200) {
                    const sessionChunk = sessionIds.slice(sessionOffset, sessionOffset + 200);
                    for (let studentOffset = 0; studentOffset < studentIds.length; studentOffset += 200) {
                        const studentChunk = studentIds.slice(studentOffset, studentOffset + 200);
                        records.push(...await getPagedRows(() => supabaseClient.from("class_attendance_records")
                            .select("session_id, student_id, status")
                            .in("session_id", sessionChunk)
                            .in("student_id", studentChunk), ["session_id", "student_id"]));
                    }
                }
                for (const record of records) {
                    const key = String(record.student_id);
                    const studentRecords = attendanceByStudent.get(key) || [];
                    studentRecords.push(record);
                    attendanceByStudent.set(key, studentRecords);
                }
            } catch (error) {
                if (!isMissingTableError(error)) throw error;
                attendanceAvailable = false;
                console.warn("Student attendance summaries are unavailable:", error.message);
            }

            const students = studentRows.map((student) => {
                const assignment = assignmentsByStudent.get(String(student.id));
                const reportSummary = reportsAvailable
                    ? reportsByStudent.get(String(student.id)) || { status: "none" }
                    : { status: "unavailable" };
                const attendanceSummary = attendanceAvailable
                    ? summarizeAttendance(attendanceByStudent.get(String(student.id)) || [])
                    : null;
                return {
                    id: student.id,
                    name: student.name || "Student",
                    email: student.email || "",
                    lastSignedIn: student.lastSignedIn || null,
                    studentId: assignment?.student_id || "",
                    form: assignment?.form || "",
                    stream: assignment?.stream || "",
                    placements: placementsByStudent.get(String(student.id)) || [],
                    classes: (classIdsByStudent.get(String(student.id)) || [])
                        .map((classId) => classesById.get(classId))
                        .filter(Boolean)
                        .map((classRow) => ({ id: classRow.id, name: classRow.name, subject: classRow.subject })),
                    reportSummary,
                    attendanceSummary
                };
            }).sort((left, right) => left.name.localeCompare(right.name));

            sendJson(res, 200, {
                success: true,
                students,
                attendanceWindow: { from, until, days: 30 },
                academicYears: placementOptions.academicYears,
                placementOptions: placementOptions,
                availability: {
                    assignments: assignmentsAvailable,
                    placements: structuredPlacementsAvailable,
                    reports: reportsAvailable,
                    attendance: attendanceAvailable
                }
            });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/staff") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (!["GET", "POST"].includes(req.method)) {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }
        (async () => {
            const supabaseClient = requireSupabase();
            const user = await getAuthenticatedUser(req);
            const payload = req.method === "POST" ? await readJsonBody(req) : {};
            const schoolId = String(
                (req.method === "GET" ? url.searchParams.get("schoolId") : payload.schoolId)
                || user.school_id || ""
            ).trim();
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);
            if (!isGlobalAdministratorUser(user)) await requireSchoolAdministratorMembership(user, schoolId);

            if (req.method === "POST") {
                const teacherId = String(payload.teacherId || "").trim();
                const subjectIds = payload.subjectIds;
                const classIds = payload.classIds;
                if (!isUuid(teacherId) || !Array.isArray(subjectIds) || !Array.isArray(classIds)
                    || subjectIds.length > 500 || classIds.length > 2000
                    || subjectIds.some((id) => !isUuid(String(id)))
                    || classIds.some((id) => !isUuid(String(id)))
                    || new Set(subjectIds.map(String)).size !== subjectIds.length
                    || new Set(classIds.map(String)).size !== classIds.length) {
                    throw httpError("Choose a teacher and provide valid, unique subject and class assignments.", 400);
                }
                const activeSubjects = subjectIds.length
                    ? await getPagedRows(() => supabaseClient.from("school_subjects")
                        .select("id")
                        .eq("school_id", schoolId)
                        .eq("active", true)
                        .in("id", subjectIds), ["id"])
                    : [];
                if (activeSubjects.length !== subjectIds.length) {
                    throw httpError("Choose only active subjects from this school's subject catalog.", 400);
                }
                const { error } = await supabaseClient.rpc("replace_school_teacher_assignments", {
                    p_school_id: schoolId,
                    p_teacher_id: teacherId,
                    p_subject_ids: subjectIds,
                    p_class_ids: classIds,
                    p_updated_by: user.id
                });
                if (error) throw error;
                sendJson(res, 200, { success: true });
                return;
            }

            const [teacherMemberships, classes, subjects] = await Promise.all([
                getPagedRows(() => supabaseClient.from("school_memberships")
                    .select("user_id")
                    .eq("school_id", schoolId)
                    .eq("role", "teacher")
                    .eq("status", "active"), ["user_id"]),
                getPagedRows(
                    () => supabaseClient.from("classes")
                        .select("id, name, subject")
                        .eq("school_id", schoolId),
                    ["name", "id"]
                ),
                getPagedRows(
                    () => supabaseClient.from("school_subjects")
                        .select("id, name, code, active")
                        .eq("school_id", schoolId),
                    ["name", "id"]
                )
            ]);

            const teacherIds = [...new Set(teacherMemberships.map((membership) => String(membership.user_id)))];
            const teacherRows = teacherIds.length
                ? await getPagedRows(() => supabaseClient.from("users")
                    .select("id, name")
                    .in("id", teacherIds), ["id"])
                : [];
            const classIds = (classes || []).map((classRow) => classRow.id);
            const [classMemberships, teacherSubjectRows] = await Promise.all([
                classIds.length
                    ? getPagedRows(() => supabaseClient.from("class_members")
                        .select("class_id, user_id")
                        .eq("role", "teacher")
                        .in("class_id", classIds), ["class_id", "user_id"])
                    : Promise.resolve([]),
                teacherIds.length
                    ? getPagedRows(() => supabaseClient.from("school_teacher_subjects")
                        .select("teacher_id, subject_id")
                        .eq("school_id", schoolId)
                        .in("teacher_id", teacherIds), ["teacher_id", "subject_id"])
                    : Promise.resolve([])
            ]);
            const teacherIdsByClass = new Map();
            for (const membership of classMemberships) {
                const key = String(membership.class_id);
                const assigned = teacherIdsByClass.get(key) || [];
                assigned.push(String(membership.user_id));
                teacherIdsByClass.set(key, assigned);
            }
            const teacherNames = new Map(teacherRows.map((teacher) => [
                String(teacher.id),
                teacher.name || "Teacher"
            ]));
            const accurateClassCounts = new Map();
            for (const membership of classMemberships) {
                const key = String(membership.user_id);
                accurateClassCounts.set(key, (accurateClassCounts.get(key) || 0) + 1);
            }
            const teachers = teacherRows.map((teacher) => ({
                id: teacher.id,
                name: teacher.name || "Teacher",
                class_count: accurateClassCounts.get(String(teacher.id)) || 0
            }));

            const requestedTeacherId = String(url.searchParams.get("teacherId") || "").trim();
            const selectedTeacher = teachers.find((teacher) => String(teacher.id) === requestedTeacherId)
                || teachers[0]
                || null;
            const selectedTeacherId = selectedTeacher ? String(selectedTeacher.id) : "";
            const activeSubjects = (subjects || []).filter((subject) => subject.active === true);
            const subjectById = new Map(activeSubjects.map((subject) => [String(subject.id), subject]));
            const teacherSubjects = teacherSubjectRows
                .filter((row) => String(row.teacher_id) === selectedTeacherId)
                .map((row) => subjectById.get(String(row.subject_id)))
                .filter(Boolean);
            const assignedTeacherClasses = new Set((teacherIdsByClass.size
                ? (classes || []).filter((classRow) =>
                    (teacherIdsByClass.get(String(classRow.id)) || []).includes(selectedTeacherId)
                )
                : []).map((classRow) => String(classRow.id)));

            let timetableEntries = [];
            if (selectedTeacherId) {
                const teacherScheduleRows = await getPagedRows(() => supabaseClient.from("class_schedule_period_teachers")
                    .select("schedule_period_id")
                    .eq("teacher_id", selectedTeacherId), ["schedule_period_id"]);
                const schedulePeriodIds = [...new Set(teacherScheduleRows.map((row) => String(row.schedule_period_id)))];
                const scheduleRows = schedulePeriodIds.length
                    ? await getPagedRows(() => supabaseClient.from("class_schedule_periods")
                        .select("id, timetable_id, class_id, teacher_id, time_period_id")
                        .eq("school_id", schoolId)
                        .in("id", schedulePeriodIds), ["time_period_id", "id"])
                    : [];
                const timetableIds = [...new Set(scheduleRows.map((row) => String(row.timetable_id)))];
                const [timetables, periods] = await Promise.all([
                    timetableIds.length
                        ? getPagedRows(() => supabaseClient.from("school_timetables")
                            .select("id, academic_year_id, status")
                            .eq("school_id", schoolId)
                            .in("status", ["draft", "published"])
                            .in("id", timetableIds), ["id"])
                        : Promise.resolve([]),
                    scheduleRows.length
                        ? getPagedRows(() => supabaseClient.from("school_timetable_periods")
                            .select("id, day_of_week, period_order, starts_at, ends_at, period_type")
                            .in("id", [...new Set(scheduleRows.map((row) => row.time_period_id))]), ["day_of_week", "period_order"])
                        : Promise.resolve([])
                ]);
                const activeTimetableIds = new Set(timetables.map((timetable) => String(timetable.id)));
                const visibleScheduleRows = scheduleRows.filter((row) => activeTimetableIds.has(String(row.timetable_id)));
                const yearIds = [...new Set(timetables.map((timetable) => String(timetable.academic_year_id)))];
                const yearRows = yearIds.length
                    ? await getPagedRows(() => supabaseClient.from("academic_years")
                        .select("id, name")
                        .in("id", yearIds), ["id"])
                    : [];
                const classNames = new Map((classes || []).map((classRow) => [
                    String(classRow.id),
                    classRow.name
                ]));
                const periodById = new Map(periods.map((period) => [String(period.id), period]));
                const timetableById = new Map(timetables.map((timetable) => [String(timetable.id), timetable]));
                const yearNames = new Map(yearRows.map((year) => [String(year.id), year.name]));
                timetableEntries = visibleScheduleRows.map((row) => {
                    const timetable = timetableById.get(String(row.timetable_id));
                    return {
                        ...row,
                        class_name: classNames.get(String(row.class_id)) || "Class",
                        teacher_name: teacherNames.get(String(row.teacher_id)) || selectedTeacher.name,
                        academic_year_name: yearNames.get(String(timetable?.academic_year_id)) || "Academic year",
                        timetable_status: timetable?.status || "",
                        period: periodById.get(String(row.time_period_id)) || null
                    };
                });
            }

            sendJson(res, 200, {
                success: true,
                teachers: teachers.map((teacher) => ({
                    ...teacher,
                    class_count: accurateClassCounts.get(String(teacher.id)) || 0
                })),
                selectedTeacher,
                subjects: activeSubjects,
                teacherSubjects,
                classes: classes || [],
                assignedClasses: (classes || []).filter((classRow) =>
                    assignedTeacherClasses.has(String(classRow.id))
                ),
                timetableEntries
            });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/academic/timetable") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (!["GET", "POST"].includes(req.method)) {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }
        (async () => {
            const supabaseClient = requireSupabase();
            const user = await getAuthenticatedUser(req);
            const payload = req.method === "POST" ? await readJsonBody(req) : {};
            const schoolId = String(
                (req.method === "GET" ? url.searchParams.get("schoolId") : payload.schoolId)
                || user.school_id || ""
            ).trim();
            if (!isUuid(schoolId)) throw httpError("A valid school is required.", 400);
            if (!isGlobalAdministratorUser(user)) await requireSchoolAdministratorMembership(user, schoolId);

            if (req.method === "GET") {
                const [
                    { data: academicYears, error: yearsError },
                    { data: classes, error: classesError },
                    { data: periods, error: periodsError },
                    { data: savedDaySettings, error: daySettingsError }
                ] = await Promise.all([
                    supabaseClient.from("academic_years")
                        .select("id, name, start_date, end_date, status")
                        .eq("school_id", schoolId)
                        .order("start_date", { ascending: false }),
                    supabaseClient.from("classes")
                        .select("id, name, subject, created_by")
                        .eq("school_id", schoolId)
                        .order("name", { ascending: true }),
                    supabaseClient.from("school_timetable_periods")
                        .select("id, label, day_of_week, period_order, starts_at, ends_at, active, period_type, is_current")
                        .eq("school_id", schoolId)
                        .order("day_of_week", { ascending: true })
                        .order("period_order", { ascending: true }),
                    supabaseClient.from("school_timetable_day_settings")
                        .select("day_of_week, is_school_day, starts_at, ends_at, period_mode, lesson_duration_minutes, periods_per_day")
                        .eq("school_id", schoolId)
                ]);
                if (yearsError) throw yearsError;
                if (classesError) throw classesError;
                if (periodsError) throw periodsError;
                if (daySettingsError) throw daySettingsError;

                const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
                const currentPeriods = (periods || []).filter((period) => period.is_current !== false);
                const savedDaySettingsByDay = new Map((savedDaySettings || []).map((item) => [
                    Number(item.day_of_week),
                    item
                ]));
                const daySettings = dayNames.map((name, dayOfWeek) => {
                    const saved = savedDaySettingsByDay.get(dayOfWeek);
                    const dayPeriods = currentPeriods.filter((period) => Number(period.day_of_week) === dayOfWeek);
                    const orderedPeriods = dayPeriods.slice().sort((left, right) =>
                        String(left.starts_at).localeCompare(String(right.starts_at))
                    );
                    return saved ? {
                        ...saved,
                        name
                    } : {
                        day_of_week: dayOfWeek,
                        name,
                        is_school_day: dayPeriods.length > 0 || (dayOfWeek >= 1 && dayOfWeek <= 5),
                        starts_at: orderedPeriods[0]?.starts_at || "08:00",
                        ends_at: orderedPeriods.length
                            ? orderedPeriods[orderedPeriods.length - 1].ends_at
                            : "15:00",
                        period_mode: dayPeriods.length ? "manual" : "duration",
                        lesson_duration_minutes: 30,
                        periods_per_day: Math.max(1, dayPeriods.filter((period) =>
                            period.period_type !== "break" && period.active
                        ).length)
                    };
                });

                const requestedYearId = String(url.searchParams.get("academicYearId") || "").trim();
                const academicYear = (academicYears || []).find((row) => String(row.id) === requestedYearId)
                    || (academicYears || []).find((row) => String(row.status || "").toLowerCase() === "active")
                    || (academicYears || [])[0]
                    || null;
                let timetable = null;
                let requirements = [];
                let entries = [];
                if (academicYear) {
                    const { data: timetables, error: timetableError } = await supabaseClient.from("school_timetables")
                        .select("id, status, academic_year_id, created_at, updated_at, published_at")
                        .eq("school_id", schoolId)
                        .eq("academic_year_id", academicYear.id)
                        .order("created_at", { ascending: false });
                    if (timetableError) throw timetableError;
                    timetable = (timetables || []).find((row) => row.status === "draft")
                        || (timetables || []).find((row) => row.status === "published")
                        || (timetables || [])[0]
                        || null;
                    const { data: requirementRows, error: requirementsError } = await supabaseClient.from("class_timetable_requirements")
                        .select("school_id, academic_year_id, class_id, periods_per_week, max_periods_per_day")
                        .eq("school_id", schoolId)
                        .eq("academic_year_id", academicYear.id)
                        .order("class_id", { ascending: true });
                    if (requirementsError) throw requirementsError;
                    requirements = requirementRows || [];
                    if (timetable) {
                        entries = await getPagedRows(() => supabaseClient.from("class_schedule_periods")
                            .select("id, class_id, teacher_id, time_period_id")
                            .eq("timetable_id", timetable.id), ["class_id", "id"]);
                    }
                }
                const classNames = new Map((classes || []).map((classRow) => [String(classRow.id), classRow.name]));
                const periodNames = new Map((periods || []).map((period) => [String(period.id), period]));
                const scheduleTeacherRows = entries.length
                    ? await getPagedRows(() => supabaseClient.from("class_schedule_period_teachers")
                        .select("schedule_period_id, teacher_id")
                        .in("schedule_period_id", entries.map((entry) => entry.id)), ["schedule_period_id", "teacher_id"])
                    : [];
                const scheduleTeacherIds = [...new Set([
                    ...scheduleTeacherRows.map((row) => String(row.teacher_id)),
                    ...entries.map((entry) => String(entry.teacher_id))
                ])];
                const scheduleTeacherUsers = scheduleTeacherIds.length
                    ? await getPagedRows(() => supabaseClient.from("users")
                        .select("id, name")
                        .in("id", scheduleTeacherIds), ["id"])
                    : [];
                const teacherNames = new Map(scheduleTeacherUsers.map((teacher) => [
                    String(teacher.id),
                    teacher.name || "Teacher"
                ]));
                const teacherIdsByEntry = new Map();
                for (const row of scheduleTeacherRows) {
                    const key = String(row.schedule_period_id);
                    const ids = teacherIdsByEntry.get(key) || [];
                    ids.push(String(row.teacher_id));
                    teacherIdsByEntry.set(key, ids);
                }
                sendJson(res, 200, {
                    success: true,
                    academicYears: academicYears || [],
                    academicYear,
                    classes: classes || [],
                    periods: periods || [],
                    daySettings,
                    timetable,
                    requirements: requirements.map((row) => ({
                        ...row,
                        class_name: classNames.get(String(row.class_id)) || "Class"
                    })),
                    entries: entries.map((row) => ({
                        ...row,
                        class_name: classNames.get(String(row.class_id)) || "Class",
                        teacher_ids: teacherIdsByEntry.get(String(row.id)) || [String(row.teacher_id)],
                        teacher_name: (teacherIdsByEntry.get(String(row.id)) || [String(row.teacher_id)])
                            .map((teacherId) => teacherNames.get(String(teacherId)) || "Teacher")
                            .join(", "),
                        period: periodNames.get(String(row.time_period_id)) || null
                    }))
                });
                return;
            }

            const action = String(payload.action || "");
            const academicYearId = String(payload.academicYearId || "").trim();
            if (["save-requirements", "generate", "publish"].includes(action)) {
                if (!isUuid(academicYearId)) throw httpError("Choose a valid academic year.", 400);
                const { data: academicYear, error: academicYearError } = await supabaseClient.from("academic_years")
                    .select("id, school_id")
                    .eq("id", academicYearId)
                    .eq("school_id", schoolId)
                    .maybeSingle();
                if (academicYearError) throw academicYearError;
                if (!academicYear) throw httpError("Academic year not found for this school.", 404);
            }

            if (action === "save-day-configuration") {
                if (!Array.isArray(payload.days) || payload.days.length !== 7
                    || !Array.isArray(payload.periods) || payload.periods.length > 200) {
                    throw httpError("Provide settings for all seven days and no more than 200 timetable blocks.", 400);
                }
                const validTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
                const daysByNumber = new Map();
                const normalizedDays = payload.days.map((day) => {
                    const dayOfWeek = Number(day?.dayOfWeek);
                    const isSchoolDay = day?.isSchoolDay === true;
                    const startsAt = String(day?.startsAt || "");
                    const endsAt = String(day?.endsAt || "");
                    const periodMode = String(day?.periodMode || "");
                    const lessonDurationMinutes = Number(day?.lessonDurationMinutes);
                    const periodsPerDay = Number(day?.periodsPerDay);
                    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6
                        || daysByNumber.has(dayOfWeek)
                        || !validTime(startsAt) || !validTime(endsAt) || endsAt <= startsAt
                        || periodMode !== "duration"
                        || !Number.isInteger(lessonDurationMinutes) || lessonDurationMinutes < 5 || lessonDurationMinutes > 240
                        || !Number.isInteger(periodsPerDay) || periodsPerDay < 1 || periodsPerDay > 40) {
                        throw httpError("Each day needs valid hours and the school-wide period length.", 400);
                    }
                    const normalized = {
                        dayOfWeek,
                        isSchoolDay,
                        startsAt,
                        endsAt,
                        periodMode,
                        lessonDurationMinutes,
                        periodsPerDay
                    };
                    daysByNumber.set(dayOfWeek, normalized);
                    return normalized;
                });
                if (daysByNumber.size !== 7) {
                    throw httpError("Settings must include each day of the week exactly once.", 400);
                }
                const periodLengths = new Set(normalizedDays.map((day) => day.lessonDurationMinutes));
                if (periodLengths.size !== 1) {
                    throw httpError("Use the same period length for every school day.", 400);
                }
                const periodLength = normalizedDays[0].lessonDurationMinutes;
                const minutesFromTime = (value) => {
                    const [hours, minutes] = value.split(":").map(Number);
                    return hours * 60 + minutes;
                };
                const normalizedBlocks = payload.periods.map((block) => {
                    const dayOfWeek = Number(block?.dayOfWeek);
                    const periodOrder = Number(block?.periodOrder);
                    const label = String(block?.label || "").trim();
                    const startsAt = String(block?.startsAt || "");
                    const endsAt = String(block?.endsAt || "");
                    const periodType = String(block?.periodType || "lesson");
                    const day = daysByNumber.get(dayOfWeek);
                    if (!day || !day.isSchoolDay || !label || label.length > 80
                        || !Number.isInteger(periodOrder) || periodOrder < 1 || periodOrder > 40
                        || !validTime(startsAt) || !validTime(endsAt) || endsAt <= startsAt
                        || !["lesson", "break", "activity"].includes(periodType)
                        || startsAt < day.startsAt || endsAt > day.endsAt) {
                        throw httpError("Each period, break, or activity must fit within an open school day.", 400);
                    }
                    const startsAtMinutes = minutesFromTime(startsAt);
                    const endsAtMinutes = minutesFromTime(endsAt);
                    const dayStartMinutes = minutesFromTime(day.startsAt);
                    if (endsAtMinutes - startsAtMinutes !== periodLength
                        || (startsAtMinutes - dayStartMinutes) % periodLength !== 0) {
                        throw httpError("Every timetable slot must match the school-wide period length and align with the school-day start.", 400);
                    }
                    return {
                        dayOfWeek,
                        periodOrder,
                        label,
                        startsAt,
                        endsAt,
                        periodType,
                        active: periodType === "lesson" && block.active !== false
                    };
                });
                const orders = new Set();
                const blocksByDay = new Map();
                for (const block of normalizedBlocks) {
                    const orderKey = `${block.dayOfWeek}:${block.periodOrder}`;
                    if (orders.has(orderKey)) {
                        throw httpError("Each timetable block on the same day needs a unique order number.", 409);
                    }
                    orders.add(orderKey);
                    const dayBlocks = blocksByDay.get(block.dayOfWeek) || [];
                    if (dayBlocks.some((other) => block.startsAt < other.endsAt && block.endsAt > other.startsAt)) {
                        throw httpError("Periods, breaks, and activities on the same day cannot overlap.", 409);
                    }
                    dayBlocks.push(block);
                    blocksByDay.set(block.dayOfWeek, dayBlocks);
                }
                for (const day of normalizedDays.filter((item) => item.isSchoolDay)) {
                    const start = minutesFromTime(day.startsAt);
                    const end = minutesFromTime(day.endsAt);
                    const expectedCount = Math.floor((end - start) / periodLength);
                    const dayBlocks = (blocksByDay.get(day.dayOfWeek) || [])
                        .slice()
                        .sort((left, right) => left.periodOrder - right.periodOrder);
                    if (expectedCount < 1 || expectedCount > 40 || dayBlocks.length !== expectedCount
                        || dayBlocks.some((block, index) => block.periodOrder !== index + 1
                            || minutesFromTime(block.startsAt) !== start + index * periodLength
                            || minutesFromTime(block.endsAt) !== start + (index + 1) * periodLength)) {
                        throw httpError("Every open school day must contain one aligned timetable slot for each complete period.", 400);
                    }
                }
                const { error: replaceError } = await supabaseClient.rpc("replace_school_timetable_configuration", {
                    p_school_id: schoolId,
                    p_day_settings: normalizedDays,
                    p_periods: normalizedBlocks,
                    p_updated_by: user.id
                });
                if (replaceError) throw replaceError;
                sendJson(res, 200, { success: true });
                return;
            }

            if (action === "save-periods") {
                if (!Array.isArray(payload.periods) || payload.periods.length > 200) {
                    throw httpError("Provide up to 200 timetable periods.", 400);
                }
                const { data: existingPeriods, error: existingError } = await supabaseClient.from("school_timetable_periods")
                    .select("id, label, day_of_week, period_order, starts_at, ends_at, active, period_type, is_current")
                    .eq("school_id", schoolId);
                if (existingError) throw existingError;
                const existingById = new Map((existingPeriods || []).map((period) => [String(period.id), period]));
                const normalizedPeriods = payload.periods.map((period) => {
                    if (!period || typeof period !== "object" || Array.isArray(period)) {
                        throw httpError("Each timetable period must contain a label, weekday, order, and time range.", 400);
                    }
                    const id = period.id ? String(period.id).trim() : crypto.randomUUID();
                    const label = String(period.label || "").trim();
                    const dayOfWeek = Number(period.dayOfWeek);
                    const periodOrder = Number(period.periodOrder);
                    const startsAt = String(period.startsAt || "").trim();
                    const endsAt = String(period.endsAt || "").trim();
                    const periodType = String(period.periodType || existingById.get(id)?.period_type || "lesson");
                    if (period.id && (!existingById.has(id) || existingById.get(id).is_current === false)) {
                        throw httpError("A timetable period does not belong to the current school schedule.", 400);
                    }
                    if (!label || label.length > 80 || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6
                        || !Number.isInteger(periodOrder) || periodOrder < 1 || periodOrder > 40
                        || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(startsAt)
                        || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(endsAt)
                        || endsAt <= startsAt || !["lesson", "break", "activity"].includes(periodType)) {
                        throw httpError("Enter a label, valid weekday and order, and an end time after the start time for every period.", 400);
                    }
                    const prior = existingById.get(id);
                    return {
                        id,
                        school_id: schoolId,
                        label,
                        day_of_week: dayOfWeek,
                        period_order: periodOrder,
                        starts_at: startsAt,
                        ends_at: endsAt,
                        active: periodType === "lesson" && period.active !== false,
                        period_type: periodType,
                        is_current: true,
                        created_by: prior?.created_by || user.id,
                        prior
                    };
                });
                const candidatePeriods = new Map((existingPeriods || [])
                    .filter((period) => period.is_current !== false)
                    .map((period) => [String(period.id), period]));
                for (const period of normalizedPeriods) candidatePeriods.set(period.id, period);
                const periodOrders = new Set();
                for (const period of candidatePeriods.values()) {
                    const orderKey = `${period.day_of_week}:${period.period_order}`;
                    if (periodOrders.has(orderKey)) {
                        throw httpError("Each period on the same day needs a unique order number.", 409);
                    }
                    periodOrders.add(orderKey);
                }
                const dailyPeriods = new Map();
                for (const period of candidatePeriods.values()) {
                    if (!period.is_current || (!period.active && period.period_type !== "break")) continue;
                    const day = Number(period.day_of_week);
                    const dayPeriods = dailyPeriods.get(day) || [];
                    const start = String(period.starts_at).slice(0, 5);
                    const end = String(period.ends_at).slice(0, 5);
                    if (dayPeriods.some((other) => start < other.end && end > other.start)) {
                        throw httpError("Active timetable periods on the same day cannot overlap.", 409);
                    }
                    dayPeriods.push({ start, end });
                    dailyPeriods.set(day, dayPeriods);
                }
                const changedReferencedPeriods = normalizedPeriods.filter((period) => period.prior && (
                    period.day_of_week !== Number(period.prior.day_of_week)
                    || period.period_order !== Number(period.prior.period_order)
                    || period.starts_at !== String(period.prior.starts_at).slice(0, 5)
                    || period.ends_at !== String(period.prior.ends_at).slice(0, 5)
                    || period.period_type !== String(period.prior.period_type || "lesson")
                ));
                const deactivatedPeriods = normalizedPeriods.filter((period) =>
                    period.prior?.active && !period.active
                );
                const protectedPeriodIds = [...new Set([
                    ...changedReferencedPeriods.map((period) => period.id),
                    ...deactivatedPeriods.map((period) => period.id)
                ])];
                if (protectedPeriodIds.length) {
                    const usedRows = await getPagedRows(() => supabaseClient.from("class_schedule_periods")
                        .select("time_period_id, timetable_id")
                        .eq("school_id", schoolId)
                        .in("time_period_id", protectedPeriodIds), ["timetable_id", "time_period_id"]);
                    const usedPeriodIds = new Set((usedRows || []).map((row) => String(row.time_period_id)));
                    if (changedReferencedPeriods.some((period) => usedPeriodIds.has(String(period.id)))) {
                        throw httpError("A time period used by a timetable cannot be moved or resized. Add a new period instead.", 409);
                    }
                    const deactivatedPeriodIds = deactivatedPeriods
                        .map((period) => period.id)
                        .filter((id) => usedPeriodIds.has(String(id)));
                    const timetableIds = [...new Set((usedRows || [])
                        .filter((row) => deactivatedPeriodIds.includes(String(row.time_period_id)))
                        .map((row) => String(row.timetable_id)))];
                    const usedTimetables = timetableIds.length
                        ? await getPagedRows(() => supabaseClient.from("school_timetables")
                            .select("id, status")
                            .in("id", timetableIds)
                            .in("status", ["published", "archived"]), ["id"])
                        : [];
                    if (usedTimetables.length) {
                        throw httpError("A period used by a published or archived timetable cannot be deactivated.", 409);
                    }
                }
                const rows = normalizedPeriods.map(({ prior, ...period }) => period);
                if (rows.length) {
                    const { error } = await supabaseClient.from("school_timetable_periods")
                        .upsert(rows, { onConflict: "id" });
                    if (error) throw error;
                }
                sendJson(res, 200, { success: true });
                return;
            }

            if (action === "save-requirements") {
                if (!Array.isArray(payload.requirements) || payload.requirements.length > 1000) {
                    throw httpError("Provide timetable requirements for the classes you want to schedule.", 400);
                }
                const { data: classRows, error: classesError } = await supabaseClient.from("classes")
                    .select("id, created_by")
                    .eq("school_id", schoolId);
                if (classesError) throw classesError;
                const classById = new Map((classRows || []).map((row) => [String(row.id), row]));
                const requested = new Map();
                const seenClasses = new Set();
                for (const item of payload.requirements) {
                    const classId = String(item?.classId || "").trim();
                    const periodsPerWeek = Number(item?.periodsPerWeek);
                    const maxPeriodsPerDay = Number(item?.maxPeriodsPerDay ?? 3);
                    if (!isUuid(classId) || !classById.has(classId)
                        || !Number.isInteger(periodsPerWeek) || periodsPerWeek < 0 || periodsPerWeek > 40
                        || !Number.isInteger(maxPeriodsPerDay) || maxPeriodsPerDay < 1 || maxPeriodsPerDay > 40
                        || seenClasses.has(classId)) {
                        throw httpError("Each class needs 0 to 40 periods per week and a daily maximum from 1 to 40.", 400);
                    }
                    seenClasses.add(classId);
                    if (periodsPerWeek === 0) continue;
                    requested.set(classId, {
                        class_id: classId,
                        periods_per_week: periodsPerWeek,
                        max_periods_per_day: maxPeriodsPerDay
                    });
                }
                const rows = [...requested.values()].map((item) => ({
                    school_id: schoolId,
                    academic_year_id: academicYearId,
                    ...item,
                    updated_by: user.id,
                    updated_at: new Date().toISOString()
                }));
                if (rows.length) {
                    const { error } = await supabaseClient.from("class_timetable_requirements")
                        .upsert(rows, { onConflict: "academic_year_id,class_id" });
                    if (error) throw error;
                }
                const { data: existingRequirements, error: existingRequirementsError } = await supabaseClient.from("class_timetable_requirements")
                    .select("class_id")
                    .eq("school_id", schoolId)
                    .eq("academic_year_id", academicYearId);
                if (existingRequirementsError) throw existingRequirementsError;
                const removedClassIds = (existingRequirements || [])
                    .map((row) => row.class_id)
                    .filter((classId) => !requested.has(String(classId)));
                if (removedClassIds.length) {
                    const { error } = await supabaseClient.from("class_timetable_requirements")
                        .delete()
                        .eq("school_id", schoolId)
                        .eq("academic_year_id", academicYearId)
                        .in("class_id", removedClassIds);
                    if (error) throw error;
                }
                sendJson(res, 200, { success: true });
                return;
            }

            if (action === "generate") {
                const [{ data: savedRequirements, error: requirementsError }, { data: periods, error: periodsError }] = await Promise.all([
                    supabaseClient.from("class_timetable_requirements")
                        .select("class_id, periods_per_week, max_periods_per_day")
                        .eq("school_id", schoolId)
                        .eq("academic_year_id", academicYearId),
                    supabaseClient.from("school_timetable_periods")
                        .select("id, day_of_week, period_order, starts_at, ends_at, active, period_type, is_current")
                        .eq("school_id", schoolId)
                        .eq("active", true)
                        .eq("period_type", "lesson")
                        .eq("is_current", true)
                ]);
                if (requirementsError) throw requirementsError;
                if (periodsError) throw periodsError;
                if (!(savedRequirements || []).length) throw httpError("Save at least one class requirement before generating a timetable.", 400);
                const requirements = getScheduledTimetableRequirements(savedRequirements);
                if (!requirements.length) {
                    throw httpError("Set periods per week for at least one class before generating a timetable.", 400);
                }
                if (!(periods || []).length) throw httpError("Add active timetable periods before generating a timetable.", 400);
                const classIds = [...new Set(requirements.map((row) => String(row.class_id)))];
                const [
                    { data: classes, error: classesError },
                    { data: rosters, error: rostersError },
                    teacherMemberships,
                    activeTeacherMemberships
                ] = await Promise.all([
                    supabaseClient.from("classes")
                        .select("id, school_id, name")
                        .eq("school_id", schoolId)
                        .in("id", classIds),
                    getPagedRows(() => supabaseClient.from("class_members")
                        .select("class_id, user_id")
                        .in("class_id", classIds)
                        .eq("role", "student"), ["class_id", "user_id"])
                        .then((rows) => ({ data: rows, error: null })),
                    getPagedRows(() => supabaseClient.from("class_members")
                        .select("class_id, user_id")
                        .in("class_id", classIds)
                        .eq("role", "teacher"), ["class_id", "user_id"]),
                    getPagedRows(() => supabaseClient.from("school_memberships")
                        .select("user_id")
                        .eq("school_id", schoolId)
                        .eq("role", "teacher")
                        .eq("status", "active"), ["user_id"])
                ]);
                if (classesError) throw classesError;
                if (rostersError) throw rostersError;
                const validClassIds = new Set((classes || []).map((row) => String(row.id)));
                if (requirements.some((row) => !validClassIds.has(String(row.class_id)))) {
                    throw httpError("A timetable requirement refers to a class outside this school.", 409);
                }
                const activeTeacherIds = new Set(activeTeacherMemberships.map((membership) => String(membership.user_id)));
                const teacherIdsByClass = new Map();
                for (const membership of teacherMemberships) {
                    const teacherId = String(membership.user_id);
                    if (!activeTeacherIds.has(teacherId)) continue;
                    const key = String(membership.class_id);
                    const assigned = teacherIdsByClass.get(key) || [];
                    assigned.push(teacherId);
                    teacherIdsByClass.set(key, assigned);
                }
                for (const requirement of requirements) {
                    requirement.teacher_ids = [...new Set(
                        (teacherIdsByClass.get(String(requirement.class_id)) || []).map(String)
                    )].sort();
                    if (!requirement.teacher_ids.length) {
                        const className = classes.find((classRow) =>
                            String(classRow.id) === String(requirement.class_id)
                        )?.name || "This class";
                        throw httpError(`Assign at least one active teacher to ${className} in Settings > Staff before generating a timetable.`, 409);
                    }
                }
                const studentsByClass = new Map();
                for (const membership of rosters || []) {
                    const key = String(membership.class_id);
                    if (!studentsByClass.has(key)) studentsByClass.set(key, new Set());
                    studentsByClass.get(key).add(String(membership.user_id));
                }
                const teacherLoad = new Map();
                const studentLoad = new Map();
                const availablePeriodsByDay = new Map();
                for (const period of periods) {
                    const day = Number(period.day_of_week);
                    availablePeriodsByDay.set(day, (availablePeriodsByDay.get(day) || 0) + 1);
                }
                for (const requirement of requirements) {
                    const dailyMaximum = Number(requirement.max_periods_per_day || 3);
                    const weeklyCapacity = [...availablePeriodsByDay.values()]
                        .reduce((capacity, count) => capacity + Math.min(count, dailyMaximum), 0);
                    if (Number(requirement.periods_per_week) > weeklyCapacity) {
                        const className = classes.find((classRow) =>
                            String(classRow.id) === String(requirement.class_id)
                        )?.name || "This class";
                        throw httpError(
                            `${className} needs ${requirement.periods_per_week} periods per week, but its daily limit of ${dailyMaximum} allows at most ${weeklyCapacity} across the ${availablePeriodsByDay.size} days with lesson periods. Increase its daily limit or open more days with active lesson periods.`,
                            409
                        );
                    }
                    for (const teacherId of requirement.teacher_ids) {
                        teacherLoad.set(teacherId, (teacherLoad.get(teacherId) || 0) + Number(requirement.periods_per_week));
                    }
                    for (const studentId of studentsByClass.get(String(requirement.class_id)) || []) {
                        studentLoad.set(studentId, (studentLoad.get(studentId) || 0) + Number(requirement.periods_per_week));
                    }
                }
                if ([...teacherLoad.values()].some((count) => count > periods.length)
                    || [...studentLoad.values()].some((count) => count > periods.length)) {
                    throw httpError("A teacher or student has more weekly class periods than the school timetable can hold.", 409);
                }
                const periodsByDay = new Map();
                for (const period of periods) {
                    const day = Number(period.day_of_week);
                    const dayPeriods = periodsByDay.get(day) || [];
                    dayPeriods.push(period);
                    periodsByDay.set(day, dayPeriods);
                }
                const contiguousRuns = [];
                for (const dayPeriods of periodsByDay.values()) {
                    dayPeriods.sort((left, right) => Number(left.period_order) - Number(right.period_order));
                    let run = [];
                    for (const period of dayPeriods) {
                        const previous = run[run.length - 1];
                        const contiguous = previous
                            && Number(period.period_order) === Number(previous.period_order) + 1
                            && String(previous.ends_at).slice(0, 5) === String(period.starts_at).slice(0, 5);
                        if (!contiguous && run.length) {
                            contiguousRuns.push(run);
                            run = [];
                        }
                        run.push(period);
                    }
                    if (run.length) contiguousRuns.push(run);
                }
                const windowsByLength = new Map();
                for (const requirement of requirements) {
                    const dailyMaximum = Number(requirement.max_periods_per_day || 3);
                    let remaining = Number(requirement.periods_per_week);
                    while (remaining > 0) {
                        const length = Math.min(dailyMaximum, remaining);
                        if (!windowsByLength.has(length)) {
                            const windows = contiguousRuns.flatMap((run) =>
                                Array.from({ length: Math.max(0, run.length - length + 1) }, (_, index) =>
                                    run.slice(index, index + length)
                                )
                            );
                            for (let index = windows.length - 1; index > 0; index -= 1) {
                                const swapIndex = crypto.randomInt(index + 1);
                                [windows[index], windows[swapIndex]] = [windows[swapIndex], windows[index]];
                            }
                            windowsByLength.set(length, windows);
                        }
                        if (!windowsByLength.get(length).length) {
                            throw httpError(`No consecutive run of ${length} lesson periods is available. Adjust the daily maximum or school schedule.`, 409);
                        }
                        remaining -= length;
                    }
                }
                const units = [...requirements]
                    .sort((left, right) =>
                        Math.max(...right.teacher_ids.map((teacherId) => teacherLoad.get(teacherId) || 0))
                        - Math.max(...left.teacher_ids.map((teacherId) => teacherLoad.get(teacherId) || 0))
                        || (studentsByClass.get(String(right.class_id))?.size || 0)
                        - (studentsByClass.get(String(left.class_id))?.size || 0)
                    )
                    .flatMap((requirement) => {
                        const unitsForClass = [];
                        let remaining = Number(requirement.periods_per_week);
                        const maxPeriodsPerDay = Number(requirement.max_periods_per_day || 3);
                        while (remaining > 0) {
                            const periodCount = Math.min(maxPeriodsPerDay, remaining);
                            unitsForClass.push({
                                class_id: requirement.class_id,
                                teacher_ids: requirement.teacher_ids,
                                max_periods_per_day: maxPeriodsPerDay,
                                period_count: periodCount
                            });
                            remaining -= periodCount;
                        }
                        return unitsForClass;
                    })
                    .sort((left, right) => right.period_count - left.period_count);
                const allocatedUnits = new Array(units.length);
                const occupantsByPeriod = new Map();
                const periodsPerClassAndDay = new Map();
                const candidateIndexes = new Array(units.length).fill(0);
                let unitIndex = 0;
                let searchNodes = 0;
                while (unitIndex >= 0 && unitIndex < units.length && searchNodes < 100000) {
                    const unit = units[unitIndex];
                    const candidates = windowsByLength.get(unit.period_count) || [];
                    let placed = false;
                    while (candidateIndexes[unitIndex] < candidates.length && searchNodes < 100000) {
                        const window = candidates[candidateIndexes[unitIndex]++];
                        searchNodes += 1;
                        const dayOfWeek = Number(window[0].day_of_week);
                        const classDayKey = `${unit.class_id}:${dayOfWeek}`;
                        if ((periodsPerClassAndDay.get(classDayKey) || 0) + window.length > unit.max_periods_per_day) continue;
                        const assignmentStudents = studentsByClass.get(String(unit.class_id)) || new Set();
                        const hasConflict = window.some((period) =>
                            (occupantsByPeriod.get(String(period.id)) || []).some((other) => {
                                if (String(other.class_id) === String(unit.class_id)
                                    || other.teacher_ids.some((teacherId) => unit.teacher_ids.includes(teacherId))) return true;
                                const otherStudents = studentsByClass.get(String(other.class_id)) || new Set();
                                for (const studentId of assignmentStudents) if (otherStudents.has(studentId)) return true;
                                return false;
                            })
                        );
                        if (hasConflict) continue;
                        const entriesForUnit = window.map((period) => ({
                            class_id: unit.class_id,
                            teacher_id: unit.teacher_ids[0],
                            teacher_ids: unit.teacher_ids,
                            time_period_id: period.id,
                            day_of_week: dayOfWeek
                        }));
                        allocatedUnits[unitIndex] = { classDayKey, entries: entriesForUnit };
                        for (const entry of entriesForUnit) {
                            const periodOccupants = occupantsByPeriod.get(String(entry.time_period_id)) || [];
                            periodOccupants.push(entry);
                            occupantsByPeriod.set(String(entry.time_period_id), periodOccupants);
                        }
                        periodsPerClassAndDay.set(classDayKey, (periodsPerClassAndDay.get(classDayKey) || 0) + window.length);
                        unitIndex += 1;
                        if (unitIndex < units.length) candidateIndexes[unitIndex] = 0;
                        placed = true;
                        break;
                    }
                    if (!placed) {
                        candidateIndexes[unitIndex] = 0;
                        unitIndex -= 1;
                        if (unitIndex >= 0) {
                            const previous = allocatedUnits[unitIndex];
                            for (const entry of previous.entries) {
                                const periodOccupants = occupantsByPeriod.get(String(entry.time_period_id)) || [];
                                occupantsByPeriod.set(String(entry.time_period_id), periodOccupants.filter((occupant) => occupant !== entry));
                            }
                            periodsPerClassAndDay.set(
                                previous.classDayKey,
                                periodsPerClassAndDay.get(previous.classDayKey) - previous.entries.length
                            );
                            allocatedUnits[unitIndex] = undefined;
                        }
                    }
                }
                if (unitIndex !== units.length) {
                    throw httpError("Could not generate a conflict-free timetable. Add more available periods or reduce weekly class requirements.", 409);
                }
                const allocated = allocatedUnits.flatMap((unit) => unit.entries);
                let { data: timetable, error: timetableError } = await supabaseClient.from("school_timetables")
                    .select("id, status")
                    .eq("school_id", schoolId)
                    .eq("academic_year_id", academicYearId)
                    .eq("status", "draft")
                    .maybeSingle();
                if (timetableError) throw timetableError;
                if (!timetable) {
                    const created = await supabaseClient.from("school_timetables")
                        .insert({ school_id: schoolId, academic_year_id: academicYearId, created_by: user.id })
                        .select("id, status")
                        .single();
                    timetable = created.data;
                    timetableError = created.error;
                    if (timetableError?.code === "23505") {
                        const retry = await supabaseClient.from("school_timetables")
                            .select("id, status")
                            .eq("school_id", schoolId)
                            .eq("academic_year_id", academicYearId)
                            .eq("status", "draft")
                            .maybeSingle();
                        timetable = retry.data;
                        timetableError = retry.error;
                    }
                    if (timetableError) throw timetableError;
                }
                const { error: replaceError } = await supabaseClient.rpc("replace_school_timetable_draft", {
                    p_timetable_id: timetable.id,
                    p_entries: allocated.map((entry) => ({
                        classId: entry.class_id,
                        teacherId: entry.teacher_id,
                        teacherIds: entry.teacher_ids,
                        timePeriodId: entry.time_period_id
                    })),
                    p_created_by: user.id
                });
                if (replaceError) throw replaceError;
                sendJson(res, 200, { success: true, timetableId: timetable.id, entryCount: allocated.length });
                return;
            }

            if (action === "move-class-block") {
                const timetableId = String(payload.timetableId || "").trim();
                const targetPeriodId = String(payload.targetPeriodId || "").trim();
                const entryIds = payload.entryIds;
                if (!isUuid(timetableId) || !isUuid(targetPeriodId)
                    || !Array.isArray(entryIds) || entryIds.length < 1 || entryIds.length > 40
                    || entryIds.some((id) => !isUuid(String(id)))
                    || new Set(entryIds.map(String)).size !== entryIds.length) {
                    throw httpError("Choose a valid class block and target period.", 400);
                }
                const { data: timetable, error: timetableError } = await supabaseClient.from("school_timetables")
                    .select("id, status")
                    .eq("id", timetableId)
                    .eq("school_id", schoolId)
                    .eq("academic_year_id", academicYearId)
                    .maybeSingle();
                if (timetableError) throw timetableError;
                if (timetable?.status !== "draft") throw httpError("Only draft timetable entries can be edited.", 409);
                const { error } = await supabaseClient.rpc("move_school_timetable_class_block", {
                    p_timetable_id: timetableId,
                    p_entry_ids: entryIds,
                    p_target_period_id: targetPeriodId
                });
                if (error) throw error;
                sendJson(res, 200, { success: true });
                return;
            }

            if (action === "publish") {
                const { data: timetable, error: timetableError } = await supabaseClient.from("school_timetables")
                    .select("id, status")
                    .eq("school_id", schoolId)
                    .eq("academic_year_id", academicYearId)
                    .eq("status", "draft")
                    .maybeSingle();
                if (timetableError) throw timetableError;
                if (!timetable) throw httpError("Generate a draft timetable before publishing.", 409);
                const [savedRequirements, entries] = await Promise.all([
                    getPagedRows(() => supabaseClient.from("class_timetable_requirements")
                        .select("class_id, periods_per_week, max_periods_per_day")
                        .eq("school_id", schoolId)
                        .eq("academic_year_id", academicYearId), ["class_id"]),
                    getPagedRows(() => supabaseClient.from("class_schedule_periods")
                        .select("id, class_id, teacher_id, time_period_id")
                        .eq("timetable_id", timetable.id), ["id"])
                ]);
                const requirements = getScheduledTimetableRequirements(savedRequirements);
                const classIds = [...new Set([
                    ...(requirements || []).map((row) => String(row.class_id)),
                    ...(entries || []).map((entry) => String(entry.class_id))
                ])];
                const [teacherSnapshots, classTeacherMemberships, activeTeacherMemberships] = await Promise.all([
                    entries.length
                        ? getPagedRows(() => supabaseClient.from("class_schedule_period_teachers")
                            .select("schedule_period_id, teacher_id")
                            .in("schedule_period_id", entries.map((entry) => entry.id)), ["schedule_period_id", "teacher_id"])
                        : Promise.resolve([]),
                    classIds.length
                        ? getPagedRows(() => supabaseClient.from("class_members")
                            .select("class_id, user_id")
                            .in("class_id", classIds)
                            .eq("role", "teacher"), ["class_id", "user_id"])
                        : Promise.resolve([]),
                    getPagedRows(() => supabaseClient.from("school_memberships")
                        .select("user_id")
                        .eq("school_id", schoolId)
                        .eq("role", "teacher")
                        .eq("status", "active"), ["user_id"])
                ]);
                const activeTeacherIds = new Set(activeTeacherMemberships.map((membership) => String(membership.user_id)));
                const teacherIdsByClass = new Map();
                for (const membership of classTeacherMemberships) {
                    const teacherId = String(membership.user_id);
                    if (!activeTeacherIds.has(teacherId)) continue;
                    const classId = String(membership.class_id);
                    const assigned = teacherIdsByClass.get(classId) || [];
                    assigned.push(teacherId);
                    teacherIdsByClass.set(classId, assigned);
                }
                const currentTeacherIdsByClass = new Map([...teacherIdsByClass].map(([classId, teacherIds]) =>
                    [classId, [...new Set(teacherIds)].sort()]
                ));
                const teacherIdsByEntry = new Map();
                for (const snapshot of teacherSnapshots) {
                    const key = String(snapshot.schedule_period_id);
                    const assigned = teacherIdsByEntry.get(key) || [];
                    assigned.push(String(snapshot.teacher_id));
                    teacherIdsByEntry.set(key, assigned);
                }
                const expectedByClass = new Map((requirements || []).map((row) => {
                    const teacherIds = currentTeacherIdsByClass.get(String(row.class_id)) || [];
                    if (!teacherIds.length) {
                        throw httpError("Assign at least one active teacher to every scheduled class in Settings > Staff before publishing.", 409);
                    }
                    return [String(row.class_id), {
                    count: Number(row.periods_per_week),
                    teacherIds,
                    maxPeriodsPerDay: Number(row.max_periods_per_day || 3)
                    }];
                }));
                const actualByClass = new Map();
                for (const entry of entries || []) {
                    const key = String(entry.class_id);
                    actualByClass.set(key, (actualByClass.get(key) || 0) + 1);
                    entry.teacher_ids = [...new Set(
                        (teacherIdsByEntry.get(String(entry.id)) || [String(entry.teacher_id)]).map(String)
                    )].sort();
                    const expected = expectedByClass.get(key);
                    if (!expected || expected.teacherIds.length !== entry.teacher_ids.length
                        || expected.teacherIds.some((teacherId, index) => teacherId !== entry.teacher_ids[index])) {
                        throw httpError("Staff assignments changed since this draft was generated. Generate the draft again before publishing.", 409);
                    }
                }
                if (!expectedByClass.size
                    || [...expectedByClass].some(([classId, requirement]) =>
                        (actualByClass.get(classId) || 0) !== requirement.count)
                    || [...actualByClass.keys()].some((classId) => !expectedByClass.has(classId))) {
                    throw httpError("The draft does not match the saved weekly class requirements. Generate it again before publishing.", 409);
                }
                const usedPeriodIds = [...new Set((entries || []).map((entry) => String(entry.time_period_id)))];
                const activePeriodRows = usedPeriodIds.length
                    ? await getPagedRows(() => supabaseClient.from("school_timetable_periods")
                        .select("id, day_of_week, period_type, is_current")
                        .eq("school_id", schoolId)
                        .eq("active", true)
                        .eq("period_type", "lesson")
                        .eq("is_current", true)
                        .in("id", usedPeriodIds), ["id"])
                    : [];
                if (activePeriodRows.length !== usedPeriodIds.length) {
                    throw httpError("The draft contains an outdated or inactive period. Generate it again before publishing.", 409);
                }
                const activePeriodsById = new Map(activePeriodRows.map((period) => [String(period.id), period]));
                const dailyCounts = new Map();
                for (const entry of entries || []) {
                    const period = activePeriodsById.get(String(entry.time_period_id));
                    const key = `${entry.class_id}:${period.day_of_week}`;
                    const count = (dailyCounts.get(key) || 0) + 1;
                    dailyCounts.set(key, count);
                    if (count > expectedByClass.get(String(entry.class_id)).maxPeriodsPerDay) {
                        throw httpError("A class exceeds its saved maximum periods per day. Adjust the draft before publishing.", 409);
                    }
                }
                const studentMemberships = classIds.length
                    ? await getPagedRows(() => supabaseClient.from("class_members")
                        .select("class_id, user_id")
                        .in("class_id", classIds)
                        .eq("role", "student"), ["class_id", "user_id"])
                    : [];
                const studentsByClass = new Map();
                for (const membership of studentMemberships) {
                    const classKey = String(membership.class_id);
                    if (!studentsByClass.has(classKey)) studentsByClass.set(classKey, new Set());
                    studentsByClass.get(classKey).add(String(membership.user_id));
                }
                const occupied = new Map();
                for (const entry of entries || []) {
                    const periodKey = String(entry.time_period_id);
                    const samePeriod = occupied.get(periodKey) || [];
                    const entryStudents = studentsByClass.get(String(entry.class_id)) || new Set();
                    const conflict = samePeriod.some((other) => {
                        if (String(other.class_id) === String(entry.class_id)
                            || other.teacher_ids.some((teacherId) => entry.teacher_ids.includes(teacherId))) return true;
                        const otherStudents = studentsByClass.get(String(other.class_id)) || new Set();
                        for (const studentId of entryStudents) if (otherStudents.has(studentId)) return true;
                        return false;
                    });
                    if (conflict) throw httpError("The draft contains a class, teacher, or student scheduling conflict.", 409);
                    samePeriod.push(entry);
                    occupied.set(periodKey, samePeriod);
                }
                const { error } = await supabaseClient.rpc("publish_school_timetable", {
                    p_timetable_id: timetable.id
                });
                if (error) throw error;
                sendJson(res, 200, { success: true, timetableId: timetable.id });
                return;
            }

            throw httpError("Choose a valid timetable action.", 400);
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    if (url.pathname === "/api/schools/academic/offerings") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        (async () => {
            const user = await getAuthenticatedUser(req);
            const body = req.method === "GET" ? null : await readJsonBody(req);
            const schoolId = await getAuthorizedSchoolId(
                req,
                user,
                req.method === "GET" ? url.searchParams.get("schoolId") : body?.schoolId
            );
            await requireSchoolAdministratorMembership(user, schoolId);
            if (req.method === "GET") {
                const { data: offerings, error } = await supabase.from("academic_subject_offerings")
                    .select("*").eq("school_id", schoolId).order("created_at", { ascending: true });
                if (error) throw error;
                const offeringRows = offerings || [];
                const classIds = [...new Set(offeringRows.map((row) => row.class_id))];
                const yearIds = [...new Set(offeringRows.map((row) => row.academic_year_id).filter(Boolean))];
                const [{ data: classRows, error: classesError }, { data: levels, error: levelsError },
                    { data: streams, error: streamsError }, { data: subjects, error: subjectsError }] = await Promise.all([
                    classIds.length ? supabase.from("classes").select("id, name").eq("school_id", schoolId).in("id", classIds) : Promise.resolve({ data: [], error: null }),
                    supabase.from("school_levels").select("id, name, code").eq("school_id", schoolId),
                    supabase.from("school_stream_definitions").select("id, name, code").eq("school_id", schoolId),
                    supabase.from("school_subjects").select("id, name, code").eq("school_id", schoolId)
                ]);
                const { data: academicYears, error: yearsError } = yearIds.length
                    ? await supabase.from("academic_years").select("id, name").eq("school_id", schoolId).in("id", yearIds)
                    : { data: [], error: null };
                if (classesError) throw classesError;
                if (levelsError) throw levelsError;
                if (streamsError) throw streamsError;
                if (subjectsError) throw subjectsError;
                if (yearsError) throw yearsError;
                const toMap = (rows) => new Map((rows || []).map((row) => [String(row.id), row]));
                const classMap = toMap(classRows);
                const levelMap = toMap(levels);
                const streamMap = toMap(streams);
                const subjectMap = toMap(subjects);
                const yearMap = toMap(academicYears);
                sendJson(res, 200, {
                    success: true,
                    offerings: offeringRows.map((row) => ({
                        ...row,
                        class_name: classMap.get(String(row.class_id))?.name || "",
                        academic_year_name: yearMap.get(String(row.academic_year_id))?.name || "",
                        level_name: levelMap.get(String(row.level_id))?.name || "",
                        stream_name: streamMap.get(String(row.stream_id))?.name || "",
                        subject_name: subjectMap.get(String(row.subject_id))?.name || ""
                    }))
                });
                return;
            }
            if (req.method !== "POST") throw httpError("Method not allowed.", 405);
            const levelId = String(body.levelId || "").trim();
            const streamId = String(body.streamId || "").trim();
            const subjectId = String(body.subjectId || "").trim();
            const academicYearId = String(body.academicYearId || "").trim();
            if (![academicYearId, levelId, streamId, subjectId].every(isUuid)) {
                throw httpError("Choose an academic year, level, stream, and subject to create the subject class.", 400);
            }
            const [{ data: academicYear, error: academicYearError }, { data: level, error: levelError }, { data: stream, error: streamError },
                { data: subject, error: subjectError }, { data: homeroom, error: homeroomError }] = await Promise.all([
                supabase.from("academic_years").select("id, name, status").eq("id", academicYearId).eq("school_id", schoolId).maybeSingle(),
                supabase.from("school_levels").select("id, name, code").eq("id", levelId).eq("school_id", schoolId).eq("active", true).maybeSingle(),
                supabase.from("school_stream_definitions").select("id, name, code").eq("id", streamId).eq("school_id", schoolId).eq("active", true).maybeSingle(),
                supabase.from("school_subjects").select("id, name, code").eq("id", subjectId).eq("school_id", schoolId).eq("active", true).maybeSingle(),
                supabase.from("school_level_streams").select("id").eq("school_id", schoolId).eq("level_id", levelId).eq("stream_id", streamId).maybeSingle()
            ]);
            if (academicYearError) throw academicYearError;
            if (levelError) throw levelError;
            if (streamError) throw streamError;
            if (subjectError) throw subjectError;
            if (homeroomError) throw homeroomError;
            if (!academicYear || !level || !stream || !subject || !homeroom) {
                throw httpError("Choose a school academic year and an active subject, level, and stream linked as a homeroom.", 400);
            }
            if (academicYear.status === "archived") throw httpError("Choose an academic year that is not archived.", 409);
            const levelCode = String(level.code || "").trim();
            const subjectCode = String(subject.code || "").trim();
            const streamCode = String(stream.code || "").trim();
            if (!levelCode || !subjectCode || !streamCode) {
                throw httpError("Configure short codes for the level, subject, and stream before creating its class.", 400);
            }
            const classId = crypto.randomUUID();
            const className = `${levelCode}-${subjectCode}-${streamCode}`;
            if (className.length > 120) throw httpError("The generated subject class name is too long. Shorten one or more configured codes.", 400);
            const { error: classError } = await supabase.from("classes").insert({
                id: classId,
                school_id: schoolId,
                name: className,
                subject: subject.name,
                created_by: user.id,
                academic_level_id: levelId,
                academic_stream_id: streamId,
                academic_subject_id: subjectId,
                academic_year_id: academicYearId
            });
            if (classError) throw classError;
            const { error: offeringError } = await supabase.from("academic_subject_offerings").insert({
                school_id: schoolId,
                academic_year_id: academicYearId,
                level_id: levelId,
                stream_id: streamId,
                subject_id: subjectId,
                class_id: classId
            });
            if (offeringError) {
                const { error: cleanupError } = await supabase.from("classes").delete().eq("id", classId).eq("school_id", schoolId);
                if (cleanupError) console.error("Could not remove class after offering creation failed:", cleanupError.message);
                throw offeringError;
            }
            const { error: enrollmentError } = await supabase.rpc("sync_fixed_curriculum_enrollments", {
                p_school_id: schoolId,
                p_academic_year_id: academicYearId,
                p_level_id: levelId,
                p_stream_id: streamId
            });
            if (enrollmentError) {
                const { error: offeringCleanupError } = await supabase.from("academic_subject_offerings")
                    .delete().eq("school_id", schoolId).eq("class_id", classId);
                const { error: classCleanupError } = await supabase.from("classes")
                    .delete().eq("school_id", schoolId).eq("id", classId);
                if (offeringCleanupError || classCleanupError) {
                    console.error("Could not roll back subject class after fixed-subject enrollment failed:", {
                        offering: offeringCleanupError?.message || null,
                        class: classCleanupError?.message || null
                    });
                    throw httpError("Automatic enrollment failed and the new subject class could not be fully removed. Contact a School Administrator.", 500);
                }
                throw getAcademicEnrollmentError(enrollmentError);
            }
            sendJson(res, 201, { success: true, classId, className });
        })().catch((rawError) => {
            const error = getAcademicMigrationError(rawError);
            sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
            });
        });
        return;
    }

    if (url.pathname === "/api/schools/academic/subject-choices") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        (async () => {
            const user = await getAuthenticatedUser(req);
            if (req.method === "GET") {
                const schoolId = await getAuthorizedSchoolId(req, user, url.searchParams.get("schoolId"));
                const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);
                if (String(schoolMembership?.role || "").toLowerCase() === "student") {
                    const [{ data: curricula, error: curriculaError }, { data: subjects, error: subjectsError },
                        { data: levels, error: levelsError }, { data: streams, error: streamsError }] = await Promise.all([
                        supabase.from("school_curricula").select("*").eq("school_id", schoolId).eq("active", true).order("created_at", { ascending: true }),
                        supabase.from("school_subjects").select("id, name, code, active").eq("school_id", schoolId).eq("active", true),
                        supabase.from("school_levels").select("id, name, code").eq("school_id", schoolId),
                        supabase.from("school_stream_definitions").select("id, name, code").eq("school_id", schoolId)
                    ]);
                    if (curriculaError) throw curriculaError;
                    if (subjectsError) throw subjectsError;
                    if (levelsError) throw levelsError;
                    if (streamsError) throw streamsError;
                    const subjectMap = new Map((subjects || []).map((row) => [String(row.id), row]));
                    const levelMap = new Map((levels || []).map((row) => [String(row.id), row]));
                    const streamMap = new Map((streams || []).map((row) => [String(row.id), row]));
                    const [{ data: activeYears, error: activeYearsError }, { data: placements, error: placementsError }] = await Promise.all([
                        supabase.from("academic_years").select("id, name").eq("school_id", schoolId).eq("status", "active"),
                        supabase.from("school_student_placements")
                            .select("academic_year_id, level_id, stream_id")
                            .eq("school_id", schoolId).eq("student_id", user.id)
                    ]);
                    if (activeYearsError) throw activeYearsError;
                    if (placementsError) throw placementsError;
                    const activeYearIds = new Set((activeYears || []).map((year) => String(year.id)));
                    const placementKeys = new Set((placements || [])
                        .filter((placement) => activeYearIds.has(String(placement.academic_year_id)))
                        .map((placement) => `${placement.academic_year_id}:${placement.level_id}:${placement.stream_id}`));
                    const homeroomCurricula = (curricula || []).filter((row) =>
                        placementKeys.has(`${row.academic_year_id}:${row.level_id}:${row.stream_id}`)
                    );
                    const eligibleCurricula = homeroomCurricula.filter((row) => row.student_choices_enabled !== false);
                    const { data: existingChoices, error: existingError } = await supabase.from("student_subject_choices")
                        .select("id, curriculum_id, status, subject_ids, created_at")
                        .eq("school_id", schoolId).eq("student_id", user.id)
                        .order("created_at", { ascending: false });
                    if (existingError) throw existingError;
                    sendJson(res, 200, {
                        success: true,
                        curricula: eligibleCurricula.map((row) => {
                            const subjectIds = [...new Set([
                                ...(row.required_subject_ids || []),
                                ...(row.choice_groups || []).flatMap((group) => group.subject_ids || [])
                            ])];
                            return {
                                ...row,
                                academic_year_name: (activeYears || []).find((year) => String(year.id) === String(row.academic_year_id))?.name || "",
                                level_name: levelMap.get(String(row.level_id))?.name || "",
                                stream_name: streamMap.get(String(row.stream_id))?.name || "",
                                subjects: subjectIds.map((id) => subjectMap.get(String(id))).filter(Boolean)
                            };
                        }),
                        existingChoices: existingChoices || [],
                        automaticEnrollmentMessage: homeroomCurricula.some((row) => row.student_choices_enabled === false)
                            ? "No choices are needed for fixed subjects. Students are enrolled automatically when their subject classes are available."
                            : "",
                        placementMessage: !(activeYears || []).length
                            ? "There is no active academic year. Ask a School Administrator to set one."
                            : !(placements || []).some((placement) => activeYearIds.has(String(placement.academic_year_id)))
                                ? "Your academic-year homeroom is not assigned. Ask a School Administrator to update your student placement."
                            : !homeroomCurricula.length
                                ? "No active curriculum matches your academic-year homeroom. Ask a School Administrator to configure it."
                            : !eligibleCurricula.length
                                ? ""
                                : ""
                    });
                    return;
                }
                await requireSchoolAdministratorMembership(user, schoolId);
                const { data: choiceRows, error: choicesError } = await supabase.from("student_subject_choices")
                    .select("*").eq("school_id", schoolId).eq("status", "pending").order("created_at", { ascending: true });
                if (choicesError) throw choicesError;
                const rows = choiceRows || [];
                const curriculumIds = [...new Set(rows.map((row) => row.curriculum_id))];
                const studentIds = [...new Set(rows.map((row) => row.student_id))];
                const [{ data: curricula, error: curriculaError }, { data: students, error: studentsError }] = await Promise.all([
                    curriculumIds.length ? supabase.from("school_curricula").select("id, academic_year_id, level_id, stream_id, student_choices_enabled, active").eq("school_id", schoolId).in("id", curriculumIds) : Promise.resolve({ data: [], error: null }),
                    studentIds.length ? supabase.from("users").select("id, name, email").in("id", studentIds) : Promise.resolve({ data: [], error: null })
                ]);
                if (curriculaError) throw curriculaError;
                if (studentsError) throw studentsError;
                const curriculumMap = new Map((curricula || []).map((row) => [String(row.id), row]));
                const studentMap = new Map((students || []).map((row) => [String(row.id), row]));
                const academicYearIds = [...new Set((curricula || []).map((row) => row.academic_year_id).filter(Boolean))];
                const levelIds = [...new Set((curricula || []).map((row) => row.level_id).filter(Boolean))];
                const streamIds = [...new Set((curricula || []).map((row) => row.stream_id).filter(Boolean))];
                const [
                    { data: academicYears, error: academicYearsError },
                    { data: curriculumLevels, error: curriculumLevelsError },
                    { data: curriculumStreams, error: curriculumStreamsError }
                ] = await Promise.all([
                    academicYearIds.length ? supabase.from("academic_years").select("id, name").eq("school_id", schoolId).in("id", academicYearIds) : Promise.resolve({ data: [], error: null }),
                    levelIds.length ? supabase.from("school_levels").select("id, name").eq("school_id", schoolId).in("id", levelIds) : Promise.resolve({ data: [], error: null }),
                    streamIds.length ? supabase.from("school_stream_definitions").select("id, name").eq("school_id", schoolId).in("id", streamIds) : Promise.resolve({ data: [], error: null })
                ]);
                if (academicYearsError) throw academicYearsError;
                if (curriculumLevelsError) throw curriculumLevelsError;
                if (curriculumStreamsError) throw curriculumStreamsError;
                const yearMap = new Map((academicYears || []).map((row) => [String(row.id), row]));
                const curriculumLevelMap = new Map((curriculumLevels || []).map((row) => [String(row.id), row]));
                const curriculumStreamMap = new Map((curriculumStreams || []).map((row) => [String(row.id), row]));
                const enriched = [];
                for (const row of rows) {
                    const curriculum = curriculumMap.get(String(row.curriculum_id));
                    if (!curriculum || curriculum.active === false || curriculum.student_choices_enabled === false) continue;
                    const { data: offerings, error: offeringsError } = isUuid(curriculum.academic_year_id)
                        ? await supabase.from("academic_subject_offerings")
                            .select("subject_id, class_id").eq("school_id", schoolId)
                            .eq("academic_year_id", curriculum.academic_year_id)
                            .eq("level_id", curriculum.level_id).eq("stream_id", curriculum.stream_id)
                            .in("subject_id", row.subject_ids || [])
                        : { data: [], error: null };
                    if (offeringsError) throw offeringsError;
                    const classIds = [...new Set((offerings || []).map((item) => item.class_id))];
                    const [{ data: classes, error: classesError }, { data: subjects, error: subjectsError }] = await Promise.all([
                        classIds.length ? supabase.from("classes").select("id, name").eq("school_id", schoolId).in("id", classIds) : Promise.resolve({ data: [], error: null }),
                        (row.subject_ids || []).length ? supabase.from("school_subjects").select("id, name, code").eq("school_id", schoolId).in("id", row.subject_ids) : Promise.resolve({ data: [], error: null })
                    ]);
                    if (classesError) throw classesError;
                    if (subjectsError) throw subjectsError;
                    const classMap = new Map((classes || []).map((item) => [String(item.id), item]));
                    const subjectMap = new Map((subjects || []).map((item) => [String(item.id), item]));
                    enriched.push({
                        ...row,
                        student: studentMap.get(String(row.student_id)) || {},
                        curriculum: {
                            ...curriculum,
                            academic_year_name: yearMap.get(String(curriculum.academic_year_id))?.name || "",
                            level_name: curriculumLevelMap.get(String(curriculum.level_id))?.name || "",
                            stream_name: curriculumStreamMap.get(String(curriculum.stream_id))?.name || ""
                        },
                        subjects: (row.subject_ids || []).map((subjectId) => ({
                            ...(subjectMap.get(String(subjectId)) || { id: subjectId }),
                            offerings: (offerings || []).filter((offering) => String(offering.subject_id) === String(subjectId))
                                .map((offering) => ({ ...offering, class_name: classMap.get(String(offering.class_id))?.name || "" }))
                        }))
                    });
                }
                sendJson(res, 200, { success: true, choices: enriched });
                return;
            }
            if (req.method === "POST") {
                const body = await readJsonBody(req);
                const schoolId = await getAuthorizedSchoolId(req, user, body.schoolId);
                const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);
                if (String(schoolMembership?.role || "").toLowerCase() !== "student") {
                    throw httpError("Only students in this school can submit subject choices.", 403);
                }
                const curriculumId = String(body.curriculumId || "").trim();
                if (!isUuid(curriculumId)) throw httpError("Choose a valid curriculum.", 400);
                const { data: curriculum, error: curriculumError } = await supabase.from("school_curricula")
                    .select("*").eq("id", curriculumId).eq("school_id", schoolId).eq("active", true).maybeSingle();
                if (curriculumError) throw curriculumError;
                if (!curriculum) throw httpError("The selected curriculum is no longer available.", 404);
                if (curriculum.student_choices_enabled === false) {
                    throw httpError("This homeroom uses automatic fixed-subject enrollment; student choices are turned off.", 409);
                }
                if (!isUuid(curriculum.academic_year_id)) {
                    throw httpError("This curriculum is not assigned to an academic year. Ask a School Administrator to update it.", 409);
                }
                const { data: placement, error: placementError } = await supabase.from("school_student_placements")
                    .select("id")
                    .eq("school_id", schoolId)
                    .eq("student_id", user.id)
                    .eq("academic_year_id", curriculum.academic_year_id)
                    .eq("level_id", curriculum.level_id)
                    .eq("stream_id", curriculum.stream_id)
                    .maybeSingle();
                if (placementError) throw placementError;
                if (!placement) {
                    throw httpError("You may only submit choices for your assigned academic-year homeroom.", 403);
                }
                const { data: activeYear, error: activeYearError } = await supabase.from("academic_years")
                    .select("id").eq("id", curriculum.academic_year_id).eq("school_id", schoolId).eq("status", "active").maybeSingle();
                if (activeYearError) throw activeYearError;
                if (!activeYear) throw httpError("Subject choices are only open for an active academic year.", 409);
                const normalized = validateCurriculumShape(curriculum);
                const selectedIds = normalizeSubjectIdList(body.subjectIds, "Selected subjects");
                const allowedIds = new Set([
                    ...normalized.required_subject_ids,
                    ...normalized.choice_groups.flatMap((group) => group.subject_ids)
                ]);
                if (normalized.required_subject_ids.some((id) => !selectedIds.includes(id))
                    || selectedIds.some((id) => !allowedIds.has(id))) {
                    throw httpError("Select every required subject and only subjects allowed by this curriculum.", 400);
                }
                for (const group of normalized.choice_groups) {
                    const selectedCount = group.subject_ids.filter((id) => selectedIds.includes(id)).length;
                    if (selectedCount < group.minimum_selections || selectedCount > group.maximum_selections) {
                        throw httpError(`For ${group.name || "a choice group"}, choose between ${group.minimum_selections} and ${group.maximum_selections} subjects.`, 400);
                    }
                }
                if ((normalized.minimum_total_subjects !== null && selectedIds.length < normalized.minimum_total_subjects)
                    || (normalized.maximum_total_subjects !== null && selectedIds.length > normalized.maximum_total_subjects)) {
                    throw httpError("The selected subject total is outside this curriculum's configured minimum/maximum.", 400);
                }
                const { data: previousApproved, error: previousError } = await supabase.from("student_subject_choices")
                    .select("id").eq("curriculum_id", curriculumId).eq("student_id", user.id)
                    .eq("status", "approved").maybeSingle();
                if (previousError) throw previousError;
                if (previousApproved) throw httpError("Your choices for this curriculum have already been approved. Contact a School Administrator if they need to be changed.", 409);
                const { error: insertError } = await supabase.from("student_subject_choices").insert({
                    school_id: schoolId,
                    curriculum_id: curriculumId,
                    student_id: user.id,
                    subject_ids: selectedIds,
                    status: "pending"
                });
                if (insertError) {
                    if (insertError.code === "23505") throw httpError("You already have a pending choice request for this curriculum.", 409);
                    throw insertError;
                }
                sendJson(res, 201, { success: true });
                return;
            }
            if (req.method === "PUT") {
                const body = await readJsonBody(req);
                const schoolId = await getAuthorizedSchoolId(req, user, body.schoolId);
                await requireSchoolAdministratorMembership(user, schoolId);
                const choiceId = String(body.choiceId || "").trim();
                const action = String(body.action || "").toLowerCase();
                if (!isUuid(choiceId) || !["approve", "reject"].includes(action)) {
                    throw httpError("Choose a valid request and approve or reject it.", 400);
                }
                const { data: choice, error: choiceError } = await supabase.from("student_subject_choices")
                    .select("*").eq("id", choiceId).eq("school_id", schoolId).eq("status", "pending").maybeSingle();
                if (choiceError) throw choiceError;
                if (!choice) throw httpError("Pending subject choice request not found.", 404);
                const enrollments = [];
                if (action === "approve") {
                    const { data: curriculum, error: curriculumError } = await supabase.from("school_curricula")
                        .select("academic_year_id, level_id, stream_id").eq("id", choice.curriculum_id).eq("school_id", schoolId).maybeSingle();
                    if (curriculumError) throw curriculumError;
                    if (!curriculum) throw httpError("The curriculum for this request no longer exists.", 409);
                    if (!isUuid(curriculum.academic_year_id)) {
                        throw httpError("The curriculum has no academic year. Update it before approving choices.", 409);
                    }
                    const classAssignments = body.classAssignments && typeof body.classAssignments === "object"
                        ? body.classAssignments : {};
                    for (const subjectId of choice.subject_ids || []) {
                        const { data: offerings, error: offeringsError } = await supabase.from("academic_subject_offerings")
                            .select("class_id").eq("school_id", schoolId).eq("level_id", curriculum.level_id)
                            .eq("stream_id", curriculum.stream_id).eq("subject_id", subjectId)
                            .eq("academic_year_id", curriculum.academic_year_id);
                        if (offeringsError) throw offeringsError;
                        if (!offerings?.length) {
                            const { data: subject, error: subjectError } = await supabase.from("school_subjects")
                                .select("name").eq("id", subjectId).eq("school_id", schoolId).maybeSingle();
                            if (subjectError) throw subjectError;
                            throw httpError(`No class is offered for ${subject?.name || "one selected subject"} at this level and stream. Create the subject class offering before approving.`, 409);
                        }
                        let classId;
                        if (offerings.length === 1) classId = offerings[0].class_id;
                        else {
                            classId = String(classAssignments[subjectId] || "").trim();
                            if (!isUuid(classId) || !offerings.some((offering) => String(offering.class_id) === classId)) {
                                throw httpError("More than one matching subject class exists. Choose the correct class for every ambiguous subject before approving.", 409);
                            }
                        }
                        enrollments.push({ subject_id: subjectId, class_id: classId });
                    }
                }
                const { error: reviewError } = await supabase.rpc("review_student_subject_choice", {
                    p_choice_id: choiceId,
                    p_school_id: schoolId,
                    p_reviewer_id: user.id,
                    p_action: action,
                    p_enrollments: enrollments
                });
                if (reviewError) {
                    if (reviewError.code === "P0001") throw httpError(reviewError.message, 409);
                    throw reviewError;
                }
                sendJson(res, 200, { success: true });
                return;
            }
            throw httpError("Method not allowed.", 405);
        })().catch((rawError) => {
            const error = getAcademicMigrationError(rawError);
            sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
            });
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
                    streamDefinitions: "school_stream_definitions",
                    levelStreams: "school_level_streams",
                    subjects: "school_subjects",
                    levelSubjectRules: "level_subject_rules",
                    curricula: "school_curricula",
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
                    if (error) {
                        if (["school_stream_definitions", "school_level_streams", "school_curricula"].includes(table)
                            && isMissingSchemaTable(error)) {
                            structure[key] = [];
                            structure.migrationRequired = true;
                            continue;
                        }
                        throw error;
                    }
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
                streamDefinitions: "school_stream_definitions",
                levelStreams: "school_level_streams",
                subjects: "school_subjects",
                levelSubjectRules: "level_subject_rules",
                curricula: "school_curricula",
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
                const requestedIds = new Set(rows.map((row) => String(row.id || "")).filter(Boolean));
                if (table === "reporting_periods") {
                    rows = rows.map((row) => {
                        const sanitized = { ...row };
                        delete sanitized.school_id;
                        if (!sanitized.id) sanitized.id = crypto.randomUUID();
                        return sanitized;
                    });
                } else {
                    rows = rows.map((row) => {
                        const sanitized = { ...row, school_id: schoolId };
                        if (!sanitized.id) sanitized.id = crypto.randomUUID();
                        return sanitized;
                    });
                }

                if (table === "school_levels") {
                    rows = rows.map((row) => {
                        const sanitized = { ...row };
                        delete sanitized.grouping_mode;
                        return sanitized;
                    });
                }

                if (table === "school_stream_definitions") {
                    rows = rows.map((row) => {
                        const name = String(row.name || "").trim();
                        const code = String(row.code || "").trim();
                        if (!name || !code || name.length > 120 || code.length > 24) {
                            throw httpError("Each stream needs a name and a short code (up to 24 characters).", 400);
                        }
                        return { ...row, name, code };
                    });
                }
                if (table === "school_level_streams") {
                    const levelIds = [...new Set(rows.map((row) => row.level_id).filter(Boolean))];
                    const streamIds = [...new Set(rows.map((row) => row.stream_id).filter(Boolean))];
                    const [{ data: levels, error: levelsError }, { data: streams, error: streamsError }, { data: homerooms, error: homeroomError }] = await Promise.all([
                        levelIds.length
                            ? supabase.from("school_levels").select("id").eq("school_id", schoolId).in("id", levelIds)
                            : Promise.resolve({ data: [], error: null }),
                        streamIds.length
                            ? supabase.from("school_stream_definitions").select("id").eq("school_id", schoolId).in("id", streamIds)
                            : Promise.resolve({ data: [], error: null }),
                        rows.length
                            ? supabase.from("school_level_streams").select("level_id, stream_id").eq("school_id", schoolId)
                                .in("level_id", levelIds).in("stream_id", streamIds)
                            : Promise.resolve({ data: [], error: null })
                    ]);
                    if (levelsError) throw levelsError;
                    if (streamsError) throw streamsError;
                    if (homeroomError) throw homeroomError;
                    if ((levels || []).length !== levelIds.length || (streams || []).length !== streamIds.length
                        || rows.some((row) => !row.level_id || !row.stream_id
                            || !(homerooms || []).some((link) => String(link.level_id) === String(row.level_id)
                                && String(link.stream_id) === String(row.stream_id)))) {
                        throw httpError("Choose a level and stream that both belong to this school.", 400);
                    }
                }
                if (table === "school_curricula") {
                    const academicYearIds = [...new Set(rows.map((row) => row.academic_year_id).filter(Boolean))];
                    const levelIds = [...new Set(rows.map((row) => row.level_id).filter(Boolean))];
                    const streamIds = [...new Set(rows.map((row) => row.stream_id).filter(Boolean))];
                    const [{ data: academicYears, error: academicYearsError }, { data: levels, error: levelsError },
                        { data: streams, error: streamsError }, { data: homerooms, error: homeroomError }] = await Promise.all([
                        academicYearIds.length
                            ? supabase.from("academic_years").select("id").eq("school_id", schoolId).in("id", academicYearIds)
                            : Promise.resolve({ data: [], error: null }),
                        levelIds.length
                            ? supabase.from("school_levels").select("id").eq("school_id", schoolId).in("id", levelIds)
                            : Promise.resolve({ data: [], error: null }),
                        streamIds.length
                            ? supabase.from("school_stream_definitions").select("id").eq("school_id", schoolId).in("id", streamIds)
                            : Promise.resolve({ data: [], error: null }),
                        rows.length
                            ? supabase.from("school_level_streams").select("level_id, stream_id").eq("school_id", schoolId)
                                .in("level_id", levelIds).in("stream_id", streamIds)
                            : Promise.resolve({ data: [], error: null })
                    ]);
                    if (academicYearsError) throw academicYearsError;
                    if (levelsError) throw levelsError;
                    if (streamsError) throw streamsError;
                    if (homeroomError) throw homeroomError;
                    if ((academicYears || []).length !== academicYearIds.length
                        || (levels || []).length !== levelIds.length || (streams || []).length !== streamIds.length
                        || rows.some((row) => !row.academic_year_id || !row.level_id || !row.stream_id
                            || !(homerooms || []).some((link) => String(link.level_id) === String(row.level_id)
                                && String(link.stream_id) === String(row.stream_id)))) {
                        throw httpError("Choose a level and stream that both belong to this school.", 400);
                    }
                    for (let index = 0; index < rows.length; index += 1) {
                        const configured = validateCurriculumShape(rows[index]);
                        const subjectIds = [...new Set([
                            ...configured.required_subject_ids,
                            ...configured.choice_groups.flatMap((group) => group.subject_ids)
                        ])];
                        const { data: subjects, error: subjectsError } = subjectIds.length
                            ? await supabase.from("school_subjects").select("id").eq("school_id", schoolId).eq("active", true).in("id", subjectIds)
                            : { data: [], error: null };
                        if (subjectsError) throw subjectsError;
                        if ((subjects || []).length !== subjectIds.length) {
                            throw httpError("All curriculum subjects must be configured in this school's subject catalog.", 400);
                        }
                        rows[index] = { ...rows[index], ...configured };
                    }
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
                const existingIds = new Set((existingRows || []).map((row) => String(row.id)));
                if ([...requestedIds].some((id) => !existingIds.has(id))) {
                    throw httpError("One or more academic records do not belong to this school.", 403);
                }

                if (rows.length) {
                    const { error } = await supabase.from(table).upsert(rows).select("*");
                    if (error) throw error;
                }

                const submittedIds = new Set(rows.map((row) => row.id).filter(Boolean));
                const removedIds = (existingRows || [])
                    .map((row) => row.id)
                    .filter((id) => id && !submittedIds.has(id));
                if (removedIds.length) {
                    if (table === "school_curricula") {
                        const { error } = await supabase.from(table).update({ active: false })
                            .eq("school_id", schoolId).in("id", removedIds);
                        if (error) throw error;
                    } else {
                        const { error } = await supabase.from(table).delete().in("id", removedIds);
                        if (error) throw error;
                    }
                }

                if (table === "school_curricula") {
                    for (const curriculum of rows.filter((row) =>
                        row.active !== false && row.student_choices_enabled === false
                    )) {
                        const { error: enrollmentError } = await supabase.rpc("sync_fixed_curriculum_enrollments", {
                            p_school_id: schoolId,
                            p_academic_year_id: curriculum.academic_year_id,
                            p_level_id: curriculum.level_id,
                            p_stream_id: curriculum.stream_id
                        });
                        if (enrollmentError) throw getAcademicEnrollmentError(enrollmentError);
                    }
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
        })().catch((rawError) => {
            const error = getAcademicMigrationError(rawError);
            sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
            });
        });
        return;
    }

    const classGradeRuleMatch = url.pathname.match(/^\/api\/classes\/([^/]+)\/grade-rule$/);
    if (classGradeRuleMatch) {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "PUT") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);
            const classId = String(classGradeRuleMatch[1] || "");
            if (!isUuid(classId)) throw httpError("A valid class is required.", 400);
            const body = await readJsonBody(req);
            const weightRuleId = String(body.weightRuleId || "").trim();
            if (weightRuleId && !isUuid(weightRuleId)) throw httpError("Choose a valid weight rule.", 400);
            const { data: classRow, error: classError } = await supabase
                .from("classes")
                .select("id, school_id, created_by")
                .eq("id", classId)
                .maybeSingle();
            if (classError) throw classError;
            if (!classRow) throw httpError("Class not found.", 404);
            await requireSchoolAdministratorMembership(user, classRow.school_id);
            const { data: schoolSettings, error: settingsError } = await supabase
                .from("school_grade_settings")
                .select("weight_rules")
                .eq("school_id", classRow.school_id)
                .maybeSingle();
            if (settingsError) throw settingsError;
            const rules = Array.isArray(schoolSettings?.weight_rules) ? schoolSettings.weight_rules : [];
            if (weightRuleId && !rules.some((rule) => rule.id === weightRuleId)) {
                throw httpError("That weight rule is not configured for this school.", 400);
            }
            const { error } = await supabase
                .from("class_grade_settings")
                .upsert({
                    class_id: classId,
                    school_id: classRow.school_id,
                    weight_rule_id: weightRuleId || null,
                    updated_at: new Date().toISOString()
                }, { onConflict: "class_id" });
            if (error) throw error;
            sendJson(res, 200, { success: true });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
        return;
    }

    const classGradeBucketsMatch = url.pathname.match(/^\/api\/classes\/([^/]+)\/grade-buckets$/);
    if (classGradeBucketsMatch) {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "PUT") {
            sendJson(res, 405, { error: "Method not allowed" });
            return;
        }
        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);
            const classId = String(classGradeBucketsMatch[1] || "");
            if (!isUuid(classId)) throw httpError("A valid class is required.", 400);
            const body = await readJsonBody(req);
            if (!Array.isArray(body.assignments) || body.assignments.length > 500) {
                throw httpError("Assessment bucket assignments must be a list of up to 500 items.", 400);
            }
            if (body.assignments.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
                throw httpError("Each assessment assignment must contain an assessment and bucket.", 400);
            }
            const { data: classRow, error: classError } = await supabase
                .from("classes")
                .select("id, school_id, created_by")
                .eq("id", classId)
                .maybeSingle();
            if (classError) throw classError;
            if (!classRow) throw httpError("Class not found.", 404);
            const schoolId = await getAuthorizedSchoolId(req, user, classRow.school_id);
            const [isAdministrator, isAssignedTeacher] = await Promise.all([
                hasSchoolAdministratorAccess(user, schoolId),
                isAssignedClassTeacher(user, classId)
            ]);
            const isClassOwner = String(classRow.created_by) === String(user.id);
            const schoolMembership = await getActiveSchoolMembership(user.id, schoolId);
            const schoolRole = String(schoolMembership?.role || "").toLowerCase();
            const authorizedOwner = isClassOwner && schoolRole === "teacher";
            if (!isAdministrator && !isAssignedTeacher && !authorizedOwner) {
                throw httpError("Only the class teacher or a School Administrator can assign grade buckets.", 403);
            }
            const config = await getWeightedGradeConfiguration(schoolId, classId);
            const validBucketNames = new Set((config.activeWeightRule?.buckets || []).map((bucket) => bucket.name));
            const workIds = [...new Set(body.assignments.map((item) => String(item?.classworkId || "").trim()))];
            if (workIds.some((id) => !isUuid(id))) throw httpError("Choose valid class assessments.", 400);
            const { data: workRows, error: workError } = workIds.length
                ? await supabase.from("classwork").select("id").eq("class_id", classId).in("id", workIds)
                : { data: [], error: null };
            if (workError) throw workError;
            if ((workRows || []).length !== workIds.length) {
                throw httpError("An assessment does not belong to this class.", 400);
            }
            const assignments = body.assignments.map((item) => ({
                classworkId: String(item.classworkId).trim(),
                bucketName: String(item.bucketName || "").trim()
            }));
            if (new Set(assignments.map((item) => item.classworkId)).size !== assignments.length) {
                throw httpError("Each assessment can be assigned only once per request.", 400);
            }
            if (assignments.some((item) => item.bucketName && !validBucketNames.has(item.bucketName))) {
                throw httpError("Choose a bucket from the class's active weight rule.", 400);
            }
            for (const assignment of assignments) {
                const { error } = await supabase
                    .from("classwork")
                    .update({ grade_bucket_name: assignment.bucketName || null })
                    .eq("id", assignment.classworkId)
                    .eq("class_id", classId);
                if (error) throw error;
            }
            sendJson(res, 200, { success: true });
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
                const roundingPlaces = Number(payload.roundingPlaces ?? 1);
                const numericScale = Number(payload.numericScale ?? 100);
                validateWeightTotal(courseworkWeight, examWeight);
                if (!Number.isInteger(roundingPlaces) || roundingPlaces < 0 || roundingPlaces > 4) {
                    throw httpError("Rounding places must be a whole number from 0 to 4.", 400);
                }
                if (!Number.isFinite(numericScale) || numericScale <= 0) {
                    throw httpError("Numeric scale must be greater than zero.", 400);
                }
                const weightRules = normalizeGradeWeightRules(payload.weightRules);
                await validateGradeWeightRuleTargets(schoolId, weightRules);
                const { error } = await supabase
                    .from("school_grade_settings")
                    .upsert({
                        school_id: schoolId,
                        coursework_name: String(payload.courseworkName || "Coursework").trim(),
                        coursework_weight: courseworkWeight,
                        exam_name: String(payload.examName || "Exam").trim(),
                        exam_weight: examWeight,
                        rounding_places: roundingPlaces,
                        numeric_scale: numericScale,
                        weight_rules: weightRules,
                        report_fields: Array.isArray(payload.reportFields) ? payload.reportFields : [],
                        letter_scale: Array.isArray(payload.letterScale) ? payload.letterScale : [],
                        updated_at: new Date().toISOString()
                    }, { onConflict: "school_id" });
                if (error) throw error;
                sendJson(res, 200, { success: true, weightRules });
                return;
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

    if (url.pathname === "/api/auth/account-setup/verify") {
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
            const email = String(payload.email || "").trim().toLowerCase();
            const submittedCode = String(payload.claimCode || "").trim();
            const claimCode = normalizeClaimCode(submittedCode);
            if (email.length > 254 || submittedCode.length > 48
                || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !claimCode) {
                sendJson(res, 200, { success: true, verified: false });
                return;
            }
            const address = String(req.socket?.remoteAddress || "unknown");
            if (!isPasswordResetRequestAllowed(`direct-account-setup-ip:${address}`)
                || !isPasswordResetRequestAllowed(`direct-account-setup-email:${email}`)) {
                sendJson(res, 429, {
                    success: false,
                    error: "Too many verification attempts. Wait 15 minutes and try again."
                });
                return;
            }

            const codeHash = crypto.createHash("sha256").update(claimCode).digest("hex");
            const { data: claim, error: claimError } = await requireSupabase()
                .from("roster_claim_codes")
                .select("id, school_id, full_name, email, account_role")
                .eq("email", email)
                .eq("code_hash", codeHash)
                .eq("setup_required", true)
                .is("used_at", null)
                .gt("expires_at", new Date().toISOString())
                .maybeSingle();
            if (claimError) throw claimError;
            if (!claim || !["student", "teacher"].includes(String(claim.account_role || ""))) {
                sendJson(res, 200, { success: true, verified: false });
                return;
            }
            const { data: school, error: schoolError } = await requireSupabase()
                .from("schools")
                .select("name")
                .eq("id", claim.school_id)
                .maybeSingle();
            if (schoolError) throw schoolError;
            if (!school) {
                sendJson(res, 200, { success: true, verified: false });
                return;
            }
            sendJson(res, 200, {
                success: true,
                verified: true,
                fullName: claim.full_name,
                email: claim.email,
                accountRole: claim.account_role,
                schoolName: school.name
            });
        })().catch((error) => {
            console.error("Direct account setup verification failed:", error.message);
            sendJson(res, error.statusCode || 500, {
                success: false,
                error: error.statusCode ? error.message : "Account setup could not be verified."
            });
        });
        return;
    }

    if (url.pathname === "/api/auth/account-setup/complete") {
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
            const payload = await readJsonBody(req);
            const email = String(payload.email || "").trim().toLowerCase();
            const submittedCode = String(payload.claimCode || "").trim();
            const claimCode = normalizeClaimCode(submittedCode);
            const password = String(payload.password || "");
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254
                || submittedCode.length > 48 || !claimCode) {
                throw httpError("This account setup code is invalid or expired.", 400);
            }
            if (password.length < 12 || password.length > 1024) {
                throw httpError("Choose a password with at least 12 characters.", 400);
            }
            const address = String(req.socket?.remoteAddress || "unknown");
            if (!isPasswordResetRequestAllowed(`direct-account-complete-ip:${address}`)
                || !isPasswordResetRequestAllowed(`direct-account-complete-email:${email}`)) {
                throw httpError("Too many setup attempts. Wait 15 minutes and try again.", 429);
            }
            const passwordHash = await PasswordHash.hashPassword(password);
            const codeHash = crypto.createHash("sha256").update(claimCode).digest("hex");
            const { data: completed, error } = await requireSupabase().rpc("complete_direct_account_setup", {
                p_email: email,
                p_code_hash: codeHash,
                p_password_hash: passwordHash
            });
            if (error) throw error;
            if (completed !== true) {
                throw httpError("This account setup code is invalid, expired, or already used.", 400);
            }
            sendJson(res, 200, { success: true });
        })().catch((error) => {
            console.error("Direct account password setup failed:", error.message);
            sendJson(res, error.statusCode || 500, {
                success: false,
                error: error.statusCode ? error.message : "Your account password could not be set."
            });
        });
        return;
    }

    if (url.pathname === "/api/schools/verify-student-invitation") {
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
            const email = String(payload.email || "").trim().toLowerCase();
            const submittedCode = String(payload.claimCode || "").trim();
            const claimCode = normalizeClaimCode(submittedCode);
            if (email.length > 254 || submittedCode.length > 48
                || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !claimCode) {
                sendJson(res, 200, { success: true, verified: false });
                return;
            }
            const address = String(req.socket?.remoteAddress || "unknown");
            if (!isPasswordResetRequestAllowed(`student-claim-ip:${address}`)
                || !isPasswordResetRequestAllowed(`student-claim-email:${email}`)) {
                sendJson(res, 429, {
                    success: false,
                    error: "Too many verification attempts. Wait 15 minutes and try again."
                });
                return;
            }

            const codeHash = crypto.createHash("sha256").update(claimCode).digest("hex");
            const { data: claim, error: claimError } = await supabase
                .from("roster_claim_codes")
                .select("school_id, full_name, email, account_role")
                .eq("email", email)
                .eq("code_hash", codeHash)
                .is("used_at", null)
                .gt("expires_at", new Date().toISOString())
                .maybeSingle();
            if (claimError) throw claimError;
            if (!claim || (claim.account_role
                && String(claim.account_role).toLowerCase() !== "student")) {
                sendJson(res, 200, { success: true, verified: false });
                return;
            }
            const { data: school, error: schoolError } = await supabase
                .from("schools")
                .select("id, name")
                .eq("id", claim.school_id)
                .maybeSingle();
            if (schoolError) throw schoolError;
            if (!school) {
                sendJson(res, 200, { success: true, verified: false });
                return;
            }
            sendJson(res, 200, {
                success: true,
                verified: true,
                schoolId: school.id,
                schoolName: school.name,
                fullName: claim.full_name,
                email: claim.email,
                accountRole: "student"
            });
        })().catch((error) => sendJson(res, error.statusCode || 500, {
            success: false,
            error: error.message
        }));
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
            let claimQuery = supabase
                .from("roster_claim_codes")
                .select("school_id, account_role")
                .eq("email", email)
                .is("used_at", null)
                .gt("expires_at", new Date().toISOString());
            const submittedClaimCode = String(payload.claimCode || "").trim();
            const claimCode = normalizeClaimCode(submittedClaimCode);
            if (submittedClaimCode && !claimCode) {
                sendJson(res, 200, { success: true, matched: false });
                return;
            }
            if (claimCode) {
                const codeHash = crypto.createHash("sha256").update(claimCode).digest("hex");
                claimQuery = claimQuery.eq("code_hash", codeHash);
            } else {
                claimQuery = claimQuery.limit(1);
            }
            const { data: claims, error } = await claimQuery;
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
                schoolName: school?.name || "this school",
                accountRole: match.account_role || "student"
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
                    const membershipRole = getSchoolMembershipRole(user.status) || "student";
                    const claimCode = normalizeClaimCode(payload.claimCode);
                    const isGlobalAdministrator = isGlobalAdministratorUser(user);
                    const { data: school, error: schoolError } = await supabase.from("schools").select("id, config_json").eq("id", schoolId).maybeSingle();
                    if (schoolError) throw schoolError;
                    if (!school) {
                        sendJson(res, 404, { success: false, error: "School not found" });
                        return;
                    }

                    const { data: existingMembership, error: existingMembershipError } = await supabase
                        .from("school_memberships")
                        .select("school_id, role")
                        .eq("user_id", user.id)
                        .eq("school_id", school.id)
                        .eq("status", "active")
                        .maybeSingle();
                    if (existingMembershipError) throw existingMembershipError;
                    if (existingMembership && !claimCode) {
                        sendJson(res, 200, { success: true, joined: true, alreadyMember: true, school_id: school.id });
                        return;
                    }

                    if (claimCode) {
                        const codeHash = crypto.createHash("sha256").update(claimCode).digest("hex");
                        const { data: claim, error: claimError } = await supabase
                            .from("roster_claim_codes")
                            .select("id, email, account_role, student_id, form, stream, subjects, class_id, expires_at, used_at")
                            .eq("school_id", school.id)
                            .eq("email", email)
                            .eq("code_hash", codeHash)
                            .maybeSingle();
                        if (claimError) throw claimError;
                        if (!claim) throw httpError("Invalid claim code for this school.", 400);
                        if (claim.used_at) throw httpError("This claim code has already been used.", 400);
                        if (new Date(claim.expires_at).getTime() <= Date.now()) throw httpError("This claim code has expired.", 400);

                        const accountRole = claim.account_role || "student";
                        if (accountRole === "teacher") {
                            const { data: schoolRole, error: activationError } = await supabase.rpc("claim_teacher_roster_invitation", {
                                p_claim_id: claim.id,
                                p_school_id: school.id,
                                p_user_id: user.id,
                                p_email: email
                            });
                            if (activationError?.code === "P0001") throw httpError(activationError.message, 400);
                            if (activationError) throw activationError;
                            if (!user.school_id) {
                                const { error: legacyUpdateError } = await supabase
                                    .from("users")
                                    .update({ school_id: school.id })
                                    .eq("id", user.id);
                                if (legacyUpdateError) throw legacyUpdateError;
                            }
                            const resolvedSchoolRole = String(schoolRole || "teacher").toLowerCase();
                            sendJson(res, 200, {
                                success: true,
                                joined: true,
                                claimed: true,
                                accountRole,
                                schoolRole: resolvedSchoolRole,
                                school_id: school.id
                            });
                            return;
                        }
                        if (accountRole !== "student") throw httpError("This invitation has an unsupported account type.", 400);
                        if (payload.termsAccepted !== true || payload.privacyAccepted !== true) {
                            throw httpError("Confirm the Terms of Service and Privacy Policy before claiming this invitation.", 400);
                        }
                        const importedStudentId = String(claim.student_id || "").trim();
                        const preferredName = String(payload.preferredName || "").trim();
                        const phone = String(payload.phone || "").trim();
                        if (preferredName.length > 100 || phone.length > 40) {
                            throw httpError("Preferred name or phone number is too long.", 400);
                        }
                        if (existingMembership && existingMembership.role !== "student") {
                            throw httpError("This account already has a different role in the school and cannot claim a student invitation.", 409);
                        }
                        const studentId = importedStudentId || StudentClaimUtils.generateSchoolStudentId(user.id);
                        const acceptedAt = new Date().toISOString();
                        if (!existingMembership) {
                            const { error: membershipError } = await supabase
                                .from("school_memberships")
                                .upsert({
                                    user_id: user.id,
                                    school_id: school.id,
                                    role: "student",
                                    status: "active"
                                }, { onConflict: "user_id,school_id" });
                            if (membershipError) throw membershipError;
                        }
                        const { error: assignmentError } = await supabase
                            .from("roster_student_assignments")
                            .upsert({
                                school_id: school.id,
                                user_id: user.id,
                                student_id: studentId,
                                form: claim.form,
                                stream: claim.stream,
                                subjects: claim.subjects || [],
                                class_id: claim.class_id,
                                preferred_name: preferredName || null,
                                phone: phone || null,
                                terms_accepted_at: acceptedAt,
                                privacy_accepted_at: acceptedAt,
                                updated_at: acceptedAt
                            }, { onConflict: "school_id,user_id" });
                        if (assignmentError) throw assignmentError;
                        if (claim.class_id) {
                            const { error: classMembershipError } = await supabase
                                .from("class_members")
                                .upsert({
                                    class_id: claim.class_id,
                                    user_id: user.id,
                                    role: "student"
                                }, { onConflict: "class_id,user_id" });
                            if (classMembershipError) throw classMembershipError;
                        }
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
                            alreadyMember: Boolean(existingMembership),
                            accountRole,
                            schoolRole: "student",
                            studentId,
                            school_id: school.id
                        });
                        return;
                    }

                    const { data: matchingClaim, error: matchingClaimError } = await supabase
                        .from("roster_claim_codes")
                        .select("id, account_role")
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
                                message: "This email matches an imported invitation. Confirm that this is your school."
                            });
                            return;
                        }
                        sendJson(res, 200, {
                            success: true,
                            requiresClaim: true,
                            school_id: school.id,
                            message: "This email matches an imported invitation. Enter the claim code sent to you."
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
            const requestedSchoolId = String(payload.schoolId || "").trim();
            let schoolId = requestedSchoolId || approver.school_id;
            if (!isGlobalAdministrator) {
                if (!schoolId) throw httpError("Select a school to manage.", 400);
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
                        .select("id, school_id")
                        .ilike("email", requesterEmail)
                        .maybeSingle();
                    if (requesterError) throw requesterError;
                    if (!requester) throw new Error("Requesting user not found");
                    const { data: existingMembership, error: existingMembershipError } = await supabase
                        .from("school_memberships")
                        .select("role, status")
                        .eq("user_id", requester.id)
                        .eq("school_id", school.id)
                        .maybeSingle();
                    if (existingMembershipError) throw existingMembershipError;
                    if (existingMembership?.status !== "active") {
                        const { error: membershipError } = await supabase
                            .from("school_memberships")
                            .upsert({
                                user_id: requester.id,
                                school_id: school.id,
                                role: "student",
                                status: "active"
                            }, { onConflict: "user_id,school_id" });
                        if (membershipError) throw membershipError;
                    }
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
                if (!getSchoolMembershipRole(user.status)) {
                    throw httpError("Guest accounts cannot create a school.", 403);
                }
                const membershipRole = isGlobalAdministratorUser(user) ? "administrator" : "school_admin";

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
                        if (!["teacher", "school_admin"].includes(String(membership?.role || "").toLowerCase())) {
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
            if (Object.prototype.hasOwnProperty.call(payload, "sendEmail")
                && typeof payload.sendEmail !== "boolean") {
                throw httpError("The email notification option must be true or false.", 400);
            }
            const shouldSendEmail = payload.sendEmail === true;
            const emailMode = shouldSendEmail ? requireEmailDeliveryMode() : null;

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
                const emailDelivery = shouldSendEmail
                    ? await safelyQueueAnnouncementEmailDelivery(schoolId, data, emailMode)
                    : null;
                sendJson(res, 200, {
                    success: true,
                    announcement: data,
                    ...(emailDelivery ? { emailDelivery } : {})
                });
                return;
            }
            if (action !== "create") throw httpError("Choose create, update, or delete.", 400);

            const { data, error } = await supabase
                .from("school_announcements")
                .insert({ ...values, image_path: imagePath, school_id: schoolId, created_by: user.id })
                .select("id, school_id, title, category, content, image_path, created_by, created_at, updated_at")
                .single();
            if (error) throw error;
            const emailDelivery = shouldSendEmail
                ? await safelyQueueAnnouncementEmailDelivery(schoolId, data, emailMode)
                : null;
            sendJson(res, 201, {
                success: true,
                announcement: data,
                ...(emailDelivery ? { emailDelivery } : {})
            });
        })().catch((error) => {
            sendJson(res, error.statusCode || 500, { success: false, error: error.message });
        });
        return;
    }

    if (url.pathname === "/api/schools/email-deliveries") {
        setCorsHeaders(res);
        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method !== "GET") {
            sendJson(res, 405, { success: false, error: "Method not allowed." });
            return;
        }
        (async () => {
            requireSupabase();
            const user = await getAuthenticatedUser(req);
            const schoolId = await getAuthorizedSchoolId(req, user, url.searchParams.get("schoolId"));
            await requireSchoolAdministratorMembership(user, schoolId);
            const importId = String(url.searchParams.get("importId") || "").trim();
            const announcementId = String(url.searchParams.get("announcementId") || "").trim();
            if (importId && !isUuid(importId)) throw httpError("A valid roster import is required.", 400);
            if (announcementId && !isUuid(announcementId)) throw httpError("A valid announcement is required.", 400);
            if (importId && announcementId) throw httpError("Choose one email delivery filter.", 400);
            let query = supabase.from("email_outbox")
                .select("id, email_type, recipient_email, status, attempt_count, last_error, created_at, sent_at")
                .eq("school_id", schoolId)
                .order("created_at", { ascending: false })
                .limit(200);
            if (importId) query = query.eq("import_id", importId);
            if (announcementId) query = query.eq("announcement_id", announcementId);
            const { data, error } = await query;
            if (error) throw error;
            const deliveries = data || [];
            const summary = deliveries.reduce((counts, delivery) => {
                counts[delivery.status] = (counts[delivery.status] || 0) + 1;
                return counts;
            }, {});
            sendJson(res, 200, { success: true, summary, deliveries });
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
                    const query = String(url.searchParams.get("q") || "").trim().toLowerCase();
                    let schoolId = null;
                    let schoolMemberIds = null;
                    if (!isGlobalAdministrator) {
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
                            let userQuery = supabase.from("users").select("id, email, name, status, school_id, lastSignedIn");
                            if (schoolMemberIds) userQuery = userQuery.in("id", schoolMemberIds);
                            return userQuery;
                        }, ["id"]),
                        getPagedRows(() => {
                            let schoolQuery = supabase.from("schools").select("id, name, logo_url, config_json");
                            if (schoolId) schoolQuery = schoolQuery.eq("id", schoolId);
                            return schoolQuery;
                        }, ["id"])
                    ]);

                    const memberships = users.length
                        ? await getPagedRows(() => {
                            let membershipQuery = supabase.from("school_memberships")
                                .select("user_id, school_id, role, status");
                            if (schoolId) membershipQuery = membershipQuery.eq("school_id", schoolId);
                            return membershipQuery;
                        }, ["school_id", "user_id"])
                        : [];
                    const schoolsById = new Map(schools.map((school) => [String(school.id), school]));
                    const returnedUserIds = new Set(users.map((user) => String(user.id)));
                    const membershipsByUserId = new Map();
                    memberships.forEach((membership) => {
                        const userId = String(membership.user_id);
                        if (!returnedUserIds.has(userId)) return;
                        const school = schoolsById.get(String(membership.school_id));
                        if (!membershipsByUserId.has(userId)) membershipsByUserId.set(userId, []);
                        membershipsByUserId.get(userId).push({
                            schoolId: String(membership.school_id),
                            schoolName: school?.name || "School",
                            role: String(membership.role || "").toLowerCase(),
                            status: String(membership.status || "inactive").toLowerCase()
                        });
                    });
                    const normalizedUsers = (users || []).map((user) => ({
                        ...user,
                        status: normalizeUserStatus(user.status),
                        memberships: membershipsByUserId.get(String(user.id)) || []
                    }));
                    const userRows = normalizedUsers.filter((user) => {
                        if (!query) return true;
                        return [
                            user.email,
                            user.name,
                            user.status,
                            user.school_id,
                            ...user.memberships.flatMap((membership) => [membership.schoolName, membership.role])
                        ]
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

                    sendJson(res, 200, {
                        success: true,
                        users: userRows,
                        schools: schoolRows,
                        availableSchools: schools.map(({ id, name }) => ({ id, name }))
                    });
                } catch (err) {
                    sendJson(res, err.statusCode || 500, { success: false, error: err.message });
                }
            })();
            return;
        }

        sendJson(res, 405, { error: "Method not allowed" });
        return;
    }

    if (url.pathname === "/api/admin/users/update" || url.pathname === "/api/admin/memberships/update"
        || url.pathname === "/api/admin/users/delete"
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
                    .select("id")
                    .ilike("email", email)
                    .maybeSingle();
                if (targetError) throw targetError;
                if (!target) throw httpError("User account not found.", 404);
                const { error: updateError } = await supabase.from("users").update({ status }).eq("id", target.id);
                if (updateError) throw updateError;
            } else if (url.pathname === "/api/admin/memberships/update") {
                const admin = await getAuthenticatedUser(req);
                const userId = String(payload.userId || "").trim();
                const schoolId = String(payload.schoolId || "").trim();
                const role = String(payload.role || "").trim().toLowerCase();
                if (!isUuid(userId) || !isUuid(schoolId)) {
                    throw httpError("A valid user and school are required.", 400);
                }
                if (!isGlobalAdministratorUser(admin)) {
                    const authorizedSchoolId = await getAuthorizedSchoolId(req, admin, schoolId);
                    await requireSchoolAdministratorMembership(admin, authorizedSchoolId);
                }
                if (!["student", "teacher", "school_admin", "none"].includes(role)) {
                    throw httpError("Choose a valid school role.", 400);
                }
                const [{ data: targetUser, error: userError }, { data: targetSchool, error: schoolError }] = await Promise.all([
                    supabase.from("users").select("id").eq("id", userId).maybeSingle(),
                    supabase.from("schools").select("id").eq("id", schoolId).maybeSingle()
                ]);
                if (userError) throw userError;
                if (schoolError) throw schoolError;
                if (!targetUser || !targetSchool) throw httpError("The user or school was not found.", 404);
                const { data: membership, error: membershipError } = await supabase.from("school_memberships")
                    .select("user_id")
                    .eq("user_id", userId)
                    .eq("school_id", schoolId)
                    .maybeSingle();
                if (membershipError) throw membershipError;
                if (role === "none") {
                    if (!membership) throw httpError("This account has no membership in that school.", 404);
                    const { error } = await supabase.from("school_memberships")
                        .update({ status: "inactive" })
                        .eq("user_id", userId)
                        .eq("school_id", schoolId);
                    if (error) throw error;
                } else if (membership) {
                    const { error } = await supabase.from("school_memberships")
                        .update({ role, status: "active" })
                        .eq("user_id", userId)
                        .eq("school_id", schoolId);
                    if (error) throw error;
                } else {
                    const { error } = await supabase.from("school_memberships")
                        .insert({ user_id: userId, school_id: schoolId, role, status: "active" });
                    if (error) throw error;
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
            startEmailOutboxWorker();
        });
    } catch (error) {
        console.error("Failed to initialize LMS server:", error);
        process.exit(1);
    }
})();

