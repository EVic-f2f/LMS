function getScheduledTimetableRequirements(requirements) {
    return requirements.filter((row) => Number(row.periods_per_week) > 0);
}

module.exports = {
    getScheduledTimetableRequirements
};
