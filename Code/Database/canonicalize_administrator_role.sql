-- Consolidate the legacy global Admin role into the canonical Administrator role.
UPDATE users
SET status = 'Administrator'
WHERE status = 'Admin';
