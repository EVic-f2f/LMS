# VIC LMS `Vic_1.0.0` Pilot Roadmap

## Release Goal

Deliver a stable January 2027 pilot for Belmont Academy by completing the academic, onboarding, attendance, reporting, security, export, and production-email foundations. Work on the companion public school website remains deferred under item 8.

## Version Update Rules

Every push is a versioned update. Before pushing, bump `version.json`, `package.json`, and `package-lock.json` according to the highest change level in that push. Use the format `Vic_[major].[heavy].[patch]`: each number answers one question about what happens when it is deployed to VIC Systems—does it break existing workflows (`major`), add major new capability without breaking them (`heavy`), or fix/tune what is already there (`patch`)?

| Level | Core test | Resets lower digits? | Safe to deploy mid-term? |
|---|---|---|---|
| **`major`** | Breaks an existing contract, format, or user flow | Yes (`heavy` and `patch` → `0`) | Needs migration plan and notice |
| **`heavy`** | Adds a new subsystem or workflow while old ones keep working | Yes (`patch` → `0`) | Yes, usually behind a flag or staging check |
| **`patch`** | Fixes a bug or tunes behavior without changing contracts | No | Yes, routine drop-in deploy |

### `major` — Breaking changes

Bump `major` when existing files, links, tokens, database shapes, or admin habits stop working unless something else changes with them. For example, moving from `Vic_0.5.3` to `Vic_1.0.0` (or `Vic_1.4.2` to `Vic_2.0.0`) resets both `heavy` and `patch` to `0`.

- **What qualifies:** Renaming or removing required columns in the teacher/student CSV template, changing claim-code formats so previously emailed activation links stop validating, removing an API endpoint or environment variable the app still requires, or rolling out a password-hashing change that forces active sessions to re-authenticate.
- **UI examples:** Removing buttons or screens administrators rely on, or changing a multi-step flow (such as teacher account claiming or CSV upload) enough to break existing guides or muscle memory, is `major`.
- **What does not qualify:** A feature that simply feels big or took weeks to write. If yesterday's CSV upload, claim links, and admin screens still work without edits, it is `heavy`, not `major`.
- **Rollout rule:** Pair every `major` bump with a migration step (database script, updated CSV template, or session notice) and test it on staging first.

### `heavy` — Backward-compatible subsystems and features

Bump `heavy` when you add meaningful new capability or replace internal plumbing while keeping existing contracts intact. Moving from `Vic_0.5.3` to `Vic_0.6.0` resets `patch` to `0`.

- **What qualifies:** Adding the HTTPS email outbox worker, introducing bulk teacher/student offboarding alongside onboarding, adding a new optional CSV column (with a sensible default when omitted), or adding password-reset email delivery behind `ENABLE_PASSWORD_RESET_MAIL`.
- **UI examples:** Adding a brand-new screen (such as an outbox delivery status view), adding new filters or controls beside existing ones, or restyling the app shell while preserving existing workflows is `heavy`.
- **Handling small non-breaking additions:** If it adds a new user-facing capability, database table, background worker, or optional input field, bump `heavy` even if the diff is small.
- **Rollout rule:** Verify the new workflow on staging (such as running sink/plus-addressed bulk CSV batches) before flipping it on for live staff and students.

### `patch` — Fixes, tuning, and safe internal cleanup

Bump `patch` when the app does the same job with the same inputs and outputs, just more reliably or accurately. Moving from `Vic_0.6.0` to `Vic_0.6.1` leaves `major` and `heavy` alone.

- **What qualifies:** Adjusting `429` retry backoff timing in the outbox worker, fixing case-insensitive email deduplication (`Jane.Doe` vs. `jane.doe`), fixing typos or layout issues in activation email HTML, tightening `EMAIL_ALLOWED_RECIPIENTS` normalization, or adding unit tests in `email_service.test.js` and `email_outbox_worker.test.js`.
- **Visual polish:** Tweaking colors, fonts, spacing, icons, mobile alignment, dark-mode contrast, or button wording—and polishing activation email templates without moving flows around—is `patch`.
- **When a "fix" is actually higher:** If fixing a bug requires admins to re-export CSVs with new headers or invalidates already-sent claim codes, treat it as `major` despite being a bug fix.
- **Rollout rule:** Safe to deploy right after tests pass, with no migration steps required.

### Tie-breaker rule for mixed pushes

