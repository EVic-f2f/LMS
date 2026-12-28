const AcademicStructure = {
  activeTab: "academic-years",
  loadRequestId: 0,
  data: {
    schoolId: null,
    gradeFields: [],
    academicYears: [],
    reportingPeriods: [],
    forms: [],
    streams: [],
    subjects: [],
    pools: [],
    buckets: [],
    weightRules: []
  },

  escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  },

  async load(container) {
    if (!container) return;
    const requestId = ++this.loadRequestId;
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p style="text-align:center;color:#777;">Loading academic structure...</p>',
      container.dataset.loaded === "true"
    );
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    try {
      const response = await fetch(`/api/schools/academic/structure?schoolId=${encodeURIComponent(schoolId || "")}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const result = await response.json().catch(() => ({}));
      if (!container.isConnected || requestId !== this.loadRequestId) return;
      if (!response.ok || !result.success) throw new Error(result.error || "Could not load academic structure.");
      this.data = result.structure || this.data;
      this.data.schoolId = schoolId;
      this.data.gradeFields = Array.isArray(window.Settings?.config?.gradeFields)
        ? window.Settings.config.gradeFields
        : [];
      this.render(container);
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.loadRequestId) return;
      UI.failAsyncUpdate(container, error.message || "Could not load academic structure.", {
        preserveExisting: keptExisting
      });
    }
  },

  render(container) {
    const tabs = [
      ["academic-years", "Academic Years"],
      ["reporting-periods", "Reporting Periods"],
      ["levels", "Levels & Streams"],
      ["subjects", "Subject Catalog"],
      ["rules", "Subject Rules"],
      ["grade-fields", "Grade Fields"],
      ["settings", "Academic Settings"]
    ];
    container.innerHTML = `
      <div class="academic-layout">
        <section class="academic-content" data-academic-content></section>
      </div>
    `;
    this.renderPanel(container.querySelector("[data-academic-content]"));
  },

  renderPanel(container) {
    const label = {
      "academic-years": "Academic Years",
      "reporting-periods": "Reporting Periods",
      "levels": "Levels & Streams",
      "subjects": "Subject Catalog",
      "rules": "Subject Rules",
      "grade-fields": "Grade Fields",
      "settings": "Academic Settings"
    }[this.activeTab];
    const keyMap = {
      "academic-years": "academicYears",
      "reporting-periods": "reportingPeriods",
      "levels": "levels",
      "subjects": "subjects",
      "rules": "levelSubjectRules",
      "grade-fields": "gradeFields",
      "settings": "settings"
    };
    const key = keyMap[this.activeTab];
    const rawRows = this.data[key];
    const helperText = {
      "academic-years": "Define the academic calendar and choose the active year.",
      "reporting-periods": "Add terms or reporting periods and map them to an academic year.",
      "levels": "Configure forms or levels, streams, and their capacity.",
      "subjects": "Maintain the school subject catalog and short codes.",
      "rules": "Map subjects to levels and set minimum requirements.",
      "grade-fields": "Set the grade fields shown throughout the gradebook.",
      "settings": "Configure school-wide academic defaults."
    }[this.activeTab];
    const rows = key === "settings"
      ? (rawRows && typeof rawRows === "object" && !Array.isArray(rawRows) ? [rawRows] : [])
      : (Array.isArray(rawRows) ? rawRows : []);
    const fields = this.activeTab === "academic-years"
      ? [["name","Year name"],["calendar_template","Calendar template"],["start_date","Start"],["end_date","End"],["status","Status"]]
      : this.activeTab === "reporting-periods"
        ? [["name","Period"],["academic_year_id","Academic year ID"],["start_date","Start"],["end_date","End"],["teacher_submission_deadline","Submission deadline"],["status","Status"]]
        : this.activeTab === "levels"
          ? [["name","Level name"],["sort_order","Sort order"],["grouping_mode","Grouping mode"],["active","Active"]]
          : this.activeTab === "subjects"
            ? [["code","Code"],["name","Subject"],["short_label","Short label"],["active","Active"]]
            : this.activeTab === "rules"
              ? [["level_id","Level ID"],["subject_id","Subject ID"],["requirement","Requirement"],["sort_order","Sort order"],["minimum_average","Minimum average"]]
              : this.activeTab === "settings"
                ? [["time_zone","Time zone"],["default_section_capacity","Default capacity"],["allow_overlapping_periods","Allow overlapping"],["period_end_boundary","End boundary"]]
                : [];
    if (this.activeTab === "grade-fields") {
      container.innerHTML = `
        <div class="academic-panel-heading"><div><div class="section-eyebrow">ACADEMIC STRUCTURE</div><h3>Grade Fields</h3><p>${helperText}</p></div></div>
        <div class="academic-editor">
          <label class="academic-grade-fields-label">
            <span>Grade fields</span>
            <textarea class="settings-input" rows="10" data-academic-grade-fields>${this.escapeHtml((this.data.gradeFields || []).join("\n"))}</textarea>
          </label>
          <div class="academic-editor-actions">
            <button type="button" class="app-primary-button" data-academic-save-grade-fields>${UI.actionIcon("save")}Save grade fields</button>
          </div>
        </div>
      `;
      container.querySelector("[data-academic-save-grade-fields]").addEventListener("click", () => this.saveGradeFields(container));
      return;
    }
    container.innerHTML = `
      <div class="academic-panel-heading"><div><div class="section-eyebrow">ACADEMIC STRUCTURE</div><h3>${label}</h3><p>${helperText}</p></div></div>
      <div class="academic-editor">
        <div class="academic-editor-actions">
          <button type="button" class="app-secondary-button" data-academic-add>${UI.actionIcon("plus")}Add row</button>
          <button type="button" class="app-primary-button" data-academic-save>${UI.actionIcon("save")}Save ${label}</button>
        </div>
        <div class="academic-editor-table-wrap">
          <table class="academic-editor-table">
            <thead><tr>${fields.map(([, text]) => `<th>${this.escapeHtml(text)}</th>`).join("")}<th></th></tr></thead>
            <tbody data-academic-rows>
              ${rows.map((row, index) => this.renderRow(fields, row, index)).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
    container.querySelector("[data-academic-add]").addEventListener("click", () => {
      const tbody = container.querySelector("[data-academic-rows]");
      tbody.insertAdjacentHTML("beforeend", this.renderRow(fields, {}, tbody.children.length));
    });
    container.querySelector("[data-academic-rows]").addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-academic-remove]");
      if (removeButton) removeButton.closest("tr").remove();
    });
    container.querySelector("[data-academic-rows]").addEventListener("change", (event) => {
      if (event.target.matches("[data-academic-template-select]")) {
        const customInput = event.target.closest("tr").querySelector("[data-academic-template-custom]");
        customInput.hidden = event.target.value !== "__custom__";
        if (!customInput.hidden) customInput.focus();
      }
    });
    container.querySelector("[data-academic-save]").addEventListener("click", () => this.save(container, key, fields));
  },

  async saveGradeFields(container) {
    const textarea = container.querySelector("[data-academic-grade-fields]");
    const gradeFields = textarea.value.split(/\r?\n/).map((field) => field.trim()).filter(Boolean);
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const currentConfig = typeof Settings !== "undefined" && Settings.config
      ? Settings.config
      : {};
    try {
      const response = await fetch("/api/schools/update-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          schoolId,
          config_json: { ...currentConfig, gradeFields }
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "Could not save grade fields.");
      this.data.gradeFields = gradeFields;
      if (typeof Settings !== "undefined") Settings.config = { ...Settings.config, gradeFields };
      await AppDialogs.alert("Grade fields saved.", { title: "Academic structure" });
    } catch (error) {
      await AppDialogs.alert(error.message, { title: "Could not save grade fields", danger: true });
    }
  },

  renderRow(fields, row, index) {
    return `
      <tr data-academic-row="${index}"${row.id ? ` data-academic-id="${this.escapeHtml(row.id)}"` : ""}>
        ${fields.map(([field, label]) => {
          const value = row[field];
          if (field === "status") {
            const options = this.activeTab === "academic-years"
              ? ["draft", "active", "archived"]
              : ["draft", "open", "closed", "archived"];
            return `<td><select data-academic-field="status">${["", ...options].map((option) =>
              `<option value="${option}" ${String(value || "") === option ? "selected" : ""}>${option ? this.escapeHtml(option.replace(/^\w/, (character) => character.toUpperCase())) : "Choose status"}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "academic_year_id") {
            const years = Array.isArray(this.data.academicYears) ? this.data.academicYears : [];
            return `<td><select data-academic-field="academic_year_id"><option value="">Choose academic year</option>${years.map((year) =>
              `<option value="${this.escapeHtml(year.id)}" ${String(value || "") === String(year.id) ? "selected" : ""}>${this.escapeHtml(year.name || year.id)}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "level_id") {
            const levels = Array.isArray(this.data.levels) ? this.data.levels : [];
            return `<td><select data-academic-field="level_id"><option value="">Choose level</option>${levels.map((level) =>
              `<option value="${this.escapeHtml(level.id)}" ${String(value || "") === String(level.id) ? "selected" : ""}>${this.escapeHtml(level.name || level.id)}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "subject_id") {
            const subjects = Array.isArray(this.data.subjects) ? this.data.subjects : [];
            return `<td><select data-academic-field="subject_id"><option value="">Choose subject</option>${subjects.map((subject) =>
              `<option value="${this.escapeHtml(subject.id)}" ${String(value || "") === String(subject.id) ? "selected" : ""}>${this.escapeHtml(subject.name || subject.code || subject.id)}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "grouping_mode") {
            const options = ["default", "mixed", "separate"];
            return `<td><select data-academic-field="grouping_mode">${["", ...options].map((option) =>
              `<option value="${option}" ${String(value || "") === option ? "selected" : ""}>${option || "Choose grouping"}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "requirement") {
            const options = ["required", "optional", "core", "elective"];
            return `<td><select data-academic-field="requirement">${["", ...options].map((option) =>
              `<option value="${option}" ${String(value || "") === option ? "selected" : ""}>${option ? this.escapeHtml(option.replace(/^\w/, (character) => character.toUpperCase())) : "Choose requirement"}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "period_end_boundary") {
            const options = ["exclusive", "inclusive"];
            return `<td><select data-academic-field="period_end_boundary">${["", ...options].map((option) =>
              `<option value="${option}" ${String(value || "") === option ? "selected" : ""}>${option || "Choose boundary"}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "calendar_template") {
            const templates = ["Standard 3-Term", "Two Semesters", "Four Quarters", "Christmas Term"];
            const isPreset = templates.includes(value);
            const isCustom = Boolean(value) && !isPreset;
            return `<td>
              <select data-academic-field="calendar_template" data-academic-template-select aria-label="${this.escapeHtml(label)}">
                <option value="" ${!value ? "selected" : ""}>Choose calendar template</option>
                ${templates.map((template) =>
                  `<option value="${this.escapeHtml(template)}" ${value === template ? "selected" : ""}>${this.escapeHtml(template)}</option>`
                ).join("")}
                <option value="__custom__" ${isCustom ? "selected" : ""}>Custom</option>
              </select>
              <input type="text" maxlength="100" data-academic-template-custom value="${isCustom ? this.escapeHtml(value) : ""}" aria-label="Custom calendar template" placeholder="Enter custom template" ${isCustom ? "" : "hidden"}>
            </td>`;
          }
          if (typeof value === "boolean" || ["active","allow_overlapping_periods"].includes(field)) {
            return `<td><select data-academic-field="${field}"><option value="true" ${value === true ? "selected" : ""}>Yes</option><option value="false" ${value !== true ? "selected" : ""}>No</option></select></td>`;
          }
          const type = ["start_date","end_date","starts_on","ends_on"].includes(field) ? "date" : ["minimum_average","sort_order","maximum_students","sequence","default_section_capacity"].includes(field) ? "number" : "text";
          return `<td><input type="${type}" data-academic-field="${field}" value="${this.escapeHtml(value)}" aria-label="${this.escapeHtml(label)}"></td>`;
        }).join("")}
        <td><button type="button" class="app-secondary-button app-icon-button" data-academic-remove aria-label="Remove row" title="Remove row">${UI.actionIcon("trash")}</button></td>
      </tr>
    `;
  },

  async save(container, key, fields) {
    const missingTemplate = [...container.querySelectorAll("[data-academic-template-select]")].some((select) => {
      const row = select.closest("tr");
      const hasOtherValues = [...row.querySelectorAll("[data-academic-field]")]
        .some((input) => input !== select && input.dataset.academicField !== "school_id" && input.value.trim());
      return hasOtherValues && !select.value;
    });
    if (missingTemplate) {
      await AppDialogs.alert("Choose a calendar template for each academic year.", {
        title: "Academic structure",
        danger: true
      });
      return;
    }
    const missingCustomTemplate = [...container.querySelectorAll("[data-academic-template-select]")].some((select) =>
      select.value === "__custom__"
      && !select.closest("tr").querySelector("[data-academic-template-custom]").value.trim()
    );
    if (missingCustomTemplate) {
      await AppDialogs.alert("Enter a name for each custom calendar template.", {
        title: "Academic structure",
        danger: true
      });
      return;
    }
    const rows = [...container.querySelectorAll("[data-academic-row]")].map((row) => {
      const result = {};
      if (row.dataset.academicId) result.id = row.dataset.academicId;
      row.querySelectorAll("[data-academic-field]").forEach((input) => {
        const field = input.dataset.academicField;
        let value = input.value.trim();
        if (field === "calendar_template" && value === "__custom__") {
          value = row.querySelector("[data-academic-template-custom]").value.trim();
        }
        if (["active","allow_overlapping_periods"].includes(field)) value = value === "true";
        else if (["maximum_students","sort_order","sequence","minimum_average","default_section_capacity"].includes(field)) value = value === "" ? null : Number(value);
        result[field] = value;
      });
      return result;
    }).filter((row) => Object.entries(row).some(([field, value]) =>
      !["id", "school_id"].includes(field) && value !== "" && value !== null && value !== undefined
    ));
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const structure = { [key]: rows };
    try {
      const response = await fetch("/api/schools/academic/structure", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ schoolId, structure })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "Could not save academic structure.");
      if (result.structure && Object.prototype.hasOwnProperty.call(result.structure, key)) {
        this.data[key] = result.structure[key];
      } else {
        this.data[key] = rows;
      }
      this.renderPanel(container);
      const status = container.querySelector(".academic-editor")?.appendChild(document.createElement("p"));
      if (status) {
        status.dataset.academicSaveStatus = "true";
        status.className = "academic-save-status";
        status.textContent = `${key.replace(/([A-Z])/g, " $1")} saved successfully.`;
      }
    } catch (error) {
      await AppDialogs.alert(error.message, { title: "Could not save academic structure", danger: true });
    }
  }
};
