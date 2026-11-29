require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const {
  getStorageMode,
  hashPassword,
  verifyPassword,
  generateToken,
  generateUniqueContractNo,
  getSettings,
  setSettingsBulk,
  logIpEvent,
  getLastViewedLog,
  getContractByToken,
  getContractByNo,
  getContractById,
  createContract,
  updateContractSign,
  patchContractAdmin,
  deleteContract,
  deleteContractsBulk,
  listContracts,
  getStats,
  getContractIpLogs,
  getRelatedContracts
} = require('./src/db');
const {
  sendDiscordWebhook,
  sendLineMessagingApi,
  sendLineNotify,
  notifyContractSigned
} = require('./src/notify');

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', true);
app.use(express.json({ limit: '4.4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4.4mb' }));

// Friendly JSON handler when payload exceeds Vercel / Express 4.4 MB limit
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({
      error: 'ขนาดไฟล์รูปภาพรวมเกินขีดจำกัดของระบบ (สูงสุด 4.4 MB) กรุณาเลือกไฟล์รูปขนาดเล็กลงแล้วลองใหม่อีกครั้ง'
    });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'รูปแบบข้อมูลที่ส่งมาไม่ถูกต้อง (Invalid JSON)' });
  }
  next(err);
});

// Static assets (including /vendor/html2canvas.min.js and /vendor/jspdf.umd.min.js in public/vendor)
app.use(express.static(path.join(__dirname, 'public')));

// --- Helpers ---
function normalizeIp(raw) {
  if (!raw) return '';
  let ip = String(raw).trim();
  if (ip.includes(',')) {
    ip = ip.split(',')[0].trim();
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (ip === '::1') {
    ip = '127.0.0.1';
  }
  return ip;
}

function extractClientIpInfo(req) {
  const vercelIp = req.headers['x-vercel-forwarded-for'];
  const cfIp = req.headers['cf-connecting-ip'];
  const trueClientIp = req.headers['true-client-ip'];
  const realIp = req.headers['x-real-ip'];
  const forwardedFor = req.headers['x-forwarded-for'] || vercelIp || '';
  const rawDetected =
    vercelIp ||
    cfIp ||
    trueClientIp ||
    realIp ||
    forwardedFor ||
    req.ip ||
    req.socket?.remoteAddress ||
    '';

  const ipAddress = normalizeIp(rawDetected) || 'unknown';
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);

  return {
    ipAddress,
    forwardedFor: String(forwardedFor).slice(0, 300),
    userAgent,
    deviceSummary: summarizeUserAgent(userAgent)
  };
}

function summarizeUserAgent(ua) {
  if (!ua) return 'ไม่ทราบอุปกรณ์';
  let os = 'Unknown OS';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS / iPadOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Line\//i.test(ua)) browser = 'LINE In-App Browser';
  else if (/FBAN|FBAV/i.test(ua)) browser = 'Facebook In-App Browser';
  else if (/Instagram/i.test(ua)) browser = 'Instagram In-App Browser';
  else if (/TikTok|BytedanceWebview/i.test(ua)) browser = 'TikTok In-App Browser';
  else if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  return `${os} • ${browser}`;
}

// --- Lightweight Sliding-Window Rate Limiter ---
function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();
  let lastPrune = Date.now();

  function prune(now) {
    if (now - lastPrune < 60000 && hits.size < 2000) return;
    lastPrune = now;
    for (const [key, entry] of hits.entries()) {
      const valid = entry.filter((ts) => now - ts < windowMs);
      if (valid.length === 0) hits.delete(key);
      else hits.set(key, valid);
    }
  }

  const middleware = (req, res, next) => {
    const now = Date.now();
    prune(now);
    const ip = extractClientIpInfo(req).ipAddress || 'unknown';
    const prev = (hits.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (prev.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - prev[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: message || `คำขอถี่เกินกำหนด กรุณารอประมาณ ${retryAfterSec} วินาทีแล้วลองใหม่อีกครั้ง`
      });
    }
    prev.push(now);
    hits.set(ip, prev);
    req.rateLimitReset = () => hits.delete(ip);
    next();
  };

  return middleware;
}

const loginLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 8,
  message: 'พยายามเข้าสู่ระบบผิดพลาดหลายครั้ง กรุณารอ 10 นาทีแล้วลองใหม่อีกครั้ง'
});

const signLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: 'มีการส่งฟอร์มสัญญาถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
});

const unlockLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 8,
  message: 'กรอกรหัสปลดล็อกผิดเกินจำนวนครั้งที่กำหนด กรุณารอ 10 นาทีแล้วลองใหม่'
});

const verifyLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 25,
  message: 'ตรวจสอบเลขที่สัญญาถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
});

function getBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || req.protocol || 'https';
  const host = req.headers['x-forwarded-host']?.split(',')[0]?.trim() || req.get('host');
  return `${proto}://${host}`;
}

function getHmacSecret(settings) {
  return process.env.SESSION_SECRET || settings?.admin_password_hash || 'rov-contract-default-secret';
}

function isUsingDefaultPassword(settings) {
  const defaultPw = process.env.ADMIN_PASSWORD || 'admin1234';
  return verifyPassword(defaultPw, settings?.admin_password_hash || '');
}

function createAdminToken(secret) {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 7; // 7 days
  const payload = `admin.${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token, secret) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [role, expStr, sig] = parts;
  if (role !== 'admin') return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${role}.${expStr}`).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function createContractUnlockToken(contractId, secret, ttlMs = 1000 * 60 * 60) {
  const exp = Date.now() + ttlMs;
  const payload = `unlock.${Number(contractId)}.${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyContractUnlockToken(tokenStr, contractId, secret) {
  if (!tokenStr || typeof tokenStr !== 'string') return false;
  const parts = tokenStr.split('.');
  if (parts.length !== 4) return false;
  const [kind, idStr, expStr, sig] = parts;
  if (kind !== 'unlock' || Number(idStr) !== Number(contractId)) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${kind}.${idStr}.${expStr}`).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx > -1) {
      const k = pair.slice(0, idx).trim();
      const v = decodeURIComponent(pair.slice(idx + 1).trim());
      out[k] = v;
    }
  });
  return out;
}

