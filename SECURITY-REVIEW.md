# Security Review: School Role Separation

Review date: 2026-12-29

## Scope

Reviewed the VIC-wide and school-membership role changes across server authorization, class ownership, Web Administration, and teacher roster claims.

## Findings and remediation

### High — Revoked school administrators could regain access through a teacher claim

**Affected:** `Code/Database/teacher_claim_import.sql`

A valid teacher invitation could reactivate an inactive membership while retaining its previous `school_admin` or `administrator` role. This allowed a former school administrator with an unused teacher invitation for the same school to regain elevated access.

**Remediation:** Preserve elevated membership roles only when the existing membership is active. An inactive elevated membership becomes a teacher membership when the claim is redeemed.

### High — Demoted class creators retained owner privileges

**Affected:** `Code/server.js`

Several class endpoints treated `classes.created_by` as sufficient authorization, even after the creator's active school role changed to Student. This could preserve access to class details, quizzes, attendance, files, join-request review, reports, grade buckets, and grade writes.

**Remediation:** Owner-based access now requires an active `teacher` membership in the class's school. Existing global or school-administrator authorization and independently assigned teacher access remain supported. Changing a school role still does not alter class membership assignments.

## Validation and deployment

JavaScript syntax and Git whitespace checks passed. The teacher-claim SQL function must be applied to the deployed Supabase database for its remediation to take effect.
