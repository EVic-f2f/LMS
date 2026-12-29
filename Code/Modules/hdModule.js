/**
 * HD Module - Administrator dashboard for role management and account actions.
 */

const HD = {
  activeSection: "hd-users",
  sidebarCollapsed: false,
  drawerOpen: false,
  loadRequestId: 0,
  unverifiedLoadRequestId: 0,
  joinRequestsLoadRequestId: 0,

  async render() {
    const container = document.getElementById('hd-content');
    if (!container) return;

    const currentUser = Auth.getCurrentUser();
    if (!Auth.isSchoolAdministrator(currentUser)) {
      container.innerHTML = '<p style="color: #d64541;">Access denied. HD is available to school administrators only.</p>';
      return;
    }

    const requestId = ++this.loadRequestId;
    const reusablePanels = ["hd-unverified", "hd-join-requests"]
      .map((id) => container.querySelector(`#${id}`))
      .filter((panel) => panel?.dataset.loaded === "true");
    const keptExisting = UI.beginAsyncUpdate(
      container,
      '<p style="text-align: center; color: #999;">Loading admin dashboard...</p>',
      container.dataset.loaded === "true"
    );

    try {
      const users = await Auth.getUsers();
      if (!container.isConnected || requestId !== this.loadRequestId) return;
      container.innerHTML = this.buildDashboard(users, currentUser);
      reusablePanels.forEach((panel) => {
        const replacement = container.querySelector(`#${panel.id}`);
        if (replacement) {
          panel.hidden = panel.id !== this.activeSection;
          replacement.replaceWith(panel);
        }
      });
      this.attachActions(users, currentUser);
      this.loadJoinRequests(currentUser);
      this.loadUnverifiedAccounts(currentUser);
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.loadRequestId) return;
      console.error('Error loading HD dashboard:', error);
      UI.failAsyncUpdate(container, error.message || 'Failed to load admin dashboard. Please refresh.', {
        preserveExisting: keptExisting
      });
    }
  },

  schoolRoleLabel(role) {
    return {
      student: "Student",
      teacher: "Teacher",
      school_admin: "School Administrator",
      administrator: "Global Administrator"
    }[String(role || "").toLowerCase()] || "No school access";
  },

  buildDashboard(users, currentUser) {
    const globalAdmin = currentUser.status === "Administrator";
    const canManageSchoolRoles = Auth.isSchoolAdministrator(currentUser);
    const students = users.filter((user) => user.school_role === "student").length;
    const teachers = users.filter((user) => user.school_role === "teacher").length;
    const onlineUsers = users.filter((user) => this.isOnline(user.lastSignedIn)).length;
    const rows = users.map(user => {
      const online = this.isOnline(user.lastSignedIn);
      const schoolRoles = [
        { value: "student", label: "Student" },
        { value: "teacher", label: "Teacher" },
        { value: "school_admin", label: "School Administrator" },
        { value: "none", label: "No school access" }
      ];
      const roleOptions = schoolRoles.map(({ value, label }) => `
        <option value="${value}" ${value === user.school_role ? 'selected' : ''}>${label}</option>
      `).join('');
      const email = this.escapeHtml(user.email);
      const userId = this.escapeHtml(user.id);
      const hasPlatformRole = user.status === "Administrator" || user.school_role === "administrator";
      const roleControl = hasPlatformRole
        ? '<span class="hd-access-badge">Global administrator</span>'
        : `<select class="hd-role-select" data-user-id="${userId}" data-email="${email}" ${user.email === currentUser.email || !canManageSchoolRoles ? 'disabled' : ''}>${roleOptions}</select>`;

      return `
        <tr data-email="${email}" data-role="${this.escapeHtml(user.school_role || 'none')}">
          <td><span class="hd-user-name">${this.escapeHtml(user.name || "Unnamed user")}</span></td>
          <td>${email}</td>
          <td>${roleControl}</td>
          <td>${this.escapeHtml(this.formatLastSignedIn(user.lastSignedIn))}</td>
          <td><span class="hd-presence ${online ? 'is-online' : ''}"><i></i>${online ? 'Recently active' : 'Not recently active'}</span></td>
          <td>
            <button class="hd-delete-button app-icon-button" data-email="${email}" aria-label="Remove ${this.escapeHtml(user.name || user.email)}" title="Remove account" ${user.email === currentUser.email || !globalAdmin ? 'disabled' : ''}>${UI.actionIcon("trash")}</button>
          </td>
        </tr>
      `;
    }).join('');

    return `
      <div class="hd-page">
        <section class="hd-welcome-card">
          <div>
            <div class="section-eyebrow">SCHOOL WORKSPACE</div>
            <h2>Administration</h2>
            <p>Manage the people and requests connected to your school. <a class="docs-inline-link" href="/Docs/doc.html#administration" target="_blank" rel="noopener" aria-label="Administration guide" title="Administration guide"><span class="icon-mask icon-info" aria-hidden="true"></span></a></p>
          </div>
          <span class="hd-access-badge">${this.escapeHtml(this.schoolRoleLabel(currentUser.school_role || (globalAdmin ? "administrator" : "")))}</span>
        </section>
        <button type="button" class="class-workspace-mobile-toggle hd-mobile-toggle" aria-expanded="${this.drawerOpen}" aria-controls="hd-context-sidebar" onclick="HD.toggleDrawer()">
          <span class="icon-mask icon-admin" aria-hidden="true"></span>Administration sections
        </button>
        <div class="class-workspace-sidebar-backdrop hd-sidebar-backdrop${this.drawerOpen ? " is-open" : ""}" aria-hidden="true" onclick="HD.setDrawerOpen(false)"></div>
        <section class="hd-overview-grid" aria-label="Account overview">
          <article class="hd-overview-card"><span class="hd-overview-label">PEOPLE IN VIEW</span><strong>${users.length}</strong><small>Accounts available to you</small></article>
          <article class="hd-overview-card"><span class="hd-overview-label">STUDENTS</span><strong>${students}</strong><small>Student accounts</small></article>
          <article class="hd-overview-card"><span class="hd-overview-label">TEACHERS</span><strong>${teachers}</strong><small>Teacher accounts</small></article>
          <article class="hd-overview-card"><span class="hd-overview-label">RECENTLY ACTIVE</span><strong>${onlineUsers}</strong><small>Signed in within 10 minutes</small></article>
        </section>
        <div class="hd-workspace">
          <aside class="class-workspace-sidebar hd-context-sidebar${this.sidebarCollapsed ? " is-collapsed" : ""}${this.drawerOpen ? " is-open" : ""}" id="hd-context-sidebar" aria-label="Administration sections">
            <div class="class-workspace-sidebar-header">
              <div class="class-workspace-sidebar-title">
                <div class="section-eyebrow">SCHOOL WORKSPACE</div>
                <h2>Administration sections</h2>
              </div>
              <button type="button" class="class-workspace-sidebar-toggle hd-sidebar-toggle" aria-label="${this.sidebarCollapsed ? "Expand" : "Collapse"} administration sections" title="${this.sidebarCollapsed ? "Expand" : "Collapse"} administration sections" aria-expanded="${!this.sidebarCollapsed}" aria-controls="hd-context-sidebar" onclick="HD.toggleSidebar()">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
              </button>
            </div>
            <nav class="class-workspace-nav hd-section-tabs" aria-label="Administration sections">
              <button type="button" class="hd-section-tab class-tab-btn class-workspace-nav-button${this.activeSection === "hd-users" ? " active" : ""}" data-section="hd-users" aria-label="Live Accounts" title="Live Accounts"${this.activeSection === "hd-users" ? ' aria-current="page"' : ""}>
                ${UI.workspaceIcon("live-accounts")}<span class="class-workspace-nav-label">Live Accounts</span><span>${users.length}</span>
              </button>
              <button type="button" class="hd-section-tab class-tab-btn class-workspace-nav-button${this.activeSection === "hd-unverified" ? " active" : ""}" data-section="hd-unverified" aria-label="Unverified Accounts" title="Unverified Accounts"${this.activeSection === "hd-unverified" ? ' aria-current="page"' : ""}>
                ${UI.workspaceIcon("unverified")}<span class="class-workspace-nav-label">Unverified Accounts</span><span id="hd-unverified-count">—</span>
              </button>
              <button type="button" class="hd-section-tab class-tab-btn class-workspace-nav-button${this.activeSection === "hd-join-requests" ? " active" : ""}" data-section="hd-join-requests" aria-label="Join requests" title="Join requests"${this.activeSection === "hd-join-requests" ? ' aria-current="page"' : ""}>
                ${UI.workspaceIcon("join-requests")}<span class="class-workspace-nav-label">Join requests</span><span id="hd-request-count">—</span>
              </button>
            </nav>
          </aside>
          <section class="hd-directory-card">
          <div id="hd-users" class="hd-section-panel"${this.activeSection === "hd-users" ? "" : " hidden"}>
            <div class="hd-directory-heading">
              <div><h3>People</h3><p>Accounts associated with your school workspace.</p></div>
              <div class="hd-directory-filters">
                <label class="hd-search"><span class="sr-only">Search users</span><input id="hd-user-search" type="search" placeholder="Search name or email"></label>
                <label class="hd-filter"><span class="sr-only">Filter by role in this school</span><select id="hd-role-filter"><option value="">All school roles</option>${[...new Set(users.map((user) => user.school_role).filter(Boolean))].sort().map((role) => `<option value="${this.escapeHtml(role)}">${this.escapeHtml(this.schoolRoleLabel(role))}</option>`).join('')}</select></label>
              </div>
            </div>
            <div class="hd-table-wrap">
              <table class="hd-users-table">
                <thead><tr><th>Name</th><th>Email</th><th>Role in this school</th><th>Last signed in</th><th>Activity</th><th>Action</th></tr></thead>
                <tbody>${rows || '<tr><td class="hd-empty-row" colspan="6">No user accounts found.</td></tr>'}</tbody>
              </table>
            </div>
            <p class="hd-directory-note">${globalAdmin ? "School role changes affect this workspace only. Other school memberships stay unchanged." : "You can view accounts in this school. Contact a global administrator to change school roles."}</p>
          </div>
          <div id="hd-unverified" class="hd-section-panel"${this.activeSection === "hd-unverified" ? "" : " hidden"}>
            <div class="hd-directory-heading"><div><h3>Unverified Accounts</h3><p>Imported students and teachers who have not claimed their school invitations.</p></div></div>
            <p class="hd-loading-state">Loading unverified accounts…</p>
          </div>
          <div id="hd-join-requests" class="hd-section-panel"${this.activeSection === "hd-join-requests" ? "" : " hidden"}>
            <div class="hd-directory-heading"><div><h3>Join requests</h3><p>Review requests from people asking to join your school.</p></div></div>
            <p class="hd-loading-state">Loading requests…</p>
          </div>
          </section>
        </div>
      </div>
    `;
  },

  setActiveSection(sectionId) {
    const container = document.getElementById("hd-content");
    const selectedPanel = container?.querySelector(`#${sectionId}`);
    const selectedButton = container?.querySelector(`.hd-section-tab[data-section="${sectionId}"]`);
    if (!selectedPanel || !selectedButton) {
      throw new RangeError(`Administration section is unavailable: ${sectionId}`);
    }

    this.activeSection = sectionId;
    container.querySelectorAll(".hd-section-panel").forEach((panel) => {
      panel.hidden = panel !== selectedPanel;
    });
    container.querySelectorAll(".hd-section-tab").forEach((button) => {
      const active = button === selectedButton;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    if (window.matchMedia("(max-width: 820px)").matches) this.setDrawerOpen(false);
  },

  toggleSidebar() {
    const sidebar = document.getElementById("hd-context-sidebar");
    const toggle = sidebar?.querySelector(".hd-sidebar-toggle");
    if (!sidebar || !toggle) return;
    if (window.matchMedia("(max-width: 820px)").matches) {
      this.setDrawerOpen(false);
      return;
    }

    this.sidebarCollapsed = !this.sidebarCollapsed;
    sidebar.classList.toggle("is-collapsed", this.sidebarCollapsed);
    document.body.classList.toggle("hd-context-sidebar-collapsed", this.sidebarCollapsed);
    const label = `${this.sidebarCollapsed ? "Expand" : "Collapse"} administration sections`;
    toggle.setAttribute("aria-expanded", String(!this.sidebarCollapsed));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  },

  toggleDrawer() {
    this.setDrawerOpen(!this.drawerOpen);
  },

  setDrawerOpen(open) {
    this.drawerOpen = Boolean(open);
    const sidebar = document.getElementById("hd-context-sidebar");
    const backdrop = document.querySelector(".hd-sidebar-backdrop");
    const trigger = document.querySelector(".hd-mobile-toggle");
    const sidebarToggle = sidebar?.querySelector(".hd-sidebar-toggle");
    sidebar?.classList.toggle("is-open", this.drawerOpen);
    backdrop?.classList.toggle("is-open", this.drawerOpen);
    trigger?.setAttribute("aria-expanded", String(this.drawerOpen));
    if (sidebarToggle && window.matchMedia("(max-width: 820px)").matches) {
      const label = `${this.drawerOpen ? "Close" : "Open"} administration sections`;
      sidebarToggle.setAttribute("aria-expanded", String(this.drawerOpen));
      sidebarToggle.setAttribute("aria-label", label);
      sidebarToggle.title = label;
    }
    document.body.classList.toggle("hd-context-sidebar-drawer-open", this.drawerOpen);
  },

  attachActions(users, currentUser) {
    const container = document.getElementById('hd-content');
    container?.querySelectorAll('.hd-section-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.setActiveSection(tab.dataset.section);
      });
    });

    const search = container?.querySelector('#hd-user-search');
    const roleFilter = container?.querySelector('#hd-role-filter');
    const filterUsers = () => this.filterUsers(search?.value || '', roleFilter?.value || '');
    search?.addEventListener('input', filterUsers);
    roleFilter?.addEventListener('change', filterUsers);

    const selects = container?.querySelectorAll('.hd-role-select') || [];
    selects.forEach(select => {
      select.addEventListener('change', async (event) => {
        const email = event.target.dataset.email;
        const userId = event.target.dataset.userId;
        const role = event.target.value;
        await this.changeRole(userId, email, role, currentUser);
      });
    });

    const buttons = container?.querySelectorAll('.hd-delete-button') || [];
    buttons.forEach(button => {
      button.addEventListener('click', async (event) => {
        const email = event.target.dataset.email;
        await this.deleteUser(email, currentUser);
      });
    });
  },

  async loadUnverifiedAccounts(currentUser) {
    const container = document.getElementById('hd-unverified');
    const countElement = document.getElementById('hd-unverified-count');
    if (!container) return;
    const requestId = ++this.unverifiedLoadRequestId;
    const keptExisting = container.dataset.loaded === "true";
    if (keptExisting) UI.beginAsyncUpdate(container, "", true);
    else container.setAttribute("aria-busy", "true");

    try {
      const token = localStorage.getItem(Auth.SESSION_KEY);
      const response = await fetch('/api/schools/roster-import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          action: 'claims',
          schoolId: App.currentSchoolId || currentUser.school_id
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to load unverified accounts.');
      }
      if (!container.isConnected || requestId !== this.unverifiedLoadRequestId) return;
      const now = Date.now();
      const claims = (result.claims || []).filter((claim) =>
        !claim.used_at && new Date(claim.expires_at).getTime() > now
      );
      if (countElement) countElement.textContent = String(claims.length);

      if (!claims.length) {
        container.innerHTML = `
          <div class="hd-empty-state">
            <h3>All imported accounts are verified</h3>
            <p>There are no unused, unexpired account invitations.</p>
          </div>`;
        container.dataset.loaded = "true";
        UI.finishAsyncUpdate(container);
        return;
      }

      container.innerHTML = `
        <div class="hd-directory-heading">
          <div><h3>Unverified Accounts</h3><p>Imported students and teachers awaiting claim-code verification.</p></div>
          <label class="hd-search"><span class="sr-only">Search unverified accounts</span><input id="hd-unverified-search" type="search" placeholder="Search name or email"></label>
          <button type="button" class="app-secondary-button" data-export-unverified>${UI.actionIcon("download")}Download CSV</button>
        </div>
        <div class="hd-table-wrap">
          <table class="hd-users-table">
            <thead><tr><th>Name</th><th>Email</th><th>Account type</th><th>Student details</th><th>Claim code</th><th>Expires</th><th>Status</th></tr></thead>
            <tbody>${claims.map((claim) => `
              <tr>
                <td>${this.escapeHtml(claim.full_name || (claim.account_role === 'teacher' ? 'Unnamed teacher' : 'Unnamed student'))}</td>
                <td>${this.escapeHtml(claim.email || '')}</td>
                <td>${this.escapeHtml(claim.account_role === 'teacher' ? 'Teacher' : 'Student')}</td>
                <td>${this.escapeHtml(claim.account_role === 'teacher' ? '—' : claim.student_id || claim.form || claim.stream || '—')}</td>
                <td><code data-claim-code-hidden="true">••••••••••••••••</code><button type="button" class="app-secondary-button" data-reveal-claim="${this.escapeHtml(claim.id)}">Reveal</button></td>
                <td>${this.escapeHtml(new Date(claim.expires_at).toLocaleString())}</td>
                <td><span class="hd-presence"><i></i>Unverified</span></td>
              </tr>
            `).join('')}</tbody>
          </table>
        </div>`;
      container.querySelectorAll("[data-reveal-claim]").forEach((button) => {
        button.addEventListener("click", async () => {
          if (button.dataset.revealed === "true") {
            return;
          }
          const claimId = button.dataset.revealClaim;
          try {
            const token = localStorage.getItem(Auth.SESSION_KEY);
            const response = await fetch("/api/schools/roster-import", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {})
              },
              body: JSON.stringify({
                action: "claim-code",
                claimId,
                schoolId: App.currentSchoolId || currentUser.school_id
              })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.error || "Could not reveal claim code.");
            const codeElement = button.previousElementSibling;
            codeElement.textContent = result.claimCode;
            button.textContent = "Hide";
            button.dataset.revealed = "true";
            button.onclick = () => {
              codeElement.textContent = "••••••••••••••••";
              button.textContent = "Reveal";
              delete button.dataset.revealed;
            };
          } catch (error) {
            const message = /sign in|invalid sign-in|sign-in session|authenticate/i.test(error.message)
              ? "Your session could not be verified. Sign out, sign back in, and try Reveal again."
              : error.message;
            AppDialogs.alert(message, { title: "Could not reveal claim code", danger: true });
          }
        });
      });
      container.querySelector("[data-export-unverified]")?.addEventListener("click", () => {
        const csv = [
          "full_name,email,account_role,student_id,form,stream,expires_at",
          ...claims.map((claim) => [
            claim.full_name,
            claim.email,
            claim.account_role,
            claim.student_id,
            claim.form,
            claim.stream,
            claim.expires_at
          ].map((value) => `"${String(value || "").replace(/"/g, '""')}"`).join(","))
        ].join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "unverified_account_invitations.csv";
        link.click();
        URL.revokeObjectURL(url);
      });
      container.querySelector("#hd-unverified-search")?.addEventListener("input", (event) => {
        const term = String(event.target.value || "").trim().toLowerCase();
        container.querySelectorAll(".hd-users-table tbody tr").forEach((row) => {
          row.hidden = Boolean(term) && !row.textContent.toLowerCase().includes(term);
        });
      });
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.unverifiedLoadRequestId) return;
      if (countElement) countElement.textContent = '—';
      if (!keptExisting) container.querySelector(".hd-loading-state")?.remove();
      UI.failAsyncUpdate(container, error.message || 'Failed to load unverified accounts.', {
        preserveExisting: true
      });
    }
  },

  async loadJoinRequests(currentUser) {
    const container = document.getElementById('hd-join-requests');
    if (!container) return;
    const requestId = ++this.joinRequestsLoadRequestId;
    const keptExisting = container.dataset.loaded === "true";
    if (keptExisting) UI.beginAsyncUpdate(container, "", true);
    else container.setAttribute("aria-busy", "true");

    try {
      const token = localStorage.getItem(Auth.SESSION_KEY);
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      const schoolsResponse = await fetch(`/api/schools/for-user?email=${encodeURIComponent(currentUser.email)}`, {
        headers: authHeaders
      });
      const schoolsResult = await schoolsResponse.json();
      if (!schoolsResponse.ok || !schoolsResult.success) {
        throw new Error(schoolsResult.error || 'Failed to load your schools');
      }

      const schoolResults = await Promise.all((schoolsResult.schools || []).map(async (school) => {
        const response = await fetch(`/api/schools/join-requests?email=${encodeURIComponent(currentUser.email)}&schoolId=${encodeURIComponent(school.id)}`, {
          headers: authHeaders
        });
        const result = await response.json();
        if (response.status === 403) return [];
        if (!response.ok || !result.success) throw new Error(result.error || `Failed to load requests for ${school.name}`);
        return (result.requests || []).map((request) => ({ ...request, schoolId: school.id, schoolName: school.name }));
      }));
      if (!container.isConnected || requestId !== this.joinRequestsLoadRequestId) return;
      const requests = schoolResults.flat();
      const requestCount = document.getElementById('hd-request-count');
      if (requestCount) requestCount.textContent = String(requests.length);

      if (!requests.length) {
        container.innerHTML = '<div class="hd-empty-state"><span class="empty-state-icon icon-mask icon-admin" aria-hidden="true"></span><h3>You’re all caught up</h3><p>There are no pending join requests for your school.</p></div>';
        container.dataset.loaded = "true";
        UI.finishAsyncUpdate(container);
        return;
      }

      container.innerHTML = `
        <div class="hd-table-wrap">
          <table class="hd-users-table">
            <thead><tr><th>School</th><th>Name</th><th>Email</th><th>Requested</th><th>Review</th></tr></thead>
            <tbody>${requests.map((request) => `
              <tr>
                <td>${this.escapeHtml(request.schoolName)}</td>
                <td>${this.escapeHtml(request.name)}</td>
                <td>${this.escapeHtml(request.email)}</td>
                <td>${this.escapeHtml(request.requestedAt || '—')}</td>
                <td class="hd-request-actions"><button class="hd-join-accept" data-email="${this.escapeHtml(request.email)}" data-school-id="${this.escapeHtml(request.schoolId)}">Accept</button><button class="hd-join-reject" data-email="${this.escapeHtml(request.email)}" data-school-id="${this.escapeHtml(request.schoolId)}">Decline</button></td>
              </tr>`).join('')}</tbody>
          </table>
        </div>`;

      container.querySelectorAll('.hd-join-accept, .hd-join-reject').forEach((button) => {
        button.addEventListener('click', async () => {
          const decision = button.classList.contains('hd-join-accept') ? 'accept' : 'reject';
          try {
            const response = await fetch('/api/schools/join-requests/respond', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...authHeaders },
              body: JSON.stringify({ email: currentUser.email, schoolId: button.dataset.schoolId, requesterEmail: button.dataset.email, decision })
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.error || 'Failed to process request');
            await this.loadJoinRequests(currentUser);
          } catch (error) {
            container.insertAdjacentHTML('afterbegin', `<p style="color:#d64541;">${this.escapeHtml(error.message)}</p>`);
          }
        });
      });
      container.dataset.loaded = "true";
      UI.finishAsyncUpdate(container);
    } catch (error) {
      if (!container.isConnected || requestId !== this.joinRequestsLoadRequestId) return;
      if (!keptExisting) container.querySelector(".hd-loading-state")?.remove();
      UI.failAsyncUpdate(container, error.message || 'Failed to load join requests.', {
        preserveExisting: true
      });
    }
  },

  escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  },

  filterUsers(searchTerm, role) {
    const normalizedSearch = String(searchTerm).trim().toLowerCase();
    document.querySelectorAll('.hd-users-table tbody tr[data-email]').forEach((row) => {
      const matchesSearch = !normalizedSearch || row.textContent.toLowerCase().includes(normalizedSearch);
      const matchesRole = !role || row.dataset.role === role;
      row.hidden = !matchesSearch || !matchesRole;
    });
  },

  formatLastSignedIn(timestamp) {
    if (!timestamp) return 'Never';
    try {
      return new Date(timestamp).toLocaleString();
    } catch {
      return timestamp;
    }
  },

  isOnline(timestamp) {
    if (!timestamp) return false;
    try {
      const last = new Date(timestamp).getTime();
      return Date.now() - last <= 1000 * 60 * 10;
    } catch {
      return false;
    }
  },

  async changeRole(userId, email, role, currentUser) {
    if (!Auth.isSchoolAdministrator(currentUser)) {
      await AppDialogs.alert('School Administrator access is required to change school roles.');
      return;
    }

    try {
      const schoolId = App.currentSchoolId || currentUser.school_id;
      if (!schoolId) throw new Error("Open a school workspace before changing a school role.");
      await this.adminRequest('/api/admin/memberships/update', { userId, schoolId, role });
      await AppDialogs.alert(`School role for ${email} updated to ${this.schoolRoleLabel(role)}.`, { title: 'Role updated' });
      await this.render();
    } catch (error) {
      await AppDialogs.alert(error.message, { title: 'Could not update role', danger: true });
      await this.render();
    }
  },

  async deleteUser(email, currentUser) {
    if (currentUser.status !== "Administrator") {
      await AppDialogs.alert('Only Web Administrators may delete accounts.');
      return;
    }

    if (email === currentUser.email) {
      await AppDialogs.alert('You cannot delete your own administrator account from here.');
      return;
    }

    if (!await AppDialogs.confirm(`Delete account ${email}? This cannot be undone.`, {
      title: 'Delete user account',
      confirmText: 'Delete account',
      danger: true
    })) {
      return;
    }

    try {
      await this.adminRequest('/api/admin/users/delete', { email });
      await AppDialogs.alert(`Account ${email} has been deleted.`, { title: 'Account deleted' });
      await this.render();
    } catch (error) {
      await AppDialogs.alert(error.message, { title: 'Could not delete account', danger: true });
    }
  },

  async adminRequest(url, payload) {
    const token = localStorage.getItem(Auth.SESSION_KEY);
    if (!token) throw new Error('Sign in again to manage users.');
    const currentUser = Auth.getCurrentUser();
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(currentUser.school_id ? { 'X-School-Id': currentUser.school_id } : {})
      },
      body: JSON.stringify({
        ...payload,
        schoolId: (typeof App !== 'undefined' && App.currentSchoolId) || currentUser.school_id
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      throw new Error(result.error || 'The user action failed.');
    }
    return result;
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = HD;
}
