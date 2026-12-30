/**
 * UI Module - Handles all user interface interactions
 */

const UI = {
  selectedRow: null,
  selectedColumn: -1,
  currentTab: "Home",

  actionIcon(name) {
    const sources = {
      back: "back-svgrepo-com.svg",
      chevronDown: "chevron-down-svgrepo-com.svg",
      close: "close-svgrepo-com.svg",
      copy: "copy-svgrepo-com.svg",
      download: "download-svgrepo-com.svg",
      drag: "drag-handle-svgrepo-com.svg",
      edit: "edit-svgrepo-com.svg",
      filter: "filter-svgrepo-com.svg",
      pdf: "file-pdf-1754-svgrepo-com.svg",
      plus: "plus-svgrepo-com.svg",
      publish: "publish-document-svgrepo-com.svg",
      refresh: "refresh-svgrepo-com.svg",
      save: "save-svgrepo-com.svg",
      search: "search-svgrepo-com.svg",
      trash: "trash-svgrepo-com.svg",
      upload: "upload-svgrepo-com.svg"
    };
    const source = sources[name];
    if (!source) throw new Error(`Unknown action icon: ${name}`);
    return `<img class="app-action-icon" src="/Storage/Image_assets/${source}" alt="" aria-hidden="true">`;
  },

  workspaceIcon(name) {
    const sources = {
      "edit-school": "school-edit-svgrepo-com.svg",
      staff: "user-svgrepo-com.svg",
      academic: "graduation-svgrepo-com.svg",
      timetable: "calender-svgrepo-com.svg",
      imports: "csv-svgrepo-com.svg",
      "grade-weights": "balance-svgrepo-com.svg",
      api: "api-svgrepo-com.svg",
      "live-accounts": "users-svgrepo-com.svg",
      unverified: "user-question-svgrepo-com.svg",
      "join-requests": "user-plus-svgrepo-com.svg",
      grades: "bar-chart-svgrepo-com.svg",
      reports: "report-business-document-svgrepo-com.svg",
      attendance: "calendar-check-svgrepo-com.svg",
      resources: "folder-svgrepo-com.svg"
    };
    const source = sources[name];
    if (!source) throw new Error(`Unknown workspace icon: ${name}`);
    return `<span class="class-workspace-nav-icon icon-mask" style="--icon-source: url('/Storage/Image_assets/${source}')" aria-hidden="true"></span>`;
  },

  beginAsyncUpdate(container, loadingContent, preserveExisting = false) {
    if (!container) return false;
    const shouldPreserve = Boolean(preserveExisting);
    if (!shouldPreserve) container.innerHTML = loadingContent;
    container.setAttribute("aria-busy", "true");
    return shouldPreserve;
  },

  finishAsyncUpdate(container) {
    if (!container) return;
    container.removeAttribute("aria-busy");
    container.querySelectorAll(":scope > [data-async-update-status]").forEach((status) => status.remove());
  },

  failAsyncUpdate(container, message, { preserveExisting = false, className = "" } = {}) {
    if (!container) return;
    container.removeAttribute("aria-busy");
    if (!preserveExisting) container.replaceChildren();
    let status = preserveExisting
      ? container.querySelector(":scope > [data-async-update-status]")
      : null;
    if (!status) {
      status = document.createElement("p");
      status.dataset.asyncUpdateStatus = "";
      status.setAttribute("role", "status");
      container.appendChild(status);
    }
    status.className = className || "app-view-refresh-status";
    status.textContent = message;
  },

  openTab(evt, tabName) {
    const normalizedTabName = tabName === "Student" ? "Classes" : tabName;

    if (normalizedTabName === "Settings" && !Auth.isSchoolAdministrator(App.currentAccount)) {
      AppDialogs.alert("Only school administrators can access School Settings.");
      return;
    }

    if (normalizedTabName === "HD" && !Auth.isSchoolAdministrator()) {
      AppDialogs.alert("Only school administrators can access HD.");
      return;
    }

    const showClassSidebar = normalizedTabName === "ClassDetail";
    const showSettingsSidebar = normalizedTabName === "Settings";
    const showAdministrationSidebar = normalizedTabName === "HD";
    document.body.classList.toggle("class-detail-sidebar-open", showClassSidebar);
    document.body.classList.toggle("class-detail-sidebar-collapsed", showClassSidebar && typeof Classes !== "undefined" && Classes.classWorkspaceSidebarCollapsed);
    document.body.classList.toggle("settings-context-sidebar-open", showSettingsSidebar);
    document.body.classList.toggle("settings-context-sidebar-collapsed", showSettingsSidebar && typeof Settings !== "undefined" && Settings.settingsSidebarCollapsed);
    document.body.classList.toggle("hd-context-sidebar-open", showAdministrationSidebar);
    document.body.classList.toggle("hd-context-sidebar-collapsed", showAdministrationSidebar && typeof HD !== "undefined" && HD.sidebarCollapsed);
    document.body.classList.remove("class-context-sidebar-drawer-open", "settings-context-sidebar-drawer-open", "hd-context-sidebar-drawer-open");
    if (typeof Classes !== "undefined") Classes.classWorkspaceDrawerOpen = false;
    if (typeof Settings !== "undefined") Settings.settingsDrawerOpen = false;
    if (typeof HD !== "undefined") HD.drawerOpen = false;
    this.currentTab = normalizedTabName;

    const tabcontent = document.querySelectorAll(".tabcontent");
    tabcontent.forEach(tab => tab.style.display = "none");

    const tablinks = document.querySelectorAll(".tablinks");
    tablinks.forEach(link => link.classList.remove("active"));

    const targetTab = document.getElementById(normalizedTabName);
    if (targetTab) {
      targetTab.style.display = "block";
    }

    let activeButton = evt && evt.currentTarget ? evt.currentTarget : document.querySelector(`.tablinks[data-tab="${normalizedTabName}"]`);
    if (!activeButton && normalizedTabName === "ClassDetail") {
      activeButton = document.querySelector(`.tablinks[data-tab="Classes"]`);
    }
    if (activeButton) {
      activeButton.classList.add("active");
    }

    const titleLabel = document.getElementById("tab-title");
    if (titleLabel) {
      const titles = {
        Home: "Home",
        Classes: "Classes",
        ClassDetail: "Class Details",
        Student: "Student Grades",
        Account: "Account",
        Settings: "Settings",
        HD: "HD"
      };
      titleLabel.textContent = titles[tabName] || tabName;
    }

    // Render content for specific tabs
    if ((tabName === "Classes" || tabName === "Student") && typeof Classes !== "undefined") {
      setTimeout(() => Classes.render(), 100);
    }
    if (tabName === "HD" && typeof HD !== "undefined") {
      setTimeout(() => HD.render(), 100);
    }
  },

  showContextMenu(event, target) {
    event.preventDefault();
    const menu = document.getElementById("context-menu");
    const menuList = document.getElementById("context-menu-list");
    menuList.innerHTML = "";

    if (target.tagName === "TR" && target.closest("tbody")) {
      this.selectedRow = target;
      const li = document.createElement("li");
      li.textContent = "Delete Student";
      li.onclick = () => this.deleteRow();
      menuList.appendChild(li);
    } else if (target.tagName === "TH") {
      const thIndex = Array.from(target.parentNode.children).indexOf(target);
      this.selectedColumn = thIndex;

      const liOrder = document.createElement("li");
      liOrder.textContent = "Order";
      liOrder.onclick = () => this.sortColumn();
      menuList.appendChild(liOrder);

      if (thIndex > 0) {
        const liMax = document.createElement("li");
        liMax.textContent = "Set Max Score";
        liMax.onclick = () => this.setMaxScorePrompt();
        menuList.appendChild(liMax);
      }
    }

    menu.style.left = event.pageX + "px";
    menu.style.top = event.pageY + "px";
    menu.style.display = "block";
  },

  hideContextMenu() {
    const menu = document.getElementById("context-menu");
    menu.style.display = "none";
    this.selectedRow = null;
    this.selectedColumn = -1;
  },

  deleteRow() {
    if (this.selectedRow) {
      Table.deleteRow(this.selectedRow);
      this.hideContextMenu();
      App.save();
    }
  },

  sortColumn() {
    if (this.selectedColumn >= 0) {
      Table.sortByColumn(this.selectedColumn);
      this.hideContextMenu();
    }
  },

  async setMaxScorePrompt() {
    if (this.selectedColumn > 0) {
      const field = Table.gradeFields[this.selectedColumn - 1];
      await Validation.setMaxScore(this.selectedColumn, field);
    }
    this.hideContextMenu();
  },

  showSaveStatus(message, isSuccess) {
    const status = document.getElementById("save-status");
    status.replaceChildren();
    if (isSuccess) {
      const icon = document.createElement("span");
      icon.className = "icon-mask icon-admin save-status-icon";
      icon.setAttribute("aria-hidden", "true");
      status.append(icon, document.createTextNode(message));
    } else {
      status.textContent = message;
    }
    status.style.color = isSuccess ? "#2a7" : "#c00";
    status.style.display = "inline";
    setTimeout(() => {
      status.style.display = "none";
    }, 3000);
  }
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = UI;
}
