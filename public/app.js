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

  const state = {
    mode: 'walkin', // 'walkin' | 'token'
    token: null,
    shopName: 'ร้านซื้อขาย-ผ่อนไอดีเกม RoV',
    watermarkText: 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV กับทางร้านเท่านั้น ห้ามนำไปใช้ทำธุรกรรมอื่น',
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

  // --- Age & Name Auto-Fill ---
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

    dobInput.addEventListener('change', () => {
      if (!dobInput.value) return;
      const dob = new Date(dobInput.value + 'T00:00:00');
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
    });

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

    document.getElementById('btn-copy-buyer-name').addEventListener('click', () => {
      const val = buyerNameInput.value.trim();
      if (!val) {
        showToast('กรุณากรอกชื่อ-นามสกุลผู้ซื้อในข้อ 1 ก่อน');
        buyerNameInput.focus();
        return;
      }
      document.getElementById('id-doc-fullname').value = val;
    });

    // Walk-in installment auto calculator
    const wTotal = document.getElementById('walkin-total-price');
    const wDown = document.getElementById('walkin-down-payment');
    const wCount = document.getElementById('walkin-installment-count');
    const wAmount = document.getElementById('walkin-installment-amount');

    function recalcWalkin() {
      const total = Math.max(0, Number(wTotal.value || 0));
      const down = Math.max(0, Number(wDown.value || 0));
      const count = Math.max(1, parseInt(wCount.value || 1, 10));
      const rem = Math.max(0, total - down);
      if (total > 0) {
        wAmount.value = Math.ceil((rem / count) * 100) / 100;
      }
    }

    wTotal.addEventListener('input', recalcWalkin);
    wDown.addEventListener('input', recalcWalkin);
    wCount.addEventListener('input', recalcWalkin);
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

    function renderIdCanvas() {
      if (!state.idBaseImage) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(state.idBaseImage, 0, 0, w, h);

      // 1. Draw Redaction Strokes
      const allStrokes = state.currentRedactStroke
        ? [...state.redactStrokes, state.currentRedactStroke]
        : state.redactStrokes;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0f172a';
      ctx.fillStyle = '#0f172a';

      for (const stroke of allStrokes) {
        if (!stroke.points.length) continue;
        ctx.lineWidth = stroke.size;
        ctx.beginPath();
        if (stroke.points.length === 1) {
          ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.size / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
          for (let i = 1; i < stroke.points.length; i++) {
            ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
          }
          ctx.stroke();
        }
      }
      ctx.restore();

      // 2. Draw Repeating Security Watermark Overlay
      if (toggleWatermark.checked) {
        ctx.save();
        const dateLabel = fmtThaiDate(todayIsoDate());
        const line1 = state.watermarkText || 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV เท่านั้น';
        const line2 = `${state.shopName} • วันที่ ${dateLabel} • ห้ามนำไปใช้ทำธุรกรรมอื่น`;

        const fontSize = Math.max(14, Math.round(w * 0.025));
        ctx.font = `700 ${fontSize}px "Sarabun", "IBM Plex Sans Thai", sans-serif`;
        ctx.textAlign = 'center';
        ctx.translate(w / 2, h / 2);
        ctx.rotate((-22 * Math.PI) / 180);

        const stepY = Math.max(90, Math.round(h * 0.24));
        for (let y = -h; y <= h; y += stepY) {
          // Subtle white outline + authoritative navy/crimson stamp ink
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          ctx.fillStyle = 'rgba(185, 28, 28, 0.36)';

          ctx.strokeText(line1, 0, y);
          ctx.fillText(line1, 0, y);

          ctx.font = `600 ${Math.max(12, fontSize - 2)}px "Sarabun", "IBM Plex Sans Thai", sans-serif`;
          ctx.strokeText(line2, 0, y + fontSize + 6);
          ctx.fillText(line2, 0, y + fontSize + 6);
          ctx.font = `700 ${fontSize}px "Sarabun", "IBM Plex Sans Thai", sans-serif`;
        }
        ctx.restore();
      }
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

    state.exportIdCardDataUrl = function () {
      if (!state.hasIdImage || !state.idBaseImage) return '';
      renderIdCanvas();
      return canvas.toDataURL('image/jpeg', 0.85);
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

  // --- Signed View Rendering & Export ---
  function renderSignedCertificate(contract) {
    state.currentContract = contract;
    showOnlySection(elSignedView);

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
        showToast('ดาวน์โหลดรูปใบสัญญา (PNG) สำเร็จ');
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
        showToast('ดาวน์โหลดใบสัญญา (PDF) สำเร็จ');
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

      if (!state.hasValidSignature()) {
        return showError('กรุณาลงลายมือชื่อผู้ซื้อในช่องเซ็นชื่อก่อนกดยืนยัน');
      }

      const consentTruth = document.getElementById('consent-truth').checked;
      const consentNoHijack = document.getElementById('consent-no-hijack').checked;
      if (!consentTruth || !consentNoHijack) {
        return showError('กรุณาติ๊กยอมรับคำรับรองจากผู้ซื้อทั้ง 2 ข้อในส่วนที่ 5');
      }

      const payload = {
        buyer_fullname: document.getElementById('buyer-fullname').value.trim(),
        buyer_nickname: document.getElementById('buyer-nickname').value.trim(),
        buyer_dob: document.getElementById('buyer-dob').value,
        buyer_age: document.getElementById('buyer-age').value,
        buyer_phone: document.getElementById('buyer-phone').value.trim(),
        buyer_contact_channel: document.getElementById('buyer-contact-channel').value.trim(),

        id_doc_type: document.getElementById('id-doc-type').value.trim(),
        id_doc_fullname: document.getElementById('id-doc-fullname').value.trim(),
        verification_date: document.getElementById('verification-date').value,
        id_card_image: state.exportIdCardDataUrl(),

        emergency_name: document.getElementById('emergency-name').value.trim(),
        emergency_relation: document.getElementById('emergency-relation').value,
        emergency_phone: document.getElementById('emergency-phone').value.trim(),
        emergency_aware: document.getElementById('emergency-aware').value,

        edu_school: document.getElementById('edu-school').value.trim(),
        edu_grade: document.getElementById('edu-grade').value.trim(),

        consent_truth: consentTruth,
        consent_no_hijack: consentNoHijack,
        signature_image: state.exportSignatureDataUrl(),
        signer_printed_name: document.getElementById('signer-printed-name').value.trim(),
        client_public_ip: state.clientPublicIp
      };

      if (state.mode === 'walkin') {
        payload.account_code = document.getElementById('walkin-account-code').value.trim();
        payload.payment_schedule = document.getElementById('walkin-schedule').value.trim();
        payload.total_price = document.getElementById('walkin-total-price').value;
        payload.down_payment = document.getElementById('walkin-down-payment').value;
        payload.installment_count = document.getElementById('walkin-installment-count').value;
        payload.installment_amount = document.getElementById('walkin-installment-amount').value;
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
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'เกิดข้อผิดพลาดในการบันทึกสัญญา');
        }

        if (data.contract && data.contract.token) {
          try {
            window.history.replaceState(null, '', `/c/${data.contract.token}`);
          } catch {}
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderSignedCertificate(data.contract);
        showToast('ลงนามในสัญญาซื้อขายไอดีเกมสำเร็จ!');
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
    document.getElementById('locked-total-price').textContent = `฿${fmtMoney(c.total_price)}`;
    document.getElementById('locked-down-payment').textContent = `฿${fmtMoney(c.down_payment)}`;
    document.getElementById('locked-remaining').textContent = `฿${fmtMoney(c.remaining_balance)}`;
    document.getElementById('locked-installments').textContent = `${c.installment_count || 1} งวด × ฿${fmtMoney(c.installment_amount)}`;

    const extraParts = [];
    if (c.payment_schedule) extraParts.push(`<div><strong>กำหนดชำระ:</strong> ${esc(c.payment_schedule)}</div>`);
    if (c.account_details) extraParts.push(`<div><strong>รายละเอียดไอดี:</strong> ${esc(c.account_details)}</div>`);
    if (c.special_terms) extraParts.push(`<div><strong>เงื่อนไขเพิ่มเติม:</strong> ${esc(c.special_terms)}</div>`);
    document.getElementById('locked-extra-details').innerHTML = extraParts.join('');
  }

  // --- Bootstrap ---
  async function init() {
    showOnlySection(elLoading);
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
      try {
        const res = await fetch(`/api/public/contracts/${encodeURIComponent(state.token)}${qs}`);
        const data = await res.json();
        if (!res.ok) {
          document.getElementById('error-title').textContent = 'ไม่พบใบสัญญานี้';
          document.getElementById('error-desc').textContent = data.error || 'ลิงก์สัญญาอาจไม่ถูกต้องหรือถูกลบออกจากระบบแล้ว';
          showOnlySection(elError);
          return;
        }

        state.shopName = data.shop.shop_name;
        state.watermarkText = data.shop.watermark_text;
        state.detectedIp = data.client.detected_ip;
        state.deviceSummary = data.client.device_summary;
        elHeaderShopName.textContent = state.shopName;
        elHeaderShopSub.textContent = data.shop.shop_contact || 'เอกสารยืนยันตัวตนและลงลายมือชื่ออิเล็กทรอนิกส์';
        updateIpBadge();

        if (data.contract.status !== 'pending') {
          renderSignedCertificate(data.contract);
        } else {
          populateLockedDeal(data.contract);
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
      state.detectedIp = cfg.detected_ip || '';
      state.deviceSummary = cfg.device_summary || '';
      elHeaderShopName.textContent = state.shopName;
      elHeaderShopSub.textContent = cfg.shop_contact || 'เอกสารยืนยันตัวตนและลงลายมือชื่ออิเล็กทรอนิกส์';
      updateIpBadge();

      if (!cfg.allow_walkin) {
        document.getElementById('error-title').textContent = 'กรุณาเข้าใช้งานผ่านลิงก์สัญญาจากแอดมินร้านค้า';
        document.getElementById('error-desc').textContent = 'ทางร้านเปิดรับการทำสัญญาเฉพาะลิงก์ที่ออกโดยแอดมินเท่านั้น กรุณาติดต่อทางร้านเพื่อรับลิงก์สัญญาเฉพาะรายการของคุณ';
        document.getElementById('btn-back-home').classList.add('hidden');
        showOnlySection(elError);
        return;
      }

      document.getElementById('walkin-deal-section').classList.remove('hidden');
      showOnlySection(elFormView);
      requestAnimationFrame(() => state.initSigSize());
    } catch {
      showOnlySection(elError);
    }
  }

  init();
})();