When a single release mixes levels, always bump only the highest level present—for example, shipping the new outbox worker (`heavy`) plus three retry bug fixes (`patch`) in one deploy is `Vic_0.6.0`, not `Vic_0.6.3`. While the app stays on `0.x.y` before `1.0.0`, treat `heavy` as the normal feature milestone and save `1.0.0` for when CSV schemas, claim-code rules, and auth behavior are locked for live school use.

## 1. Academic School Structure

- [x] Add an independent, reusable school-wide stream catalog and level/stream homeroom links while retaining legacy stream rows.
- [x] Generate offered subject class names from configured level, subject, and stream codes, with offerings scoped to an academic year.
- [x] Add configurable per-year, per-homeroom curricula with required subjects, arbitrary choice groups, selection ranges, and optional total-subject bounds.
- [x] Add structured student homeroom placement per academic year in Student Settings and use it to determine subject-choice eligibility.
- [x] Add student subject-choice submission and School Administrator review with automatic or explicitly selected class enrollment.
- [x] Make subject-choice approval and enrollment atomic through a database function.
- [x] Allow each academic-year homeroom curriculum to use fixed required subjects with no student choice form and auto-enroll as placement and class offerings become available.
- [ ] Decide whether changing fixed curricula should reconcile or remove existing automatically enrolled class memberships; current behavior preserves memberships.
- [x] Enforce school-wide and per-class student join-request settings server-side, with explicit per-class override behavior and student-facing state.
- [x] Replace raw curriculum UUID/JSON editing with subject pickers and configurable choice-group controls.
- [x] Verify offerings, student choices, and administrator class selection against the intended year/level/stream/subject model in code.
- [x] Apply `Code/Database/academic_stream_curricula.sql` in Supabase (completed per operator confirmation).
- [ ] Verify the new academic tables and class metadata against the production Supabase schema after migration.
- [x] Create the normalized academic database migration.
- [x] Add the School Settings academic structure API.
- [x] Add vertical academic structure navigation.
- [x] Add editable academic years.
- [x] Add editable reporting periods.
- [x] Add editable forms and streams.
- [x] Expose shared stream editing and separate level/stream homeroom links in School Settings.
- [x] Add subject catalog editing.
- [x] Add subject pool editing.
- [x] Add grade bucket editing.
- [x] Add complete grade-weight rule editing.
- [ ] Run the baseline academic-structure SQL migration in Supabase where not already applied.
- [x] Prioritize dropdown controls for academic statuses and linked IDs.
- [x] Merge School Info and School Theme into Edit School.
- [x] Move Grade Fields into Academic Structure.
- [x] Display School ID as a read-only field across academic structure.
- [x] Add searchable LMS documentation with anchored subcategories.
- [x] Register the supplied information SVG for documentation icons.
- [x] Serve the documentation through an explicit `/Docs/` server route.
- [x] Replace the nested Academic Structure navigation with an expandable left-navigation accordion.
- [x] Remove reporting_periods.school_id assumptions; resolve periods through academic years.

- [x] Add configurable academic years.
- [x] Add reporting periods and term dates.
- [x] Validate configurable levels and streams using school-provided names and codes.
- [x] Validate arbitrary subject pools and choice-group selection ranges.
- [x] Add an official school subject catalog.
- [ ] Separate school configuration from legacy `config_json` defaults.
- [ ] Define the effective grade structure used by reports.

### Agreed Configuration Direction

- Academic years are configurable by the School Administrator.
- Reporting periods are configurable by the School Administrator.
- Forms and streams are configurable rather than limited to a fixed Jamaican form list.
- The School Administrator enters the subject catalog directly.
- Subjects can be assigned to form pools.
- Grade fields are removed from the existing fields section and placed under Grade Weights.
- School Settings uses a collapsible vertical content sidebar.
- The selector/navigation controls move from the top of School Settings to the left side.
- Grade buckets support School Administrator-defined custom labels.
- Additional custom grade buckets are allowed.
- Each course may resolve weights at one of these levels:
  - School-wide default.
  - Reporting period.
  - Form.
  - Subject.
  - Form and subject.
- Weight rules are School Administrator-controlled.
- The School Administrator can explicitly choose the weight set applied to a class or subject.
- Coursework and Exam-style buckets must use weights totaling exactly 100% when used as a two-bucket grade structure.
- Class reports use the selected rule and each class assessment's assigned bucket; ungraded buckets are excluded until scores exist.

**Acceptance:** Belmont Academy administrators can configure forms, subjects, terms, reporting periods, and subject pools without editing code or JSON.

