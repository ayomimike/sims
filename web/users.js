(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'users.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let currentOptions;
  let currentUsers = [];
  let searchTerm = '';
  let selectedStatus = 'active';
  let editingUserId = null;
  let pendingActionUser = null;
  let pendingAction = null;

  const roleLabels = {
    admin: 'Administrator',
    storekeeper: 'Storekeeper',
    cashier: 'Cashier',
  };

  function roleBadge(role) {
    const label = roleLabels[role] || role;
    return `<span class="user-role-badge role-${currentOptions.esc(role)}">${currentOptions.esc(label)}</span>`;
  }

  function visibleUsers() {
    const query = searchTerm.trim().toLocaleLowerCase();
    return currentUsers.filter((user) => {
      const active = Number(user.active) === 1;
      if (selectedStatus === 'active' && !active) return false;
      if (selectedStatus === 'inactive' && active) return false;
      return !query || `${user.user_id} ${user.name} ${user.email} ${user.role} ${user.staff_id || ''} ${user.phone || ''}`
        .toLocaleLowerCase().includes(query);
    });
  }

  function renderUsersTable() {
    const tbody = document.querySelector('#users-table-body');
    const resultCount = document.querySelector('#users-result-count');
    if (!tbody || !resultCount) return;
    const users = visibleUsers();
    resultCount.textContent = `${users.length} ${users.length === 1 ? 'team member' : 'team members'}`;

    if (!users.length) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="users-empty-table">${
        searchTerm ? 'No users match your search.' : `No ${selectedStatus} users found.`
      }</div></td></tr>`;
      return;
    }

    tbody.innerHTML = users.map((user) => {
      const isCurrentUser = Number(user.user_id) === Number(currentOptions.user.user_id);
      const isActive = Number(user.active) === 1;
      const staffDetails = [
        `Account ID: ${user.user_id}`,
        user.staff_id ? `Staff ID: ${user.staff_id}` : '',
        user.phone ? `Phone: ${user.phone}` : '',
      ].filter(Boolean).join(' · ') || 'No staff ID or phone saved';
      return `
        <tr>
          <td>
            <div class="user-name-cell">
              <span class="user-initial" aria-hidden="true">${currentOptions.esc(user.name.trim().charAt(0).toUpperCase() || 'U')}</span>
              <span><strong>${currentOptions.esc(user.name)}${isCurrentUser ? ' <em>(you)</em>' : ''}</strong><small>${currentOptions.esc(user.email)}</small><small class="user-extra-details">${currentOptions.esc(staffDetails)}</small></span>
            </div>
          </td>
          <td>${roleBadge(user.role)}</td>
          <td><span class="account-status ${isActive ? 'account-active' : 'account-inactive'}">${isActive ? 'Active' : 'Inactive'}</span></td>
          <td>${currentOptions.esc(formatDateTime(user.last_login_at))}</td>
          <td>${currentOptions.esc(formatDate(user.created_at))}</td>
          <td>
            <div class="user-row-actions">
              <button class="user-row-action" type="button" data-user-audit="${currentOptions.esc(user.user_id)}">History</button>
              <button class="user-row-action" type="button" data-edit-user="${currentOptions.esc(user.user_id)}">Edit</button>
              ${isActive && !isCurrentUser
                ? `<button class="user-row-action user-row-danger" type="button" data-deactivate-user="${currentOptions.esc(user.user_id)}">Deactivate</button>`
                : ''}
              ${!isActive
                ? `<button class="user-row-action user-row-reactivate" type="button" data-reactivate-user="${currentOptions.esc(user.user_id)}">Reactivate</button>`
                : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function formatDate(value) {
    if (!value) return 'Not recorded';
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(date);
  }

  function formatDateTime(value) {
    if (!value) return 'Not recorded';
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function auditDescription(event) {
    if (event.action === 'created') return 'Account created';
    if (event.action === 'deactivated') return 'Account deactivated';
    if (event.action === 'reactivated') return 'Account reactivated';
    if (event.action === 'password_changed') return 'Password changed';
    const fieldLabels = {
      name: 'name',
      email: 'email',
      staff_id: 'staff ID',
      phone: 'phone number',
      role: 'role',
      active: 'account status',
      password: 'password',
    };
    const changed = (Array.isArray(event.changed_fields) ? event.changed_fields : [])
      .map((field) => fieldLabels[field] || 'account details');
    return changed.length ? `Updated ${changed.join(', ')}` : 'Account updated';
  }

  async function openUserAudit(user) {
    const dialog = document.querySelector('#user-audit-dialog');
    const title = document.querySelector('#user-audit-title');
    const content = document.querySelector('#user-audit-content');
    title.textContent = `Security history: ${user.name}`;
    content.innerHTML = '<p class="user-audit-loading">Loading account history…</p>';
    dialog.showModal();
    try {
      const result = await currentOptions.api(`/api/users/${encodeURIComponent(user.user_id)}/audit`);
      if (!dialog.open) return;
      const events = Array.isArray(result.events) ? result.events : [];
      content.innerHTML = events.length
        ? `<div class="user-audit-list">${events.map((event) => `
            <article>
              <div><strong>${currentOptions.esc(auditDescription(event))}</strong><small>By ${currentOptions.esc(event.actor_name)}${event.actor_user_id ? ` (account #${currentOptions.esc(event.actor_user_id)})` : ''} · Account name: ${currentOptions.esc(event.target_name)}</small></div>
              <time>${currentOptions.esc(formatDateTime(event.created_at))}</time>
            </article>
          `).join('')}</div>`
        : '<p class="user-audit-empty">No recorded account changes. History is collected from the date this feature was enabled.</p>';
    } catch (error) {
      if (dialog.open) {
        content.innerHTML = `<p class="users-load-error" role="alert">${currentOptions.esc(error.message)}</p>`;
      }
    }
  }

  function showFormError(message) {
    const error = document.querySelector('#user-form-error');
    if (!error) return;
    error.textContent = message;
    error.hidden = false;
  }

  function setFormMode(user = null) {
    const form = document.querySelector('#user-form');
    const title = document.querySelector('#user-form-title');
    const description = document.querySelector('#user-form-description');
    const passwordLabel = document.querySelector('#user-password-label');
    const passwordInput = document.querySelector('#user-password');
    const passwordHelp = document.querySelector('#user-password-help');
    const activeField = document.querySelector('#user-active-field');
    const submit = document.querySelector('#save-user-button');
    if (!form) return;

    editingUserId = user ? Number(user.user_id) : null;
    const isEditing = Boolean(user);
    form.reset();
    document.querySelector('#user-form-error').hidden = true;
    title.textContent = isEditing ? 'Edit team member' : 'Add team member';
    description.textContent = isEditing
      ? 'Update this account. Leave password blank to keep the current password.'
      : 'Create a sign-in account for a member of your store team.';
    document.querySelector('#user-name-input').value = user?.name || '';
    document.querySelector('#user-email-input').value = user?.email || '';
    document.querySelector('#user-staff-id-input').value = user?.staff_id || '';
    document.querySelector('#user-phone-input').value = user?.phone || '';
    document.querySelector('#user-role-input').value = user?.role || 'cashier';
    passwordLabel.textContent = isEditing ? 'New password' : 'Temporary password';
    passwordInput.required = !isEditing;
    passwordInput.value = '';
    passwordHelp.textContent = isEditing
      ? 'Leave blank to keep the current password. If set, use at least 8 characters.'
      : 'At least 8 characters. Share it securely with the team member.';
    activeField.hidden = !isEditing;
    document.querySelector('#user-active-input').checked = isEditing ? Number(user.active) === 1 : true;
    submit.textContent = isEditing ? 'Save changes' : 'Create account';
  }

  function openUserForm(user = null) {
    setFormMode(user);
    const dialog = document.querySelector('#user-form-dialog');
    dialog.showModal();
    document.querySelector('#user-name-input').focus();
  }

  function openConfirm(user, action) {
    pendingActionUser = user;
    pendingAction = action;
    const dialog = document.querySelector('#user-confirm-dialog');
    const title = document.querySelector('#user-confirm-title');
    const message = document.querySelector('#user-confirm-message');
    const button = document.querySelector('#confirm-user-action');

    if (action === 'deactivate') {
      title.textContent = 'Deactivate this account?';
      message.textContent = `${user.name} will no longer be able to sign in. Their existing activity and transaction history will remain.`;
      button.textContent = 'Deactivate account';
      button.className = 'button button-danger';
    } else {
      title.textContent = 'Reactivate this account?';
      message.textContent = `${user.name} will be able to sign in again using their existing account.`;
      button.textContent = 'Reactivate account';
      button.className = 'button button-primary';
    }
    dialog.showModal();
  }

  async function loadUsers(thisRender = renderId) {
    const tbody = document.querySelector('#users-table-body');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="6"><div class="users-empty-table">Loading team members…</div></td></tr>';
    try {
      const result = await currentOptions.api('/api/users');
      if (thisRender !== renderId || !document.querySelector('#users-table-body')) return;
      currentUsers = Array.isArray(result.users) ? result.users : [];
      renderUsersTable();
      updateSummary();
    } catch (error) {
      if (thisRender !== renderId || !document.querySelector('#users-table-body')) return;
      tbody.innerHTML = `<tr><td colspan="6"><div class="users-load-error" role="alert">${currentOptions.esc(error.message)} <button id="retry-users" class="button button-outline" type="button">Try again</button></div></td></tr>`;
      tbody.querySelector('#retry-users').addEventListener('click', () => loadUsers(thisRender));
      document.querySelector('#users-result-count').textContent = 'Unavailable';
    }
  }

  function updateSummary() {
    const active = currentUsers.filter((user) => Number(user.active) === 1);
    const summary = document.querySelector('#users-summary');
    if (!summary) return;
    summary.innerHTML = `
      <article><span class="users-summary-icon admin-icon" aria-hidden="true">♙</span><div><small>Active team accounts</small><strong>${active.length}</strong><span>Users who can sign in</span></div></article>
      <article><span class="users-summary-icon storekeeper-icon" aria-hidden="true">▤</span><div><small>Storekeepers</small><strong>${active.filter((user) => user.role === 'storekeeper').length}</strong><span>Inventory operations</span></div></article>
      <article><span class="users-summary-icon cashier-icon" aria-hidden="true">▣</span><div><small>Cashiers</small><strong>${active.filter((user) => user.role === 'cashier').length}</strong><span>Sales access</span></div></article>
    `;
  }

  async function saveUser(event, thisRender) {
    event.preventDefault();
    const form = event.currentTarget;
    const error = document.querySelector('#user-form-error');
    const button = document.querySelector('#save-user-button');
    error.hidden = true;
    const name = document.querySelector('#user-name-input').value.trim();
    const email = document.querySelector('#user-email-input').value.trim();
    const staffId = document.querySelector('#user-staff-id-input').value.trim();
    const phone = document.querySelector('#user-phone-input').value.trim();
    const role = document.querySelector('#user-role-input').value;
    const password = document.querySelector('#user-password').value;
    const passwordInput = document.querySelector('#user-password');
    const activeInput = document.querySelector('#user-active-input');
    const editingUser = editingUserId !== null;

    if (!name) {
      showFormError('Enter the team member’s name.');
      document.querySelector('#user-name-input').focus();
      return;
    }
    if (!email || !document.querySelector('#user-email-input').validity.valid) {
      showFormError('Enter a valid email address.');
      document.querySelector('#user-email-input').focus();
      return;
    }
    if (staffId.length > 50 || phone.length > 30) {
      showFormError('Staff ID must be 50 characters or fewer and phone number 30 characters or fewer.');
      return;
    }
    if (!editingUser && password.length < 8) {
      showFormError('The temporary password must be at least 8 characters.');
      passwordInput.focus();
      return;
    }
    if (editingUser && password && password.length < 8) {
      showFormError('A new password must be at least 8 characters, or leave it blank.');
      passwordInput.focus();
      return;
    }

    const body = { name, email, staff_id: staffId || null, phone: phone || null, role };
    if (password) body.password = password;
    if (editingUser) body.active = activeInput.checked;
    button.disabled = true;
    button.textContent = editingUser ? 'Saving changes…' : 'Creating account…';
    try {
      await currentOptions.api(editingUser
        ? `/api/users/${encodeURIComponent(editingUserId)}`
        : '/api/users', {
        method: editingUser ? 'PUT' : 'POST',
        body: JSON.stringify(body),
      });
      document.querySelector('#user-form-dialog').close();
      currentOptions.toast(editingUser ? 'Team member updated.' : 'Team member account created.');
      await loadUsers(thisRender);
    } catch (requestError) {
      showFormError(requestError.message);
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = editingUser ? 'Save changes' : 'Create account';
      }
    }
  }

  async function performAction() {
    if (!pendingActionUser || !pendingAction) return;
    const user = pendingActionUser;
    const action = pendingAction;
    const button = document.querySelector('#confirm-user-action');
    button.disabled = true;
    button.textContent = action === 'deactivate' ? 'Deactivating…' : 'Reactivating…';
    try {
      if (action === 'deactivate') {
        await currentOptions.api(`/api/users/${encodeURIComponent(user.user_id)}`, { method: 'DELETE' });
        currentOptions.toast('Account deactivated. Its history has been kept.');
      } else {
        await currentOptions.api(`/api/users/${encodeURIComponent(user.user_id)}`, {
          method: 'PUT',
          body: JSON.stringify({ active: true }),
        });
        currentOptions.toast('Account reactivated.');
      }
      document.querySelector('#user-confirm-dialog').close();
      pendingActionUser = null;
      pendingAction = null;
      await loadUsers();
    } catch (error) {
      currentOptions.toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = action === 'deactivate' ? 'Deactivate account' : 'Reactivate account';
    }
  }

  function bindEvents(root, thisRender) {
    root.querySelector('#add-user-button').addEventListener('click', () => openUserForm());
    root.querySelector('#user-search').addEventListener('input', (event) => {
      searchTerm = event.currentTarget.value;
      renderUsersTable();
    });
    root.querySelector('#user-status-filter').addEventListener('change', (event) => {
      selectedStatus = event.currentTarget.value;
      renderUsersTable();
    });
    root.querySelector('#refresh-users-button').addEventListener('click', () => loadUsers(thisRender));
    root.querySelector('#users-table-body').addEventListener('click', (event) => {
      const auditButton = event.target.closest('[data-user-audit]');
      if (auditButton) {
        const user = currentUsers.find((item) => String(item.user_id) === auditButton.dataset.userAudit);
        if (user) openUserAudit(user);
        return;
      }
      const editButton = event.target.closest('[data-edit-user]');
      if (editButton) {
        const user = currentUsers.find((item) => String(item.user_id) === editButton.dataset.editUser);
        if (user) openUserForm(user);
        return;
      }
      const deactivateButton = event.target.closest('[data-deactivate-user]');
      if (deactivateButton) {
        const user = currentUsers.find((item) => String(item.user_id) === deactivateButton.dataset.deactivateUser);
        if (user) openConfirm(user, 'deactivate');
        return;
      }
      const reactivateButton = event.target.closest('[data-reactivate-user]');
      if (reactivateButton) {
        const user = currentUsers.find((item) => String(item.user_id) === reactivateButton.dataset.reactivateUser);
        if (user) openConfirm(user, 'reactivate');
      }
    });
    root.querySelector('#user-form').addEventListener('submit', (event) => saveUser(event, thisRender));
    root.querySelector('#confirm-user-action').addEventListener('click', performAction);
    root.querySelectorAll('[data-close-user-dialog]').forEach((button) => {
      button.addEventListener('click', () => {
        root.querySelector(`#${button.dataset.closeUserDialog}`).close();
      });
    });
    root.querySelectorAll('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });
  }

  async function render(container, options) {
    const thisRender = ++renderId;
    currentOptions = options;
    currentUsers = [];
    searchTerm = '';
    selectedStatus = 'active';
    container.innerHTML = `
      <div class="page-heading users-page-heading">
        <div>
          <p class="users-eyebrow">TEAM ACCESS</p>
          <h1 class="page-title">User management</h1>
          <p class="page-subtitle">Create team accounts and control access to SIMS.</p>
        </div>
        <div class="users-heading-actions">
          <button id="refresh-users-button" class="button button-outline" type="button"><span aria-hidden="true">↻</span> Refresh</button>
          <button id="add-user-button" class="button button-amber" type="button"><span aria-hidden="true">＋</span> Add team member</button>
        </div>
      </div>

      <section id="users-summary" class="users-summary" aria-label="Team account summary">
        <article class="users-summary-loading">Loading team summary…</article>
      </section>

      <section class="users-table-card" aria-label="Team accounts">
        <div class="users-table-toolbar">
          <label class="users-search"><span aria-hidden="true">⌕</span><input id="user-search" class="form-control" type="search" placeholder="Search name, email, staff ID or phone..." aria-label="Search team members"></label>
          <label class="visually-hidden" for="user-status-filter">Filter by account status</label>
          <select id="user-status-filter" class="form-select users-status-filter">
            <option value="active" selected>Active accounts</option>
            <option value="inactive">Inactive accounts</option>
            <option value="all">All accounts</option>
          </select>
          <span id="users-result-count" class="users-result-count">Loading…</span>
        </div>
        <div class="users-table-wrap">
          <table class="users-table">
            <thead><tr><th>Team member</th><th>Role</th><th>Status</th><th>Last sign-in</th><th>Joined</th><th>Actions</th></tr></thead>
            <tbody id="users-table-body"><tr><td colspan="6"><div class="users-empty-table">Loading team members…</div></td></tr></tbody>
          </table>
        </div>
        <p class="users-history-note">Account history records who created or changed an account and when. Password values are never shown. Earlier changes cannot be recovered; deactivated accounts remain in SIMS so past sales and stock movements keep their history.</p>
      </section>

      <dialog id="user-form-dialog" class="user-management-dialog" aria-labelledby="user-form-title">
        <form id="user-form" class="user-dialog-content" novalidate>
          <div class="user-dialog-heading">
            <div><p class="users-eyebrow">TEAM ACCESS</p><h2 id="user-form-title">Add team member</h2><p id="user-form-description">Create a sign-in account for a member of your store team.</p></div>
            <button class="user-dialog-close" type="button" data-close-user-dialog="user-form-dialog" aria-label="Close">×</button>
          </div>
          <div id="user-form-error" class="user-form-error" role="alert" hidden></div>
          <div class="user-form-fields">
            <div class="user-form-field"><label for="user-name-input">Full name <span>*</span></label><input id="user-name-input" class="form-control" maxlength="120" autocomplete="name" required></div>
            <div class="user-form-field"><label for="user-email-input">Email address <span>*</span></label><input id="user-email-input" class="form-control" type="email" maxlength="160" autocomplete="email" required></div>
            <div class="user-form-field"><label for="user-staff-id-input">Staff ID</label><input id="user-staff-id-input" class="form-control" maxlength="50" autocomplete="off"><small>Optional store staff or identification number; must be unique.</small></div>
            <div class="user-form-field"><label for="user-phone-input">Phone number</label><input id="user-phone-input" class="form-control" type="tel" maxlength="30" autocomplete="tel"><small>Optional contact number, including country code if needed.</small></div>
            <div class="user-form-field"><label for="user-role-input">Role <span>*</span></label>
              <select id="user-role-input" class="form-select" required>
                <option value="admin">Administrator</option><option value="storekeeper">Storekeeper</option><option value="cashier" selected>Cashier</option>
              </select>
            </div>
            <div class="user-form-field"><label id="user-password-label" for="user-password">Temporary password <span>*</span></label><input id="user-password" class="form-control" type="password" minlength="8" autocomplete="new-password"><small id="user-password-help">At least 8 characters. Share it securely with the team member.</small></div>
            <label id="user-active-field" class="user-active-field" hidden><input id="user-active-input" type="checkbox"><span><strong>Account active</strong><small>Active users can sign in to SIMS.</small></span></label>
          </div>
          <div class="user-dialog-actions">
            <button class="button button-outline" type="button" data-close-user-dialog="user-form-dialog">Cancel</button>
            <button id="save-user-button" class="button button-primary" type="submit">Create account</button>
          </div>
        </form>
      </dialog>

      <dialog id="user-audit-dialog" class="user-management-dialog user-audit-dialog" aria-labelledby="user-audit-title">
        <div class="user-dialog-content">
          <div class="user-dialog-heading">
            <div><p class="users-eyebrow">ACCOUNT SECURITY</p><h2 id="user-audit-title">Security history</h2><p>Changes are recorded with the account administrator and time. Passwords and password values are not stored here.</p></div>
            <button class="user-dialog-close" type="button" data-close-user-dialog="user-audit-dialog" aria-label="Close">×</button>
          </div>
          <div id="user-audit-content" aria-live="polite"></div>
          <div class="user-dialog-actions">
            <button class="button button-outline" type="button" data-close-user-dialog="user-audit-dialog">Close</button>
          </div>
        </div>
      </dialog>

      <dialog id="user-confirm-dialog" class="user-management-dialog user-confirm-dialog" aria-labelledby="user-confirm-title">
        <div class="user-dialog-content">
          <div class="user-dialog-heading">
            <div><h2 id="user-confirm-title">Confirm account action</h2><p id="user-confirm-message"></p></div>
            <button class="user-dialog-close" type="button" data-close-user-dialog="user-confirm-dialog" aria-label="Close">×</button>
          </div>
          <div class="user-dialog-actions">
            <button class="button button-outline" type="button" data-close-user-dialog="user-confirm-dialog">Cancel</button>
            <button id="confirm-user-action" class="button button-danger" type="button">Confirm</button>
          </div>
        </div>
      </dialog>
    `;

    bindEvents(container, thisRender);
    await loadUsers(thisRender);
  }

  window.SimsUsers = { render };
})();
