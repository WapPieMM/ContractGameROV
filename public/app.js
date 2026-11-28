(function () {
  const {
    esc,
    fmtMoney,
    fmtThaiDate,
    fmtThaiDateTime,
    statusLabel,
    detectInAppBrowser,
    openExternalBrowser,
    renderContractDocumentHtml,
    exportContractPng,
    exportContractPdf,
    showToast
  } = window.ContractRenderer;

  const safeSession = {
    get(k) { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
    remove(k) { try { sessionStorage.removeItem(k); } catch {} }
  };

  const state = {
    mode: 'walkin', // 'walkin' | 'token'
    token: null,
    shopName: 'ร้านซื้อขาย-ผ่อนไอดีเกม RoV',
    watermarkText: 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV กับทางร้านเท่านั้น ห้ามนำไปใช้ทำธุรกรรมอื่น',
    requireIdPhoto: true,
    detectedIp: '',
    clientPublicIp: '',
    deviceSummary: '',
    currentContract: null,

    // ID Card Studio
    idBaseImage: null,
    redactStrokes: [],
    currentRedactStroke: null,
    hasIdImage: false,

    // Signature Pad
    sigStrokes: [],
    currentSigStroke: null,
    inkColor: '#134490',
    signerNameManuallyEdited: false
  };

  // DOM Elements
  const elLoading = document.getElementById('state-loading');
  const elError = document.getElementById('state-error');
  const elFormView = document.getElementById('form-view');
  const elSignedView = document.getElementById('signed-view');
  const elLiveIpBadge = document.getElementById('live-ip-badge');
  const elHeaderShopName = document.getElementById('header-shop-name');
  const elHeaderShopSub = document.getElementById('header-shop-sub');

  function getDraftStorageKey() {
    return `rov_form_draft_${state.token || 'walkin'}`;
  }

  function getUnlockStorageKey(tok) {
    return `rov_unlock_tok_${tok || state.token || ''}`;
  }

  const DRAFT_FIELD_IDS = [
    'walkin-account-code', 'walkin-schedule', 'walkin-total-price',
    'walkin-down-payment-percent', 'walkin-installment-count', 'walkin-installment-amount',
    'buyer-fullname', 'buyer-nickname', 'buyer-dob', 'buyer-age',
    'buyer-phone', 'contact-facebook', 'contact-line', 'contact-instagram', 'contact-x',
    'id-doc-type', 'id-doc-fullname',
    'bank-name', 'bank-account-no', 'bank-account-name',
    'emergency-name', 'emergency-relation', 'emergency-phone', 'emergency-aware',
    'edu-school', 'edu-grade', 'signer-printed-name'
  ];

  function normalizePersonName(raw) {
    let s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    const prefixes = [
      'ว่าที่ร้อยตรีหญิง', 'ว่าที่ร้อยตรี', 'ว่าที่ ร.ต.หญิง', 'ว่าที่ ร.ต.',
      'เด็กชาย', 'เด็กหญิง', 'นางสาว', 'น.ส.', 'ด.ช.', 'ด.ญ.',
      'นาย', 'นาง', 'คุณ', 'mr.', 'mrs.', 'ms.', 'miss', 'mr ', 'mrs ', 'ms '
    ];
    for (const p of prefixes) {
      if (s.startsWith(p)) {
        s = s.slice(p.length).trim();
        break;
      }
    }
    return s.replace(/[\s.\-_]+/g, '');
  }

  function saveFormDraft() {
    const draft = {};
    let hasAny = false;
    for (const id of DRAFT_FIELD_IDS) {
      const el = document.getElementById(id);
      if (!el) continue;
      const val = String(el.value || '');
      if (val && id !== 'id-doc-type') hasAny = true;
      draft[id] = val;
    }
    if (hasAny) {
      safeSession.set(getDraftStorageKey(), JSON.stringify(draft));
    }
  }

  function restoreFormDraft() {
    const raw = safeSession.get(getDraftStorageKey());
    if (!raw) return;
    try {
      const draft = JSON.parse(raw);
      let restoredCount = 0;
      for (const id of DRAFT_FIELD_IDS) {
        if (draft[id] !== undefined && draft[id] !== '') {
          const el = document.getElementById(id);
          if (el && (!el.value || id === 'walkin-down-payment-percent' || id === 'walkin-installment-count')) {
            el.value = draft[id];
            if (id !== 'id-doc-type' && id !== 'walkin-down-payment-percent' && id !== 'walkin-installment-count') {
              restoredCount++;
            }
          }
        }
      }
      if (restoredCount > 0) {
        const pill = document.getElementById('draft-restored-pill');
        if (pill) pill.classList.remove('hidden');
        const ageInput = document.getElementById('buyer-age');
        if (ageInput) ageInput.dispatchEvent(new Event('input'));
        const wTotal = document.getElementById('walkin-total-price');
        if (wTotal) wTotal.dispatchEvent(new Event('input'));
        const bankIn = document.getElementById('bank-account-name');
        if (bankIn) bankIn.dispatchEvent(new Event('input'));
      }
    } catch {}
  }

  function clearFormDraft() {
    safeSession.remove(getDraftStorageKey());
    const pill = document.getElementById('draft-restored-pill');
    if (pill) pill.classList.add('hidden');
  }

  function updateRequireIdBadge() {
    const badge = document.getElementById('id-photo-req-badge');
    if (badge) badge.classList.toggle('hidden', !state.requireIdPhoto);
  }

  function setupInAppBrowserBanner() {
    const inApp = detectInAppBrowser ? detectInAppBrowser() : '';
    const banner = document.getElementById('inapp-browser-banner');
    if (!inApp || !banner) return;
    if (safeSession.get('rov_dismiss_inapp') === '1') return;

    const nameEl = document.getElementById('inapp-browser-name');
    if (nameEl) nameEl.textContent = inApp;
    banner.classList.remove('hidden');

    document.getElementById('btn-open-external-browser').addEventListener('click', () => {
      openExternalBrowser(window.location.href);
    });
    document.getElementById('btn-dismiss-inapp-banner').addEventListener('click', () => {
      banner.classList.add('hidden');
      safeSession.set('rov_dismiss_inapp', '1');
    });
  }

  function todayIsoDate() {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  async function detectPublicIpQuietly() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2400);
    try {
      const res = await fetch('https://api.ipify.org?format=json', { signal: controller.signal });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ip) {
          state.clientPublicIp = data.ip;
          updateIpBadge();
        }
      }
    } catch {
      // Quietly ignore when external IP lookup is unavailable
    } finally {
      clearTimeout(timer);
    }
  }

  function updateIpBadge() {
    const displayIp = (state.detectedIp === '127.0.0.1' && state.clientPublicIp)
      ? state.clientPublicIp
      : (state.detectedIp || state.clientPublicIp || 'บันทึกอัตโนมัติ');
    elLiveIpBadge.textContent = `IP: ${displayIp}`;
  }

  function showOnlySection(which) {
    elLoading.classList.add('hidden');
    elError.classList.add('hidden');
    elFormView.classList.add('hidden');
    elSignedView.classList.add('hidden');
    which.classList.remove('hidden');
  }

  // --- Age, Phone, Name Auto-Fill & Draft Auto-Save ---
  function setupFormHelpers() {
    const today = todayIsoDate();
    const verifInput = document.getElementById('verification-date');
    const signedDateDisplay = document.getElementById('signed-date-display');
    verifInput.value = today;
    signedDateDisplay.value = fmtThaiDate(today);

    const dobInput = document.getElementById('buyer-dob');
    const ageInput = document.getElementById('buyer-age');
    const minorWarn = document.getElementById('minor-age-warning');

    function checkMinorWarning() {
      const age = Number(ageInput.value);
      if (Number.isFinite(age) && age > 0 && age < 20) {
        minorWarn.classList.remove('hidden');
      } else {
        minorWarn.classList.add('hidden');
      }
    }

    function syncAgeFromDob() {
      if (!dobInput.value) return;
      const parts = dobInput.value.split('-');
      if (parts.length !== 3) return;
      let y = parseInt(parts[0], 10);
      const mo = parseInt(parts[1], 10) - 1;
      const da = parseInt(parts[2], 10);
      if (!Number.isFinite(y)) return;
      // Gracefully convert Buddhist Era (พ.ศ.) if user typed e.g. 2548
      if (y > 2400) y -= 543;
      const dob = new Date(y, mo, da);
      const now = new Date();
      if (!isNaN(dob.getTime())) {
        let age = now.getFullYear() - dob.getFullYear();
        const m = now.getMonth() - dob.getMonth();
        if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) {
          age--;
        }
        if (age >= 0 && age <= 110) {
          ageInput.value = age;
          checkMinorWarning();
        }
      }
    }

    dobInput.addEventListener('change', syncAgeFromDob);
    dobInput.addEventListener('input', syncAgeFromDob);
    ageInput.addEventListener('input', checkMinorWarning);

    const buyerNameInput = document.getElementById('buyer-fullname');
    const signerPrintedInput = document.getElementById('signer-printed-name');

    signerPrintedInput.addEventListener('input', () => {
      state.signerNameManuallyEdited = signerPrintedInput.value.trim().length > 0;
    });

    buyerNameInput.addEventListener('input', () => {
      if (!state.signerNameManuallyEdited) {
        signerPrintedInput.value = buyerNameInput.value;
      }
    });

    const idDocNameInput = document.getElementById('id-doc-fullname');
    const bankAccNameInput = document.getElementById('bank-account-name');
    const bankMatchHint = document.getElementById('bank-name-match-hint');

    function refreshBankNameMatchHint() {
      if (!bankMatchHint || !idDocNameInput || !bankAccNameInput) return;
      const idRaw = idDocNameInput.value.trim();
      const bankRaw = bankAccNameInput.value.trim();
      if (!bankRaw) {
        bankMatchHint.style.color = '';
        bankMatchHint.textContent = '* ระบบจะตรวจสอบให้ตรงกับชื่อ-นามสกุลบนบัตรประชาชนโดยอัตโนมัติ';
        return;
      }
      const normId = normalizePersonName(idRaw);
      const normBank = normalizePersonName(bankRaw);
      if (!normId) {
        bankMatchHint.style.color = 'var(--seal-gold)';
        bankMatchHint.textContent = '⚠ กรุณากรอกชื่อ-นามสกุลบนบัตรประชาชนด้านบนก่อนเพื่อตรวจสอบความตรงกัน';
      } else if (normId.length >= 3 && normBank === normId) {
        bankMatchHint.style.color = 'var(--status-emerald)';
        bankMatchHint.textContent = '✓ ชื่อเจ้าของบัญชีตรงกับชื่อ-นามสกุลบนบัตรประชาชน';
      } else {
        bankMatchHint.style.color = 'var(--status-crimson)';
        bankMatchHint.textContent = '✕ ชื่อเจ้าของบัญชีไม่ตรงกับชื่อบนบัตรประชาชน (อนุญาตเฉพาะบัญชีชื่อตรงกับบัตรเท่านั้น)';
      }
    }

    idDocNameInput.addEventListener('input', refreshBankNameMatchHint);
    bankAccNameInput.addEventListener('input', refreshBankNameMatchHint);

    document.getElementById('btn-copy-buyer-name').addEventListener('click', () => {
      const val = buyerNameInput.value.trim();
      if (!val) {
        showToast('กรุณากรอกชื่อ-นามสกุลผู้ซื้อในข้อ 1 ก่อน');
        buyerNameInput.focus();
        return;
      }
      idDocNameInput.value = val;
      if (!bankAccNameInput.value.trim()) {
        bankAccNameInput.value = val;
      }
      refreshBankNameMatchHint();
      saveFormDraft();
    });

    const copyIdToBankBtn = document.getElementById('btn-copy-id-name-to-bank');
    if (copyIdToBankBtn) {
      copyIdToBankBtn.addEventListener('click', () => {
        const val = idDocNameInput.value.trim() || buyerNameInput.value.trim();
        if (!val) {
          showToast('กรุณากรอกชื่อ-นามสกุลบนบัตรประชาชนก่อน');
          idDocNameInput.focus();
          return;
        }
        if (!idDocNameInput.value.trim()) idDocNameInput.value = val;
        bankAccNameInput.value = val;
        refreshBankNameMatchHint();
        saveFormDraft();
      });
    }

    // Walk-in installment auto calculator (down payment entered as %)
    const wTotal = document.getElementById('walkin-total-price');
    const wDownPct = document.getElementById('walkin-down-payment-percent');
    const wDownCalc = document.getElementById('walkin-down-payment-calc');
    const wCount = document.getElementById('walkin-installment-count');
    const wAmount = document.getElementById('walkin-installment-amount');

    function recalcWalkin() {
      const total = Math.max(0, Number(wTotal.value || 0));
      const pct = Math.min(100, Math.max(0, Number(wDownPct.value || 0)));
      const down = Math.round(total * pct) / 100;
      const count = Math.max(1, parseInt(wCount.value || 1, 10));
      const rem = Math.max(0, Math.round((total - down) * 100) / 100);
      if (wDownCalc) {
        wDownCalc.textContent = `= ฿${fmtMoney(down)} บาท`;
      }
      if (total > 0) {
        wAmount.value = Math.ceil((rem / count) * 100) / 100;
      } else {
        wAmount.value = '';
      }
    }

    wTotal.addEventListener('input', recalcWalkin);
    wDownPct.addEventListener('input', recalcWalkin);
    wCount.addEventListener('input', recalcWalkin);

    // Debounced auto-save draft to sessionStorage
    const form = document.getElementById('contract-form');
    let draftTimer = null;
    const scheduleSave = () => {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(saveFormDraft, 280);
    };
    form.addEventListener('input', scheduleSave);
    form.addEventListener('change', scheduleSave);

    const clearDraftBtn = document.getElementById('btn-clear-draft');
    if (clearDraftBtn) {
      clearDraftBtn.addEventListener('click', () => {
        clearFormDraft();
        form.reset();
        verifInput.value = today;
        signedDateDisplay.value = fmtThaiDate(today);
        recalcWalkin();
        showToast('ล้างข้อมูลที่จำไว้เรียบร้อยแล้ว');
      });
    }
  }

  // --- ID Card Redaction & Auto-Watermark Studio ---
  function setupIdCardStudio() {
    const fileInput = document.getElementById('id-file-input');
    const dropzone = document.getElementById('id-dropzone');
    const btnChoose = document.getElementById('btn-choose-id-image');
    const editorPanel = document.getElementById('id-editor-panel');
    const canvas = document.getElementById('id-editor-canvas');
    const ctx = canvas.getContext('2d');
    const brushRange = document.getElementById('redact-brush-size');
    const toggleWatermark = document.getElementById('toggle-watermark');

    btnChoose.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      loadIdImageFile(file);
    });

    function loadIdImageFile(file) {
      if (!file.type.startsWith('image/')) {
        showToast('กรุณาเลือกไฟล์รูปภาพเท่านั้น (JPG, PNG, WEBP)');
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 960;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          canvas.width = w;
          canvas.height = h;
          state.idBaseImage = img;
          state.redactStrokes = [];
          state.hasIdImage = true;
          dropzone.classList.add('hidden');
          editorPanel.classList.remove('hidden');
          renderIdCanvas();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    function drawIdToContext(targetCtx, w, h, includeWatermark) {
      if (!state.idBaseImage) return;
      targetCtx.clearRect(0, 0, w, h);
      targetCtx.drawImage(state.idBaseImage, 0, 0, w, h);

      // 1. Draw Redaction Strokes
      const allStrokes = state.currentRedactStroke
        ? [...state.redactStrokes, state.currentRedactStroke]
        : state.redactStrokes;

      targetCtx.save();
      targetCtx.lineCap = 'round';
      targetCtx.lineJoin = 'round';
      targetCtx.strokeStyle = '#0f172a';
      targetCtx.fillStyle = '#0f172a';

      for (const stroke of allStrokes) {
        if (!stroke.points.length) continue;
        targetCtx.lineWidth = stroke.size;
        targetCtx.beginPath();
        if (stroke.points.length === 1) {
          targetCtx.arc(stroke.points[0].x, stroke.points[0].y, stroke.size / 2, 0, Math.PI * 2);
          targetCtx.fill();
        } else {
          targetCtx.moveTo(stroke.points[0].x, stroke.points[0].y);
          for (let i = 1; i < stroke.points.length; i++) {
            targetCtx.lineTo(stroke.points[i].x, stroke.points[i].y);
          }
          targetCtx.stroke();
        }
      }
      targetCtx.restore();

      // 2. Draw Subtle, Non-Obstructive Security Watermark Overlay
      if (includeWatermark) {
        targetCtx.save();
        const dateLabel = fmtThaiDate(todayIsoDate());
        const line1 = state.watermarkText || 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV เท่านั้น';
        const line2 = `${state.shopName} • วันที่ ${dateLabel} • ห้ามนำไปใช้ทำธุรกรรมอื่น`;

        const fontSize = Math.max(12, Math.round(w * 0.022));
        targetCtx.font = `600 ${fontSize}px "Sarabun", "IBM Plex Sans Thai", sans-serif`;
        targetCtx.textAlign = 'center';
        targetCtx.translate(w / 2, h / 2);
        targetCtx.rotate((-22 * Math.PI) / 180);

        const stepY = Math.max(115, Math.round(h * 0.30));
        for (let y = -h; y <= h; y += stepY) {
          // Faint translucent dusty-rose watermark so underlying ID details remain readable
          targetCtx.lineWidth = 1.5;
          targetCtx.strokeStyle = 'rgba(255, 250, 244, 0.28)';
          targetCtx.fillStyle = 'rgba(158, 95, 120, 0.20)';

          targetCtx.strokeText(line1, 0, y);
          targetCtx.fillText(line1, 0, y);

          targetCtx.font = `500 ${Math.max(11, fontSize - 2)}px "Sarabun", "IBM Plex Sans Thai", sans-serif`;
          targetCtx.strokeText(line2, 0, y + fontSize + 6);
          targetCtx.fillText(line2, 0, y + fontSize + 6);
          targetCtx.font = `600 ${fontSize}px "Sarabun", "IBM Plex Sans Thai", sans-serif`;
        }
        targetCtx.restore();
      }
    }

    function renderIdCanvas() {
      if (!state.idBaseImage) return;
      drawIdToContext(ctx, canvas.width, canvas.height, toggleWatermark.checked);
    }

    function getCanvasCoords(ev) {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      return {
        x: (ev.clientX - rect.left) * scaleX,
        y: (ev.clientY - rect.top) * scaleY
      };
    }

    canvas.addEventListener('pointerdown', (ev) => {
      if (!state.idBaseImage) return;
      ev.preventDefault();
      canvas.setPointerCapture(ev.pointerId);
      const pt = getCanvasCoords(ev);
      const scaleFactor = canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
      state.currentRedactStroke = {
        size: Number(brushRange.value || 20) * scaleFactor,
        points: [pt]
      };
      renderIdCanvas();
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!state.currentRedactStroke) return;
      ev.preventDefault();
      state.currentRedactStroke.points.push(getCanvasCoords(ev));
      renderIdCanvas();
    });

    function finishRedactStroke() {
      if (!state.currentRedactStroke) return;
      state.redactStrokes.push(state.currentRedactStroke);
      state.currentRedactStroke = null;
      renderIdCanvas();
    }

    canvas.addEventListener('pointerup', finishRedactStroke);
    canvas.addEventListener('pointercancel', finishRedactStroke);

    toggleWatermark.addEventListener('change', renderIdCanvas);

    document.getElementById('btn-redact-undo').addEventListener('click', () => {
      state.redactStrokes.pop();
      renderIdCanvas();
    });

    document.getElementById('btn-redact-clear').addEventListener('click', () => {
      state.redactStrokes = [];
      renderIdCanvas();
    });

    document.getElementById('btn-remove-id-image').addEventListener('click', () => {
      state.idBaseImage = null;
      state.redactStrokes = [];
      state.hasIdImage = false;
      fileInput.value = '';
      editorPanel.classList.add('hidden');
      dropzone.classList.remove('hidden');
    });

    function encodeAdaptiveJpeg(sourceCanvas, maxBase64Chars = 950000) {
      for (const q of [0.80, 0.68, 0.56, 0.45]) {
        const out = sourceCanvas.toDataURL('image/jpeg', q);
        if (out.length <= maxBase64Chars) return out;
      }
      return sourceCanvas.toDataURL('image/jpeg', 0.42);
    }

    state.exportIdCardDataUrl = function () {
      if (!state.hasIdImage || !state.idBaseImage) return '';
      renderIdCanvas();
      return encodeAdaptiveJpeg(canvas);
    };

    state.exportIdCardRawDataUrl = function () {
      if (!state.hasIdImage || !state.idBaseImage) return '';
      const off = document.createElement('canvas');
      off.width = canvas.width;
      off.height = canvas.height;
      const offCtx = off.getContext('2d');
      drawIdToContext(offCtx, off.width, off.height, false);
      return encodeAdaptiveJpeg(off);
    };
  }

  // --- Smooth Signature Pad ---
  function setupSignaturePad() {
    const canvas = document.getElementById('signature-canvas');
    const ctx = canvas.getContext('2d');
    const placeholder = document.getElementById('sig-placeholder-text');

    function resizeSigCanvas() {
      const rect = canvas.parentElement.getBoundingClientRect();
      if (rect.width === 0) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redrawSignature();
    }

    function redrawSignature() {
      const rect = canvas.parentElement.getBoundingClientRect();
      ctx.clearRect(0, 0, rect.width, rect.height);

      const all = state.currentSigStroke
        ? [...state.sigStrokes, state.currentSigStroke]
        : state.sigStrokes;

      placeholder.style.display = all.length > 0 ? 'none' : 'flex';

      for (const stroke of all) {
        if (!stroke.points.length) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.fillStyle = stroke.color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2.6;

        const pts = stroke.points;
        if (pts.length === 1) {
          ctx.beginPath();
          ctx.arc(pts[0].x, pts[0].y, 1.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length - 1; i++) {
            const midX = (pts[i].x + pts[i + 1].x) / 2;
            const midY = (pts[i].y + pts[i + 1].y) / 2;
            ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
          }
          const last = pts[pts.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    function getSigPoint(ev) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top
      };
    }

    canvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      canvas.setPointerCapture(ev.pointerId);
      state.currentSigStroke = {
        color: state.inkColor,
        points: [getSigPoint(ev)]
      };
      redrawSignature();
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!state.currentSigStroke) return;
      ev.preventDefault();
      state.currentSigStroke.points.push(getSigPoint(ev));
      redrawSignature();
    });

    function endSigStroke() {
      if (!state.currentSigStroke) return;
      state.sigStrokes.push(state.currentSigStroke);
      state.currentSigStroke = null;
      redrawSignature();
    }

    canvas.addEventListener('pointerup', endSigStroke);
    canvas.addEventListener('pointercancel', endSigStroke);

    window.addEventListener('resize', resizeSigCanvas);

    document.querySelectorAll('.ink-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.ink-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.inkColor = btn.dataset.color;
      });
    });

    document.getElementById('btn-sig-undo').addEventListener('click', () => {
      state.sigStrokes.pop();
      redrawSignature();
    });

    document.getElementById('btn-sig-clear').addEventListener('click', () => {
      state.sigStrokes = [];
      redrawSignature();
    });

    state.initSigSize = resizeSigCanvas;
    state.hasValidSignature = function () {
      const totalPts = state.sigStrokes.reduce((acc, s) => acc + s.points.length, 0);
      return totalPts >= 5;
    };
    state.exportSignatureDataUrl = function () {
      redrawSignature();
      return canvas.toDataURL('image/png');
    };
  }

  // --- Signed View Rendering (Locked & Unlocked) & Export ---
  function renderLockedSignedView(maskedContract) {
    state.currentContract = maskedContract;
    showOnlySection(elSignedView);

    const lockedPanel = document.getElementById('signed-locked-panel');
    const unlockedPanel = document.getElementById('signed-unlocked-panel');
    lockedPanel.classList.remove('hidden');
    unlockedPanel.classList.add('hidden');

    const summaryBox = document.getElementById('signed-locked-summary');
    summaryBox.innerHTML = `
      <div><strong>เลขที่สัญญา:</strong> <code>${esc(maskedContract.contract_no)}</code> (${esc(statusLabel(maskedContract.status))})</div>
      <div><strong>รายการไอดี:</strong> ${esc(maskedContract.account_code || maskedContract.game_name || '-')} — ยอดรวม ฿${fmtMoney(maskedContract.total_price)}</div>
      <div><strong>ผู้ซื้อ:</strong> ${esc(maskedContract.buyer_masked || '-')} • <strong>IP:</strong> <code>${esc(maskedContract.signed_ip_masked || '-')}</code></div>
      <div><strong>เวลาลงนาม:</strong> ${esc(fmtThaiDateTime(maskedContract.signed_at))}</div>
    `;

    const unlockForm = document.getElementById('unlock-contract-form');
    const last4Input = document.getElementById('unlock-phone-last4');
    const errBox = document.getElementById('unlock-error-box');
    const unlockBtn = document.getElementById('btn-unlock-contract');

    unlockForm.onsubmit = async (e) => {
      e.preventDefault();
      errBox.classList.add('hidden');
      const digits = String(last4Input.value || '').replace(/\D+/g, '');
      if (digits.length !== 4) {
        errBox.textContent = 'กรุณากรอกตัวเลข 4 หลักสุดท้ายของเบอร์โทรศัพท์ผู้ซื้อ';
        errBox.classList.remove('hidden');
        return;
      }

      const orig = unlockBtn.textContent;
      unlockBtn.disabled = true;
      unlockBtn.textContent = 'กำลังตรวจสอบ...';
      try {
        const res = await fetch(`/api/public/contracts/${encodeURIComponent(maskedContract.token)}/unlock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone_last4: digits })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'ไม่สามารถปลดล็อกใบสัญญาได้');
        }
        if (data.unlock_token) {
          safeSession.set(getUnlockStorageKey(maskedContract.token), data.unlock_token);
        }
        last4Input.value = '';
        renderSignedCertificate(data.contract);
        showToast('ยืนยันตัวตนสำเร็จ เปิดแสดงใบสัญญาฉบับเต็มแล้ว');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      } finally {
        unlockBtn.disabled = false;
        unlockBtn.textContent = orig;
      }
    };
  }

  function renderSignedCertificate(contract) {
    state.currentContract = contract;
    showOnlySection(elSignedView);

    const lockedPanel = document.getElementById('signed-locked-panel');
    const unlockedPanel = document.getElementById('signed-unlocked-panel');
    if (lockedPanel) lockedPanel.classList.add('hidden');
    if (unlockedPanel) unlockedPanel.classList.remove('hidden');

    const togglePhoto = document.getElementById('toggle-include-id-photo');
    const container = document.getElementById('signed-document-container');

    function refreshSheet() {
      container.innerHTML = renderContractDocumentHtml(
        contract,
        state.shopName,
        togglePhoto.checked
      );
    }

    togglePhoto.onchange = refreshSheet;
    refreshSheet();

    const btnPng = document.getElementById('btn-export-png');
    const btnPdf = document.getElementById('btn-export-pdf');
    const btnCopyUrl = document.getElementById('btn-copy-signed-url');

    btnPng.onclick = async () => {
      const orig = btnPng.textContent;
      btnPng.disabled = true;
      btnPng.textContent = 'กำลังสร้างไฟล์ PNG...';
      try {
        await exportContractPng(contract, state.shopName, togglePhoto.checked);
        showToast('เตรียมไฟล์รูปใบสัญญา (PNG) เรียบร้อย');
      } catch (err) {
        showToast('เกิดข้อผิดพลาดในการสร้างรูปภาพ: ' + err.message);
      } finally {
        btnPng.disabled = false;
        btnPng.textContent = orig;
      }
    };

    btnPdf.onclick = async () => {
      const orig = btnPdf.textContent;
      btnPdf.disabled = true;
      btnPdf.textContent = 'กำลังสร้างไฟล์ PDF...';
      try {
        await exportContractPdf(contract, state.shopName, togglePhoto.checked);
        showToast('เตรียมไฟล์ใบสัญญา (PDF) เรียบร้อย');
      } catch (err) {
        showToast('เกิดข้อผิดพลาดในการสร้าง PDF: ' + err.message);
      } finally {
        btnPdf.disabled = false;
        btnPdf.textContent = orig;
      }
    };

    btnCopyUrl.onclick = async () => {
      const url = `${window.location.origin}/c/${contract.token}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('คัดลอกลิงก์ใบสัญญาเรียบร้อยแล้ว');
      } catch {
        prompt('คัดลอกลิงก์ใบสัญญาด้านล่าง:', url);
      }
    };
  }

  // --- Form Submission ---
  function setupFormSubmission() {
    const form = document.getElementById('contract-form');
    const errBox = document.getElementById('form-error-box');
    const submitBtn = document.getElementById('btn-submit-contract');

    function showError(msg) {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.classList.add('hidden');

      const buyerPhoneDigits = document.getElementById('buyer-phone').value.replace(/\D+/g, '');
      const emergPhoneDigits = document.getElementById('emergency-phone').value.replace(/\D+/g, '');

      if (!/^0\d{8,9}$/.test(buyerPhoneDigits)) {
        return showError('กรุณากรอกเบอร์โทรศัพท์ผู้ซื้อให้ถูกต้อง (ตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0)');
      }
      if (!/^0\d{8,9}$/.test(emergPhoneDigits)) {
        return showError('กรุณากรอกเบอร์โทรศัพท์ผู้ติดต่อสำรองให้ถูกต้อง (ตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0)');
      }
      if (buyerPhoneDigits === emergPhoneDigits) {
        return showError('เบอร์โทรศัพท์ผู้ติดต่อสำรองต้องไม่เป็นเบอร์เดียวกับผู้ซื้อ');
      }

      const fbVal = document.getElementById('contact-facebook').value.trim();
      const lineVal = document.getElementById('contact-line').value.trim();
      const igVal = document.getElementById('contact-instagram').value.trim();
      const xVal = document.getElementById('contact-x').value.trim();
      const hasSocial = [fbVal, lineVal, igVal, xVal].some((v) => v && v !== '-');
      if (!hasSocial) {
        return showError('กรุณาระบุช่องทางโซเชียลอย่างน้อย 1 ช่องทางในส่วนที่ 1 (Facebook, LINE, Instagram หรือ X)');
      }

      const bankNameVal = document.getElementById('bank-name').value.trim();
      const bankAccNoVal = document.getElementById('bank-account-no').value.trim();
      const bankAccNameVal = document.getElementById('bank-account-name').value.trim();
      const idDocNameVal = document.getElementById('id-doc-fullname').value.trim();

      if (!bankNameVal) {
        return showError('กรุณาเลือกธนาคารหรือช่องทางที่ใช้โอนเงินในส่วนที่ 2');
      }
      if (bankAccNoVal.replace(/\D+/g, '').length < 6) {
        return showError('กรุณากรอกเลขที่บัญชีหรือเบอร์วอลเล็ทที่ใช้โอนเงินให้ครบถ้วน');
      }
      const normId = normalizePersonName(idDocNameVal);
      const normBank = normalizePersonName(bankAccNameVal);
      if (!normBank || normId.length < 3 || normBank !== normId) {
        return showError('ชื่อเจ้าของบัญชีที่ใช้โอนเงินต้องตรงกับชื่อ-นามสกุลบนบัตรประชาชนเท่านั้น (ไม่อนุญาตให้ใช้บัญชีบุคคลอื่น)');
      }

      if (state.requireIdPhoto && !state.hasIdImage) {
        return showError('กรุณาอัปโหลดรูปบัตรประชาชน (และขีดปิดข้อมูลที่ไม่จำเป็น) ในส่วนที่ 2 ก่อนลงนาม');
      }

      if (!state.hasValidSignature()) {
        return showError('กรุณาลงลายมือชื่อผู้ซื้อในช่องเซ็นชื่อก่อนกดยืนยัน');
      }

      const consentTruth = document.getElementById('consent-truth').checked;
      const consentNoHijack = document.getElementById('consent-no-hijack').checked;
      const consentBlacklist = document.getElementById('consent-blacklist').checked;
      if (!consentTruth || !consentNoHijack) {
        return showError('กรุณาติ๊กยอมรับคำรับรองจากผู้ซื้อทั้ง 2 ข้อในส่วนที่ 5');
      }
      if (!consentBlacklist) {
        return showError('กรุณากดยืนยันข้อตกลงกรณีผิดสัญญา (ยินยอมบันทึก Blacklist และดำเนินคดีตามกฎหมาย) ด้านล่างสุดก่อนลงนาม');
      }

      const payload = {
        buyer_fullname: document.getElementById('buyer-fullname').value.trim(),
        buyer_nickname: document.getElementById('buyer-nickname').value.trim(),
        buyer_dob: document.getElementById('buyer-dob').value,
        buyer_age: document.getElementById('buyer-age').value,
        buyer_phone: document.getElementById('buyer-phone').value.trim(),
        contact_facebook: fbVal,
        contact_line: lineVal,
        contact_instagram: igVal,
        contact_x: xVal,

        id_doc_type: document.getElementById('id-doc-type').value.trim(),
        id_doc_fullname: idDocNameVal,
        verification_date: document.getElementById('verification-date').value,
        id_card_image: state.exportIdCardDataUrl(),
        id_card_raw_image: state.exportIdCardRawDataUrl(),
        bank_name: bankNameVal,
        bank_account_no: bankAccNoVal,
        bank_account_name: bankAccNameVal,

        emergency_name: document.getElementById('emergency-name').value.trim(),
        emergency_relation: document.getElementById('emergency-relation').value,
        emergency_phone: document.getElementById('emergency-phone').value.trim(),
        emergency_aware: document.getElementById('emergency-aware').value,

        edu_school: document.getElementById('edu-school').value.trim(),
        edu_grade: document.getElementById('edu-grade').value.trim(),

        consent_truth: consentTruth,
        consent_no_hijack: consentNoHijack,
        consent_blacklist: consentBlacklist,
        signature_image: state.exportSignatureDataUrl(),
        signer_printed_name: document.getElementById('signer-printed-name').value.trim(),
        client_public_ip: state.clientPublicIp
      };

      if (state.mode === 'walkin') {
        const wTotal = Math.max(0, Number(document.getElementById('walkin-total-price').value || 0));
        const wPct = Math.min(100, Math.max(0, Number(document.getElementById('walkin-down-payment-percent').value || 0)));
        payload.account_code = document.getElementById('walkin-account-code').value.trim();
        payload.payment_schedule = document.getElementById('walkin-schedule').value.trim();
        payload.total_price = wTotal;
        payload.down_payment_percent = wPct;
        payload.down_payment = Math.round(wTotal * wPct) / 100;
        payload.installment_count = document.getElementById('walkin-installment-count').value;
        payload.installment_amount = document.getElementById('walkin-installment-amount').value;
      }

      const serializedBody = JSON.stringify(payload);
      if (serializedBody.length > 4200000) {
        return showError('ขนาดรูปภาพรวมใหญ่เกินไป กรุณาเลือกไฟล์รูปขนาดเล็กลงแล้วลองใหม่อีกครั้ง');
      }

      const endpoint = state.mode === 'token'
        ? `/api/public/contracts/${encodeURIComponent(state.token)}/sign`
        : '/api/public/contracts/walkin';

      const origText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'กำลังบันทึกใบสัญญาและหลักฐาน IP...';

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: serializedBody
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'เกิดข้อผิดพลาดในการบันทึกสัญญา');
        }

        clearFormDraft();

        if (data.contract && data.contract.token) {
          if (data.unlock_token) {
            safeSession.set(getUnlockStorageKey(data.contract.token), data.unlock_token);
          }
          try {
            window.history.replaceState(null, '', `/c/${data.contract.token}`);
          } catch {}
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderSignedCertificate(data.contract);
        showToast('ลงนามในสัญญาซื้อขายไอดีเกมสำเร็จ!');
        if (window.BunnyFX) {
          window.BunnyFX.celebrate();
          window.BunnyFX.say('เย้! บันทึกสัญญาและลายเซ็นเรียบร้อยแล้วค่ะ 💖', 5500);
        }
      } catch (err) {
        showError(err.message);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
    });
  }

  // --- Verification Modal ---
  function setupVerifyModal() {
    const modal = document.getElementById('verify-modal');
    const openBtn = document.getElementById('btn-open-verify-modal');
    const closeBtn = document.getElementById('btn-close-verify-modal');
    const input = document.getElementById('verify-contract-input');
    const runBtn = document.getElementById('btn-run-verify');
    const resultBox = document.getElementById('verify-result-box');

    openBtn.addEventListener('click', () => {
      modal.classList.remove('hidden');
      input.focus();
    });
    closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });

    async function doVerify() {
      const no = input.value.trim();
      if (!no) return;
      resultBox.innerHTML = '<div class="field-hint">กำลังตรวจสอบข้อมูล...</div>';
      try {
        const res = await fetch(`/api/public/verify/${encodeURIComponent(no)}`);
        const data = await res.json();
        if (!res.ok || !data.valid) {
          resultBox.innerHTML = `<div class="callout callout-crimson">${esc(data.error || 'ไม่พบเลขที่สัญญานี้ในระบบ')}</div>`;
          return;
        }
        resultBox.innerHTML = `
          <div class="callout callout-emerald" style="margin-top:0;">
            <div style="font-weight:700;margin-bottom:0.35rem;">✓ พบข้อมูลใบสัญญาในระบบ (${esc(statusLabel(data.status))})</div>
            <div><strong>เลขที่สัญญา:</strong> <code>${esc(data.contract_no)}</code></div>
            <div><strong>ร้านค้า:</strong> ${esc(data.shop_name)}</div>
            <div><strong>ผู้ซื้อ:</strong> ${esc(data.buyer_masked)}</div>
            <div><strong>รายการไอดี:</strong> ${esc(data.account_code)} (ยอดรวม ฿${fmtMoney(data.total_price)})</div>
            <div><strong>IP ที่ลงนาม:</strong> <code>${esc(data.signed_ip_masked)}</code></div>
            <div><strong>เวลาลงนาม:</strong> ${esc(fmtThaiDateTime(data.signed_at))}</div>
            <div style="word-break:break-all;font-size:0.78rem;margin-top:0.3rem;"><strong>SHA-256:</strong> <code>${esc(data.document_hash)}</code></div>
          </div>
        `;
      } catch {
        resultBox.innerHTML = '<div class="callout callout-crimson">ไม่สามารถเชื่อมต่อระบบตรวจสอบได้</div>';
      }
    }

    runBtn.addEventListener('click', doVerify);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doVerify();
    });
  }

  // --- Populate Locked Deal Card for /c/:token ---
  function populateLockedDeal(c) {
    document.getElementById('form-contract-no-badge').textContent = c.contract_no;
    const hasDeal = Boolean(c.account_code || Number(c.total_price) > 0 || c.account_details);
    const card = document.getElementById('locked-deal-card');
    if (!hasDeal) {
      card.classList.add('hidden');
      return;
    }

    card.classList.remove('hidden');
    document.getElementById('locked-deal-title').textContent = c.account_code
      ? `${c.game_name || 'RoV'} — ${c.account_code}`
      : (c.game_name || 'รายการผ่อนชำระไอดีเกม RoV');
    const totalPriceNum = Number(c.total_price || 0);
    const downPaymentNum = Number(c.down_payment || 0);
    const downPctStr = totalPriceNum > 0
      ? ` (${Number(((downPaymentNum / totalPriceNum) * 100).toFixed(2))}%)`
      : '';
    document.getElementById('locked-total-price').textContent = `฿${fmtMoney(c.total_price)}`;
    document.getElementById('locked-down-payment').textContent = `฿${fmtMoney(c.down_payment)}${downPctStr}`;
    document.getElementById('locked-remaining').textContent = `฿${fmtMoney(c.remaining_balance)}`;
    document.getElementById('locked-installments').textContent = `${c.installment_count || 1} งวด × ฿${fmtMoney(c.installment_amount)}`;

    const extraParts = [];
    if (c.payment_schedule) extraParts.push(`<div><strong>รอบการผ่อนชำระ / วันครบกำหนด:</strong> ${esc(c.payment_schedule)}</div>`);
    if (c.account_details) extraParts.push(`<div><strong>รายละเอียดไอดี:</strong> ${esc(c.account_details)}</div>`);
    if (c.special_terms) extraParts.push(`<div><strong>เงื่อนไขเพิ่มเติม:</strong> ${esc(c.special_terms)}</div>`);
    document.getElementById('locked-extra-details').innerHTML = extraParts.join('');
  }

  // --- Bootstrap ---
  async function init() {
    showOnlySection(elLoading);
    setupInAppBrowserBanner();
    setupFormHelpers();
    setupIdCardStudio();
    setupSignaturePad();
    setupFormSubmission();
    setupVerifyModal();

    // Start non-blocking public IP check in parallel
    const publicIpPromise = detectPublicIpQuietly();

    const pathMatch = window.location.pathname.match(/^\/c\/([a-zA-Z0-9_-]+)$/);
    if (pathMatch) {
      state.mode = 'token';
      state.token = pathMatch[1];

      await publicIpPromise;
      const qs = state.clientPublicIp ? `?public_ip=${encodeURIComponent(state.clientPublicIp)}` : '';
      const storedUnlock = safeSession.get(getUnlockStorageKey(state.token));
      const fetchHeaders = storedUnlock ? { 'x-contract-unlock': storedUnlock } : {};

      try {
        const res = await fetch(`/api/public/contracts/${encodeURIComponent(state.token)}${qs}`, {
          headers: fetchHeaders
        });
        const data = await res.json();
        if (!res.ok) {
          document.getElementById('error-title').textContent = 'ไม่พบใบสัญญานี้';
          document.getElementById('error-desc').textContent = data.error || 'ลิงก์สัญญาอาจไม่ถูกต้องหรือถูกลบออกจากระบบแล้ว';
          showOnlySection(elError);
          return;
        }

        state.shopName = data.shop.shop_name;
        state.watermarkText = data.shop.watermark_text;
        state.requireIdPhoto = data.shop.require_id_photo !== false;
        state.detectedIp = data.client.detected_ip;
        state.deviceSummary = data.client.device_summary;
        elHeaderShopName.textContent = state.shopName;
        elHeaderShopSub.textContent = data.shop.shop_contact || 'เอกสารยืนยันตัวตนและลงลายมือชื่ออิเล็กทรอนิกส์';
        updateIpBadge();
        updateRequireIdBadge();

        if (data.contract.status !== 'pending') {
          if (data.locked) {
            renderLockedSignedView(data.contract);
          } else {
            renderSignedCertificate(data.contract);
          }
        } else {
          populateLockedDeal(data.contract);
          restoreFormDraft();
          showOnlySection(elFormView);
          requestAnimationFrame(() => state.initSigSize());
        }
      } catch {
        showOnlySection(elError);
      }
      return;
    }

    // Walk-in mode on `/`
    state.mode = 'walkin';
    try {
      const res = await fetch('/api/public/config');
      const cfg = await res.json();
      state.shopName = cfg.shop_name || state.shopName;
      state.watermarkText = cfg.watermark_text || state.watermarkText;
      state.requireIdPhoto = cfg.require_id_photo !== false;
      state.detectedIp = cfg.detected_ip || '';
      state.deviceSummary = cfg.device_summary || '';
      elHeaderShopName.textContent = state.shopName;
      elHeaderShopSub.textContent = cfg.shop_contact || 'เอกสารยืนยันตัวตนและลงลายมือชื่ออิเล็กทรอนิกส์';
      updateIpBadge();
      updateRequireIdBadge();

      if (!cfg.allow_walkin) {
        document.getElementById('error-title').textContent = 'กรุณาเข้าใช้งานผ่านลิงก์สัญญาจากแอดมินร้านค้า';
        document.getElementById('error-desc').textContent = 'ทางร้านเปิดรับการทำสัญญาเฉพาะลิงก์ที่ออกโดยแอดมินเท่านั้น กรุณาติดต่อทางร้านเพื่อรับลิงก์สัญญาเฉพาะรายการของคุณ';
        document.getElementById('btn-back-home').classList.add('hidden');
        showOnlySection(elError);
        return;
      }

      document.getElementById('walkin-deal-section').classList.remove('hidden');
      restoreFormDraft();
      showOnlySection(elFormView);
      requestAnimationFrame(() => state.initSigSize());
    } catch {
      showOnlySection(elError);
    }
  }

  init();
})();