## 2. CSV Roster Onboarding

- [x] Define the final CSV template.
- [x] Validate required columns and duplicate emails.
- [x] Preview imports before creating records.
- [x] Support form, subject, and class assignments.
- [x] Import in batches with partial-failure reporting.
- [x] Generate one-time student claim codes.
- [x] Record onboarding and import audit history.

### Implementation Progress

- [x] Added `roster_imports`, `roster_import_rows`, and `roster_claim_codes` database tables.
- [x] Added claim-code hashing and 7-day expiration server logic.
- [x] Added preview, confirm, and import-history API actions.
- [x] Added the desktop-first roster import dialog and CSV preview wizard.
- [x] Added import entry actions to School Settings and Administration.
- [x] Moved CSV roster import entry to School Settings only.
- [x] Add claim-code verification to the join-school page.
- [x] Automatically generate a claim code for every accepted import row.
- [x] Ask existing imported-email accounts whether they belong to the selected school.
- [x] Close the roster wizard before starting import.
- [x] Open a separate import progress dialog.
- [x] Show progress percentage, processed rows, claims, rejected rows, and elapsed time.
- [x] Close the progress dialog automatically after successful completion.
- [x] Display claim codes in the import progress dialog.
- [x] Download generated claim codes as CSV.
- [x] Keep claim codes encrypted and retrievable by authorized administrators.
- [x] Reveal individual claim codes from Unverified Accounts.
- [x] Add search to Unverified Accounts.
- [x] Prompt imported students immediately on Join School page.
- [x] Split Administration into Live Accounts and Unverified Accounts.
- [x] Backfilled 1,000 existing unencrypted claim records with encrypted revealable values.
- [x] Query Unverified Accounts across every active school membership for School Administrators.
- [x] Require claim verification before an imported email joins a school.
- [x] Claim verification uses email and claim code only; account name is not checked.
- [x] Improve claim reveal session-authentication errors.
- [x] Add CSV teacher invitations with high-entropy, email-bound claim codes.
- [x] Activate teacher role and school membership only after a teacher claims the invitation.
- [x] Resolve class assignments in the preview, and enroll students when they claim.
- [x] Save claimed student form, stream, subject-code, and student-ID assignments.
- [x] Add a school-admin-only Student Settings directory with account, placement, class, last-seen, latest saved report, and 30-day attendance summaries.
- [x] Keep passwords and password hashes out of the student directory; defer reset actions until email delivery is configured.
- [x] Configure secure email delivery and implement one-time password reset links.
- [x] Add durable queued delivery with retries for roster invitations and explicitly opted-in school announcement emails.
- [x] Apply `Code/Database/email_outbox.sql` after `roster_imports.sql` and `school_announcements.sql` before deploying roster and announcement email delivery.
- [x] Verify roster invitation delivery and per-save announcement email opt-in in staging.
- [x] Process roster rows and claim codes in batches with progress and per-row failure reports.
- [x] Apply `roster_batch_assignments.sql` after `roster_imports.sql` and `teacher_claim_import.sql`.
- [x] Apply `teacher_claim_import.sql` in Supabase.
- [x] Validate teacher invite, activation, and class assignment in Supabase.
- [x] Build the student claim page.
- [ ] Apply `Code/Database/student_claim_profile.sql` before enabling the student claim page.
- [x] Add School Administrator direct account creation for students and teachers, with one-time first-password setup codes.
- [x] Add direct account CSV creation alongside the single-account form.
- [ ] Apply `Code/Database/direct_account_creation.sql` after `roster_imports.sql`, `teacher_claim_import.sql`, `roster_batch_assignments.sql`, `email_outbox.sql`, and `password_reset_email.sql` before enabling direct account creation.
- [x] Restricted roster-import tables from `PUBLIC`, `anon`, and `authenticated`.
- [x] Granted server access through `service_role`.
- [x] Run the finalized roster-import SQL in Supabase.

### Agreed CSV Import Direction

- The minimum required columns are `full_name`, `email`, `form`, `stream`, `subjects`, `guardian_email`, and `class_code`.
- The School Administrator may add or identify fields for `full_name` and `email`; these are the core required values.
- Optional columns include `phone`, `guardian_name`, `guardian_phone`, `preferred_name`, and likely `student_id` where the school already assigns IDs.
- Subjects use comma-separated subject codes.
- `guardian_email` is excluded from CSV account creation for the first implementation.
- `class_code` missing from the existing class catalog is presented to the School Administrator for a decision.
- Subject codes are assigned to configured subject pools; they are not automatically treated as direct student assignments.
- The importer is a guided multi-step wizard:
  - Upload file.
  - Column mapping.
  - Preview and validate.
  - Duplicate review.
  - Confirm import.
