const test = require("node:test");
const assert = require("node:assert/strict");
const RosterImportUtils = require("../Code/Helpers/roster_import_utils");

test("an account without membership in the imported school is not a roster duplicate", () => {
    const account = { id: "user-1", email: "student@example.com" };
    const index = RosterImportUtils.getSchoolRosterAccountIndex([account], []);

    assert.equal(index.existingAccountsByEmail.has("student@example.com"), false);
    assert.equal(index.activeTeacherEmails.has("student@example.com"), false);
});

test("same-school memberships remain duplicates and active teachers are recognized", () => {
    const accounts = [
        { id: "student-1", email: "student@example.com" },
        { id: "teacher-1", email: "teacher@example.com" }
    ];
    const memberships = [
        { user_id: "student-1", role: "student", status: "inactive" },
        { user_id: "teacher-1", role: "teacher", status: "active" }
    ];
    const index = RosterImportUtils.getSchoolRosterAccountIndex(accounts, memberships);

    assert.equal(index.existingAccountsByEmail.get("student@example.com"), accounts[0]);
    assert.equal(index.existingAccountsByEmail.get("teacher@example.com"), accounts[1]);
    assert.equal(index.activeTeacherEmails.has("teacher@example.com"), true);
});
