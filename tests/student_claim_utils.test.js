const test = require("node:test");
const assert = require("node:assert/strict");
const StudentClaimUtils = require("../Code/Helpers/student_claim_utils");

test("school student IDs use a short, readable, stable account-derived suffix", () => {
    const id = StudentClaimUtils.generateSchoolStudentId(
        "5f989b1e-5021-4ae3-93ca-3f653b32e621",
        2026
    );

    assert.match(id, /^STU-2026-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
    assert.equal(
        id,
        StudentClaimUtils.generateSchoolStudentId("5f989b1e-5021-4ae3-93ca-3f653b32e621", 2026)
    );
    assert.notEqual(
        id,
        StudentClaimUtils.generateSchoolStudentId("d8dfe11c-06ba-4af0-87aa-e4329b1918f5", 2026)
    );
});

test("school student ID generation requires a UUID account ID", () => {
    assert.throws(() => StudentClaimUtils.generateSchoolStudentId("not-a-uuid"), TypeError);
});
