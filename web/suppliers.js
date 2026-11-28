(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'suppliers.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let currentOptions;
  let currentSuppliers = [];
  let searchTerm = '';
  let editingSupplierId = null;

  function visibleSuppliers() {
    const query = searchTerm.trim().toLocaleLowerCase();
    return currentSuppliers.filter((supplier) =>
      `${supplier.name} ${supplier.phone || ''} ${supplier.email || ''}`
        .toLocaleLowerCase()
        .includes(query));
  }

  function renderSuppliersTable() {
    const tbody = document.querySelector('#suppliers-table-body');
    const resultCount = document.querySelector('#suppliers-result-count');
    if (!tbody || !resultCount) return;

    const suppliers = visibleSuppliers();
    resultCount.textContent = `${suppliers.length} ${suppliers.length === 1 ? 'supplier' : 'suppliers'}`;
    if (!suppliers.length) {
      tbody.innerHTML = `
        <tr><td colspan="4">
          <div class="suppliers-empty">
            <span class="suppliers-empty-icon" aria-hidden="true">♙</span>
            <strong>${searchTerm ? 'No matching suppliers' : 'No suppliers yet'}</strong>
            <p>${searchTerm
              ? 'Try another name, phone number, or email address.'
              : 'Add a supplier to keep their contact details with your inventory.'}</p>
          </div>
        </td></tr>
      `;
      return;
    }

    tbody.innerHTML = suppliers.map((supplier) => `
      <tr>
        <td>
          <div class="supplier-name-cell">
            <span class="supplier-initial" aria-hidden="true">${currentOptions.esc(supplier.name.trim().charAt(0).toUpperCase() || 'S')}</span>
            <strong>${currentOptions.esc(supplier.name)}</strong>
          </div>
        </td>
        <td>${currentOptions.esc(supplier.phone || '—')}</td>
        <td>${currentOptions.esc(supplier.email || '—')}</td>
        <td><button class="supplier-row-action" type="button" data-edit-supplier="${currentOptions.esc(supplier.supplier_id)}">Edit</button></td>
      </tr>
    `).join('');
  }

  function updateSummary() {
    const summary = document.querySelector('#suppliers-summary');
    if (!summary) return;
    const withPhone = currentSuppliers.filter((supplier) => supplier.phone).length;
    const withEmail = currentSuppliers.filter((supplier) => supplier.email).length;
    summary.innerHTML = `
      <article><span class="suppliers-summary-icon suppliers-icon-total" aria-hidden="true">♙</span><div><small>Registered suppliers</small><strong>${currentSuppliers.length}</strong><span>Supplier contacts saved</span></div></article>
      <article><span class="suppliers-summary-icon suppliers-icon-phone" aria-hidden="true">☎</span><div><small>Phone numbers</small><strong>${withPhone}</strong><span>Contacts with a phone number</span></div></article>
      <article><span class="suppliers-summary-icon suppliers-icon-email" aria-hidden="true">✉</span><div><small>Email addresses</small><strong>${withEmail}</strong><span>Contacts with an email address</span></div></article>
    `;
  }

  async function loadSuppliers(thisRender = renderId) {
    const tbody = document.querySelector('#suppliers-table-body');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="4"><div class="suppliers-empty">Loading suppliers…</div></td></tr>';
    try {
      const result = await currentOptions.api('/api/suppliers');
      if (thisRender !== renderId || !document.querySelector('#suppliers-table-body')) return;
      currentSuppliers = Array.isArray(result.suppliers) ? result.suppliers : [];
      renderSuppliersTable();
      updateSummary();
    } catch (error) {
      if (thisRender !== renderId || !document.querySelector('#suppliers-table-body')) return;
      tbody.innerHTML = `
        <tr><td colspan="4">
          <div class="suppliers-load-error" role="alert">
            ${currentOptions.esc(error.message)}
            <button id="retry-suppliers" class="button button-outline" type="button">Try again</button>
          </div>
        </td></tr>
      `;
      tbody.querySelector('#retry-suppliers').addEventListener('click', () => loadSuppliers(thisRender));
      document.querySelector('#suppliers-result-count').textContent = 'Unavailable';
      document.querySelector('#suppliers-summary').innerHTML = '<p class="suppliers-summary-error" role="alert">Supplier totals are unavailable.</p>';
    }
  }

  function openSupplierForm(supplier = null) {
    editingSupplierId = supplier ? Number(supplier.supplier_id) : null;
    const form = document.querySelector('#supplier-form');
    form.reset();
    document.querySelector('#supplier-form-error').hidden = true;
    document.querySelector('#supplier-form-title').textContent = supplier ? 'Edit supplier' : 'Add supplier';
    document.querySelector('#supplier-form-description').textContent = supplier
      ? 'Update this supplier’s contact details.'
      : 'Save a supplier contact for your store.';
    document.querySelector('#supplier-name-input').value = supplier?.name || '';
    document.querySelector('#supplier-phone-input').value = supplier?.phone || '';
    document.querySelector('#supplier-email-input').value = supplier?.email || '';
    document.querySelector('#save-supplier-button').textContent = supplier ? 'Save changes' : 'Add supplier';
    document.querySelector('#supplier-form-dialog').showModal();
    document.querySelector('#supplier-name-input').focus();
  }

  async function saveSupplier(event, thisRender) {
    event.preventDefault();
    const nameInput = document.querySelector('#supplier-name-input');
    const phoneInput = document.querySelector('#supplier-phone-input');
    const emailInput = document.querySelector('#supplier-email-input');
    const error = document.querySelector('#supplier-form-error');
    const button = document.querySelector('#save-supplier-button');
    const name = nameInput.value.trim();
    const phone = phoneInput.value.trim();
    const email = emailInput.value.trim();
    const editing = editingSupplierId !== null;

    error.hidden = true;
    if (!name) {
      error.textContent = 'Enter the supplier’s name.';
      error.hidden = false;
      nameInput.focus();
      return;
    }
    if (email && !emailInput.validity.valid) {
      error.textContent = 'Enter a valid email address, or leave the field blank.';
      error.hidden = false;
      emailInput.focus();
      return;
    }

    button.disabled = true;
    button.textContent = editing ? 'Saving changes…' : 'Adding supplier…';
    try {
      await currentOptions.api(editing
        ? `/api/suppliers/${encodeURIComponent(editingSupplierId)}`
        : '/api/suppliers', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify({ name, phone, email }),
      });
      document.querySelector('#supplier-form-dialog').close();
      currentOptions.toast(editing ? 'Supplier updated.' : 'Supplier added.');
      await loadSuppliers(thisRender);
    } catch (requestError) {
      error.textContent = requestError.message;
      error.hidden = false;
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = editing ? 'Save changes' : 'Add supplier';
      }
    }
  }

  function bindEvents(root, thisRender) {
    root.querySelector('#add-supplier-button').addEventListener('click', () => openSupplierForm());
    root.querySelector('#refresh-suppliers-button').addEventListener('click', () => loadSuppliers(thisRender));
    root.querySelector('#supplier-search').addEventListener('input', (event) => {
      searchTerm = event.currentTarget.value;
      renderSuppliersTable();
    });
    root.querySelector('#suppliers-table-body').addEventListener('click', (event) => {
      const button = event.target.closest('[data-edit-supplier]');
      if (!button) return;
      const supplier = currentSuppliers.find((item) => String(item.supplier_id) === button.dataset.editSupplier);
      if (supplier) openSupplierForm(supplier);
    });
    root.querySelector('#supplier-form').addEventListener('submit', (event) => saveSupplier(event, thisRender));
    root.querySelectorAll('[data-close-supplier-dialog]').forEach((button) => {
      button.addEventListener('click', () => {
        root.querySelector(`#${button.dataset.closeSupplierDialog}`).close();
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
    currentSuppliers = [];
    searchTerm = '';
    container.innerHTML = `
      <div class="page-heading suppliers-page-heading">
        <div>
          <p class="suppliers-eyebrow">STORE CONTACTS</p>
          <h1 class="page-title">Suppliers</h1>
          <p class="page-subtitle">Keep supplier contact details ready when your store needs to restock.</p>
        </div>
        <div class="suppliers-heading-actions">
          <button id="refresh-suppliers-button" class="button button-outline" type="button"><span aria-hidden="true">↻</span> Refresh</button>
          <button id="add-supplier-button" class="button button-amber" type="button"><span aria-hidden="true">＋</span> Add supplier</button>
        </div>
      </div>

      <section id="suppliers-summary" class="suppliers-summary" aria-label="Supplier contact summary">
        <article class="suppliers-summary-loading">Loading supplier totals…</article>
      </section>

      <section class="suppliers-table-card" aria-label="Supplier contacts">
        <div class="suppliers-table-toolbar">
          <label class="suppliers-search"><span aria-hidden="true">⌕</span><input id="supplier-search" class="form-control" type="search" placeholder="Search supplier contacts..." aria-label="Search supplier contacts"></label>
          <span id="suppliers-result-count" class="suppliers-result-count">Loading…</span>
        </div>
        <div class="suppliers-table-wrap">
          <table class="suppliers-table">
            <thead><tr><th>Supplier</th><th>Phone</th><th>Email</th><th>Actions</th></tr></thead>
            <tbody id="suppliers-table-body"><tr><td colspan="4"><div class="suppliers-empty">Loading suppliers…</div></td></tr></tbody>
          </table>
        </div>
        <p class="suppliers-history-note">Supplier details are used when assigning products. Product and stock history remains unchanged when contact details are edited.</p>
      </section>

      <dialog id="supplier-form-dialog" class="supplier-management-dialog" aria-labelledby="supplier-form-title">
        <form id="supplier-form" class="supplier-dialog-content" novalidate>
          <div class="supplier-dialog-heading">
            <div><p class="suppliers-eyebrow">STORE CONTACTS</p><h2 id="supplier-form-title">Add supplier</h2><p id="supplier-form-description">Save a supplier contact for your store.</p></div>
            <button class="supplier-dialog-close" type="button" data-close-supplier-dialog="supplier-form-dialog" aria-label="Close">×</button>
          </div>
          <div id="supplier-form-error" class="supplier-form-error" role="alert" hidden></div>
          <div class="supplier-form-fields">
            <div class="supplier-form-field"><label for="supplier-name-input">Supplier name <span>*</span></label><input id="supplier-name-input" class="form-control" maxlength="160" autocomplete="organization" required></div>
            <div class="supplier-form-field"><label for="supplier-phone-input">Phone number</label><input id="supplier-phone-input" class="form-control" type="tel" maxlength="40" autocomplete="tel" placeholder="e.g. +234 801 234 5678"></div>
            <div class="supplier-form-field supplier-email-field"><label for="supplier-email-input">Email address</label><input id="supplier-email-input" class="form-control" type="email" maxlength="160" autocomplete="email" placeholder="supplier@example.com"></div>
          </div>
          <div class="supplier-dialog-actions">
            <button class="button button-outline" type="button" data-close-supplier-dialog="supplier-form-dialog">Cancel</button>
            <button id="save-supplier-button" class="button button-primary" type="submit">Add supplier</button>
          </div>
        </form>
      </dialog>
    `;
    bindEvents(container, thisRender);
    await loadSuppliers(thisRender);
  }

  window.SimsSuppliers = { render };
})();
