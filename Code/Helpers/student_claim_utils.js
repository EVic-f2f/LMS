const crypto = require("node:crypto");

const STUDENT_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateSchoolStudentId(userId, year = new Date().getFullYear()) {
    const stableId = String(userId || "").replace(/-/g, "").toUpperCase();
    if (!/^[A-F0-9]{32,}$/.test(stableId)) {
        throw new TypeError("A valid user ID is required to generate a school student ID.");
    }
    const digest = crypto.createHash("sha256").update(stableId).digest();
    let buffer = 0;
    let bits = 0;
    let suffix = "";
    for (const byte of digest.subarray(0, 7)) {
        buffer = (buffer << 8) | byte;
        bits += 8;
        while (bits >= 5 && suffix.length < 10) {
            bits -= 5;
            suffix += STUDENT_ID_ALPHABET[(buffer >> bits) & 31];
        }
        buffer &= (1 << bits) - 1;
        if (suffix.length === 10) break;
    }
    return `STU-${year}-${suffix}`;
}

module.exports = { generateSchoolStudentId };
