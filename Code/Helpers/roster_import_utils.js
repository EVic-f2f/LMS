function getSchoolRosterAccountIndex(accounts = [], memberships = []) {
    const membershipsByUserId = new Map();
    for (const membership of memberships) {
        const userId = String(membership.user_id || "");
        if (!userId) continue;
        const userMemberships = membershipsByUserId.get(userId) || [];
        userMemberships.push(membership);
        membershipsByUserId.set(userId, userMemberships);
    }

    const existingAccountsByEmail = new Map();
    const activeTeacherEmails = new Set();
    for (const account of accounts) {
        const email = String(account.email || "").trim().toLowerCase();
        const userMemberships = membershipsByUserId.get(String(account.id || "")) || [];
        if (!email || !userMemberships.length) continue;
        existingAccountsByEmail.set(email, account);
        if (userMemberships.some((membership) =>
            String(membership.role || "").toLowerCase() === "teacher"
            && String(membership.status || "").toLowerCase() === "active"
        )) {
            activeTeacherEmails.add(email);
        }
    }

    return { existingAccountsByEmail, activeTeacherEmails };
}

module.exports = { getSchoolRosterAccountIndex };
