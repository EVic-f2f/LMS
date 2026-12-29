/**
 * Classes Module - Manages class enrollment and teacher-student relationships
 */

const Classes = {
  selectedClassId: null,
  classesLoadRequestId: 0,
  classDetailLoadSequence: 0,
  attendanceSelectedClassId: null,
  selectedAttendanceView: null,
  attendanceSidebarExpanded: false,
  attendanceGridWeeks: 1,
  attendanceGridSaveStates: new Map(),
  attendanceLoadSequence: 0,
  attendanceDataCache: null,
  classWorkspaceSidebarCollapsed: false,
  classWorkspaceDrawerOpen: false,

  escapeHtml(value) {
    return String(value || "").replace(/[&<>"'`=\/]/g, (char) => {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
        '`': '&#96;',
        '/': '&#x2F;'
      }[char];
    });
  },

  async apiRequest(endpoint, { method = 'GET', body } = {}) {
    const token = localStorage.getItem(Auth.SESSION_KEY);
    if (!token) throw new Error('Sign in again to manage classes.');
    const headers = { Authorization: `Bearer ${token}` };
    const schoolId = (typeof App !== 'undefined' && App.currentSchoolId) || Auth.getCurrentUser()?.school_id;
    if (schoolId) headers['X-School-Id'] = schoolId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const response = await fetch(endpoint, {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) })
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('The server returned an invalid response.');
    }
    if (!response.ok) throw new Error(result.error || 'Class request failed.');
    return result;
  },

  validateGradeValue(value) {
    const cleaned = String(value || "").trim();
    if (cleaned === "") return "";
    const numeric = Number(cleaned);
    if (!Number.isFinite(numeric)) return "";
    if (numeric < 0) return "0";
    if (numeric > 100) return "100";
    return String(Math.round(numeric));
  },

  ensureTeacherAccess(user) {
    if (!Auth.isTeacherOrHigher(user)) {
      AppDialogs.alert("Only teachers and administrators can perform this action.");
      return false;
    }
    return true;
  },

  async init() {
    // Initialize the module (add any setup if needed)
  },

  async render() {
    const content = document.getElementById('classes-content');
    if (!content) {
      console.error('classes-content element not found');
      return;
    }

    const currentUser = Auth.getCurrentUser();
    if (!currentUser) {
      content.innerHTML = '<p style="color: red;">Please sign in to view classes.</p>';
      return;
    }

    const requestId = ++this.classesLoadRequestId;
    const keptExisting = UI.beginAsyncUpdate(
      content,
      '<p style="text-align: center; color: #999;">Loading classes...</p>',
      content.dataset.classesLoaded === "true"
    );

    try {
      const classes = await this.apiRequest('/api/classes');
      if (!content.isConnected || requestId !== this.classesLoadRequestId) return;
      if (Auth.isTeacherOrHigher(currentUser)) {
        await this.renderTeacherView(content, currentUser, classes);
      } else {
        await this.renderStudentView(content, currentUser, classes);
      }
      content.dataset.classesLoaded = "true";
      UI.finishAsyncUpdate(content);
    } catch (error) {
      if (!content.isConnected || requestId !== this.classesLoadRequestId) return;
      console.error('Error loading classes:', error);
      UI.failAsyncUpdate(content, error.message || 'Error loading classes. Please try again.', {
        preserveExisting: keptExisting
      });
    }
  },

  async renderStudentView(content, user, classes) {
    const enrolledClasses = classes.filter((classInfo) => classInfo.isEnrolled);
    const availableClasses = classes.filter((classInfo) => !classInfo.isEnrolled);
    const renderCard = (classInfo, enrolled) => `
      <article class="classes-card">
        <div class="classes-card-heading">
          <span class="classes-card-icon icon-mask icon-classes" aria-hidden="true"></span>
          <span class="classes-subject">${this.escapeHtml(classInfo.subject || 'Class')}</span>
        </div>
        <h4>${this.escapeHtml(classInfo.name)}</h4>
        <p class="classes-card-teacher">Teacher <strong>${this.escapeHtml(classInfo.teacher?.name || 'Unknown')}</strong></p>
        <div class="classes-card-meta">
          <span><strong>${Number(classInfo.studentCount) || 0}</strong> students</span>
          ${enrolled ? `<span class="classes-id">ID ${this.escapeHtml(classInfo.id)}</span>` : ''}
        </div>
        ${enrolled
          ? `<button type="button" class="app-primary-button" onclick="Classes.openClassDetail('${this.escapeHtml(classInfo.id)}')">Open class</button>`
          : classInfo.canRequestJoin === false
            ? '<p class="classes-join-disabled">Class join requests are turned off. Contact a School Administrator for enrollment.</p>'
            : `<button type="button" class="app-secondary-button" onclick="Classes.requestJoinClass('${this.escapeHtml(classInfo.id)}')" ${classInfo.hasPendingRequest ? 'disabled' : ''}>${classInfo.hasPendingRequest ? 'Request pending' : `${UI.actionIcon("plus")}Request to join`}</button>`}
      </article>
    `;

    content.innerHTML = `
      <div class="classes-page">
        <section class="classes-hero">
          <div>
            <div class="section-eyebrow">LEARNING SPACE</div>
            <h2>Welcome, ${this.escapeHtml(user.name || 'student')}</h2>
            <p>Your classes, grades, and shared learning resources in one place.</p>
          </div>
          <span class="classes-hero-mark icon-mask icon-classes" aria-hidden="true"></span>
        </section>
        <div class="classes-summary">
          <article><span>ENROLLED</span><strong>${enrolledClasses.length}</strong><small>Classes you can open</small></article>
          <article><span>AVAILABLE</span><strong>${availableClasses.length}</strong><small>Classes at your school</small></article>
        </div>
        <section class="classes-section">
          <div class="classes-section-heading">
            <div><div class="section-eyebrow">YOUR LEARNING</div><h3>My classes</h3></div>
            <span class="classes-count">${enrolledClasses.length}</span>
          </div>
          <div class="classes-grid">
            ${enrolledClasses.length
              ? enrolledClasses.map((classInfo) => renderCard(classInfo, true)).join('')
              : '<p class="classes-empty">You are not enrolled in any classes yet.</p>'}
          </div>
        </section>
        <section class="classes-section">
          <div class="classes-section-heading">
            <div><div class="section-eyebrow">DISCOVER</div><h3>Find a class</h3></div>
            <span class="classes-count">${availableClasses.length}</span>
          </div>
          <div class="classes-grid">
            ${availableClasses.length
              ? availableClasses.map((classInfo) => renderCard(classInfo, false)).join('')
              : '<p class="classes-empty">There are no other classes available right now.</p>'}
          </div>
        </section>
        <section class="classes-section">
          <div class="classes-section-heading">
              <div><div class="section-eyebrow">ACADEMIC PLAN</div><h3>Subject plan</h3></div>
          </div>
          <div data-student-subject-choices><p class="classes-empty">Loading available curricula...</p></div>
        </section>
      </div>
    `;
    this.loadStudentSubjectChoices(content);
  },

  async loadStudentSubjectChoices(content) {
    const panel = content.querySelector("[data-student-subject-choices]");
    if (!panel) return;
    try {
      const result = await this.apiRequest("/api/schools/academic/subject-choices");
      const existingByCurriculum = new Map([...(result.existingChoices || [])].reverse().map((choice) => [
        String(choice.curriculum_id),
        choice
      ]));
      const curricula = result.curricula || [];
      if (!curricula.length) {
        panel.innerHTML = `<p class="classes-empty">${this.escapeHtml(result.automaticEnrollmentMessage || result.placementMessage || "There are no active curricula configured for your school yet.")}</p>`;
        return;
      }
      panel.innerHTML = `${result.automaticEnrollmentMessage ? `<p class="subject-choice-status">${this.escapeHtml(result.automaticEnrollmentMessage)}</p>` : ""}${curricula.map((curriculum) => {
        const existing = existingByCurriculum.get(String(curriculum.id));
        const disabled = existing?.status === "pending" || existing?.status === "approved";
        const required = new Set((curriculum.required_subject_ids || []).map(String));
        const subjectById = new Map((curriculum.subjects || []).map((subject) => [String(subject.id), subject]));
        const renderSubject = (subjectId, groupIndex = "") => {
          const subject = subjectById.get(String(subjectId));
          if (!subject) return "";
          const isRequired = required.has(String(subjectId));
          return `<label class="subject-choice-option">
              <input type="checkbox" data-choice-subject="${this.escapeHtml(subjectId)}" ${groupIndex !== "" ? `data-choice-group="${groupIndex}"` : ""} ${isRequired ? "checked disabled" : ""} ${disabled ? "disabled" : ""}>
              <span>${this.escapeHtml(subject.name || subject.code || "Subject")}${subject.code ? ` <small>${this.escapeHtml(subject.code)}</small>` : ""}${isRequired ? " · Required" : ""}</span>
          </label>`;
        };
        const groupsMarkup = (curriculum.choice_groups || []).map((group, index) => `
          <fieldset class="subject-choice-group" data-choice-group-rule="${index}" data-choice-min="${Number(group.minimum_selections) || 0}" data-choice-max="${Number(group.maximum_selections) || 0}">
              <legend>${this.escapeHtml(group.name || "Choose subjects")} — choose ${Number(group.minimum_selections) || 0} to ${Number(group.maximum_selections) || 0}</legend>
              ${(group.subject_ids || []).map((subjectId) => renderSubject(subjectId, index)).join("")}
          </fieldset>
        `).join("");
        const statusText = existing
          ? existing.status === "pending" ? "Your choices are waiting for School Administrator review."
              : existing.status === "approved" ? "Your subject choices were approved."
                : "Your previous choices were rejected; you may submit updated choices."
          : "";
        return `<article class="subject-choice-card" data-student-curriculum="${this.escapeHtml(curriculum.id)}" data-total-min="${this.escapeHtml(curriculum.minimum_total_subjects ?? "")}" data-total-max="${this.escapeHtml(curriculum.maximum_total_subjects ?? "")}">
          <h4>${this.escapeHtml(curriculum.academic_year_name)} · ${this.escapeHtml(curriculum.level_name)} · ${this.escapeHtml(curriculum.stream_name)}</h4>
          <p>Required: ${(curriculum.required_subject_ids || []).length}. Select within each group and configured total range.</p>
          <div class="subject-choice-options">${(curriculum.required_subject_ids || []).map((id) => renderSubject(id)).join("")}</div>
          ${groupsMarkup}
          <p class="subject-choice-status" data-student-choice-status>${this.escapeHtml(statusText)}</p>
          <button type="button" class="app-primary-button" data-student-choice-submit ${disabled ? "disabled" : ""}>${UI.actionIcon("save")}Submit for approval</button>
        </article>`;
      }).join("")}`;
      panel.onclick = async (event) => {
        const button = event.target.closest("[data-student-choice-submit]");
        if (!button || !panel.contains(button)) return;
        const card = button.closest("[data-student-curriculum]");
        const status = card.querySelector("[data-student-choice-status]");
        const selected = [...card.querySelectorAll("[data-choice-subject]:checked")].map((input) => input.dataset.choiceSubject);
        const invalidGroup = [...card.querySelectorAll("[data-choice-group-rule]")].find((group) => {
          const count = group.querySelectorAll("[data-choice-subject]:checked").length;
          return count < Number(group.dataset.choiceMin) || count > Number(group.dataset.choiceMax);
        });
        const minimum = card.dataset.totalMin === "" ? null : Number(card.dataset.totalMin);
        const maximum = card.dataset.totalMax === "" ? null : Number(card.dataset.totalMax);
        if (invalidGroup || (minimum !== null && selected.length < minimum) || (maximum !== null && selected.length > maximum)) {
          status.textContent = "Your selections do not meet the configured group or total-subject limits.";
          return;
        }
        button.disabled = true;
        status.textContent = "Submitting choices...";
        try {
          await this.apiRequest("/api/schools/academic/subject-choices", {
              method: "POST",
              body: { curriculumId: card.dataset.studentCurriculum, subjectIds: selected }
          });
          await this.loadStudentSubjectChoices(content);
        } catch (error) {
          status.textContent = error.message || "Could not submit choices.";
          button.disabled = false;
        }
      };
    } catch (error) {
      panel.innerHTML = `<p class="classes-empty">${this.escapeHtml(error.message || "Curricula are not available. Contact a School Administrator.")}</p>`;
    }
  },

  async renderTeacherView(content, currentUser, classes) {
    const studentCount = classes.reduce((total, classInfo) => total + (Number(classInfo.studentCount) || 0), 0);
    const pendingCount = classes.reduce((total, classInfo) => total + (classInfo.pendingRequests?.length || 0), 0);
    const canManageJoinRequests = Auth.isSchoolAdministrator(currentUser);
    const classCards = classes.map((classInfo) => `
      <article class="classes-card">
        <div class="classes-card-heading">
          <span class="classes-card-icon icon-mask icon-classes" aria-hidden="true"></span>
          <span class="classes-subject">${this.escapeHtml(classInfo.subject || 'Class')}</span>
        </div>
        <h4>${this.escapeHtml(classInfo.name)}</h4>
        <p class="classes-card-teacher">Teacher <strong>${this.escapeHtml(classInfo.teacher?.name || currentUser.name || 'You')}</strong></p>
        <div class="classes-card-meta">
          <span><strong>${Number(classInfo.studentCount) || 0}</strong> students</span>
          <span class="classes-id">ID ${this.escapeHtml(classInfo.id)}</span>
        </div>
        <button type="button" class="app-primary-button" onclick="Classes.openClassDetail('${this.escapeHtml(classInfo.id)}')">Manage class</button>
        ${canManageJoinRequests ? `<label class="class-join-request-control">Student class requests
          <select aria-label="Student class requests for ${this.escapeHtml(classInfo.name)}" onchange="Classes.updateJoinRequestsSetting('${this.escapeHtml(classInfo.id)}', this.value)">
            <option value="" ${classInfo.allowStudentJoinRequests == null ? "selected" : ""}>Use school setting</option>
            <option value="true" ${classInfo.allowStudentJoinRequests === true ? "selected" : ""}>Allow</option>
            <option value="false" ${classInfo.allowStudentJoinRequests === false ? "selected" : ""}>Turn off</option>
          </select>
        </label>` : ""}
        ${classInfo.pendingRequests?.length ? `
          <details class="classes-requests">
            <summary>${classInfo.pendingRequests.length} pending request${classInfo.pendingRequests.length === 1 ? '' : 's'}</summary>
            <div class="classes-request-list">
              ${classInfo.pendingRequests.map((request) => `
                <div class="classes-request-row">
                  <span>${this.escapeHtml(request.studentName || request.studentEmail)}</span>
                  <div>
                    <button type="button" class="app-secondary-button" onclick="Classes.acceptRequest('${this.escapeHtml(classInfo.id)}', '${this.escapeHtml(request.id)}')">Accept</button>
                    <button type="button" class="app-secondary-button" onclick="Classes.rejectRequest('${this.escapeHtml(classInfo.id)}', '${this.escapeHtml(request.id)}')">Reject</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </details>
        ` : ''}
      </article>
    `).join('');

    content.innerHTML = `
      <div class="classes-page">
        <section class="classes-hero">
          <div>
            <div class="section-eyebrow">TEACHING SPACE</div>
            <h2>Your classes, ${this.escapeHtml(currentUser.name || 'teacher')}</h2>
            <p>Manage your classes, review enrollment requests, and share resources.</p>
          </div>
          <button type="button" class="app-primary-button" onclick="Classes.createNewClass()">${UI.actionIcon("plus")}Create a class</button>
        </section>
        <div class="classes-summary">
          <article><span>YOUR CLASSES</span><strong>${classes.length}</strong><small>Classes you manage</small></article>
          <article><span>STUDENTS</span><strong>${studentCount}</strong><small>Across your classes</small></article>
          <article><span>REQUESTS</span><strong>${pendingCount}</strong><small>Waiting for review</small></article>
        </div>
        <section class="classes-section">
          <div class="classes-section-heading">
            <div><div class="section-eyebrow">CLASSROOMS</div><h3>My classes</h3></div>
            <span class="classes-count">${classes.length}</span>
          </div>
          <div class="classes-grid">
            ${classes.length ? classCards : '<p class="classes-empty">You are not teaching any classes yet. Create one to get started.</p>'}
          </div>
        </section>
      </div>
    `;
  },

  async openClassDetail(classId) {
    const content = document.getElementById("class-detail-content");
    const sameClass = content?.dataset.classDetailId === String(classId)
      && Boolean(content.querySelector(".class-workspace-layout"));
    const activeTab = sameClass
      ? content.querySelector(".class-tab-btn.active")?.dataset.tab
      : null;
    this.selectedClassId = classId;
    UI.openTab(null, 'ClassDetail');
    if (sameClass) {
      try {
        await this.refreshCurrentDetail(activeTab);
      } catch (e) {
        console.error('openClassDetail refresh error:', e);
      }
      return;
    }

    try {
      await this.renderClassDetail();
    } catch (e) {
      console.error('openClassDetail error:', e);
    }
  },

  async refreshCurrentDetail(tabName) {
    const content = document.getElementById("class-detail-content");
    if (!content?.querySelector(".class-workspace-layout")) {
      await this.renderClassDetail();
      if (tabName) this.switchClassTab(tabName);
      return;
    }

    if (tabName === "attendance") {
      await this.loadClassAttendance(this.selectedClassId, { preserveExisting: true });
    } else if (tabName === "classwork") {
      await Promise.all([
        this.loadClassQuizzes(this.selectedClassId),
        this.loadClassFiles(this.selectedClassId)
      ]);
    } else if (tabName === "reports") {
      await this.loadClassReports(this.selectedClassId);
    } else {
      await this.renderClassDetail();
      if (tabName) this.switchClassTab(tabName);
    }
  },


  async renderClassDetail() {
    const content = document.getElementById('class-detail-content');
    if (!content) {
      console.error('class-detail-content element not found');
      return;
    }

    const currentUser = Auth.getCurrentUser();
    if (!currentUser) {
      content.innerHTML = '<p style="color: red;">Please sign in to view class details.</p>';
      return;
    }

    const classId = String(this.selectedClassId || "");
    const requestId = ++this.classDetailLoadSequence;
    const preserveExisting = content.dataset.classDetailId === classId
      && Boolean(content.querySelector(".class-workspace-layout"));
    const keptExisting = UI.beginAsyncUpdate(
      content,
      '<p class="muted">Loading class details...</p>',
      preserveExisting
    );
    let classInfo;
    try {
      classInfo = await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}`);
    } catch (error) {
      if (content.isConnected && requestId === this.classDetailLoadSequence) {
        UI.failAsyncUpdate(content, error.message || 'Failed to load class details.', {
          preserveExisting: keptExisting
        });
      }
      throw error;
    }
    if (!content.isConnected || requestId !== this.classDetailLoadSequence || classId !== String(this.selectedClassId || "")) return;
    this.selectedClass = classInfo;
    this.canManageSelectedClass = Boolean(classInfo.canManage);
    this.quizGradeFields = new Set(classInfo.quizGradeFields || []);
    const teacher = classInfo.teacher || { name: 'Unknown' };
    const enrolledStudents = classInfo.students || [];
    const attendanceViews = classInfo.canManage
      ? ["take", "timetable", "summary", "sessions"]
      : ["summary", "sessions"];
    const selectedClassKey = String(this.selectedClassId);
    if (this.attendanceSelectedClassId !== selectedClassKey || !attendanceViews.includes(this.selectedAttendanceView)) {
      this.attendanceSelectedClassId = selectedClassKey;
      this.selectedAttendanceView = classInfo.canManage ? "take" : "summary";
      this.attendanceSidebarExpanded = false;
    }

    const header = `
      <section class="class-detail-hero">
        <div class="class-detail-heading">
          <button type="button" class="app-secondary-button class-back-button" onclick="Classes.goBackToClasses()">${UI.actionIcon("back")}Back to classes</button>
          <div class="class-detail-title">
            <h2>${this.escapeHtml(classInfo.name)}</h2>
            <p>${this.escapeHtml(classInfo.subject || 'Class')} <span aria-hidden="true">·</span> Taught by ${this.escapeHtml(teacher.name)}</p>
          </div>
        </div>
        <div class="class-detail-meta">
          <span><small>STUDENTS</small><strong>${enrolledStudents.length}</strong></span>
          <span><small>CLASS ID</small><strong>${this.escapeHtml(classInfo.id)}</strong></span>
        </div>
      </section>
    `;

    const renderClassSectionButton = (tab, label, icon) => `
      <button type="button" class="class-tab-btn class-workspace-nav-button${tab === "grades" ? " active" : ""}" data-tab="${tab}" aria-label="${label}" title="${label}"${tab === "grades" ? ' aria-current="page"' : ""} onclick="Classes.switchClassTab('${tab}')">
        ${UI.workspaceIcon(icon)}
        <span class="class-workspace-nav-label">${label}</span>
      </button>
    `;
    const attendanceNavItems = attendanceViews.map((view) => {
      const labels = {
        take: "Take attendance",
        timetable: "Timetable periods",
        summary: "Student summary",
        sessions: "Past sessions"
      };
      return `<button type="button" class="class-attendance-subtab${view === this.selectedAttendanceView ? " active" : ""}" data-attendance-view="${view}" aria-label="${labels[view]}" title="${labels[view]}"${view === this.selectedAttendanceView ? ' aria-current="page"' : ""} onclick="Classes.switchAttendanceView('${view}')">${labels[view]}</button>`;
    }).join("");
    const attendanceExpanded = Boolean(this.attendanceSidebarExpanded);
    const sidebarCollapsed = this.classWorkspaceSidebarCollapsed;
    const classWorkspaceSidebar = `
      <aside class="class-workspace-sidebar${sidebarCollapsed ? " is-collapsed" : ""}${this.classWorkspaceDrawerOpen ? " is-open" : ""}" id="class-workspace-sidebar" aria-label="Class sections">
        <div class="class-workspace-sidebar-header">
          <div class="class-workspace-sidebar-title">
            <div class="section-eyebrow">CLASS WORKSPACE</div>
            <h2>Class sections</h2>
          </div>
          <button type="button" class="class-workspace-sidebar-toggle" aria-label="${sidebarCollapsed ? "Expand" : "Collapse"} class sections" title="${sidebarCollapsed ? "Expand" : "Collapse"} class sections" aria-expanded="${!sidebarCollapsed}" aria-controls="class-workspace-sidebar" onclick="Classes.toggleClassWorkspaceSidebar()">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
          </button>
        </div>
        <nav class="class-workspace-nav" aria-label="Class sections">
          ${renderClassSectionButton("grades", "Grades", "grades")}
          ${classInfo.canManage ? renderClassSectionButton("reports", "Reports", "reports") : ""}
          <div class="class-sidebar-attendance-group">
            <button type="button" class="class-tab-btn class-workspace-nav-button class-workspace-attendance-toggle" data-tab="attendance" aria-label="Attendance" title="Attendance" aria-expanded="${attendanceExpanded}" aria-controls="class-attendance-subnav" onclick="Classes.toggleAttendanceSections()">
              ${UI.workspaceIcon("attendance")}
              <svg class="class-sidebar-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></path></svg>
              <span class="class-workspace-nav-label">Attendance</span>
            </button>
            <div class="class-attendance-subnav${attendanceExpanded ? " is-open" : ""}" id="class-attendance-subnav" aria-hidden="${!attendanceExpanded}"${attendanceExpanded ? "" : " hidden"}>
              <div class="class-attendance-subnav-inner">${attendanceNavItems}</div>
            </div>
          </div>
          ${renderClassSectionButton("classwork", "Files & resources", "resources")}
        </nav>
      </aside>
    `;
    const classWorkspaceLayout = (tabContent) => `
      <div class="class-workspace-layout">
        <button type="button" class="class-workspace-mobile-toggle" aria-expanded="${this.classWorkspaceDrawerOpen}" aria-controls="class-workspace-sidebar" onclick="Classes.toggleClassWorkspaceDrawer()">
          <span class="icon-mask icon-classes" aria-hidden="true"></span>Sections
        </button>
        <div class="class-workspace-sidebar-backdrop${this.classWorkspaceDrawerOpen ? " is-open" : ""}" aria-hidden="true" onclick="Classes.setClassWorkspaceDrawerOpen(false)"></div>
        ${classWorkspaceSidebar}
        <div class="class-workspace-main">
          ${header}
          ${tabContent}
        </div>
      </div>
    `;
    const classworkTabContent = this.renderClassworkTab(classInfo.canManage);
    const attendanceTabContent = this.renderAttendanceTab();

    if (Auth.isTeacherOrHigher(currentUser)) {
      const rows = enrolledStudents.length > 0
        ? enrolledStudents.map(student => {
            const studentGrades = (classInfo.studentGrades && classInfo.studentGrades[String(student.email).toLowerCase()]) || {};
            return `
              <tr data-email="${this.escapeHtml(student.email)}">
                <td>${this.escapeHtml(student.name)}</td>
                ${Table.gradeFields.map(field => {
                  const quizField = this.quizGradeFields.has(field);
                  return `<td contenteditable="${quizField ? 'false' : 'true'}" class="grade-cell${quizField ? ' quiz-grade-cell' : ''}" data-field="${this.escapeHtml(field)}" aria-label="${this.escapeHtml(`${student.name} ${field}`)}"${quizField ? ' title="Calculated from submitted quizzes"' : ''}>${this.escapeHtml(studentGrades[field] ?? '')}</td>`;
                }).join('')}
              </tr>
            `;
          }).join('')
        : '';

      const gradesTabContent = `
        <section id="class-tab-grades" class="class-tab-content">
          <div class="class-detail-card">
            <div class="class-detail-section-heading">
              <div><div class="section-eyebrow">ASSESSMENT</div><h3>Student grades</h3></div>
              <span class="classes-count">${enrolledStudents.length}</span>
            </div>
            ${enrolledStudents.length > 0 ? `
              <div class="class-table-wrap">
                <table id="class-grades-table" class="class-grade-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      ${Table.gradeFields.map(field => `<th>${this.escapeHtml(field)}${this.quizGradeFields.has(field) ? '<small class="quiz-grade-indicator">Quiz average</small>' : ''}</th>`).join('')}
                    </tr>
                  </thead>
                  <tbody>${rows}</tbody>
                </table>
              </div>
              ${Table.gradeFields.some((field) => !this.quizGradeFields.has(field)) ? `
                <div class="class-detail-actions">
                  <button type="button" onclick="Classes.saveClassGrades()" class="app-primary-button">${UI.actionIcon("save")}Save grades</button>
                </div>
              ` : ''}
            ` : '<p class="class-detail-empty">No students are currently enrolled in this class.</p>'}
          </div>
        </section>
      `;

      const reportsTabContent = `
        <section id="class-tab-reports" class="class-tab-content" hidden>
          <div class="class-detail-card">
            <div class="class-detail-section-heading">
              <div><div class="section-eyebrow">REPORT CARD</div><h3>Weighted class reports</h3></div>
            </div>
            <p class="class-detail-empty" data-class-report-status>Loading weighted report totals...</p>
            <div class="class-table-wrap" data-class-report-table hidden></div>
          </div>
        </section>
      `;

      content.innerHTML = classWorkspaceLayout(`
        ${gradesTabContent}
        ${reportsTabContent}
        ${attendanceTabContent}
        ${classworkTabContent}
      `);

      const gradeCells = content.querySelectorAll('#class-grades-table .grade-cell');
      gradeCells.forEach(cell => cell.addEventListener('input', (event) => Validation.validateScore(event)));
    } else {
      const allGrades = classInfo.studentGrades || {};
      const emailKey = Object.keys(allGrades).find((email) =>
        String(email).toLowerCase() === String(currentUser.email).toLowerCase()
      );
      const studentGrades = emailKey ? allGrades[emailKey] : {};
      const visibleGradeFields = Table.gradeFields.filter((field) =>
        !(classInfo.hiddenQuizGradeFields || []).includes(field)
      );
      const gradeRows = visibleGradeFields.map((field) => `
        <tr><th>${this.escapeHtml(field)}</th><td>${this.escapeHtml(studentGrades[field] ?? '')}</td></tr>
      `).join('');
      const hasGrades = visibleGradeFields.some((field) =>
        studentGrades[field] !== undefined && studentGrades[field] !== null && String(studentGrades[field]).trim() !== ''
      );
      content.innerHTML = classWorkspaceLayout(`
        <section id="class-tab-grades" class="class-tab-content">
          <div class="class-detail-card">
            <div class="class-detail-section-heading">
              <div><div class="section-eyebrow">ASSESSMENT</div><h3>Your grades</h3></div>
            </div>
            ${visibleGradeFields.length && hasGrades ? `
              <div class="class-table-wrap">
                <table class="class-grade-table student-grades-table">
                  <thead><tr><th>Assessment</th><th>Grade</th></tr></thead>
                  <tbody>${gradeRows}</tbody>
                </table>
              </div>
            ` : '<p class="class-detail-empty">Your grades will appear here.</p>'}
          </div>
        </section>
        ${attendanceTabContent}
        ${classworkTabContent}
      `);
    }

    const uploadInput = content.querySelector('#classwork-upload-input');
    const addSelect = content.querySelector('#classwork-add-select');
    addSelect?.addEventListener('change', () => {
      const action = addSelect.value;
      addSelect.value = '';
      if (action === 'quiz') this.openQuizEditor();
      if (action === 'file') uploadInput?.click();
    });
    uploadInput?.addEventListener('change', () => this.uploadClassFiles(uploadInput.files));
    content.dataset.classDetailId = classId;
    UI.finishAsyncUpdate(content);
  },

  renderClassworkTab(canManage) {
    return `
      <section id="class-tab-classwork" class="class-tab-content" hidden>
        <div class="class-detail-card">
          <div class="class-detail-section-heading">
            <div><div class="section-eyebrow">SHARED MATERIALS</div><h3>Files &amp; resources</h3></div>
            ${canManage ? `
              <div class="class-upload-controls">
                <input id="classwork-upload-input" type="file" multiple hidden>
                <select id="classwork-add-select" class="class-resource-add" aria-label="Add to class resources">
                  <option value="">Add…</option>
                  <option value="quiz">Quiz</option>
                  <option value="file">File</option>
                </select>
              </div>
            ` : ''}
          </div>
          <p id="classwork-upload-status" class="class-upload-status" aria-live="polite"></p>
          <section class="class-resource-section" aria-labelledby="class-quizzes-heading">
            <h4 id="class-quizzes-heading">Quizzes</h4>
            <div id="classwork-quizzes-list" class="class-quiz-list" aria-live="polite">
              <p class="class-detail-empty">Loading quizzes…</p>
            </div>
          </section>
          <section class="class-resource-section" aria-labelledby="class-files-heading">
            <h4 id="class-files-heading">Files</h4>
            <div id="classwork-files-list" class="class-file-list" aria-live="polite">
              <p class="class-detail-empty">Loading files…</p>
            </div>
          </section>
        </div>
      </section>
    `;
  },

  renderAttendanceTab() {
    return `
      <section id="class-tab-attendance" class="class-tab-content" hidden>
        <div data-class-attendance-content><p class="class-detail-empty">Loading attendance…</p></div>
      </section>
    `;
  },

  formatAttendanceDate(value) {
    if (!value) return "—";
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  },

  getNextAttendanceDate(dayOfWeek, fromDate = new Date()) {
    const targetDay = Number(dayOfWeek);
    if (!Number.isInteger(targetDay) || targetDay < 0 || targetDay > 6) {
      throw new RangeError("Attendance schedule must use a weekday from 0 to 6.");
    }
    const date = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate(), 12);
    date.setDate(date.getDate() + ((targetDay - date.getDay() + 7) % 7));
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  },

  formatAttendanceTime(value) {
    return String(value || "").slice(0, 5);
  },

  getAttendanceGridStartDate(classId, meetings) {
    const today = new Date();
    const todayValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const savedDate = localStorage.getItem(`attendance-grid-start:${classId}`);
    if (savedDate && /^\d{4}-\d{2}-\d{2}$/.test(savedDate)) {
      const savedDateParts = savedDate.split("-").map(Number);
      const parsedSavedDate = new Date(`${savedDate}T12:00:00`);
      if (!Number.isNaN(parsedSavedDate.getTime())
        && parsedSavedDate.getFullYear() === savedDateParts[0]
        && parsedSavedDate.getMonth() + 1 === savedDateParts[1]
        && parsedSavedDate.getDate() === savedDateParts[2]) return savedDate;
    }
    const nextMeetingDates = [...new Set(meetings.map((meeting) => {
      const yearStart = meeting.academic_year_start_date || todayValue;
      const fromDate = yearStart > todayValue ? new Date(`${yearStart}T12:00:00`) : today;
      const nextDate = this.getNextAttendanceDate(meeting.day_of_week, fromDate);
      return meeting.academic_year_end_date && nextDate > meeting.academic_year_end_date ? null : nextDate;
    }).filter(Boolean))].sort();
    return nextMeetingDates[0] || todayValue;
  },

  buildAttendanceGridMeetings(meetings, startDate, weeks) {
    const start = new Date(`${startDate}T12:00:00`);
    if (Number.isNaN(start.getTime())) return [];
    const dates = [];
    for (let offset = 0; offset < weeks * 7; offset += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + offset);
      const sessionDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      meetings.filter((meeting) => meeting.day_of_week === date.getDay()
        && (!meeting.academic_year_start_date || sessionDate >= meeting.academic_year_start_date)
        && (!meeting.academic_year_end_date || sessionDate <= meeting.academic_year_end_date)).forEach((meeting) => {
        dates.push({ ...meeting, session_date: sessionDate });
      });
    }
    return dates;
  },

  updateAttendanceGridSaveStatus(element, classId) {
    if (!element?.isConnected) return;
    const states = [...this.attendanceGridSaveStates.values()]
      .filter((state) => !classId || state.cellState?.class_id === classId);
    const pending = states.some((state) => state.timer || state.inFlight || state.dirty);
    if (pending) {
      element.textContent = "Saving changes…";
      element.classList.remove("is-error");
      return;
    }
    const failed = states.find((state) => state.error);
    if (failed) {
      element.textContent = `Could not save: ${failed.error}`;
      element.classList.add("is-error");
      return;
    }
    element.textContent = "All changes saved";
    element.classList.remove("is-error");
  },

  scheduleAttendanceGridSave(classId, cellState, sessionsByScheduleDate, statusElement) {
    const key = `${classId}:${cellState.schedule_period_id}:${cellState.session_date}:${cellState.student_id}`;
    let state = this.attendanceGridSaveStates.get(key);
    if (!state) {
      state = { timer: null, inFlight: null, dirty: false, version: 0, error: null };
      this.attendanceGridSaveStates.set(key, state);
    }
    state.cellState = cellState;
    state.class_id = classId;
    state.sessionsByScheduleDate = sessionsByScheduleDate;
    state.statusElement = statusElement;
    state.version += 1;
    state.dirty = true;
    state.error = null;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => this.flushAttendanceGridSave(key), 400);
    this.updateAttendanceGridSaveStatus(statusElement, classId);
  },

  async flushAttendanceGridSave(key) {
    const state = this.attendanceGridSaveStates.get(key);
    if (!state) return;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (state.inFlight) {
      await state.inFlight;
      if (this.attendanceGridSaveStates.has(key) && (state.timer || state.dirty)) {
        return this.flushAttendanceGridSave(key);
      }
      return;
    }
    if (!state.dirty) return;

    const version = state.version;
    const cell = { ...state.cellState };
    state.dirty = false;
    state.inFlight = (async () => {
      if (!cell.session_id && (cell.status || cell.note)) {
        const created = await this.apiRequest(`/api/classes/${encodeURIComponent(cell.class_id)}/attendance/sessions`, {
          method: "POST",
          body: {
            schedulePeriodId: cell.schedule_period_id,
            sessionDate: cell.session_date
          }
        });
        cell.session_id = created.session.id;
        state.cellState.session_id = created.session.id;
        state.sessionsByScheduleDate.set(`${cell.schedule_period_id}:${cell.session_date}`, created.session);
      }
      if (!cell.session_id) return;
      await this.apiRequest(`/api/classes/${encodeURIComponent(cell.class_id)}/attendance/sessions/${encodeURIComponent(cell.session_id)}/records`, {
        method: "PATCH",
        body: {
          studentId: cell.student_id,
          status: cell.status || null,
          note: cell.note
        }
      });
    })();

    try {
      await state.inFlight;
      state.error = null;
      if (this.attendanceDataCache?.classId === state.class_id) {
        this.attendanceDataCache = null;
      }
    } catch (error) {
      state.error = error.message || "Attendance could not be saved.";
    } finally {
      state.inFlight = null;
      if (state.version !== version || state.dirty) {
        state.dirty = true;
        void this.flushAttendanceGridSave(key);
      } else if (!state.error) {
        this.attendanceGridSaveStates.delete(key);
      }
      this.updateAttendanceGridSaveStatus(state.statusElement, state.class_id);
    }
  },

  async flushAttendanceGridSaves(classId) {
    while (true) {
      const pendingKeys = [...this.attendanceGridSaveStates.entries()]
        .filter(([, state]) => (!classId || state.class_id === classId) && (state.timer || state.inFlight || state.dirty))
        .map(([key]) => key);
      if (!pendingKeys.length) {
        return ![...this.attendanceGridSaveStates.values()]
          .some((state) => (!classId || state.class_id === classId) && state.error);
      }
      await Promise.all(pendingKeys.map((key) => this.flushAttendanceGridSave(key)));
    }
  },

  groupAttendanceSchedules(schedules) {
    const dayGroups = new Map();
    for (const schedule of schedules || []) {
      const dayOfWeek = Number(schedule.day_of_week);
      if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) continue;
      if (!dayGroups.has(dayOfWeek)) {
        dayGroups.set(dayOfWeek, { day_of_week: dayOfWeek, timetableGroups: new Map(), sessions: [] });
      }
      const dayGroup = dayGroups.get(dayOfWeek);
      const timetableKey = `${schedule.timetable_id || ""}:${schedule.active ? "published" : "archived"}`;
      if (!dayGroup.timetableGroups.has(timetableKey)) dayGroup.timetableGroups.set(timetableKey, []);
      dayGroup.timetableGroups.get(timetableKey).push(schedule);
    }

    for (const dayGroup of dayGroups.values()) {
      for (const periods of dayGroup.timetableGroups.values()) {
        periods.sort((left, right) =>
          Number(left.period_order || 0) - Number(right.period_order || 0)
          || String(left.starts_at || "").localeCompare(String(right.starts_at || ""))
        );
        let session = null;
        for (const period of periods) {
          const previous = session?.periods[session.periods.length - 1];
          const isConsecutive = previous
            && Number(period.period_order) === Number(previous.period_order) + 1
            && this.formatAttendanceTime(previous.ends_at) === this.formatAttendanceTime(period.starts_at);
          if (!isConsecutive) {
            session = {
              timetable_id: period.timetable_id,
              active: Boolean(period.active),
              starts_at: period.starts_at,
              ends_at: period.ends_at,
              periods: [period]
            };
            dayGroup.sessions.push(session);
          } else {
            session.periods.push(period);
            session.ends_at = period.ends_at;
          }
        }
      }
      dayGroup.timetableGroups.clear();
      dayGroup.sessions.sort((left, right) =>
        String(left.starts_at || "").localeCompare(String(right.starts_at || ""))
        || Number(right.active) - Number(left.active)
      );
    }

    return [...dayGroups.values()].sort((left, right) =>
      ((left.day_of_week + 6) % 7) - ((right.day_of_week + 6) % 7)
    );
  },

  async loadClassAttendance(classId, { preserveExisting = false, useCachedData = false, refreshCached = false } = {}) {
    const container = document.querySelector("#class-tab-attendance [data-class-attendance-content]");
    if (!container || !classId) return;
    const requestSequence = ++this.attendanceLoadSequence;
    const cachedData = useCachedData && this.attendanceDataCache?.classId === classId
      ? this.attendanceDataCache.data
      : null;
    if (cachedData) {
      if (!container.isConnected || classId !== this.selectedClassId || requestSequence !== this.attendanceLoadSequence) return;
      container.removeAttribute("aria-busy");
      if (cachedData.canManage) this.renderTeacherAttendance(container, classId, cachedData);
      else this.renderStudentAttendance(container, cachedData);
      if (refreshCached) {
        await this.loadClassAttendance(classId, { preserveExisting: true });
      }
      return;
    }

    const keepExisting = preserveExisting && Boolean(container.querySelector("[data-attendance-view]"));
    container.setAttribute("aria-busy", "true");
    if (!keepExisting) {
      container.innerHTML = '<p class="class-detail-empty">Loading attendance…</p>';
    } else {
      const saveStatus = container.querySelector("[data-attendance-grid-save-status]");
      if (saveStatus) {
        saveStatus.textContent = "Updating attendance…";
        saveStatus.classList.remove("is-error");
      }
    }
    try {
      const data = await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/attendance`);
      if (!container.isConnected || classId !== this.selectedClassId || requestSequence !== this.attendanceLoadSequence) return;
      this.attendanceDataCache = { classId, data };
      if (data.canManage) this.renderTeacherAttendance(container, classId, data);
      else this.renderStudentAttendance(container, data);
    } catch (error) {
      if (!container.isConnected || classId !== this.selectedClassId || requestSequence !== this.attendanceLoadSequence) return;
      const message = error.message || "Could not load attendance.";
      if (keepExisting) {
        const saveStatus = container.querySelector("[data-attendance-grid-save-status]");
        if (saveStatus) {
          saveStatus.textContent = `Could not update attendance: ${message}`;
          saveStatus.classList.add("is-error");
        } else {
          const errorStatus = document.createElement("p");
          errorStatus.className = "class-detail-empty class-attendance-error";
          errorStatus.dataset.attendanceRefreshError = "true";
          errorStatus.setAttribute("role", "status");
          errorStatus.textContent = `Could not update attendance: ${message}`;
          container.prepend(errorStatus);
        }
      } else {
        container.innerHTML = `<p class="class-detail-empty class-attendance-error">${this.escapeHtml(message)}</p>`;
      }
    } finally {
      if (container.isConnected && requestSequence === this.attendanceLoadSequence) {
        container.removeAttribute("aria-busy");
      }
    }
  },

  renderTeacherAttendance(container, classId, data) {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const selectedView = this.selectedAttendanceView || "take";
    const schedules = data.schedulePeriods || [];
    const activeSchedules = schedules.filter((schedule) => schedule.active);
    const groupedSchedules = this.groupAttendanceSchedules(schedules);
    const meetingBlocks = this.groupAttendanceSchedules(activeSchedules).flatMap((dayGroup) =>
      dayGroup.sessions.map((session) => {
        const firstPeriod = session.periods[0];
        const lastPeriod = session.periods[session.periods.length - 1];
        return {
          ...session,
          day_of_week: Number(dayGroup.day_of_week),
          schedule_period_id: String(firstPeriod.id),
          academic_year_start_date: firstPeriod.academic_year_start_date || null,
          academic_year_end_date: firstPeriod.academic_year_end_date || null,
          periodLabel: session.periods.length === 1
            ? firstPeriod.label || `Period ${firstPeriod.period_order || ""}`
            : `Periods ${firstPeriod.period_order}–${lastPeriod.period_order}`
        };
      })
    );
    const summaries = data.summaries || [];
    const sessions = data.sessions || [];
    const records = data.records || [];
    const students = data.students || [];
    const scheduleById = new Map(schedules.map((schedule) => [String(schedule.id), schedule]));
    const sessionsByScheduleDate = new Map(sessions.map((session) => [
      `${String(session.schedule_period_id)}:${session.session_date}`,
      session
    ]));
    const recordsBySessionStudent = new Map(records.map((record) => [
      `${String(record.session_id)}:${String(record.student_id)}`,
      record
    ]));
    const scheduleLabel = (schedule) =>
      `${days[Number(schedule.day_of_week)] || "Day"} · ${this.formatAttendanceTime(schedule.starts_at)}–${this.formatAttendanceTime(schedule.ends_at)}`;
    const startDate = this.getAttendanceGridStartDate(classId, meetingBlocks);
    const weekCount = [1, 2, 3, 4].includes(Number(this.attendanceGridWeeks))
      ? Number(this.attendanceGridWeeks)
      : 1;
    this.attendanceGridWeeks = weekCount;
    const gridMeetings = this.buildAttendanceGridMeetings(meetingBlocks, startDate, weekCount);
    const attendanceStatusOptions = [
      { value: "", code: "—", label: "Not marked" },
      { value: "present", code: "P", label: "Present" },
      { value: "absent", code: "A", label: "Absent" },
      { value: "late", code: "L", label: "Late" },
      { value: "excused", code: "E", label: "Excused" }
    ];
    const attendanceStatusCodes = Object.fromEntries(
      attendanceStatusOptions.filter((option) => option.value).map((option) => [option.value, option.code])
    );
    const cellStates = new Map();
    const gridMeetingsWithKeys = gridMeetings.map((meeting) => ({
      ...meeting,
      key: `${meeting.schedule_period_id}:${meeting.session_date}`,
      dateLabel: new Date(`${meeting.session_date}T12:00:00`).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric"
      }),
      timeLabel: `${this.formatAttendanceTime(meeting.starts_at)}–${this.formatAttendanceTime(meeting.ends_at)}`
    }));
    const getCellState = (student, meeting) => {
      const periodEntries = meeting.periods.map((period) => {
        const session = sessionsByScheduleDate.get(`${String(period.id)}:${meeting.session_date}`);
        if (!session) return null;
        const record = recordsBySessionStudent.get(`${String(session.id)}:${String(student.id)}`);
        return record ? { ...record, session_id: session.id, schedule_period_id: String(period.id) } : null;
      }).filter(Boolean);
      const orderedRecords = [...periodEntries].sort((left, right) =>
        new Date(left.updated_at || 0).getTime() - new Date(right.updated_at || 0).getTime()
      );
      const latestRecord = orderedRecords[orderedRecords.length - 1] || null;
      const canonicalRecord = periodEntries.find((record) => record.schedule_period_id === meeting.schedule_period_id) || null;
      const canonicalSession = sessionsByScheduleDate.get(`${meeting.schedule_period_id}:${meeting.session_date}`);
      const statuses = new Set(periodEntries.map((record) => record.status).filter(Boolean));
      const canonicalIsNewest = canonicalRecord
        && new Date(canonicalRecord.updated_at || 0).getTime() >= new Date(latestRecord?.updated_at || 0).getTime();
      const conflictingLegacyMarks = statuses.size > 1 && !canonicalIsNewest;
      const selectedRecord = conflictingLegacyMarks ? null : canonicalIsNewest ? canonicalRecord : latestRecord;
      const state = {
        class_id: classId,
        student_id: String(student.id),
        session_date: meeting.session_date,
        schedule_period_id: meeting.schedule_period_id,
        session_id: conflictingLegacyMarks
          ? canonicalSession?.id || null
          : selectedRecord?.session_id || canonicalSession?.id || null,
        status: conflictingLegacyMarks ? "" : selectedRecord?.status || "",
        note: selectedRecord?.note || latestRecord?.note || "",
        conflictingLegacyMarks
      };
      const key = `${state.student_id}:${meeting.key}`;
      state.key = key;
      cellStates.set(key, state);
      return state;
    };
    const cellStatesByStudentMeeting = new Map();
    students.forEach((student) => gridMeetingsWithKeys.forEach((meeting) => {
      const state = getCellState(student, meeting);
      cellStatesByStudentMeeting.set(`${String(student.id)}:${meeting.key}`, state);
    }));
    const initialMarkedCount = [...cellStates.values()].filter((state) => Boolean(state.status)).length;
    container.innerHTML = `
      <section class="class-attendance-section class-attendance-view" data-attendance-view="timetable"${selectedView === "timetable" ? "" : " hidden"}>
        <h4>Timetable periods</h4>
        <div class="class-attendance-schedule-list">
          ${groupedSchedules.length ? groupedSchedules.map((dayGroup) => `
            <div class="class-attendance-schedule-row">
              <strong class="class-attendance-schedule-day">${this.escapeHtml(days[dayGroup.day_of_week])}</strong>
              <div class="class-attendance-schedule-sessions">${dayGroup.sessions.map((session) => {
                const firstPeriod = session.periods[0];
                const lastPeriod = session.periods[session.periods.length - 1];
                const periodLabel = session.periods.length === 1
                  ? firstPeriod.label || `Period ${firstPeriod.period_order || ""}`
                  : `Periods ${firstPeriod.period_order}–${lastPeriod.period_order}`;
                return `<div class="class-attendance-schedule-session">
                  <strong>${this.escapeHtml(`${this.formatAttendanceTime(session.starts_at)}–${this.formatAttendanceTime(session.ends_at)}`)}</strong>
                  <small>${this.escapeHtml(periodLabel)} · ${session.active ? "Published" : "Archived"}</small>
                </div>`;
              }).join("")}</div>
            </div>
          `).join("") : '<p class="class-detail-empty">No published timetable periods are set for this class.</p>'}
        </div>
      </section>
      <section class="class-attendance-section class-attendance-view" data-attendance-view="take"${selectedView === "take" ? "" : " hidden"}>
        <div class="class-attendance-grid-heading">
          <div><h4>Attendance grid</h4><p>Choose marks in the table; changes save automatically.</p></div>
          <p class="class-attendance-grid-save-status" data-attendance-grid-save-status role="status" aria-live="polite">All changes saved</p>
        </div>
        <div class="class-attendance-grid-toolbar">
          <label><span>Start date</span><input type="date" data-attendance-grid-start value="${this.escapeHtml(startDate)}"></label>
          <div class="class-attendance-grid-week-control" role="group" aria-label="Attendance date range">
            ${[1, 2, 3, 4].map((weeks) => `<button type="button" class="${weeks === weekCount ? "is-active" : ""}" data-attendance-grid-weeks="${weeks}" aria-pressed="${weeks === weekCount}">${weeks} ${weeks === 1 ? "week" : "weeks"}</button>`).join("")}
          </div>
          <p data-attendance-grid-count>${initialMarkedCount} marked · ${cellStates.size - initialMarkedCount} not marked</p>
        </div>
        ${meetingBlocks.length && gridMeetingsWithKeys.length ? `
          <div class="class-attendance-grid-layout">
            <div class="class-attendance-grid-table-wrap">
              <table class="class-grade-table class-attendance-grid-table">
                <thead><tr><th scope="col">Student</th>${gridMeetingsWithKeys.map((meeting) => `
                  <th scope="col"><span>${this.escapeHtml(meeting.dateLabel)}</span><small>${this.escapeHtml(meeting.timeLabel)}</small><small>${this.escapeHtml(meeting.periodLabel)}</small></th>
                `).join("")}</tr></thead>
                <tbody>${students.length ? students.map((student, studentIndex) => `
                  <tr><th scope="row">${this.escapeHtml(student.name)}</th>${gridMeetingsWithKeys.map((meeting, meetingIndex) => {
                    const state = cellStatesByStudentMeeting.get(`${String(student.id)}:${meeting.key}`);
                    const ariaLabel = `Attendance for ${student.name} on ${meeting.dateLabel}`;
                    const selectedStatus = attendanceStatusOptions.find((option) => option.value === state.status);
                    const title = state.conflictingLegacyMarks
                      ? "Earlier per-period attendance marks differ. Select this cell, then use its arrow to resolve them."
                      : "Click to select this cell. Use its arrow to choose a status, or press P, A, L, or E.";
                    return `<td><div class="class-attendance-grid-cell-wrap">
                      <button type="button" class="class-attendance-grid-cell" data-grid-cell-key="${this.escapeHtml(state.key)}" data-meeting-key="${this.escapeHtml(meeting.key)}" data-row-index="${studentIndex}" data-column-index="${meetingIndex}" data-value="${this.escapeHtml(state.status)}" data-cell-label="${this.escapeHtml(ariaLabel)}" aria-label="${this.escapeHtml(`${ariaLabel}, ${selectedStatus?.label || "Not marked"}`)}" title="${this.escapeHtml(title)}">${attendanceStatusCodes[state.status] || ""}</button>
                      <button type="button" class="class-attendance-grid-chevron" aria-label="Change attendance for ${this.escapeHtml(student.name)} on ${this.escapeHtml(meeting.dateLabel)}" aria-expanded="false" title="Choose attendance status">⌄</button>
                      <div class="class-attendance-grid-menu" role="group" aria-label="Attendance status choices" hidden>
                        ${attendanceStatusOptions.map((option) => `
                          <button type="button" data-attendance-status="${option.value}" aria-pressed="${state.status === option.value}">
                            <span class="class-attendance-grid-menu-code">${option.code}</span><span>${option.label}</span>
                          </button>
                        `).join("")}
                      </div>
                    </div></td>`;
                  }).join("")}</tr>
                `).join("") : `<tr><td colspan="${gridMeetingsWithKeys.length + 1}">No students are enrolled in this class.</td></tr>`}</tbody>
              </table>
            </div>
            <aside class="class-attendance-grid-details" aria-label="Selected attendance details">
              <span class="class-attendance-grid-details-label">Selected student</span>
              <strong data-attendance-grid-detail-student>${this.escapeHtml(students[0]?.name || "Select a student")}</strong>
              <span class="class-attendance-grid-details-label">Meeting</span>
              <p data-attendance-grid-detail-meeting>${gridMeetingsWithKeys.length ? this.escapeHtml(`${gridMeetingsWithKeys[0].dateLabel} · ${gridMeetingsWithKeys[0].timeLabel} · ${gridMeetingsWithKeys[0].periodLabel}`) : "No meetings in this date range."}</p>
              <label for="attendance-grid-note">Meeting note</label>
              <textarea id="attendance-grid-note" data-attendance-grid-note maxlength="500" rows="4" ${students.length && gridMeetingsWithKeys.length ? "" : "disabled"}></textarea>
              <small>Notes save automatically and are attached to the selected student and meeting.</small>
            </aside>
          </div>
        ` : meetingBlocks.length
          ? '<p class="class-detail-empty">No scheduled meetings fall within this date range.</p>'
          : '<p class="class-detail-empty">A published timetable period is required before taking attendance.</p>'}
        <p class="class-attendance-grid-unmarked" data-attendance-grid-unmarked></p>
      </section>
      <section class="class-attendance-section class-attendance-view" data-attendance-view="summary"${selectedView === "summary" ? "" : " hidden"}>
        <h4>Attendance summary</h4>
        <div class="class-table-wrap">
          <table class="class-grade-table">
            <thead><tr><th>Student</th><th>Present</th><th>Absent</th><th>Late</th><th>Excused</th><th>Attendance rate</th></tr></thead>
            <tbody>${summaries.length ? summaries.map((summary) => `
              <tr><td>${this.escapeHtml(summary.name)}</td><td>${summary.present}</td><td>${summary.absent}</td><td>${summary.late}</td><td>${summary.excused}</td><td>${summary.attendanceRate === null ? "—" : `${summary.attendanceRate}%`}</td></tr>
            `).join("") : '<tr><td colspan="6">No enrolled students to report.</td></tr>'}</tbody>
          </table>
        </div>
      </section>
      <section class="class-attendance-section class-attendance-view" data-attendance-view="sessions"${selectedView === "sessions" ? "" : " hidden"}>
        <h4>Recorded sessions</h4>
        <p class="class-attendance-status" data-attendance-session-status role="status"></p>
        <div class="class-table-wrap">
          <table class="class-grade-table">
            <thead><tr><th>Date</th><th>Scheduled period</th><th></th></tr></thead>
            <tbody>${sessions.length ? sessions.map((session) => {
              const schedule = scheduleById.get(String(session.schedule_period_id));
              return `<tr><td>${this.formatAttendanceDate(session.session_date)}</td><td>${this.escapeHtml(schedule ? scheduleLabel(schedule) : "Scheduled period")}</td><td><button type="button" class="app-secondary-button" data-attendance-open-session="${this.escapeHtml(session.id)}">${UI.actionIcon("edit")}Edit attendance</button></td></tr>`;
            }).join("") : '<tr><td colspan="3">No attendance sessions have been recorded.</td></tr>'}</tbody>
          </table>
        </div>
        <div data-attendance-session-editor></div>
      </section>
    `;

    const saveStatus = container.querySelector("[data-attendance-grid-save-status]");
    const gridTable = container.querySelector(".class-attendance-grid-table");
    const noteInput = container.querySelector("[data-attendance-grid-note]");
    const selectedStudent = container.querySelector("[data-attendance-grid-detail-student]");
    const selectedMeeting = container.querySelector("[data-attendance-grid-detail-meeting]");
    const gridCount = container.querySelector("[data-attendance-grid-count]");
    const unmarkedCount = container.querySelector("[data-attendance-grid-unmarked]");
    const cellsByGridPosition = new Map();
    let activeCellState = null;
    const updateCounts = () => {
      const marked = [...cellStates.values()].filter((state) => Boolean(state.status)).length;
      const total = students.length * gridMeetingsWithKeys.length;
      if (gridCount) gridCount.textContent = `${marked} marked · ${total - marked} not marked`;
      if (unmarkedCount) unmarkedCount.textContent = `${total - marked} blank cells count as Not marked.`;
    };
    const updateCellDetails = (select) => {
      const state = cellStates.get(select.dataset.gridCellKey);
      if (!state) return;
      activeCellState = state;
      const student = students.find((item) => String(item.id) === state.student_id);
      const meeting = gridMeetingsWithKeys.find((item) => item.key === select.dataset.meetingKey);
      if (selectedStudent) selectedStudent.textContent = student?.name || "Selected student";
      if (selectedMeeting) selectedMeeting.textContent = meeting
        ? `${meeting.dateLabel} · ${meeting.timeLabel} · ${meeting.periodLabel}`
        : "Selected meeting";
      if (noteInput) noteInput.value = state.note;
    };
    const setCellStatus = (select, value) => {
      const state = cellStates.get(select.dataset.gridCellKey);
      if (!state) return;
      select.dataset.value = value;
      select.textContent = attendanceStatusCodes[value] || "";
      const selectedStatus = attendanceStatusOptions.find((option) => option.value === value);
      select.setAttribute("aria-label", `${select.dataset.cellLabel}, ${selectedStatus?.label || "Not marked"}`);
      state.status = value;
      state.conflictingLegacyMarks = false;
      select.title = "Click to select this cell. Use its arrow to choose a status, or press P, A, L, or E.";
      select.closest(".class-attendance-grid-cell-wrap")
        ?.querySelectorAll("[data-attendance-status]")
        .forEach((option) => option.setAttribute("aria-pressed", String(option.dataset.attendanceStatus === value)));
      this.scheduleAttendanceGridSave(classId, state, sessionsByScheduleDate, saveStatus);
      updateCounts();
    };
    const closeAttendanceMenus = () => {
      gridTable?.querySelectorAll(".class-attendance-grid-menu:not([hidden])").forEach((menu) => {
        menu.hidden = true;
        menu.classList.remove("opens-up");
        menu.closest(".class-attendance-grid-cell-wrap")
          ?.querySelector(".class-attendance-grid-chevron")
          ?.setAttribute("aria-expanded", "false");
      });
    };
    const clearFillRange = () => {
      gridTable?.querySelectorAll(".is-fill-range").forEach((cell) => cell.classList.remove("is-fill-range"));
    };
    const selectGridCell = (select) => {
      if (!gridTable) return;
      closeAttendanceMenus();
      gridTable.querySelectorAll(".is-grid-selected").forEach((cell) => {
        cell.classList.remove("is-grid-selected");
        cell.querySelector(".class-attendance-grid-fill-handle")?.remove();
      });
      clearFillRange();
      const cell = select.closest("td");
      if (!cell) return;
      cell.classList.add("is-grid-selected");
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "class-attendance-grid-fill-handle";
      handle.setAttribute("aria-label", "Drag to fill this attendance status across and down a rectangular range.");
      handle.title = "Drag to fill status";
      cell.appendChild(handle);
      updateCellDetails(select);
      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        const sourceRow = Number(select.dataset.rowIndex);
        const sourceColumn = Number(select.dataset.columnIndex);
        let targetRow = sourceRow;
        let targetColumn = sourceColumn;
        const clearPreview = () => {
          gridTable.querySelectorAll(".is-fill-range").forEach((item) => item.classList.remove("is-fill-range"));
        };
        const showPreview = (row, column) => {
          targetRow = row;
          targetColumn = column;
          clearPreview();
          for (let rowIndex = Math.min(sourceRow, targetRow); rowIndex <= Math.max(sourceRow, targetRow); rowIndex += 1) {
            for (let columnIndex = Math.min(sourceColumn, targetColumn); columnIndex <= Math.max(sourceColumn, targetColumn); columnIndex += 1) {
              const target = cellsByGridPosition.get(`${rowIndex}:${columnIndex}`);
              target?.closest("td")?.classList.add("is-fill-range");
            }
          }
        };
        const onPointerMove = (moveEvent) => {
          const target = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)
            ?.closest(".class-attendance-grid-cell");
          if (target) {
            showPreview(Number(target.dataset.rowIndex), Number(target.dataset.columnIndex));
          }
        };
        const onPointerUp = () => {
          document.removeEventListener("pointermove", onPointerMove);
          document.removeEventListener("pointerup", onPointerUp);
          document.removeEventListener("pointercancel", onPointerUp);
          if (targetRow === sourceRow && targetColumn === sourceColumn) {
            clearPreview();
            return;
          }
          for (let rowIndex = Math.min(sourceRow, targetRow); rowIndex <= Math.max(sourceRow, targetRow); rowIndex += 1) {
            for (let columnIndex = Math.min(sourceColumn, targetColumn); columnIndex <= Math.max(sourceColumn, targetColumn); columnIndex += 1) {
              const target = cellsByGridPosition.get(`${rowIndex}:${columnIndex}`);
              if (target && target !== select) setCellStatus(target, select.dataset.value);
            }
          }
          clearPreview();
        };
        showPreview(sourceRow, sourceColumn);
        document.addEventListener("pointermove", onPointerMove);
        document.addEventListener("pointerup", onPointerUp);
        document.addEventListener("pointercancel", onPointerUp);
      });
    };

    gridTable?.querySelectorAll(".class-attendance-grid-cell").forEach((select) => {
      cellsByGridPosition.set(`${select.dataset.rowIndex}:${select.dataset.columnIndex}`, select);
      select.addEventListener("focus", () => selectGridCell(select));
      select.addEventListener("click", () => selectGridCell(select));
      select.addEventListener("keydown", (event) => {
        const shortcuts = { p: "present", a: "absent", l: "late", e: "excused" };
        const key = event.key.toLowerCase();
        if (Object.prototype.hasOwnProperty.call(shortcuts, key)) {
          event.preventDefault();
          setCellStatus(select, shortcuts[key]);
        } else if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          setCellStatus(select, "");
        }
      });
      const wrapper = select.closest(".class-attendance-grid-cell-wrap");
      const toggle = wrapper?.querySelector(".class-attendance-grid-chevron");
      const menu = wrapper?.querySelector(".class-attendance-grid-menu");
      toggle?.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const wasOpen = menu && !menu.hidden;
        closeAttendanceMenus();
        if (wasOpen || !menu) return;
        selectGridCell(select);
        menu.hidden = false;
        const tableWrap = gridTable.closest(".class-attendance-grid-table-wrap");
        const tableBounds = tableWrap?.getBoundingClientRect();
        const toggleBounds = toggle.getBoundingClientRect();
        const spaceBelow = tableBounds ? tableBounds.bottom - toggleBounds.bottom : Number.POSITIVE_INFINITY;
        const spaceAbove = tableBounds ? toggleBounds.top - tableBounds.top : 0;
        menu.classList.toggle("opens-up", menu.offsetHeight > spaceBelow && spaceAbove > spaceBelow);
        toggle.setAttribute("aria-expanded", "true");
        menu.querySelector('[aria-pressed="true"]')?.focus();
      });
      menu?.addEventListener("click", (event) => {
        const option = event.target.closest("[data-attendance-status]");
        if (!option) return;
        setCellStatus(select, option.dataset.attendanceStatus);
        closeAttendanceMenus();
        toggle?.focus();
      });
      menu?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closeAttendanceMenus();
          toggle?.focus();
        }
      });
    });
    const firstCell = gridTable?.querySelector(".class-attendance-grid-cell");
    if (firstCell) selectGridCell(firstCell);
    noteInput?.addEventListener("input", () => {
      if (!activeCellState) return;
      activeCellState.note = noteInput.value;
      this.scheduleAttendanceGridSave(classId, activeCellState, sessionsByScheduleDate, saveStatus);
    });
    this.updateAttendanceGridSaveStatus(saveStatus, classId);
    updateCounts();

    container.querySelector("[data-attendance-grid-start]")?.addEventListener("change", async (event) => {
      const nextDate = event.currentTarget.value;
      if (!nextDate) return;
      const saved = await this.flushAttendanceGridSaves(classId);
      if (!saved) {
        event.currentTarget.value = startDate;
        return;
      }
      localStorage.setItem(`attendance-grid-start:${classId}`, nextDate);
      await this.loadClassAttendance(classId, { preserveExisting: true, useCachedData: true });
    });
    container.querySelectorAll("[data-attendance-grid-weeks]").forEach((button) => {
      button.addEventListener("click", async () => {
        const weeks = Number(button.dataset.attendanceGridWeeks);
        if (![1, 2, 3, 4].includes(weeks) || weeks === this.attendanceGridWeeks) return;
        const saved = await this.flushAttendanceGridSaves(classId);
        if (!saved) return;
        this.attendanceGridWeeks = weeks;
        await this.loadClassAttendance(classId, { preserveExisting: true, useCachedData: true });
      });
    });

    container.querySelectorAll("[data-attendance-open-session]").forEach((button) => {
      button.addEventListener("click", async () => {
        const status = container.querySelector("[data-attendance-session-status]");
        status.textContent = "";
        try {
          await this.openAttendanceSession(classId, button.dataset.attendanceOpenSession);
        } catch (error) {
          status.textContent = error.message || "Could not open attendance.";
        }
      });
    });
  },

  renderStudentAttendance(container, data) {
    const summary = data.summary || {};
    const selectedView = this.selectedAttendanceView || "summary";
    container.innerHTML = `
      <section class="class-attendance-section class-attendance-view" data-attendance-view="summary"${selectedView === "summary" ? "" : " hidden"}>
        <h4>Your attendance summary</h4>
        <div class="class-attendance-summary">
          <article><span>Present</span><strong>${summary.present || 0}</strong></article>
          <article><span>Absent</span><strong>${summary.absent || 0}</strong></article>
          <article><span>Late</span><strong>${summary.late || 0}</strong></article>
          <article><span>Excused</span><strong>${summary.excused || 0}</strong></article>
          <article><span>Attendance rate</span><strong>${summary.attendanceRate === null || summary.attendanceRate === undefined ? "—" : `${summary.attendanceRate}%`}</strong></article>
        </div>
      </section>
      <section class="class-attendance-section class-attendance-view" data-attendance-view="sessions"${selectedView === "sessions" ? "" : " hidden"}>
        <h4>Attendance history</h4>
        <div class="class-table-wrap">
          <table class="class-grade-table">
            <thead><tr><th>Date</th><th>Scheduled period</th><th>Status</th><th>Note</th></tr></thead>
            <tbody>${(data.entries || []).length ? data.entries.map((entry) => `
              <tr><td>${this.formatAttendanceDate(entry.sessionDate)}</td><td>${this.escapeHtml(entry.schedulePeriod ? `${this.formatAttendanceTime(entry.schedulePeriod.starts_at)}–${this.formatAttendanceTime(entry.schedulePeriod.ends_at)}` : "—")}</td><td>${this.escapeHtml(String(entry.status || "").replace(/^\w/, (letter) => letter.toUpperCase()))}</td><td>${this.escapeHtml(entry.note || "")}</td></tr>
            `).join("") : '<tr><td colspan="4">No attendance has been recorded yet.</td></tr>'}</tbody>
          </table>
        </div>
      </section>
    `;
  },

  async openAttendanceSession(classId, sessionId) {
    const result = await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/attendance/sessions/${encodeURIComponent(sessionId)}`);
    const editor = document.querySelector("#class-tab-attendance [data-attendance-session-editor]");
    if (!editor || classId !== this.selectedClassId) return;
    const statusOptions = [
      ["present", "Present", "P"],
      ["absent", "Absent", "A"],
      ["late", "Late", "L"],
      ["excused", "Excused", "E"]
    ];
    editor.innerHTML = `
      <div class="class-attendance-session-heading">
        <div class="class-attendance-session-meta">
          <h4>Attendance</h4>
          <span class="class-attendance-session-date"><span>Class date</span><strong>${this.formatAttendanceDate(result.session.session_date)}</strong></span>
        </div>
        ${result.canManage ? `
          <div class="class-attendance-bulk">
            <label><span>Set all</span><select data-attendance-bulk-status><option value="">Choose status</option>${statusOptions.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
            <button type="button" class="app-secondary-button" data-attendance-apply-bulk>Apply</button>
          </div>
        ` : ""}
      </div>
      ${(result.records || []).length ? `
        <div class="class-table-wrap">
          <table class="class-grade-table">
            <thead><tr><th>Student</th><th>Status</th><th>Note (optional)</th></tr></thead>
            <tbody>${result.records.map((record) => `
              <tr data-attendance-student="${this.escapeHtml(record.studentId)}">
                <td>${this.escapeHtml(record.studentName || "You")}</td>
                <td>
                  <div class="class-attendance-marks" role="group" aria-label="${this.escapeHtml(`Attendance for ${record.studentName || "you"}`)}">
                    ${statusOptions.map(([value, label, mark]) => `
                      <button type="button" class="class-attendance-mark class-attendance-mark-${value}${record.status === value ? " is-selected" : ""}" data-attendance-status-option="${value}" aria-label="${this.escapeHtml(label)}" title="${label}" aria-pressed="${record.status === value}">
                        ${mark}
                      </button>
                    `).join("")}
                  </div>
                  <input type="hidden" data-attendance-record-status value="${this.escapeHtml(record.status || "")}">
                </td>
                <td><input type="text" maxlength="500" data-attendance-record-note value="${this.escapeHtml(record.note || "")}" aria-label="${this.escapeHtml(`Attendance note for ${record.studentName || "you"}`)}"></td>
              </tr>
            `).join("")}</tbody>
          </table>
        </div>
        ${result.canManage ? `<button type="button" class="app-primary-button" data-attendance-save>${UI.actionIcon("save")}Save attendance</button>` : ""}
        <p class="class-attendance-status" data-attendance-save-status role="status"></p>
      ` : '<p class="class-detail-empty">No students are enrolled in this class.</p>'}
    `;
    if (!result.canManage) {
      editor.querySelectorAll("[data-attendance-status-option], [data-attendance-record-note]").forEach((input) => {
        input.disabled = true;
      });
      return;
    }
    const setRecordStatus = (row, value) => {
      row.querySelector("[data-attendance-record-status]").value = value;
      row.querySelectorAll("[data-attendance-status-option]").forEach((button) => {
        const selected = button.dataset.attendanceStatusOption === value;
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
    };
    editor.querySelectorAll("[data-attendance-student]").forEach((row) => {
      row.querySelectorAll("[data-attendance-status-option]").forEach((button) => {
        button.addEventListener("click", () => setRecordStatus(row, button.dataset.attendanceStatusOption));
      });
    });
    editor.querySelector("[data-attendance-apply-bulk]")?.addEventListener("click", () => {
      const statusValue = editor.querySelector("[data-attendance-bulk-status]").value;
      if (!statusValue) return;
      editor.querySelectorAll("[data-attendance-student]").forEach((row) => {
        setRecordStatus(row, statusValue);
      });
    });
    editor.querySelector("[data-attendance-save]")?.addEventListener("click", async () => {
      const saveStatus = editor.querySelector("[data-attendance-save-status]");
      saveStatus.textContent = "";
      const entries = [...editor.querySelectorAll("[data-attendance-student]")].map((row) => ({
        studentId: row.dataset.attendanceStudent,
        status: row.querySelector("[data-attendance-record-status]").value,
        note: row.querySelector("[data-attendance-record-note]").value.trim()
      }));
      if (entries.some((entry) => !entry.status)) {
        saveStatus.textContent = "Choose a status for every student before saving.";
        return;
      }
      try {
        await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/attendance/sessions/${encodeURIComponent(sessionId)}`, {
          method: "PUT",
          body: { entries }
        });
        await this.loadClassAttendance(classId, { preserveExisting: true });
        await this.openAttendanceSession(classId, sessionId);
        document.querySelector("[data-attendance-save-status]").textContent = "Attendance saved.";
      } catch (error) {
        saveStatus.textContent = error.message || "Could not save attendance.";
      }
    });
  },

  renderQuizQuestionEditor(question = {}, index = 0) {
    const options = Array.isArray(question.options) ? question.options : [];
    return `
      <article class="quiz-question-editor">
        <div class="quiz-question-editor-heading">
          <strong>Question ${index + 1}</strong>
          <button type="button" class="quiz-remove-question app-icon-button" data-remove-question aria-label="Remove question ${index + 1}" title="Remove question">${UI.actionIcon("trash")}</button>
        </div>
        <label class="quiz-form-field">
          <span>Question</span>
          <textarea data-question-prompt maxlength="1000" required>${this.escapeHtml(question.prompt || '')}</textarea>
        </label>
        <div class="quiz-choice-editor-grid">
          ${[0, 1, 2, 3].map((choiceIndex) => `
            <label class="quiz-form-field">
              <span>Choice ${String.fromCharCode(65 + choiceIndex)}</span>
              <input data-question-option="${choiceIndex}" maxlength="500" required value="${this.escapeHtml(options[choiceIndex] || '')}">
            </label>
          `).join('')}
        </div>
        <div class="quiz-question-settings">
          <label class="quiz-form-field">
            <span>Correct answer</span>
            <select data-question-correct>
              ${[0, 1, 2, 3].map((choiceIndex) => `
                <option value="${choiceIndex}" ${Number(question.correctIndex || 0) === choiceIndex ? 'selected' : ''}>
                  Choice ${String.fromCharCode(65 + choiceIndex)}
                </option>
              `).join('')}
            </select>
          </label>
          <label class="quiz-form-field">
            <span>Points</span>
            <input data-question-points type="number" min="0.01" max="10000" step="0.01" required value="${this.escapeHtml(question.points ?? 1)}">
          </label>
        </div>
      </article>
    `;
  },

  createQuizEditorDialog() {
    let dialog = document.getElementById('quiz-editor-dialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'quiz-editor-dialog';
    dialog.className = 'quiz-dialog';
    dialog.setAttribute('aria-labelledby', 'quiz-editor-title');
    dialog.innerHTML = `
      <form id="quiz-editor-form" class="quiz-dialog-shell">
        <header class="quiz-dialog-header">
          <div><div class="section-eyebrow">CLASS ASSESSMENT</div><h2 id="quiz-editor-title">Create quiz</h2></div>
          <button type="button" class="app-secondary-button" data-quiz-close>${UI.actionIcon("close")}Close</button>
        </header>
        <div class="quiz-editor-ribbon" role="toolbar" aria-label="Quiz editing tools">
          <nav class="quiz-editor-ribbon-nav" aria-label="Quiz sections">
            <button type="button" class="quiz-ribbon-tab" data-quiz-jump="details">Details</button>
            <button type="button" class="quiz-ribbon-tab" data-quiz-jump="questions">Questions</button>
          </nav>
          <div class="quiz-editor-ribbon-actions">
            <p class="quiz-editor-status" data-quiz-editor-status aria-live="polite"></p>
            <button type="button" class="app-secondary-button" data-add-question>${UI.actionIcon("plus")}Add question</button>
            <button type="submit" class="app-secondary-button" name="action" value="draft" data-save-draft>${UI.actionIcon("save")}Save draft</button>
            <button type="submit" class="app-primary-button" name="action" value="publish" data-publish-quiz>${UI.actionIcon("publish")}Publish quiz</button>
          </div>
        </div>
        <div class="quiz-dialog-body">
          <section class="quiz-editor-section" data-quiz-section="details" aria-label="Quiz details">
            <div class="quiz-editor-section-heading">
              <div><div class="section-eyebrow">SETUP</div><h3>Quiz details</h3></div>
            </div>
            <label class="quiz-form-field">
              <span>Quiz title</span>
              <input name="title" maxlength="160" required placeholder="e.g. Fractions check-in">
            </label>
            <div class="quiz-form-grid">
              <label class="quiz-form-field">
                <span>Grade field</span>
                <select name="gradeField" required></select>
                <small>Submitted quizzes combine by total points earned divided by total possible.</small>
              </label>
              <label class="quiz-form-field">
                <span>Open at <small>Leave blank to open now</small></span>
                <input name="openAt" type="datetime-local">
              </label>
              <label class="quiz-form-field">
                <span>Close at <small>Optional</small></span>
                <input name="closeAt" type="datetime-local">
              </label>
            </div>
            <label class="quiz-grade-visibility">
              <input name="showGrades" type="checkbox" checked>
              <span><strong>Display grades to students</strong><small>When disabled, the linked grade field is hidden from students.</small></span>
            </label>
          </section>
          <section class="quiz-editor-section" data-quiz-section="questions" aria-label="Multiple-choice questions">
            <div class="quiz-question-list-heading">
              <div><div class="section-eyebrow">MULTIPLE CHOICE</div><h3>Questions</h3></div>
            </div>
            <div class="quiz-question-list" data-quiz-question-list></div>
          </section>
        </div>
      </form>
    `;
    document.body.appendChild(dialog);

    const form = dialog.querySelector('#quiz-editor-form');
    const questionList = dialog.querySelector('[data-quiz-question-list]');
    dialog.querySelectorAll('[data-quiz-close]').forEach((button) => {
      button.addEventListener('click', () => dialog.close());
    });
    dialog.querySelector('[data-add-question]').addEventListener('click', () => {
      questionList.insertAdjacentHTML('beforeend', this.renderQuizQuestionEditor({}, questionList.children.length));
      const newQuestion = questionList.lastElementChild;
      newQuestion?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      newQuestion?.querySelector('[data-question-prompt]')?.focus({ preventScroll: true });
    });
    dialog.querySelectorAll('[data-quiz-jump]').forEach((button) => {
      button.addEventListener('click', () => {
        dialog.querySelector(`[data-quiz-section="${button.dataset.quizJump}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    questionList.addEventListener('click', (event) => {
      if (!event.target.closest('[data-remove-question]')) return;
      if (questionList.children.length <= 1) return;
      event.target.closest('.quiz-question-editor').remove();
      this.renumberQuizQuestions(questionList);
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const publish = event.submitter?.value === 'publish';
      this.saveQuizEditor(publish);
    });
    return dialog;
  },

  renumberQuizQuestions(container) {
    Array.from(container.children).forEach((question, index) => {
      question.querySelector('.quiz-question-editor-heading strong').textContent = `Question ${index + 1}`;
      question.querySelector('[data-remove-question]').setAttribute('aria-label', `Remove question ${index + 1}`);
    });
  },

  toDateTimeInput(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return localDate.toISOString().slice(0, 16);
  },

  async openQuizEditor(quizId = null) {
    if (!this.canManageSelectedClass) return;
    const dialog = this.createQuizEditorDialog();
    const form = dialog.querySelector('#quiz-editor-form');
    const questionList = dialog.querySelector('[data-quiz-question-list]');
    const status = dialog.querySelector('[data-quiz-editor-status]');
    let quiz = null;
    if (quizId) {
      try {
        const result = await this.apiRequest(`/api/classes/${encodeURIComponent(this.selectedClassId)}/quizzes/${encodeURIComponent(quizId)}`);
        quiz = result.quiz;
      } catch (error) {
        await AppDialogs.alert(error.message || 'Unable to load this quiz.', { title: 'Could not open quiz', danger: true });
        return;
      }
    }

    dialog.dataset.quizId = quiz?.id || '';
    dialog.dataset.published = String(Boolean(quiz?.published));
    dialog.querySelector('#quiz-editor-title').textContent = quiz ? 'Edit quiz' : 'Create quiz';
    form.elements.title.value = quiz?.title || '';
    const configuredGradeFields = Table.gradeFields.length ? Table.gradeFields : ["Test", "Test1", "Test2", "Test3", "Exam"];
    const gradeFields = [...new Set([...configuredGradeFields, ...(quiz?.grade_field ? [quiz.grade_field] : [])])];
    form.elements.gradeField.innerHTML = gradeFields.map((field) =>
      `<option value="${this.escapeHtml(field)}">${this.escapeHtml(field)}</option>`
    ).join('');
    form.elements.gradeField.value = quiz?.grade_field || gradeFields[0] || '';
    form.elements.openAt.value = this.toDateTimeInput(quiz?.open_at);
    form.elements.closeAt.value = this.toDateTimeInput(quiz?.close_at);
    form.elements.showGrades.checked = quiz ? Boolean(quiz.show_grades) : true;
    questionList.innerHTML = (quiz?.questions?.length ? quiz.questions : [{}])
      .map((question, index) => this.renderQuizQuestionEditor(question, index)).join('');
    status.textContent = '';
    dialog.querySelector('[data-save-draft]').hidden = Boolean(quiz?.published);
    dialog.querySelector('[data-publish-quiz]').textContent = quiz?.published ? 'Save changes' : 'Publish quiz';
    if (dialog.open) dialog.close();
    dialog.showModal();
  },

  async saveQuizEditor(publish) {
    const dialog = document.getElementById('quiz-editor-dialog');
    const form = dialog?.querySelector('#quiz-editor-form');
    const status = dialog?.querySelector('[data-quiz-editor-status]');
    if (!dialog || !form || !status || !this.canManageSelectedClass) return;
    if (!form.reportValidity()) return;

    const quizId = dialog.dataset.quizId;
    const wasPublished = dialog.dataset.published === 'true';
    if (quizId && wasPublished && !await AppDialogs.confirm(
      'Saving changes resets submitted scores for this quiz. Students may take the updated version once it is available.',
      { title: 'Reset quiz scores', confirmText: 'Save changes', danger: true }
    )) return;

    const questions = Array.from(form.querySelectorAll('.quiz-question-editor')).map((question) => ({
      prompt: question.querySelector('[data-question-prompt]').value,
      options: [0, 1, 2, 3].map((index) => question.querySelector(`[data-question-option="${index}"]`).value),
      correctIndex: Number(question.querySelector('[data-question-correct]').value),
      points: Number(question.querySelector('[data-question-points]').value)
    }));
    const dateValue = (value) => value ? new Date(value).toISOString() : null;
    let payload;
    try {
      payload = {
        title: form.elements.title.value,
        gradeField: form.elements.gradeField.value,
        openAt: dateValue(form.elements.openAt.value),
        closeAt: dateValue(form.elements.closeAt.value),
        showGrades: form.elements.showGrades.checked,
        published: wasPublished || publish,
        questions
      };
    } catch {
      status.textContent = 'Enter valid opening and closing times.';
      return;
    }

    const submitButtons = form.querySelectorAll('button[type="submit"]');
    submitButtons.forEach((button) => { button.disabled = true; });
    status.textContent = quizId ? 'Saving quiz changes…' : publish ? 'Publishing quiz…' : 'Saving draft…';
    try {
      const endpoint = `/api/classes/${encodeURIComponent(this.selectedClassId)}/quizzes${quizId ? `/${encodeURIComponent(quizId)}` : ''}`;
      await this.apiRequest(endpoint, { method: quizId ? 'PUT' : 'POST', body: payload });
      dialog.close();
      const message = quizId && wasPublished
        ? 'Quiz updated. Existing submissions were reset.'
        : publish ? 'Quiz published.' : 'Quiz saved as a draft.';
      await this.refreshCurrentDetail('classwork');
      const uploadStatus = document.getElementById('classwork-upload-status');
      if (uploadStatus) uploadStatus.textContent = message;
    } catch (error) {
      status.textContent = error.message || 'Unable to save this quiz.';
    } finally {
      submitButtons.forEach((button) => { button.disabled = false; });
    }
  },

  createStudentQuizDialog() {
    let dialog = document.getElementById('student-quiz-dialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'student-quiz-dialog';
    dialog.className = 'quiz-dialog';
    dialog.setAttribute('aria-labelledby', 'student-quiz-title');
    dialog.innerHTML = `
      <form class="quiz-dialog-shell" data-student-quiz-form>
        <header class="quiz-dialog-header">
          <div><div class="section-eyebrow">CLASS ASSESSMENT</div><h2 id="student-quiz-title">Quiz</h2></div>
          <button type="button" class="app-secondary-button" data-quiz-close>${UI.actionIcon("close")}Close</button>
        </header>
        <div class="quiz-dialog-body" data-student-quiz-questions></div>
        <p class="quiz-editor-status" data-student-quiz-status aria-live="polite"></p>
        <footer class="quiz-dialog-actions">
          <button type="button" class="app-secondary-button" data-quiz-close>${UI.actionIcon("close")}Cancel</button>
          <button type="submit" class="app-primary-button">Submit quiz</button>
        </footer>
      </form>
    `;
    document.body.appendChild(dialog);
    dialog.querySelectorAll('[data-quiz-close]').forEach((button) => {
      button.addEventListener('click', () => dialog.close());
    });
    dialog.querySelector('[data-student-quiz-form]').addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitStudentQuiz(event.currentTarget);
    });
    return dialog;
  },

  async openStudentQuiz(quizId) {
    const dialog = this.createStudentQuizDialog();
    const status = dialog.querySelector('[data-student-quiz-status]');
    status.textContent = '';
    try {
      const result = await this.apiRequest(`/api/classes/${encodeURIComponent(this.selectedClassId)}/quizzes/${encodeURIComponent(quizId)}`);
      const quiz = result.quiz;
      dialog.dataset.quizId = quiz.id;
      dialog.dataset.showGrades = String(Boolean(quiz.showGrades));
      dialog.querySelector('#student-quiz-title').textContent = quiz.title;
      dialog.querySelector('[data-student-quiz-questions]').innerHTML = quiz.questions.map((question, index) => `
        <fieldset class="quiz-attempt-question">
          <legend><span>Question ${index + 1}</span><strong>${this.escapeHtml(question.points)} pts</strong></legend>
          <p>${this.escapeHtml(question.prompt)}</p>
          ${question.options.map((option, choiceIndex) => `
            <label class="quiz-attempt-choice">
              <input type="radio" name="answer-${this.escapeHtml(question.id)}" value="${choiceIndex}" data-question-id="${this.escapeHtml(question.id)}" required>
              <span>${this.escapeHtml(option)}</span>
            </label>
          `).join('')}
        </fieldset>
      `).join('');
      if (dialog.open) dialog.close();
      dialog.showModal();
    } catch (error) {
      await AppDialogs.alert(error.message || 'This quiz is not available.', { title: 'Could not open quiz', danger: true });
      await this.loadClassQuizzes(this.selectedClassId);
    }
  },

  async submitStudentQuiz(form) {
    const dialog = document.getElementById('student-quiz-dialog');
    const status = dialog?.querySelector('[data-student-quiz-status]');
    const submitButton = form.querySelector('button[type="submit"]');
    if (!dialog || !status || !submitButton || !form.reportValidity()) return;
    const answers = {};
    form.querySelectorAll('input[type="radio"]:checked').forEach((input) => {
      answers[input.dataset.questionId] = Number(input.value);
    });
    submitButton.disabled = true;
    status.textContent = 'Submitting your answers…';
    try {
      const result = await this.apiRequest(
        `/api/classes/${encodeURIComponent(this.selectedClassId)}/quizzes/${encodeURIComponent(dialog.dataset.quizId)}/submit`,
        { method: 'POST', body: { answers } }
      );
      dialog.close();
      const scoreMessage = dialog.dataset.showGrades === 'true' && Number.isFinite(Number(result.score))
        ? ` Your score is ${Number(result.score)}%.`
        : '';
      await AppDialogs.alert(`Your answers have been submitted and the quiz is now locked.${scoreMessage}`, { title: 'Quiz submitted' });
      await this.refreshCurrentDetail('classwork');
    } catch (error) {
      status.textContent = error.message || 'Unable to submit your answers.';
    } finally {
      submitButton.disabled = false;
    }
  },

  formatQuizDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  },

  async loadClassQuizzes(classId) {
    const container = document.getElementById('classwork-quizzes-list');
    if (!container || !classId) return;
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p class="class-detail-empty">Loading quizzes…</p>',
      container.dataset.loaded === "true"
    );
    try {
      const result = await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/quizzes`);
      if (!container.isConnected || classId !== this.selectedClassId) return;
      container.replaceChildren();
      if (!result.quizzes?.length) {
        container.innerHTML = '<p class="class-detail-empty">No quizzes have been created for this class yet.</p>';
        container.dataset.loaded = "true";
        UI.finishAsyncUpdate(container);
        return;
      }
      result.quizzes.forEach((quiz) => {
        const card = document.createElement('article');
        card.className = 'class-quiz-card';
        const details = [];
        if (quiz.gradeField) details.push(`Grade field: ${quiz.gradeField}`);
        if (quiz.questionCount) details.push(`${quiz.questionCount} question${quiz.questionCount === 1 ? '' : 's'}`);
        if (quiz.openAt) details.push(`Opens ${this.formatQuizDate(quiz.openAt)}`);
        if (quiz.closeAt) details.push(`Closes ${this.formatQuizDate(quiz.closeAt)}`);
        const stateLabels = {
          draft: 'Draft',
          upcoming: 'Scheduled',
          available: 'Available',
          closed: 'Closed',
          completed: 'Submitted'
        };
        const info = document.createElement('div');
        info.className = 'class-quiz-info';
        const title = document.createElement('strong');
        title.textContent = quiz.title;
        const metadata = document.createElement('small');
        metadata.textContent = details.join(' · ');
        info.append(title, metadata);
        const actions = document.createElement('div');
        actions.className = 'class-quiz-actions';
        const state = document.createElement('span');
        state.className = 'class-quiz-state';
        state.textContent = stateLabels[quiz.state] || 'Unavailable';
        actions.appendChild(state);
        if (quiz.score !== null && quiz.score !== undefined) {
          const grade = document.createElement('strong');
          grade.className = 'class-quiz-score';
          grade.textContent = `Grade ${Number(quiz.score)}%`;
          actions.appendChild(grade);
        }
        if (this.canManageSelectedClass) {
          const editButton = document.createElement('button');
          editButton.type = 'button';
          editButton.className = 'app-secondary-button';
          editButton.textContent = 'Edit quiz';
          editButton.addEventListener('click', () => this.openQuizEditor(quiz.id));
          actions.appendChild(editButton);
        } else if (quiz.canTake) {
          const takeButton = document.createElement('button');
          takeButton.type = 'button';
          takeButton.className = 'app-primary-button';
          takeButton.textContent = 'Take quiz';
          takeButton.addEventListener('click', () => this.openStudentQuiz(quiz.id));
          actions.appendChild(takeButton);
        }
        card.append(info, actions);
        container.appendChild(card);
      });
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || classId !== this.selectedClassId) return;
      UI.failAsyncUpdate(container, error.message || 'Unable to load quizzes.', {
        preserveExisting: keptExisting
      });
    }
  },

  async loadClassFiles(classId) {
    const container = document.getElementById('classwork-files-list');
    if (!container || !classId || typeof FileTransferService === 'undefined') return;
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p class="class-detail-empty">Loading files…</p>',
      container.dataset.loaded === "true"
    );

    try {
      const files = await FileTransferService.listFiles(classId);
      if (!container.isConnected || classId !== this.selectedClassId) return;
      container.replaceChildren();

      if (!files.length) {
        container.innerHTML = '<p class="class-detail-empty">No files have been uploaded to this class yet.</p>';
        container.dataset.loaded = "true";
        UI.finishAsyncUpdate(container);
        return;
      }

      const list = document.createElement('ul');
      list.className = 'class-file-list-items';
      files.forEach((file) => {
        const item = document.createElement('li');
        item.className = 'class-file-row';
        const info = document.createElement('div');
        info.className = 'class-file-info';
        const name = document.createElement('strong');
        name.textContent = file.filename;
        const metadata = document.createElement('small');
        metadata.textContent = `${this.formatFileSize(file.size)} · ${file.mimeType || 'File'}`;
        info.append(name, metadata);
        item.appendChild(info);

        const actions = document.createElement('div');
        actions.className = 'class-file-actions';
        const previewButton = document.createElement('button');
        previewButton.type = 'button';
        previewButton.className = 'app-secondary-button';
        previewButton.textContent = 'Preview';
        previewButton.addEventListener('click', () => this.previewClassFile(file));
        actions.appendChild(previewButton);

        const downloadButton = document.createElement('button');
        downloadButton.type = 'button';
        downloadButton.className = 'app-secondary-button';
        downloadButton.textContent = 'Download';
        downloadButton.addEventListener('click', () => this.downloadClassFile(file.path, file.filename));
        actions.appendChild(downloadButton);
        if (this.canManageSelectedClass) {
          const deleteButton = document.createElement('button');
          deleteButton.type = 'button';
          deleteButton.className = 'app-secondary-button class-file-delete';
          deleteButton.textContent = 'Delete';
          deleteButton.addEventListener('click', () => this.deleteClassFile(file));
          actions.appendChild(deleteButton);
        }
        item.appendChild(actions);
        list.appendChild(item);
      });
      container.appendChild(list);
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || classId !== this.selectedClassId) return;
      UI.failAsyncUpdate(container, error.message || 'Unable to load class files.', {
        preserveExisting: keptExisting
      });
    }
  },

  async uploadClassFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const input = document.getElementById('classwork-upload-input');
    const addSelect = document.getElementById('classwork-add-select');
    const status = document.getElementById('classwork-upload-status');
    if (!this.ensureTeacherAccess(Auth.getCurrentUser())) return;

    if (files.some((file) => file.size > 50 * 1024 * 1024)) {
      if (status) status.textContent = 'Each file must be 50 MB or smaller.';
      if (input) input.value = '';
      return;
    }

    if (addSelect) addSelect.disabled = true;
    if (status) status.textContent = `Uploading ${files.length} file${files.length === 1 ? '' : 's'}...`;
    try {
      for (const file of files) {
        await FileTransferService.uploadBrowserFile(file, file.name, this.selectedClassId);
      }
      if (status) status.textContent = `${files.length} file${files.length === 1 ? '' : 's'} uploaded.`;
      await this.loadClassFiles(this.selectedClassId);
    } catch (error) {
      if (status) status.textContent = error.message || 'Upload failed.';
    } finally {
      if (addSelect) addSelect.disabled = false;
      if (input) input.value = '';
    }
  },

  async previewClassFile(file) {
    const dialog = document.getElementById('file-preview-dialog');
    const title = document.getElementById('file-preview-title');
    const content = document.getElementById('file-preview-content');
    const downloadLink = document.getElementById('file-preview-download');
    const status = document.getElementById('classwork-upload-status');
    if (!dialog || !title || !content || !downloadLink) return;

    if (dialog.dataset.objectUrl) URL.revokeObjectURL(dialog.dataset.objectUrl);
    delete dialog.dataset.objectUrl;
    title.textContent = file.filename;
    content.innerHTML = '<p class="file-preview-message">Loading preview…</p>';
    downloadLink.removeAttribute('href');
    downloadLink.removeAttribute('download');
    downloadLink.hidden = true;
    if (!dialog.dataset.cleanupAttached) {
      dialog.addEventListener('close', () => {
        if (dialog.dataset.objectUrl) URL.revokeObjectURL(dialog.dataset.objectUrl);
        delete dialog.dataset.objectUrl;
      });
      dialog.dataset.cleanupAttached = 'true';
      document.getElementById('file-preview-close')?.addEventListener('click', () => dialog.close());
    }

    const previewRequestId = (this.filePreviewRequestId || 0) + 1;
    this.filePreviewRequestId = previewRequestId;
    dialog.showModal();
    try {
      const blob = await FileTransferService.downloadFileBlob(file.path, this.selectedClassId);
      if (!dialog.open || this.filePreviewRequestId !== previewRequestId) return;

      const extension = String(file.filename || '').split('.').pop().toLowerCase();
      const typeByExtension = {
        avif: 'image/avif',
        bmp: 'image/bmp',
        csv: 'text/csv',
        gif: 'image/gif',
        jpeg: 'image/jpeg',
        jpg: 'image/jpeg',
        json: 'application/json',
        md: 'text/markdown',
        mp3: 'audio/mpeg',
        mp4: 'video/mp4',
        ogg: 'audio/ogg',
        png: 'image/png',
        pdf: 'application/pdf',
        svg: 'image/svg+xml',
        txt: 'text/plain',
        wav: 'audio/wav',
        webm: 'video/webm',
        webp: 'image/webp',
        xml: 'application/xml',
        yaml: 'text/yaml',
        yml: 'text/yaml'
      };
      const suppliedType = String(file.mimeType || blob.type || '').toLowerCase();
      const mimeType = suppliedType && suppliedType !== 'application/octet-stream'
        ? suppliedType
        : typeByExtension[extension] || suppliedType || 'application/octet-stream';
      const objectUrl = URL.createObjectURL(blob);
      dialog.dataset.objectUrl = objectUrl;
      downloadLink.href = objectUrl;
      downloadLink.download = file.filename;
      downloadLink.hidden = false;
      content.replaceChildren();

      if (mimeType.startsWith('image/')) {
        const image = document.createElement('img');
        image.className = 'file-preview-image';
        image.src = objectUrl;
        image.alt = file.filename;
        content.appendChild(image);
      } else if (mimeType === 'application/pdf' || extension === 'pdf') {
        const frame = document.createElement('iframe');
        frame.className = 'file-preview-frame';
        frame.src = objectUrl;
        frame.title = `${file.filename} preview`;
        content.appendChild(frame);
      } else if (mimeType.startsWith('video/')) {
        const video = document.createElement('video');
        video.className = 'file-preview-media';
        video.controls = true;
        video.src = objectUrl;
        content.appendChild(video);
      } else if (mimeType.startsWith('audio/')) {
        const audio = document.createElement('audio');
        audio.className = 'file-preview-media';
        audio.controls = true;
        audio.src = objectUrl;
        content.appendChild(audio);
      } else if (mimeType.startsWith('text/') || mimeType === 'application/json' || ['csv', 'json', 'md', 'txt', 'xml', 'yaml', 'yml'].includes(extension)) {
        const text = await blob.slice(0, 512 * 1024).text();
        if (!dialog.open || this.filePreviewRequestId !== previewRequestId) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        const pre = document.createElement('pre');
        pre.className = 'file-preview-text';
        pre.textContent = text;
        if (blob.size > 512 * 1024) pre.textContent += '\n\nPreview truncated at 512 KB.';
        content.appendChild(pre);
      } else {
        const message = document.createElement('p');
        message.className = 'file-preview-message';
        message.textContent = 'A preview is not available for this file type. Download it to open it.';
        content.appendChild(message);
      }
    } catch (error) {
      if (!dialog.open || this.filePreviewRequestId !== previewRequestId) return;
      content.textContent = error.message || 'Unable to load this file preview.';
      if (status) status.textContent = error.message || 'Unable to load this file preview.';
    }
  },

  async downloadClassFile(filePath, filename) {
    try {
      const blob = await FileTransferService.downloadFileBlob(filePath, this.selectedClassId);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      const status = document.getElementById('classwork-upload-status');
      if (status) status.textContent = error.message || 'Download failed.';
    }
  },

  async deleteClassFile(file) {
    if (!this.canManageSelectedClass || !file?.path) return;
    if (!await AppDialogs.confirm(`Delete "${file.filename}" from this class?`, {
      title: 'Delete class file',
      confirmText: 'Delete file',
      danger: true
    })) return;
    const status = document.getElementById('classwork-upload-status');
    try {
      await FileTransferService.deleteFile(file.path, this.selectedClassId);
      if (status) status.textContent = `${file.filename} was deleted.`;
      await this.loadClassFiles(this.selectedClassId);
    } catch (error) {
      if (status) status.textContent = error.message || 'Unable to delete this file.';
    }
  },

  formatFileSize(size) {
    const bytes = Number(size) || 0;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  },

  async loadClassReports(classId) {
    const status = document.querySelector('[data-class-report-status]');
    const tableWrap = document.querySelector('[data-class-report-table]');
    if (!status || !tableWrap || !classId) return;
    const preserveExisting = tableWrap.dataset.loaded === "true";
    status.hidden = preserveExisting;
    tableWrap.hidden = !preserveExisting;
    status.textContent = preserveExisting ? 'Updating weighted report totals...' : 'Loading weighted report totals...';
    tableWrap.setAttribute("aria-busy", "true");
    try {
      const result = await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/report`);
      if (!tableWrap.isConnected || classId !== this.selectedClassId) return;
      const studentsById = new Map(
        (this.selectedClass?.students || []).map((student) => [student.id, student])
      );
      const rows = result.rows || [];
      const activeRule = result.config?.activeWeightRule;
      const buckets = activeRule?.buckets || [];
      const ruleWarning = result.config?.weightRuleWarning
        ? `<p class="grade-weight-status" role="status">${this.escapeHtml(result.config.weightRuleWarning)}</p>`
        : '';
      const ruleControls = result.canAssignRule
        ? `<div class="grade-rule-class-controls">
             <label class="settings-field"><span>Weight rule for this class</span>
               <select class="settings-input" data-class-grade-rule>${(result.config.weightRules || []).map((rule) =>
                 `<option value="${this.escapeHtml(rule.id)}" ${rule.id === result.config.selectedWeightRuleId ? 'selected' : ''}>${this.escapeHtml(rule.name)}${rule.isDefault ? ' (school default)' : ''}</option>`
               ).join('')}</select>
             </label>
           </div>`
        : '';
      const bucketAssignments = result.canAssignBuckets
        ? `<div class="grade-rule-assignment-panel">
             <h4>Assessment bucket assignments</h4>
             <p>Match each grade field or assessment to a bucket in the active rule. Unassigned assessments are excluded from weighted totals.</p>
             <div class="grade-rule-assignment-list">${(result.classwork || []).map((work) => `
               <label class="grade-rule-assignment-row">
                 <span>${this.escapeHtml(work.title)}</span>
                 <select class="settings-input" data-classwork-bucket="${this.escapeHtml(work.id)}">
                   <option value="">Unassigned</option>
                   ${buckets.map((bucket) => `<option value="${this.escapeHtml(bucket.name)}" ${bucket.name === work.grade_bucket_name ? 'selected' : ''}>${this.escapeHtml(bucket.name)} (${Number(bucket.weight)}%)</option>`).join('')}
                 </select>
               </label>
             `).join('') || '<p class="class-detail-empty">There are no grade fields or assessments to assign.</p>'}</div>
             ${(result.classwork || []).length ? `<button type="button" class="app-primary-button" data-save-grade-bucket-assignments>${UI.actionIcon("save")}Save assignments</button>` : ''}
             <p class="grade-weight-status" data-class-grade-assignment-status role="status"></p>
           </div>`
        : '';
      const bucketHeaders = buckets.map((bucket) =>
        `<th>${this.escapeHtml(bucket.name)}<small>${Number(bucket.weight)}%</small></th>`
      ).join('');
      tableWrap.innerHTML = rows.length
        ? `${ruleWarning}${ruleControls}${bucketAssignments}<table class="class-grade-table"><thead><tr><th>Student</th>${bucketHeaders}<th>Subject total</th><th>Letter grade</th><th>Class rank</th></tr></thead><tbody>${rows.map((row) => {
            const student = studentsById.get(row.studentId);
            const valuesByName = new Map((row.bucketResults || []).map((bucket) => [bucket.name, bucket.average]));
            return `<tr><td>${this.escapeHtml(student?.name || row.studentId)}</td>${buckets.map((bucket) => `<td>${valuesByName.get(bucket.name) ?? '—'}</td>`).join('')}<td>${row.subjectTotal ?? '—'}</td><td>${this.escapeHtml(row.letterGrade || '—')}</td><td>${row.classRank ?? '—'}</td></tr>`;
          }).join("")}</tbody></table>`
        : `${ruleWarning}${ruleControls}${bucketAssignments}<p class="class-detail-empty">No report totals are available yet.</p>`;
      const ruleSelect = tableWrap.querySelector('[data-class-grade-rule]');
      ruleSelect?.addEventListener('change', async () => {
        ruleSelect.disabled = true;
        try {
          await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/grade-rule`, {
            method: 'PUT',
            body: { weightRuleId: ruleSelect.value }
          });
          await this.loadClassReports(classId);
        } catch (error) {
          ruleSelect.disabled = false;
          await AppDialogs.alert(error.message || 'Could not apply the weight rule.', {
            title: 'Could not apply weight rule',
            danger: true
          });
        }
      });
      tableWrap.querySelector('[data-save-grade-bucket-assignments]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const assignmentStatus = tableWrap.querySelector('[data-class-grade-assignment-status]');
        const assignments = [...tableWrap.querySelectorAll('[data-classwork-bucket]')].map((select) => ({
          classworkId: select.dataset.classworkBucket,
          bucketName: select.value
        }));
        button.disabled = true;
        if (assignmentStatus) assignmentStatus.textContent = 'Saving assessment assignments...';
        try {
          await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/grade-buckets`, {
            method: 'PUT',
            body: { assignments }
          });
          if (assignmentStatus) assignmentStatus.textContent = 'Assessment bucket assignments saved.';
          await this.loadClassReports(classId);
        } catch (error) {
          button.disabled = false;
          if (assignmentStatus) assignmentStatus.textContent = error.message || 'Could not save assessment assignments.';
        }
      });
      status.hidden = true;
      tableWrap.hidden = false;
      tableWrap.dataset.loaded = "true";
      tableWrap.removeAttribute("aria-busy");
    } catch (error) {
      if (!tableWrap.isConnected || classId !== this.selectedClassId) return;
      status.hidden = false;
      status.textContent = preserveExisting
        ? `Could not update weighted report totals: ${error.message || 'Please try again.'}`
        : error.message || 'Could not load weighted report totals.';
      tableWrap.hidden = !preserveExisting;
      tableWrap.removeAttribute("aria-busy");
    }
  },

  toggleClassWorkspaceSidebar() {
    const sidebar = document.querySelector("#class-workspace-sidebar");
    const toggle = sidebar?.querySelector(".class-workspace-sidebar-toggle");
    if (!sidebar || !toggle) return;

    if (window.matchMedia("(max-width: 820px)").matches) {
      this.setClassWorkspaceDrawerOpen(false);
      return;
    }

    const collapsed = !this.classWorkspaceSidebarCollapsed;
    this.classWorkspaceSidebarCollapsed = collapsed;
    sidebar.classList.toggle("is-collapsed", collapsed);
    document.body.classList.toggle("class-detail-sidebar-collapsed", collapsed);
    const label = `${collapsed ? "Expand" : "Collapse"} class sections`;
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  },

  toggleClassWorkspaceDrawer() {
    this.setClassWorkspaceDrawerOpen(!this.classWorkspaceDrawerOpen);
  },

  setClassWorkspaceDrawerOpen(open) {
    this.classWorkspaceDrawerOpen = Boolean(open);
    const sidebar = document.querySelector("#class-workspace-sidebar");
    const backdrop = document.querySelector(".class-workspace-sidebar-backdrop");
    const trigger = document.querySelector(".class-workspace-mobile-toggle");
    const sidebarToggle = sidebar?.querySelector(".class-workspace-sidebar-toggle");
    sidebar?.classList.toggle("is-open", this.classWorkspaceDrawerOpen);
    backdrop?.classList.toggle("is-open", this.classWorkspaceDrawerOpen);
    trigger?.setAttribute("aria-expanded", String(this.classWorkspaceDrawerOpen));
    if (sidebarToggle && window.matchMedia("(max-width: 820px)").matches) {
      const label = `${this.classWorkspaceDrawerOpen ? "Close" : "Open"} class sections`;
      sidebarToggle.setAttribute("aria-expanded", String(this.classWorkspaceDrawerOpen));
      sidebarToggle.setAttribute("aria-label", label);
      sidebarToggle.title = label;
    }
    document.body.classList.toggle("class-context-sidebar-drawer-open", this.classWorkspaceDrawerOpen);
  },

  setAttendanceSidebarExpanded(expanded) {
    const content = document.getElementById("class-detail-content");
    const toggle = content?.querySelector(".class-workspace-attendance-toggle");
    const submenu = content?.querySelector("#class-attendance-subnav");
    if (!toggle || !submenu) return;

    this.attendanceSidebarExpanded = Boolean(expanded);
    toggle.setAttribute("aria-expanded", String(this.attendanceSidebarExpanded));
    if (this.attendanceSidebarExpanded) {
      submenu.hidden = false;
      submenu.inert = false;
      submenu.setAttribute("aria-hidden", "false");
      requestAnimationFrame(() => {
        if (toggle.getAttribute("aria-expanded") === "true") submenu.classList.add("is-open");
      });
      return;
    }

    submenu.classList.remove("is-open");
    submenu.inert = true;
    submenu.setAttribute("aria-hidden", "true");
    setTimeout(() => {
      if (toggle.getAttribute("aria-expanded") === "false") submenu.hidden = true;
    }, 260);
  },

  toggleAttendanceSections() {
    const content = document.getElementById("class-detail-content");
    const toggle = content?.querySelector(".class-workspace-attendance-toggle");
    if (!toggle) return;

    const expanded = toggle.getAttribute("aria-expanded") === "true";
    const attendanceIsActive = content.querySelector("#class-tab-attendance")?.hidden === false;
    this.switchClassTab("attendance", false);
    this.setAttendanceSidebarExpanded(!(expanded && attendanceIsActive));
  },

  switchAttendanceView(viewName) {
    const validViews = ["take", "timetable", "summary", "sessions"];
    if (!validViews.includes(viewName)) {
      throw new RangeError(`Unknown attendance section: ${viewName}`);
    }

    const content = document.getElementById("class-detail-content");
    const selectedButton = content?.querySelector(`.class-attendance-subtab[data-attendance-view="${viewName}"]`);
    if (!content || !selectedButton) {
      throw new RangeError(`Attendance section is unavailable: ${viewName}`);
    }

    this.selectedAttendanceView = viewName;
    this.setAttendanceSidebarExpanded(true);
    content.querySelectorAll(".class-attendance-subtab").forEach((button) => {
      const active = button === selectedButton;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });

    const attendanceTab = content.querySelector("#class-tab-attendance");
    if (attendanceTab?.hidden) {
      this.switchClassTab("attendance", false);
      if (window.matchMedia("(max-width: 820px)").matches) this.setClassWorkspaceDrawerOpen(false);
      return;
    }
    content.querySelectorAll("#class-tab-attendance [data-attendance-view]").forEach((panel) => {
      panel.hidden = panel.dataset.attendanceView !== viewName;
    });
    if (window.matchMedia("(max-width: 820px)").matches) this.setClassWorkspaceDrawerOpen(false);
  },

  switchClassTab(tabName, closeDrawer = true) {
    const content = document.getElementById('class-detail-content');
    if (!content) return;

    const attendanceTab = content.querySelector("#class-tab-attendance");
    const shouldLoadAttendance = tabName === "attendance" && attendanceTab?.hidden !== false;
    const allTabs = content.querySelectorAll('.class-tab-content');
    allTabs.forEach((tab) => {
      tab.hidden = tab.id !== `class-tab-${tabName}`;
    });
    const selectedTab = content.querySelector(`#class-tab-${tabName}`);
    if (selectedTab) selectedTab.hidden = false;
    if (tabName === 'classwork') {
      this.loadClassFiles(this.selectedClassId);
      this.loadClassQuizzes(this.selectedClassId);
    }
    if (tabName === 'reports') {
      this.loadClassReports(this.selectedClassId);
    }
    if (shouldLoadAttendance) {
      this.loadClassAttendance(this.selectedClassId, {
        preserveExisting: true,
        useCachedData: true,
        refreshCached: true
      });
    }

    const allButtons = content.querySelectorAll('.class-tab-btn');
    allButtons.forEach(btn => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    if (closeDrawer && window.matchMedia("(max-width: 820px)").matches) {
      this.setClassWorkspaceDrawerOpen(false);
    }
  },
  

  async saveClassGrades() {
    const currentUser = Auth.getCurrentUser();
    if (!this.ensureTeacherAccess(currentUser)) {
      return;
    }
    const content = document.getElementById('class-detail-content');
    if (!content) return;

    const table = content.querySelector('#class-grades-table');
    if (!table) return;

    const studentGrades = {};
    table.querySelectorAll('tbody tr').forEach(row => {
      const email = row.dataset.email;
      if (!email) return;
      studentGrades[email] = {};
      row.querySelectorAll('[data-field]').forEach(cell => {
        if (cell.classList.contains('quiz-grade-cell')) return;
        const field = cell.dataset.field;
        studentGrades[email][field] = this.validateGradeValue(cell.textContent);
      });
    });

    const saveButton = content.querySelector('button[onclick="Classes.saveClassGrades()"]');
    if (saveButton) saveButton.disabled = true;
    try {
      await this.apiRequest(`/api/classes/${encodeURIComponent(this.selectedClassId)}/grades`, {
        method: 'PUT',
        body: { studentGrades }
      });
      await AppDialogs.alert('Class grades saved successfully.', { title: 'Grades saved' });
      await this.renderClassDetail();
    } catch (error) {
      console.error('Error saving class grades:', error);
      await AppDialogs.alert(error.message || 'Error saving class grades. Please try again.', {
        title: 'Could not save grades',
        danger: true
      });
    } finally {
      if (saveButton) saveButton.disabled = false;
    }
  },

  goBackToClasses() {
    this.selectedClassId = null;
    this.attendanceSelectedClassId = null;
    this.selectedAttendanceView = null;
    this.attendanceSidebarExpanded = false;
    UI.openTab(null, 'Classes');
    this.render();
  },

  async requestJoinClass(classId) {
    const currentUser = Auth.getCurrentUser();
    if (!currentUser) return;

    try {
      await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/join-requests`, {
        method: 'POST',
        body: {}
      });
      await AppDialogs.alert('Request sent! The teacher will review your request.', { title: 'Request sent' });
      await this.render();

    } catch (error) {
      console.error('Error requesting to join class:', error);
      await AppDialogs.alert(error.message || 'Error sending request. Please try again.', {
        title: 'Could not send request',
        danger: true
      });
    }
  },

  async acceptRequest(classId, requestId) {
    const currentUser = Auth.getCurrentUser();
    if (!this.ensureTeacherAccess(currentUser)) {
      return;
    }
    if (!currentUser) return;

    try {
      await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/join-requests/${encodeURIComponent(requestId)}/respond`, {
        method: 'POST',
        body: { action: 'accept' }
      });
      await AppDialogs.alert('Student accepted into class!', { title: 'Student added' });
      await this.render();

    } catch (error) {
      console.error('Error accepting request:', error);
      await AppDialogs.alert(error.message || 'Error accepting request. Please try again.', {
        title: 'Could not accept request',
        danger: true
      });
    }
  },

  async rejectRequest(classId, requestId) {
    const currentUser = Auth.getCurrentUser();
    if (!this.ensureTeacherAccess(currentUser)) {
      return;
    }
    if (!currentUser) return;

    try {
      await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/join-requests/${encodeURIComponent(requestId)}/respond`, {
        method: 'POST',
        body: { action: 'reject' }
      });
      await AppDialogs.alert('Request rejected.', { title: 'Request rejected' });
      await this.render();

    } catch (error) {
      console.error('Error rejecting request:', error);
      await AppDialogs.alert(error.message || 'Error rejecting request. Please try again.', {
        title: 'Could not reject request',
        danger: true
      });
    }
  },

  async createNewClass() {
    const currentUser = Auth.getCurrentUser();
    if (!this.ensureTeacherAccess(currentUser)) {
      return;
    }
    const className = await AppDialogs.prompt('Enter a name for your new class.', {
      title: 'Create a class',
      inputLabel: 'Class name',
      placeholder: 'For example, Biology 10'
    });
    if (!className || !className.trim()) return;

    const subject = await AppDialogs.prompt('What subject does this class teach?', {
      title: 'Set class subject',
      inputLabel: 'Subject',
      placeholder: 'For example, Biology'
    });
    if (!subject || !subject.trim()) return;

    if (!currentUser) return;

    try {
      await this.apiRequest('/api/classes', {
        method: 'POST',
        body: {
          name: className.trim(),
          subject: subject.trim(),
          schoolId: (typeof App !== 'undefined' && App.currentSchoolId) || currentUser.school_id
        }
      });
      await AppDialogs.alert('Class created successfully!', { title: 'Class created' });
      await this.render();

    } catch (error) {
      console.error('Error creating class:', error);
      await AppDialogs.alert(error.message || 'Error creating class. Please try again.', {
        title: 'Could not create class',
        danger: true
      });
    }
  },

  async updateJoinRequestsSetting(classId, value) {
    const allowStudentJoinRequests = value === "" ? null : value === "true";
    try {
      await this.apiRequest(`/api/classes/${encodeURIComponent(classId)}/join-settings`, {
        method: "PUT",
        body: { allowStudentJoinRequests }
      });
      await this.render();
    } catch (error) {
      await AppDialogs.alert(error.message || "Could not update class request settings.", {
        title: "Class request settings",
        danger: true
      });
      await this.render();
    }
  }
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = Classes;
}