function hasContractViewAccess(req, contract, settings) {
  if (!contract || contract.status === 'pending') return true;
  const secret = getHmacSecret(settings);
  const cookies = parseCookies(req);
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const adminToken = bearer || cookies.rov_admin_session || '';
  if (verifyAdminToken(adminToken, secret)) return true;

  const unlockHeader = String(req.headers['x-contract-unlock'] || req.query.unlock_token || '').trim();
  const unlockCookie = cookies[`rov_unlock_${contract.id}`] || cookies.rov_signer_unlock || '';
  if (verifyContractUnlockToken(unlockHeader, contract.id, secret)) return true;
  if (verifyContractUnlockToken(unlockCookie, contract.id, secret)) return true;
  return false;
}

async function requireAdmin(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseCookies(req);
    const token = bearer || cookies.rov_admin_session || '';

    const settings = await getSettings();
    const secret = getHmacSecret(settings);
    if (!verifyAdminToken(token, secret)) {
      return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบสำหรับผู้ดูแลร้านค้า' });
    }
    req.shopSettings = settings;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message || 'ไม่สามารถตรวจสอบสิทธิ์ได้' });
  }
}

function computeDocumentHash(data) {
  const isDataLock = data.contract_type === 'data_lock';
  const basePayload = isDataLock
    ? {
        contract_no: data.contract_no,
        contract_type: 'data_lock',
        game_name: data.game_name,
        account_code: data.account_code,
        total_price: Number(data.total_price || 0),
        data_change_date: data.data_change_date || '',
        buyer_fullname: data.buyer_fullname,
        buyer_dob: data.buyer_dob,
        buyer_phone: data.buyer_phone,
        bank_name: data.bank_name || '',
        bank_account_no: data.bank_account_no || '',
        bank_account_name: data.bank_account_name || '',
        signer_printed_name: data.signer_printed_name,
        signed_ip: data.signed_ip,
        public_ip: data.public_ip,
        signed_at: data.signed_at,
        consent_blacklist: Boolean(data.consent_blacklist),
        signature_len: (data.signature_image || '').length
      }
    : {
        contract_no: data.contract_no,
        game_name: data.game_name,
        account_code: data.account_code,
        total_price: Number(data.total_price || 0),
        down_payment: Number(data.down_payment || 0),
        remaining_balance: Number(data.remaining_balance || 0),
        installment_count: Number(data.installment_count || 1),
        installment_amount: Number(data.installment_amount || 0),
        buyer_fullname: data.buyer_fullname,
        buyer_dob: data.buyer_dob,
        buyer_phone: data.buyer_phone,
        id_doc_fullname: data.id_doc_fullname,
        bank_name: data.bank_name || '',
        bank_account_no: data.bank_account_no || '',
        bank_account_name: data.bank_account_name || '',
        emergency_name: data.emergency_name,
        emergency_phone: data.emergency_phone,
        signer_printed_name: data.signer_printed_name,
        signed_ip: data.signed_ip,
        public_ip: data.public_ip,
        signed_at: data.signed_at,
        consent_blacklist: Boolean(data.consent_blacklist),
        signature_len: (data.signature_image || '').length
      };
  return crypto.createHash('sha256').update(JSON.stringify(basePayload)).digest('hex');
}

function extractDigits(str) {
  return String(str || '').replace(/\D+/g, '');
}

function isValidThaiPhone(raw) {
  const digits = extractDigits(raw);
  return /^0\d{8,9}$/.test(digits);
}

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

function cleanSocialValue(val) {
  const s = String(val || '').trim();
  return s === '-' ? '' : s;
}

function composeContactChannelSummary(body) {
  const parts = [];
  const fb = cleanSocialValue(body.contact_facebook);
  const line = cleanSocialValue(body.contact_line);
  const ig = cleanSocialValue(body.contact_instagram);
  const x = cleanSocialValue(body.contact_x);
  if (fb) parts.push(`FB: ${fb}`);
  if (line) parts.push(`LINE: ${line}`);
  if (ig) parts.push(`IG: ${ig}`);
  if (x) parts.push(`X: ${x}`);
  if (parts.length > 0) return parts.join(' | ');
  return String(body.buyer_contact_channel || '').trim();
}

