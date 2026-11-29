(function () {
  const {
    esc,
    fmtMoney,
    fmtThaiDate,
    fmtThaiDateTime,
    statusLabel,
    renderContractDocumentHtml,
    exportContractPng,
    exportContractPdf,
    showToast
  } = window.ContractRenderer;

  const safeStorage = {
    get(key) {
      try { return localStorage.getItem(key) || ''; } catch { return ''; }
    },
    set(key, val) {
      try { localStorage.setItem(key, val); } catch {}
    },
    remove(key) {
      try { localStorage.removeItem(key); } catch {}
    }
  };

  const state = {
    token: safeStorage.get('rov_admin_token'),
    shopName: 'ร้านค้า Jellybet',
    activeContractDetail: null,
    currentRows: [],
    selectedContractsMap: new Map(),
    pendingDeleteTargets: [],
    page: 1,
    pageSize: 25,
    totalPages: 1
  };

  function updateDefaultPasswordBanner(isDefault) {
    const el = document.getElementById('default-pw-warning');
    if (!el) return;
    el.classList.toggle('hidden', !isDefault);
  }

  const loginView = document.getElementById('admin-login-view');
  const workspaceView = document.getElementById('admin-workspace-view');
  const logoutBtn = document.getElementById('btn-admin-logout');

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showLogin();
      throw new Error(data.error || 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
    }
    if (!res.ok) {
      throw new Error(data.error || 'เกิดข้อผิดพลาดจากเซิร์ฟเวอร์');
    }
    return data;
  }

  function showLogin() {
    workspaceView.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    loginView.classList.remove('hidden');
  }

  function showWorkspace() {
    loginView.classList.add('hidden');
    workspaceView.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
  }

  function statusPillHtml(status, contractType = 'installment') {
    const cls = {
      pending: 'status-pending',
      signed: 'status-signed',
      completed: 'status-completed',
      defaulted: 'status-defaulted'
    }[status] || 'status-pending';
    return `<span class="status-pill ${cls}">${esc(statusLabel(status, contractType))}</span>`;
  }

  // --- Tabs ---
  function switchTab(tabName) {
    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.getElementById('tab-panel-contracts').classList.toggle('hidden', tabName !== 'contracts');
    document.getElementById('tab-panel-create').classList.toggle('hidden', tabName !== 'create');
    document.getElementById('tab-panel-settings').classList.toggle('hidden', tabName !== 'settings');

    if (tabName === 'contracts') {
      loadStatsAndContracts();
    } else if (tabName === 'settings') {
      loadSettings();
    }
  }

  function renderPagination(pagination) {
    const pg = pagination || { page: 1, totalPages: 1, total: 0 };
    state.page = pg.page || 1;
    state.totalPages = pg.totalPages || 1;
    const infoEl = document.getElementById('pagination-info');
    const prevBtn = document.getElementById('btn-page-prev');
    const nextBtn = document.getElementById('btn-page-next');
    if (infoEl) {
      infoEl.textContent = `หน้า ${state.page} / ${state.totalPages} (ทั้งหมด ${pg.total || 0} รายการ)`;
    }
    if (prevBtn) prevBtn.disabled = state.page <= 1;
    if (nextBtn) nextBtn.disabled = state.page >= state.totalPages;
  }

  function buildContractsListUrl() {
    const q = encodeURIComponent(document.getElementById('search-contracts-input').value.trim());
    const status = encodeURIComponent(document.getElementById('filter-status-select').value);
    const typeEl = document.getElementById('filter-type-select');
    const cType = encodeURIComponent(typeEl ? typeEl.value : 'all');
    return `/api/admin/contracts?q=${q}&status=${status}&contract_type=${cType}&page=${state.page}&page_size=${state.pageSize}`;
  }

  async function loadContractsPage() {
    try {
      const list = await apiFetch(buildContractsListUrl());
      renderContractsTable(list.contracts || []);
      renderPagination(list.pagination);
    } catch (err) {
      showToast(err.message);
    }
  }

  // --- Stats & Contracts Table ---
  async function loadStatsAndContracts() {
    try {
      const [stats, list] = await Promise.all([
        apiFetch('/api/admin/stats'),
        apiFetch(buildContractsListUrl())
      ]);

      document.getElementById('stat-total').textContent = stats.total;
      document.getElementById('stat-pending').textContent = stats.pending;
      document.getElementById('stat-signed').textContent = stats.signed;
      document.getElementById('stat-completed').textContent = stats.completed;
      document.getElementById('stat-dup-ip').textContent = stats.duplicate_ip_groups;

      const dbBadge = document.getElementById('db-mode-badge');
      if (dbBadge) {
        dbBadge.classList.remove('hidden', 'status-pending', 'status-completed');
        if (stats.storage_mode === 'supabase') {
          dbBadge.classList.add('status-completed');
          dbBadge.textContent = '● Supabase Connected';
        } else {
          dbBadge.classList.add('status-pending');
          dbBadge.textContent = '● Demo Storage (ยังไม่ได้ผูก Supabase)';
        }
      }

      renderContractsTable(list.contracts || []);
      renderPagination(list.pagination);
    } catch (err) {
      showToast(err.message);
    }
  }

  function syncSelectionUi() {
    const bulkBtn = document.getElementById('btn-bulk-delete-contracts');
    const selectAllEl = document.getElementById('select-all-contracts');
    const selectedCount = state.selectedContractsMap.size;

    if (bulkBtn) {
      bulkBtn.textContent = `ลบที่เลือก (${selectedCount})`;
      bulkBtn.classList.toggle('hidden', selectedCount === 0);
    }

    if (selectAllEl) {
      const pageRows = state.currentRows || [];
      if (!pageRows.length) {
        selectAllEl.checked = false;
        selectAllEl.indeterminate = false;
        selectAllEl.disabled = true;
      } else {
        selectAllEl.disabled = false;
        const checkedOnPage = pageRows.filter((r) => state.selectedContractsMap.has(Number(r.id))).length;
        selectAllEl.checked = checkedOnPage === pageRows.length;
        selectAllEl.indeterminate = checkedOnPage > 0 && checkedOnPage < pageRows.length;
      }
    }
  }

  function openDeleteConfirmModal(targets) {
    const list = (targets || []).filter(Boolean);
    if (!list.length) return;
    state.pendingDeleteTargets = list;

    const summaryEl = document.getElementById('delete-confirm-summary');
    const confirmBtn = document.getElementById('btn-confirm-delete');
    if (list.length === 1) {
      const c = list[0];
      const who = c.buyer_fullname
        ? `ผู้ซื้อ: ${esc(c.buyer_fullname)}`
        : (c.account_code ? `รายการ: ${esc(c.account_code)}` : 'ยังไม่มีผู้ซื้อลงนาม');
      summaryEl.innerHTML = `
        ต้องการลบใบสัญญาเลขที่ <strong style="font-family:var(--font-mono);">${esc(c.contract_no)}</strong><br/>
        <span style="font-size:0.86rem;color:var(--ink-secondary);">${who} • สถานะ: ${esc(statusLabel(c.status))}</span>
      `;
      confirmBtn.textContent = 'ยืนยันลบใบสัญญานี้';
    } else {
      const previewNos = list
        .slice(0, 5)
        .map((c) => `<code>${esc(c.contract_no)}</code>`)
        .join(', ');
      const extra = list.length > 5 ? ` และอีก ${list.length - 5} รายการ` : '';
      summaryEl.innerHTML = `
        ต้องการลบใบสัญญาที่เลือกทั้งหมด <strong>${list.length} รายการ</strong> ออกจากระบบใช่หรือไม่?<br/>
        <div style="margin-top:0.35rem;font-size:0.84rem;color:var(--ink-secondary);">${previewNos}${extra}</div>
      `;
      confirmBtn.textContent = `ยืนยันลบทั้ง ${list.length} รายการ`;
    }

    document.getElementById('delete-confirm-modal').classList.remove('hidden');
  }

  function setupDeleteConfirmModal() {
    const modal = document.getElementById('delete-confirm-modal');
    if (!modal) return;

    const close = () => {
      modal.classList.add('hidden');
      state.pendingDeleteTargets = [];
    };

    document.getElementById('btn-cancel-delete').addEventListener('click', close);
    document.getElementById('btn-cancel-delete-x').addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });

    const selectAllEl = document.getElementById('select-all-contracts');
    if (selectAllEl) {
      selectAllEl.addEventListener('change', () => {
        const shouldCheck = selectAllEl.checked;
        (state.currentRows || []).forEach((row) => {
          const id = Number(row.id);
          if (shouldCheck) state.selectedContractsMap.set(id, row);
          else state.selectedContractsMap.delete(id);
        });
        document.querySelectorAll('#contracts-tbody .js-row-check').forEach((cb) => {
          cb.checked = shouldCheck;
        });
        syncSelectionUi();
      });
    }

    const bulkBtn = document.getElementById('btn-bulk-delete-contracts');
    if (bulkBtn) {
      bulkBtn.addEventListener('click', () => {
        const targets = Array.from(state.selectedContractsMap.values());
        openDeleteConfirmModal(targets);
      });
    }

    const confirmBtn = document.getElementById('btn-confirm-delete');
    confirmBtn.addEventListener('click', async () => {
      const targets = state.pendingDeleteTargets || [];
      if (!targets.length) return;
      const ids = targets.map((c) => Number(c.id));
      confirmBtn.disabled = true;
      try {
        if (ids.length === 1) {
          await apiFetch(`/api/admin/contracts/${ids[0]}`, { method: 'DELETE' });
        } else {
          await apiFetch('/api/admin/contracts/bulk-delete', {
            method: 'POST',
            body: JSON.stringify({ ids })
          });
        }

        ids.forEach((id) => state.selectedContractsMap.delete(id));
        if (state.activeContractDetail && ids.includes(Number(state.activeContractDetail.contract.id))) {
          document.getElementById('contract-detail-modal').classList.add('hidden');
          state.activeContractDetail = null;
        }

        const remainingOnPage = (state.currentRows || []).filter((r) => !ids.includes(Number(r.id))).length;
        if (remainingOnPage === 0 && state.page > 1) {
          state.page -= 1;
        }

        close();
        showToast(ids.length === 1 ? 'ลบใบสัญญาเรียบร้อยแล้ว' : `ลบใบสัญญา ${ids.length} รายการเรียบร้อยแล้ว`);
        await loadStatsAndContracts();
      } catch (err) {
        showToast(err.message);
      } finally {
        confirmBtn.disabled = false;
      }
    });
  }

  function renderContractsTable(rows) {
    state.currentRows = rows || [];
    const tbody = document.getElementById('contracts-tbody');
    if (!rows.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align:center;padding:2.25rem;color:var(--ink-muted);">
            ยังไม่มีรายการใบสัญญาในหมวดนี้ กดปุ่ม <strong>"+ ออกลิงก์สัญญาใหม่"</strong> เพื่อเริ่มต้น
          </td>
        </tr>
      `;
      syncSelectionUi();
      return;
    }

    const rowMap = new Map();
    tbody.innerHTML = rows.map((c) => {
      const id = Number(c.id);
      rowMap.set(id, c);
      if (state.selectedContractsMap.has(id)) {
        state.selectedContractsMap.set(id, c);
      }
      const isChecked = state.selectedContractsMap.has(id);
      const shareUrl = `${window.location.origin}/c/${c.token}`;
      const effectiveIp = c.public_ip && c.public_ip !== c.signed_ip
        ? `${c.signed_ip} (${c.public_ip})`
        : (c.signed_ip || '-');

      const riskBadges = [];
      if (Number(c.same_ip_count) > 0) {
        riskBadges.push(`<span class="risk-tag">⚠ IP ซ้ำกับอีก ${c.same_ip_count} สัญญา</span>`);
      }
      if (Number(c.same_phone_count) > 0) {
        riskBadges.push(`<span class="risk-tag">⚠ เบอร์โทรซ้ำ ${c.same_phone_count} สัญญา</span>`);
      }

      const isDataLock = c.contract_type === 'data_lock';
      const typeBadgeHtml = isDataLock
        ? `<span class="type-badge type-badge-datalock">🔒 ห้ามเปลี่ยน/ผูกข้อมูล</span>`
        : `<span class="type-badge type-badge-installment">📄 ผ่อนชำระ</span>`;

      const dealText = isDataLock
        ? `
          <div>${typeBadgeHtml}</div>
          <div style="font-weight:600;margin-top:0.2rem;">${esc(c.account_code || c.game_name)}</div>
          <div style="font-size:0.79rem;color:var(--ink-secondary);">
            มูลค่า ฿${fmtMoney(c.total_price)} • สิ้นสุด: <strong>${esc(fmtThaiDate(c.data_change_date))}</strong>
          </div>
        `
        : (c.account_code || Number(c.total_price) > 0)
          ? `
            <div>${typeBadgeHtml}</div>
            <div style="font-weight:600;margin-top:0.2rem;">${esc(c.account_code || c.game_name)}</div>
            <div style="font-size:0.79rem;color:var(--ink-secondary);">
              รวม ฿${fmtMoney(c.total_price)} • ค้าง ฿${fmtMoney(c.remaining_balance)} (${c.paid_installments || 0}/${c.installment_count || 1} งวด)
            </div>
          `
          : `<div>${typeBadgeHtml}</div><span style="color:var(--ink-muted);font-size:0.82rem;">แบบฟอร์มยืนยันตัวตนทั่วไป</span>`;

      const buyerText = c.buyer_fullname
        ? `
          <div style="font-weight:600;">${esc(c.buyer_fullname)} (${esc(c.buyer_nickname || '-')})</div>
          <div style="font-size:0.79rem;color:var(--ink-secondary);">${esc(c.buyer_phone)} • ${esc(c.buyer_contact_channel)}</div>
          ${riskBadges.join(' ')}
        `
        : '<span style="color:var(--ink-muted);font-size:0.82rem;">รอลูกค้าเปิดลิงก์กรอกข้อมูล</span>';

      return `
        <tr>
          <td style="text-align:center;">
            <input type="checkbox" class="contract-row-check js-row-check" data-id="${id}" ${isChecked ? 'checked' : ''} aria-label="เลือกสัญญา ${esc(c.contract_no)}" />
          </td>
          <td>
            <div style="font-family:var(--font-mono);font-weight:600;font-size:0.84rem;">${esc(c.contract_no)}</div>
            <div style="font-size:0.76rem;color:var(--ink-muted);">${esc(fmtThaiDateTime(c.signed_at || c.created_at))}</div>
          </td>
          <td>${dealText}</td>
          <td>${buyerText}</td>
          <td>
            <div style="font-family:var(--font-mono);font-size:0.81rem;font-weight:600;color:var(--brand-navy);">${esc(effectiveIp)}</div>
            <div style="font-size:0.75rem;color:var(--ink-muted);">${esc(c.device_summary || `บันทึก ${c.log_count || 0} เหตุการณ์`)}</div>
          </td>
          <td>${statusPillHtml(c.status, c.contract_type)}</td>
          <td>
            <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm js-open-detail" data-id="${id}">เปิดดู</button>
              <button type="button" class="btn btn-outline btn-sm js-copy-link" data-url="${esc(shareUrl)}">คัดลอกลิงก์</button>
              <button type="button" class="btn btn-danger-outline btn-sm js-delete-row" data-id="${id}" title="ลบใบสัญญานี้">ลบ</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.js-row-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.dataset.id);
        const row = rowMap.get(id);
        if (cb.checked && row) state.selectedContractsMap.set(id, row);
        else state.selectedContractsMap.delete(id);
        syncSelectionUi();
      });
    });

    tbody.querySelectorAll('.js-open-detail').forEach((btn) => {
      btn.addEventListener('click', () => openContractDetail(Number(btn.dataset.id)));
    });

    tbody.querySelectorAll('.js-copy-link').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.url);
          showToast('คัดลอกลิงก์ใบสัญญาเรียบร้อย');
        } catch {
          prompt('คัดลอกลิงก์:', btn.dataset.url);
        }
      });
    });

    tbody.querySelectorAll('.js-delete-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = rowMap.get(Number(btn.dataset.id));
        if (row) openDeleteConfirmModal([row]);
      });
    });

    syncSelectionUi();
  }

  // --- Contract Detail Modal ---
  async function openContractDetail(id) {
    try {
      const data = await apiFetch(`/api/admin/contracts/${id}`);
      state.activeContractDetail = data;
      const c = data.contract;
      const isDataLock = c.contract_type === 'data_lock';

      document.getElementById('detail-modal-title').textContent = `ใบสัญญาเลขที่ ${c.contract_no}`;
      document.getElementById('detail-modal-status').innerHTML = statusPillHtml(c.status, c.contract_type);

      const statusSelect = document.getElementById('detail-status-select');
      statusSelect.innerHTML = isDataLock
        ? `
          <option value="pending">รอลูกค้าลงนาม (Pending)</option>
          <option value="signed">มีผลบังคับใช้ • รอวันเปลี่ยนข้อมูล (Signed)</option>
          <option value="completed">สิ้นสุดสัญญา • เปลี่ยนข้อมูลแล้ว (Completed)</option>
          <option value="defaulted">ผิดสัญญา / ดึงคืน / ระงับ (Defaulted)</option>
        `
        : `
          <option value="pending">รอลูกค้าลงนาม (Pending)</option>
          <option value="signed">กำลังผ่อนชำระ (Signed)</option>
          <option value="completed">ผ่อนชำระครบแล้ว (Completed)</option>
          <option value="defaulted">ผิดนัดชำระ / ระงับ (Defaulted)</option>
        `;
      statusSelect.value = c.status;

      document.getElementById('detail-paid-installments-group').classList.toggle('hidden', isDataLock);
      document.getElementById('detail-data-change-date-group').classList.toggle('hidden', !isDataLock);
      document.getElementById('detail-paid-installments').value = c.paid_installments || 0;
      document.getElementById('detail-data-change-date').value = c.data_change_date || '';
      document.getElementById('detail-admin-notes').value = c.admin_notes || '';

      // Related IP / Phone warning
      const relBox = document.getElementById('detail-related-warning');
      if (data.related_contracts && data.related_contracts.length > 0) {
        const items = data.related_contracts.map((rc) =>
          `<li><button type="button" class="text-link-btn js-jump-contract" data-id="${rc.id}" style="color:var(--status-crimson);">${esc(rc.contract_no)}</button> — ผู้ทำสัญญา: ${esc(rc.buyer_fullname || '-')} (โทร: ${esc(rc.buyer_phone || '-')}, IP: <code>${esc(rc.signed_ip || '-')}</code>) [${esc(statusLabel(rc.status, rc.contract_type))}]</li>`
        ).join('');
        relBox.innerHTML = `
          <strong>⚠ ตรวจพบข้อมูล IP Address หรือเบอร์โทรศัพท์ตรงกับใบสัญญาอื่นในระบบ (${data.related_contracts.length} รายการ):</strong>
          <ul style="margin:0.4rem 0 0;padding-left:1.25rem;">${items}</ul>
        `;
        relBox.classList.remove('hidden');
        relBox.querySelectorAll('.js-jump-contract').forEach((b) => {
          b.addEventListener('click', () => openContractDetail(Number(b.dataset.id)));
        });
      } else {
        relBox.classList.add('hidden');
      }

      // IP Logs
      const logsTbody = document.getElementById('detail-ip-logs-tbody');
      if (!data.ip_logs || !data.ip_logs.length) {
        logsTbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--ink-muted);">ยังไม่มีประวัติการเข้าชม</td></tr>';
      } else {
        const eventMap = {
          CREATED: 'แอดมินสร้างลิงก์สัญญา',
          VIEWED: 'ลูกค้าเปิดดูลิงก์สัญญา',
          SIGNED: 'ลูกค้าลงนามสัญญาสำเร็จ',
          UNLOCKED: 'ยืนยันเลขท้ายเบอร์โทรเปิดดูใบสัญญา',
          VERIFIED: 'ตรวจสอบความถูกต้องสัญญา'
        };
        logsTbody.innerHTML = data.ip_logs.map((l) => `
          <tr>
            <td><strong>${esc(eventMap[l.event_type] || l.event_type)}</strong></td>
            <td style="font-family:var(--font-mono);font-weight:600;color:var(--brand-navy);">${esc(l.ip_address)}</td>
            <td style="font-family:var(--font-mono);font-size:0.77rem;">${esc(l.public_ip || l.forwarded_for || '-')}</td>
            <td style="max-width:280px;word-break:break-word;color:var(--ink-secondary);font-size:0.76rem;">${esc(l.user_agent || '-')}</td>
            <td style="white-space:nowrap;">${esc(fmtThaiDateTime(l.created_at))}</td>
          </tr>
        `).join('');
      }

      // Admin-Only ID Card Comparison (Watermarked vs Unwatermarked Raw)
      const compareSection = document.getElementById('detail-id-compare-section');
      if (c.id_card_image || c.id_card_raw_image) {
        const watermarkedBox = c.id_card_image
          ? `
            <div class="admin-id-card-box">
              <div class="admin-id-card-header">
                <strong style="font-size:0.86rem;">ฉบับคาดลายน้ำ (แสดงบนใบสัญญาลูกค้า)</strong>
                <a class="btn btn-outline btn-sm" href="${c.id_card_image}" download="${esc(c.contract_no)}-id-watermarked.jpg">ดาวน์โหลด</a>
              </div>
              <img src="${c.id_card_image}" alt="รูปบัตรประชาชนคาดลายน้ำ" />
            </div>
          `
          : '';

        const rawBox = c.id_card_raw_image
          ? `
            <div class="admin-id-card-box is-raw">
              <div class="admin-id-card-header">
                <strong style="font-size:0.86rem;color:var(--brand-navy);">ฉบับไร้ลายน้ำ (เฉพาะหลังบ้านแอดมิน)</strong>
                <a class="btn btn-primary btn-sm" href="${c.id_card_raw_image}" download="${esc(c.contract_no)}-id-raw.jpg">ดาวน์โหลดไร้ลายน้ำ</a>
              </div>
              <img src="${c.id_card_raw_image}" alt="รูปบัตรประชาชนไร้ลายน้ำ" />
              <div class="field-hint">จัดเก็บเฉพาะหลังบ้านเพื่อให้แอดมินตรวจสอบตัวอักษรหรือเลขบนบัตรได้ชัดเจนโดยไม่ถูกลายน้ำบัง</div>
            </div>
          `
          : `
            <div class="admin-id-card-box">
              <div class="admin-id-card-header">
                <strong style="font-size:0.86rem;color:var(--ink-secondary);">ฉบับไร้ลายน้ำ (เฉพาะหลังบ้านแอดมิน)</strong>
              </div>
              <div class="field-hint" style="padding:1.25rem 0.5rem;text-align:center;">
                สัญญานี้ถูกบันทึกก่อนเปิดใช้งานระบบจัดเก็บรูปไร้ลายน้ำ หรือลูกค้าไม่ได้อัปโหลดรูปเอกสาร
              </div>
            </div>
          `;

        compareSection.innerHTML = `
          <h3 style="margin:0 0 0.55rem;font-size:0.98rem;">รูปเอกสารยืนยันตัวตน (เปรียบเทียบแบบคาดลายน้ำ / ไร้ลายน้ำ — เฉพาะแอดมิน)</h3>
          <div class="admin-id-compare-grid">
            ${watermarkedBox}
            ${rawBox}
          </div>
        `;
        compareSection.classList.remove('hidden');
      } else {
        compareSection.innerHTML = '';
        compareSection.classList.add('hidden');
      }

      // Contract Preview
      const togglePhoto = document.getElementById('detail-toggle-id-photo');
      const idPhotoLabel = document.getElementById('detail-id-photo-label');
      const toggleRawPhoto = document.getElementById('detail-toggle-raw-photo');
      const rawPhotoLabel = document.getElementById('detail-raw-photo-label');
      const previewEl = document.getElementById('detail-contract-preview');

      toggleRawPhoto.checked = false;
      if (idPhotoLabel) idPhotoLabel.classList.toggle('hidden', isDataLock);
      rawPhotoLabel.classList.toggle('hidden', isDataLock || !c.id_card_raw_image);

      const renderPreview = () => {
        const useRaw = Boolean(!isDataLock && c.id_card_raw_image && toggleRawPhoto.checked);
        previewEl.innerHTML = renderContractDocumentHtml(c, state.shopName, !isDataLock && togglePhoto.checked, useRaw);
      };
      togglePhoto.onchange = renderPreview;
      toggleRawPhoto.onchange = renderPreview;
      renderPreview();

      document.getElementById('contract-detail-modal').classList.remove('hidden');
    } catch (err) {
      showToast(err.message);
    }
  }

  function setupDetailModalActions() {
    const modal = document.getElementById('contract-detail-modal');
    document.getElementById('btn-close-detail-modal').addEventListener('click', () => {
      modal.classList.add('hidden');
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });

    document.getElementById('btn-save-contract-patch').addEventListener('click', async () => {
      if (!state.activeContractDetail) return;
      const cur = state.activeContractDetail.contract;
      const id = cur.id;
      const isDataLock = cur.contract_type === 'data_lock';
      const patchBody = {
        status: document.getElementById('detail-status-select').value,
        paid_installments: document.getElementById('detail-paid-installments').value,
        admin_notes: document.getElementById('detail-admin-notes').value
      };
      if (isDataLock) {
        patchBody.data_change_date = document.getElementById('detail-data-change-date').value;
      }

      try {
        const res = await apiFetch(`/api/admin/contracts/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patchBody)
        });
        state.activeContractDetail.contract = res.contract;
        document.getElementById('detail-modal-status').innerHTML = statusPillHtml(res.contract.status, res.contract.contract_type);
        const useRaw = Boolean(!isDataLock && res.contract.id_card_raw_image && document.getElementById('detail-toggle-raw-photo').checked);
        document.getElementById('detail-contract-preview').innerHTML = renderContractDocumentHtml(
          res.contract,
          state.shopName,
          !isDataLock && document.getElementById('detail-toggle-id-photo').checked,
          useRaw
        );
        showToast('บันทึกสถานะและข้อมูลสัญญาเรียบร้อย');
        loadStatsAndContracts();
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById('btn-detail-copy-link').addEventListener('click', async () => {
      if (!state.activeContractDetail) return;
      const url = state.activeContractDetail.share_url;
      try {
        await navigator.clipboard.writeText(url);
        showToast('คัดลอกลิงก์ใบสัญญาเรียบร้อย');
      } catch {
        prompt('คัดลอกลิงก์:', url);
      }
    });

    document.getElementById('btn-detail-export-png').addEventListener('click', async () => {
      if (!state.activeContractDetail) return;
      const c = state.activeContractDetail.contract;
      const isDataLock = c.contract_type === 'data_lock';
      const includePhoto = !isDataLock && document.getElementById('detail-toggle-id-photo').checked;
      const useRaw = Boolean(
        !isDataLock &&
        c.id_card_raw_image &&
        document.getElementById('detail-toggle-raw-photo').checked
      );
      showToast('กำลังสร้างไฟล์รูปภาพ PNG...');
      await exportContractPng(c, state.shopName, includePhoto, useRaw);
    });

    document.getElementById('btn-detail-export-pdf').addEventListener('click', async () => {
      if (!state.activeContractDetail) return;
      const c = state.activeContractDetail.contract;
      const isDataLock = c.contract_type === 'data_lock';
      const includePhoto = !isDataLock && document.getElementById('detail-toggle-id-photo').checked;
      const useRaw = Boolean(
        !isDataLock &&
        c.id_card_raw_image &&
        document.getElementById('detail-toggle-raw-photo').checked
      );
      showToast('กำลังสร้างไฟล์เอกสาร PDF...');
      await exportContractPdf(c, state.shopName, includePhoto, useRaw);
    });

    document.getElementById('btn-delete-contract').addEventListener('click', () => {
      if (!state.activeContractDetail) return;
      openDeleteConfirmModal([state.activeContractDetail.contract]);
    });
  }

  // --- Create Contract Link Form ---
  function setupCreateContractForm() {
    const typeRadios = Array.from(document.querySelectorAll('input[name="create_contract_type"]'));
    const cardInstallment = document.getElementById('card-type-installment');
    const cardDataLock = document.getElementById('card-type-datalock');
    const installmentOnlyEls = Array.from(document.querySelectorAll('#create-contract-form .js-installment-only'));
    const dataChangeGroup = document.getElementById('create-data-change-date-group');
    const dataChangeInput = document.getElementById('create-data-change-date');
    const scheduleSelect = document.getElementById('create-payment-schedule');
    const specialTermsGroup = document.getElementById('create-special-terms-group');
    const specialTermsInput = document.getElementById('create-special-terms');
    const detailsLabel = document.getElementById('create-account-details-label');
    const detailsInput = document.getElementById('create-account-details');
    const totalLabel = document.getElementById('create-total-price-label');

    const totalIn = document.getElementById('create-total-price');
    const downPctIn = document.getElementById('create-down-payment-percent');
    const downCalcEl = document.getElementById('create-down-payment-calc');
    const countIn = document.getElementById('create-installment-count');
    const amountIn = document.getElementById('create-installment-amount');
    const previewEl = document.getElementById('create-calc-preview');

    function getSelectedType() {
      const checked = typeRadios.find((r) => r.checked);
      return checked && checked.value === 'data_lock' ? 'data_lock' : 'installment';
    }

    function computeDownPayment() {
      const total = Math.max(0, Number(totalIn.value || 0));
      const pct = Math.min(100, Math.max(0, Number(downPctIn.value || 0)));
      const down = Math.round(total * pct) / 100;
      return { total, pct, down };
    }

    function refreshPreviewText() {
      const cType = getSelectedType();
      const { total, pct, down } = computeDownPayment();
      if (cType === 'data_lock') {
        const dStr = dataChangeInput.value ? fmtThaiDate(dataChangeInput.value) : 'กรุณาเลือกวันที่เปลี่ยนข้อมูลได้';
        previewEl.textContent = `สัญญาห้ามเปลี่ยน/ผูกข้อมูลไอดี • มูลค่าซื้อขาย ฿${fmtMoney(total)} • สิ้นสุดสัญญาวันที่: ${dStr}`;
        return;
      }
      const count = Math.max(1, parseInt(countIn.value || 1, 10));
      const rem = Math.max(0, Math.round((total - down) * 100) / 100);
      downCalcEl.textContent = `คิดเป็น ฿${fmtMoney(down)} บาท`;
      previewEl.textContent = `เงินดาวน์ ${pct}% (฿${fmtMoney(down)}) • ยอดค้างผ่อนคงเหลือ: ฿${fmtMoney(rem)} (${count} งวด × ฿${fmtMoney(amountIn.value || 0)})`;
    }

    function recalc() {
      const { total, down } = computeDownPayment();
      const count = Math.max(1, parseInt(countIn.value || 1, 10));
      const rem = Math.max(0, Math.round((total - down) * 100) / 100);
      const per = Math.ceil((rem / count) * 100) / 100;
      amountIn.value = per;
      refreshPreviewText();
    }

    function syncTypeFormMode() {
      const isDataLock = getSelectedType() === 'data_lock';
      cardInstallment.classList.toggle('is-active', !isDataLock);
      cardDataLock.classList.toggle('is-active', isDataLock);

      installmentOnlyEls.forEach((el) => el.classList.toggle('hidden', isDataLock));
      dataChangeGroup.classList.toggle('hidden', !isDataLock);
      dataChangeInput.required = isDataLock;
      scheduleSelect.required = !isDataLock;

      specialTermsGroup.className = isDataLock ? 'field-group col-12' : 'field-group col-6';

      if (isDataLock) {
        totalLabel.innerHTML = 'มูลค่าการซื้อขายไอดี (บาท) <span class="req-star">*</span>';
        detailsLabel.textContent = 'รายละเอียดไอดี / ข้อมูลที่ยังเชื่อมอยู่กับลูกค้า';
        detailsInput.placeholder = 'เช่น ไอดีติดคูลดาวน์เปลี่ยนเบอร์/อีเมล เชื่อมข้อมูลลูกค้าไว้ชั่วคราวห้ามเปลี่ยนหรือผูกข้อมูลเพิ่มจนถึงวันครบกำหนด';
        specialTermsInput.placeholder = 'เช่น เมื่อถึงกำหนดวันที่เปลี่ยนข้อมูลได้ ลูกค้าตกลงให้ความร่วมมือรับรหัส OTP เพื่อเปลี่ยนข้อมูลทันที';
      } else {
        totalLabel.innerHTML = 'ราคาซื้อขายรวม (บาท) <span class="req-star">*</span>';
        detailsLabel.textContent = 'รายละเอียดไอดี / ข้อมูลการผูกบัญชี';
        detailsInput.placeholder = 'เช่น ผูก Garena สะอาด ส่งมอบข้อมูลเปลี่ยนรหัสทั้งหมดเมื่อผ่อนชำระครบทุกงวด';
        specialTermsInput.placeholder = 'เช่น หากค้างชำระเกิน 7 วัน ทางร้านขอสงวนสิทธิ์ระงับการใช้งานไอดี';
      }

      refreshPreviewText();
    }

    typeRadios.forEach((r) => r.addEventListener('change', syncTypeFormMode));
    dataChangeInput.addEventListener('change', refreshPreviewText);
    dataChangeInput.addEventListener('input', refreshPreviewText);
    totalIn.addEventListener('input', recalc);
    downPctIn.addEventListener('input', recalc);
    countIn.addEventListener('input', recalc);
    amountIn.addEventListener('input', refreshPreviewText);

    // Run initial calculation & mode sync immediately on load
    recalc();
    syncTypeFormMode();

    document.getElementById('create-contract-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cType = getSelectedType();
      if (cType === 'data_lock' && !dataChangeInput.value) {
        showToast('กรุณาเลือกวันที่สามารถเปลี่ยนข้อมูลไอดีได้ (วันสิ้นสุดสัญญา)');
        dataChangeInput.focus();
        return;
      }

      const btn = document.getElementById('btn-create-contract-submit');
      btn.disabled = true;
      try {
        const { total, pct, down } = computeDownPayment();
        const res = await apiFetch('/api/admin/contracts', {
          method: 'POST',
          body: JSON.stringify({
            contract_type: cType,
            game_name: document.getElementById('create-game-name').value,
            account_code: document.getElementById('create-account-code').value,
            account_details: document.getElementById('create-account-details').value,
            total_price: total,
            down_payment_percent: pct,
            down_payment: down,
            installment_count: countIn.value,
            installment_amount: amountIn.value,
            payment_schedule: document.getElementById('create-payment-schedule').value,
            data_change_date: cType === 'data_lock' ? dataChangeInput.value : '',
            special_terms: document.getElementById('create-special-terms').value,
            admin_notes: document.getElementById('create-admin-notes').value
          })
        });

        const c = res.contract;
        const shareBox = document.getElementById('created-share-box');
        document.getElementById('created-share-url').value = res.share_url;
        document.getElementById('btn-open-created-url').href = res.share_url;

        const msgTemplate = c.contract_type === 'data_lock'
          ? [
              `🔒 ใบสัญญาสำหรับลูกค้า ร้านค้า Jellybet (ข้อตกลงห้ามเปลี่ยน/ผูกข้อมูลระหว่างรอวันเปลี่ยนข้อมูล)`,
              `เลขที่สัญญา: ${c.contract_no}`,
              `รายการไอดี: ${c.account_code || c.game_name}`,
              `มูลค่าซื้อขาย: ฿${fmtMoney(c.total_price)}`,
              `วันสิ้นสุดสัญญา (วันที่เปลี่ยนข้อมูลได้): ${fmtThaiDate(c.data_change_date)}`,
              ``,
              `รบกวนลูกค้ากดลิงก์ด้านล่างเพื่อกรอกข้อมูลและลงลายมือชื่อรับรองว่าจะไม่นำไอดีไปเปลี่ยนหรือผูกข้อมูลเพิ่มเติมจนถึงวันเปลี่ยนข้อมูลได้ครับ:`,
              res.share_url
            ].join('\n')
          : [
              `📄 ใบสัญญาสำหรับลูกค้า ร้านค้า Jellybet`,
              `เลขที่สัญญา: ${c.contract_no}`,
              `รายการไอดี: ${c.account_code || c.game_name}`,
              `ราคาเต็ม: ฿${fmtMoney(c.total_price)} | เงินดาวน์: ฿${fmtMoney(c.down_payment)} (${pct}%)`,
              `ยอดค้างผ่อน: ฿${fmtMoney(c.remaining_balance)} (${c.installment_count} งวด × งวดละ ฿${fmtMoney(c.installment_amount)})`,
              c.payment_schedule ? `รอบการผ่อนชำระ: ${c.payment_schedule}` : null,
              ``,
              `รบกวนลูกค้ากดลิงก์ด้านล่างเพื่อกรอกข้อมูลยืนยันตัวตน คาดลายน้ำบัตรประชาชน และเซ็นลายมือชื่ออิเล็กทรอนิกส์ครับ:`,
              res.share_url
            ].filter((line) => line !== null).join('\n');

        document.getElementById('created-chat-template').value = msgTemplate;
        shareBox.classList.remove('hidden');
        shareBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        showToast('ออกลิงก์ใบสัญญาใหม่สำเร็จ!');
        if (window.BunnyFX) {
          window.BunnyFX.celebrate();
          window.BunnyFX.say('ได้ลิงก์ใหม่แล้ว~ คัดลอกส่งให้ลูกค้าได้เลยค่ะ 🐰', 5000);
        }
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btn-copy-created-url').addEventListener('click', async () => {
      const val = document.getElementById('created-share-url').value;
      await navigator.clipboard.writeText(val);
      showToast('คัดลอกลิงก์ใบสัญญาแล้ว');
    });

    document.getElementById('btn-copy-chat-template').addEventListener('click', async () => {
      const val = document.getElementById('created-chat-template').value;
      await navigator.clipboard.writeText(val);
      showToast('คัดลอกข้อความสำหรับส่งแชทลูกค้าแล้ว');
    });
  }

  // --- Settings & Webhooks ---
  async function loadSettings() {
    try {
      const s = await apiFetch('/api/admin/settings');
      state.shopName = s.shop_name || state.shopName;
      document.getElementById('admin-header-shop-name').textContent = state.shopName;
      document.getElementById('set-shop-name').value = s.shop_name || '';
      document.getElementById('set-shop-contact').value = s.shop_contact || '';
      document.getElementById('set-watermark-text').value = s.watermark_text || '';
      document.getElementById('set-allow-walkin').checked = Boolean(s.allow_walkin);
      const reqIdEl = document.getElementById('set-require-id-photo');
      if (reqIdEl) reqIdEl.checked = s.require_id_photo !== false;
      document.getElementById('set-discord-webhook').value = s.discord_webhook_url || '';
      document.getElementById('set-line-channel-token').value = s.line_channel_token || '';
      document.getElementById('set-line-target-id').value = s.line_target_id || '';
      document.getElementById('set-line-notify-token').value = s.line_notify_token || '';
      document.getElementById('set-new-password').value = '';
      if (s.using_default_password !== undefined) {
        updateDefaultPasswordBanner(Boolean(s.using_default_password));
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function setupSettingsForm() {
    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const reqIdEl = document.getElementById('set-require-id-photo');
        const res = await apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            shop_name: document.getElementById('set-shop-name').value,
            shop_contact: document.getElementById('set-shop-contact').value,
            watermark_text: document.getElementById('set-watermark-text').value,
            allow_walkin: document.getElementById('set-allow-walkin').checked,
            require_id_photo: reqIdEl ? reqIdEl.checked : true,
            discord_webhook_url: document.getElementById('set-discord-webhook').value,
            line_channel_token: document.getElementById('set-line-channel-token').value,
            line_target_id: document.getElementById('set-line-target-id').value,
            line_notify_token: document.getElementById('set-line-notify-token').value,
            new_password: document.getElementById('set-new-password').value
          })
        });
        if (res.token) {
          state.token = res.token;
          safeStorage.set('rov_admin_token', res.token);
        }
        if (res.using_default_password !== undefined) {
          updateDefaultPasswordBanner(Boolean(res.using_default_password));
        }
        state.shopName = document.getElementById('set-shop-name').value.trim() || state.shopName;
        document.getElementById('admin-header-shop-name').textContent = state.shopName;
        document.getElementById('set-new-password').value = '';
        showToast('บันทึกการตั้งค่าร้านค้าเรียบร้อยแล้ว');
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById('btn-test-discord').addEventListener('click', async () => {
      try {
        const res = await apiFetch('/api/admin/test-webhook', {
          method: 'POST',
          body: JSON.stringify({
            channel: 'discord',
            discord_webhook_url: document.getElementById('set-discord-webhook').value
          })
        });
        showToast(res.message);
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById('btn-test-line').addEventListener('click', async () => {
      try {
        const res = await apiFetch('/api/admin/test-webhook', {
          method: 'POST',
          body: JSON.stringify({
            channel: 'line',
            line_channel_token: document.getElementById('set-line-channel-token').value,
            line_target_id: document.getElementById('set-line-target-id').value,
            line_notify_token: document.getElementById('set-line-notify-token').value
          })
        });
        showToast(res.message);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  // --- Auth & Init ---
  function setupAuthAndFilters() {
    document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('login-error-box');
      errBox.classList.add('hidden');
      try {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            password: document.getElementById('admin-password-input').value
          })
        });
        const data = await res.json();
        if (!res.ok) {
          errBox.textContent = data.error || 'รหัสผ่านไม่ถูกต้อง';
          errBox.classList.remove('hidden');
          return;
        }
        state.token = data.token;
        safeStorage.set('rov_admin_token', data.token);
        updateDefaultPasswordBanner(Boolean(data.using_default_password));
        document.getElementById('admin-password-input').value = '';
        showWorkspace();
        switchTab('contracts');
      } catch {
        errBox.textContent = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้';
        errBox.classList.remove('hidden');
      }
    });

    logoutBtn.addEventListener('click', async () => {
      await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
      state.token = '';
      safeStorage.remove('rov_admin_token');
      showLogin();
    });

    const jumpPwBtn = document.getElementById('btn-jump-change-pw');
    if (jumpPwBtn) {
      jumpPwBtn.addEventListener('click', () => {
        switchTab('settings');
        setTimeout(() => {
          const pwIn = document.getElementById('set-new-password');
          if (pwIn) {
            pwIn.scrollIntoView({ behavior: 'smooth', block: 'center' });
            pwIn.focus();
          }
        }, 120);
      });
    }

    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('btn-quick-go-create').addEventListener('click', () => switchTab('create'));
    document.getElementById('btn-refresh-contracts').addEventListener('click', loadStatsAndContracts);

    let searchTimer = null;
    document.getElementById('search-contracts-input').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.page = 1;
        loadContractsPage();
      }, 260);
    });
    document.getElementById('filter-status-select').addEventListener('change', () => {
      state.page = 1;
      loadContractsPage();
    });
    const filterTypeEl = document.getElementById('filter-type-select');
    if (filterTypeEl) {
      filterTypeEl.addEventListener('change', () => {
        state.page = 1;
        loadContractsPage();
      });
    }

    const prevBtn = document.getElementById('btn-page-prev');
    const nextBtn = document.getElementById('btn-page-next');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.page > 1) {
          state.page--;
          loadContractsPage();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (state.page < state.totalPages) {
          state.page++;
          loadContractsPage();
        }
      });
    }
  }

  async function init() {
    setupAuthAndFilters();
    setupDeleteConfirmModal();
    setupDetailModalActions();
    setupCreateContractForm();
    setupSettingsForm();

    try {
      const me = await apiFetch('/api/admin/me');
      state.shopName = me.shop_name || state.shopName;
      document.getElementById('admin-header-shop-name').textContent = state.shopName;
      updateDefaultPasswordBanner(Boolean(me.using_default_password));
      showWorkspace();
      loadStatsAndContracts();
    } catch {
      showLogin();
    }
  }

  init();
})();
