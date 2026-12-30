const test = require("node:test");
const assert = require("node:assert/strict");
const { getScheduledTimetableRequirements } = require("../Code/Helpers/timetable_utils");

test("only classes with a positive weekly period count need timetable assignments", () => {
    const requirements = [
        { class_id: "unassigned", periods_per_week: 0 },
        { class_id: "geo", periods_per_week: 6 },
        { class_id: "maths", periods_per_week: "4" }
    ];

    assert.deepEqual(
        getScheduledTimetableRequirements(requirements).map((row) => row.class_id),
        ["geo", "maths"]
    );
});