function validateCustomerPayload(body, { requireIdPhoto = true, contractType = 'installment' } = {}) {
  const isDataLock = contractType === 'data_lock';

  const required = isDataLock
    ? [
        ['buyer_fullname', 'ชื่อ-นามสกุลจริงของผู้ทำสัญญา'],
        ['buyer_nickname', 'ชื่อเล่น'],
        ['buyer_dob', 'วัน/เดือน/ปีเกิด'],
        ['buyer_phone', 'เบอร์โทรศัพท์'],
        ['bank_name', 'ธนาคาร / ช่องทางที่ใช้ทำรายการ'],
        ['bank_account_no', 'เลขที่บัญชี / เบอร์วอลเล็ท'],
        ['bank_account_name', 'ชื่อเจ้าของบัญชี'],
        ['signer_printed_name', 'ชื่อผู้ทำสัญญาใต้ลายเซ็น'],
        ['signature_image', 'ลายมือชื่ออิเล็กทรอนิกส์']
      ]
    : [
        ['buyer_fullname', 'ชื่อ-นามสกุลจริงของผู้ซื้อ'],
        ['buyer_nickname', 'ชื่อเล่น'],
        ['buyer_dob', 'วัน/เดือน/ปีเกิด'],
        ['buyer_phone', 'เบอร์โทรศัพท์ผู้ซื้อ'],
        ['id_doc_fullname', 'ชื่อ-นามสกุลบนบัตรประชาชน'],
        ['verification_date', 'วันที่ยืนยันตัวตน'],
        ['bank_name', 'ธนาคาร / ช่องทางที่ใช้โอนเงิน'],
        ['bank_account_no', 'เลขที่บัญชี / เบอร์วอลเล็ทที่ใช้โอนเงิน'],
        ['bank_account_name', 'ชื่อเจ้าของบัญชีที่ใช้โอนเงิน'],
        ['emergency_name', 'ชื่อผู้ติดต่อสำรอง'],
        ['emergency_relation', 'ความสัมพันธ์ของผู้ติดต่อสำรอง'],
        ['emergency_phone', 'เบอร์โทรศัพท์ผู้ติดต่อสำรอง'],
        ['emergency_aware', 'สถานะการรับทราบของผู้ติดต่อสำรอง'],
        ['signer_printed_name', 'ชื่อผู้ซื้อใต้ลายเซ็น'],
        ['signature_image', 'ลายมือชื่ออิเล็กทรอนิกส์']
      ];

  for (const [key, label] of required) {
    if (!body[key] || String(body[key]).trim() === '') {
      return `กรุณากรอกข้อมูลให้ครบถ้วน: ${label}`;
    }
  }

  const contactSummary = composeContactChannelSummary(body);
  if (!contactSummary) {
    return 'กรุณาระบุช่องทางโซเชียลที่ใช้ติดต่ออย่างน้อย 1 ช่องทาง (Facebook, LINE, Instagram หรือ X)';
  }

  const age = Number(body.buyer_age);
  if (!Number.isFinite(age) || age < 7 || age > 100) {
    return 'กรุณาระบุอายุที่ถูกต้อง (7 - 100 ปี)';
  }

  if (!isValidThaiPhone(body.buyer_phone)) {
    return 'กรุณากรอกเบอร์โทรศัพท์ให้ถูกต้อง (ตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0)';
  }

  const accDigits = extractDigits(body.bank_account_no);
  if (accDigits.length < 6) {
    return 'กรุณากรอกเลขที่บัญชีหรือเบอร์วอลเล็ทให้ครบถ้วน';
  }

  const normBankName = normalizePersonName(body.bank_account_name);
  if (isDataLock) {
    const normBuyerName = normalizePersonName(body.buyer_fullname);
    if (normBuyerName.length < 3 || normBankName !== normBuyerName) {
      return 'ชื่อเจ้าของบัญชีต้องตรงกับชื่อ-นามสกุลจริงของผู้ทำสัญญาเท่านั้น (ไม่อนุญาตให้ใช้บัญชีบุคคลอื่น)';
    }
  } else {
    if (!isValidThaiPhone(body.emergency_phone)) {
      return 'กรุณากรอกเบอร์โทรศัพท์ผู้ติดต่อสำรองให้ถูกต้อง (ตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0)';
    }

    if (extractDigits(body.buyer_phone) === extractDigits(body.emergency_phone)) {
      return 'เบอร์โทรศัพท์ผู้ติดต่อสำรองต้องไม่ซ้ำกับเบอร์โทรศัพท์ของผู้ซื้อ';
    }

    const normIdName = normalizePersonName(body.id_doc_fullname);
    if (normIdName.length < 3 || normBankName !== normIdName) {
      return 'ชื่อเจ้าของบัญชีที่ใช้โอนเงินต้องตรงกับชื่อ-นามสกุลบนบัตรประชาชนเท่านั้น (ไม่อนุญาตให้ใช้บัญชีบุคคลอื่น)';
    }

    if (requireIdPhoto && (!body.id_card_image || !String(body.id_card_image).trim())) {
      return 'กรุณาอัปโหลดรูปบัตรประชาชน (พร้อมขีดปิดข้อมูลที่ไม่จำเป็น) ก่อนลงนามสัญญา';
    }
  }

  if (!body.consent_truth || !body.consent_no_hijack) {
    return 'กรุณากดยอมรับคำรับรองและเงื่อนไขสัญญาทั้ง 2 ข้อก่อนลงนาม';
  }

  if (!body.consent_blacklist) {
    return 'กรุณากดยืนยันข้อตกลงกรณีผิดสัญญา (ยินยอมบันทึก Blacklist และดำเนินคดีตามกฎหมาย) ด้านล่างสุดก่อนลงนาม';
  }

  if (!String(body.signature_image).startsWith('data:image/')) {
    return 'รูปแบบลายมือชื่อไม่ถูกต้อง กรุณาเซ็นชื่อใหม่อีกครั้ง';
  }

  if (!isDataLock) {
    if (body.id_card_image && !String(body.id_card_image).startsWith('data:image/')) {
      return 'รูปแบบไฟล์รูปเอกสารยืนยันตัวตนไม่ถูกต้อง';
    }
    if (body.id_card_raw_image && !String(body.id_card_raw_image).startsWith('data:image/')) {
      return 'รูปแบบไฟล์รูปเอกสารยืนยันตัวตนต้นฉบับไม่ถูกต้อง';
    }
  }

  return null;
}

