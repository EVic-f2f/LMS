(() => {
  const getCurrentUser = () => {
    try {
      return JSON.parse(localStorage.getItem('lmsCurrentUser') || 'null');
    } catch (error) {
      console.error('Could not read the signed-in account.', error);
      return null;
    }
  };

  const admin = getCurrentUser();
  const token = localStorage.getItem('lmsSessionToken');
  const status = document.getElementById('monitor-status');
  const identity = document.getElementById('admin-identity');
  const query = document.getElementById('monitor-search');
  const userQuery = document.getElementById('user-search');
  const schoolsBody = document.getElementById('school-results');
  const usersBody = document.getElementById('user-results');
  const userAccessEditor = document.getElementById('user-access-editor');
  const userMembershipList = document.getElementById('user-membership-list');
  const membershipSchool = document.getElementById('membership-school');
  const schoolSettingsNav = document.getElementById('school-settings-nav');
  const schoolThemeFields = document.getElementById('school-theme-fields');
  const vicThemeFields = document.getElementById('vic-theme-fields');
  const schoolRoleOptions = [
    { value: 'none', label: 'No school access' },
    { value: 'student', label: 'Student' },
    { value: 'teacher', label: 'Teacher' },
    { value: 'school_admin', label: 'School Administrator' }
  ];
  const vicRoleOptions = ['Student', 'Teacher', 'School Administrator', 'Administrator', 'Guest'];
  const schoolThemeKeys = ['primary', 'secondary', 'accent', 'success', 'warning', 'background', 'text'];
  const vicThemeKeys = ['primary', 'secondary', 'accent', 'background', 'surface', 'text'];
  let selectedSchool = null;
  let selectedUser = null;
  let availableSchools = [];

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('is-error', isError);
    status.classList.toggle('is-success', !isError);
  }

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: {
        ...options.headers,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json.success === false) {
      throw new Error(json.error || `Request failed (${response.status}).`);
    }
    return json;
  }

  function createButton(label, className = 'app-secondary-button') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.className = className;
    return element;
  }

  function renderTableMessage(body, colSpan, message) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = colSpan;
    cell.textContent = message;
    row.appendChild(cell);
    body.replaceChildren(row);
  }

  function updateSummary(schools, users, searchValue) {
    document.getElementById('school-count').textContent = String(schools.length);
    document.getElementById('user-count').textContent = String(users.length);
    document.getElementById('search-count').textContent = String(schools.length + users.length);
    document.getElementById('search-summary').textContent = searchValue
      ? 'Matching results'
      : 'All schools and users';
  }

  function renderSchools(schools) {
    schoolsBody.replaceChildren();
    if (!schools.length) {
      renderTableMessage(schoolsBody, 4, 'No schools match this search.');
      return;
    }

    schools.forEach((school) => {
      const row = document.createElement('tr');
      [school.name, school.id, school.creator ? `${school.creator.name || 'Unnamed'} (${school.creator.email || ''})` : 'No linked creator']
        .forEach((value) => {
          const cell = document.createElement('td');
          cell.textContent = value || '';
          row.appendChild(cell);
        });
      const actionCell = document.createElement('td');
      const editButton = createButton('Open settings');
      editButton.addEventListener('click', () => openSchoolSettings(school));
      actionCell.appendChild(editButton);
      row.appendChild(actionCell);
      schoolsBody.appendChild(row);
    });
  }

  function renderUsers(users) {
    usersBody.replaceChildren();
    if (!users.length) {
      renderTableMessage(usersBody, 4, 'No accounts match this search.');
      if (selectedUser) {
        selectedUser = null;
        userAccessEditor.hidden = true;
      }
      return;
    }

    users.forEach((user) => {
      const row = document.createElement('tr');
      const accountCell = document.createElement('td');
      accountCell.className = 'monitor-account-cell';
      const name = document.createElement('strong');
      name.textContent = user.name || 'Unnamed user';
      const email = document.createElement('span');
      email.className = 'monitor-account-email';
      email.textContent = user.email || '';
      accountCell.append(name, email);
      row.appendChild(accountCell);

      const isCurrentAdmin = String(user.email || '').toLowerCase() === String(admin.email || '').toLowerCase();
      const vicRoleCell = document.createElement('td');
      vicRoleCell.className = 'monitor-vic-role-cell';
      const vicRoleControls = document.createElement('div');
      vicRoleControls.className = 'monitor-vic-role-controls';
      const vicRoleSelect = document.createElement('select');
      vicRoleSelect.setAttribute('aria-label', `VIC-wide role for ${user.email}`);
      vicRoleOptions.forEach((role) => vicRoleSelect.appendChild(new Option(
        role,
        role,
        false,
        role === user.status
      )));
      vicRoleSelect.disabled = isCurrentAdmin;
      const saveVicRoleButton = createButton('Save', 'app-secondary-button');
      saveVicRoleButton.disabled = isCurrentAdmin || vicRoleSelect.value === user.status;
      vicRoleSelect.addEventListener('change', () => {
        saveVicRoleButton.disabled = isCurrentAdmin || vicRoleSelect.value === user.status;
      });
      saveVicRoleButton.addEventListener('click', async () => {
        saveVicRoleButton.disabled = true;
        vicRoleSelect.disabled = true;
        try {
          await saveVicRole(user, vicRoleSelect.value);
        } catch (error) {
          vicRoleSelect.disabled = false;
          vicRoleSelect.value = user.status;
          saveVicRoleButton.disabled = true;
          setStatus(error.message, true);
        }
      });
      vicRoleControls.append(vicRoleSelect, saveVicRoleButton);
      vicRoleCell.appendChild(vicRoleControls);
      row.appendChild(vicRoleCell);

      const accessCell = document.createElement('td');
      accessCell.className = 'monitor-access-cell';
      const activeMemberships = (user.memberships || []).filter((membership) => membership.status === 'active');
      if (!activeMemberships.length) {
        const emptyAccess = document.createElement('span');
        emptyAccess.className = 'monitor-access-empty';
        emptyAccess.textContent = 'No active school access';
        accessCell.appendChild(emptyAccess);
      } else {
        activeMemberships.slice(0, 3).forEach((membership) => {
          const badge = document.createElement('span');
          badge.className = 'monitor-role-badge';
          badge.textContent = `${membership.schoolName} · ${schoolRoleLabel(membership.role)}`;
          accessCell.appendChild(badge);
        });
        if (activeMemberships.length > 3) {
          const more = document.createElement('span');
          more.className = 'monitor-access-more';
          more.textContent = `+${activeMemberships.length - 3} more`;
          accessCell.appendChild(more);
        }
      }
      row.appendChild(accessCell);

      const actionCell = document.createElement('td');
      actionCell.className = 'monitor-user-actions';
      const manageButton = createButton('Manage roles');
      manageButton.classList.add('app-primary-button');
      manageButton.addEventListener('click', () => openUserAccess(user));
      actionCell.appendChild(manageButton);
      const removeButton = createButton('Remove');
      removeButton.classList.add('app-danger-button');
      removeButton.disabled = isCurrentAdmin;
      removeButton.addEventListener('click', async () => {
        const confirmed = await AppDialogs.confirm(
          `Remove ${user.email}? This cannot be undone.`,
          { title: 'Remove user account', confirmText: 'Remove account', danger: true }
        );
        if (!confirmed) return;
        removeButton.disabled = true;
        try {
          await request('/api/admin/users/delete', {
            method: 'POST',
            body: JSON.stringify({ email: user.email })
          });
          try {
            await loadDirectory(userQuery.value.trim());
            setStatus(`Account removed: ${user.email}.`);
          } catch (error) {
            setStatus(`Account removed, but the directory could not be refreshed: ${error.message}`, true);
          }
        } catch (error) {
          removeButton.disabled = false;
          setStatus(error.message, true);
        }
      });
      actionCell.appendChild(removeButton);
      row.appendChild(actionCell);
      usersBody.appendChild(row);
    });
    if (selectedUser) {
      selectedUser = users.find((user) => String(user.id) === String(selectedUser.id)) || null;
      if (selectedUser) renderUserAccess(selectedUser);
      else userAccessEditor.hidden = true;
    }
  }

  function schoolRoleLabel(role) {
    return {
      student: 'Student',
      teacher: 'Teacher',
      school_admin: 'School Administrator',
      administrator: 'Global administrator'
    }[String(role || '').toLowerCase()] || 'No school role';
  }

  function renderAvailableSchools() {
    const assignedSchoolIds = new Set((selectedUser?.memberships || [])
      .map((membership) => String(membership.schoolId)));
    membershipSchool.replaceChildren(new Option('Choose a school…', ''));
    availableSchools
      .filter((school) => !assignedSchoolIds.has(String(school.id)))
      .forEach((school) => membershipSchool.add(new Option(school.name, school.id)));
    document.getElementById('add-membership-button').disabled = membershipSchool.options.length < 2;
  }

  function renderUserAccess(user) {
    selectedUser = user;
    userAccessEditor.hidden = false;
    document.getElementById('user-access-title').textContent = user.name || 'School roles';
    document.getElementById('user-access-description').textContent =
      `${user.email} · School roles are independent from the VIC-wide ${user.status} role. Class memberships stay as-is; reassign classes separately after a school role change.`;
    userMembershipList.replaceChildren();

    const memberships = user.memberships || [];
    if (!memberships.length) {
      const empty = document.createElement('p');
      empty.className = 'monitor-membership-empty';
      empty.textContent = 'This account has no school memberships yet.';
      userMembershipList.appendChild(empty);
    }
    memberships.forEach((membership) => {
      const card = document.createElement('div');
      card.className = 'monitor-membership-row';
      const schoolDetails = document.createElement('div');
      schoolDetails.className = 'monitor-membership-school';
      const schoolName = document.createElement('strong');
      schoolName.textContent = membership.schoolName;
      const schoolStatus = document.createElement('span');
      schoolStatus.textContent = membership.status === 'active' ? 'Active membership' : 'Inactive membership';
      schoolDetails.append(schoolName, schoolStatus);
      card.appendChild(schoolDetails);

      if (membership.role === 'administrator') {
        const globalRole = document.createElement('span');
        globalRole.className = 'monitor-role-global';
        globalRole.textContent = 'Global administrator';
        card.appendChild(globalRole);
      } else {
        const controls = document.createElement('div');
        controls.className = 'monitor-membership-controls';
        const select = document.createElement('select');
        select.setAttribute('aria-label', `Role for ${membership.schoolName}`);
        const currentRole = membership.status === 'active' ? membership.role : 'none';
        schoolRoleOptions.forEach((option) => select.appendChild(new Option(
          option.label,
          option.value,
          false,
          option.value === currentRole
        )));
        const saveButton = createButton('Save role', 'app-secondary-button');
        saveButton.disabled = true;
        select.addEventListener('change', () => {
          saveButton.disabled = select.value === currentRole;
        });
        saveButton.addEventListener('click', async () => {
          saveButton.disabled = true;
          select.disabled = true;
          try {
            await saveSchoolRole(user, membership.schoolId, select.value);
          } catch (error) {
            select.disabled = false;
            select.value = currentRole;
            saveButton.disabled = true;
            setStatus(error.message, true);
          }
        });
        controls.append(select, saveButton);
        card.appendChild(controls);
      }
      userMembershipList.appendChild(card);
    });
    renderAvailableSchools();
  }

  function openUserAccess(user) {
    renderUserAccess(user);
    userAccessEditor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function saveSchoolRole(user, schoolId, role) {
    await request('/api/admin/memberships/update', {
      method: 'POST',
      body: JSON.stringify({ userId: user.id, schoolId, role })
    });
    await loadDirectory(userQuery.value.trim());
    setStatus(`School role updated for ${user.email}.`);
  }

  async function saveVicRole(user, role) {
    await request('/api/admin/users/update', {
      method: 'POST',
      body: JSON.stringify({ email: user.email, status: role })
    });
    await loadDirectory(userQuery.value.trim());
    setStatus(`VIC-wide role updated for ${user.email}.`);
  }

  async function loadDirectory(searchValue = query.value.trim()) {
    const search = encodeURIComponent(searchValue);
    const data = await request(`/api/admin/search?q=${search}`);
    const schools = data.schools || [];
    const users = data.users || [];
    availableSchools = data.availableSchools || schools;
    renderAvailableSchools();
    renderSchools(schools);
    renderUsers(users);
    updateSummary(schools, users, searchValue);
    setStatus(`${schools.length} schools and ${users.length} accounts found.`);
  }

  function renderColorFields(container, keys, values, dataAttribute) {
    container.replaceChildren();
    keys.forEach((key) => {
      const label = document.createElement('label');
      label.appendChild(document.createTextNode(key));
      const controls = document.createElement('span');
      controls.className = 'monitor-color-control';
      const picker = document.createElement('input');
      picker.type = 'color';
      picker.className = 'monitor-color-picker';
      picker.setAttribute('aria-label', `Choose ${key} color`);
      picker.value = ColorUtils.toPickerColor(values[key]) || '#000000';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'monitor-color-value';
      input.autocomplete = 'off';
      input.placeholder = 'CSS color (hex, rgb, hsl, name…)';
      input.value = values[key] || '';
      input.dataset[dataAttribute] = key;
      picker.addEventListener('input', () => {
        input.value = picker.value;
      });
      input.addEventListener('input', () => {
        const pickerColor = ColorUtils.toPickerColor(input.value);
        if (pickerColor) picker.value = pickerColor;
      });
      controls.append(picker, input);
      label.appendChild(controls);
      container.appendChild(label);
    });
  }

  function switchTab(tabName) {
    if (tabName === 'school-settings' && !selectedSchool) return;
    document.querySelectorAll('[data-admin-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.adminPanel !== tabName;
    });
    document.querySelectorAll('[data-admin-tab]').forEach((tab) => {
      const active = tab.dataset.adminTab === tabName;
      tab.classList.toggle('active', active);
      if (active) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    const activeTab = document.querySelector(`[data-admin-tab="${tabName}"]`);
    document.getElementById('admin-page-title').textContent =
      activeTab?.querySelector('.btn-text')?.textContent || 'Administration';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderSchoolSettings(school, config) {
    document.getElementById('school-settings-title').textContent = school.name || 'School settings';
    document.getElementById('school-name').value = config.schoolName || school.name || '';
    document.getElementById('school-location').value = config.location || '';
    document.getElementById('school-api-endpoint').value = config.apiEndpoint || '';
    document.getElementById('school-grade-fields').value =
      Array.isArray(config.gradeFields) ? config.gradeFields.join('\n') : '';
    renderColorFields(schoolThemeFields, schoolThemeKeys, config.theme || {}, 'schoolThemeKey');
  }

  async function openSchoolSettings(school) {
    setStatus(`Loading settings for ${school.name}…`);
    try {
      const data = await request(`/api/admin/schools/config?schoolId=${encodeURIComponent(school.id)}`);
      selectedSchool = { ...school, ...data.school, config_json: data.config_json || {} };
      schoolSettingsNav.hidden = false;
      renderSchoolSettings(selectedSchool, selectedSchool.config_json);
      switchTab('school-settings');
      setStatus(`Editing ${selectedSchool.name}.`);
    } catch (error) {
      setStatus(error.message, true);
    }
  }

  async function saveSchoolSettings() {
    if (!selectedSchool) return;
    const saveButton = document.getElementById('save-school-settings');
    const schoolName = document.getElementById('school-name').value.trim();
    if (!schoolName) {
      setStatus('School name is required.', true);
      return;
    }
    const theme = {};
    schoolThemeFields.querySelectorAll('[data-school-theme-key]').forEach((input) => {
      const value = input.value.trim();
      if (value) theme[input.dataset.schoolThemeKey] = value;
    });
    const config = {
      ...selectedSchool.config_json,
      schoolName,
      location: document.getElementById('school-location').value.trim(),
      apiEndpoint: document.getElementById('school-api-endpoint').value.trim(),
      gradeFields: document.getElementById('school-grade-fields').value
        .split(/\r?\n/)
        .map((field) => field.trim())
        .filter(Boolean),
      theme
    };

    saveButton.disabled = true;
    try {
      await request('/api/admin/schools/update', {
        method: 'POST',
        body: JSON.stringify({ schoolId: selectedSchool.id, config_json: config })
      });
      selectedSchool = { ...selectedSchool, name: schoolName, config_json: config };
      document.getElementById('school-settings-title').textContent = schoolName;
      try {
        await loadDirectory();
        setStatus(`Settings saved for ${schoolName}.`);
      } catch (error) {
        setStatus(`Settings saved, but the directory could not be refreshed: ${error.message}`, true);
      }
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  }

  async function deleteSchool() {
    if (!selectedSchool) return;
    const confirmed = await AppDialogs.confirm(
      `Permanently delete "${selectedSchool.name}"? This cannot be undone.`,
      {
        title: 'Delete this school',
        confirmText: 'Delete school',
        danger: true,
        confirmationText: selectedSchool.name.trim()
      }
    );
    if (!confirmed) return;

    const deleteButton = document.getElementById('delete-school');
    deleteButton.disabled = true;
    try {
      await request('/api/admin/schools/delete', {
        method: 'POST',
        body: JSON.stringify({ schoolId: selectedSchool.id, confirmName: selectedSchool.name.trim() })
      });
      const deletedName = selectedSchool.name;
      selectedSchool = null;
      schoolSettingsNav.hidden = true;
      switchTab('schools');
      try {
        await loadDirectory();
        setStatus(`School deleted: ${deletedName}.`);
      } catch (error) {
        setStatus(`School deleted, but the directory could not be refreshed: ${error.message}`, true);
      }
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      deleteButton.disabled = false;
    }
  }

  async function loadVicTheme() {
    const response = await fetch('/api/vic-theme');
    const theme = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(theme.error || 'Could not load the VIC theme.');
    renderColorFields(vicThemeFields, vicThemeKeys, theme, 'vicThemeKey');
  }

  async function saveVicTheme() {
    const saveButton = document.getElementById('save-vic-theme');
    const theme = {};
    vicThemeFields.querySelectorAll('[data-vic-theme-key]').forEach((input) => {
      const value = input.value.trim();
      if (value) theme[input.dataset.vicThemeKey] = value;
    });
    saveButton.disabled = true;
    try {
      await request('/api/admin/vic-theme', {
        method: 'POST',
        body: JSON.stringify({ theme })
      });
      if (typeof VicTheme !== 'undefined') {
        VicTheme.apply(theme);
        vicThemeKeys.forEach((key) => {
          if (!theme[key]) document.documentElement.style.removeProperty(`--vic-${key}`);
        });
      }
      setStatus('VIC Home theme saved.');
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  }

  function initializeNavigation() {
    document.querySelectorAll('[data-admin-tab]').forEach((tab) => {
      tab.addEventListener('click', (event) => {
        event.preventDefault();
        switchTab(tab.dataset.adminTab);
      });
    });
    document.querySelectorAll('[data-go-tab]').forEach((button) => {
      button.addEventListener('click', () => switchTab(button.dataset.goTab));
    });
    const sidebar = document.querySelector('.sidebar');
    sidebar.addEventListener('mouseenter', () => document.body.classList.add('sidebar-expanded'));
    sidebar.addEventListener('mouseleave', () => document.body.classList.remove('sidebar-expanded'));
  }

  initializeNavigation();
  document.getElementById('monitor-search-button').addEventListener('click', () => {
    loadDirectory().catch((error) => setStatus(error.message, true));
  });
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') loadDirectory().catch((error) => setStatus(error.message, true));
  });
  document.getElementById('save-school-settings').addEventListener('click', saveSchoolSettings);
  document.getElementById('delete-school').addEventListener('click', deleteSchool);
  document.getElementById('save-vic-theme').addEventListener('click', saveVicTheme);
  document.getElementById('user-search-button').addEventListener('click', () => {
    loadDirectory(userQuery.value.trim()).catch((error) => setStatus(error.message, true));
  });
  userQuery.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') loadDirectory(userQuery.value.trim()).catch((error) => setStatus(error.message, true));
  });
  document.getElementById('close-user-access').addEventListener('click', () => {
    selectedUser = null;
    userAccessEditor.hidden = true;
  });
  document.getElementById('add-membership-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selectedUser || !membershipSchool.value) return;
    const button = document.getElementById('add-membership-button');
    button.disabled = true;
    try {
      await saveSchoolRole(selectedUser, membershipSchool.value, document.getElementById('membership-role').value);
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      renderAvailableSchools();
    }
  });

  if (!admin?.email || admin.status !== 'Administrator' || !token) {
    setStatus('Sign in with a global administrator account to open Web Administrator.', true);
    identity.textContent = 'Access restricted';
    renderTableMessage(schoolsBody, 4, 'Global administrator access is required.');
    renderTableMessage(usersBody, 4, 'Global administrator access is required.');
    return;
  }

  identity.textContent = admin.name || admin.email;
  loadDirectory().catch((error) => setStatus(error.message, true));
  loadVicTheme().catch((error) => setStatus(error.message, true));
})();
