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
  settingsSidebarCollapsed: false,
  settingsDrawerOpen: false,
  settingsExpandedSection: null,
  timetableYearId: "",
  timetableView: "grid",
  staleTimetableWarningId: "",
  selectedStaffTeacherId: "",
  staffLoadRequestId: 0,
  studentsLoadRequestId: 0,
  settingsLoadRequestId: 0,
  timetableLoadRequestId: 0,
  gradeRuleOptions: { reportingPeriods: [], levels: [], subjects: [] },

  async load() {
    const requestId = ++this.settingsLoadRequestId;
    const container = document.getElementById("settings-content");
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p class="class-detail-empty">Loading settings...</p>',
      container?.dataset.settingsLoaded === "true"
    );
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
      if (requestId !== this.settingsLoadRequestId) return;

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
      if (requestId !== this.settingsLoadRequestId) return;
      console.error("Failed to load config:", e);
      UI.failAsyncUpdate(container, `Failed to load settings: ${e.message || "Please try again."}`, {
        preserveExisting: keptExisting
      });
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
    const reusableContent = [
      ["#academic-structure-content", container.querySelector("#academic-structure-content")],
      ["[data-timetable-content]", container.querySelector("[data-timetable-content]")],
      ["[data-staff-content]", container.querySelector("[data-staff-content]")]
    ].filter(([, content]) => content?.dataset.loaded === "true");
    const config = this.config || {};
    const theme = config.theme || {};
    const fields = Array.isArray(config.gradeFields) ? config.gradeFields : [];
    const schoolName = config.schoolName || App.currentSchoolName || "School settings";
    const location = config.location || "Location not set";
    const canManageTimetable = Auth.isSchoolAdministrator(App.currentAccount);
    if (!canManageTimetable && this.activeTab === "timetable") this.activeTab = "edit";
    if (!canManageTimetable && this.activeTab === "staff") this.activeTab = "edit";
    if (!canManageTimetable && this.activeTab === "students") this.activeTab = "edit";
    if (!canManageTimetable && this.activeTab === "direct-accounts") this.activeTab = "edit";
    if (this.settingsExpandedSection === null) {
      this.settingsExpandedSection = ["academic", "imports"].includes(this.activeTab) ? this.activeTab : "";
    }
    const academicExpanded = this.settingsExpandedSection === "academic";
    const importsExpanded = this.settingsExpandedSection === "imports";
    const previewColors = ["primary", "secondary", "accent", "background"].map((key) => {
      const color = this.isColorValue(theme[key]) ? this.normalizeColor(theme[key]) : "#d8d8d8";
      return `<span class="settings-preview-swatch" style="--swatch-color:${this.escapeHtml(color)}" title="${key}"></span>`;
    }).join("");

    container.innerHTML = `
      <div class="settings-page">
        <button type="button" class="class-workspace-mobile-toggle settings-mobile-toggle" aria-expanded="${this.settingsDrawerOpen}" aria-controls="settings-context-sidebar" onclick="Settings.toggleSettingsDrawer()">
          <span class="icon-mask icon-settings" aria-hidden="true"></span>Settings sections
        </button>
        <div class="class-workspace-sidebar-backdrop settings-sidebar-backdrop${this.settingsDrawerOpen ? " is-open" : ""}" aria-hidden="true" onclick="Settings.setSettingsDrawerOpen(false)"></div>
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
          <p>Manage your school's identity, academic structure, timetable, student CSV imports, direct account creation, grade weights, and API connection. <a class="docs-inline-link" href="/Docs/doc.html#school-settings" target="_blank" rel="noopener" aria-label="Read settings documentation" title="Read settings documentation"><span class="icon-mask icon-info" aria-hidden="true"></span></a></p>
        </div>
        <aside class="class-workspace-sidebar settings-context-sidebar${this.settingsSidebarCollapsed ? " is-collapsed" : ""}${this.settingsDrawerOpen ? " is-open" : ""}" id="settings-context-sidebar" aria-label="Settings sections">
          <div class="class-workspace-sidebar-header">
            <div class="class-workspace-sidebar-title">
              <div class="section-eyebrow">WORKSPACE CONFIGURATION</div>
              <h2>Settings sections</h2>
            </div>
            <button type="button" class="class-workspace-sidebar-toggle settings-sidebar-toggle" aria-label="${this.settingsSidebarCollapsed ? "Expand" : "Collapse"} settings sections" title="${this.settingsSidebarCollapsed ? "Expand" : "Collapse"} settings sections" aria-expanded="${!this.settingsSidebarCollapsed}" aria-controls="settings-context-sidebar" onclick="Settings.toggleSettingsSidebar()">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
            </button>
          </div>
          <nav class="class-workspace-nav settings-tabs" aria-label="Settings sections">
            <div class="settings-nav-group">
              <span class="settings-nav-label">School</span>
              <button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "edit" ? " active" : ""}" data-settings-tab="edit" aria-label="Edit School" title="Edit School"${this.activeTab === "edit" ? ' aria-current="page"' : ""}>${UI.workspaceIcon("edit-school")}<span class="class-workspace-nav-label">Edit School</span></button>
              ${canManageTimetable ? `<button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "direct-accounts" ? " active" : ""}" data-settings-tab="direct-accounts" aria-label="Create accounts" title="Create accounts">${UI.workspaceIcon("live-accounts")}<span class="class-workspace-nav-label">Create accounts</span></button>` : ""}
              ${canManageTimetable ? `<button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "staff" ? " active" : ""}" data-settings-tab="staff" aria-label="Staff" title="Staff">${UI.workspaceIcon("staff")}<span class="class-workspace-nav-label">Staff</span></button>` : ""}
              ${canManageTimetable ? `<button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "students" ? " active" : ""}" data-settings-tab="students" aria-label="Students" title="Students">${UI.workspaceIcon("live-accounts")}<span class="class-workspace-nav-label">Students</span></button>` : ""}
            </div>
            <div class="settings-nav-group">
              <span class="settings-nav-label">Academics</span>
              <button type="button" class="settings-tab class-tab-btn class-workspace-nav-button settings-disclosure-tab${this.activeTab === "academic" ? " active" : ""}" data-settings-tab="academic" data-settings-disclosure="academic" aria-label="Academic structure" title="Academic structure" aria-expanded="${academicExpanded}" aria-controls="settings-academic-subnav">
                ${UI.workspaceIcon("academic")}<svg class="class-sidebar-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></path></svg><span class="class-workspace-nav-label">Academic structure</span>
              </button>
              <div class="settings-section-subnav${academicExpanded ? " is-open" : ""}" id="settings-academic-subnav" aria-hidden="${!academicExpanded}"${academicExpanded ? "" : " hidden"}>
                <div class="settings-section-subnav-inner"><div class="settings-academic-picker">
                  <button type="button" data-academic-section="academic-years">Academic Years</button>
                  <button type="button" data-academic-section="reporting-periods">Reporting Periods</button>
                  <button type="button" data-academic-section="levels">Levels</button>
                  <button type="button" data-academic-section="streams">Streams</button>
                  <button type="button" data-academic-section="homerooms">Level + Stream</button>
                  <button type="button" data-academic-section="subjects">Subject Catalog</button>
                  <button type="button" data-academic-section="rules">Subject Rules</button>
                  <button type="button" data-academic-section="offerings">Subject Classes</button>
                  <button type="button" data-academic-section="curricula">Curricula &amp; Choices</button>
                  <button type="button" data-academic-section="grade-fields">Grade Fields</button>
                  <button type="button" data-academic-section="settings">Academic Settings</button>
                </div></div>
              </div>
              ${canManageTimetable ? `<button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "timetable" ? " active" : ""}" data-settings-tab="timetable" aria-label="Timetable" title="Timetable">${UI.workspaceIcon("timetable")}<span class="class-workspace-nav-label">Timetable</span></button>` : ""}
            </div>
            <div class="settings-nav-group">
              <span class="settings-nav-label">Data &amp; grading</span>
              <button type="button" class="settings-tab class-tab-btn class-workspace-nav-button settings-disclosure-tab${this.activeTab === "imports" ? " active" : ""}" data-settings-tab="imports" data-settings-disclosure="imports" aria-label="CSV imports" title="CSV imports" aria-expanded="${importsExpanded}" aria-controls="settings-imports-subnav">
                ${UI.workspaceIcon("imports")}<svg class="class-sidebar-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></path></svg><span class="class-workspace-nav-label">CSV imports</span>
              </button>
              <div class="settings-section-subnav${importsExpanded ? " is-open" : ""}" id="settings-imports-subnav" aria-hidden="${!importsExpanded}"${importsExpanded ? "" : " hidden"}>
                <div class="settings-section-subnav-inner"><div class="settings-csv-import-picker">
                  <button type="button" data-csv-import-section="students" class="${this.activeImportSection === "students" ? "active" : ""}"${this.activeImportSection === "students" ? ' aria-current="page"' : ""}>Student imports</button>
                  <button type="button" disabled><span>Subject import</span><small>Coming soon</small></button>
                  <button type="button" disabled><span>Class import</span><small>Coming soon</small></button>
                  <button type="button" data-csv-import-section="teachers" class="${this.activeImportSection === "teachers" ? "active" : ""}"${this.activeImportSection === "teachers" ? ' aria-current="page"' : ""}>Teacher imports</button>
                  <button type="button" disabled><span>Staff import</span><small>Coming soon</small></button>
                </div></div>
              </div>
              <button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "gradeweights" ? " active" : ""}" data-settings-tab="gradeweights" aria-label="Grade weights" title="Grade weights">${UI.workspaceIcon("grade-weights")}<span class="class-workspace-nav-label">Grade weights</span></button>
            </div>
            <div class="settings-nav-group">
              <span class="settings-nav-label">Integrations</span>
              <button type="button" class="settings-tab class-tab-btn class-workspace-nav-button${this.activeTab === "apis" ? " active" : ""}" data-settings-tab="apis" aria-label="API connection" title="API connection">${UI.workspaceIcon("api")}<span class="class-workspace-nav-label">API connection</span></button>
            </div>
          </nav>
        </aside>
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
          ${canManageTimetable ? `<section class="settings-panel ${this.activeTab === "staff" ? "active" : ""}" data-settings-panel="staff">
            <div class="settings-panel-heading"><h3>Staff</h3><p>Manage active teachers, teaching subjects, class assignments, and timetables.</p></div>
            <div data-staff-content></div>
          </section>` : ""}
          ${canManageTimetable ? `<section class="settings-panel ${this.activeTab === "students" ? "active" : ""}" data-settings-panel="students">
            <div class="settings-panel-heading"><h3>Students</h3><p>Review student accounts, academic placement, class enrollment, recent reports, and attendance.</p></div>
            <div data-students-content></div>
          </section>` : ""}
          <section class="settings-panel ${this.activeTab === "imports" ? "active" : ""}" data-settings-panel="imports">
            <div data-csv-import-panel></div>
          </section>
          ${canManageTimetable ? `<section class="settings-panel ${this.activeTab === "direct-accounts" ? "active" : ""}" data-settings-panel="direct-accounts">
            <div data-direct-account-panel></div>
          </section>` : ""}
          <section class="settings-panel ${this.activeTab === "gradeweights" ? "active" : ""}" data-settings-panel="gradeweights">
            <div class="settings-panel-heading"><h3>Grade weights</h3><p>Set the school default and add scoped weight rules for reporting periods, forms, subjects, or form-and-subject combinations.</p></div>
            <div class="grade-weight-grid">
              <label class="settings-field"><span>Rounding places</span><select class="settings-input" id="grade-rounding"><option value="0">Whole number</option><option value="1" selected>1 decimal place</option><option value="2">2 decimal places</option><option value="4">4 decimal places</option></select></label>
            </div>
            <div class="grade-rules-heading">
              <div><h4>Weight rules</h4><p>Each rule contains assessment buckets that total 100%. The school default is the fallback rule.</p></div>
              <button type="button" class="app-secondary-button" data-grade-rule-add>${UI.actionIcon("plus")}Add rule</button>
            </div>
            <div class="grade-rule-list" data-grade-rule-list></div>
            <p class="grade-weight-status" id="grade-weight-status" role="status"></p>
            <button type="button" class="app-primary-button" id="save-grade-weights">${UI.actionIcon("save")}Save grade weights</button>
          </section>
          <section class="settings-panel ${this.activeTab === "apis" ? "active" : ""}" data-settings-panel="apis">
            <div class="settings-panel-heading"><h3>API connection</h3><p>Configure the endpoint used by connected school services.</p></div>
            ${this.settingInput("Student API Endpoint", "apiEndpoint", config.apiEndpoint || "")}
          </section>
          <div class="settings-actions">
            <div id="settings-save-status" class="settings-save-status" role="status" aria-live="polite"></div>
            <div class="settings-action-buttons">
              <button type="button" class="settings-save app-primary-button" id="settings-save">${UI.actionIcon("save")}Save changes</button>
              <button type="button" class="settings-reload app-secondary-button" id="settings-reload">${UI.actionIcon("refresh")}Reload</button>
            </div>
          </div>
        </form>
      </div>`;

    reusableContent.forEach(([selector, content]) => {
      const replacement = container.querySelector(selector);
      if (replacement && content) replacement.replaceWith(content);
    });

    container.querySelectorAll(".settings-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        if (tab.dataset.settingsDisclosure) {
          this.toggleSettingsSection(tab.dataset.settingsDisclosure);
          return;
        }
        this.activateSettingsTab(tab.dataset.settingsTab);
      });
    });
    container.querySelectorAll("[data-academic-section]").forEach((button) => {
      button.addEventListener("click", () => {
        container.querySelectorAll("[data-academic-section]").forEach((item) => {
          item.classList.remove("active");
          item.removeAttribute("aria-current");
        });
        button.classList.add("active");
        button.setAttribute("aria-current", "page");
        this.activateSettingsTab("academic");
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
        container.querySelectorAll("[data-csv-import-section]").forEach((item) => {
          item.classList.remove("active");
          item.removeAttribute("aria-current");
        });
        button.classList.add("active");
        button.setAttribute("aria-current", "page");
        this.activateSettingsTab("imports");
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
    this.applySettingsDisclosureState();
    const settingsActions = container.querySelector("#settings-form > .settings-actions");
    if (settingsActions) settingsActions.hidden = ["timetable", "staff", "students", "direct-accounts"].includes(this.activeTab);
    if (this.activeTab === "timetable") {
      this.loadTimetable(container.querySelector("[data-timetable-content]"));
    }
    if (this.activeTab === "staff") {
      this.loadStaff(container.querySelector("[data-staff-content]"));
    }
    if (this.activeTab === "students") {
      this.loadStudents(container.querySelector("[data-students-content]"));
    }
    const activeAcademicSection = container.querySelector(
      `[data-academic-section="${typeof AcademicStructure !== "undefined" ? AcademicStructure.activeTab : "academic-years"}"]`
    );
    if (activeAcademicSection) {
      container.querySelectorAll("[data-academic-section]").forEach((item) => {
        item.classList.remove("active");
        item.removeAttribute("aria-current");
      });
      activeAcademicSection.classList.add("active");
      activeAcademicSection.setAttribute("aria-current", "page");
    }
    this.renderImportPanel(container);
    this.renderDirectAccountsPanel(container);
    container.dataset.settingsLoaded = "true";
    UI.finishAsyncUpdate(container);
  },

  activateSettingsTab(tabName, closeDrawer = true) {
    const container = document.getElementById("settings-content");
    if (!container) return;

    this.activeTab = tabName;
    container.querySelectorAll(".settings-tab").forEach((item) => {
      const active = item.dataset.settingsTab === tabName;
      item.classList.toggle("active", active);
      if (active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    container.querySelectorAll(".settings-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.dataset.settingsPanel === tabName);
    });

    if (!["academic", "imports"].includes(tabName)) {
      this.settingsExpandedSection = "";
    } else {
      this.settingsExpandedSection = tabName;
    }
    this.applySettingsDisclosureState();

    const actions = container.querySelector(".settings-actions");
    if (actions) actions.hidden = ["timetable", "staff", "students"].includes(tabName);
    if (tabName === "timetable") this.loadTimetable(container.querySelector("[data-timetable-content]"));
    if (tabName === "staff") this.loadStaff(container.querySelector("[data-staff-content]"));
    if (tabName === "students") this.loadStudents(container.querySelector("[data-students-content]"));
    if (closeDrawer && window.matchMedia("(max-width: 820px)").matches) {
      this.setSettingsDrawerOpen(false);
    }
  },

  toggleSettingsSection(section) {
    const isCurrentSection = this.activeTab === section;
    const isExpanded = this.settingsExpandedSection === section;
    if (!isCurrentSection) {
      this.activateSettingsTab(section, false);
      return;
    }
    this.setSettingsSectionExpanded(section, !isExpanded);
  },

  setSettingsSectionExpanded(section, expanded) {
    const container = document.getElementById("settings-content");
    if (!container) return;
    this.settingsExpandedSection = expanded ? section : "";
    this.applySettingsDisclosureState();
  },

  applySettingsDisclosureState() {
    const container = document.getElementById("settings-content");
    if (!container) return;
    ["academic", "imports"].forEach((section) => {
      const expanded = this.settingsExpandedSection === section;
      const toggle = container.querySelector(`[data-settings-disclosure="${section}"]`);
      const subnav = container.querySelector(`#settings-${section === "academic" ? "academic" : "imports"}-subnav`);
      if (!toggle || !subnav) return;

      toggle.setAttribute("aria-expanded", String(expanded));
      if (expanded) {
        subnav.hidden = false;
        subnav.inert = false;
        subnav.setAttribute("aria-hidden", "false");
        requestAnimationFrame(() => {
          if (toggle.getAttribute("aria-expanded") === "true") subnav.classList.add("is-open");
        });
        return;
      }

      subnav.classList.remove("is-open");
      subnav.inert = true;
      subnav.setAttribute("aria-hidden", "true");
      setTimeout(() => {
        if (toggle.getAttribute("aria-expanded") === "false") subnav.hidden = true;
      }, 260);
    });
  },

  toggleSettingsSidebar() {
    const sidebar = document.getElementById("settings-context-sidebar");
    const toggle = sidebar?.querySelector(".settings-sidebar-toggle");
    if (!sidebar || !toggle) return;
    if (window.matchMedia("(max-width: 820px)").matches) {
      this.setSettingsDrawerOpen(false);
      return;
    }

    this.settingsSidebarCollapsed = !this.settingsSidebarCollapsed;
    sidebar.classList.toggle("is-collapsed", this.settingsSidebarCollapsed);
    document.body.classList.toggle("settings-context-sidebar-collapsed", this.settingsSidebarCollapsed);
    const label = `${this.settingsSidebarCollapsed ? "Expand" : "Collapse"} settings sections`;
    toggle.setAttribute("aria-expanded", String(!this.settingsSidebarCollapsed));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  },

  toggleSettingsDrawer() {
    this.setSettingsDrawerOpen(!this.settingsDrawerOpen);
  },

  setSettingsDrawerOpen(open) {
    this.settingsDrawerOpen = Boolean(open);
    const sidebar = document.getElementById("settings-context-sidebar");
    const backdrop = document.querySelector(".settings-sidebar-backdrop");
    const trigger = document.querySelector(".settings-mobile-toggle");
    const sidebarToggle = sidebar?.querySelector(".settings-sidebar-toggle");
    sidebar?.classList.toggle("is-open", this.settingsDrawerOpen);
    backdrop?.classList.toggle("is-open", this.settingsDrawerOpen);
    trigger?.setAttribute("aria-expanded", String(this.settingsDrawerOpen));
    if (sidebarToggle && window.matchMedia("(max-width: 820px)").matches) {
      const label = `${this.settingsDrawerOpen ? "Close" : "Open"} settings sections`;
      sidebarToggle.setAttribute("aria-expanded", String(this.settingsDrawerOpen));
      sidebarToggle.setAttribute("aria-label", label);
      sidebarToggle.title = label;
    }
    document.body.classList.toggle("settings-context-sidebar-drawer-open", this.settingsDrawerOpen);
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

  renderDirectAccountsPanel(container) {
    const panel = container.querySelector("[data-direct-account-panel]");
    if (!panel) return;
    panel.innerHTML = `
      <div class="settings-panel-heading">
        <h3>Create school accounts</h3>
        <p>Accounts and school roles are created immediately. A one-time code is emailed so the user can set their first password. Student placement and teacher class assignments can be done later.</p>
      </div>
      <section class="settings-panel-heading" aria-labelledby="direct-account-single-title">
        <h4 id="direct-account-single-title">Create one account</h4>
        <p>Enter the account name and email. Student IDs may be supplied by the school or generated by VIC.</p>
      </section>
      <div class="grade-weight-grid" data-direct-account-form>
        <label class="settings-field"><span>Account type</span>
          <select class="settings-input" data-direct-role>
            <option value="student">Student</option>
            <option value="teacher">Teacher</option>
          </select>
        </label>
        <label class="settings-field"><span>Full name</span><input class="settings-input" data-direct-name type="text" maxlength="120" required></label>
        <label class="settings-field"><span>Email</span><input class="settings-input" data-direct-email type="email" maxlength="254" required></label>
        <label class="settings-field" data-direct-student-id-field><span>School student ID (optional)</span><input class="settings-input" data-direct-student-id type="text" maxlength="64"></label>
      </div>
      <div class="settings-actions">
        <p class="settings-save-status" data-direct-account-status role="status" aria-live="polite"></p>
        <button type="button" class="app-primary-button" data-direct-create> Create account &amp; email setup code</button>
      </div>
      <section class="settings-panel-heading" aria-labelledby="direct-account-csv-title">
        <h4 id="direct-account-csv-title">Create accounts from CSV</h4>
        <p>Bulk creation accepts a full name and email for both roles. Student CSVs may also include a school-issued student ID.</p>
        <div class="settings-actions">
          <button type="button" class="app-secondary-button" data-direct-csv="student">Create student accounts from CSV</button>
          <button type="button" class="app-secondary-button" data-direct-csv="teacher">Create teacher accounts from CSV</button>
        </div>
      </section>
    `;
    const roleInput = panel.querySelector("[data-direct-role]");
    const studentIdField = panel.querySelector("[data-direct-student-id-field]");
    const status = panel.querySelector("[data-direct-account-status]");
    roleInput.addEventListener("change", () => {
      studentIdField.hidden = roleInput.value !== "student";
    });
    panel.querySelector("[data-direct-create]").addEventListener("click", async () => {
      status.textContent = "";
      status.classList.remove("is-error", "is-success");
      const name = panel.querySelector("[data-direct-name]");
      const email = panel.querySelector("[data-direct-email]");
      const studentId = panel.querySelector("[data-direct-student-id]");
      if (!name.reportValidity() || !email.reportValidity()) return;

      const button = panel.querySelector("[data-direct-create]");
      button.disabled = true;
      status.textContent = "Creating account and setup code...";
      try {
        const token = localStorage.getItem(Auth.SESSION_KEY);
        const response = await fetch("/api/schools/accounts/direct", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            schoolId: App.currentSchoolId || Auth.getCurrentUser()?.school_id,
            accountRole: roleInput.value,
            fullName: name.value.trim(),
            email: email.value.trim(),
            studentId: roleInput.value === "student" ? studentId.value.trim() : ""
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) {
          throw new Error(result.error || "Could not create the account.");
        }
        name.value = "";
        email.value = "";
        studentId.value = "";
        status.textContent = result.emailDelivery?.status === "queued"
          ? `Account created. A password setup code was queued for ${result.account.email}.`
          : `Account created, but setup email status is ${result.emailDelivery?.status || "unknown"}. Check Unverified Accounts to retrieve the code.`;
        if (result.auditWarning) status.textContent += ` ${result.auditWarning}`;
        status.classList.add(result.emailDelivery?.status === "queued" ? "is-success" : "is-error");
        if (result.studentId) status.textContent += ` Student ID: ${result.studentId}.`;
      } catch (error) {
        status.textContent = error.message || "Could not create the account.";
        status.classList.add("is-error");
      } finally {
        button.disabled = false;
      }
    });
    panel.querySelectorAll("[data-direct-csv]").forEach((button) => {
      button.addEventListener("click", () => {
        if (typeof RosterImport !== "undefined") RosterImport.open(button.dataset.directCsv, "direct");
      });
    });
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

  async requestStaff(payload = null, queryTeacherId = "") {
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const query = new URLSearchParams({ schoolId: schoolId || "" });
    if (queryTeacherId) query.set("teacherId", queryTeacherId);
    const response = await fetch(`/api/schools/staff${payload ? "" : `?${query.toString()}`}`, {
      method: payload ? "POST" : "GET",
      headers: {
        ...(payload ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(payload ? { body: JSON.stringify({ ...payload, schoolId }) } : {})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load staff assignments.");
    return result;
  },

  async requestStudents() {
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const query = new URLSearchParams({ schoolId: schoolId || "" });
    const response = await fetch(`/api/schools/students?${query.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load student accounts.");
    if (!Array.isArray(result.students)) throw new Error("The server returned an invalid student list.");
    return result;
  },

  async updateStudentPlacement(payload) {
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const response = await fetch("/api/schools/students/placement", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ ...payload, schoolId })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || "Could not update student placement.");
    return result;
  },

  async loadStudents(container) {
    if (!container) return;
    const requestId = ++this.studentsLoadRequestId;
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p class="class-detail-empty">Loading students...</p>',
      container.dataset.loaded === "true"
    );
    try {
      const result = await this.requestStudents();
      if (!container.isConnected || requestId !== this.studentsLoadRequestId) return;
      this.renderStudents(container, result);
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.studentsLoadRequestId) return;
      UI.failAsyncUpdate(container, error.message || "Could not load students.", {
        preserveExisting: keptExisting
      });
    }
  },

  formatStudentLastSeen(value) {
    if (!value) return "Never";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "Unknown";
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(date);
  },

  renderStudents(container, data) {
    const students = Array.isArray(data.students) ? data.students : [];
    const availability = data.availability || {};
    const placementOptions = data.placementOptions || {};
    const academicYears = (Array.isArray(placementOptions.academicYears) ? placementOptions.academicYears : [])
      .filter((year) => year.status !== "archived");
    const levels = Array.isArray(placementOptions.levels) ? placementOptions.levels : [];
    const streams = Array.isArray(placementOptions.streams) ? placementOptions.streams : [];
    const levelStreams = Array.isArray(placementOptions.levelStreams) ? placementOptions.levelStreams : [];
    const notes = [];
    if (availability.assignments === false) {
      notes.push("Student ID and imported form/stream details are unavailable because roster assignment data is not installed.");
    }
    if (availability.reports === false) {
      notes.push("Report summaries are unavailable because report-card storage is not installed.");
    }
    if (availability.attendance === false) {
      notes.push("Attendance summaries are unavailable because attendance tables are not installed.");
    }
    if (availability.placements === false) {
      notes.push("Structured homeroom placement is unavailable until the academic stream/curriculum migration is applied.");
    }
    const streamOptionsFor = (levelId, selectedStreamId) => {
      const linkedStreamIds = new Set(levelStreams
        .filter((link) => String(link.level_id) === String(levelId))
        .map((link) => String(link.stream_id)));
      return streams.filter((stream) => linkedStreamIds.has(String(stream.id))).map((stream) =>
        `<option value="${this.escapeHtml(stream.id)}" ${String(stream.id) === String(selectedStreamId || "") ? "selected" : ""}>${this.escapeHtml(stream.name || stream.code || stream.id)}</option>`
      ).join("");
    };
    const renderPlacementEditor = (student) => {
      if (!academicYears.length || !levels.length || !streams.length) return '<span class="class-detail-empty">Configure an academic year, level, streams, and homeroom first.</span>';
      const placements = Array.isArray(student.placements) ? student.placements : [];
      const initialYear = academicYears.find((year) => year.status === "active" && placements.some((placement) => String(placement.academicYearId) === String(year.id)))
        || academicYears.find((year) => year.status === "active")
        || academicYears[0];
      const initialPlacement = placements.find((placement) => String(placement.academicYearId) === String(initialYear.id));
      const placementLabels = placements.map((placement) =>
        [placement.academicYearName, placement.levelName, placement.streamName].filter(Boolean).join(" · ")
      );
      if (!placementLabels.length && student.form && student.stream) {
        placementLabels.push([student.form, student.stream].join(" · ") + " · legacy roster");
      }
      return `
        <div class="student-placement-editor" data-student-placement="${this.escapeHtml(student.id)}" data-placement-list="${this.escapeHtml(JSON.stringify(placements))}">
          <div class="student-placement-tags">${placementLabels.map((label) => `<span class="student-class-tag">${this.escapeHtml(label)}</span>`).join("") || '<span class="class-detail-empty">No homeroom assigned</span>'}</div>
          <div class="student-placement-controls">
            <label>Academic year<select data-placement-year>${academicYears.map((year) =>
              `<option value="${this.escapeHtml(year.id)}" ${String(year.id) === String(initialYear.id) ? "selected" : ""}>${this.escapeHtml(year.name || year.id)}</option>`
            ).join("")}</select></label>
            <label>Level<select data-placement-level><option value="">Choose level</option>${levels.map((level) =>
              `<option value="${this.escapeHtml(level.id)}" ${String(level.id) === String(initialPlacement?.levelId || "") ? "selected" : ""}>${this.escapeHtml(level.name || level.code || level.id)}</option>`
            ).join("")}</select></label>
            <label>Stream<select data-placement-stream><option value="">Choose linked stream</option>${streamOptionsFor(initialPlacement?.levelId, initialPlacement?.streamId)}</select></label>
            <button type="button" class="app-secondary-button" data-placement-save ${availability.placements === false ? "disabled" : ""}>Save placement</button>
          </div>
        </div>
      `;
    };
    const rows = students.map((student) => {
      const classes = (student.classes || []).map((classRow) => {
        const label = [classRow.name, classRow.subject].filter(Boolean).join(" · ");
        return `<span class="student-class-tag">${this.escapeHtml(label)}</span>`;
      }).join("");
      const placement = (student.placements || []).map((item) =>
        [item.academicYearName, item.levelName, item.streamName].filter(Boolean).join(" · ")
      ).join(" | ") || [student.form, student.stream].filter(Boolean).join(" · ");
      const report = student.reportSummary || {};
      let reportLabel = "No saved report";
      if (report.status === "unavailable") reportLabel = "Unavailable";
      else if (report.status === "available") {
        const average = Number.isFinite(Number(report.average)) && report.average !== null
          ? `${Number(report.average).toFixed(1)}%`
          : "";
        reportLabel = [average, report.letterGrade, report.periodName].filter(Boolean).join(" · ") || "Report saved";
      }
      const attendance = student.attendanceSummary;
      const attendanceLabel = availability.attendance === false
        ? "Unavailable"
        : attendance?.attendanceRate === null || !attendance
          ? "No marked sessions"
          : `${attendance.attendanceRate}% · ${attendance.marked} marked`;
      const searchText = [
        student.name,
        student.email,
        student.studentId,
        placement,
        ...(student.classes || []).flatMap((classRow) => [classRow.name, classRow.subject])
      ].filter(Boolean).join(" ").toLowerCase();
      return `<tr data-student-search="${this.escapeHtml(searchText)}">
        <td><strong>${this.escapeHtml(student.name || "Student")}</strong><small class="student-account-email">${this.escapeHtml(student.email || "No email")}</small></td>
        <td>${this.escapeHtml(student.studentId || "—")}</td>
        <td>${renderPlacementEditor(student)}</td>
        <td><div class="student-class-tags">${classes || '<span class="class-detail-empty">No classes</span>'}</div></td>
        <td>${this.escapeHtml(this.formatStudentLastSeen(student.lastSignedIn))}</td>
        <td>${this.escapeHtml(reportLabel)}</td>
        <td>${this.escapeHtml(attendanceLabel)}</td>
        <td><button type="button" class="app-secondary-button" disabled title="Password reset emails are not configured.">Reset password</button></td>
      </tr>`;
    }).join("");
    const notesMarkup = notes.map((note) => `<p class="student-data-notice">${this.escapeHtml(note)}</p>`).join("");
    container.innerHTML = `
      <div class="students-management">
        <div class="students-toolbar">
          <div><span class="section-eyebrow">STUDENT ACCOUNTS</span><p>${students.length} active ${students.length === 1 ? "student" : "students"}</p></div>
          <label>Search students<input type="search" class="settings-input" data-student-search-input placeholder="Name, email, ID, homeroom, or class"></label>
        </div>
        <p class="student-data-notice">Password reset emails are deferred until an email provider is configured. Passwords and password hashes are never shown.</p>
        ${notesMarkup}
        <div class="class-table-wrap student-table-wrap">
          <table class="class-grade-table student-management-table">
            <thead><tr><th>Student / login</th><th>Student ID</th><th>Homeroom placement</th><th>Enrolled classes</th><th>Last seen</th><th>Latest report</th><th>Attendance (30 days)</th><th>Account action</th></tr></thead>
            <tbody>
              ${rows || '<tr><td colspan="8" class="class-detail-empty">No active students are enrolled in this school.</td></tr>'}
              <tr data-student-no-results hidden><td colspan="8" class="class-detail-empty">No students match this search.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
    const searchInput = container.querySelector("[data-student-search-input]");
    container.querySelectorAll("[data-student-placement]").forEach((editor) => {
      const placementList = JSON.parse(editor.dataset.placementList || "[]");
      const yearSelect = editor.querySelector("[data-placement-year]");
      const levelSelect = editor.querySelector("[data-placement-level]");
      const streamSelect = editor.querySelector("[data-placement-stream]");
      yearSelect.addEventListener("change", () => {
        const placement = placementList.find((item) => String(item.academicYearId) === yearSelect.value);
        levelSelect.value = placement?.levelId || "";
        streamSelect.innerHTML = `<option value="">Choose linked stream</option>${streamOptionsFor(levelSelect.value, placement?.streamId)}`;
      });
      levelSelect.addEventListener("change", () => {
        streamSelect.innerHTML = `<option value="">Choose linked stream</option>${streamOptionsFor(levelSelect.value, "")}`;
      });
      editor.querySelector("[data-placement-save]").addEventListener("click", async () => {
        try {
          await this.updateStudentPlacement({
            studentId: editor.dataset.studentPlacement,
            academicYearId: yearSelect.value,
            levelId: levelSelect.value,
            streamId: streamSelect.value
          });
          await this.loadStudents(container);
        } catch (error) {
          await AppDialogs.alert(error.message || "Could not update student placement.", {
            title: "Student placement",
            danger: true
          });
        }
      });
    });
    searchInput.addEventListener("input", () => {
      const query = searchInput.value.trim().toLowerCase();
      let visibleCount = 0;
      container.querySelectorAll("tbody tr[data-student-search]").forEach((row) => {
        const matches = row.dataset.studentSearch.includes(query);
        row.hidden = !matches;
        if (matches) visibleCount += 1;
      });
      const noResults = container.querySelector("[data-student-no-results]");
      if (noResults) noResults.hidden = !query || visibleCount > 0;
    });
  },

  async loadStaff(container, teacherId = this.selectedStaffTeacherId) {
    if (!container) return;
    const requestId = ++this.staffLoadRequestId;
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p class="class-detail-empty">Loading staff...</p>',
      container.dataset.loaded === "true"
    );
    try {
      const result = await this.requestStaff(null, teacherId);
      if (!container.isConnected || requestId !== this.staffLoadRequestId) return;
      this.selectedStaffTeacherId = result.selectedTeacher?.id || "";
      this.renderStaff(container, result);
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.staffLoadRequestId) return;
      UI.failAsyncUpdate(container, error.message || "Could not load staff.", {
        preserveExisting: keptExisting
      });
    }
  },

  renderSettingsContextSidebar({ id, label, eyebrow, title, description, count, content }) {
    const sidebarId = String(id || "settings-context-sidebar-panel");
    const sidebarTitle = String(title || "");
    const countMarkup = count === undefined
      ? ""
      : `<span class="settings-context-sidebar-count">${this.escapeHtml(count)}</span>`;
    return `
      <aside class="settings-context-aside" id="${this.escapeHtml(sidebarId)}" aria-label="${this.escapeHtml(label || sidebarTitle)}" data-settings-context-sidebar data-settings-context-sidebar-name="${this.escapeHtml(sidebarTitle)}">
        <div class="settings-context-sidebar-header">
          <div class="settings-context-sidebar-copy">
            <span class="section-eyebrow">${this.escapeHtml(eyebrow || "SETTINGS")}</span>
            <h4>${this.escapeHtml(sidebarTitle)}</h4>
            ${description ? `<p>${this.escapeHtml(description)}</p>` : ""}
          </div>
          ${countMarkup}
          <button type="button" class="settings-context-sidebar-toggle" data-settings-context-sidebar-toggle aria-label="Collapse ${this.escapeHtml(sidebarTitle)}" title="Collapse ${this.escapeHtml(sidebarTitle)}" aria-expanded="true" aria-controls="${this.escapeHtml(sidebarId)}-content">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
          </button>
        </div>
        <div class="settings-context-sidebar-content" id="${this.escapeHtml(sidebarId)}-content">${content || ""}</div>
      </aside>
    `;
  },

  bindSettingsContextSidebars(container) {
    container.querySelectorAll("[data-settings-context-sidebar-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const sidebar = button.closest("[data-settings-context-sidebar]");
        const content = sidebar?.querySelector(".settings-context-sidebar-content");
        const layout = sidebar?.closest(".settings-context-layout");
        if (!sidebar || !content || !layout) return;
        const collapsed = sidebar.classList.toggle("is-collapsed");
        content.hidden = collapsed;
        layout.classList.toggle("has-collapsed-aside", collapsed);
        const action = collapsed ? "Expand" : "Collapse";
        const label = `${action} ${sidebar.dataset.settingsContextSidebarName}`;
        button.setAttribute("aria-expanded", String(!collapsed));
        button.setAttribute("aria-label", label);
        button.title = label;
      });
    });
  },

  renderStaff(container, data) {
    const selectedTeacher = data.selectedTeacher;
    const selectedSubjects = new Set((data.teacherSubjects || []).map((subject) => String(subject.id)));
    const selectedClasses = new Set((data.assignedClasses || []).map((classRow) => String(classRow.id)));
    const subjects = (data.subjects || []).map((subject) => `<label class="staff-assignment-option${selectedSubjects.has(String(subject.id)) ? " is-selected" : ""}">
      <input type="checkbox" data-staff-subject value="${this.escapeHtml(subject.id)}" ${selectedSubjects.has(String(subject.id)) ? "checked" : ""} ${subject.active === false && !selectedSubjects.has(String(subject.id)) ? "disabled" : ""}>
      <span>${this.escapeHtml(subject.name)}${subject.code ? ` <small>${this.escapeHtml(subject.code)}</small>` : ""}</span>
    </label>`).join("");
    const classes = (data.classes || []).map((classRow) => `<label class="staff-assignment-option${selectedClasses.has(String(classRow.id)) ? " is-selected" : ""}">
      <input type="checkbox" data-staff-class value="${this.escapeHtml(classRow.id)}" ${selectedClasses.has(String(classRow.id)) ? "checked" : ""}>
      <span>${this.escapeHtml(classRow.name)}${classRow.subject ? ` <small>${this.escapeHtml(classRow.subject)}</small>` : ""}</span>
    </label>`).join("");
    const sessions = this.groupTimetableEntries(data.timetableEntries || []);
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const scheduleRows = sessions.map((session) => `<tr>
      <td>${this.escapeHtml(session.academic_year_name || "Academic year")}</td>
      <td>${this.escapeHtml(session.timetable_status || "")}</td>
      <td>${days[session.day_of_week] || ""}</td>
      <td>${this.escapeHtml(session.class_name)}</td>
      <td>${this.formatTimetableTime(session.startsAt)}–${this.formatTimetableTime(session.endsAt)}</td>
      <td>${session.period_count}</td>
    </tr>`).join("");
    const directory = (data.teachers || []).map((teacher) => `<button type="button"
      class="staff-directory-item ${String(teacher.id) === String(selectedTeacher?.id) ? "active" : ""}"
      data-staff-teacher-id="${this.escapeHtml(teacher.id)}"
      aria-pressed="${String(teacher.id) === String(selectedTeacher?.id)}">
      <span class="staff-directory-person"><strong>${this.escapeHtml(teacher.name)}</strong><small>Active teacher</small></span>
      <span class="staff-directory-count">${Number(teacher.class_count || 0)} ${Number(teacher.class_count || 0) === 1 ? "class" : "classes"}</span>
    </button>`).join("");

    container.innerHTML = `
      <div class="settings-context-layout">
        ${this.renderSettingsContextSidebar({
          id: "staff-directory-sidebar",
          label: "Active teachers",
          eyebrow: "SCHOOL STAFF",
          title: "Active teachers",
          description: "Select a teacher to edit their assignments.",
          count: (data.teachers || []).length,
          content: `<div class="staff-directory-list">${directory || '<p class="class-detail-empty">No active teachers.</p>'}</div>`
        })}
        <div class="settings-context-main staff-management-main">
          ${selectedTeacher ? `
            <div class="staff-selected-heading">
              <div><span class="section-eyebrow">TEACHER ASSIGNMENTS</span><h4>${this.escapeHtml(selectedTeacher.name)}</h4><p>Choose the subjects and classes this teacher can access.</p></div>
              <span class="staff-selected-status">Active teacher</span>
            </div>
            <div class="staff-assignment-grid">
              <section class="staff-assignment-section">
                <div class="staff-assignment-section-heading">
                  <div><h5>Teaching subjects</h5><p>Select the subjects this teacher can teach.</p></div>
                  <span class="staff-assignment-count" data-staff-assignment-count="subjects">${selectedSubjects.size}</span>
                </div>
                <div class="staff-assignment-options">${subjects || '<span class="class-detail-empty">Add subjects to the Subject Catalog first.</span>'}</div>
              </section>
              <section class="staff-assignment-section">
                <div class="staff-assignment-section-heading">
                  <div><h5>Assigned classes</h5><p>Teachers can co-teach and access selected classes in My Classes.</p></div>
                  <span class="staff-assignment-count" data-staff-assignment-count="classes">${selectedClasses.size}</span>
                </div>
                <div class="staff-assignment-options">${classes || '<span class="class-detail-empty">No classes are available.</span>'}</div>
              </section>
            </div>
            <div class="staff-assignment-actions">
              <p data-staff-status role="status" aria-live="polite"></p>
              <button type="button" class="app-primary-button" data-staff-save>${UI.actionIcon("save")}Save teacher assignments</button>
            </div>
            <section class="staff-timetable-section">
              <h5>Timetable</h5>
              ${scheduleRows
                ? `<div class="class-table-wrap"><table class="class-grade-table"><thead><tr><th>Academic year</th><th>Schedule</th><th>Day</th><th>Class</th><th>Time</th><th>Periods</th></tr></thead><tbody>${scheduleRows}</tbody></table></div>`
                : '<p class="class-detail-empty">No draft or published timetable periods are assigned to this teacher.</p>'}
            </section>
          ` : '<p class="class-detail-empty">No active teachers are available for this school.</p>'}
        </div>
      </div>
    `;

    this.bindSettingsContextSidebars(container);
    container.querySelectorAll("[data-staff-teacher-id]").forEach((button) => {
      button.addEventListener("click", () => this.loadStaff(container, button.dataset.staffTeacherId));
    });
    container.querySelectorAll("[data-staff-subject], [data-staff-class]").forEach((input) => {
      input.addEventListener("change", () => {
        const isSubject = input.hasAttribute("data-staff-subject");
        const selector = isSubject ? "[data-staff-subject]" : "[data-staff-class]";
        const countKind = isSubject ? "subjects" : "classes";
        const count = container.querySelector(`[data-staff-assignment-count="${countKind}"]`);
        if (count) count.textContent = String(container.querySelectorAll(`${selector}:checked`).length);
        input.closest(".staff-assignment-option")?.classList.toggle("is-selected", input.checked);
      });
    });
    container.querySelector("[data-staff-save]")?.addEventListener("click", async (event) => {
      const saveButton = event.currentTarget;
      const status = container.querySelector("[data-staff-status]");
      saveButton.disabled = true;
      if (status) status.textContent = "Saving teacher assignments...";
      try {
        await this.requestStaff({
          teacherId: selectedTeacher.id,
          subjectIds: [...container.querySelectorAll("[data-staff-subject]:checked")].map((input) => input.value),
          classIds: [...container.querySelectorAll("[data-staff-class]:checked")].map((input) => input.value)
        });
        await this.loadStaff(container, selectedTeacher.id);
        const refreshedStatus = container.querySelector("[data-staff-status]");
        if (refreshedStatus) refreshedStatus.textContent = "Teacher assignments saved.";
      } catch (error) {
        if (status) status.textContent = error.message || "Could not save teacher assignments.";
      } finally {
        if (saveButton.isConnected) saveButton.disabled = false;
      }
    });
  },

  async loadTimetable(container) {
    if (!container) return;
    const requestId = ++this.timetableLoadRequestId;
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p class="class-detail-empty">Loading timetable settings...</p>',
      container.dataset.loaded === "true"
    );
    const requestedYearId = this.timetableYearId;
    try {
      const result = await this.requestTimetable(null, requestedYearId);
      if (!container.isConnected || requestId !== this.timetableLoadRequestId || requestedYearId !== this.timetableYearId) return;
      this.timetableYearId = result.academicYear?.id || "";
      this.renderTimetable(container, result);
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.timetableLoadRequestId || requestedYearId !== this.timetableYearId) return;
      UI.failAsyncUpdate(container, error.message || "Could not load the school timetable.", {
        preserveExisting: keptExisting
      });
      await AppDialogs.alert(error.message || "Could not load the school timetable.", {
        title: "Could not load timetable",
        danger: true
      });
    }
  },

  timetableSpecialBlockRow(block = {}, periodType = "break") {
    const type = ["break", "activity"].includes(block.period_type) ? block.period_type : periodType;
    return `<div class="timetable-block-editor-row" data-timetable-block-row data-period-type="${type}">
      <label class="settings-field"><span>Block name</span><input class="settings-input" data-block-label maxlength="80" value="${this.escapeHtml(block.label || (type === "activity" ? "Devotion" : "Break"))}" placeholder="${type === "activity" ? "e.g. Devotion" : "e.g. Lunch"}"></label>
      <label class="settings-field"><span>Starts at</span><input class="settings-input" data-block-start type="time" value="${this.escapeHtml(this.formatTimetableTime(block.starts_at))}"></label>
      <label class="settings-field"><span>Duration (periods)</span><input class="settings-input" data-block-period-count type="number" min="1" max="40" step="1" value="${this.escapeHtml(block.period_count || 1)}"></label>
      <button type="button" class="timetable-remove-block app-icon-button" data-remove-timetable-block aria-label="Remove ${type}" title="Remove ${type}">${UI.actionIcon("trash")}</button>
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

  groupTimetableBlocks(periods, periodType, periodLengthMinutes) {
    const groups = [];
    const orderedBlocks = periods
      .filter((period) => period.period_type === periodType)
      .slice()
      .sort((left, right) => String(left.starts_at).localeCompare(String(right.starts_at)));
    for (const period of orderedBlocks) {
      const start = this.timetableMinutes(this.formatTimetableTime(period.starts_at));
      const end = this.timetableMinutes(this.formatTimetableTime(period.ends_at));
      if (start === null || end === null || end <= start) continue;
      const slotLength = end - start;
      const previous = groups[groups.length - 1];
      if (slotLength === periodLengthMinutes && previous
        && previous.label === period.label
        && this.timetableMinutes(this.formatTimetableTime(previous.ends_at)) === start) {
        previous.period_count += 1;
        previous.ends_at = period.ends_at;
      } else {
        groups.push({
          period_type: periodType,
          label: period.label,
          period_order: Number(period.period_order),
          starts_at: period.starts_at,
          ends_at: period.ends_at,
          period_count: Math.max(1, Math.round(slotLength / periodLengthMinutes))
        });
      }
    }
    return groups;
  },

  groupTimetableEntries(entries) {
    const groupsByClassDay = new Map();
    entries.forEach((entry) => {
      const period = entry.period || {};
      if (!period.id || period.period_type !== "lesson") return;
      const key = `${entry.timetable_id || ""}:${entry.class_id}:${entry.teacher_id}:${period.day_of_week}`;
      const classPeriods = groupsByClassDay.get(key) || [];
      classPeriods.push(entry);
      groupsByClassDay.set(key, classPeriods);
    });
    const sessions = [];
    groupsByClassDay.forEach((classPeriods) => {
      classPeriods.sort((left, right) =>
        Number(left.period.period_order) - Number(right.period.period_order)
      );
      let session = null;
      for (const entry of classPeriods) {
        const period = entry.period;
        const continues = session
          && Number(period.period_order) === session.endOrder + 1
          && this.formatTimetableTime(session.endsAt) === this.formatTimetableTime(period.starts_at);
        if (!continues) {
          session = {
            class_id: entry.class_id,
            teacher_id: entry.teacher_id,
            class_name: entry.class_name,
            teacher_name: entry.teacher_name,
            timetable_id: entry.timetable_id,
            timetable_status: entry.timetable_status,
            academic_year_name: entry.academic_year_name,
            day_of_week: Number(period.day_of_week),
            startOrder: Number(period.period_order),
            endOrder: Number(period.period_order),
            startsAt: period.starts_at,
            endsAt: period.ends_at,
            period_count: 1,
            entries: [entry]
          };
          sessions.push(session);
        } else {
          session.endOrder = Number(period.period_order);
          session.endsAt = period.ends_at;
          session.period_count += 1;
          session.entries.push(entry);
        }
      }
    });
    return sessions.sort((left, right) =>
      left.day_of_week - right.day_of_week
      || left.startOrder - right.startOrder
      || String(left.class_name).localeCompare(String(right.class_name))
    );
  },

  printTimetable(container, academicYearName) {
    const timetable = container.querySelector("[data-timetable-print]");
    if (!timetable) throw new Error("The weekly timetable is not available to print.");
    const printWindow = window.open("", "_blank");
    if (!printWindow) throw new Error("Allow pop-ups to download the timetable as a PDF.");
    const title = `Weekly timetable - ${academicYearName}`;
    printWindow.document.write(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>${this.escapeHtml(title)}</title>
          <style>
            @page { size: landscape; margin: 8mm; }
            * { box-sizing: border-box; }
            body { margin: 0; color: #172234; font: 10pt Arial, sans-serif; }
            h1 { margin: 0 0 2mm; font-size: 17pt; }
            p { margin: 0 0 5mm; color: #566273; font-size: 9pt; }
            .timetable-grid-wrap { width: 100%; max-height: none; overflow: visible; border: 0; }
            .timetable-week-grid { width: 100%; min-width: 0; display: grid; }
            .timetable-week-header,
            .timetable-week-row {
              display: grid;
              grid-template-columns: 18mm repeat(var(--timetable-period-count), minmax(0, 1fr));
              break-inside: avoid;
              page-break-inside: avoid;
            }
            .timetable-week-header { position: static; }
            .timetable-day-label,
            .timetable-period-heading {
              min-width: 0;
              padding: 2mm 1mm;
              border: 0.25mm solid #9ca8b8;
              background: #edf1f6;
              text-align: center;
            }
            .timetable-day-label { display: flex; align-items: center; justify-content: center; }
            .timetable-period-heading strong { display: block; font-size: 9pt; }
            .timetable-period-heading small { display: block; margin-top: 1mm; font-size: 6pt; }
            .timetable-day-grid {
              display: grid;
              grid-column: 2 / -1;
              grid-template-columns: repeat(var(--timetable-period-count), minmax(0, 1fr));
              grid-template-rows: repeat(var(--timetable-lane-count), minmax(19mm, auto));
              position: relative;
              min-width: 0;
            }
            .timetable-period-slot { z-index: 0; border: 0.25mm solid #c1c9d4; }
            .timetable-grid-slot-break { background: #fff8e8; }
            .timetable-grid-slot-activity { background: #f5f0ff; }
            .timetable-grid-class,
            .timetable-grid-block {
              z-index: 1;
              display: grid;
              align-content: center;
              gap: 1mm;
              min-width: 0;
              margin: 0.7mm;
              padding: 1.2mm;
              border: 0.5mm solid #5368a5;
              border-radius: 1mm;
              background: #f5f7fc;
              color: #172234;
              overflow: hidden;
              overflow-wrap: anywhere;
              text-align: center;
            }
            .timetable-grid-class strong,
            .timetable-grid-block strong { font-size: 8pt; }
            .timetable-grid-class small,
            .timetable-grid-block small { color: #566273; font-size: 6pt; }
            .timetable-grid-break { border-color: #b48b32; background: #fff8e8; }
            .timetable-grid-activity { border-color: #8065ad; background: #f5f0ff; }
            .is-empty { background: #fafbfc; }
            * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          </style>
        </head>
        <body>
          <h1>Weekly timetable</h1>
          <p>${this.escapeHtml(academicYearName)}</p>
          ${timetable.outerHTML}
        </body>
      </html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  },

  generateDayPeriods(day, specialBlocks, periodLengthMinutes) {
    const dayStart = this.timetableMinutes(day.startsAt);
    const dayEnd = this.timetableMinutes(day.endsAt);
    if (dayStart === null || dayEnd === null || dayEnd <= dayStart) {
      throw new Error(`Enter valid start and end times for ${day.name}.`);
    }
    const periodLength = Number(periodLengthMinutes);
    if (!Number.isInteger(periodLength) || periodLength < 5 || periodLength > 240) {
      throw new Error("Set a period length from 5 to 240 minutes.");
    }
    const availableSlots = Math.floor((dayEnd - dayStart) / periodLength);
    if (availableSlots < 1) throw new Error(`${day.name} is shorter than one period.`);
    if (availableSlots > 40) throw new Error(`${day.name} cannot contain more than 40 periods.`);
    const slots = new Array(availableSlots).fill(null);
    for (const block of specialBlocks) {
      const start = this.timetableMinutes(block.startsAt);
      const periodCount = Number(block.periodCount);
      const periodType = block.periodType;
      if (!block.label || block.label.length > 80 || start === null
        || !Number.isInteger(periodCount) || periodCount < 1 || periodCount > 40
        || !["break", "activity"].includes(periodType)) {
        throw new Error(`Each break or activity on ${day.name} needs a name, start time, and period count.`);
      }
      const startOffset = start - dayStart;
      const firstSlot = startOffset / periodLength;
      const lastSlot = firstSlot + periodCount;
      if (startOffset < 0 || !Number.isInteger(firstSlot) || lastSlot > availableSlots) {
        throw new Error(`${block.label} on ${day.name} must start on a period boundary and fit within school hours.`);
      }
      for (let index = firstSlot; index < lastSlot; index += 1) {
        if (slots[index]) throw new Error(`Breaks and activities on ${day.name} cannot overlap.`);
        const slotStart = dayStart + index * periodLength;
        slots[index] = {
          label: block.label,
          startsAt: this.timetableTimeFromMinutes(slotStart),
          endsAt: this.timetableTimeFromMinutes(slotStart + periodLength),
          periodType,
          active: false
        };
      }
    }
    return slots.map((block, index) => ({
      ...(block || {
        label: `Period ${index + 1}`,
        startsAt: this.timetableTimeFromMinutes(dayStart + index * periodLength),
        endsAt: this.timetableTimeFromMinutes(dayStart + (index + 1) * periodLength),
        periodType: "lesson",
        active: true
      }),
      dayOfWeek: Number(day.dayOfWeek),
      periodOrder: index + 1
    }));
  },

  renderTimetable(container, data) {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const requirementsByClass = new Map((data.requirements || []).map((item) => [String(item.class_id), item]));
    const yearOptions = (data.academicYears || []).map((year) =>
      `<option value="${this.escapeHtml(year.id)}" ${String(data.academicYear?.id) === String(year.id) ? "selected" : ""}>${this.escapeHtml(year.name)}</option>`
    ).join("");
    const requirementRows = (data.classes || []).map((classRow) => {
      const requirement = requirementsByClass.get(String(classRow.id));
      return `<tr data-requirement-class="${this.escapeHtml(classRow.id)}">
        <td>${this.escapeHtml(classRow.name)}<small>${this.escapeHtml(classRow.subject || "")}</small></td>
        <td><input class="settings-input" data-requirement-count type="number" min="0" max="40" value="${this.escapeHtml(requirement?.periods_per_week || 0)}" aria-label="Periods per week for ${this.escapeHtml(classRow.name)}"></td>
        <td><input class="settings-input" data-requirement-daily-cap type="number" min="1" max="40" value="${this.escapeHtml(requirement?.max_periods_per_day || 3)}" aria-label="Maximum periods per day for ${this.escapeHtml(classRow.name)}"></td>
      </tr>`;
    }).join("");
    const currentPeriods = (data.periods || []).filter((period) => period.is_current !== false);
    const activePeriods = currentPeriods.filter((period) => period.active && period.period_type === "lesson");
    const configuredPeriodLength = Number((data.daySettings || []).find((day) =>
      Number.isInteger(Number(day.lesson_duration_minutes))
      && Number(day.lesson_duration_minutes) >= 5
      && Number(day.lesson_duration_minutes) <= 240
    )?.lesson_duration_minutes);
    const periodLengthMinutes = configuredPeriodLength || 30;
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
    const daySettingsByDay = new Map((data.daySettings || []).map((day) => [Number(day.day_of_week), day]));
    const openDays = days.map((name, dayOfWeek) => ({
      name,
      dayOfWeek,
      settings: daySettingsByDay.get(dayOfWeek) || {}
    })).filter((day) => day.settings.is_school_day !== false);
    const sessions = this.groupTimetableEntries(entries);
    const sessionRows = sessions.map((session) => `<tr>
      <td>${this.escapeHtml(session.class_name)}</td>
      <td>${this.escapeHtml(session.teacher_name)}</td>
      <td>${days[session.day_of_week]}</td>
      <td>${this.formatTimetableTime(session.startsAt)}–${this.formatTimetableTime(session.endsAt)}</td>
      <td>${session.period_count}</td>
    </tr>`).join("");
    const dayRows = days.map((name, dayOfWeek) => {
      const settings = daySettingsByDay.get(dayOfWeek) || {};
      const isSchoolDay = settings.is_school_day !== false;
      const dayPeriods = currentPeriods.filter((period) => Number(period.day_of_week) === dayOfWeek);
      const breakRows = this.groupTimetableBlocks(dayPeriods, "break", periodLengthMinutes);
      const activityRows = this.groupTimetableBlocks(dayPeriods, "activity", periodLengthMinutes);
      return `<article class="timetable-day-settings" data-timetable-day-row data-day-of-week="${dayOfWeek}">
        <header class="timetable-day-heading">
          <label><input type="checkbox" data-day-open ${isSchoolDay ? "checked" : ""}><span>${name}</span></label>
          <span>${isSchoolDay ? "School day" : "Closed"}</span>
        </header>
        <div class="timetable-day-controls" data-day-controls ${isSchoolDay ? "" : "hidden"}>
          <div class="timetable-day-hours">
            <label class="settings-field"><span>School starts</span><input class="settings-input" type="time" data-day-start value="${this.escapeHtml(this.formatTimetableTime(settings.starts_at || "08:00"))}"></label>
            <label class="settings-field"><span>School ends</span><input class="settings-input" type="time" data-day-end value="${this.escapeHtml(this.formatTimetableTime(settings.ends_at || "15:00"))}"></label>
          </div>
          <section class="timetable-block-editor">
            <h5>Breaks</h5>
            <div data-break-list>${breakRows.map((period) => this.timetableSpecialBlockRow(period, "break")).join("")}</div>
            <button type="button" class="app-secondary-button" data-add-break>${UI.actionIcon("plus")}Add break</button>
          </section>
          <section class="timetable-block-editor">
            <h5>School activities</h5>
            <div data-activity-list>${activityRows.map((period) => this.timetableSpecialBlockRow(period, "activity")).join("")}</div>
            <button type="button" class="app-secondary-button" data-add-activity>${UI.actionIcon("plus")}Add activity</button>
          </section>
        </div>
      </article>`;
    }).join("");

    const periodsByDay = new Map(openDays.map((day) => [
      day.dayOfWeek,
      currentPeriods.filter((period) => Number(period.day_of_week) === day.dayOfWeek)
        .sort((left, right) => Number(left.period_order) - Number(right.period_order))
    ]));
    const timetablePeriodCount = Math.max(1, ...[...periodsByDay.values()].map((periods) => periods.length));
    const timetableGridMinWidth = 76 + timetablePeriodCount * 70;
    const periodHeaders = Array.from({ length: timetablePeriodCount }, (_, index) => {
      const periodsAtIndex = [...periodsByDay.values()].map((periods) => periods[index]).filter(Boolean);
      const lessonNumbers = periodsAtIndex.filter((period) => period.period_type === "lesson").map((period) =>
        (periodsByDay.get(Number(period.day_of_week)) || []).slice(0, index + 1)
          .filter((item) => item.period_type === "lesson").length
      );
      const allLessons = periodsAtIndex.length > 0
        && periodsAtIndex.every((period) => period.period_type === "lesson")
        && new Set(lessonNumbers).size === 1;
      const specialLabels = new Set(periodsAtIndex.map((period) =>
        period.label || (period.period_type === "activity" ? "Activity" : "Break")
      ));
      const allSameSpecial = periodsAtIndex.length > 0
        && periodsAtIndex.every((period) => period.period_type !== "lesson")
        && new Set(periodsAtIndex.map((period) => period.period_type)).size === 1
        && specialLabels.size === 1;
      const label = allLessons
        ? String(lessonNumbers[0])
        : allSameSpecial ? [...specialLabels][0] : String(index + 1);
      const times = new Set(periodsAtIndex.map((period) => `${period.starts_at}|${period.ends_at}`));
      const time = times.size === 1 && periodsAtIndex.length
        ? `${this.formatTimetableTime(periodsAtIndex[0].starts_at)}–${this.formatTimetableTime(periodsAtIndex[0].ends_at)}`
        : "";
      return `<div class="timetable-period-heading"><strong>${this.escapeHtml(label)}</strong>${time ? `<small>${time}</small>` : ""}</div>`;
    }).join("");
    const timetableDayRows = openDays.map((day) => {
      const dayPeriods = periodsByDay.get(day.dayOfWeek) || [];
      const gridColumnByOrder = new Map(dayPeriods.map((period, index) => [Number(period.period_order), index + 1]));
      const daySessions = sessions.filter((session) => session.day_of_week === day.dayOfWeek);
      const laneEnds = [];
      daySessions.forEach((session) => {
        let lane = laneEnds.findIndex((endOrder) => endOrder < session.startOrder);
        if (lane === -1) lane = laneEnds.length;
        session.lane = lane;
        laneEnds[lane] = session.endOrder;
      });
      const laneCount = Math.max(1, laneEnds.length);
      const periodSlots = Array.from({ length: timetablePeriodCount }, (_, index) => {
        const period = dayPeriods[index];
        const kind = period?.period_type === "break" || period?.period_type === "activity"
          ? ` timetable-grid-slot-${period.period_type}`
          : "";
        return `<span class="timetable-period-slot${kind}${period ? "" : " is-empty"}" style="grid-column:${index + 1};grid-row:1/-1" aria-hidden="true"></span>`;
      }).join("");
      const specialBlocks = [
        ...this.groupTimetableBlocks(dayPeriods, "break", periodLengthMinutes),
        ...this.groupTimetableBlocks(dayPeriods, "activity", periodLengthMinutes)
      ];
      const specialMarkup = specialBlocks.map((block) => {
        const label = block.label || (block.period_type === "activity" ? "Activity" : "Break");
        const kind = block.period_type === "activity" ? "timetable-grid-activity" : "timetable-grid-break";
        const time = `${this.formatTimetableTime(block.starts_at)}–${this.formatTimetableTime(block.ends_at)}`;
        const startColumn = gridColumnByOrder.get(block.period_order);
        if (!startColumn) return "";
        return `<div class="timetable-grid-block ${kind}" style="grid-row:1/-1;grid-column:${startColumn} / span ${block.period_count}"><strong>${this.escapeHtml(label)}</strong><small>${time}</small></div>`;
      }).join("");
      const sessionMarkup = daySessions.map((session) => {
        const entryIds = session.entries.map((entry) => String(entry.id)).join(",");
        const time = `${this.formatTimetableTime(session.startsAt)}–${this.formatTimetableTime(session.endsAt)}`;
        const startColumn = gridColumnByOrder.get(session.startOrder);
        if (!startColumn) return "";
        return `<div class="timetable-grid-class" style="grid-row:${session.lane + 1};grid-column:${startColumn} / span ${session.period_count}" ${isDraft ? `draggable="true" data-class-block data-entry-ids="${this.escapeHtml(entryIds)}" aria-label="Drag ${this.escapeHtml(session.class_name)}, ${session.period_count} periods, to another time"` : ""}><strong>${this.escapeHtml(session.class_name)}</strong><small>${this.escapeHtml(session.teacher_name)} · ${time}</small></div>`;
      }).join("");
      const dropPeriodIds = dayPeriods.map((period) =>
        period.active && period.period_type === "lesson" ? String(period.id) : ""
      ).join(",");
      return `<div class="timetable-week-row" style="--timetable-period-count:${timetablePeriodCount}"><strong class="timetable-day-label">${day.name}</strong><div class="timetable-day-grid" style="--timetable-period-count:${timetablePeriodCount};--timetable-lane-count:${laneCount}" ${isDraft ? `data-day-grid data-day-of-week="${day.dayOfWeek}" data-period-ids="${dropPeriodIds}"` : ""}>${periodSlots}${specialMarkup}${sessionMarkup}</div></div>`;
    }).join("");
    const scheduleGrid = openDays.length
      ? `<div class="class-table-wrap timetable-grid-wrap" data-timetable-print><div class="timetable-week-grid${timetablePeriodCount > 12 ? " is-wide" : ""}" style="--timetable-period-count:${timetablePeriodCount};--timetable-grid-min-width:${timetableGridMinWidth}px"><div class="timetable-week-header"><strong class="timetable-day-label">Day</strong>${periodHeaders}</div>${timetableDayRows}</div></div>`
      : '<p class="class-detail-empty">Mark at least one weekday as open to build the timetable.</p>';
    container.innerHTML = `
      <div class="timetable-admin">
        <div class="timetable-toolbar">
          <label class="settings-field"><span>Academic year</span><select class="settings-input" data-timetable-year>${yearOptions}</select></label>
          <span class="timetable-status">${data.academicYear ? `${this.escapeHtml(data.academicYear.name)} · ${this.escapeHtml(timetable?.status || "Not generated")}` : "Create an academic year before setting a timetable."}</span>
        </div>
        ${data.academicYear ? `
          <section class="timetable-editor-section">
            <h4>School hours and period setup</h4>
            <p>Set one lesson length for the whole school. Breaks and activities occupy whole periods; any short remainder at the end of a day stays unused.</p>
            <label class="timetable-master-switch"><input type="checkbox" data-timetable-enabled ${openDays.length ? "checked" : ""}><span>Enable the school timetable</span></label>
            <details class="timetable-advanced-settings">
              <summary>Advanced settings <span>School hours, breaks, and activities by weekday</span></summary>
              <label class="settings-field timetable-period-length"><span>Period length (minutes)</span><input class="settings-input" type="number" min="5" max="240" step="1" data-period-length value="${periodLengthMinutes}"></label>
              <div class="timetable-day-settings-list">${dayRows}</div>
            </details>
            <button type="button" class="app-primary-button" data-timetable-save-days>${UI.actionIcon("save")}Save school hours and periods</button>
          </section>
          <section class="timetable-editor-section">
            <h4>Weekly class requirements</h4>
            <p>The daily maximum applies on each day with lesson periods. For example, 6 periods per week with a maximum of 2 needs at least 3 lesson days. Set the weekly count to 0 to exclude a class.</p>
            <p>Assign one or more active teachers to each class from the Staff settings tab before generating a draft.</p>
            <div class="class-table-wrap timetable-table-wrap"><table class="class-grade-table timetable-requirements-table"><thead><tr><th>Class / subject</th><th>Periods per week</th><th>Maximum per day</th></tr></thead><tbody>${requirementRows || '<tr><td colspan="3">Create classes before assigning timetable periods.</td></tr>'}</tbody></table></div>
            <button type="button" class="app-secondary-button" data-timetable-save-requirements>${UI.actionIcon("save")}Save requirements</button>
          </section>
          <section class="timetable-editor-section">
            <div class="timetable-draft-heading"><div><h4>Weekly timetable</h4><p>Days are rows; periods are columns. Each class session is outlined across its consecutive periods.</p></div><div class="timetable-draft-actions"><button type="button" class="app-secondary-button" data-timetable-download-pdf>${UI.actionIcon("pdf")}Download PDF</button><button type="button" class="app-secondary-button" data-timetable-generate>${UI.actionIcon("refresh")}Generate draft</button>${isDraft && !staleDraft ? `<button type="button" class="app-primary-button" data-timetable-publish>${UI.actionIcon("publish")}Publish timetable</button>` : ""}</div></div>
            <div class="timetable-view-toggle" role="group" aria-label="Timetable view"><button type="button" class="app-secondary-button ${this.timetableView === "grid" ? "active" : ""}" data-timetable-view-toggle="grid" aria-pressed="${this.timetableView === "grid"}">Weekly grid</button><button type="button" class="app-secondary-button ${this.timetableView === "table" ? "active" : ""}" data-timetable-view-toggle="table" aria-pressed="${this.timetableView === "table"}">Session list</button></div>
            <div data-timetable-view-panel="grid" ${this.timetableView === "grid" ? "" : "hidden"}>${scheduleGrid}</div>
            <div data-timetable-view-panel="table" ${this.timetableView === "table" ? "" : "hidden"}>${sessionRows ? `<div class="class-table-wrap timetable-table-wrap"><table class="class-grade-table timetable-entries-table"><thead><tr><th>Class</th><th>Teacher</th><th>Day</th><th>Time</th><th>Periods</th></tr></thead><tbody>${sessionRows}</tbody></table></div>` : '<p class="class-detail-empty">Save requirements and generate a draft to see class assignments here.</p>'}</div>
          </section>
        ` : ""}
        <p class="class-attendance-status" data-timetable-status role="status" aria-live="polite"></p>
      </div>
    `;
    if (staleDraft && this.staleTimetableWarningId !== timetable.id) {
      this.staleTimetableWarningId = timetable.id;
      void AppDialogs.alert("This draft uses periods from an older school schedule. Generate a new draft before publishing.", {
        title: "Timetable draft needs updating",
        danger: true
      });
    }
    container.querySelector("[data-timetable-year]")?.addEventListener("change", (event) => {
      this.timetableYearId = event.target.value;
      this.loadTimetable(container);
    });
    const status = container.querySelector("[data-timetable-status]");
    const showError = (message) => {
      status.textContent = "";
      status.classList.remove("class-attendance-error");
      return AppDialogs.alert(message, {
        title: "Timetable error",
        danger: true
      });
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
    const timetableSwitch = container.querySelector("[data-timetable-enabled]");
    let rememberedOpenDays = null;
    timetableSwitch?.addEventListener("change", () => {
      const dayRows = [...container.querySelectorAll("[data-timetable-day-row]")];
      if (!timetableSwitch.checked) {
        rememberedOpenDays = dayRows.map((dayRow) => dayRow.querySelector("[data-day-open]").checked);
        dayRows.forEach((dayRow) => {
          dayRow.querySelector("[data-day-open]").checked = false;
          dayRow.querySelector("[data-day-controls]").hidden = true;
          dayRow.querySelector(".timetable-day-heading > span").textContent = "Closed";
        });
        return;
      }
      const hadOpenDays = dayRows.some((dayRow) => dayRow.querySelector("[data-day-open]").checked);
      dayRows.forEach((dayRow, index) => {
        const shouldOpen = hadOpenDays
          ? dayRow.querySelector("[data-day-open]").checked
          : rememberedOpenDays?.[index] ?? (Number(dayRow.dataset.dayOfWeek) >= 1 && Number(dayRow.dataset.dayOfWeek) <= 5);
        dayRow.querySelector("[data-day-open]").checked = shouldOpen;
        dayRow.querySelector("[data-day-controls]").hidden = !shouldOpen;
        dayRow.querySelector(".timetable-day-heading > span").textContent = shouldOpen ? "School day" : "Closed";
      });
    });
    container.querySelectorAll("[data-timetable-day-row]").forEach((dayRow) => {
      dayRow.querySelector("[data-day-open]").addEventListener("change", (event) => {
        dayRow.querySelector("[data-day-controls]").hidden = !event.target.checked;
        dayRow.querySelector(".timetable-day-heading > span").textContent = event.target.checked ? "School day" : "Closed";
        if (event.target.checked && timetableSwitch) timetableSwitch.checked = true;
        if (!event.target.checked && timetableSwitch
          && ![...container.querySelectorAll("[data-day-open]")].some((checkbox) => checkbox.checked)) {
          timetableSwitch.checked = false;
        }
      });
    });
    const defaultBlockStart = (dayRow, periodCount) => {
      const periodLength = Number(container.querySelector("[data-period-length]").value);
      const start = this.timetableMinutes(dayRow.querySelector("[data-day-start]").value);
      const end = this.timetableMinutes(dayRow.querySelector("[data-day-end]").value);
      const duration = periodLength * periodCount;
      if (!Number.isInteger(periodLength) || periodLength < 5 || periodLength > 240
        || start === null || end === null || end - start < duration) {
        throw new Error("The block does not fit within this day's school hours.");
      }
      const currentRows = [...dayRow.querySelectorAll("[data-timetable-block-row]")];
      let candidateStart = start;
      currentRows.forEach((row) => {
        const rowStart = this.timetableMinutes(row.querySelector("[data-block-start]").value);
        const rowCount = Number(row.querySelector("[data-block-period-count]").value);
        if (rowStart !== null && Number.isInteger(rowCount) && rowCount > 0) {
          candidateStart = Math.max(candidateStart, rowStart + rowCount * periodLength);
        }
      });
      const offset = candidateStart - start;
      candidateStart = start + Math.ceil(offset / periodLength) * periodLength;
      if (candidateStart + duration > end) throw new Error("There is no room for another block at the end of this day.");
      return this.timetableTimeFromMinutes(candidateStart);
    };
    container.querySelectorAll("[data-add-break]").forEach((button) => {
      button.addEventListener("click", () => {
        const dayRow = button.closest("[data-timetable-day-row]");
        try {
          const startsAt = defaultBlockStart(dayRow, 1);
          dayRow.querySelector("[data-break-list]").insertAdjacentHTML("beforeend", this.timetableSpecialBlockRow({
            label: "Break",
            starts_at: startsAt,
            period_count: 1,
            period_type: "break"
          }, "break"));
        } catch (error) {
          void showError(error.message);
        }
      });
    });
    container.querySelectorAll("[data-add-activity]").forEach((button) => {
      button.addEventListener("click", () => {
        const dayRow = button.closest("[data-timetable-day-row]");
        try {
          const startsAt = defaultBlockStart(dayRow, 1);
          dayRow.querySelector("[data-activity-list]").insertAdjacentHTML("beforeend", this.timetableSpecialBlockRow({
            label: "Devotion",
            starts_at: startsAt,
            period_count: 1,
            period_type: "activity"
          }, "activity"));
        } catch (error) {
          void showError(error.message);
        }
      });
    });
    container.addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-remove-timetable-block]");
      if (removeButton) removeButton.closest("[data-timetable-block-row]")?.remove();
      const downloadButton = event.target.closest("[data-timetable-download-pdf]");
      if (downloadButton) {
        try {
          this.printTimetable(container, data.academicYear?.name || "School timetable");
        } catch (error) {
          void showError(error.message || "Could not create the timetable PDF.");
        }
      }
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
    container.querySelectorAll("[data-class-block]").forEach((block) => {
      block.addEventListener("dragstart", (event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", block.dataset.entryIds);
        block.classList.add("is-dragging");
      });
      block.addEventListener("dragend", () => block.classList.remove("is-dragging"));
    });
    container.querySelectorAll("[data-day-grid]").forEach((dayGrid) => {
      dayGrid.addEventListener("dragover", (event) => {
        if (!event.dataTransfer.types.includes("text/plain")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        dayGrid.classList.add("is-drop-target");
      });
      dayGrid.addEventListener("dragleave", (event) => {
        if (!dayGrid.contains(event.relatedTarget)) dayGrid.classList.remove("is-drop-target");
      });
      dayGrid.addEventListener("drop", (event) => {
        event.preventDefault();
        dayGrid.classList.remove("is-drop-target");
        const entryIds = event.dataTransfer.getData("text/plain").split(",").filter(Boolean);
        if (!entryIds.length) return;
        const bounds = dayGrid.getBoundingClientRect();
        const slotCount = Number(dayGrid.style.getPropertyValue("--timetable-period-count"));
        const slotIndex = Math.floor((event.clientX - bounds.left) / (bounds.width / slotCount));
        const targetPeriodId = dayGrid.dataset.periodIds.split(",")[slotIndex];
        if (!targetPeriodId) {
          void showError("Drop the class block on an open lesson period.");
          return;
        }
        submit({
          action: "move-class-block",
          timetableId: timetable.id,
          entryIds,
          targetPeriodId
        }, "Class block moved.");
      });
    });
    container.querySelector("[data-timetable-save-days]")?.addEventListener("click", () => {
      try {
        const periodLength = Number(container.querySelector("[data-period-length]").value);
        if (!Number.isInteger(periodLength) || periodLength < 5 || periodLength > 240) {
          throw new Error("Period length must be a whole number from 5 to 240 minutes.");
        }
        const daysToSave = [];
        const periods = [];
        for (const dayRow of container.querySelectorAll("[data-timetable-day-row]")) {
          const dayOfWeek = Number(dayRow.dataset.dayOfWeek);
          const name = days[dayOfWeek];
          const isSchoolDay = dayRow.querySelector("[data-day-open]").checked;
          const day = {
            dayOfWeek,
            name,
            isSchoolDay,
            startsAt: dayRow.querySelector("[data-day-start]").value,
            endsAt: dayRow.querySelector("[data-day-end]").value,
            periodMode: "duration",
            lessonDurationMinutes: periodLength,
            periodsPerDay: 1
          };
          const dayPayload = {
            dayOfWeek,
            isSchoolDay,
            startsAt: day.startsAt,
            endsAt: day.endsAt,
            periodMode: day.periodMode,
            lessonDurationMinutes: day.lessonDurationMinutes,
            periodsPerDay: day.periodsPerDay
          };
          daysToSave.push(dayPayload);
          if (!isSchoolDay) continue;
          const readBlockRows = (selector, periodType) => [...dayRow.querySelectorAll(selector)].map((row) => ({
            label: row.querySelector("[data-block-label]").value.trim(),
            startsAt: row.querySelector("[data-block-start]").value,
            periodCount: Number(row.querySelector("[data-block-period-count]").value),
            periodType
          }));
          const breaks = readBlockRows("[data-break-list] [data-timetable-block-row]", "break");
          const activities = readBlockRows("[data-activity-list] [data-timetable-block-row]", "activity");
          const dayPeriods = this.generateDayPeriods(day, [...breaks, ...activities], periodLength);
          dayPayload.periodsPerDay = Math.max(1, dayPeriods.filter((period) => period.periodType === "lesson").length);
          periods.push(...dayPeriods);
        }
        if (periods.length > 200) throw new Error("The complete school week cannot contain more than 200 periods.");
        submit({ action: "save-day-configuration", days: daysToSave, periods }, "School hours and periods saved.");
      } catch (error) {
        void showError(error.message || "Could not save school hours and periods.");
      }
    });
    container.querySelector("[data-timetable-save-requirements]")?.addEventListener("click", () => {
      const requirements = [];
      const seenClasses = new Set();
      for (const row of container.querySelectorAll("[data-requirement-class]")) {
        const classId = row.dataset.requirementClass;
        const periodsPerWeek = Number(row.querySelector("[data-requirement-count]").value);
        const maxPeriodsPerDay = Number(row.querySelector("[data-requirement-daily-cap]").value);
        if (seenClasses.has(classId)) {
          void showError("Each class can have only one weekly timetable requirement.");
          return;
        }
        seenClasses.add(classId);
        if (!Number.isInteger(periodsPerWeek) || periodsPerWeek < 0 || periodsPerWeek > 40) {
          void showError("Periods per week must be a whole number from 0 to 40.");
          return;
        }
        if (periodsPerWeek === 0) continue;
        if (!Number.isInteger(maxPeriodsPerDay) || maxPeriodsPerDay < 1 || maxPeriodsPerDay > 40) {
          void showError("Maximum periods per day must be a whole number from 1 to 40.");
          return;
        }
        requirements.push({
          classId,
          periodsPerWeek,
          maxPeriodsPerDay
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
    container.querySelector("[data-timetable-publish]")?.addEventListener("click", async () => {
      if (!await AppDialogs.confirm("Publish this timetable? It will become the active timetable for its academic year.", {
        title: "Publish timetable",
        confirmText: "Publish"
      })) return;
      submit({ action: "publish" }, "Timetable published.");
    });
  },

  defaultGradeWeightRule(config = {}) {
    return {
      name: "School default",
      scope: "school",
      isDefault: true,
      reportingPeriodId: "",
      levelId: "",
      subjectId: "",
      buckets: [
        { name: config.courseworkName || "Coursework", type: "coursework", weight: Number(config.courseworkWeight ?? 40) },
        { name: config.examName || "Exam", type: "exam", weight: Number(config.examWeight ?? 60) }
      ]
    };
  },

  renderGradeWeightRules(container, rules) {
    const list = container.querySelector("[data-grade-rule-list]");
    if (!list) return;
    const scopes = [
      ["school", "School-wide"],
      ["reporting_period", "Reporting period"],
      ["form", "Form"],
      ["subject", "Subject"],
      ["form_subject", "Form and subject"]
    ];
    const optionMarkup = (rows, selectedId, getLabel) => [
      `<option value="">Choose one</option>`,
      ...rows.map((row) => `<option value="${this.escapeHtml(row.id)}" ${String(row.id) === String(selectedId || "") ? "selected" : ""}>${this.escapeHtml(getLabel(row))}</option>`)
    ].join("");

    list.innerHTML = rules.map((rule, ruleIndex) => `
      <article class="grade-rule-card" data-grade-rule-card data-rule-id="${this.escapeHtml(rule.id || "")}">
        <div class="grade-rule-header">
          <label class="settings-field"><span>Rule name</span><input class="settings-input" data-rule-name maxlength="100" value="${this.escapeHtml(rule.name || "")}"></label>
          <label class="settings-field"><span>Applies to</span><select class="settings-input" data-rule-scope>${scopes.map(([value, label]) => `<option value="${value}" ${rule.scope === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
          <label class="grade-rule-default"><input type="checkbox" data-rule-default ${rule.isDefault ? "checked" : ""}><span>School default</span></label>
          <button type="button" class="app-secondary-button app-icon-button" data-rule-remove aria-label="Remove ${this.escapeHtml(rule.name || `rule ${ruleIndex + 1}`)}" title="Remove rule">${UI.actionIcon("trash")}</button>
        </div>
        <div class="grade-rule-targets">
          <label class="settings-field" data-scope-field="reporting_period"><span>Reporting period</span><select class="settings-input" data-rule-period>${optionMarkup(this.gradeRuleOptions.reportingPeriods, rule.reportingPeriodId, (row) => row.name || row.id)}</select></label>
          <label class="settings-field" data-scope-field="form"><span>Form</span><select class="settings-input" data-rule-level>${optionMarkup(this.gradeRuleOptions.levels, rule.levelId, (row) => row.name || row.id)}</select></label>
          <label class="settings-field" data-scope-field="subject"><span>Subject</span><select class="settings-input" data-rule-subject>${optionMarkup(this.gradeRuleOptions.subjects, rule.subjectId, (row) => [row.code, row.name].filter(Boolean).join(" - ") || row.id)}</select></label>
        </div>
        <div class="grade-rule-bucket-heading"><strong>Assessment buckets</strong><button type="button" class="app-secondary-button" data-bucket-add>${UI.actionIcon("plus")}Add bucket</button></div>
        <div class="grade-rule-buckets">
          ${(Array.isArray(rule.buckets) ? rule.buckets : []).map((bucket) => `
            <div class="grade-rule-bucket" data-grade-rule-bucket>
              <label class="settings-field"><span>Bucket name</span><input class="settings-input" data-bucket-name maxlength="100" value="${this.escapeHtml(bucket.name || "")}"></label>
              <label class="settings-field"><span>Category</span><select class="settings-input" data-bucket-type>${["coursework", "exam", "custom"].map((type) => `<option value="${type}" ${bucket.type === type ? "selected" : ""}>${type === "coursework" ? "Coursework" : type === "exam" ? "Exam" : "Custom"}</option>`).join("")}</select></label>
              <label class="settings-field"><span>Weight (%)</span><input class="settings-input" type="number" min="0" max="100" step="0.01" data-bucket-weight value="${this.escapeHtml(bucket.weight ?? "")}"></label>
              <button type="button" class="app-secondary-button app-icon-button" data-bucket-remove aria-label="Remove bucket" title="Remove bucket">${UI.actionIcon("trash")}</button>
            </div>
          `).join("")}
        </div>
      </article>
    `).join("");
    this.updateGradeRuleTargets(list);
  },

  collectGradeWeightRules(container) {
    return [...container.querySelectorAll("[data-grade-rule-card]")].map((card) => {
      const scope = card.querySelector("[data-rule-scope]").value;
      return {
        id: card.dataset.ruleId || "",
        name: card.querySelector("[data-rule-name]").value.trim(),
        scope,
        isDefault: card.querySelector("[data-rule-default]").checked,
        reportingPeriodId: scope.includes("reporting_period") ? card.querySelector("[data-rule-period]").value : "",
        levelId: scope.includes("form") ? card.querySelector("[data-rule-level]").value : "",
        subjectId: scope.includes("subject") ? card.querySelector("[data-rule-subject]").value : "",
        buckets: [...card.querySelectorAll("[data-grade-rule-bucket]")].map((bucket) => ({
          name: bucket.querySelector("[data-bucket-name]").value.trim(),
          type: bucket.querySelector("[data-bucket-type]").value,
          weight: Number(bucket.querySelector("[data-bucket-weight]").value)
        }))
      };
    });
  },

  updateGradeRuleTargets(list) {
    list.querySelectorAll("[data-grade-rule-card]").forEach((card) => {
      const scope = card.querySelector("[data-rule-scope]").value;
      card.querySelectorAll("[data-scope-field]").forEach((field) => {
        field.hidden = !scope.includes(field.dataset.scopeField);
      });
    });
  },

  validateGradeWeightRules(rules) {
    if (!rules.length) return "Add at least one weight rule.";
    if (rules.filter((rule) => rule.isDefault).length !== 1
      || rules.some((rule) => rule.isDefault && rule.scope !== "school")) {
      return "Choose exactly one school-wide rule as the default.";
    }
    const ruleNames = new Set();
    for (const rule of rules) {
      const normalizedName = rule.name.toLowerCase();
      if (!rule.name || rule.name.length > 100 || ruleNames.has(normalizedName)) {
        return "Every rule needs a unique name of 100 characters or fewer.";
      }
      ruleNames.add(normalizedName);
      if (rule.scope.includes("reporting_period") && !rule.reportingPeriodId) return `Choose a reporting period for "${rule.name}".`;
      if (rule.scope.includes("form") && !rule.levelId) return `Choose a form for "${rule.name}".`;
      if (rule.scope.includes("subject") && !rule.subjectId) return `Choose a subject for "${rule.name}".`;
      if (!Array.isArray(rule.buckets) || rule.buckets.length < 2 || rule.buckets.length > 20) {
        return `Rule "${rule.name}" needs between 2 and 20 buckets.`;
      }
      const bucketNames = new Set();
      let total = 0;
      for (const bucket of rule.buckets) {
        const bucketName = bucket.name.toLowerCase();
        if (!bucket.name || bucket.name.length > 100 || bucketNames.has(bucketName)) {
          return `Bucket names in "${rule.name}" must be unique and 100 characters or fewer.`;
        }
        if (!["coursework", "exam", "custom"].includes(bucket.type)
          || !Number.isFinite(bucket.weight) || bucket.weight < 0 || bucket.weight > 100) {
          return `Enter a valid category and weight for every bucket in "${rule.name}".`;
        }
        bucketNames.add(bucketName);
        total += bucket.weight;
      }
      if (Math.abs(total - 100) > 0.0001) return `The bucket weights in "${rule.name}" must add up to 100%.`;
    }
    return "";
  },

  async attachGradeWeights(container) {
    const saveButton = container.querySelector("#save-grade-weights");
    const addRuleButton = container.querySelector("[data-grade-rule-add]");
    const ruleList = container.querySelector("[data-grade-rule-list]");
    const status = container.querySelector("#grade-weight-status");
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const token = localStorage.getItem(Auth.SESSION_KEY);
    try {
      const [gradeResponse, structureResponse] = await Promise.all([
        fetch(`/api/grade-settings?schoolId=${encodeURIComponent(schoolId || "")}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        }),
        fetch(`/api/schools/academic/structure?schoolId=${encodeURIComponent(schoolId || "")}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        })
      ]);
      const [result, structureResult] = await Promise.all([
        gradeResponse.json().catch(() => ({})),
        structureResponse.json().catch(() => ({}))
      ]);
      if (!gradeResponse.ok || !result.success) throw new Error(result.error || "Could not load grade weights.");
      if (!structureResponse.ok || !structureResult.success) {
        throw new Error(structureResult.error || "Could not load academic options for weight rules.");
      }
      this.gradeRuleOptions = {
        reportingPeriods: structureResult.structure?.reportingPeriods || [],
        levels: structureResult.structure?.levels || [],
        subjects: structureResult.structure?.subjects || []
      };
      const config = result.config || {};
      container.querySelector("#grade-rounding").value = String(config.roundingPlaces ?? 1);
      this.renderGradeWeightRules(container, Array.isArray(config.weightRules) && config.weightRules.length
        ? config.weightRules
        : [this.defaultGradeWeightRule(config)]);
    } catch (error) {
      if (status) status.textContent = error.message;
      if (saveButton) saveButton.disabled = true;
      return;
    }

    addRuleButton?.addEventListener("click", () => {
      const rules = this.collectGradeWeightRules(container);
      const scopes = ["reporting_period", "form", "subject", "form_subject"];
      const scope = scopes.find((candidate) => {
        if (candidate.includes("reporting_period")) return this.gradeRuleOptions.reportingPeriods.length > 0;
        if (candidate.includes("form") && this.gradeRuleOptions.levels.length === 0) return false;
        if (candidate.includes("subject") && this.gradeRuleOptions.subjects.length === 0) return false;
        return true;
      }) || "school";
      const buckets = rules[0]?.buckets.map((bucket) => ({ ...bucket })) || [
        { name: "Coursework", type: "coursework", weight: 40 },
        { name: "Exam", type: "exam", weight: 60 }
      ];
      rules.push({
        name: `Weight rule ${rules.length + 1}`,
        scope,
        isDefault: false,
        reportingPeriodId: "",
        levelId: "",
        subjectId: "",
        buckets
      });
      this.renderGradeWeightRules(container, rules);
    });

    ruleList?.addEventListener("click", (event) => {
      const removeRule = event.target.closest("[data-rule-remove]");
      if (removeRule) {
        const rules = this.collectGradeWeightRules(container);
        const index = [...ruleList.querySelectorAll("[data-grade-rule-card]")].indexOf(removeRule.closest("[data-grade-rule-card]"));
        rules.splice(index, 1);
        this.renderGradeWeightRules(container, rules);
        return;
      }
      const addBucket = event.target.closest("[data-bucket-add]");
      if (addBucket) {
        const rules = this.collectGradeWeightRules(container);
        const index = [...ruleList.querySelectorAll("[data-grade-rule-card]")].indexOf(addBucket.closest("[data-grade-rule-card]"));
        rules[index].buckets.push({ name: "", type: "custom", weight: 0 });
        this.renderGradeWeightRules(container, rules);
        return;
      }
      const removeBucket = event.target.closest("[data-bucket-remove]");
      if (removeBucket) {
        const rules = this.collectGradeWeightRules(container);
        const ruleIndex = [...ruleList.querySelectorAll("[data-grade-rule-card]")].indexOf(removeBucket.closest("[data-grade-rule-card]"));
        const bucketIndex = [...removeBucket.closest("[data-grade-rule-card]").querySelectorAll("[data-grade-rule-bucket]")].indexOf(removeBucket.closest("[data-grade-rule-bucket]"));
        rules[ruleIndex].buckets.splice(bucketIndex, 1);
        this.renderGradeWeightRules(container, rules);
      }
    });
    ruleList?.addEventListener("change", (event) => {
      if (event.target.matches("[data-rule-scope]")) {
        this.renderGradeWeightRules(container, this.collectGradeWeightRules(container));
      }
    });

    saveButton?.addEventListener("click", async () => {
      const roundingPlaces = Number(container.querySelector("#grade-rounding").value);
      const weightRules = this.collectGradeWeightRules(container);
      const ruleError = this.validateGradeWeightRules(weightRules);
      if (ruleError) {
        if (status) status.textContent = ruleError;
        return;
      }
      const defaultBuckets = weightRules.find((rule) => rule.isDefault).buckets;
      const examBuckets = defaultBuckets.filter((bucket) => bucket.type === "exam");
      const courseworkBuckets = defaultBuckets.filter((bucket) => bucket.type !== "exam");
      const examWeight = examBuckets.reduce((total, bucket) => total + bucket.weight, 0);
      const courseworkWeight = 100 - examWeight;
      const courseworkName = courseworkBuckets.find((bucket) => bucket.type === "coursework")?.name || "Coursework";
      const examName = examBuckets[0]?.name || "Exam";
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
            roundingPlaces,
            weightRules
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || "Could not save grade weights.");
        if (Array.isArray(result.weightRules)) this.renderGradeWeightRules(container, result.weightRules);
        if (status) status.textContent = "Grade weights and scoped rules saved.";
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