function sanitizePublicIp(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 64);
  if (/^[0-9a-fA-F.:]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function maskString(str) {
  if (!str) return '-';
  const s = String(str).trim();
  if (s.length <= 4) return s[0] + '***';
  return s.slice(0, Math.min(6, Math.ceil(s.length * 0.5))) + '***';
}

function maskIp(ip) {
  if (!ip) return '-';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.***.${parts[3]}`;
  }
  if (ip.includes(':')) {
    const parts = ip.split(':');
    return `${parts.slice(0, 2).join(':')}:****:${parts.slice(-1)[0]}`;
  }
  return ip;
}

function buildMaskedContractSummary(contract) {
  return {
    id: contract.id,
    contract_no: contract.contract_no,
    token: contract.token,
    status: contract.status,
    contract_type: contract.contract_type || 'installment',
    game_name: contract.game_name,
    account_code: contract.account_code,
    account_details: contract.account_details,
    total_price: contract.total_price,
    down_payment: contract.down_payment,
    remaining_balance: contract.remaining_balance,
    installment_count: contract.installment_count,
    installment_amount: contract.installment_amount,
    paid_installments: contract.paid_installments,
    payment_schedule: contract.payment_schedule,
    data_change_date: contract.data_change_date || '',
    special_terms: contract.special_terms,
    buyer_masked: maskString(contract.buyer_fullname),
    signed_ip_masked: maskIp(contract.signed_ip),
    device_summary: contract.device_summary || '-',
    document_hash: contract.document_hash || '-',
    created_at: contract.created_at,
    signed_at: contract.signed_at
  };
}

function buildCookieString(req, name, value, maxAge) {
  const isHttps = req.secure || req.headers['x-forwarded-proto']?.split(',')[0]?.trim() === 'https';
  const sameSite = isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; ${sameSite}; Max-Age=${maxAge}`;
}

function buildSessionCookie(req, value, maxAge) {
  return buildCookieString(req, 'rov_admin_session', value, maxAge);
}

// --- Public API ---
app.get('/api/public/config', async (req, res) => {
  try {
    const settings = await getSettings();
    const ipInfo = extractClientIpInfo(req);
    res.json({
      shop_name: settings.shop_name,
      shop_contact: settings.shop_contact,
      watermark_text: settings.watermark_text,
      allow_walkin: settings.allow_walkin === '1',
      require_id_photo: settings.require_id_photo !== '0',
      detected_ip: ipInfo.ipAddress,
      forwarded_for: ipInfo.forwardedFor,
      device_summary: ipInfo.deviceSummary
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/public/contracts/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const rawContract = await getContractByToken(token, { hydrateMedia: false });
    if (!rawContract) {
      return res.status(404).json({ error: 'ไม่พบใบสัญญานี้ หรือลิงก์อาจไม่ถูกต้อง' });
    }

    const ipInfo = extractClientIpInfo(req);
    const clientPublicIp = sanitizePublicIp(req.query.public_ip || '');

    const lastLog = await getLastViewedLog(rawContract.id);
    const shouldLog =
      !lastLog ||
      lastLog.ip_address !== ipInfo.ipAddress ||
      Date.now() - new Date(lastLog.created_at).getTime() > 60000;

    if (shouldLog) {
      await logIpEvent({
        contractId: rawContract.id,
        eventType: 'VIEWED',
        ipAddress: ipInfo.ipAddress,
        publicIp: clientPublicIp,
        forwardedFor: ipInfo.forwardedFor,
        userAgent: ipInfo.userAgent
      });
    }

    const settings = await getSettings();
    const authorized = hasContractViewAccess(req, rawContract, settings);

    if (!authorized) {
      return res.json({
        locked: true,
        contract: buildMaskedContractSummary(rawContract),
        shop: {
          shop_name: settings.shop_name,
          shop_contact: settings.shop_contact,
          watermark_text: settings.watermark_text,
          require_id_photo: settings.require_id_photo !== '0'
        },
        client: {
          detected_ip: ipInfo.ipAddress,
          device_summary: ipInfo.deviceSummary
        }
      });
    }

    const fullContract =
      rawContract.status !== 'pending'
        ? await getContractByToken(token, { hydrateMedia: true })
        : rawContract;

    const safeContract = { ...fullContract };
    delete safeContract.admin_notes;
    delete safeContract.id_card_raw_image;

    res.json({
      locked: false,
      contract: safeContract,
      shop: {
        shop_name: settings.shop_name,
        shop_contact: settings.shop_contact,
        watermark_text: settings.watermark_text,
        require_id_photo: settings.require_id_photo !== '0'
      },
      client: {
        detected_ip: ipInfo.ipAddress,
        device_summary: ipInfo.deviceSummary
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/public/contracts/:token/unlock', unlockLimiter, async (req, res) => {
  try {
    const { token } = req.params;
    const rawContract = await getContractByToken(token, { hydrateMedia: false });
    if (!rawContract) {
      return res.status(404).json({ error: 'ไม่พบใบสัญญานี้' });
    }

    const inputLast4 = extractDigits(req.body.phone_last4).slice(-4);
    const actualDigits = extractDigits(rawContract.buyer_phone);
    const actualLast4 = actualDigits.slice(-4);

    if (!inputLast4 || inputLast4.length !== 4 || !actualLast4 || inputLast4 !== actualLast4) {
      return res.status(403).json({
        error: 'เลขท้ายเบอร์โทรศัพท์ 4 ตัวไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง'
      });
    }

    if (req.rateLimitReset) req.rateLimitReset();

    const settings = await getSettings();
    const secret = getHmacSecret(settings);
    const unlockToken = createContractUnlockToken(rawContract.id, secret, 1000 * 60 * 30);

    const ipInfo = extractClientIpInfo(req);
    await logIpEvent({
      contractId: rawContract.id,
      eventType: 'UNLOCKED',
      ipAddress: ipInfo.ipAddress,
      forwardedFor: ipInfo.forwardedFor,
      userAgent: ipInfo.userAgent
    });

    const fullContract = await getContractByToken(token, { hydrateMedia: true });
    const safeContract = { ...fullContract };
    delete safeContract.admin_notes;
    delete safeContract.id_card_raw_image;

    res.setHeader('Set-Cookie', buildCookieString(req, `rov_unlock_${rawContract.id}`, unlockToken, 60 * 30));
    res.json({
      ok: true,
      locked: false,
      unlock_token: unlockToken,
      contract: safeContract
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/public/contracts/:token/sign', signLimiter, async (req, res) => {
  try {
    const { token } = req.params;
    const contract = await getContractByToken(token, { hydrateMedia: false });
    if (!contract) {
      return res.status(404).json({ error: 'ไม่พบใบสัญญานี้' });
    }
    if (contract.status !== 'pending') {
      return res.status(400).json({ error: 'ใบสัญญานี้ได้รับการลงนามเรียบร้อยแล้ว ไม่สามารถแก้ไขซ้ำได้' });
    }

    const settings = await getSettings();
    const contractType = contract.contract_type === 'data_lock' ? 'data_lock' : 'installment';
    const isDataLock = contractType === 'data_lock';
    const requireIdPhoto = !isDataLock && settings.require_id_photo !== '0';
    const validationError = validateCustomerPayload(req.body, { requireIdPhoto, contractType });
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const ipInfo = extractClientIpInfo(req);
    const publicIp = sanitizePublicIp(req.body.client_public_ip);
    const effectiveSignedIp = ipInfo.ipAddress === '127.0.0.1' && publicIp ? publicIp : ipInfo.ipAddress;
    const nowIso = new Date().toISOString();

    const contactSummary = composeContactChannelSummary(req.body);
    const merged = {
      ...contract,
      contract_type: contractType,
      buyer_fullname: String(req.body.buyer_fullname).trim(),
      buyer_nickname: String(req.body.buyer_nickname).trim(),
      buyer_age: Number(req.body.buyer_age),
      buyer_dob: String(req.body.buyer_dob).trim(),
      buyer_phone: String(req.body.buyer_phone).trim(),
      buyer_contact_channel: contactSummary,
      contact_facebook: cleanSocialValue(req.body.contact_facebook),
      contact_line: cleanSocialValue(req.body.contact_line),
      contact_instagram: cleanSocialValue(req.body.contact_instagram),
      contact_x: cleanSocialValue(req.body.contact_x),
      id_doc_type: isDataLock ? '' : String(req.body.id_doc_type || 'บัตรประชาชน (ใช้เท่าที่จำเป็น)').trim(),
      id_doc_fullname: isDataLock ? '' : String(req.body.id_doc_fullname).trim(),
      verification_date: isDataLock ? nowIso.slice(0, 10) : String(req.body.verification_date).trim(),
      id_card_image: isDataLock ? '' : String(req.body.id_card_image || ''),
      id_card_raw_image: isDataLock ? '' : String(req.body.id_card_raw_image || ''),
      bank_name: String(req.body.bank_name).trim(),
      bank_account_no: String(req.body.bank_account_no).trim(),
      bank_account_name: String(req.body.bank_account_name).trim(),
      emergency_name: isDataLock ? '' : String(req.body.emergency_name).trim(),
      emergency_relation: isDataLock ? '' : String(req.body.emergency_relation).trim(),
      emergency_phone: isDataLock ? '' : String(req.body.emergency_phone).trim(),
      emergency_aware: isDataLock ? '' : String(req.body.emergency_aware).trim(),
      edu_school: isDataLock ? '' : String(req.body.edu_school || '').trim(),
      edu_grade: isDataLock ? '' : String(req.body.edu_grade || '').trim(),
      consent_truth: true,
      consent_no_hijack: true,
      consent_blacklist: true,
      signature_image: String(req.body.signature_image),
      signer_printed_name: String(req.body.signer_printed_name).trim(),
      signed_ip: effectiveSignedIp,
      public_ip: publicIp || effectiveSignedIp,
      forwarded_for: ipInfo.forwardedFor,
      user_agent: ipInfo.userAgent,
      device_summary: ipInfo.deviceSummary,
      signed_at: nowIso
    };

    merged.document_hash = computeDocumentHash(merged);

    const signedContract = await updateContractSign(contract.id, merged);

    await logIpEvent({
      contractId: contract.id,
      eventType: 'SIGNED',
      ipAddress: effectiveSignedIp,
      publicIp: publicIp || '',
      forwardedFor: ipInfo.forwardedFor,
      userAgent: ipInfo.userAgent
    });

    const baseUrl = getBaseUrl(req);
    await notifyContractSigned(signedContract, baseUrl).catch((err) => {
      console.error('[Notify] Error:', err.message);
    });

    const unlockToken = createContractUnlockToken(signedContract.id, getHmacSecret(settings), 1000 * 60 * 60);
    res.setHeader('Set-Cookie', buildCookieString(req, `rov_unlock_${signedContract.id}`, unlockToken, 60 * 60));

    const safeContract = { ...signedContract };
    delete safeContract.admin_notes;
    delete safeContract.id_card_raw_image;
    res.json({ ok: true, locked: false, unlock_token: unlockToken, contract: safeContract });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/public/contracts/walkin', signLimiter, async (req, res) => {
  try {
    const settings = await getSettings();
    if (settings.allow_walkin !== '1') {
      return res.status(403).json({ error: 'ทางร้านปิดรับการกรอกฟอร์มด้วยตนเองชั่วคราว กรุณาขอลิงก์สัญญาจากแอดมินร้านค้า' });
    }

    const requireIdPhoto = settings.require_id_photo !== '0';
    const validationError = validateCustomerPayload(req.body, { requireIdPhoto });
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const ipInfo = extractClientIpInfo(req);
    const publicIp = sanitizePublicIp(req.body.client_public_ip);
    const effectiveSignedIp = ipInfo.ipAddress === '127.0.0.1' && publicIp ? publicIp : ipInfo.ipAddress;
    const nowIso = new Date().toISOString();

    const totalPrice = Math.max(0, Number(req.body.total_price || 0));
    const downPayment =
      req.body.down_payment_percent !== undefined && req.body.down_payment_percent !== ''
        ? Math.round(totalPrice * Math.min(100, Math.max(0, Number(req.body.down_payment_percent || 0)))) / 100
        : Math.max(0, Number(req.body.down_payment || 0));
    const remainingBalance = Math.max(0, Math.round((totalPrice - downPayment) * 100) / 100);
    const installmentCount = Math.max(1, parseInt(req.body.installment_count || 1, 10));
    const installmentAmount = req.body.installment_amount
      ? Math.max(0, Number(req.body.installment_amount))
      : remainingBalance > 0
        ? Math.ceil((remainingBalance / installmentCount) * 100) / 100
        : 0;

    const contractNo = await generateUniqueContractNo();
    const token = generateToken();
    const contactSummary = composeContactChannelSummary(req.body);

    const record = {
      contract_no: contractNo,
      token,
      status: 'signed',
      created_by: 'walkin',
      game_name: String(req.body.game_name || 'RoV (Arena of Valor)').trim(),
      account_code: String(req.body.account_code || '').trim(),
      account_details: String(req.body.account_details || '').trim(),
      total_price: totalPrice,
      down_payment: downPayment,
      remaining_balance: remainingBalance,
      installment_count: installmentCount,
      installment_amount: installmentAmount,
      payment_schedule: String(req.body.payment_schedule || '').trim(),
      special_terms: String(req.body.special_terms || '').trim(),

      buyer_fullname: String(req.body.buyer_fullname).trim(),
      buyer_nickname: String(req.body.buyer_nickname).trim(),
      buyer_age: Number(req.body.buyer_age),
      buyer_dob: String(req.body.buyer_dob).trim(),
      buyer_phone: String(req.body.buyer_phone).trim(),
      buyer_contact_channel: contactSummary,
      contact_facebook: cleanSocialValue(req.body.contact_facebook),
      contact_line: cleanSocialValue(req.body.contact_line),
      contact_instagram: cleanSocialValue(req.body.contact_instagram),
      contact_x: cleanSocialValue(req.body.contact_x),

      id_doc_type: String(req.body.id_doc_type || 'บัตรประชาชน (ใช้เท่าที่จำเป็น)').trim(),
      id_doc_fullname: String(req.body.id_doc_fullname).trim(),
      verification_date: String(req.body.verification_date).trim(),
      id_card_image: String(req.body.id_card_image || ''),
      id_card_raw_image: String(req.body.id_card_raw_image || ''),
      bank_name: String(req.body.bank_name).trim(),
      bank_account_no: String(req.body.bank_account_no).trim(),
      bank_account_name: String(req.body.bank_account_name).trim(),

      emergency_name: String(req.body.emergency_name).trim(),
      emergency_relation: String(req.body.emergency_relation).trim(),
      emergency_phone: String(req.body.emergency_phone).trim(),
      emergency_aware: String(req.body.emergency_aware).trim(),

      edu_school: String(req.body.edu_school || '').trim(),
      edu_grade: String(req.body.edu_grade || '').trim(),

      consent_truth: true,
      consent_no_hijack: true,
      consent_blacklist: true,
      signature_image: String(req.body.signature_image),
      signer_printed_name: String(req.body.signer_printed_name).trim(),

      signed_ip: effectiveSignedIp,
      public_ip: publicIp || effectiveSignedIp,
      forwarded_for: ipInfo.forwardedFor,
      user_agent: ipInfo.userAgent,
      device_summary: ipInfo.deviceSummary,
      created_at: nowIso,
      signed_at: nowIso,
      updated_at: nowIso
    };

    record.document_hash = computeDocumentHash(record);

    const signedContract = await createContract(record);

    await logIpEvent({
      contractId: signedContract.id,
      eventType: 'SIGNED',
      ipAddress: effectiveSignedIp,
      publicIp: publicIp || '',
      forwardedFor: ipInfo.forwardedFor,
      userAgent: ipInfo.userAgent
    });

    const baseUrl = getBaseUrl(req);
    await notifyContractSigned(signedContract, baseUrl).catch((err) => {
      console.error('[Notify] Error:', err.message);
    });

    const unlockToken = createContractUnlockToken(signedContract.id, getHmacSecret(settings), 1000 * 60 * 60);
    res.setHeader('Set-Cookie', buildCookieString(req, `rov_unlock_${signedContract.id}`, unlockToken, 60 * 60));

    const safeContract = { ...signedContract };
    delete safeContract.admin_notes;
    delete safeContract.id_card_raw_image;
    res.json({ ok: true, locked: false, unlock_token: unlockToken, contract: safeContract });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/public/verify/:contractNo', verifyLimiter, async (req, res) => {
  try {
    const contractNo = String(req.params.contractNo || '').trim().toUpperCase();
    const contract = await getContractByNo(contractNo);
    if (!contract) {
      return res.status(404).json({ valid: false, error: 'ไม่พบเลขที่สัญญานี้ในระบบ' });
    }

    const ipInfo = extractClientIpInfo(req);
    await logIpEvent({
      contractId: contract.id,
      eventType: 'VERIFIED',
      ipAddress: ipInfo.ipAddress,
      forwardedFor: ipInfo.forwardedFor,
      userAgent: ipInfo.userAgent
    });

    const settings = await getSettings();
    res.json({
      valid: true,
      shop_name: settings.shop_name,
      contract_no: contract.contract_no,
      status: contract.status,
      contract_type: contract.contract_type || 'installment',
      data_change_date: contract.data_change_date || '',
      game_name: contract.game_name,
      account_code: contract.account_code || '-',
      total_price: contract.total_price,
      remaining_balance: contract.remaining_balance,
      installment_count: contract.installment_count,
      paid_installments: contract.paid_installments,
      buyer_masked: maskString(contract.buyer_fullname),
      signed_ip_masked: maskIp(contract.signed_ip),
      device_summary: contract.device_summary || '-',
      document_hash: contract.document_hash || '-',
      created_at: contract.created_at,
      signed_at: contract.signed_at
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Health Check (Google AI Studio / Cloud Run / Vercel) ---
app.get('/api/health', (req, res) => {
  res.json({ ok: true, storage_mode: getStorageMode() });
});

// --- Admin Auth & Management API ---
app.post('/api/admin/login', loginLimiter, async (req, res) => {
  try {
    const password = String(req.body.password || '');
    const settings = await getSettings();
    if (!verifyPassword(password, settings.admin_password_hash)) {
      return res.status(401).json({ error: 'รหัสผ่านแอดมินไม่ถูกต้อง' });
    }

    if (req.rateLimitReset) req.rateLimitReset();

    const token = createAdminToken(getHmacSecret(settings));
    res.setHeader('Set-Cookie', buildSessionCookie(req, token, 60 * 60 * 24 * 7));
    res.json({
      ok: true,
      token,
      storage_mode: getStorageMode(),
      using_default_password: isUsingDefaultPassword(settings)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', buildSessionCookie(req, '', 0));
  res.json({ ok: true });
});

app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({
    ok: true,
    shop_name: req.shopSettings.shop_name,
    storage_mode: getStorageMode(),
    using_default_password: isUsingDefaultPassword(req.shopSettings)
  });
});

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  try {
    const stats = await getStats();
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/contracts', requireAdmin, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const status = String(req.query.status || 'all').trim();
    const contractType = String(req.query.contract_type || 'all').trim();
    const page = Math.max(1, parseInt(req.query.page || 1, 10) || 1);
    const pageSize = Math.min(100, Math.max(5, parseInt(req.query.page_size || 25, 10) || 25));
    const result = await listContracts({ q, status, contractType, page, pageSize });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/contracts', requireAdmin, async (req, res) => {
  try {
    const contractType = req.body.contract_type === 'data_lock' ? 'data_lock' : 'installment';
    const isDataLock = contractType === 'data_lock';
    const dataChangeDate = String(req.body.data_change_date || '').trim();

    if (isDataLock && !dataChangeDate) {
      return res.status(400).json({ error: 'กรุณาระบุวันที่สามารถเปลี่ยนข้อมูลไอดีได้ (วันสิ้นสุดสัญญา)' });
    }

    const totalPrice = Math.max(0, Number(req.body.total_price || 0));
    const downPayment = isDataLock
      ? 0
      : req.body.down_payment_percent !== undefined && req.body.down_payment_percent !== ''
        ? Math.round(totalPrice * Math.min(100, Math.max(0, Number(req.body.down_payment_percent || 0)))) / 100
        : Math.max(0, Number(req.body.down_payment || 0));
    const remainingBalance = isDataLock ? 0 : Math.max(0, Math.round((totalPrice - downPayment) * 100) / 100);
    const installmentCount = isDataLock ? 1 : Math.max(1, parseInt(req.body.installment_count || 1, 10));
    const installmentAmount = isDataLock
      ? 0
      : req.body.installment_amount !== undefined && req.body.installment_amount !== ''
        ? Math.max(0, Number(req.body.installment_amount))
        : remainingBalance > 0
          ? Math.ceil((remainingBalance / installmentCount) * 100) / 100
          : 0;

    const created = await createContract({
      status: 'pending',
      created_by: 'admin',
      contract_type: contractType,
      game_name: String(req.body.game_name || 'RoV (Arena of Valor)').trim(),
      account_code: String(req.body.account_code || '').trim(),
      account_details: String(req.body.account_details || '').trim(),
      total_price: totalPrice,
      down_payment: downPayment,
      remaining_balance: remainingBalance,
      installment_count: installmentCount,
      installment_amount: installmentAmount,
      payment_schedule: isDataLock ? '' : String(req.body.payment_schedule || '').trim(),
      data_change_date: isDataLock ? dataChangeDate : '',
      special_terms: String(req.body.special_terms || '').trim(),
      admin_notes: String(req.body.admin_notes || '').trim()
    });

    const ipInfo = extractClientIpInfo(req);
    await logIpEvent({
      contractId: created.id,
      eventType: 'CREATED',
      ipAddress: ipInfo.ipAddress,
      forwardedFor: ipInfo.forwardedFor,
      userAgent: ipInfo.userAgent
    });

    const baseUrl = getBaseUrl(req);
    res.json({
      ok: true,
      contract: created,
      share_url: `${baseUrl}/c/${created.token}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/contracts/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const contract = await getContractById(id);
    if (!contract) {
      return res.status(404).json({ error: 'ไม่พบข้อมูลสัญญา' });
    }

    const [ipLogs, relatedContracts] = await Promise.all([
      getContractIpLogs(id),
      getRelatedContracts(id, contract.signed_ip, contract.buyer_phone)
    ]);

    res.json({
      contract,
      ip_logs: ipLogs,
      related_contracts: relatedContracts,
      share_url: `${getBaseUrl(req)}/c/${contract.token}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/admin/contracts/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const contract = await getContractById(id);
    if (!contract) {
      return res.status(404).json({ error: 'ไม่พบข้อมูลสัญญา' });
    }

    const allowedStatuses = ['pending', 'signed', 'completed', 'defaulted'];
    const nextStatus = allowedStatuses.includes(req.body.status) ? req.body.status : contract.status;
    const paidInstallments =
      req.body.paid_installments !== undefined
        ? Math.max(0, parseInt(req.body.paid_installments, 10) || 0)
        : contract.paid_installments;
    const adminNotes =
      req.body.admin_notes !== undefined ? String(req.body.admin_notes) : contract.admin_notes;
    const patchPayload = {
      status: nextStatus,
      paid_installments: paidInstallments,
      admin_notes: adminNotes
    };
    if (req.body.data_change_date !== undefined) {
      patchPayload.data_change_date = String(req.body.data_change_date || '').trim();
    }

    const updated = await patchContractAdmin(id, patchPayload);

    res.json({ ok: true, contract: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/contracts/bulk-delete', requireAdmin, async (req, res) => {
  try {
    const rawIds = Array.isArray(req.body.ids) ? req.body.ids : [];
    const ids = rawIds.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);
    if (!ids.length) {
      return res.status(400).json({ error: 'กรุณาเลือกรายการใบสัญญาที่ต้องการลบอย่างน้อย 1 รายการ' });
    }
    const deletedCount = await deleteContractsBulk(ids);
    res.json({ ok: true, deleted_count: deletedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/contracts/:id', requireAdmin, async (req, res) => {
  try {
    await deleteContract(Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/settings', requireAdmin, async (req, res) => {
  const settings = req.shopSettings;
  res.json({
    shop_name: settings.shop_name,
    shop_contact: settings.shop_contact,
    watermark_text: settings.watermark_text,
    allow_walkin: settings.allow_walkin === '1',
    require_id_photo: settings.require_id_photo !== '0',
    discord_webhook_url: settings.discord_webhook_url,
    line_channel_token: settings.line_channel_token,
    line_target_id: settings.line_target_id,
    line_notify_token: settings.line_notify_token,
    using_default_password: isUsingDefaultPassword(settings),
    storage_mode: getStorageMode()
  });
});

app.put('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const updates = {};
    const fields = [
      'shop_name',
      'shop_contact',
      'watermark_text',
      'discord_webhook_url',
      'line_channel_token',
      'line_target_id',
      'line_notify_token'
    ];
    for (const key of fields) {
      if (req.body[key] !== undefined) {
        updates[key] = String(req.body[key]).trim();
      }
    }
    if (req.body.allow_walkin !== undefined) {
      updates.allow_walkin = req.body.allow_walkin ? '1' : '0';
    }
    if (req.body.require_id_photo !== undefined) {
      updates.require_id_photo = req.body.require_id_photo ? '1' : '0';
    }

    let newToken = null;
    if (req.body.new_password && String(req.body.new_password).trim().length > 0) {
      const pw = String(req.body.new_password).trim();
      if (pw.length < 6) {
        return res.status(400).json({ error: 'รหัสผ่านแอดมินใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' });
      }
      updates.admin_password_hash = hashPassword(pw);
    }

    await setSettingsBulk(updates);
    const refreshed = await getSettings();

    if (updates.admin_password_hash) {
      newToken = createAdminToken(getHmacSecret(refreshed));
      res.setHeader('Set-Cookie', buildSessionCookie(req, newToken, 60 * 60 * 24 * 7));
    }

    res.json({
      ok: true,
      token: newToken,
      using_default_password: isUsingDefaultPassword(refreshed)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/test-webhook', requireAdmin, async (req, res) => {
  const { channel } = req.body;
  const settings = req.shopSettings;
  const baseUrl = getBaseUrl(req);
  const ipInfo = extractClientIpInfo(req);

  const mockContract = {
    contract_no: 'ROV-TEST-0001',
    token: 'sample-preview',
    game_name: 'RoV (Arena of Valor)',
    account_code: 'ROV-DEMO-999 (สกินแรร์ 280 สกิน)',
    total_price: 4500,
    down_payment: 1500,
    remaining_balance: 3000,
    installment_count: 3,
    installment_amount: 1000,
    buyer_fullname: 'ผู้ซื้อทดสอบ ระบบแจ้งเตือน',
    buyer_nickname: 'เทส',
    buyer_age: 22,
    buyer_phone: '081-234-5678',
    buyer_contact_channel: 'LINE: @test_buyer',
    emergency_name: 'ผู้ปกครองทดสอบ',
    emergency_relation: 'บิดา/มารดา',
    emergency_phone: '089-876-5432',
    emergency_aware: 'รับทราบและยินยอมแล้ว',
    signed_ip: ipInfo.ipAddress,
    public_ip: ipInfo.ipAddress,
    device_summary: ipInfo.deviceSummary,
    document_hash: crypto.createHash('sha256').update('test-contract').digest('hex'),
    signed_at: new Date().toISOString()
  };

  try {
    if (channel === 'discord') {
      const url = String(req.body.discord_webhook_url ?? settings.discord_webhook_url ?? '').trim();
      if (!url) return res.status(400).json({ error: 'กรุณาระบุ Discord Webhook URL ก่อนทดสอบ' });
      await sendDiscordWebhook(url, mockContract, baseUrl);
      return res.json({ ok: true, message: 'ส่งข้อความทดสอบเข้า Discord สำเร็จแล้ว!' });
    }

    if (channel === 'line') {
      const token = String(req.body.line_channel_token ?? settings.line_channel_token ?? '').trim();
      const targetId = String(req.body.line_target_id ?? settings.line_target_id ?? '').trim();
      const notifyToken = String(req.body.line_notify_token ?? settings.line_notify_token ?? '').trim();

      const msg = `🔔 ทดสอบการแจ้งเตือนจาก ${settings.shop_name}\nระบบออกสัญญาซื้อขาย-ผ่อนไอดีเกม RoV เชื่อมต่อสำเร็จ พร้อมแจ้งเตือนเมื่อลูกค้าเซ็นสัญญา!`;

      if (token && targetId) {
        await sendLineMessagingApi(token, targetId, msg);
        return res.json({ ok: true, message: 'ส่งข้อความทดสอบผ่าน LINE Messaging API สำเร็จแล้ว!' });
      }
      if (notifyToken) {
        await sendLineNotify(notifyToken, '\n' + msg);
        return res.json({ ok: true, message: 'ส่งข้อความทดสอบผ่าน LINE Notify สำเร็จแล้ว!' });
      }
      return res.status(400).json({ error: 'กรุณากรอก LINE Channel Access Token + Target ID (หรือ Notify Token) ก่อนทดสอบ' });
    }

    return res.status(400).json({ error: 'ไม่รู้จักช่องทางการทดสอบ' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'ส่งแจ้งเตือนไม่สำเร็จ' });
  }
});

// --- Frontend HTML Routes ---
app.get('/c/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RoV Contract System running on http://0.0.0.0:${PORT} [storage=${getStorageMode()}]`);
  });
}

module.exports = app;
