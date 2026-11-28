(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'settings.css';
  document.head.append(stylesheet);

  const roleLabels = {
    admin: 'Administrator',
    storekeeper: 'Storekeeper',
    cashier: 'Cashier',
  };

  function render(container, options) {
    const user = options.user || {};
    const displayName = user.name || 'Team member';
    const displayRole = roleLabels[user.role] || user.role || 'Staff';
    const initial = displayName.trim().charAt(0).toUpperCase() || 'U';

    container.innerHTML = `
      <div class="page-heading settings-page-heading">
        <div>
          <p class="settings-eyebrow">YOUR ACCOUNT</p>
          <h1 class="page-title">Settings</h1>
          <p class="page-subtitle">Review your SIMS account and keep your sign-in secure.</p>
        </div>
      </div>

      <section class="settings-account-card" aria-labelledby="settings-account-heading">
        <div class="settings-account-avatar" aria-hidden="true">${options.esc(initial)}</div>
        <div class="settings-account-details">
          <p class="settings-eyebrow">SIGNED-IN ACCOUNT</p>
          <h2 id="settings-account-heading">${options.esc(displayName)}</h2>
          <p>${options.esc(user.email || 'Email unavailable')}</p>
        </div>
        <span class="settings-role-badge">${options.esc(displayRole)}</span>
      </section>

      <section class="settings-password-card" aria-labelledby="settings-password-heading">
        <div class="settings-section-heading">
          <span class="settings-section-icon" aria-hidden="true">⌑</span>
          <div>
            <h2 id="settings-password-heading">Change password</h2>
            <p>Confirm your current password before choosing a new one.</p>
          </div>
        </div>
        <div id="settings-password-message" class="settings-password-message" role="alert" hidden></div>
        <form id="settings-password-form" novalidate>
          <div class="settings-password-fields">
            <div class="settings-field">
              <label for="settings-current-password">Current password <span>*</span></label>
              <input id="settings-current-password" class="form-control" type="password"
                autocomplete="current-password" required>
            </div>
            <div class="settings-field">
              <label for="settings-new-password">New password <span>*</span></label>
              <input id="settings-new-password" class="form-control" type="password"
                autocomplete="new-password" minlength="8" required>
              <small>Use at least 8 characters.</small>
            </div>
            <div class="settings-field">
              <label for="settings-confirm-password">Confirm new password <span>*</span></label>
              <input id="settings-confirm-password" class="form-control" type="password"
                autocomplete="new-password" minlength="8" required>
            </div>
          </div>
          <div class="settings-password-actions">
            <button id="change-password-button" class="button button-primary" type="submit">Update password</button>
          </div>
        </form>
      </section>
    `;

    container.querySelector('#settings-password-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const current = container.querySelector('#settings-current-password');
      const next = container.querySelector('#settings-new-password');
      const confirm = container.querySelector('#settings-confirm-password');
      const message = container.querySelector('#settings-password-message');
      const button = container.querySelector('#change-password-button');
      message.hidden = true;

      if (!current.value) {
        message.textContent = 'Enter your current password.';
        message.classList.add('settings-message-error');
        message.hidden = false;
        current.focus();
        return;
      }
      if (next.value.length < 8) {
        message.textContent = 'Your new password must be at least 8 characters.';
        message.classList.add('settings-message-error');
        message.hidden = false;
        next.focus();
        return;
      }
      if (next.value !== confirm.value) {
        message.textContent = 'The new passwords do not match.';
        message.classList.add('settings-message-error');
        message.hidden = false;
        confirm.focus();
        return;
      }

      button.disabled = true;
      button.textContent = 'Updating password…';
      try {
        const result = await options.api('/api/auth/change-password', {
          method: 'POST',
          body: JSON.stringify({ current: current.value, next: next.value }),
        });
        form.reset();
        message.textContent = result.message || 'Password changed successfully.';
        message.classList.remove('settings-message-error');
        message.classList.add('settings-message-success');
        message.hidden = false;
      } catch (error) {
        message.textContent = error.message;
        message.classList.remove('settings-message-success');
        message.classList.add('settings-message-error');
        message.hidden = false;
      } finally {
        if (button.isConnected) {
          button.disabled = false;
          button.textContent = 'Update password';
        }
      }
    });
  }

  window.SimsSettings = { render };
})();