- Invalid rows are fixed or resolved inside the wizard rather than silently imported.
- Duplicate emails are reviewed individually.
- Valid import previews can be prepared automatically.
- AI assistance is desirable but optional.
- No external AI provider is currently required for the first implementation.
- The wizard may use deterministic local mapping, validation, and preview rules.
- Claim codes expire after 7 days.
- Each claim code can activate only one account.
- School Administrators can regenerate unused codes.
- Codes are available through email invitations, printable/exportable lists, and administrator copy actions.
- Students may also be provisioned through a claim flow tied to the school roster.
- Student claiming verifies the imported name, email, and claim code before collecting the account profile.
- Student IDs come from the school roster or are assigned by VIC; students cannot choose them.
- If an imported student has no student ID, assign a school-friendly ID during claim.
- After verification, the claim page collects a new-account password, display name, phone number, and terms/privacy confirmation; existing accounts sign in.
- Claim mismatches allow repeated retries.
- The wizard UI should follow the existing quiz full-page/dialog style and presentation pattern.
- Onboarding should be available from both School Settings and Administration.
- The primary launch action is a Start import button from an import-history page.
- Import runs are available to Global Administrators and School Administrators.
- The audit history records uploader, upload time, filename, accepted/rejected counts, duplicate decisions, claim codes, and completion status.
- Partial imports are supported after invalid rows are resolved.
- The wizard is desktop-only for now; mobile access to import tools can be blocked or replaced with a desktop-required message.
- The wizard UI is aligned with the existing quiz full-page/dialog visual pattern.
- Column mapping, preview table editing, warning/error colors, wizard width, step layout, and the success screen remain subject to implementation review.
- User-provided SVG icon required: a dedicated roster/CSV onboarding icon.
- The icon will use the LMS existing mask-icon conventions once the SVG is supplied.

**Acceptance:** A school administrator can upload a roster, review a preview, correct invalid rows, and create claimable student accounts.

**Required fields:** `full_name`, `email`, `form`, `subjects`

## 3. Guardians

- [ ] Add Guardian account role.
- [ ] Link guardians to students.
- [ ] Support one student with multiple guardians.
- [ ] Support one guardian with multiple students.
- [ ] Limit guardian access to linked student records.
- [ ] Add guardian views for grades, attendance, announcements, and report cards.
- [ ] Define how guardians claim accounts or receive invitations.

**Acceptance:** A guardian sees only linked students and cannot access unrelated school records.

## 4. Digital Attendance

- [x] Configure school timetable periods and per-class weekly requirements.
- [x] Generate conflict-checked draft timetables and allow administrator editing and publication.
- [x] Add Settings > Staff management for active teachers, configured subjects, class assignments, and teacher timetable review.
- [x] Support multiple co-teachers per class and include every assigned teacher in scheduling conflicts.
- [x] Snapshot co-teachers on draft schedule entries so staff changes do not rewrite published timetables.
- [x] Create attendance sessions from published timetable periods.
- [x] Record Present, Absent, Late, and Excused statuses.
- [x] Support bulk attendance entry.
- [x] Restrict editing by authorized teachers and School Administrators.
- [x] Preserve attendance change history.
- [x] Add student attendance summaries.
- [x] Add school/teacher reporting views.
- [ ] Apply `Code/Database/class_attendance.sql`, `Code/Database/timetable_visual_editor.sql`, `Code/Database/timetable_period_units.sql`, `Code/Database/timetable_block_move.sql`, `Code/Database/academic_structure.sql`, and `Code/Database/staff_management.sql` in order; validate period units, co-teacher assignments, per-day class limits, breaks/activities, and the timetable-to-attendance flow.

**Acceptance:** Teachers can enter and update session attendance for their classes, and administrators can review school summaries.

## 5. Weighted Gradebooks and Reports

