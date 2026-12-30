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
    streamDefinitions: [],
    levelStreams: [],
    subjects: [],
    curricula: [],
    offerings: [],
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

  migrationNotice() {
    return this.data.migrationRequired
      ? '<p class="academic-migration-warning">Apply <code>Code/Database/academic_stream_curricula.sql</code> in Supabase before creating independent streams, homerooms, curricula, or offerings. The migration is intentionally not run by this application.</p>'
      : "";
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
      ["levels", "Levels"],
      ["streams", "Streams"],
      ["homerooms", "Level + Stream"],
      ["subjects", "Subject Catalog"],
      ["rules", "Subject Rules"],
      ["offerings", "Subject Classes"],
      ["curricula", "Curricula & Choices"],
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
      "levels": "Levels",
      "streams": "Streams",
      "homerooms": "Level + Stream",
      "subjects": "Subject Catalog",
      "rules": "Subject Rules",
      "offerings": "Subject Classes",
      "curricula": "Curricula & Choices",
      "grade-fields": "Grade Fields",
      "settings": "Academic Settings"
    }[this.activeTab];
    const keyMap = {
      "academic-years": "academicYears",
      "reporting-periods": "reportingPeriods",
      "levels": "levels",
      "streams": "streamDefinitions",
      "homerooms": "levelStreams",
      "subjects": "subjects",
      "rules": "levelSubjectRules",
      "curricula": "curricula",
      "offerings": "offerings",
      "grade-fields": "gradeFields",
      "settings": "settings"
    };
    const key = keyMap[this.activeTab];
    const rawRows = this.data[key];
    const helperText = {
      "academic-years": "Define the academic calendar and choose the active year.",
      "reporting-periods": "Add terms or reporting periods and map them to an academic year.",
      "levels": "Short code is used in generated class names; Level name is the display label; Sort order controls list order; Active levels are available in academic setup. Grouping mode is reserved for future behavior and is not currently used.",
      "streams": "Create reusable school-wide streams with their own short codes.",
      "homerooms": "Link levels and streams to define homerooms such as 4B or 1T.",
      "subjects": "Maintain the school subject catalog and short codes.",
      "rules": "Map subjects to levels and set minimum requirements.",
      "offerings": "Offer a catalog subject to an academic year, level, and stream. Each offering creates a class workspace.",
      "curricula": "Set required subjects, configurable choice groups, and optional total-subject limits for each academic-year homeroom.",
      "grade-fields": "Set the grade fields shown throughout the gradebook.",
      "settings": "Configure school-wide academic defaults."
    }[this.activeTab];
    const rows = key === "settings"
      ? (rawRows && typeof rawRows === "object" && !Array.isArray(rawRows) ? [rawRows] : [])
      : (Array.isArray(rawRows) ? rawRows : []);
    const fields = this.activeTab === "academic-years"
      ? [["name","Year name"],["calendar_template","Calendar template"],["start_date","Start"],["end_date","End"],["status","Status"]]
      : this.activeTab === "reporting-periods"
        ? [["name","Period"],["academic_year_id","Academic year"],["start_date","Start"],["end_date","End"],["teacher_submission_deadline","Submission deadline"],["status","Status"]]
        : this.activeTab === "levels"
          ? [["code","Short code"],["name","Level name"],["sort_order","Sort order"],["active","Active"]]
          : this.activeTab === "streams"
            ? [["code","Short code"],["name","Stream name"],["sort_order","Sort order"],["active","Active"]]
            : this.activeTab === "homerooms"
              ? [["level_id","Level"],["stream_id","Stream"]]
            : this.activeTab === "subjects"
              ? [["code","Code"],["name","Subject"],["short_label","Short label"],["active","Active"]]
              : this.activeTab === "rules"
                ? [["level_id","Level ID"],["subject_id","Subject ID"],["requirement","Requirement"],["sort_order","Sort order"],["minimum_average","Minimum average"]]
                : this.activeTab === "settings"
                  ? [["time_zone","Time zone"],["default_section_capacity","Default capacity"],["allow_overlapping_periods","Allow overlapping"],["period_end_boundary","End boundary"],["allow_student_class_join_requests","Allow student class requests"]]
                  : [];
    if (this.activeTab === "curricula") {
      this.renderCurricula(container);
      return;
    }
    if (this.activeTab === "offerings") {
      this.renderOfferings(container);
      return;
    }
    if (this.activeTab === "homerooms") {
      this.renderHomerooms(container);
      return;
    }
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
      ${this.migrationNotice()}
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

  renderHomerooms(container) {
    const levels = Array.isArray(this.data.levels) ? this.data.levels : [];
    const streams = Array.isArray(this.data.streamDefinitions) ? this.data.streamDefinitions : [];
    const levelStreams = Array.isArray(this.data.levelStreams) ? this.data.levelStreams : [];
    const existingByPair = new Map(levelStreams.map((link) => [
      `${link.level_id}:${link.stream_id}`,
      link
    ]));
    const renderLevel = (level) => {
      const selectedIds = new Set(levelStreams
        .filter((link) => String(link.level_id) === String(level.id))
        .map((link) => String(link.stream_id)));
      const levelName = level.name || level.code || level.id;
      return `
        <section class="academic-homeroom-level" data-homeroom-level data-level-id="${this.escapeHtml(level.id)}">
          <div class="academic-homeroom-level-heading">
            <div><h4>${this.escapeHtml(levelName)}</h4><p data-homeroom-count>${selectedIds.size} of ${streams.length} streams selected</p></div>
            <button type="button" class="app-secondary-button" data-homeroom-level-toggle>Select all</button>
          </div>
          <div class="academic-homeroom-streams">${streams.map((stream) => `
            <label class="academic-homeroom-stream">
              <input type="checkbox" data-homeroom-stream value="${this.escapeHtml(stream.id)}" ${selectedIds.has(String(stream.id)) ? "checked" : ""}>
              <span>${this.escapeHtml(stream.name || stream.code || stream.id)}${stream.active === false ? " (inactive)" : ""}</span>
            </label>
          `).join("") || '<p class="academic-help-text">Add streams in the Streams section first.</p>'}</div>
        </section>
      `;
    };
    container.innerHTML = `
      <div class="academic-panel-heading"><div><div class="section-eyebrow">ACADEMIC STRUCTURE</div><h3>Level + Stream</h3><p>Choose which streams are available for each level. Select all first if the same streams apply, then adjust any exceptions.</p></div></div>
      ${this.migrationNotice()}
      <div class="academic-editor">
        <div class="academic-editor-actions academic-homeroom-actions">
          <button type="button" class="app-secondary-button" data-homeroom-select-all>Select all streams for all levels</button>
          <button type="button" class="app-secondary-button" data-homeroom-clear>Clear all</button>
          <button type="button" class="app-primary-button" data-homeroom-save ${!levels.length || !streams.length ? "disabled" : ""}>${UI.actionIcon("save")}Save Level + Stream</button>
        </div>
        <div class="academic-homeroom-levels" data-homeroom-levels>${levels.map(renderLevel).join("") || '<p class="academic-help-text">Create levels first, then assign streams here.</p>'}</div>
        <p class="academic-save-status" data-homeroom-save-status role="status"></p>
      </div>
    `;
    const groups = [...container.querySelectorAll("[data-homeroom-level]")];
    const updateCount = (group) => {
      const checkboxes = [...group.querySelectorAll("[data-homeroom-stream]")];
      const selectedCount = checkboxes.filter((input) => input.checked).length;
      group.querySelector("[data-homeroom-count]").textContent = `${selectedCount} of ${streams.length} streams selected`;
      group.querySelector("[data-homeroom-level-toggle]").textContent =
        selectedCount === checkboxes.length && checkboxes.length ? "Clear" : "Select all";
    };
    container.querySelector("[data-homeroom-select-all]").addEventListener("click", () => {
      groups.forEach((group) => {
        group.querySelectorAll("[data-homeroom-stream]").forEach((input) => {
          input.checked = true;
        });
        updateCount(group);
      });
    });
    container.querySelector("[data-homeroom-clear]").addEventListener("click", () => {
      groups.forEach((group) => {
        group.querySelectorAll("[data-homeroom-stream]").forEach((input) => {
          input.checked = false;
        });
        updateCount(group);
      });
    });
    container.querySelector("[data-homeroom-levels]").addEventListener("click", (event) => {
      const button = event.target.closest("[data-homeroom-level-toggle]");
      if (!button) return;
      const group = button.closest("[data-homeroom-level]");
      const checkboxes = [...group.querySelectorAll("[data-homeroom-stream]")];
      const selectAll = checkboxes.some((input) => !input.checked);
      checkboxes.forEach((input) => {
        input.checked = selectAll;
      });
      updateCount(group);
    });
    container.querySelector("[data-homeroom-levels]").addEventListener("change", (event) => {
      if (event.target.matches("[data-homeroom-stream]")) updateCount(event.target.closest("[data-homeroom-level]"));
    });
    container.querySelector("[data-homeroom-save]").addEventListener("click", () => this.saveHomerooms(container, existingByPair));
  },

  async saveHomerooms(container, existingByPair) {
    const rows = [...container.querySelectorAll("[data-homeroom-level]")].flatMap((group) => {
      const levelId = group.dataset.levelId;
      return [...group.querySelectorAll("[data-homeroom-stream]:checked")].map((input) => {
        const streamId = input.value;
        const existing = existingByPair.get(`${levelId}:${streamId}`);
        return {
          ...(existing?.id ? { id: existing.id } : {}),
          level_id: levelId,
          stream_id: streamId
        };
      });
    });
    try {
      const result = await this.apiRequest("/api/schools/academic/structure", {
        method: "POST",
        body: {
          schoolId: this.data.schoolId,
          structure: { levelStreams: rows }
        }
      });
      this.data.levelStreams = result.structure?.levelStreams || rows;
      this.renderHomerooms(container);
      container.querySelector("[data-homeroom-save-status]").textContent = "Level and stream assignments saved.";
    } catch (error) {
      await AppDialogs.alert(error.message, { title: "Could not save level and stream assignments", danger: true });
    }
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

  async apiRequest(endpoint, options = {}) {
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const response = await fetch(endpoint, {
      ...options,
      body: options.body === undefined
        ? undefined
        : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
      headers: {
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "Academic request failed.");
    return result;
  },

  curriculumFromRow(row) {
    const choicesEnabled = row.querySelector("[data-curriculum-choice-mode]").value === "true";
    const curriculum = {
      academic_year_id: row.querySelector("[data-curriculum-year]").value,
      level_id: row.querySelector("[data-curriculum-level]").value,
      stream_id: row.querySelector("[data-curriculum-stream]").value,
      student_choices_enabled: choicesEnabled,
      required_subject_ids: [...row.querySelectorAll("[data-required-subject]:checked")].map((input) => input.dataset.requiredSubject),
      choice_groups: choicesEnabled ? [...row.querySelectorAll("[data-choice-group]")].map((group) => ({
        name: group.querySelector("[data-group-name]").value.trim(),
        subject_ids: [...group.querySelectorAll("[data-group-subject]:checked")].map((input) => input.dataset.groupSubject),
        minimum_selections: Number(group.querySelector("[data-group-min]").value || 0),
        maximum_selections: Number(group.querySelector("[data-group-max]").value || 0)
      })) : [],
      minimum_total_subjects: choicesEnabled ? (row.querySelector("[data-curriculum-min]").value || null) : null,
      maximum_total_subjects: choicesEnabled ? (row.querySelector("[data-curriculum-max]").value || null) : null,
      active: row.querySelector("[data-curriculum-active]").value === "true"
    };
    if (row.dataset.curriculumId) curriculum.id = row.dataset.curriculumId;
    return curriculum;
  },

  renderCurricula(container) {
    const curricula = Array.isArray(this.data.curricula) ? this.data.curricula : [];
    const academicYears = Array.isArray(this.data.academicYears) ? this.data.academicYears : [];
    const levels = Array.isArray(this.data.levels) ? this.data.levels : [];
    const streams = Array.isArray(this.data.streamDefinitions) ? this.data.streamDefinitions : [];
    const subjects = Array.isArray(this.data.subjects) ? this.data.subjects.filter((subject) => subject.active !== false) : [];
    const levelStreams = Array.isArray(this.data.levelStreams) ? this.data.levelStreams : [];
    const streamsForLevel = (levelId) => {
      const linkedIds = new Set(levelStreams
        .filter((link) => String(link.level_id) === String(levelId))
        .map((link) => String(link.stream_id)));
      return streams.filter((stream) => linkedIds.has(String(stream.id)));
    };
    const homeroomTargets = levels.flatMap((level) => streamsForLevel(level.id).map((stream) => ({
      level_id: String(level.id),
      stream_id: String(stream.id),
      label: `${level.name || level.code || level.id} - ${stream.name || stream.code || stream.id}`
    })));
    const renderSubjectOptions = (attribute, selectedIds) => subjects.map((subject) => `
      <label class="academic-subject-option">
        <input type="checkbox" ${attribute}="${this.escapeHtml(subject.id)}" ${selectedIds.has(String(subject.id)) ? "checked" : ""}>
        <span>${this.escapeHtml(subject.name || subject.code || "Subject")}${subject.code ? ` (${this.escapeHtml(subject.code)})` : ""}</span>
      </label>
    `).join("");
    const renderChoiceGroup = (group = {}) => {
      const selectedIds = new Set((group.subject_ids || []).map(String));
      return `
        <fieldset class="academic-choice-group" data-choice-group data-auto-maximum="${group.maximum_selections == null ? "true" : "false"}">
          <div class="academic-choice-group-heading">
            <label>Group name<input type="text" maxlength="120" data-group-name value="${this.escapeHtml(group.name || "")}" placeholder="For example, choose an elective"></label>
            <label>Choose at least<input type="number" min="0" data-group-min value="${this.escapeHtml(group.minimum_selections ?? 0)}"></label>
            <label>Choose at most<input type="number" min="0" data-group-max value="${this.escapeHtml(group.maximum_selections ?? selectedIds.size)}"></label>
            <button type="button" class="app-secondary-button app-icon-button" data-choice-group-remove aria-label="Remove choice group">${UI.actionIcon("trash")}</button>
          </div>
          <div class="academic-subject-picker">${renderSubjectOptions("data-group-subject", selectedIds) || '<p>Add subjects to the catalog first.</p>'}</div>
        </fieldset>
      `;
    };
    const renderCurriculumRow = (curriculum = {}) => `
      <article class="academic-curriculum-card" data-curriculum-row${curriculum.id ? ` data-curriculum-id="${this.escapeHtml(curriculum.id)}"` : ""}>
        <div class="academic-curriculum-heading">
          <label>Academic year<select data-curriculum-year aria-label="Curriculum academic year">
            <option value="">Choose year</option>${academicYears.map((year) =>
              `<option value="${this.escapeHtml(year.id)}" ${String(year.id) === String(curriculum.academic_year_id || "") ? "selected" : ""}>${this.escapeHtml(year.name || year.id)}${year.status === "archived" ? " (archived)" : ""}</option>`
            ).join("")}
          </select></label>
          <label>Level<select data-curriculum-level aria-label="Curriculum level">
            <option value="">Choose level</option>${levels.map((level) =>
              `<option value="${this.escapeHtml(level.id)}" ${String(level.id) === String(curriculum.level_id || "") ? "selected" : ""}>${this.escapeHtml(level.name || level.code || level.id)}</option>`
            ).join("")}
          </select></label>
          <label>Stream<select data-curriculum-stream aria-label="Curriculum stream">
            <option value="">Choose stream</option>${streamsForLevel(curriculum.level_id).map((stream) =>
              `<option value="${this.escapeHtml(stream.id)}" ${String(stream.id) === String(curriculum.stream_id || "") ? "selected" : ""}>${this.escapeHtml(stream.name || stream.code || stream.id)}</option>`
            ).join("")}
          </select></label>
          <label>Student subject choice<select data-curriculum-choice-mode aria-label="Student subject choice">
            <option value="true" ${curriculum.student_choices_enabled !== false ? "selected" : ""}>Students choose</option>
            <option value="false" ${curriculum.student_choices_enabled === false ? "selected" : ""}>Fixed subjects (no student choice)</option>
          </select></label>
          <label data-curriculum-choice-only${curriculum.student_choices_enabled === false ? " hidden" : ""}>Minimum total subjects<input type="number" min="0" data-curriculum-min value="${this.escapeHtml(curriculum.minimum_total_subjects ?? "")}"></label>
          <label data-curriculum-choice-only${curriculum.student_choices_enabled === false ? " hidden" : ""}>Maximum total subjects<input type="number" min="0" data-curriculum-max value="${this.escapeHtml(curriculum.maximum_total_subjects ?? "")}"></label>
          <label>Status<select data-curriculum-active aria-label="Curriculum active"><option value="true" ${curriculum.active !== false ? "selected" : ""}>Active</option><option value="false" ${curriculum.active === false ? "selected" : ""}>Inactive</option></select></label>
          <button type="button" class="app-secondary-button" data-curriculum-copy-toggle>${UI.actionIcon("copy")}Copy setup</button>
          <button type="button" class="app-secondary-button app-icon-button" data-curriculum-remove aria-label="Remove curriculum">${UI.actionIcon("trash")}</button>
        </div>
        <section><h4>Required subjects</h4><div class="academic-subject-picker">${renderSubjectOptions("data-required-subject", new Set((curriculum.required_subject_ids || []).map(String))) || '<p>Add subjects to the catalog first.</p>'}</div></section>
        <section data-curriculum-choice-only${curriculum.student_choices_enabled === false ? " hidden" : ""}><div class="academic-choice-groups-heading"><h4>Student choice groups</h4><button type="button" class="app-secondary-button" data-choice-group-add>${UI.actionIcon("plus")}Add choice group</button></div><div data-choice-groups>${(curriculum.choice_groups || []).map(renderChoiceGroup).join("")}</div></section>
        <p data-fixed-subject-note${curriculum.student_choices_enabled === false ? "" : " hidden"}>Students will not be asked to choose. They are automatically enrolled in required subject classes when both their homeroom placement and matching classes are available.</p>
        <section class="academic-curriculum-copy" data-curriculum-copy-panel hidden>
          <div><h4>Copy setup to homerooms</h4><p>Choose the level and stream targets for this academic year. Existing target curricula will be replaced. Review the copied rows, then select Save curricula.</p></div>
          <div class="academic-copy-target-list">${homeroomTargets
            .filter((target) => String(target.level_id) !== String(curriculum.level_id || "")
              || String(target.stream_id) !== String(curriculum.stream_id || ""))
            .map((target) => `<label class="academic-copy-target"><input type="checkbox" data-curriculum-copy-target data-level-id="${this.escapeHtml(target.level_id)}" data-stream-id="${this.escapeHtml(target.stream_id)}"><span>${this.escapeHtml(target.label)}</span></label>`)
            .join("") || "<p>No other linked homerooms are available.</p>"}</div>
          <div class="academic-copy-actions"><button type="button" class="app-primary-button" data-curriculum-copy-apply>Apply setup</button><button type="button" class="app-secondary-button" data-curriculum-copy-cancel>Cancel</button></div>
          <p data-curriculum-copy-status role="status"></p>
        </section>
      </article>
    `;
    container.innerHTML = `
      <div class="academic-panel-heading"><div><div class="section-eyebrow">ACADEMIC STRUCTURE</div><h3>Curricula &amp; subject choices</h3><p>Set required subjects for each homeroom and academic year. Choose whether students pick additional subjects or are automatically enrolled in a fixed subject set.</p></div></div>
      ${this.migrationNotice()}
      <div class="academic-editor">
        <div class="academic-editor-actions">
          <button type="button" class="app-secondary-button" data-curriculum-add>${UI.actionIcon("plus")}Add curriculum</button>
          <button type="button" class="app-primary-button" data-curriculum-save>${UI.actionIcon("save")}Save curricula</button>
        </div>
        <div class="academic-curricula-list" data-curricula-rows>${curricula.map(renderCurriculumRow).join("")}</div>
      </div>
      <section class="academic-choice-review" data-choice-review>
        <div class="academic-panel-heading"><div><h3>Pending student choices</h3><p>Approve enrolls each selected subject into its class. If several matching classes exist, choose one for each subject.</p></div></div>
        <p data-choice-review-status>Loading requests...</p>
        <div data-choice-review-list></div>
      </section>
    `;
    const rows = container.querySelector("[data-curricula-rows]");
    rows.addEventListener("click", (event) => {
      if (event.target.closest("[data-curriculum-remove]")) {
        event.target.closest("[data-curriculum-row]").remove();
      }
      if (event.target.closest("[data-curriculum-copy-toggle]")) {
        const panel = event.target.closest("[data-curriculum-row]").querySelector("[data-curriculum-copy-panel]");
        panel.hidden = !panel.hidden;
      }
      if (event.target.closest("[data-curriculum-copy-cancel]")) {
        event.target.closest("[data-curriculum-copy-panel]").hidden = true;
      }
      if (event.target.closest("[data-curriculum-copy-apply]")) {
        const sourceRow = event.target.closest("[data-curriculum-row]");
        const panel = sourceRow.querySelector("[data-curriculum-copy-panel]");
        const source = this.curriculumFromRow(sourceRow);
        const selectedTargets = [...panel.querySelectorAll("[data-curriculum-copy-target]:checked")];
        const status = panel.querySelector("[data-curriculum-copy-status]");
        if (!source.academic_year_id || !source.level_id || !source.stream_id) {
          status.textContent = "Choose the academic year, level, and stream for this source curriculum first.";
          return;
        }
        if (!selectedTargets.length) {
          status.textContent = "Select at least one target homeroom.";
          return;
        }
        const assignments = selectedTargets.map((input) => {
          const levelId = input.dataset.levelId;
          const streamId = input.dataset.streamId;
          const matches = [...rows.querySelectorAll("[data-curriculum-row]")].filter((row) => {
            const current = this.curriculumFromRow(row);
            return String(current.academic_year_id) === String(source.academic_year_id)
              && String(current.level_id) === String(levelId)
              && String(current.stream_id) === String(streamId);
          });
          return { levelId, streamId, matches };
        });
        if (assignments.some((assignment) => assignment.matches.length > 1)) {
          status.textContent = "A target has duplicate curriculum rows. Remove the duplicate row before copying.";
          return;
        }
        const settings = { ...source };
        delete settings.id;
        assignments.forEach(({ levelId, streamId, matches }) => {
          const target = { ...settings, level_id: levelId, stream_id: streamId };
          if (matches[0]?.dataset.curriculumId) target.id = matches[0].dataset.curriculumId;
          const html = renderCurriculumRow(target);
          if (matches[0]) matches[0].outerHTML = html;
          else rows.insertAdjacentHTML("beforeend", html);
        });
        status.textContent = `Copied to ${assignments.length} homeroom${assignments.length === 1 ? "" : "s"}. Review the rows and select Save curricula to persist the changes.`;
      }
      if (event.target.closest("[data-choice-group-remove]")) {
        event.target.closest("[data-choice-group]").remove();
      }
      if (event.target.closest("[data-choice-group-add]")) {
        const groups = event.target.closest("[data-curriculum-row]").querySelector("[data-choice-groups]");
        groups.insertAdjacentHTML("beforeend", renderChoiceGroup());
      }
    });
    rows.addEventListener("change", (event) => {
      if (event.target.matches("[data-curriculum-level]")) {
        const row = event.target.closest("[data-curriculum-row]");
        const streamSelect = row.querySelector("[data-curriculum-stream]");
        const selectedStreamId = streamSelect.value;
        const options = streamsForLevel(event.target.value);
        streamSelect.innerHTML = `<option value="">Choose stream</option>${options.map((stream) =>
          `<option value="${this.escapeHtml(stream.id)}" ${String(stream.id) === selectedStreamId ? "selected" : ""}>${this.escapeHtml(stream.name || stream.code || stream.id)}</option>`
        ).join("")}`;
        if (!options.some((stream) => String(stream.id) === selectedStreamId)) streamSelect.value = "";
      }
      if (event.target.matches("[data-curriculum-choice-mode]")) {
        const row = event.target.closest("[data-curriculum-row]");
        const choicesEnabled = event.target.value === "true";
        row.querySelectorAll("[data-curriculum-choice-only]").forEach((element) => {
          element.hidden = !choicesEnabled;
        });
        row.querySelector("[data-fixed-subject-note]").hidden = choicesEnabled;
      }
      if (event.target.matches("[data-group-subject]")) {
        const group = event.target.closest("[data-choice-group]");
        const selectedCount = group.querySelectorAll("[data-group-subject]:checked").length;
        const maximum = group.querySelector("[data-group-max]");
        const minimum = group.querySelector("[data-group-min]");
        if (group.dataset.autoMaximum === "true") maximum.value = String(selectedCount);
        if (Number(minimum.value) > selectedCount) minimum.value = String(selectedCount);
      }
    });
    rows.addEventListener("input", (event) => {
      if (event.target.matches("[data-group-max]")) {
        event.target.closest("[data-choice-group]").dataset.autoMaximum = "false";
      }
    });
    container.querySelector("[data-curriculum-add]").addEventListener("click", () => {
      rows.insertAdjacentHTML("beforeend", renderCurriculumRow());
    });
    container.querySelector("[data-curriculum-save]").addEventListener("click", () => this.saveCurricula(container));
    this.loadChoiceRequests(container);
  },

  async saveCurricula(container) {
    const curricula = [...container.querySelectorAll("[data-curriculum-row]")].map((row) => this.curriculumFromRow(row));
    try {
      const result = await this.apiRequest("/api/schools/academic/structure", {
        method: "POST",
        body: {
          schoolId: this.data.schoolId,
          structure: { curricula }
        }
      });
      this.data.curricula = result.structure?.curricula || curricula;
      this.renderCurricula(container);
      await AppDialogs.alert("Curricula saved.", { title: "Academic structure" });
    } catch (error) {
      await AppDialogs.alert(error.message, { title: "Could not save curricula", danger: true });
    }
  },

  async loadChoiceRequests(container) {
    const status = container.querySelector("[data-choice-review-status]");
    const list = container.querySelector("[data-choice-review-list]");
    if (!status || !list) return;
    try {
      const result = await this.apiRequest(`/api/schools/academic/subject-choices?schoolId=${encodeURIComponent(this.data.schoolId || "")}`);
      const choices = result.choices || [];
      status.textContent = choices.length ? `${choices.length} request${choices.length === 1 ? "" : "s"} awaiting review.` : "No pending subject choice requests.";
      list.innerHTML = choices.map((choice) => `
        <article class="academic-choice-request" data-choice-request="${this.escapeHtml(choice.id)}">
          <h4>${this.escapeHtml(choice.student?.name || choice.student?.email || "Student")}</h4>
          <p>${this.escapeHtml([choice.curriculum?.academic_year_name, choice.curriculum?.level_name, choice.curriculum?.stream_name].filter(Boolean).join(" · "))}</p>
          <p>${(choice.subjects || []).map((subject) => this.escapeHtml(subject.name || subject.code || subject.id)).join(", ")}</p>
          ${(choice.subjects || []).map((subject) => `
            <label>${this.escapeHtml(subject.name || subject.code || "Subject")}
              ${subject.offerings?.length > 1
                ? `<select data-choice-subject="${this.escapeHtml(subject.id)}"><option value="">Choose class</option>${subject.offerings.map((offer) => `<option value="${this.escapeHtml(offer.class_id)}">${this.escapeHtml(offer.class_name || "Subject class")} · ${this.escapeHtml(String(offer.class_id).slice(0, 8))}</option>`).join("")}</select>`
                : subject.offerings?.length === 1
                  ? `<span>${this.escapeHtml(subject.offerings[0].class_name || "One matching class")}</span>`
                  : `<span class="academic-choice-error">No class offered. Create the subject class first.</span>`}
            </label>
          `).join("")}
          <div class="academic-editor-actions">
            <button type="button" class="app-primary-button" data-choice-action="approve">${UI.actionIcon("save")}Approve</button>
            <button type="button" class="app-secondary-button" data-choice-action="reject">Reject</button>
          </div>
        </article>
      `).join("");
      list.querySelectorAll("[data-choice-request]").forEach((requestNode) => {
        requestNode.querySelectorAll("[data-choice-action]").forEach((button) => {
          button.addEventListener("click", () => this.reviewChoiceRequest(
            container,
            requestNode,
            button.dataset.choiceAction
          ));
        });
      });
    } catch (error) {
      status.textContent = error.message || "Could not load student choice requests.";
    }
  },

  async reviewChoiceRequest(container, requestNode, action) {
    const choiceId = requestNode.dataset.choiceRequest;
    const classAssignments = {};
    requestNode.querySelectorAll("[data-choice-subject]").forEach((select) => {
      classAssignments[select.dataset.choiceSubject] = select.value;
    });
    try {
      await this.apiRequest("/api/schools/academic/subject-choices", {
        method: "PUT",
        body: {
          schoolId: this.data.schoolId,
          choiceId,
          action,
          classAssignments
        }
      });
      await this.loadChoiceRequests(container);
    } catch (error) {
      await AppDialogs.alert(error.message, { title: "Could not review choices", danger: true });
    }
  },

  async renderOfferings(container) {
    const levels = this.data.levels || [];
    const streams = this.data.streamDefinitions || [];
    const levelStreams = this.data.levelStreams || [];
    const subjects = this.data.subjects || [];
    const academicYears = (this.data.academicYears || []).filter((year) => year.status !== "archived");
    const streamsForLevel = (levelId) => {
      const linkedIds = new Set(levelStreams
        .filter((link) => String(link.level_id) === String(levelId))
        .map((link) => String(link.stream_id)));
      return streams.filter((stream) => linkedIds.has(String(stream.id)));
    };
    const renderStreamOptions = (levelId) => {
      const options = streamsForLevel(levelId);
      if (!levelId) return '<option value="">Choose a level first</option>';
      if (!options.length) return '<option value="">No streams linked to this level</option>';
      return `<option value="">Choose stream</option>${options.map((stream) =>
        `<option value="${this.escapeHtml(stream.id)}">${this.escapeHtml(stream.name || stream.code || stream.id)}</option>`
      ).join("")}`;
    };
    container.innerHTML = `
      <div class="academic-panel-heading"><div><div class="section-eyebrow">ACADEMIC STRUCTURE</div><h3>Subject classes</h3><p>Create a class workspace for one academic year, level, subject, and assigned stream. Class names use the configured level, subject, and stream codes.</p></div></div>
      ${this.migrationNotice()}
      <form class="academic-offering-form" data-offering-form>
        <label>Academic year<select name="academicYearId" required><option value="">Choose year</option>${academicYears.map((year) => `<option value="${this.escapeHtml(year.id)}">${this.escapeHtml(year.name || year.id)}</option>`).join("")}</select></label>
        <label>Level<select name="levelId" data-offering-level required><option value="">Choose level</option>${levels.map((row) => `<option value="${this.escapeHtml(row.id)}">${this.escapeHtml(row.name || row.code || row.id)}</option>`).join("")}</select></label>
        <label>Subject<select name="subjectId" required><option value="">Choose subject</option>${subjects.map((row) => `<option value="${this.escapeHtml(row.id)}">${this.escapeHtml(row.name || row.code || row.id)}</option>`).join("")}</select></label>
        <label>Stream<select name="streamId" data-offering-stream required>${renderStreamOptions("")}</select></label>
        <button type="submit" class="app-primary-button">${UI.actionIcon("plus")}Create subject class</button>
      </form>
      <p data-offering-status role="status"></p>
      <div class="academic-editor-table-wrap"><table class="academic-editor-table"><thead><tr><th>Class</th><th>Academic year</th><th>Level</th><th>Subject</th><th>Stream</th></tr></thead><tbody data-offering-rows></tbody></table></div>
    `;
    const form = container.querySelector("[data-offering-form]");
    form.querySelector("[data-offering-level]").addEventListener("change", (event) => {
      const streamSelect = form.querySelector("[data-offering-stream]");
      streamSelect.innerHTML = renderStreamOptions(event.target.value);
      const status = container.querySelector("[data-offering-status]");
      status.textContent = event.target.value && !streamsForLevel(event.target.value).length
        ? "No streams are assigned to this level. Add one in Level + Stream first."
        : "";
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form).entries());
      const status = container.querySelector("[data-offering-status]");
      status.textContent = "Creating class...";
      try {
        const result = await this.apiRequest("/api/schools/academic/offerings", {
          method: "POST",
          body: { schoolId: this.data.schoolId, ...values }
        });
        status.textContent = `${result.className} created.`;
        await this.loadOfferings(container);
      } catch (error) {
        status.textContent = error.message || "Could not create subject class.";
      }
    });
    await this.loadOfferings(container);
  },

  async loadOfferings(container) {
    const body = container.querySelector("[data-offering-rows]");
    if (!body) return;
    try {
      const result = await this.apiRequest(`/api/schools/academic/offerings?schoolId=${encodeURIComponent(this.data.schoolId || "")}`);
      this.data.offerings = result.offerings || [];
      body.innerHTML = this.data.offerings.map((row) => `
      <tr><td>${this.escapeHtml(row.class_name)}</td><td>${this.escapeHtml(row.academic_year_name || "Legacy / unassigned")}</td><td>${this.escapeHtml(row.level_name)}</td><td>${this.escapeHtml(row.subject_name)}</td><td>${this.escapeHtml(row.stream_name)}</td></tr>
      `).join("") || '<tr><td colspan="5">No subject classes have been created.</td></tr>';
    } catch (error) {
      body.innerHTML = `<tr><td colspan="4">${this.escapeHtml(error.message)}</td></tr>`;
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
          if (field === "stream_id") {
            const streams = Array.isArray(this.data.streamDefinitions) ? this.data.streamDefinitions : [];
            return `<td><select data-academic-field="stream_id"><option value="">Choose stream</option>${streams.map((stream) =>
              `<option value="${this.escapeHtml(stream.id)}" ${String(value || "") === String(stream.id) ? "selected" : ""}>${this.escapeHtml(stream.name || stream.code || stream.id)}</option>`
            ).join("")}</select></td>`;
          }
          if (field === "subject_id") {
            const subjects = Array.isArray(this.data.subjects) ? this.data.subjects : [];
            return `<td><select data-academic-field="subject_id"><option value="">Choose subject</option>${subjects.map((subject) =>
              `<option value="${this.escapeHtml(subject.id)}" ${String(value || "") === String(subject.id) ? "selected" : ""}>${this.escapeHtml(subject.name || subject.code || subject.id)}</option>`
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
          if (typeof value === "boolean" || ["active","allow_overlapping_periods","allow_student_class_join_requests"].includes(field)) {
            const defaultValue = ["active", "allow_student_class_join_requests"].includes(field)
              ? value !== false
              : value === true;
            return `<td><select data-academic-field="${field}"><option value="true" ${defaultValue ? "selected" : ""}>Yes</option><option value="false" ${!defaultValue ? "selected" : ""}>No</option></select></td>`;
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
        if (["active","allow_overlapping_periods","allow_student_class_join_requests"].includes(field)) value = value === "true";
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
