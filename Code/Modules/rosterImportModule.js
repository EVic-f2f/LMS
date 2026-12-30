const RosterImport = {
  dialog: null,
  progressDialog: null,
  step: 1,
  filename: "",
  csv: "",
  headers: [],
  columnMap: {},
  preview: null,
  importType: "student",
  creationMode: "claim",

  escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  },

  renderRowStatus(row) {
    const messages = [
      ...(row.errors || []).map((message) => `<span class="roster-import-error">${this.escapeHtml(message)}</span>`),
      ...(row.warnings || []).map((message) => `<span class="roster-import-warning">${this.escapeHtml(message)}</span>`)
    ];
    return messages.length ? messages.join(" ") : '<span class="roster-import-ready">Ready</span>';
  },

  async request(action, payload = {}) {
    const token = localStorage.getItem(Auth.SESSION_KEY);
    const schoolId = App.currentSchoolId || Auth.getCurrentUser()?.school_id;
    const response = await fetch("/api/schools/roster-import", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        action,
        importType: this.importType,
        creationMode: this.creationMode,
        schoolId,
        ...payload
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) {
      throw new Error(result.error || "Roster import request failed.");
    }
    return result;
  },

  createDialog() {
    if (this.dialog) return this.dialog;
    const dialog = document.createElement("dialog");
    dialog.id = "roster-import-dialog";
    dialog.className = "roster-import-dialog";
    dialog.setAttribute("aria-labelledby", "roster-import-title");
    dialog.innerHTML = `
      <div class="roster-import-shell">
        <header class="roster-import-header">
          <div>
            <div class="section-eyebrow">CSV ONBOARDING</div>
            <h2 id="roster-import-title">Import student roster</h2>
          </div>
          <button type="button" class="app-secondary-button" data-roster-close>${UI.actionIcon("close")}Close</button>
        </header>
        <nav class="roster-import-steps" aria-label="Import steps">
          <button type="button" data-roster-step="1" class="active"><span>1</span>Upload</button>
          <button type="button" data-roster-step="2"><span>2</span>Map columns</button>
          <button type="button" data-roster-step="3"><span>3</span>Preview</button>
          <button type="button" data-roster-step="4"><span>4</span>Confirm</button>
          <button type="button" data-roster-step="5"><span>5</span>Success</button>
        </nav>
        <div class="roster-import-body" data-roster-body></div>
        <footer class="roster-import-actions">
          <p class="roster-import-status" data-roster-status aria-live="polite"></p>
          <button type="button" class="app-secondary-button" data-roster-back hidden>${UI.actionIcon("back")}Back</button>
          <button type="button" class="app-primary-button" data-roster-next>Next</button>
        </footer>
      </div>
    `;
    document.body.appendChild(dialog);
    dialog.querySelector("[data-roster-close]").addEventListener("click", () => dialog.close());
    dialog.querySelector("[data-roster-back]").addEventListener("click", () => this.goToStep(Math.max(1, this.step - 1)));
    dialog.querySelector("[data-roster-next]").addEventListener("click", () => this.next());
    dialog.querySelectorAll("[data-roster-step]").forEach((button) => {
      button.addEventListener("click", () => {
        const target = Number(button.dataset.rosterStep);
        if (target <= this.step) this.goToStep(target);
      });
    });
    this.dialog = dialog;
    return dialog;
  },

  open(importType = "student", creationMode = "claim") {
    if (window.innerWidth < 900) {
      AppDialogs.alert("CSV imports are desktop-only. Open VIC Systems on a wider desktop window.", {
        title: "Desktop required"
      });
      return;
    }
    this.importType = importType === "teacher" ? "teacher" : "student";
    this.creationMode = creationMode === "direct" ? "direct" : "claim";
    this.step = 1;
    this.filename = "";
    this.csv = "";
    this.headers = [];
    this.columnMap = {};
    this.preview = null;
    this.previewResult = null;
    const dialog = this.createDialog();
    dialog.querySelector("#roster-import-title").textContent = this.creationMode === "direct"
      ? `Create ${this.importType} accounts from CSV`
      : this.importType === "teacher" ? "Import teacher invitations" : "Import student roster";
    this.goToStep(1);
    dialog.showModal();
  },

  setStatus(message, isError = false) {
    const status = this.dialog?.querySelector("[data-roster-status]");
    if (!status) return;
    status.textContent = message || "";
    status.classList.toggle("is-error", isError);
  },

  getCanonicalHeaders() {
    if (this.creationMode === "direct") {
      return this.importType === "teacher"
        ? [["full_name", "Full name"], ["email", "Email"]]
        : [["full_name", "Full name"], ["email", "Email"], ["student_id", "Student ID (optional)"]];
    }
    if (this.importType === "teacher") {
      return [
        ["full_name", "Full name"],
        ["email", "Email"]
      ];
    }
    return [
      ["full_name", "Full name"],
      ["email", "Email"],
      ["student_id", "Student ID"],
      ["form", "Form"],
      ["stream", "Stream"],
      ["subjects", "Subjects"],
      ["class_code", "Class code"],
      ["phone", "Phone"],
      ["preferred_name", "Preferred name"]
    ];
  },

  normalizeHeader(header) {
    return String(header || "")
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
  },

  parseHeaders(csv) {
    const firstLine = String(csv || "").split(/\r?\n/)[0] || "";
    if (!firstLine) return [];
    const values = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < firstLine.length; index += 1) {
      const character = firstLine[index];
      if (character === "\"") {
        if (quoted && firstLine[index + 1] === "\"") {
          value += "\"";
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (character === "," && !quoted) {
        values.push(value);
        value = "";
      } else {
        value += character;
      }
    }
    values.push(value);
    return values.map((header) => String(header).trim()).filter(Boolean);
  },

  goToStep(step) {
    this.step = step;
    this.dialog.querySelectorAll("[data-roster-step]").forEach((button) => {
      const buttonStep = Number(button.dataset.rosterStep);
      button.classList.toggle("active", buttonStep === step);
      button.classList.toggle("complete", buttonStep < step);
    });
    const back = this.dialog.querySelector("[data-roster-back]");
    const next = this.dialog.querySelector("[data-roster-next]");
    back.hidden = step === 1 || step === 5;
    next.hidden = step === 5;
    next.textContent = step === 4
      ? this.creationMode === "direct"
        ? "Create accounts"
        : (this.importType === "teacher" ? "Create teacher invitations" : "Import roster")
      : "Next";
    this.setStatus("");

    if (step === 1) this.renderUpload();
    if (step === 2) this.renderColumnMapping();
    if (step === 3) this.renderPreview();
    if (step === 4) this.renderConfirm();
    if (step === 5) this.renderSuccess();
  },

  renderUpload() {
    const body = this.dialog.querySelector("[data-roster-body]");
    const isTeacher = this.importType === "teacher";
    const direct = this.creationMode === "direct";
    body.innerHTML = `
      <section class="roster-import-page">
        <div class="roster-import-heading">
          <div><div class="section-eyebrow">STEP 1</div><h3>${direct
            ? `Upload ${isTeacher ? "teacher" : "student"} accounts CSV`
            : isTeacher ? "Upload teacher CSV" : "Upload roster CSV"}</h3></div>
          <span class="roster-import-required">Desktop upload</span>
        </div>
        <label class="roster-import-drop">
          <input type="file" accept=".csv,text/csv" data-roster-file>
          <strong>Choose CSV file</strong>
          <span>Maximum 2 MB · comma-separated values${direct ? " · up to 1,000 accounts, created immediately" : ""}</span>
        </label>
        ${this.filename ? `<p class="roster-import-file">Selected: <strong>${this.escapeHtml(this.filename)}</strong></p>` : ""}
      </section>
    `;
    body.querySelector("[data-roster-file]").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        this.setStatus("CSV files must be 2 MB or smaller.", true);
        return;
      }
      this.filename = file.name;
      this.csv = await file.text();
      this.headers = this.parseHeaders(this.csv);
      this.columnMap = {};
      body.querySelector(".roster-import-file")?.remove();
      const fileLabel = body.querySelector(".roster-import-file");
      if (!fileLabel) body.querySelector(".roster-import-page").insertAdjacentHTML("beforeend", `<p class="roster-import-file">Selected: <strong>${this.escapeHtml(this.filename)}</strong></p>`);
      this.setStatus(`${this.headers.length} columns detected.`);
    });
  },

  renderColumnMapping() {
    const body = this.dialog.querySelector("[data-roster-body]");
    const canonical = this.getCanonicalHeaders();
    const options = ['<option value="">Not mapped</option>', ...this.headers.map((header) =>
      `<option value="${this.escapeHtml(header)}">${this.escapeHtml(header)}</option>`
    )].join("");
    body.innerHTML = `
      <section class="roster-import-page">
        <div class="roster-import-heading">
          <div><div class="section-eyebrow">STEP 2</div><h3>Map CSV columns</h3></div>
        </div>
        <p class="roster-import-warning" role="status" data-roster-email-map-warning ${this.columnMap.email ? "hidden" : ""}>
          No Email column is mapped. You can continue to preview, but rows without a valid email address will be rejected and cannot receive invitations.
        </p>
        <div class="roster-import-mapping">
          ${canonical.map(([key, label]) => `
            <label>
              <span>${this.escapeHtml(label)}</span>
              <select data-roster-map="${key}">
                ${options}
              </select>
            </label>
          `).join("")}
        </div>
      </section>
    `;
    canonical.forEach(([key, label]) => {
      const select = body.querySelector(`[data-roster-map="${key}"]`);
      const normalizedLabel = this.normalizeHeader(label);
      const exact = this.headers.find((header) => this.normalizeHeader(header) === normalizedLabel);
      if (exact) {
        select.value = exact;
        this.columnMap[key] = this.normalizeHeader(exact);
      }
      select.addEventListener("change", () => {
        if (select.value) this.columnMap[key] = this.normalizeHeader(select.value);
        else delete this.columnMap[key];
        if (key === "email") {
          const warning = body.querySelector("[data-roster-email-map-warning]");
          if (warning) warning.hidden = Boolean(select.value);
        }
      });
    });
  },

  async next() {
    if (this.step === 1) {
      if (!this.csv) {
        this.setStatus("Choose a CSV file first.", true);
        return;
      }
      this.goToStep(2);
      return;
    }
    if (this.step === 2) {
      if (!this.columnMap.full_name) {
        this.setStatus("Map Full name before continuing.", true);
        return;
      }
      await this.loadPreview();
      return;
    }
    if (this.step === 3) {
      const unresolvedClass = (this.preview?.rows || []).find((row) =>
        !row.classAssignmentReviewed
      );
      if (unresolvedClass) {
        this.setStatus(`Choose a class assignment or leave row ${unresolvedClass.rowNumber} unassigned.`, true);
        return;
      }
      this.goToStep(4);
      return;
    }
    if (this.step === 4) await this.confirmImport();
  },

  async loadPreview() {
    const next = this.dialog.querySelector("[data-roster-next]");
    next.disabled = true;
    this.setStatus("Validating roster...");
    try {
      this.preview = await this.request("preview", {
        csv: this.csv,
        filename: this.filename,
        columnMap: this.columnMap
      });
      this.goToStep(3);
    } catch (error) {
      this.setStatus(error.message, true);
    } finally {
      next.disabled = false;
    }
  },

  renderPreview() {
    const body = this.dialog.querySelector("[data-roster-body]");
    const rows = this.preview?.rows || [];
    const isTeacher = this.importType === "teacher";
    const direct = this.creationMode === "direct";
    body.innerHTML = `
      <section class="roster-import-page">
        <div class="roster-import-heading">
          <div><div class="section-eyebrow">STEP 3</div><h3>${direct ? "Preview accounts to create" : "Preview and resolve rows"}</h3></div>
          <div class="roster-import-summary">
            <span>${this.preview.summary.accepted} accepted</span>
            <span>${this.preview.summary.duplicates} duplicates</span>
            <span>${this.preview.summary.rejected} rejected</span>
          </div>
        </div>
        <div class="roster-import-table-wrap">
          <table class="roster-import-table">
            <thead><tr><th>Row</th><th>Name</th><th>Email</th>${direct && !isTeacher
              ? "<th>Student ID</th>"
              : !direct && !isTeacher ? "<th>Form</th><th>Stream</th><th>Subjects</th><th>Class assignment</th>" : ""}<th>Status</th><th>Duplicate</th></tr></thead>
            <tbody>
              ${rows.map((row, index) => `
                <tr data-roster-row="${index}">
                  <td>${row.rowNumber}</td>
                  <td><input data-roster-field="full_name" value="${this.escapeHtml(row.normalized.full_name)}"></td>
                  <td><input data-roster-field="email" value="${this.escapeHtml(row.normalized.email)}"></td>
                  ${direct && !isTeacher
                    ? `<td><input data-roster-field="student_id" value="${this.escapeHtml(row.normalized.student_id || "")}" aria-label="Optional student ID"></td>`
                    : !direct && !isTeacher ? `<td><input data-roster-field="form" value="${this.escapeHtml(row.normalized.form)}"></td>
                  <td><input data-roster-field="stream" value="${this.escapeHtml(row.normalized.stream)}"></td>
                  <td><input data-roster-field="subjects" value="${this.escapeHtml(row.normalized.subjects.join(", "))}"></td>
                  <td><select data-roster-class="${index}">
                    ${row.classAssignmentReviewed
                      ? '<option value="">Leave unassigned</option>'
                      : `<option value="__review__" selected>Review class code: ${this.escapeHtml(row.normalized.class_code)}</option><option value="">Leave unassigned</option>`}
                    ${(this.preview.classOptions || []).map((classOption) =>
                      `<option value="${this.escapeHtml(classOption.id)}" ${String(row.normalized.class_id || "") === String(classOption.id) ? "selected" : ""}>${this.escapeHtml(classOption.label)}</option>`
                    ).join("")}
                  </select></td>` : ""}
                  <td data-roster-status>${this.renderRowStatus(row)}</td>
                  <td>
                    ${row.alreadyActiveTeacher
                      ? '<span class="roster-import-ready">Already an active teacher</span>'
                      : row.duplicate
                      ? direct
                        ? '<span class="roster-import-warning">Account already exists; skipped</span>'
                        : `<select data-roster-duplicate><option value="skip">Skip</option><option value="replace">${isTeacher ? "Create teacher invitation" : "Generate replacement claim"}</option></select>`
                      : "—"}
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
    body.querySelectorAll("[data-roster-row]").forEach((tr) => {
      const index = Number(tr.dataset.rosterRow);
      tr.querySelector("[data-roster-class]")?.addEventListener("change", (event) => {
        rows[index].normalized.class_id = event.target.value || null;
        rows[index].classAssignmentReviewed = event.target.value !== "__review__";
      });
      tr.querySelectorAll("[data-roster-field]").forEach((input) => {
        input.addEventListener("input", () => {
          const key = input.dataset.rosterField;
          if (key === "subjects") rows[index].normalized.subjects = input.value.split(",").map((value) => value.trim()).filter(Boolean);
          else rows[index].normalized[key] = input.value.trim();
          if (key === "email") {
            rows[index].duplicate = null;
            rows[index].alreadyActiveTeacher = false;
            if (tr.lastElementChild) tr.lastElementChild.textContent = "—";
          }
          const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rows[index].normalized.email);
          rows[index].errors = [];
          if (!rows[index].normalized.full_name) rows[index].errors.push("Full name is required.");
          if (!emailValid) rows[index].errors.push("A valid email is required.");
          if (direct && rows[index].normalized.full_name.length > 120) {
            rows[index].errors.push("Full name must be 120 characters or fewer.");
          }
          if (direct && rows[index].normalized.email.length > 254) {
            rows[index].errors.push("Email must be 254 characters or fewer.");
          }
          if (direct && !isTeacher && String(rows[index].normalized.student_id || "").length > 64) {
            rows[index].errors.push("Student ID must be 64 characters or fewer.");
          }
              const missingEmailWarning = direct
                ? "Email is missing; this row cannot receive an account setup code."
                : "Email is missing; this row cannot receive an invitation.";
          rows[index].warnings = (rows[index].warnings || []).filter((warning) => warning !== missingEmailWarning);
          if (!rows[index].normalized.email) rows[index].warnings.push(missingEmailWarning);
          rows[index].status = rows[index].errors.length ? "rejected" : rows[index].duplicate ? "duplicate" : "accepted";
          const statusCell = tr.querySelector("[data-roster-status]");
          if (statusCell) statusCell.innerHTML = this.renderRowStatus(rows[index]);
        });
      });
    });
  },

  renderConfirm() {
    const body = this.dialog.querySelector("[data-roster-body]");
    const rows = this.preview?.rows || [];
    const accepted = rows.filter((row) => row.status === "accepted").length;
    const duplicates = rows.filter((row) => row.status === "duplicate").length;
    const rejected = rows.filter((row) => row.status === "rejected").length;
    const direct = this.creationMode === "direct";
    body.innerHTML = `
      <section class="roster-import-page roster-import-confirm">
        <div><div class="section-eyebrow">STEP 4</div><h3>Confirm import</h3></div>
        <p>${direct
          ? "Accounts and school roles are created immediately. A one-time code is emailed so each person can set their first password. Students without a school-provided ID receive a friendly VIC ID."
          : this.importType === "teacher"
            ? "Teacher codes are one-time, high-entropy invitations. A teacher is not assigned to a class until claiming the invitation and activating their account."
            : "Review the resolved form, stream, subject, and class assignments. Students are enrolled in the selected class when they claim their invitation."}</p>
        <div class="roster-import-confirm-grid">
          <article><strong>${accepted}</strong><span>${direct ? "Accounts created now" : this.importType === "teacher" ? "Teacher invitations" : "Accounts to claim"}</span></article>
          <article><strong>${duplicates}</strong><span>Duplicate decisions</span></article>
          <article><strong>${rejected}</strong><span>Rows skipped</span></article>
        </div>
      </section>
    `;
  },

  async confirmImport() {
    const next = this.dialog.querySelector("[data-roster-next]");
    next.disabled = true;
    this.setStatus(this.creationMode === "direct"
      ? "Preparing direct account creation..."
      : this.importType === "teacher" ? "Preparing teacher invitations..." : "Preparing roster import...");
    const rows = (this.preview?.rows || []).map((row, index) => {
      const tr = this.dialog.querySelector(`[data-roster-row="${index}"]`);
      return {
        ...row,
        duplicateDecision: tr?.querySelector("[data-roster-duplicate]")?.value || "skip"
      };
    });
    const startedAt = Date.now();
    let timer = null;
    try {
      const started = await this.request("start", {
        filename: this.filename,
        totalCount: rows.length,
        duplicateCount: rows.filter((row) => row.status === "duplicate").length
      });
      const importRequest = this.request("confirm", {
        importId: started.importId,
        filename: this.filename,
        rows
      });
      this.openProgressDialog(started.importId);
      if (this.dialog.open) this.dialog.close();
      let progressRequestPending = false;
      timer = window.setInterval(async () => {
        if (progressRequestPending) return;
        progressRequestPending = true;
        try {
          const progress = await this.request("progress", { importId: started.importId });
          if (this.previewResult || !this.progressDialog?.open) return;
          this.updateProgressDialog({
            ...progress.progress,
            elapsedMs: Date.now() - startedAt
          });
        } catch (error) {
          const progressStatus = this.progressDialog?.querySelector("[data-roster-progress-status]");
          if (progressStatus) progressStatus.textContent = `Progress refresh failed: ${error.message}`;
        } finally {
          progressRequestPending = false;
        }
      }, 1000);
      const result = await importRequest;
      window.clearInterval(timer);
      timer = null;
      this.previewResult = result;
      this.updateProgressDialog({
        complete: true,
        elapsedMs: Date.now() - startedAt,
        summary: result.summary,
        claims: result.claims || [],
        emailDelivery: result.emailDelivery || null,
        failures: result.failures || []
      });
      window.setTimeout(() => this.progressDialog?.close(), result.failures?.length ? 15000 : 8000);
    } catch (error) {
      if (timer) window.clearInterval(timer);
      if (this.progressDialog?.open) {
        const status = this.progressDialog.querySelector("[data-roster-progress-status]");
        const closeButton = this.progressDialog.querySelector("[data-roster-progress-close]");
        if (status) status.textContent = `Import failed: ${error.message}`;
        if (closeButton) closeButton.hidden = false;
      } else {
        this.goToStep(4);
        this.setStatus(error.message, true);
      }
    } finally {
      next.disabled = false;
    }
  },

  openProgressDialog(importId) {
    if (!this.progressDialog) {
      const dialog = document.createElement("dialog");
      dialog.id = "roster-import-progress-dialog";
      dialog.className = "roster-import-progress-dialog";
      dialog.innerHTML = `
        <div class="roster-progress-shell">
          <div class="roster-progress-heading">
            <div>
              <div class="section-eyebrow">CSV IMPORT</div>
              <h2 data-roster-progress-title>Importing student roster</h2>
            </div>
            <span data-roster-progress-percent>0%</span>
          </div>
          <div class="roster-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <span data-roster-progress-bar></span>
          </div>
          <div class="roster-progress-grid">
            <article><strong data-roster-progress-rows>0</strong><span>Rows processed</span></article>
            <article><strong data-roster-progress-accounts>0</strong><span data-roster-progress-account-label>Accounts/claims created</span></article>
            <article><strong data-roster-progress-claims>0</strong><span>Claim codes created</span></article>
            <article><strong data-roster-progress-rejected>0</strong><span>Rejected/duplicates</span></article>
            <article><strong data-roster-progress-elapsed>0:00</strong><span>Elapsed time</span></article>
          </div>
          <div class="roster-progress-codes" data-roster-progress-codes hidden></div>
          <p class="roster-progress-status" data-roster-progress-status>Preparing import...</p>
          <button type="button" class="app-secondary-button" data-roster-progress-close hidden>${UI.actionIcon("close")}Close</button>
        </div>
      `;
      document.body.appendChild(dialog);
      this.progressDialog = dialog;
      dialog.querySelector("[data-roster-progress-close]").addEventListener("click", () => dialog.close());
    }
    this.progressDialog.querySelector("[data-roster-progress-title]").textContent = this.importType === "teacher"
      ? this.creationMode === "direct" ? "Creating teacher accounts" : "Creating teacher invitations"
      : this.creationMode === "direct" ? "Creating student accounts" : "Importing student roster";
    this.progressDialog.dataset.importId = importId;
    this.progressDialog.showModal();
    this.updateProgressDialog({
      total: this.preview?.rows?.length || 0,
      summary: { processed: 0 }
    });
  },

  updateProgressDialog(update = {}) {
    if (!this.progressDialog) return;
    const dialog = this.progressDialog;
    const total = update.total || this.preview?.rows?.length || 0;
    const summary = update.summary || {};
    const processed = Number(summary.processed ?? update.processed ?? (update.complete ? total : 0));
    const accepted = Number(summary.accepted || 0);
    const claimCount = Number(summary.claimsCreated || 0);
    const rejected = Number(summary.rejected || 0);
    const percentage = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : (update.complete ? 100 : 5);
    const elapsedSeconds = Math.max(0, Math.floor(Number(update.elapsedMs || 0) / 1000));
    const minutes = Math.floor(elapsedSeconds / 60);
    const seconds = String(elapsedSeconds % 60).padStart(2, "0");

    dialog.querySelector("[data-roster-progress-percent]").textContent = `${percentage}%`;
    dialog.querySelector("[data-roster-progress-bar]").style.width = `${percentage}%`;
    dialog.querySelector("[role='progressbar']").setAttribute("aria-valuenow", String(percentage));
    dialog.querySelector("[data-roster-progress-rows]").textContent = String(processed);
    dialog.querySelector("[data-roster-progress-accounts]").textContent = String(accepted);
    dialog.querySelector("[data-roster-progress-account-label]").textContent = this.creationMode === "direct"
      ? "Accounts created"
      : this.importType === "teacher" ? "Invitations created" : "Accounts/claims created";
    dialog.querySelector("[data-roster-progress-claims]").textContent = String(claimCount);
    dialog.querySelector("[data-roster-progress-rejected]").textContent = String(rejected);
    dialog.querySelector("[data-roster-progress-elapsed]").textContent = `${minutes}:${seconds}`;
    let progressMessage = update.complete
      ? rejected ? `Import complete with ${rejected} row${rejected === 1 ? "" : "s"} skipped or failed.` : "Import complete."
      : this.creationMode === "direct"
        ? "Creating accounts and first-access codes..."
        : (this.importType === "teacher" ? "Preparing secure teacher invitations..." : "Creating accounts and claim codes...");
    if (update.complete && update.emailDelivery) {
      const delivery = update.emailDelivery;
      if (delivery.status === "queued") {
        progressMessage += ` ${delivery.queued} invitation email${delivery.queued === 1 ? "" : "s"} queued.`;
      } else if (delivery.status === "suppressed") {
        progressMessage += ` ${delivery.suppressed} email${delivery.suppressed === 1 ? "" : "s"} suppressed by the staging allowlist or disabled email mode.`;
      } else if (delivery.status === "queue_failed") {
        progressMessage += ` ${delivery.message || "Invitation emails could not be queued."}`;
      } else if (delivery.status === "not_configured") {
        progressMessage += " Email delivery is not configured.";
      }
    }
    dialog.querySelector("[data-roster-progress-status]").textContent = progressMessage;

    let exportButton = dialog.querySelector("[data-roster-progress-download]");
    let errorButton = dialog.querySelector("[data-roster-progress-errors]");
    if (update.complete && update.failures?.length) {
      if (!errorButton) {
        errorButton = document.createElement("button");
        errorButton.type = "button";
        errorButton.className = "app-secondary-button";
        errorButton.dataset.rosterProgressErrors = "true";
        errorButton.textContent = "Download row error report";
        dialog.querySelector(".roster-progress-shell").appendChild(errorButton);
      }
      errorButton.onclick = () => {
        const csv = [
          "row_number,email,errors",
          ...update.failures.map((failure) => [
            failure.rowNumber,
            failure.email,
            (failure.errors || []).join("; ")
          ].map((value) => `"${String(value || "").replace(/"/g, '""')}"`).join(","))
        ].join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "roster_import_errors.csv";
        link.click();
        URL.revokeObjectURL(url);
      };
    } else if (errorButton) {
      errorButton.remove();
    }
    if (update.complete) {
      const codeContainer = dialog.querySelector("[data-roster-progress-codes]");
      const claims = update.claims || [];
      if (codeContainer) {
        codeContainer.hidden = claims.length === 0;
        codeContainer.innerHTML = claims.length
          ? `<strong>Claim codes</strong><div>${claims.map((claim) =>
              `<span><b>${this.escapeHtml(claim.fullName)}</b> · ${this.escapeHtml(claim.email)} · <code>${this.escapeHtml(claim.code)}</code></span>`
            ).join("")}</div>`
          : "";
      }
      if (!exportButton) {
        exportButton = document.createElement("button");
        exportButton.type = "button";
        exportButton.className = "app-primary-button";
        exportButton.dataset.rosterProgressDownload = "true";
        exportButton.textContent = "Download claim codes";
        dialog.querySelector(".roster-progress-shell").appendChild(exportButton);
      }
      exportButton.onclick = () => {
        const claims = update.claims || [];
        const csv = [
          "full_name,email,claim_code,expires_at",
          ...claims.map((claim) =>
            [
              claim.fullName,
              claim.email,
              claim.code,
              claim.expiresAt
            ].map((value) => `"${String(value || "").replace(/"/g, '""')}"`).join(",")
          )
        ].join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = this.importType === "teacher" ? "teacher_claim_codes.csv" : "roster_claim_codes.csv";
        link.click();
        URL.revokeObjectURL(url);
      };
    } else if (exportButton) {
      exportButton.remove();
    }
  },

  renderSuccess() {
    const body = this.dialog.querySelector("[data-roster-body]");
    const result = this.previewResult || {};
    const claims = result.claims || [];
    body.innerHTML = `
      <section class="roster-import-page">
        <div class="roster-import-success">
          <span class="roster-import-success-icon">✓</span>
          <div><div class="section-eyebrow">STEP 5</div><h3>${this.creationMode === "direct"
            ? `${this.importType === "teacher" ? "Teacher" : "Student"} accounts created`
            : this.importType === "teacher" ? "Teacher invitations ready" : "Roster import complete"}</h3></div>
        </div>
        <div class="roster-import-confirm-grid">
          <article><strong>${result.summary?.accepted || 0}</strong><span>Accepted</span></article>
          <article><strong>${result.summary?.rejected || 0}</strong><span>Rejected</span></article>
          <article><strong>${result.summary?.claimsCreated || 0}</strong><span>Claim codes</span></article>
        </div>
        ${claims.length ? `
          <div class="roster-import-table-wrap">
            <table class="roster-import-table">
              <thead><tr><th>Name</th><th>Email</th><th>Claim code</th><th>Expires</th></tr></thead>
              <tbody>${claims.map((claim) => `
                <tr>
                  <td>${this.escapeHtml(claim.fullName)}</td>
                  <td>${this.escapeHtml(claim.email)}</td>
                  <td><code>${this.escapeHtml(claim.code)}</code></td>
                  <td>${this.escapeHtml(new Date(claim.expiresAt).toLocaleDateString())}</td>
                </tr>
              `).join("")}</tbody>
            </table>
          </div>
        ` : ""}
      </section>
    `;
  },

  attachEntry(container, label = "CSV Roster Import", importType = "student") {
    if (!container) return;
    const existing = container.querySelector("[data-roster-import-entry]");
    if (existing) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "app-secondary-button";
    button.dataset.rosterImportEntry = "true";
    button.textContent = label;
    button.addEventListener("click", () => this.open(importType));
    container.appendChild(button);
  }
};
