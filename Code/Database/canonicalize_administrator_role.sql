-- Consolidate the legacy global Admin role into the canonical Administrator role.
UPDATE users
SET status = 'Administrator'
WHERE status IN ('Admin', 'Global Administrator');

UPDATE users
SET status = 'School Administrator'
WHERE status IN ('SA', 'School Admin');

UPDATE school_memberships sm
SET role = 'student', status = 'active'
FROM users u
WHERE sm.user_id = u.id AND u.status = 'Student';

UPDATE school_memberships sm
SET role = 'teacher', status = 'active'
FROM users u
WHERE sm.user_id = u.id AND u.status = 'Teacher';

UPDATE school_memberships sm
SET role = 'school_admin', status = 'active'
FROM users u
WHERE sm.user_id = u.id AND u.status = 'School Administrator';

UPDATE school_memberships sm
SET role = 'administrator', status = 'active'
FROM users u
WHERE sm.user_id = u.id AND u.status = 'Administrator';

UPDATE school_memberships sm
SET status = 'inactive'
FROM users u
WHERE sm.user_id = u.id AND u.status = 'Guest';