- [x] Create weighted grade bucket and grade rule tables.
- [x] Add server-side school default weight configuration.
- [x] Add server-side class weight override configuration.
- [ ] Allow teachers to configure class bucket weights in the Class Reports UI.
- [x] Validate active Coursework and Exam bucket weights total exactly 100%.
- [ ] Add a dedicated assessment grade entry and bucket assignment UI.
- [x] Calculate subject totals and class rank from existing grades.
- [ ] Calculate Coursework, Exam, term, and overall averages.
- [ ] Add configurable letter-grade scales.
- [ ] Complete configurable report-card outputs.
- [ ] Add printable term report templates.
- [x] Supabase check confirmed existing grade/classwork/quiz tables.
- [ ] Run `weighted_gradebooks.sql` before using weighted settings APIs.
- [x] Supabase check: existing `grades`, `classwork`, `quizzes`, and `quiz_attempts` confirmed.
- [ ] Run `weighted_gradebooks.sql` in Supabase to create weighted configuration/report tables.

- [ ] Implement Coursework and Exam assessment tiers.
- [ ] Configure weights per subject or school.
- [ ] Map quizzes and assignments to grade categories.
- [ ] Calculate subject totals consistently.
- [ ] Support reporting-period rollups.
- [ ] Create printable term report templates.
- [ ] Add PDF export.
- [ ] Preserve grade-change audit trails.

**Acceptance:** A subject grade uses the configured two-tier weights and produces a repeatable report-card value.

## 6. Data Export and Institutional Controls

- [ ] Add school-level CSV exports.
- [ ] Add report-card PDF exports.
- [ ] Add account, grade, and attendance export options.
- [ ] Add controlled workspace deletion.
- [ ] Document Belmont Academy data ownership and portability.
- [ ] Add administrator export audit records.
- [ ] Confirm sensitive fields are excluded when appropriate.

**Acceptance:** Authorized administrators can export school records and request complete workspace deletion through reviewed controls.

## 7. Production Infrastructure and Email

- [ ] Configure a custom school domain.
- [ ] Configure TLS/SSL.
- [ ] Configure Cloudflare WAF and DDoS protection.
- [ ] Move the app to always-on Render hosting.
- [ ] Configure the managed production database.
- [x] Before production email, revoke and replace the Zoho OAuth refresh token exposed in the staging screenshot; update the Render secret and verify the replacement.
- [ ] Configure verified transactional email.
- [ ] Add account verification.
- [ ] Add password reset.
- [ ] Add system notifications and alert emails.
- [ ] Add uptime, backup, and restore procedures.
- [ ] Document financial receipts and infrastructure spending.

**Acceptance:** The production LMS uses a custom secure domain, persistent hosting, working email flows, backups, and monitored availability.

## 8. Public Website and Admissions Integration — STANDBY

- [ ] Wait until the internal pilot scope is approved.
- [ ] Design the Belmont Academy public website.
- [ ] Add public school announcements and events.
- [ ] Add student achievements and public academic programs.
- [ ] Add the portal login gateway.
- [ ] Add public admissions inquiries.
- [ ] Connect public inquiries to School Administrator review.
- [ ] Do not begin implementation until explicitly approved.

**Status:** Deferred.

## Proposed Implementation Order

1. Confirm the final academic data model.
2. Implement academic school structure.
3. Implement guardian identity and relationships.
4. Implement attendance.
5. Implement CSV onboarding and claim codes.
6. Implement weighted gradebooks and report cards.
7. Implement exports and audit controls.
8. Configure production infrastructure and email.
9. Run Belmont Academy pilot and evaluate reports.
10. Start public website work only after pilot approval.

## Major Architecture Decisions Needed

- [ ] Decide whether Guardian is a new global role or a relationship-only access level.
- [ ] Decide whether claim codes expire and how many attempts are allowed.
- [ ] Decide whether CSV imports create classes automatically or require existing classes.
- [ ] Decide who can edit or revoke Guardian relationships.
- [x] Attendance is recorded per published, scheduled class period.
- [ ] Decide whether Coursework/Exam weights are school-wide, subject-wide, or class-wide.
- [ ] Decide whether report cards are generated on demand or archived per reporting period.
- [ ] Decide how legacy grade fields migrate into the two-tier model.
- [ ] Decide whether public admissions inquiries belong before or after the public website.

## Current File/Area Map

- School and role API: `Code/server.js`
- Existing role helpers: `Code/Modules/authModule.js`
- Existing school settings UI: `Code/Modules/settingsModule.js`
- Existing grade UI: `Code/main.js`
- Existing class and quiz UI: `Code/Modules/classesModule.js`
- Existing database scripts: `Code/Database/`
- Existing normalized schema notes: `Code/Database/normalized_schema.sql`
- Version metadata: `version.json`
