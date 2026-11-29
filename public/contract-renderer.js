(function (global) {
  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtMoney(n) {
    const num = Number(n || 0);
    return num.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function fmtThaiDate(dateStr) {
    if (!dateStr) return '-';
    try {
      const d = dateStr.length === 10 ? new Date(dateStr + 'T00:00:00') : new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('th-TH', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
    } catch {
      return dateStr;
    }
  }

  function fmtThaiDateTime(iso) {
    if (!iso) return '-';
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso;
      return d.toLocaleString('th-TH', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return iso;
    }
  }

  function contractTypeLabel(type) {
    return type === 'data_lock'
      ? 'สัญญาห้ามเปลี่ยน/ผูกข้อมูล (รอวันเปลี่ยนข้อมูล)'
      : 'สัญญาผ่อนชำระไอดีเกม';
  }

  function statusLabel(status, contractType = 'installment') {
    if (contractType === 'data_lock') {
      switch (status) {
        case 'pending': return 'รอลูกค้าลงนาม';
        case 'signed': return 'มีผลบังคับใช้ (รอวันเปลี่ยนข้อมูล)';
        case 'completed': return 'สิ้นสุดสัญญา (เปลี่ยนข้อมูลแล้ว)';
        case 'defaulted': return 'ผิดสัญญา / ระงับสัญญา';
        default: return status || '-';
      }
    }
    switch (status) {
      case 'pending': return 'รอลูกค้าลงนาม';
      case 'signed': return 'ลงนามยืนยันตัวตนแล้ว';
      case 'completed': return 'ผ่อนชำระครบถ้วนแล้ว';
      case 'defaulted': return 'ผิดนัดชำระ / ระงับสัญญา';
      default: return status || '-';
    }
  }

  function renderContractDocumentHtml(c, shopName, includeIdPhoto = true, useRawIdPhoto = false) {
    const isDataLock = c.contract_type === 'data_lock';
    const hasDealInfo = Boolean(c.account_code || Number(c.total_price) > 0 || c.account_details || c.data_change_date);
    const effectiveIp = c.public_ip && c.public_ip !== c.signed_ip
      ? `${c.signed_ip} (Public: ${c.public_ip})`
      : (c.signed_ip || '-');

    const socialGridHtml = (c.contact_facebook || c.contact_line || c.contact_instagram || c.contact_x) ? `
      <div><span class="doc-kv-label">Facebook :</span> <span class="doc-kv-val">${esc(c.contact_facebook || '-')}</span></div>
      <div><span class="doc-kv-label">LINE :</span> <span class="doc-kv-val">${esc(c.contact_line || '-')}</span></div>
      <div><span class="doc-kv-label">Instagram :</span> <span class="doc-kv-val">${esc(c.contact_instagram || '-')}</span></div>
      <div><span class="doc-kv-label">X (Twitter) :</span> <span class="doc-kv-val">${esc(c.contact_x || '-')}</span></div>
    ` : `
      <div><span class="doc-kv-label">ช่องทางติดต่อหลัก :</span> <span class="doc-kv-val">${esc(c.buyer_contact_channel || '-')}</span></div>
    `;

    if (isDataLock) {
      const endDateLabel = fmtThaiDate(c.data_change_date);
      const dataLockDealBlock = hasDealInfo ? `
        <div class="doc-block">
          <h3 class="doc-block-title">รายละเอียดไอดีเกมและกำหนดวันสิ้นสุดสัญญา</h3>
          <div class="doc-kv-grid">
            <div><span class="doc-kv-label">เกม :</span> <span class="doc-kv-val">${esc(c.game_name || 'RoV (Arena of Valor)')}</span></div>
            <div><span class="doc-kv-label">รหัส/ชื่อรายการไอดี :</span> <span class="doc-kv-val">${esc(c.account_code || '-')}</span></div>
            <div><span class="doc-kv-label">มูลค่าการซื้อขาย :</span> <span class="doc-kv-val doc-nowrap">฿${fmtMoney(c.total_price)} บาท</span></div>
            <div><span class="doc-kv-label">วันสิ้นสุดสัญญา (เปลี่ยนข้อมูลได้) :</span> <span class="doc-kv-val doc-nowrap" style="font-weight:700;color:#8b4a62;">${esc(endDateLabel)}</span></div>
            ${c.account_details ? `<div class="doc-kv-full"><span class="doc-kv-label">รายละเอียดไอดี / ข้อมูลที่เชื่อมอยู่ :</span> <span class="doc-kv-val">${esc(c.account_details)}</span></div>` : ''}
            ${c.special_terms ? `<div class="doc-kv-full"><span class="doc-kv-label">เงื่อนไขเพิ่มเติม :</span> <span class="doc-kv-val">${esc(c.special_terms)}</span></div>` : ''}
          </div>
        </div>
      ` : '';

      return `
        <div class="contract-doc-sheet">
          <div class="doc-official-header">
            <div class="doc-header-left">
              <div class="doc-shop-badge">${esc(shopName || 'ร้านค้า Jellybet')}</div>
              <h2 class="doc-main-title">ใบสัญญาสำหรับลูกค้า ร้านค้า Jellybet</h2>
              <div class="doc-sub-desc">
                หนังสือสัญญาข้อตกลงห้ามเปลี่ยนหรือผูกข้อมูลไอดีเกมระหว่างรอวันเปลี่ยนข้อมูล<br />
                (เพื่อป้องกันการดึงไอดีคืนในระหว่างที่ไอดียังเชื่อมกับข้อมูลของลูกค้า)
              </div>
            </div>
            <div class="doc-meta-right">
              <div class="doc-stamp-wrap"><span class="doc-status-stamp">${esc(statusLabel(c.status, 'data_lock'))}</span></div>
              <div class="doc-meta-line"><strong>เลขที่สัญญา:</strong> <span style="font-family:var(--font-mono);">${esc(c.contract_no)}</span></div>
              <div class="doc-meta-line"><strong>วันที่ทำสัญญา:</strong> ${esc(fmtThaiDate(c.signed_at || c.created_at))}</div>
              <div class="doc-meta-line"><strong>วันสิ้นสุดสัญญา:</strong> ${esc(endDateLabel)}</div>
            </div>
          </div>

          ${dataLockDealBlock}

          <div class="doc-block">
            <h3 class="doc-block-title">1. ข้อมูลผู้ทำสัญญาและช่องทางการติดต่อ</h3>
            <div class="doc-kv-grid">
              <div><span class="doc-kv-label">ชื่อ-นามสกุลจริง :</span> <span class="doc-kv-val">${esc(c.buyer_fullname || '-')}</span></div>
              <div><span class="doc-kv-label">ชื่อเล่น :</span> <span class="doc-kv-val">${esc(c.buyer_nickname || '-')}</span></div>
              <div><span class="doc-kv-label">อายุ :</span> <span class="doc-kv-val doc-nowrap">${esc(c.buyer_age ? c.buyer_age + ' ปี' : '-')}</span></div>
              <div><span class="doc-kv-label">วัน/เดือน/ปีเกิด :</span> <span class="doc-kv-val doc-nowrap">${esc(fmtThaiDate(c.buyer_dob))}</span></div>
              <div><span class="doc-kv-label">เบอร์โทรศัพท์ :</span> <span class="doc-kv-val doc-nowrap">${esc(c.buyer_phone || '-')}</span></div>
              ${socialGridHtml}
            </div>
          </div>

          ${(c.bank_name || c.bank_account_no || c.bank_account_name) ? `
          <div class="doc-block">
            <h3 class="doc-block-title">2. ข้อมูลบัญชีธนาคาร / วอลเล็ทของลูกค้า</h3>
            <div class="doc-kv-grid">
              <div><span class="doc-kv-label">ธนาคาร / ช่องทางที่ใช้ทำรายการ :</span> <span class="doc-kv-val">${esc(c.bank_name || '-')} <span class="doc-nowrap">(${esc(c.bank_account_no || '-')})</span></span></div>
              <div><span class="doc-kv-label">ชื่อ-นามสกุลเจ้าของบัญชี :</span> <span class="doc-kv-val">${esc(c.bank_account_name || '-')} <span class="doc-nowrap">(ตรงกับชื่อผู้ทำสัญญา)</span></span></div>
            </div>
          </div>
          ` : ''}

          <div class="doc-block" style="margin-bottom:0.5rem;">
            <h3 class="doc-block-title">3. ข้อตกลงห้ามเปลี่ยน/ผูกข้อมูลไอดีและคำรับรองของผู้ทำสัญญา</h3>
            <p class="doc-terms-text">
              • ข้าพเจ้าขอยืนยันว่าข้อมูลผู้ทำสัญญา ช่องทางการติดต่อ และบัญชีที่แจ้งแก่ร้านค้า Jellybet เป็นความจริงทุกประการ และ<span class="doc-nowrap">เป็นผู้ทำรายการซื้อขาย</span>ไอดีเกมดังกล่าวด้วยตนเอง
            </p>
            <p class="doc-terms-text">
              • <strong>ข้อตกลงระหว่างที่ไอดียังเชื่อมกับข้อมูลของลูกค้า:</strong> ข้าพเจ้ารับทราบและตกลงว่าจะ <strong>ไม่นำไอดี (Account) ไปเปลี่ยนรหัสผ่าน เปลี่ยนเบอร์โทรศัพท์/อีเมล ผูกบัญชีหรือข้อมูลเพิ่มเติมใด ๆ แจ้งดึงไอดีคืน หรือแทรกแซงการเข้าใช้งานไอดี</strong> ในระหว่างการซื้อขายที่ไอดียังคงเชื่อมโยงกับข้อมูลของข้าพเจ้าโดยเด็ดขาด เพื่อป้องกันปัญหาการดึงไอดีคืน
            </p>
            <p class="doc-terms-text">
              • <strong>การสิ้นสุดสัญญา:</strong> สัญญาฉบับนี้มีผลบังคับใช้ตั้งแต่วันที่ลงนาม และจะสิ้นสุดลงในวันที่สามารถเปลี่ยนข้อมูลไอดีได้ คือ<span class="doc-nowrap">วันที่ <strong>${esc(endDateLabel)}</strong></span> เมื่อได้ดำเนินการเปลี่ยนข้อมูลไอดีเป็นของทางร้าน/ผู้รับสิทธิ์เรียบร้อยแล้ว
            </p>
            <p class="doc-terms-text" style="font-weight:600;color:#991b1b;">
              • หากทำผิดสัญญา นำไอดีไปเปลี่ยนหรือผูกข้อมูล หรือดึงไอดีคืนก่อนสิ้นสุดสัญญา ยินยอมชดใช้ค่าเสียหายเต็มจำนวน และยินยอมให้ร้านนำข้อมูลดังกล่าวบันทึกในระบบ Blacklist และดำเนินคดีตามกฎหมาย
            </p>
          </div>

          <div class="doc-signature-row">
            <div class="doc-electronic-seal">
              <div style="font-weight:700;color:#0f172a;margin-bottom:0.2rem;">DIGITAL AUDIT &amp; IP RECORD</div>
              <div>Contract: ${esc(c.contract_no)}</div>
              <div>IP Address: ${esc(effectiveIp)}</div>
              <div>Device: ${esc(c.device_summary || '-')}</div>
              <div>Signed At: ${esc(fmtThaiDateTime(c.signed_at))}</div>
              <div style="word-break:break-all;">SHA-256: ${esc((c.document_hash || '-').slice(0, 32))}...</div>
            </div>

            <div class="doc-sig-block">
              ${c.signature_image ? `<img class="doc-sig-img" src="${c.signature_image}" alt="ลายเซ็นลูกค้า" />` : '<div style="height:64px;"></div>'}
              <div class="doc-sig-line">
                <div class="doc-sig-line-row"><strong>ชื่อผู้ทำสัญญา :</strong> <span class="doc-nowrap">(${esc(c.signer_printed_name || c.buyer_fullname || '..........................................')})</span></div>
                <div class="doc-sig-line-row"><strong>วันที่ :</strong> <span class="doc-nowrap">${esc(fmtThaiDate(c.signed_at || c.created_at))}</span></div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const totalPriceNum = Number(c.total_price || 0);
    const downPaymentNum = Number(c.down_payment || 0);
    const downPctLabel = totalPriceNum > 0
      ? ` (${Number(((downPaymentNum / totalPriceNum) * 100).toFixed(2))}%)`
      : '';

    const dealBlock = hasDealInfo ? `
      <div class="doc-block">
        <h3 class="doc-block-title">รายละเอียดไอดีเกมและข้อตกลงการผ่อนชำระ</h3>
        <div class="doc-kv-grid">
          <div><span class="doc-kv-label">เกม :</span> <span class="doc-kv-val">${esc(c.game_name || 'RoV (Arena of Valor)')}</span></div>
          <div><span class="doc-kv-label">รหัส/ชื่อรายการไอดี :</span> <span class="doc-kv-val">${esc(c.account_code || '-')}</span></div>
          <div><span class="doc-kv-label">ราคาซื้อขายรวม :</span> <span class="doc-kv-val doc-nowrap">฿${fmtMoney(c.total_price)} บาท</span></div>
          <div><span class="doc-kv-label">เงินดาวน์งวดแรก :</span> <span class="doc-kv-val doc-nowrap">฿${fmtMoney(c.down_payment)} บาท${esc(downPctLabel)}</span></div>
          <div><span class="doc-kv-label">ยอดค้างผ่อนชำระ :</span> <span class="doc-kv-val doc-nowrap">฿${fmtMoney(c.remaining_balance)} บาท</span></div>
          <div><span class="doc-kv-label">จำนวนงวด / งวดละ :</span> <span class="doc-kv-val">${esc(c.installment_count || 1)} งวด <span class="doc-nowrap">(งวดละ ฿${fmtMoney(c.installment_amount)} บาท)</span></span></div>
          ${c.payment_schedule ? `<div class="doc-kv-full"><span class="doc-kv-label">รอบการผ่อนชำระ / วันครบกำหนด :</span> <span class="doc-kv-val">${esc(c.payment_schedule)}</span></div>` : ''}
          ${c.account_details ? `<div class="doc-kv-full"><span class="doc-kv-label">รายละเอียดไอดี :</span> <span class="doc-kv-val">${esc(c.account_details)}</span></div>` : ''}
          ${c.special_terms ? `<div class="doc-kv-full"><span class="doc-kv-label">เงื่อนไขเพิ่มเติม :</span> <span class="doc-kv-val">${esc(c.special_terms)}</span></div>` : ''}
        </div>
      </div>
    ` : '';

    const activeIdPhoto = (useRawIdPhoto && c.id_card_raw_image) ? c.id_card_raw_image : c.id_card_image;
    const idPhotoCaption = (useRawIdPhoto && c.id_card_raw_image)
      ? 'ภาพเอกสารยืนยันตัวตน (ฉบับไร้ลายน้ำ — สำหรับตรวจสอบภายในร้านค้าเท่านั้น)'
      : 'ภาพเอกสารยืนยันตัวตน (คาดลายน้ำสำหรับทำรายการผ่อนชำระไอดีเกมเท่านั้น)';

    const idPhotoHtml = (includeIdPhoto && activeIdPhoto) ? `
      <div class="doc-id-photo-frame">
        <div style="font-size:0.78rem;color:#475569;margin-bottom:0.35rem;">${idPhotoCaption}</div>
        <img src="${activeIdPhoto}" alt="เอกสารยืนยันตัวตน" />
      </div>
    ` : (activeIdPhoto ? `
      <div style="margin-top:0.4rem;font-size:0.82rem;color:#475569;">* แนบไฟล์รูปเอกสารยืนยันตัวตนในระบบเรียบร้อยแล้ว (ซ่อนรูปในมุมมองนี้)</div>
    ` : '');

    return `
      <div class="contract-doc-sheet">
        <div class="doc-official-header">
          <div class="doc-header-left">
            <div class="doc-shop-badge">${esc(shopName || 'ร้านค้า Jellybet')}</div>
            <h2 class="doc-main-title">ใบสัญญาสำหรับลูกค้า ร้านค้า Jellybet</h2>
            <div class="doc-sub-desc">
              เอกสารอิเล็กทรอนิกส์เพื่อความปลอดภัยในการซื้อขาย<br />
              และป้องกันปัญหาการผิดนัดชำระหรือยึดไอดีระหว่างผ่อน
            </div>
          </div>
          <div class="doc-meta-right">
            <div class="doc-stamp-wrap"><span class="doc-status-stamp">${esc(statusLabel(c.status, 'installment'))}</span></div>
            <div class="doc-meta-line"><strong>เลขที่สัญญา:</strong> <span style="font-family:var(--font-mono);">${esc(c.contract_no)}</span></div>
            <div class="doc-meta-line"><strong>วันที่ทำสัญญา:</strong> ${esc(fmtThaiDate(c.signed_at || c.created_at))}</div>
          </div>
        </div>

        ${dealBlock}

        <div class="doc-block">
          <h3 class="doc-block-title">1. ข้อมูลผู้ซื้อและช่องทางการติดต่อ</h3>
          <div class="doc-kv-grid">
            <div><span class="doc-kv-label">ชื่อ-นามสกุลจริง :</span> <span class="doc-kv-val">${esc(c.buyer_fullname || '-')}</span></div>
            <div><span class="doc-kv-label">ชื่อเล่น :</span> <span class="doc-kv-val">${esc(c.buyer_nickname || '-')}</span></div>
            <div><span class="doc-kv-label">อายุ :</span> <span class="doc-kv-val doc-nowrap">${esc(c.buyer_age ? c.buyer_age + ' ปี' : '-')}</span></div>
            <div><span class="doc-kv-label">วัน/เดือน/ปีเกิด :</span> <span class="doc-kv-val doc-nowrap">${esc(fmtThaiDate(c.buyer_dob))}</span></div>
            <div><span class="doc-kv-label">เบอร์โทรศัพท์ :</span> <span class="doc-kv-val doc-nowrap">${esc(c.buyer_phone || '-')}</span></div>
            ${socialGridHtml}
          </div>
        </div>

        <div class="doc-block">
          <h3 class="doc-block-title">2. ข้อมูลสำหรับยืนยันตัวตนและบัญชีที่ใช้โอนเงิน</h3>
          <div class="doc-kv-grid">
            <div class="doc-kv-full"><span class="doc-kv-label">เอกสารยืนยันตัวตน :</span> <span class="doc-kv-val">${esc(c.id_doc_type || 'บัตรประชาชน (ใช้เท่าที่จำเป็น)')}</span></div>
            <div><span class="doc-kv-label">ชื่อ-นามสกุลบนเอกสาร :</span> <span class="doc-kv-val">${esc(c.id_doc_fullname || '-')}</span></div>
            <div><span class="doc-kv-label">วันที่ยืนยันตัวตน :</span> <span class="doc-kv-val doc-nowrap">${esc(fmtThaiDate(c.verification_date))}</span></div>
            ${(c.bank_name || c.bank_account_no || c.bank_account_name) ? `
              <div><span class="doc-kv-label">บัญชี/ช่องทางที่ใช้โอนเงิน :</span> <span class="doc-kv-val">${esc(c.bank_name || '-')} <span class="doc-nowrap">(${esc(c.bank_account_no || '-')})</span></span></div>
              <div><span class="doc-kv-label">ชื่อเจ้าของบัญชีโอนเงิน :</span> <span class="doc-kv-val">${esc(c.bank_account_name || '-')} <span class="doc-nowrap">(ตรงกับบัตรประชาชน)</span></span></div>
            ` : ''}
          </div>
          ${idPhotoHtml}
        </div>

        <div class="doc-block">
          <h3 class="doc-block-title">3. ข้อมูลผู้ติดต่อสำรอง</h3>
          <div class="doc-kv-grid">
            <div><span class="doc-kv-label">ชื่อผู้ติดต่อสำรอง :</span> <span class="doc-kv-val">${esc(c.emergency_name || '-')}</span></div>
            <div><span class="doc-kv-label">ความสัมพันธ์ :</span> <span class="doc-kv-val">${esc(c.emergency_relation || '-')}</span></div>
            <div><span class="doc-kv-label">เบอร์โทรศัพท์ :</span> <span class="doc-kv-val doc-nowrap">${esc(c.emergency_phone || '-')}</span></div>
            <div><span class="doc-kv-label">ผู้ติดต่อรับทราบการผ่อนชำระแล้วหรือไม่ :</span> <span class="doc-kv-val">${esc(c.emergency_aware || '-')}</span></div>
          </div>
        </div>

        <div class="doc-block">
          <h3 class="doc-block-title">4. ข้อมูลการศึกษา (กรอกเมื่อจำเป็นและสมัครใจ)</h3>
          <div class="doc-kv-grid">
            <div><span class="doc-kv-label">สถานศึกษา :</span> <span class="doc-kv-val">${esc(c.edu_school || '-')}</span></div>
            <div><span class="doc-kv-label">ระดับชั้น :</span> <span class="doc-kv-val">${esc(c.edu_grade || '-')}</span></div>
          </div>
        </div>

        <div class="doc-block" style="margin-bottom:0.5rem;">
          <h3 class="doc-block-title">5. คำรับรองจากผู้ซื้อและการลงลายมือชื่ออิเล็กทรอนิกส์</h3>
          <p class="doc-terms-text">
            • ข้าพเจ้าขอยืนยันว่าข้อมูลที่แจ้งแก่ทางร้านเป็นความจริง และเป็นผู้ทำรายการผ่อนชำระด้วยตนเอง ยินยอมให้ทางร้านใช้ข้อมูลที่จำเป็นเพื่อการยืนยันตัวตน ติดต่อเกี่ยวกับยอดผ่อน และดำเนินการตามข้อตกลงการซื้อขายเท่านั้น
          </p>
          <p class="doc-terms-text">
            • ข้าพเจ้ารับทราบว่าจะไม่ผูกบัญชีเพิ่มเติม เปลี่ยนแปลงข้อมูลเพื่อยึดไอดี หรือกระทำการใด ๆ ที่ขัดต่อเงื่อนไขระหว่างผ่อนชำระ
          </p>
          <p class="doc-terms-text" style="font-weight:600;color:#991b1b;">
            • หากทำผิดสัญญา ยินยอมให้ร้านนำข้อมูลดังกล่าวบันทึกในระบบ Blacklist และดำเนินคดีตามกฎหมาย
          </p>
        </div>

        <div class="doc-signature-row">
          <div class="doc-electronic-seal">
            <div style="font-weight:700;color:#0f172a;margin-bottom:0.2rem;">DIGITAL AUDIT &amp; IP RECORD</div>
            <div>Contract: ${esc(c.contract_no)}</div>
            <div>IP Address: ${esc(effectiveIp)}</div>
            <div>Device: ${esc(c.device_summary || '-')}</div>
            <div>Signed At: ${esc(fmtThaiDateTime(c.signed_at))}</div>
            <div style="word-break:break-all;">SHA-256: ${esc((c.document_hash || '-').slice(0, 32))}...</div>
          </div>

          <div class="doc-sig-block">
            ${c.signature_image ? `<img class="doc-sig-img" src="${c.signature_image}" alt="ลายเซ็นผู้ซื้อ" />` : '<div style="height:64px;"></div>'}
            <div class="doc-sig-line">
              <div class="doc-sig-line-row"><strong>ชื่อผู้ซื้อ :</strong> <span class="doc-nowrap">(${esc(c.signer_printed_name || c.buyer_fullname || '..........................................')})</span></div>
              <div class="doc-sig-line-row"><strong>วันที่ :</strong> <span class="doc-nowrap">${esc(fmtThaiDate(c.signed_at || c.verification_date))}</span></div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  async function renderToCanvas(contract, shopName, includeIdPhoto, useRawIdPhoto = false) {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    const staging = document.createElement('div');
    staging.className = 'contract-export-staging';
    staging.innerHTML = renderContractDocumentHtml(contract, shopName, includeIdPhoto, useRawIdPhoto);
    document.body.appendChild(staging);

    // Wait a tick for embedded base64 images to decode
    const imgs = Array.from(staging.querySelectorAll('img'));
    await Promise.all(imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.onload = resolve;
        img.onerror = resolve;
      });
    }));

    try {
      const target = staging.querySelector('.contract-doc-sheet');
      const canvas = await global.html2canvas(target, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
        windowWidth: 1024,
        scrollX: 0,
        scrollY: 0
      });
      return canvas;
    } finally {
      document.body.removeChild(staging);
    }
  }

  function detectInAppBrowser() {
    const ua = String((global.navigator && global.navigator.userAgent) || '');
    if (/Line\//i.test(ua)) return 'LINE';
    if (/FBAN|FBAV|Messenger/i.test(ua)) return 'Facebook / Messenger';
    if (/Instagram/i.test(ua)) return 'Instagram';
    if (/TikTok|BytedanceWebview/i.test(ua)) return 'TikTok';
    return '';
  }

  function isMobileDevice() {
    const ua = String((global.navigator && global.navigator.userAgent) || '');
    return /Android|iPhone|iPad|iPod/i.test(ua);
  }

  function openExternalBrowser(rawUrl) {
    const target = new URL(rawUrl || global.location.href);
    target.searchParams.set('openExternalBrowser', '1');
    const finalUrl = target.toString();
    const inApp = detectInAppBrowser();
    if (inApp === 'LINE') {
      global.location.href = finalUrl;
      return;
    }
    if (global.navigator && global.navigator.clipboard) {
      global.navigator.clipboard.writeText(finalUrl).then(() => {
        showToast('คัดลอกลิงก์แล้ว กรุณากดปุ่ม ⋯ มุมขวาบนแล้วเลือก "เปิดในเบราว์เซอร์หลัก"');
      }).catch(() => {
        global.prompt('คัดลอกลิงก์ไปเปิดใน Safari / Chrome:', finalUrl);
      });
    } else {
      global.prompt('คัดลอกลิงก์ไปเปิดใน Safari / Chrome:', finalUrl);
    }
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => {
      if (canvas.toBlob) {
        canvas.toBlob((blob) => resolve(blob), type, quality);
      } else {
        const dataUrl = canvas.toDataURL(type, quality);
        const bin = atob(dataUrl.split(',')[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type }));
      }
    });
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function tryNativeFileShare(blob, filename, title) {
    try {
      if (!global.navigator || !global.navigator.canShare || !global.navigator.share) return 'unsupported';
      const file = new File([blob], filename, { type: blob.type });
      if (!global.navigator.canShare({ files: [file] })) return 'unsupported';
      await global.navigator.share({ files: [file], title: title || filename });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'aborted';
      return 'failed';
    }
  }

  function openSavePreviewModal(previewDataUrl, filename, inAppName) {
    let modal = document.getElementById('inapp-save-preview-modal');
    if (modal) modal.remove();
    modal = document.createElement('div');
    modal.id = 'inapp-save-preview-modal';
    modal.className = 'modal-backdrop';
    modal.innerHTML = `
      <div class="modal-panel" style="max-width:600px;">
        <div class="modal-header">
          <strong>บันทึกใบสัญญาลงโทรศัพท์ (${esc(filename)})</strong>
          <button type="button" class="btn btn-outline btn-sm" id="btn-close-save-preview">ปิด</button>
        </div>
        <div class="modal-body">
          <div class="callout callout-amber" style="margin-top:0;margin-bottom:0.85rem;">
            ${inAppName ? `คุณกำลังเปิดผ่านแอป <strong>${esc(inAppName)}</strong> ซึ่งอาจบล็อกการดาวน์โหลดไฟล์อัตโนมัติ — ` : ''}
            <strong>แตะค้างที่รูปใบสัญญาด้านล่าง</strong> แล้วเลือก <strong>"บันทึกรูปภาพ"</strong> หรือกดเปิดในเบราว์เซอร์หลัก
          </div>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.85rem;">
            <button type="button" class="btn btn-primary btn-sm" id="btn-preview-open-ext">เปิดใน Safari / Chrome</button>
          </div>
          <div style="max-height:62vh;overflow:auto;border:2px solid var(--pink-200);border-radius:14px;padding:0.5rem;background:var(--pink-50);text-align:center;">
            <img src="${previewDataUrl}" alt="แตะค้างเพื่อบันทึกรูปใบสัญญา" style="max-width:100%;height:auto;border-radius:8px;" />
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#btn-close-save-preview').addEventListener('click', () => modal.remove());
    modal.querySelector('#btn-preview-open-ext').addEventListener('click', () => openExternalBrowser());
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  }

  async function exportContractPng(contract, shopName, includeIdPhoto = true, useRawIdPhoto = false) {
    const canvas = await renderToCanvas(contract, shopName, includeIdPhoto, useRawIdPhoto);
    const filename = `${contract.contract_no || 'RoV-Contract'}.png`;
    const blob = await canvasToBlob(canvas, 'image/png');
    const inApp = detectInAppBrowser();

    if (inApp || isMobileDevice()) {
      const shareRes = await tryNativeFileShare(blob, filename, `ใบสัญญา ${contract.contract_no || ''}`);
      if (shareRes === 'shared' || shareRes === 'aborted') return;
      if (inApp) {
        openSavePreviewModal(canvas.toDataURL('image/png'), filename, inApp);
        return;
      }
    }

    triggerBlobDownload(blob, filename);
  }

  async function exportContractPdf(contract, shopName, includeIdPhoto = true, useRawIdPhoto = false) {
    const canvas = await renderToCanvas(contract, shopName, includeIdPhoto, useRawIdPhoto);
    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const { jsPDF } = global.jspdf;

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 8;
    const usableWidth = pageWidth - margin * 2;
    const usableHeight = pageHeight - margin * 2;

    const imgProps = { width: canvas.width, height: canvas.height };
    let renderWidth = usableWidth;
    let renderHeight = (imgProps.height * renderWidth) / imgProps.width;

    // Fit cleanly on 1 A4 page if within 1.28x height, otherwise paginate cleanly
    if (renderHeight <= usableHeight * 1.28) {
      if (renderHeight > usableHeight) {
        const ratio = usableHeight / renderHeight;
        renderHeight = usableHeight;
        renderWidth = renderWidth * ratio;
      }
      const xOffset = (pageWidth - renderWidth) / 2;
      pdf.addImage(imgData, 'JPEG', xOffset, margin, renderWidth, renderHeight);
    } else {
      let heightLeft = renderHeight;
      let position = margin;
      pdf.addImage(imgData, 'JPEG', margin, position, renderWidth, renderHeight);
      heightLeft -= usableHeight;

      while (heightLeft > 5) {
        position = heightLeft - renderHeight + margin;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', margin, position, renderWidth, renderHeight);
        heightLeft -= usableHeight;
      }
    }

    const filename = `${contract.contract_no || 'RoV-Contract'}.pdf`;
    const inApp = detectInAppBrowser();
    const pdfBlob = pdf.output('blob');

    if (inApp || isMobileDevice()) {
      const shareRes = await tryNativeFileShare(pdfBlob, filename, `ใบสัญญา ${contract.contract_no || ''}`);
      if (shareRes === 'shared' || shareRes === 'aborted') return;
      if (inApp) {
        openSavePreviewModal(imgData, filename, inApp);
        return;
      }
    }

    triggerBlobDownload(pdfBlob, filename);
  }

  function showToast(message) {
    let container = document.getElementById('global-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'global-toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  global.ContractRenderer = {
    esc,
    fmtMoney,
    fmtThaiDate,
    fmtThaiDateTime,
    contractTypeLabel,
    statusLabel,
    detectInAppBrowser,
    openExternalBrowser,
    renderContractDocumentHtml,
    exportContractPng,
    exportContractPdf,
    showToast
  };
})(window);

