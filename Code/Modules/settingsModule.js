/**
 * Settings Module - Manages configuration settings from config.json
 */

const ThemeColorUtils = typeof module !== "undefined" && module.exports
  ? require("./colorUtils.js")
  : ColorUtils;

const Settings = {
  config: {},
  activeTab: "edit",
  activeImportSection: "students",
  timetableYearId: "",
  timetableView: "grid",

  async load() {
    try {
      const currentUser = (typeof App !== "undefined" && App.currentAccount) ? App.currentAccount : null;
      const email = currentUser?.email;

      if (!email) throw new Error("No signed-in user");

      const schoolQuery = App.currentSchoolId
        ? `&schoolId=${encodeURIComponent(App.currentSchoolId)}`
        : "";
      const url = `/api/schools/by-user?email=${encodeURIComponent(email)}${schoolQuery}`;
      const token = localStorage.getItem(Auth.SESSION_KEY);

      const response = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const json = await response.json();

      if (response.ok && json?.config_json) {
        this.config = {
          ...json.config_json,
          ...(!json.config_json.schoolName && json.school?.name ? { schoolName: json.school.name } : {})
        };
        App.currentSchoolId = json.school?.id || App.currentSchoolId;
      } else {
        throw new Error(json?.error || "Unable to load settings for the selected school.");
      }
      if (typeof App !== "undefined") {
        App.config = this.config;
        App.applyTheme();
        App.updateSidebarInfo();
      }
      this.render();
    } catch (e) {

      console.error("Failed to load config:", e);
      const container = document.getElementById("settings-content");
      if (container) {
        container.innerHTML = `<p style='color: red;'>Failed to load settings: ${this.escapeHtml(e.message)}</p>`;
      }
    }
  },

  escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  },

  render() {
    const container = document.getElementById("settings-content");
    if (!container) return;
    const config = this.config || {};
    const theme = config.theme || {};
    const fields = Array.isArray(config.gradeFields) ? config.gradeFields : [];
    const schoolName = config.schoolName || App.currentSchoolName || "School settings";
    const location = config.location || "Location not set";
    const userStatus = String(App.currentAccount?.status || "").toLowerCase();
    const canManageTimetable = userStatus === "sa"
      || userStatus === "school admin"
      || userStatus === "school administrator"
      || userStatus === "administrator"
      || userStatus === "global administrator"
      || userStatus === "admin";
    if (!canManageTimetable && this.activeTab === "timetable") this.activeTab = "edit";
    const previewColors = ["primary", "secondary", "accent", "background"].map((key) => {
      const color = this.isColorValue(theme[key]) ? this.normalizeColor(theme[key]) : "#d8d8d8";
      return `<span class="settings-preview-swatch" style="--swatch-color:${this.escapeHtml(color)}" title="${key}"></span>`;
    }).join("");

    container.innerHTML = `
      <div class="settings-page">
        <section class="settings-overview-card">
          <div class="settings-overview-copy">
            <div class="section-eyebrow">WORKSPACE CONFIGURATION</div>
            <h2>${this.escapeHtml(schoolName)}</h2>
            <p>${this.escapeHtml(location)} <span aria-hidden="true">·</span> ${fields.length} grade fields configured</p>
          </div>
          <div class="settings-theme-preview" aria-label="Current school theme">
            <span class="settings-theme-label">CURRENT THEME</span>
            <div class="settings-preview-swatches">${previewColors}</div>
          </div>
        </section>
        <div class="settings-intro">
          <div><div class="section-eyebrow">PREFERENCES</div><h2>School settings</h2></div>
          <p>Manage your school's identity, academic structure, timetable, student CSV imports, grade weights, and API connection. <a class="docs-inline-link" href="/Docs/doc.html#school-settings" target="_blank" rel="noopener" aria-label="Read settings documentation" title="Read settings documentation"><span class="icon-mask icon-info" aria-hidden="true"></span></a></p>
        </div>
        <nav class="settings-tabs" aria-label="Settings sections">
          <div class="settings-nav-group">
            <span class="settings-nav-label">School</span>
            <button type="button" class="settings-tab ${this.activeTab === "edit" ? "active" : ""}" data-settings-tab="edit">Edit School</button>
          </div>
          <div class="settings-nav-group">
            <span class="settings-nav-label">Academics</span>
            <button type="button" class="settings-tab ${this.activeTab === "academic" ? "active" : ""}" data-settings-tab="academic">Academic structure</button>
            <div class="settings-academic-picker" data-academic-picker hidden>
              <button type="button" data-academic-section="academic-years">Academic Years</button>
              <button type="button" data-academic-section="reporting-periods">Reporting Periods</button>
              <button type="button" data-academic-section="levels">Levels &amp; Streams</button>
              <button type="button" data-academic-section="subjects">Subject Catalog</button>
              <button type="button" data-academic-section="rules">Subject Rules</button>
              <button type="button" data-academic-section="grade-fields">Grade Fields</button>
              <button type="button" data-academic-section="settings">Academic Settings</button>
            </div>
            ${canManageTimetable ? `<button type="button" class="settings-tab ${this.activeTab === "timetable" ? "active" : ""}" data-settings-tab="timetable">Timetable</button>` : ""}
          </div>
          <div class="settings-nav-group">
            <span class="settings-nav-label">Data &amp; grading</span>
            <button type="button" class="settings-tab ${this.activeTab === "imports" ? "active" : ""}" data-settings-tab="imports">CSV imports</button>
            <div class="settings-csv-import-picker" data-csv-import-picker hidden>
              <button type="button" data-csv-import-section="students" class="${this.activeImportSection === "students" ? "active" : ""}">Student imports</button>
              <button type="button" disabled><span>Subject import</span><small>Coming soon</small></button>
              <button type="button" disabled><span>Class import</span><small>Coming soon</small></button>
              <button type="button" data-csv-import-section="teachers" class="${this.activeImportSection === "teachers" ? "active" : ""}">Teacher imports</button>
              <button type="button" disabled><span>Staff import</span><small>Coming soon</small></button>
            </div>
            <button type="button" class="settings-tab ${this.activeTab === "gradeweights" ? "active" : ""}" data-settings-tab="gradeweights">Grade weights</button>
          </div>
          <div class="settings-nav-group">
            <span class="settings-nav-label">Integrations</span>
            <button type="button" class="settings-tab ${this.activeTab === "apis" ? "active" : ""}" data-settings-tab="apis">API connection</button>
          </div>
        </nav>
        <form id="settings-form" class="settings-form">
          <section class="settings-panel ${this.activeTab === "edit" ? "active" : ""}" data-settings-panel="edit">
            <div class="settings-panel-heading"><h3>Edit School</h3><p>Update school information and visual theme in one place.</p></div>
            <div class="settings-field"><span>School ID</span><output class="settings-readonly-value">${this.escapeHtml(App.currentSchoolId || config.schoolId || "")}</output></div>
            ${this.settingInput("School Name", "schoolName", config.schoolName || "")}
            ${this.settingInput("Location", "location", config.location || "")}
            <div class="settings-panel-heading"><h3>School theme</h3>
            <p class="settings-help">These colors apply to this school's LMS.</p>
            </div>
            <div class="settings-color-grid">
              ${["primary", "secondary", "accent", "success", "warning", "background", "text"].map((key) => this.settingColor(key, theme[key] || "")).join("")}
            </div>
          </section>
          <section class="settings-panel ${this.activeTab === "academic" ? "active" : ""}" data-settings-panel="academic">
            <div id="academic-structure-content"></div>
          </section>
          ${canManageTimetable ? `<section class="settings-panel ${this.activeTab === "timetable" ? "active" : ""}" data-settings-panel="timetable">
            <div class="settings-panel-heading"><h3>School timetable</h3><p>Set weekly time periods, class requirements, generate a conflict-checked draft, then edit and publish it.</p></div>
            <div data-timetable-content></div>
          </section>` : ""}
          <section class="settings-panel ${this.activeTab === "imports" ? "active" : ""}" data-settings-panel="imports">
            <div data-csv-import-panel></div>
          </section>
          <section class="settings-panel ${this.activeTab === "gradeweights" ? "active" : ""}" data-settings-panel="gradeweights">
            <div class="settings-panel-heading"><h3>Grade weights</h3><p>Configure the school-wide Coursework and Exam split.</p></div>
            <div class="grade-weight-grid">
              <label class="settings-field"><span>Coursework name</span><input class="settings-input" type="text" id="grade-coursework-name" value="Coursework"></label>
              <label class="settings-field"><span>Coursework weight</span><input class="settings-input" type="number" min="0" max="100" id="grade-coursework-weight" value="40"></label>
              <label class="settings-field"><span>Exam name</span><input class="settings-input" type="text" id="grade-exam-name" value="Exam"></label>
              <label class="settings-field"><span>Exam weight</span><input class="settings-input" type="number" min="0" max="100" id="grade-exam-weight" value="60"></label>
              <label class="settings-field"><span>Rounding places</span><select class="settings-input" id="grade-rounding"><option value="0">Whole number</option><option value="1" selected>1 decimal place</option><option value="2">2 decimal places</option><option value="4">4 decimal places</option></select></label>
            </div>
            <p class="grade-weight-status" id="grade-weight-status" role="status"></p>
            <button type="button" class="app-primary-button" id="save-grade-weights">Save grade weights</button>
          </section>
          <section class="settings-panel ${this.activeTab === "apis" ? "active" : ""}" data-settings-panel="apis">
            <div class="settings-panel-heading"><h3>API connection</h3><p>Configure the endpoint used by connected school services.</p></div>
            ${this.settingInput("Student API Endpoint", "apiEndpoint", config.apiEndpoint || "")}
          </section>
          <div class="settings-actions">
            <div id="settings-save-status" class="settings-save-status" role="status" aria-live="polite"></div>
            <div class="settings-action-buttons">
              <button type="button" class="settings-save app-primary-button" id="settings-save">Save changes</button>
              <button type="button" class="settings-reload app-secondary-button" id="settings-reload">Reload</button>
            </div>
          </div>
        </form>
      </div>`;

    container.querySelectorAll(".settings-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        container.querySelectorAll(".settings-tab").forEach((item) => item.classList.remove("active"));
        container.querySelectorAll(".settings-panel").forEach((panel) => panel.classList.remove("active"));
        tab.classList.add("active");
          this.activeTab = tab.dataset.settingsTab;
          container.querySelector(`[data-settings-panel="${tab.dataset.settingsTab}"]`)?.classList.add("active");
          const academicPicker = container.querySelector("[data-academic-picker]");
          if (academicPicker) academicPicker.hidden = tab.dataset.settingsTab !== "academic";
          const csvImportPicker = container.querySelector("[data-csv-import-picker]");
          if (csvImportPicker) csvImportPicker.hidden = tab.dataset.settingsTab !== "imports";
          const actions = container.querySelector(".settings-actions");
          if (actions) actions.hidden = tab.dataset.settingsTab === "timetable";
          if (tab.dataset.settingsTab === "timetable") {
            this.loadTimetable(container.querySelector("[data-timetable-content]"));
          }
      });
    });
    container.querySelectorAll("[data-academic-section]").forEach((button) => {
      button.addEventListener("click", () => {
        container.querySelectorAll("[data-academic-section]").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        if (typeof AcademicStructure !== "undefined") {
          AcademicStructure.activeTab = button.dataset.academicSection;
          const academicContent = container.querySelector("#academic-structure-content");
          if (academicContent) AcademicStructure.renderPanel(academicContent.querySelector("[data-academic-content]") || academicContent);
        }
      });
    });
    container.querySelectorAll("[data-csv-import-section]").forEach((button) => {
      button.addEventListener("click", () => {
        this.activeImportSection = button.dataset.csvImportSection;
        container.querySelectorAll("[data-csv-import-section]").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        this.renderImportPanel(container);
      });
    });
    container.querySelectorAll("[data-theme-key]").forEach((colorInput) => {
      colorInput.addEventListener("input", () => {
        const textInput = container.querySelector(`[data-theme-text-key="${colorInput.dataset.themeKey}"]`);
        if (textInput) textInput.value = colorInput.value;
      });
    });
    container.querySelectorAll(".settings-color-field").forEach((field) => {
      const colorInput = field.querySelector("[data-theme-key]");
      const textInput = field.querySelector("[data-theme-text-key]");
      textInput?.addEventListener("input", () => {
        const pickerColor = ThemeColorUtils.toPickerColor(textInput.value);
        if (pickerColor) colorInput.value = pickerColor;
      });
    });
    container.querySelector("#settings-save").onclick = () => this.save();
    container.querySelector("#settings-reload").onclick = () => this.load();
    this.attachGradeWeights(container);
    const academicContent = container.querySelector("#academic-structure-content");
    if (academicContent && typeof AcademicStructure !== "undefined") {
      AcademicStructure.load(academicContent);
    }
    const academicPicker = container.querySelector("[data-academic-picker]");
    if (academicPicker) academicPicker.hidden = this.activeTab !== "academic";
    const csvImportPicker = container.querySelector("[data-csv-import-picker]");
    if (csvImportPicker) csvImportPicker.hidden = this.activeTab !== "imports";
    const settingsActions = container.querySelector(".settings-actions");
    if (settingsActions) settingsActions.hidden = this.activeTab === "timetable";
    if (this.activeTab === "timetable") {
      this.loadTimetable(container.querySelector("[data-timetable-content]"));
    }
    const activeAcademicSection = container.querySelector(
      `[data-academic-section="${typeof AcademicStructure !== "undefined" ? AcademicStructure.activeTab : "academic-years"}"]`
    );
    if (activeAcademicSection) {
      container.querySelectorAll("[data-academic-section]").forEach((item) => item.classList.remove("active"));
      activeAcademicSection.classList.add("active");
    }
    this.renderImportPanel(container);
  },

  renderImportPanel(container) {
    const panel = container.querySelector("[data-csv-import-panel]");
    if (!panel) return;
    const importingTeachers = this.activeImportSection === "teachers";
    panel.innerHTML = `
      <div class="settings-panel-heading">
        <h3>${importingTeachers ? "Teacher imports" : "Student imports"}</h3>
        <p>${importingTeachers
          ? "Create one-time teacher invitations. Teachers can be assigned to classes only after claiming the invitation and activating their account."
          : "Import a student roster from a CSV file."}</p>
      </div>
      <div data-csv-import-entry></div>
    `;
    if (typeof RosterImport !== "undefined") {
      RosterImport.attachEntry(
        panel.querySelector("[data-csv-import-entry]"),
        importingTeachers ? "Start teacher import" : "Start student import",
        importingTeachers ? "teacher" : "student"
      );
    }
  },

  async requestTimetable(payload = null, queryYearId = "") {
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const query = new URLSearchParams({ schoolId: schoolId || "" });
    if (queryYearId) query.set("academicYearId", queryYearId);
    const response = await fetch(`/api/schools/academic/timetable${payload ? "" : `?${query.toString()}`}`, {
      method: payload ? "POST" : "GET",
      headers: {
        ...(payload ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(payload ? { body: JSON.stringify({ ...payload, schoolId }) } : {})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load the school timetable.");
    return result;
  },

  async loadTimetable(container) {
    if (!container) return;
    container.innerHTML = '<p class="class-detail-empty">Loading timetable settings...</p>';
    const requestedYearId = this.timetableYearId;
    try {
      const result = await this.requestTimetable(null, requestedYearId);
      if (!container.isConnected || requestedYearId !== this.timetableYearId) return;
      this.timetableYearId = result.academicYear?.id || "";
      this.renderTimetable(container, result);
    } catch (error) {
      if (!container.isConnected || requestedYearId !== this.timetableYearId) return;
      container.innerHTML = `<p class="class-attendance-error">${this.escapeHtml(error.message)}</p>`;
    }
  },

  timetableBlockEditorRow(block = {}, periodType = "lesson") {
    const type = block.period_type === "break" ? "break" : periodType;
    return `<div class="timetable-block-editor-row" data-timetable-block-row data-period-type="${type}">
      <label class="settings-field"><span>${type === "break" ? "Break name" : "Period name"}</span><input class="settings-input" data-block-label maxlength="80" value="${this.escapeHtml(block.label || (type === "break" ? "Break" : ""))}" placeholder="${type === "break" ? "e.g. Lunch" : "e.g. Period 1"}"></label>
      <label class="settings-field"><span>Starts</span><input class="settings-input" data-block-start type="time" value="${this.escapeHtml(this.formatTimetableTime(block.starts_at))}"></label>
      <label class="settings-field"><span>Ends</span><input class="settings-input" data-block-end type="time" value="${this.escapeHtml(this.formatTimetableTime(block.ends_at))}"></label>
      ${type === "lesson" ? `<label class="settings-field"><span>Available</span><select class="settings-input" data-block-active><option value="true" ${block.active !== false ? "selected" : ""}>Yes</option><option value="false" ${block.active === false ? "selected" : ""}>No</option></select></label>` : ""}
      <button type="button" class="timetable-remove-block" data-remove-timetable-block aria-label="Remove ${type}">Remove</button>
    </div>`;
  },

  formatTimetableTime(value) {
    return String(value || "").slice(0, 5);
  },

  timetableMinutes(value) {
    const match = String(value || "").match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  },

  timetableTimeFromMinutes(value) {
    const totalMinutes = Math.max(0, Math.min(1439, Math.floor(value)));
    return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
  },

  generateDayPeriods(day, breaks) {
    const dayStart = this.timetableMinutes(day.startsAt);
    const dayEnd = this.timetableMinutes(day.endsAt);
    if (dayStart === null || dayEnd === null || dayEnd <= dayStart) {
      throw new Error(`Enter valid start and end times for ${day.name}.`);
    }
    const normalizedBreaks = breaks.map((block) => {
      const start = this.timetableMinutes(block.startsAt);
      const end = this.timetableMinutes(block.endsAt);
      if (!block.label || start === null || end === null || end <= start || start < dayStart || end > dayEnd) {
        throw new Error(`Each break on ${day.name} needs a name and valid times within the school day.`);
      }
      return { ...block, start, end, periodType: "break", active: false };
    }).sort((left, right) => left.start - right.start);
    if (normalizedBreaks.some((block, index) => index > 0 && block.start < normalizedBreaks[index - 1].end)) {
      throw new Error(`Breaks on ${day.name} cannot overlap.`);
    }

    const segments = [];
    let cursor = dayStart;
    for (const block of normalizedBreaks) {
      if (block.start > cursor) segments.push({ start: cursor, end: block.start });
      cursor = block.end;
    }
    if (cursor < dayEnd) segments.push({ start: cursor, end: dayEnd });
    const lessons = [];
    let lessonIndex = 1;
    if (day.periodMode === "duration") {
      const duration = Number(day.lessonDurationMinutes);
      if (!Number.isInteger(duration) || duration < 5 || duration > 240) {
        throw new Error(`Set a lesson duration from 5 to 240 minutes for ${day.name}.`);
      }
      for (const segment of segments) {
        for (let start = segment.start; start + duration <= segment.end; start += duration) {
          lessons.push({
            label: `Period ${lessonIndex++}`,
            startsAt: this.timetableTimeFromMinutes(start),
            endsAt: this.timetableTimeFromMinutes(start + duration),
            periodType: "lesson",
            active: true
          });
        }
      }
    } else if (day.periodMode === "count") {
      const periodCount = Number(day.periodsPerDay);
      const availableMinutes = segments.reduce((total, segment) => total + segment.end - segment.start, 0);
      if (!Number.isInteger(periodCount) || periodCount < 1 || periodCount > 40
        || periodCount > availableMinutes || periodCount < segments.length) {
        throw new Error(`The period count for ${day.name} cannot fit around the school hours and breaks.`);
      }
      const counts = segments.map(() => 1);
      for (let remaining = periodCount - counts.length; remaining > 0; remaining -= 1) {
        let bestIndex = -1;
        let bestScore = -1;
        segments.forEach((segment, index) => {
          const length = segment.end - segment.start;
          if (counts[index] >= length) return;
          const score = length / (counts[index] + 1);
          if (score > bestScore) {
            bestIndex = index;
            bestScore = score;
          }
        });
        if (bestIndex < 0) throw new Error(`The period count for ${day.name} cannot fit around the school hours and breaks.`);
        counts[bestIndex] += 1;
      }
      segments.forEach((segment, index) => {
        const count = counts[index];
        const segmentLength = segment.end - segment.start;
        const baseLength = Math.floor(segmentLength / count);
        let extraMinutes = segmentLength % count;
        let start = segment.start;
        for (let slot = 0; slot < count; slot += 1) {
          const length = baseLength + (extraMinutes > 0 ? 1 : 0);
          extraMinutes -= extraMinutes > 0 ? 1 : 0;
          lessons.push({
            label: `Period ${lessonIndex++}`,
            startsAt: this.timetableTimeFromMinutes(start),
            endsAt: this.timetableTimeFromMinutes(start + length),
            periodType: "lesson",
            active: true
          });
          start += length;
        }
      });
    }
    return [...lessons, ...normalizedBreaks].map((block) => ({
      ...block,
      dayOfWeek: Number(day.dayOfWeek),
      startsAt: block.startsAt || this.timetableTimeFromMinutes(block.start),
      endsAt: block.endsAt || this.timetableTimeFromMinutes(block.end)
    })).sort((left, right) => left.startsAt.localeCompare(right.startsAt))
      .map((block, index) => ({ ...block, periodOrder: index + 1 }));
  },

  renderTimetable(container, data) {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const requirementsByClass = new Map((data.requirements || []).map((item) => [String(item.class_id), item]));
    const yearOptions = (data.academicYears || []).map((year) =>
      `<option value="${this.escapeHtml(year.id)}" ${String(data.academicYear?.id) === String(year.id) ? "selected" : ""}>${this.escapeHtml(year.name)}</option>`
    ).join("");
    const requirementRows = (data.classes || []).map((classRow) => {
      const requirement = requirementsByClass.get(String(classRow.id));
      const teachers = classRow.teachers || [];
      return `<tr data-requirement-class="${this.escapeHtml(classRow.id)}">
        <td>${this.escapeHtml(classRow.name)}<small>${this.escapeHtml(classRow.subject || "")}</small></td>
        <td><select class="settings-input" data-requirement-teacher><option value="">Choose teacher</option>${teachers.map((teacher) =>
          `<option value="${this.escapeHtml(teacher.id)}" ${String(requirement?.teacher_id) === String(teacher.id) ? "selected" : ""}>${this.escapeHtml(teacher.name)}</option>`
        ).join("")}</select></td>
        <td><input class="settings-input" data-requirement-count type="number" min="0" max="40" value="${this.escapeHtml(requirement?.periods_per_week || 0)}" aria-label="Periods per week for ${this.escapeHtml(classRow.name)}"></td>
      </tr>`;
    }).join("");
    const availableTeacherCount = new Set((data.classes || []).flatMap((classRow) =>
      (classRow.teachers || []).map((teacher) => String(teacher.id))
    )).size;
    const currentPeriods = (data.periods || []).filter((period) => period.is_current !== false);
    const activePeriods = currentPeriods.filter((period) => period.active && period.period_type !== "break");
    const timetable = data.timetable;
    const isDraft = timetable?.status === "draft";
    const entries = (data.entries || []).slice().sort((left, right) => {
      const leftDay = Number(left.period?.day_of_week ?? 7);
      const rightDay = Number(right.period?.day_of_week ?? 7);
      return leftDay - rightDay
        || Number(left.period?.period_order || 0) - Number(right.period?.period_order || 0)
        || String(left.class_name).localeCompare(String(right.class_name));
    });
    const staleDraft = isDraft && entries.some((entry) => entry.period?.is_current === false
      || !activePeriods.some((period) => String(period.id) === String(entry.time_period_id)));
    const moveSelect = (entry) => {
      const period = entry.period || {};
      const periodName = `${days[Number(period.day_of_week)] || "Day"} · ${this.formatTimetableTime(period.starts_at)}–${this.formatTimetableTime(period.ends_at)}${period.label ? ` · ${period.label}` : ""}`;
      const availablePeriods = activePeriods.some((item) => String(item.id) === String(entry.time_period_id))
        ? activePeriods
        : [...activePeriods, period.id ? { ...period, id: entry.time_period_id, active: false } : null].filter(Boolean);
      return isDraft ? `<select class="settings-input" data-timetable-move-entry="${this.escapeHtml(entry.id)}" aria-label="Move ${this.escapeHtml(entry.class_name)} to another period">${availablePeriods.map((item) => `<option value="${this.escapeHtml(item.id)}" ${String(item.id) === String(entry.time_period_id) ? "selected" : ""}>${days[Number(item.day_of_week)] || "Day"} · ${this.formatTimetableTime(item.starts_at)}–${this.formatTimetableTime(item.ends_at)}${item.label ? ` · ${this.escapeHtml(item.label)}` : ""}</option>`).join("")}</select>` : periodName;
    };
    const entryRows = entries.map((entry) => {
      const period = entry.period || {};
      const periodName = `${days[Number(period.day_of_week)] || "Day"} · ${this.formatTimetableTime(period.starts_at)}–${this.formatTimetableTime(period.ends_at)}${period.label ? ` · ${period.label}` : ""}`;
      return `<tr><td>${this.escapeHtml(entry.class_name)}</td><td>${this.escapeHtml(entry.teacher_name)}</td><td>${this.escapeHtml(periodName)}</td><td>${moveSelect(entry)}</td></tr>`;
    }).join("");
    const daySettingsByDay = new Map((data.daySettings || []).map((day) => [Number(day.day_of_week), day]));
    const dayRows = days.map((name, dayOfWeek) => {
      const settings = daySettingsByDay.get(dayOfWeek) || {};
      const isSchoolDay = settings.is_school_day !== false;
      const mode = ["duration", "count", "manual"].includes(settings.period_mode) ? settings.period_mode : "duration";
      const dayPeriods = currentPeriods.filter((period) => Number(period.day_of_week) === dayOfWeek);
      const lessonRows = dayPeriods.filter((period) => period.period_type !== "break");
      const breakRows = dayPeriods.filter((period) => period.period_type === "break");
      return `<article class="timetable-day-settings" data-timetable-day-row data-day-of-week="${dayOfWeek}">
        <header class="timetable-day-heading">
          <label><input type="checkbox" data-day-open ${isSchoolDay ? "checked" : ""}><span>${name}</span></label>
          <span>${isSchoolDay ? "School day" : "Closed"}</span>
        </header>
        <div class="timetable-day-controls" data-day-controls ${isSchoolDay ? "" : "hidden"}>
          <div class="timetable-day-hours">
            <label class="settings-field"><span>School starts</span><input class="settings-input" type="time" data-day-start value="${this.escapeHtml(this.formatTimetableTime(settings.starts_at || "08:00"))}"></label>
            <label class="settings-field"><span>School ends</span><input class="settings-input" type="time" data-day-end value="${this.escapeHtml(this.formatTimetableTime(settings.ends_at || "15:00"))}"></label>
            <label class="settings-field"><span>Period setup</span><select class="settings-input" data-period-mode>
              <option value="duration" ${mode === "duration" ? "selected" : ""}>By lesson duration</option>
              <option value="count" ${mode === "count" ? "selected" : ""}>By periods per day</option>
              <option value="manual" ${mode === "manual" ? "selected" : ""}>Manual periods</option>
            </select></label>
            <label class="settings-field" data-mode-panel="duration" ${mode === "duration" ? "" : "hidden"}><span>Lesson length (minutes)</span><input class="settings-input" type="number" min="5" max="240" step="1" data-lesson-duration value="${this.escapeHtml(settings.lesson_duration_minutes || 40)}"></label>
            <label class="settings-field" data-mode-panel="count" ${mode === "count" ? "" : "hidden"}><span>Periods per day</span><input class="settings-input" type="number" min="1" max="40" step="1" data-period-count value="${this.escapeHtml(settings.periods_per_day || Math.max(1, lessonRows.length))}"></label>
          </div>
          <section class="timetable-block-editor" data-manual-blocks ${mode === "manual" ? "" : "hidden"}>
            <h5>Lesson periods</h5>
            <div data-manual-block-list>${lessonRows.map((period) => this.timetableBlockEditorRow(period, "lesson")).join("")}</div>
            <button type="button" class="app-secondary-button" data-add-manual-block>Add lesson period</button>
          </section>
          <section class="timetable-block-editor">
            <h5>Breaks</h5>
            <div data-break-list>${breakRows.map((period) => this.timetableBlockEditorRow(period, "break")).join("")}</div>
            <button type="button" class="app-secondary-button" data-add-break>Add break</button>
          </section>
        </div>
      </article>`;
    }).join("");

    const currentByDayOrder = new Map(currentPeriods.map((period) => [`${period.day_of_week}:${period.period_order}`, period]));
    const gridOrders = new Set(currentPeriods.map((period) => Number(period.period_order)));
    entries.forEach((entry) => {
      if (Number.isInteger(Number(entry.period?.period_order))) gridOrders.add(Number(entry.period.period_order));
    });
    const orderedGridRows = [...gridOrders].filter((order) => order > 0).sort((left, right) => left - right);
    const scheduleGridRows = orderedGridRows.map((order) => `<tr><th scope="row">Period ${order}</th>${days.map((name, dayOfWeek) => {
      const matchingEntries = entries.filter((entry) => Number(entry.period?.day_of_week) === dayOfWeek
        && Number(entry.period?.period_order) === order);
      const period = matchingEntries[0]?.period || currentByDayOrder.get(`${dayOfWeek}:${order}`);
      const settings = daySettingsByDay.get(dayOfWeek);
      if (settings?.is_school_day === false) return `<td><span class="timetable-grid-closed">Closed</span></td>`;
      if (!period) return "<td><span class=\"timetable-grid-empty\">—</span></td>";
      const time = `${this.formatTimetableTime(period.starts_at)}–${this.formatTimetableTime(period.ends_at)}`;
      if (period.period_type === "break") {
        return `<td><div class="timetable-grid-block timetable-grid-break"><strong>${this.escapeHtml(period.label || "Break")}</strong><small>${time}</small></div></td>`;
      }
      const assigned = matchingEntries.map((entry) => `<div class="timetable-grid-class"><strong>${this.escapeHtml(entry.class_name)}</strong><small>${this.escapeHtml(entry.teacher_name)}</small>${isDraft ? moveSelect(entry) : ""}</div>`).join("");
      const periodLabel = period.label || `Period ${order}`;
      return `<td><div class="timetable-grid-block"><strong>${this.escapeHtml(periodLabel)}</strong><small>${time}</small>${assigned || `<span class="timetable-grid-empty">${period.active === false ? "Unavailable" : "No class assigned"}</span>`}</div></td>`;
    }).join("")}</tr>`).join("");
    container.innerHTML = `
      <div class="timetable-admin">
        <div class="timetable-toolbar">
          <label class="settings-field"><span>Academic year</span><select class="settings-input" data-timetable-year>${yearOptions}</select></label>
          <span class="timetable-status">${data.academicYear ? `${this.escapeHtml(data.academicYear.name)} · ${this.escapeHtml(timetable?.status || "Not generated")}` : "Create an academic year before setting a timetable."}</span>
        </div>
        ${data.academicYear ? `
          <section class="timetable-editor-section">
            <h4>School hours and period setup</h4>
            <p>Set each day's hours, choose how lessons are divided, and add breaks. Breaks are excluded from generated lesson periods.</p>
            <div class="timetable-day-settings-list">${dayRows}</div>
            <button type="button" class="app-primary-button" data-timetable-save-days>Save school hours and periods</button>
          </section>
          <section class="timetable-editor-section">
            <h4>Weekly class requirements</h4>
            <p>Choose the teacher and number of periods per week for each class. Leave the count at 0 to exclude a class.</p>
            ${data.classes?.length && !availableTeacherCount ? '<p class="class-attendance-error">No active teachers are available. Import and activate a teacher before assigning weekly periods.</p>' : ""}
            <div class="class-table-wrap"><table class="class-grade-table"><thead><tr><th>Class / subject</th><th>Teacher</th><th>Periods per week</th></tr></thead><tbody>${requirementRows || '<tr><td colspan="3">Create classes before assigning timetable periods.</td></tr>'}</tbody></table></div>
            <button type="button" class="app-secondary-button" data-timetable-save-requirements>Save requirements</button>
          </section>
          <section class="timetable-editor-section">
            <div class="timetable-draft-heading"><div><h4>Weekly timetable</h4><p>Generation avoids class, teacher, and shared-student conflicts. Draft entries can be moved before publishing.</p></div><div class="timetable-draft-actions"><button type="button" class="app-secondary-button" data-timetable-generate>Generate draft</button>${isDraft && !staleDraft ? '<button type="button" class="app-primary-button" data-timetable-publish>Publish timetable</button>' : ""}</div></div>
            ${staleDraft ? '<p class="class-attendance-error">This draft uses periods from an older school schedule. Generate a new draft before publishing.</p>' : ""}
            <div class="timetable-view-toggle" role="group" aria-label="Timetable view"><button type="button" class="app-secondary-button ${this.timetableView === "grid" ? "active" : ""}" data-timetable-view-toggle="grid" aria-pressed="${this.timetableView === "grid"}">Weekly grid</button><button type="button" class="app-secondary-button ${this.timetableView === "table" ? "active" : ""}" data-timetable-view-toggle="table" aria-pressed="${this.timetableView === "table"}">Table view</button></div>
            <div data-timetable-view-panel="grid" ${this.timetableView === "grid" ? "" : "hidden"}><div class="class-table-wrap timetable-grid-wrap"><table class="timetable-week-grid"><thead><tr><th>Period</th>${days.map((day) => `<th>${day}</th>`).join("")}</tr></thead><tbody>${scheduleGridRows || '<tr><td colspan="8" class="class-detail-empty">Set school hours to create timetable periods.</td></tr>'}</tbody></table></div></div>
            <div data-timetable-view-panel="table" ${this.timetableView === "table" ? "" : "hidden"}>${entryRows ? `<div class="class-table-wrap"><table class="class-grade-table"><thead><tr><th>Class</th><th>Teacher</th><th>Current period</th><th>${isDraft ? "Move to" : ""}</th></tr></thead><tbody>${entryRows}</tbody></table></div>` : '<p class="class-detail-empty">Save requirements and generate a draft to see class assignments here.</p>'}</div>
          </section>
        ` : ""}
        <p class="class-attendance-status" data-timetable-status role="status" aria-live="polite"></p>
      </div>
    `;
    container.querySelector("[data-timetable-year]")?.addEventListener("change", (event) => {
      this.timetableYearId = event.target.value;
      this.loadTimetable(container);
    });
    const status = container.querySelector("[data-timetable-status]");
    const showError = (message) => {
      status.textContent = message;
      status.classList.add("class-attendance-error");
    };
    const submit = async (payload, successMessage) => {
      status.textContent = "";
      status.classList.remove("class-attendance-error");
      const controls = [...container.querySelectorAll(".timetable-admin button, .timetable-admin select, .timetable-admin input")];
      const previousDisabledStates = controls.map((control) => control.disabled);
      controls.forEach((control) => { control.disabled = true; });
      status.textContent = "Saving timetable changes...";
      try {
        await this.requestTimetable({ ...payload, academicYearId: data.academicYear?.id });
        await this.loadTimetable(container);
        const refreshedStatus = container.querySelector("[data-timetable-status]");
        if (refreshedStatus) {
          refreshedStatus.textContent = successMessage;
          refreshedStatus.classList.remove("class-attendance-error");
        }
      } catch (error) {
        showError(error.message || "Could not update the timetable.");
      } finally {
        controls.forEach((control, index) => {
          control.disabled = previousDisabledStates[index];
        });
      }
    };
    const updateDayControls = (dayRow) => {
      const isOpen = dayRow.querySelector("[data-day-open]").checked;
      dayRow.querySelector("[data-day-controls]").hidden = !isOpen;
      const mode = dayRow.querySelector("[data-period-mode]").value;
      dayRow.querySelectorAll("[data-mode-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.modePanel !== mode;
      });
      dayRow.querySelector("[data-manual-blocks]").hidden = mode !== "manual";
      dayRow.querySelector(".timetable-day-heading > span").textContent = isOpen ? "School day" : "Closed";
    };
    container.querySelectorAll("[data-timetable-day-row]").forEach((dayRow) => {
      dayRow.querySelector("[data-day-open]").addEventListener("change", () => updateDayControls(dayRow));
      dayRow.querySelector("[data-period-mode]").addEventListener("change", () => updateDayControls(dayRow));
    });
    const defaultBlockTimes = (dayRow, duration) => {
      const start = this.timetableMinutes(dayRow.querySelector("[data-day-start]").value);
      const end = this.timetableMinutes(dayRow.querySelector("[data-day-end]").value);
      if (start === null || end === null || end - start < duration) {
        throw new Error("The block does not fit within this day's school hours.");
      }
      const currentRows = [...dayRow.querySelectorAll("[data-timetable-block-row]")];
      let candidateStart = start;
      currentRows.forEach((row) => {
        const rowEnd = this.timetableMinutes(row.querySelector("[data-block-end]").value);
        if (rowEnd !== null) candidateStart = Math.max(candidateStart, rowEnd);
      });
      if (candidateStart + duration > end) candidateStart = Math.max(start, end - duration);
      return {
        startsAt: this.timetableTimeFromMinutes(candidateStart),
        endsAt: this.timetableTimeFromMinutes(candidateStart + duration)
      };
    };
    container.querySelectorAll("[data-add-manual-block]").forEach((button) => {
      button.addEventListener("click", () => {
        const dayRow = button.closest("[data-timetable-day-row]");
        try {
          const times = defaultBlockTimes(dayRow, 40);
          const list = dayRow.querySelector("[data-manual-block-list]");
          list.insertAdjacentHTML("beforeend", this.timetableBlockEditorRow({
            label: `Period ${list.querySelectorAll("[data-timetable-block-row]").length + 1}`,
            starts_at: times.startsAt,
            ends_at: times.endsAt,
            active: true
          }, "lesson"));
        } catch (error) {
          showError(error.message);
        }
      });
    });
    container.querySelectorAll("[data-add-break]").forEach((button) => {
      button.addEventListener("click", () => {
        const dayRow = button.closest("[data-timetable-day-row]");
        try {
          const times = defaultBlockTimes(dayRow, 15);
          dayRow.querySelector("[data-break-list]").insertAdjacentHTML("beforeend", this.timetableBlockEditorRow({
            label: "Break",
            starts_at: times.startsAt,
            ends_at: times.endsAt,
            period_type: "break"
          }, "break"));
        } catch (error) {
          showError(error.message);
        }
      });
    });
    container.addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-remove-timetable-block]");
      if (removeButton) removeButton.closest("[data-timetable-block-row]")?.remove();
      const viewButton = event.target.closest("[data-timetable-view-toggle]");
      if (viewButton) {
        this.timetableView = viewButton.dataset.timetableViewToggle;
        container.querySelectorAll("[data-timetable-view-toggle]").forEach((button) => {
          const active = button.dataset.timetableViewToggle === this.timetableView;
          button.classList.toggle("active", active);
          button.setAttribute("aria-pressed", String(active));
        });
        container.querySelectorAll("[data-timetable-view-panel]").forEach((panel) => {
          panel.hidden = panel.dataset.timetableViewPanel !== this.timetableView;
        });
      }
    });
    container.querySelector("[data-timetable-save-days]")?.addEventListener("click", () => {
      try {
        const daysToSave = [];
        const periods = [];
        for (const dayRow of container.querySelectorAll("[data-timetable-day-row]")) {
          const dayOfWeek = Number(dayRow.dataset.dayOfWeek);
          const name = days[dayOfWeek];
          const isSchoolDay = dayRow.querySelector("[data-day-open]").checked;
          const periodMode = dayRow.querySelector("[data-period-mode]").value;
          const durationValue = Number(dayRow.querySelector("[data-lesson-duration]").value);
          const countValue = Number(dayRow.querySelector("[data-period-count]").value);
          const day = {
            dayOfWeek,
            name,
            isSchoolDay,
            startsAt: dayRow.querySelector("[data-day-start]").value,
            endsAt: dayRow.querySelector("[data-day-end]").value,
            periodMode,
            lessonDurationMinutes: periodMode === "duration" && isSchoolDay
              ? durationValue
              : Number.isInteger(durationValue) && durationValue >= 5 && durationValue <= 240 ? durationValue : 40,
            periodsPerDay: periodMode === "count" && isSchoolDay
              ? countValue
              : Number.isInteger(countValue) && countValue >= 1 && countValue <= 40 ? countValue : 1
          };
          daysToSave.push({
            dayOfWeek,
            isSchoolDay,
            startsAt: day.startsAt,
            endsAt: day.endsAt,
            periodMode: day.periodMode,
            lessonDurationMinutes: day.lessonDurationMinutes,
            periodsPerDay: day.periodsPerDay
          });
          if (!isSchoolDay) continue;
          const readBlockRows = (selector, periodType) => [...dayRow.querySelectorAll(selector)].map((row) => ({
            label: row.querySelector("[data-block-label]").value.trim(),
            startsAt: row.querySelector("[data-block-start]").value,
            endsAt: row.querySelector("[data-block-end]").value,
            periodType,
            active: periodType === "lesson" ? row.querySelector("[data-block-active]").value === "true" : false
          }));
          const breaks = readBlockRows("[data-break-list] [data-timetable-block-row]", "break");
          let dayPeriods;
          if (day.periodMode === "manual") {
            dayPeriods = [...readBlockRows("[data-manual-block-list] [data-timetable-block-row]", "lesson"), ...breaks]
              .map((period) => ({ ...period, dayOfWeek }));
          } else {
            dayPeriods = this.generateDayPeriods(day, breaks);
          }
          const dayStart = this.timetableMinutes(day.startsAt);
          const dayEnd = this.timetableMinutes(day.endsAt);
          if (dayStart === null || dayEnd === null || dayEnd <= dayStart) {
            throw new Error(`Enter valid start and end times for ${name}.`);
          }
          const normalized = dayPeriods.map((period) => {
            const start = this.timetableMinutes(period.startsAt);
            const end = this.timetableMinutes(period.endsAt);
            if (!period.label || period.label.length > 80 || start === null || end === null || end <= start || start < dayStart || end > dayEnd) {
              throw new Error(`Each period and break on ${name} needs a name and valid times within the school day.`);
            }
            return { ...period, start, end };
          }).sort((left, right) => left.start - right.start);
          if (normalized.some((period, index) => index > 0 && period.start < normalized[index - 1].end)) {
            throw new Error(`Periods and breaks on ${name} cannot overlap.`);
          }
          if (normalized.length > 40) throw new Error(`${name} cannot have more than 40 periods and breaks.`);
          normalized.forEach((period, index) => {
            const { start, end, ...payload } = period;
            periods.push({ ...payload, periodOrder: index + 1 });
          });
        }
        submit({ action: "save-day-configuration", days: daysToSave, periods }, "School hours and periods saved.");
      } catch (error) {
        showError(error.message || "Could not save school hours and periods.");
      }
    });
    container.querySelector("[data-timetable-save-requirements]")?.addEventListener("click", () => {
      const requirements = [];
      for (const row of container.querySelectorAll("[data-requirement-class]")) {
        const teacherSelect = row.querySelector("[data-requirement-teacher]");
        const periodsPerWeek = Number(row.querySelector("[data-requirement-count]").value);
        if (!Number.isInteger(periodsPerWeek) || periodsPerWeek < 0 || periodsPerWeek > 40) {
          showError("Periods per week must be a whole number from 0 to 40.");
          return;
        }
        if (periodsPerWeek === 0) continue;
        if (!teacherSelect.value) {
          showError(teacherSelect.options.length < 2
            ? "Activate a teacher before assigning weekly periods."
            : "Choose an activated teacher for every class with weekly periods.");
          teacherSelect.focus();
          return;
        }
        requirements.push({
          classId: row.dataset.requirementClass,
          teacherId: teacherSelect.value,
          periodsPerWeek
        });
      }
      submit({ action: "save-requirements", requirements }, "Class requirements saved.");
    });
    container.querySelector("[data-timetable-generate]")?.addEventListener("click", async () => {
      if (isDraft && !await AppDialogs.confirm("Generating again replaces the current draft and any manual timetable edits. Continue?", {
        title: "Regenerate timetable",
        confirmText: "Regenerate",
        danger: true
      })) return;
      submit({ action: "generate" }, "Conflict-checked draft generated.");
    });
    container.querySelectorAll("[data-timetable-move-entry]").forEach((select) => {
      select.addEventListener("change", () => submit({
        action: "move-entry",
        timetableId: timetable.id,
        entryId: select.dataset.timetableMoveEntry,
        timePeriodId: select.value
      }, "Draft entry moved."));
    });
    container.querySelector("[data-timetable-publish]")?.addEventListener("click", async () => {
      if (!await AppDialogs.confirm("Publish this timetable? It will become the active timetable for its academic year.", {
        title: "Publish timetable",
        confirmText: "Publish"
      })) return;
      submit({ action: "publish" }, "Timetable published.");
    });
  },

  async attachGradeWeights(container) {
    const saveButton = container.querySelector("#save-grade-weights");
    const status = container.querySelector("#grade-weight-status");
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const token = localStorage.getItem(Auth.SESSION_KEY);
    try {
      const response = await fetch(`/api/grade-settings?schoolId=${encodeURIComponent(schoolId || "")}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "Could not load grade weights.");
      const config = result.config || {};
      container.querySelector("#grade-coursework-name").value = config.courseworkName || "Coursework";
      container.querySelector("#grade-coursework-weight").value = String(config.courseworkWeight ?? 40);
      container.querySelector("#grade-exam-name").value = config.examName || "Exam";
      container.querySelector("#grade-exam-weight").value = String(config.examWeight ?? 60);
      container.querySelector("#grade-rounding").value = String(config.roundingPlaces ?? 1);
    } catch (error) {
      if (status) status.textContent = error.message;
    }
    saveButton?.addEventListener("click", async () => {
      const courseworkName = container.querySelector("#grade-coursework-name").value.trim();
      const courseworkWeight = Number(container.querySelector("#grade-coursework-weight").value);
      const examName = container.querySelector("#grade-exam-name").value.trim();
      const examWeight = Number(container.querySelector("#grade-exam-weight").value);
      const roundingPlaces = Number(container.querySelector("#grade-rounding").value);
      if (!courseworkName || !examName) {
        if (status) status.textContent = "Both bucket names are required.";
        return;
      }
      if (courseworkWeight + examWeight !== 100) {
        if (status) status.textContent = "Coursework and Exam weights must add up to 100%.";
        return;
      }
      saveButton.disabled = true;
      if (status) status.textContent = "Saving grade weights...";
      try {
        const response = await fetch("/api/grade-settings", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            scope: "school",
            schoolId,
            courseworkName,
            courseworkWeight,
            examName,
            examWeight,
            roundingPlaces
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || "Could not save grade weights.");
        if (status) status.textContent = "Grade weights saved.";
      } catch (error) {
        if (status) status.textContent = error.message;
      } finally {
        saveButton.disabled = false;
      }
    });
  },

  settingInput(label, key, value) {
    return `<label class="settings-field"><span>${label}</span><input class="settings-input" type="text" data-setting-key="${key}" value="${this.escapeHtml(value)}"></label>`;
  },

  settingColor(key, value) {
    const normalized = this.isColorValue(value) ? this.normalizeColor(value) : "#000000";
    return `<label class="settings-color-field"><span>${key}</span><input class="settings-color" type="color" data-theme-key="${key}" value="${normalized}"><input class="settings-input" type="text" data-theme-text-key="${key}" value="${this.escapeHtml(value)}"></label>`;
  },

  renderObject(obj, parent, prefix, depth = 0) {
    const indent = depth * 20;

    for (const key in obj) {
      if (obj.hasOwnProperty(key)) {
        // Skip defaultStudents array
        if (key === "defaultStudents") {
          continue;
        }

        const value = obj[key];
        const fieldKey = prefix ? `${prefix}.${key}` : key;

        if (Array.isArray(value)) {
          this.renderArray(value, parent, fieldKey, depth);
        } else if (value !== null && typeof value === "object") {
          this.renderSection(key, parent, depth);
          this.renderObject(value, parent, fieldKey, depth + 1);
        } else {
          this.renderField(key, value, fieldKey, parent, indent);
        }
      }
    }
  },

  renderSection(title, parent, depth) {
    const section = document.createElement("div");
    section.style.cssText = `margin-top: ${depth > 0 ? '15px' : '0'}; padding-top: 15px; border-top: 2px solid #ecf0f1;`;

    const heading = document.createElement("h4");
    heading.textContent = title.charAt(0).toUpperCase() + title.slice(1);
    heading.style.cssText = "color: #2c3e50; margin: 0 0 10px 0; font-size: 1em;";

    section.appendChild(heading);
    parent.appendChild(section);
  },

  renderField(label, value, key, parent, indent) {
    const group = document.createElement("div");
    group.style.cssText = `margin-left: ${indent}px; display: flex; flex-direction: column; gap: 5px;`;

    const labelEl = document.createElement("label");
    labelEl.textContent = label.charAt(0).toUpperCase() + label.slice(1).replace(/([A-Z])/g, ' $1');
    labelEl.style.cssText = "font-weight: 600; color: #2c3e50; font-size: 0.95em;";

    let input;
    if (typeof value === "boolean") {
      input = document.createElement("input");
      input.type = "checkbox";
      input.checked = value;
      input.dataset.key = key;
      input.style.cssText = "width: 20px; height: 20px; cursor: pointer;";
    } else if (typeof value === "number") {
      input = document.createElement("input");
      input.type = "number";
      input.value = value;
      input.dataset.key = key;
      input.style.cssText = "padding: 8px; border: 1px solid #bdc3c7; border-radius: 4px; font-size: 0.95em;";
    } else if (typeof value === "string" && (value.includes("\n") || value.length > 50)) {
      input = document.createElement("textarea");
      input.value = value;
      input.dataset.key = key;
      input.rows = 3;
      input.style.cssText = "padding: 8px; border: 1px solid #bdc3c7; border-radius: 4px; font-size: 0.95em; font-family: monospace;";
    } else if (typeof value === "string" && this.isColorValue(value)) {
      // Color picker for color fields
      const wrapper = document.createElement("div");
      wrapper.style.cssText = "display: flex; gap: 10px; align-items: center;";

      input = document.createElement("input");
      input.type = "color";
      input.value = this.normalizeColor(value);
      input.dataset.key = key;
      input.style.cssText = "width: 50px; height: 40px; cursor: pointer; border: none; border-radius: 4px;";

      const textInput = document.createElement("input");
      textInput.type = "text";
      textInput.value = value;
      textInput.dataset.key = key;
      textInput.style.cssText = "flex: 1; padding: 8px; border: 1px solid #bdc3c7; border-radius: 4px; font-size: 0.95em; font-family: monospace;";

      // Sync color picker and text input
      input.addEventListener("input", (e) => {
        textInput.value = e.target.value;
      });
      textInput.addEventListener("input", (e) => {
        if (this.isColorValue(e.target.value)) {
          input.value = this.normalizeColor(e.target.value);
        }
      });

      wrapper.appendChild(input);
      wrapper.appendChild(textInput);

      group.appendChild(labelEl);
      group.appendChild(wrapper);
      parent.appendChild(group);
      return;
    } else {
      input = document.createElement("input");
      input.type = "text";
      input.value = value;
      input.dataset.key = key;
      input.style.cssText = "padding: 8px; border: 1px solid #bdc3c7; border-radius: 4px; font-size: 0.95em;";
    }

    group.appendChild(labelEl);
    group.appendChild(input);
    parent.appendChild(group);
  },

  isColorValue(str) {
    return ThemeColorUtils.isColorValue(str);
  },

  normalizeColor(str) {
    return ThemeColorUtils.toPickerColor(str) || "#000000";
  },

  renderArray(arr, parent, fieldKey, depth) {
    const section = document.createElement("div");
    section.style.cssText = `margin: 15px 0; padding: 15px; background: #f8f9fa; border-radius: 6px; border-left: 4px solid #3498db;`;

    const heading = document.createElement("h5");
    heading.textContent = fieldKey.split(".").pop();
    heading.style.cssText = "color: #2c3e50; margin: 0 0 10px 0;";
    section.appendChild(heading);

    arr.forEach((item, index) => {
      const itemDiv = document.createElement("div");
      itemDiv.style.cssText = "margin: 10px 0; padding: 10px; background: white; border-radius: 4px; border-left: 3px solid #3498db;";

      if (typeof item === "object" && item !== null) {
        const heading = document.createElement("h6");
        heading.textContent = `Item ${index + 1}`;
        heading.style.cssText = "color: #34495e; margin: 0 0 8px 0; font-size: 0.9em;";
        itemDiv.appendChild(heading);

        const subForm = document.createElement("form");
        subForm.style.cssText = "display: grid; gap: 10px;";
        this.renderObject(item, subForm, `${fieldKey}[${index}]`, depth + 1);
        itemDiv.appendChild(subForm);
      } else {
        const input = document.createElement("input");
        input.type = "text";
        input.value = item;
        input.dataset.key = `${fieldKey}[${index}]`;
        input.style.cssText = "padding: 8px; border: 1px solid #bdc3c7; border-radius: 4px;";
        itemDiv.appendChild(input);
      }

      section.appendChild(itemDiv);
    });

    parent.appendChild(section);
  },

  getFormData() {
    const form = document.getElementById("settings-form");
    const inputs = form.querySelectorAll("input, textarea, select");
    const data = {};

    inputs.forEach((input) => {
      const key = input.dataset.key;
      if (!key) return;

      let value;
      if (input.type === "checkbox") {
        value = input.checked;
      } else if (input.type === "number") {
        value = parseFloat(input.value) || input.value;
      } else {
        value = input.value;
      }

      // Handle nested keys like "theme.primary"
      const keys = key.split(/[\.\[\]]/).filter(k => k);
      let current = data;

      for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i];
        if (!current[k]) {
          current[k] = isNaN(keys[i + 1]) ? {} : [];
        }
        current = current[k];
      }

      current[keys[keys.length - 1]] = value;
    });

    return data;
  },

  async save() {
    const settings = JSON.parse(JSON.stringify(this.config || {}));
    const form = document.getElementById("settings-form");
    form.querySelectorAll("[data-setting-key]").forEach((input) => {
      const key = input.dataset.settingKey;
      if (key === "gradeFields") {
        settings[key] = input.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
      } else {
        settings[key] = key === "schoolName" ? input.value.trim() : input.value;
      }
    });
    settings.theme = { ...(settings.theme || {}) };
    form.querySelectorAll("[data-theme-text-key]").forEach((input) => {
      settings.theme[input.dataset.themeTextKey] = input.value.trim();
    });

    try {
      const currentUser = (typeof App !== "undefined" && App.currentAccount) ? App.currentAccount : null;
      const email = currentUser?.email;


      if (!email) {
        AppDialogs.alert("No signed-in user found. Please sign in again.");
        return;
      }

      const url = "/api/schools/update-config";
      const token = localStorage.getItem(Auth.SESSION_KEY);

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ email, schoolId: App.currentSchoolId, config_json: settings })
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || "Failed to save settings to server.");
      }

      this.config = settings;
      App.config = settings;
      if (settings.schoolName?.trim()) App.currentSchoolName = settings.schoolName.trim();
      App.applyTheme();
      App.updateSidebarInfo();
      this.render();
      const status = document.getElementById("settings-save-status");
      if (status) {
        status.textContent = "Changes saved.";
        status.classList.add("is-success");
      }
    } catch (e) {
      console.error("Failed to save school settings:", e);
      const status = document.getElementById("settings-save-status");
      if (status) {
        status.textContent = `Could not save changes: ${e.message}`;
        status.classList.add("is-error");
      }
    }
  }
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = Settings;
}
