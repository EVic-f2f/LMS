const AcademicStructure = {
  activeTab: "academic-years",
  data: {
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
    container.innerHTML = '<p style="text-align:center;color:#777;">Loading academic structure...</p>';
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    try {
      const response = await fetch(`/api/schools/academic/structure?schoolId=${encodeURIComponent(schoolId || "")}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "Could not load academic structure.");
      this.data = result.structure || this.data;
      this.render(container);
    } catch (error) {
      container.innerHTML = `<p style="color:#b42318;">${this.escapeHtml(error.message)}</p>`;
    }
  },

  render(container) {
    const tabs = [
      ["academic-years", "Academic Years"],
      ["reporting-periods", "Reporting Periods"],
      ["forms", "Forms & Streams"],
      ["subjects", "Subject Catalog"],
      ["pools", "Subject Pools"],
      ["grade-weights", "Grade Weights"]
    ];
    container.innerHTML = `
      <div class="academic-layout">
        <button type="button" class="academic-sidebar-toggle" data-academic-toggle aria-label="Toggle academic settings navigation">☰</button>
        <nav class="academic-sidebar" aria-label="Academic structure sections">
          ${tabs.map(([key, label]) => `
            <button type="button" class="${this.activeTab === key ? "active" : ""}" data-academic-tab="${key}">${this.escapeHtml(label)}</button>
          `).join("")}
        </nav>
        <section class="academic-content" data-academic-content></section>
      </div>
    `;
    container.querySelector("[data-academic-toggle]").addEventListener("click", () => {
      container.querySelector(".academic-layout").classList.toggle("academic-sidebar-collapsed");
    });
    container.querySelectorAll("[data-academic-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        this.activeTab = button.dataset.academicTab;
        container.querySelectorAll("[data-academic-tab]").forEach((item) => item.classList.toggle("active", item === button));
        this.renderPanel(container.querySelector("[data-academic-content]"));
      });
    });
    this.renderPanel(container.querySelector("[data-academic-content]"));
  },

  renderPanel(container) {
    const label = {
      "academic-years": "Academic Years",
      "reporting-periods": "Reporting Periods",
      "forms": "Forms & Streams",
      "subjects": "Subject Catalog",
      "pools": "Subject Pools",
      "grade-weights": "Grade Weights"
    }[this.activeTab];
    const keyMap = {
      "academic-years": "academicYears",
      "reporting-periods": "reportingPeriods",
      "forms": "forms",
      "subjects": "subjects",
      "pools": "pools",
      "grade-weights": "buckets"
    };
    const key = keyMap[this.activeTab];
    const rows = Array.isArray(this.data[key]) ? this.data[key] : [];
    const fields = this.activeTab === "academic-years"
      ? [["name","Year name"],["starts_on","Start"],["ends_on","End"],["is_current","Current"],["is_archived","Archived"]]
      : this.activeTab === "reporting-periods"
        ? [["name","Period"],["academic_year_id","Academic year ID"],["starts_on","Start"],["ends_on","End"],["weight","Weight"],["sequence","Sequence"]]
        : this.activeTab === "forms"
          ? [["name","Form name"],["short_code","Code"],["grade_level","Grade level"],["maximum_students","Maximum"]]
          : this.activeTab === "subjects"
            ? [["name","Subject"],["short_code","Code"],["department","Department"],["academic_type","Type"],["active","Active"]]
            : this.activeTab === "pools"
              ? [["name","Pool"],["description","Description"],["active","Active"]]
              : [["name","Bucket"],["short_code","Code"],["weight","Weight"],["sequence","Sequence"],["active","Active"]];
    container.innerHTML = `
      <div class="academic-panel-heading"><div><div class="section-eyebrow">ACADEMIC STRUCTURE</div><h3>${label}</h3></div></div>
      <div class="academic-editor">
        <div class="academic-editor-actions">
          <button type="button" class="app-secondary-button" data-academic-add>Add row</button>
          <button type="button" class="app-primary-button" data-academic-save>Save ${label}</button>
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
    container.querySelector("[data-academic-save]").addEventListener("click", () => this.save(container, key, fields));
  },

  renderRow(fields, row, index) {
    return `
      <tr data-academic-row="${index}">
        ${fields.map(([field, label]) => {
          const value = row[field];
          if (typeof value === "boolean" || ["is_current","is_archived","active"].includes(field)) {
            return `<td><select data-academic-field="${field}"><option value="true" ${value === true ? "selected" : ""}>Yes</option><option value="false" ${value !== true ? "selected" : ""}>No</option></select></td>`;
          }
          const type = ["starts_on","ends_on"].includes(field) ? "date" : ["weight","maximum_students","sequence"].includes(field) ? "number" : "text";
          return `<td><input type="${type}" data-academic-field="${field}" value="${this.escapeHtml(value)}" aria-label="${this.escapeHtml(label)}"></td>`;
        }).join("")}
        <td><button type="button" class="app-secondary-button" data-academic-remove>Remove</button></td>
      </tr>
    `;
  },

  async save(container, key, fields) {
    const rows = [...container.querySelectorAll("[data-academic-row]")].map((row) => {
      const result = {};
      row.querySelectorAll("[data-academic-field]").forEach((input) => {
        const field = input.dataset.academicField;
        let value = input.value.trim();
        if (["is_current","is_archived","active"].includes(field)) value = value === "true";
        else if (["weight","maximum_students","sequence"].includes(field)) value = value === "" ? null : Number(value);
        result[field] = value;
      });
      return result;
    }).filter((row) => row.name);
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
      this.data[key] = rows;
      await AppDialogs.alert(`${key.replace(/([A-Z])/g, " $1")} saved.`, { title: "Academic structure" });
      this.renderPanel(container);
    } catch (error) {
      await AppDialogs.alert(error.message, { title: "Could not save academic structure", danger: true });
    }
  }
};
