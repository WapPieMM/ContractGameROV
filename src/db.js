const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const SUPABASE_KEY = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  ''
).trim();

const useSupabase = Boolean(SUPABASE_URL && SUPABASE_KEY);

const supabase = useSupabase
  ? createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
  : null;

function getStorageMode() {
  return useSupabase ? 'supabase' : 'local-demo';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, key] = stored.split(':');
  const hashBuffer = crypto.scryptSync(password, salt, 64);
  const keyBuffer = Buffer.from(key, 'hex');
  if (hashBuffer.length !== keyBuffer.length) return false;
  return crypto.timingSafeEqual(hashBuffer, keyBuffer);
}

function generateContractNo() {
  const now = new Date();
  const yyyy = now.getFullYear() + 543;
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `ROV-${yyyy}${mm}${dd}-${rand}`;
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

function buildDefaultSettings() {
  const defaultAdminPassword = process.env.ADMIN_PASSWORD || 'admin1234';
  return {
    shop_name: 'ร้านค้า Jellybet',
    shop_contact: 'ติดต่อแอดมินผ่านแชทหลักของทางร้าน',
    watermark_text: 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV กับทางร้านเท่านั้น ห้ามนำไปใช้ทำธุรกรรมอื่น',
    allow_walkin: '1',
    require_id_photo: '1',
    discord_webhook_url: '',
    line_channel_token: '',
    line_target_id: '',
    line_notify_token: '',
    admin_password_hash: hashPassword(defaultAdminPassword)
  };
}

const STORAGE_BUCKET = 'contract-assets';
const STORAGE_PREFIX = `sb://${STORAGE_BUCKET}/`;
let storageBucketState = 'unknown'; // 'unknown' | 'ready' | 'unavailable'

async function ensureStorageBucket() {
  if (!useSupabase) return false;
  if (storageBucketState === 'ready') return true;
  if (storageBucketState === 'unavailable') return false;
  try {
    const { data, error } = await supabase.storage.getBucket(STORAGE_BUCKET);
    if (data && !error) {
      storageBucketState = 'ready';
      return true;
    }
    const created = await supabase.storage.createBucket(STORAGE_BUCKET, { public: false });
    if (!created.error) {
      storageBucketState = 'ready';
      return true;
    }
  } catch {}
  storageBucketState = 'unavailable';
  return false;
}

function parseDataUrl(dataUrl) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  return { mime, ext, buffer: Buffer.from(m[2], 'base64') };
}

async function offloadDataUrlToStorage(dataUrl, keyBase) {
  if (!dataUrl || !String(dataUrl).startsWith('data:image/')) return dataUrl;
  if (!(await ensureStorageBucket())) return dataUrl;
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return dataUrl;
  const objectPath = `contracts/${keyBase}.${parsed.ext}`;
  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(objectPath, parsed.buffer, { contentType: parsed.mime, upsert: true });
  if (error) return dataUrl;
  return `${STORAGE_PREFIX}${objectPath}`;
}

async function resolveStorageRefToDataUrl(val) {
  if (!val || !useSupabase || !String(val).startsWith(STORAGE_PREFIX)) return val;
  const objectPath = String(val).slice(STORAGE_PREFIX.length);
  try {
    const { data, error } = await supabase.storage.from(STORAGE_BUCKET).download(objectPath);
    if (error || !data) return '';
    const arrBuf = await data.arrayBuffer();
    const mime = data.type || (objectPath.endsWith('.png') ? 'image/png' : 'image/jpeg');
    return `data:${mime};base64,${Buffer.from(arrBuf).toString('base64')}`;
  } catch {
    return '';
  }
}

async function hydrateContractMedia(row) {
  if (!row || !useSupabase) return row;
  const [idImg, rawImg, sigImg] = await Promise.all([
    resolveStorageRefToDataUrl(row.id_card_image),
    resolveStorageRefToDataUrl(row.id_card_raw_image),
    resolveStorageRefToDataUrl(row.signature_image)
  ]);
  return {
    ...row,
    id_card_image: idImg || '',
    id_card_raw_image: rawImg || '',
    signature_image: sigImg || ''
  };
}

async function removeContractStorageObjects(row) {
  if (!row || !useSupabase) return;
  const paths = [row.id_card_image, row.id_card_raw_image, row.signature_image]
    .filter((v) => v && String(v).startsWith(STORAGE_PREFIX))
    .map((v) => String(v).slice(STORAGE_PREFIX.length));
  if (paths.length > 0) {
    await supabase.storage.from(STORAGE_BUCKET).remove(paths).catch(() => {});
  }
}

function normalizeContractRow(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    contract_type: row.contract_type === 'data_lock' ? 'data_lock' : 'installment',
    data_change_date: row.data_change_date || '',
    total_price: Number(row.total_price || 0),
    down_payment: Number(row.down_payment || 0),
    remaining_balance: Number(row.remaining_balance || 0),
    installment_count: Number(row.installment_count || 1),
    installment_amount: Number(row.installment_amount || 0),
    paid_installments: Number(row.paid_installments || 0),
    buyer_age: row.buyer_age !== null && row.buyer_age !== undefined ? Number(row.buyer_age) : null,
    consent_truth: Boolean(row.consent_truth),
    consent_no_hijack: Boolean(row.consent_no_hijack),
    consent_blacklist: Boolean(row.consent_blacklist)
  };
}

// ============================================================================
// FALLBACK DEMO STORE (Used locally or on Vercel Demo before Supabase is set)
// ============================================================================
const LOCAL_STORE_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), 'rov-contracts-demo.json')
  : path.join(__dirname, '..', 'data', 'contracts-store.json');

function readLocalStore() {
  try {
    if (fs.existsSync(LOCAL_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_STORE_PATH, 'utf8'));
      if (parsed && parsed.settings && Array.isArray(parsed.contracts) && Array.isArray(parsed.ip_logs)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('[Store] Creating fresh local store:', err.message);
  }

  const initial = {
    nextContractId: 1,
    nextLogId: 1,
    settings: buildDefaultSettings(),
    contracts: [],
    ip_logs: []
  };
  writeLocalStore(initial);
  return initial;
}

function writeLocalStore(data) {
  const dir = path.dirname(LOCAL_STORE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

// ============================================================================
// UNIFIED ASYNC REPOSITORY METHODS (Supabase Primary + Local Fallback)
// ============================================================================
let supabaseSeeded = false;

async function ensureSupabaseSeeded() {
  if (!useSupabase || supabaseSeeded) return;
  const { data, error } = await supabase
    .from('settings')
    .select('key, value')
    .not('key', 'like', 'internal:%');
  if (error) {
    throw new Error(`เชื่อมต่อตาราง Supabase ไม่สำเร็จ กรุณารันไฟล์ supabase/schema.sql ใน SQL Editor ก่อน (${error.message})`);
  }
  const existingKeys = new Set((data || []).map((r) => r.key));
  const defaults = buildDefaultSettings();
  const toInsert = [];
  for (const [key, value] of Object.entries(defaults)) {
    if (!existingKeys.has(key)) {
      toInsert.push({ key, value: String(value) });
    }
  }
  if (toInsert.length > 0) {
    await supabase.from('settings').upsert(toInsert, { onConflict: 'key', ignoreDuplicates: true });
  }
  supabaseSeeded = true;
}

const EXTRA_FIELDS = [
  'contract_type',
  'data_change_date',
  'contact_facebook',
  'contact_line',
  'contact_instagram',
  'contact_x',
  'bank_name',
  'bank_account_no',
  'bank_account_name'
];

const OPTIONAL_DB_COLUMN_REGEX = /contract_type|data_change_date|id_card_raw_image|consent_blacklist|contact_facebook|contact_line|contact_instagram|contact_x|bank_name|bank_account_no|bank_account_name/i;

function stripOptionalDbColumns(payload) {
  const out = { ...payload };
  delete out.id_card_raw_image;
  delete out.consent_blacklist;
  for (const k of EXTRA_FIELDS) delete out[k];
  return out;
}

async function saveSupabaseContractSidecar(contractId, payload) {
  if (!useSupabase || !contractId || !payload) return;
  const rows = [];
  if (payload.id_card_raw_image) {
    rows.push({ key: `internal:raw-id:${contractId}`, value: String(payload.id_card_raw_image) });
  }
  if (payload.consent_blacklist) {
    rows.push({ key: `internal:blacklist:${contractId}`, value: '1' });
  }

  let existingExtra = {};
  const { data: prev } = await supabase
    .from('settings')
    .select('value')
    .eq('key', `internal:extra:${contractId}`)
    .maybeSingle();
  if (prev && prev.value) {
    try { existingExtra = JSON.parse(prev.value) || {}; } catch {}
  }

  const extraObj = { ...existingExtra };
  let hasExtra = false;
  for (const k of EXTRA_FIELDS) {
    if (payload[k] !== undefined && payload[k] !== '') {
      extraObj[k] = String(payload[k]);
      hasExtra = true;
    }
  }
  if (hasExtra || Object.keys(extraObj).length > 0) {
    rows.push({ key: `internal:extra:${contractId}`, value: JSON.stringify(extraObj) });
  }
  if (rows.length > 0) {
    const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
    if (error) console.error('[Supabase] Sidecar save error:', error.message);
  }
}

async function hydrateSupabaseContractSidecar(row) {
  if (!useSupabase || !row || !row.id) return row;
  const needRaw = !row.id_card_raw_image;
  const needBlacklist = !row.consent_blacklist;
  const needExtra = EXTRA_FIELDS.some((k) => row[k] === undefined);
  if (!needRaw && !needBlacklist && !needExtra) return row;

  const keys = [`internal:extra:${row.id}`];
  if (needRaw) keys.push(`internal:raw-id:${row.id}`);
  if (needBlacklist) keys.push(`internal:blacklist:${row.id}`);

  const { data, error } = await supabase
    .from('settings')
    .select('key, value')
    .in('key', keys);
  if (error || !data || !data.length) return row;

  const out = { ...row };
  for (const item of data) {
    if (item.key === `internal:raw-id:${row.id}` && item.value) {
      out.id_card_raw_image = item.value;
    }
    if (item.key === `internal:blacklist:${row.id}` && item.value === '1') {
      out.consent_blacklist = true;
    }
    if (item.key === `internal:extra:${row.id}` && item.value) {
      try {
        const parsed = JSON.parse(item.value);
        for (const k of EXTRA_FIELDS) {
          if (!out[k] && parsed[k]) out[k] = parsed[k];
        }
      } catch {}
    }
  }
  return out;
}

async function hydrateSupabaseExtraBatch(rows) {
  if (!useSupabase || !Array.isArray(rows) || !rows.length) return rows;
  const need = rows.some((r) => r.contract_type === undefined || r.data_change_date === undefined);
  if (!need) return rows;
  const keys = rows.map((r) => `internal:extra:${r.id}`);
  const { data } = await supabase.from('settings').select('key, value').in('key', keys);
  if (!data || !data.length) return rows;
  const map = new Map();
  for (const item of data) {
    try { map.set(item.key, JSON.parse(item.value)); } catch {}
  }
  return rows.map((r) => {
    const ext = map.get(`internal:extra:${r.id}`);
    if (!ext) return r;
    const merged = { ...r };
    for (const k of EXTRA_FIELDS) {
      if (!merged[k] && ext[k]) merged[k] = ext[k];
    }
    return merged;
  });
}

async function deleteSupabaseContractSidecar(contractId) {
  if (!useSupabase || !contractId) return;
  await supabase
    .from('settings')
    .delete()
    .in('key', [`internal:raw-id:${contractId}`, `internal:blacklist:${contractId}`, `internal:extra:${contractId}`]);
}

async function getSettings() {
  if (useSupabase) {
    await ensureSupabaseSeeded();
    const { data, error } = await supabase
      .from('settings')
      .select('key, value')
      .not('key', 'like', 'internal:%');
    if (error) throw new Error(error.message);
    const map = buildDefaultSettings();
    for (const row of data || []) {
      if (!String(row.key).startsWith('internal:')) {
        map[row.key] = row.value;
      }
    }
    return map;
  }

  const store = readLocalStore();
  return { ...store.settings };
}

async function setSettingsBulk(updates) {
  if (useSupabase) {
    await ensureSupabaseSeeded();
    const rows = Object.entries(updates).map(([key, value]) => ({
      key,
      value: String(value ?? '')
    }));
    if (rows.length > 0) {
      const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
      if (error) throw new Error(error.message);
    }
    return;
  }

  const store = readLocalStore();
  for (const [k, v] of Object.entries(updates)) {
    store.settings[k] = String(v ?? '');
  }
  writeLocalStore(store);
}

async function logIpEvent({ contractId, eventType, ipAddress, publicIp = '', forwardedFor = '', userAgent = '' }) {
  const row = {
    contract_id: Number(contractId),
    event_type: eventType,
    ip_address: ipAddress || 'unknown',
    public_ip: publicIp || '',
    forwarded_for: forwardedFor || '',
    user_agent: userAgent || '',
    created_at: new Date().toISOString()
  };

  if (useSupabase) {
    const { error } = await supabase.from('ip_logs').insert(row);
    if (error) console.error('[Supabase] ip_logs insert error:', error.message);
    return;
  }

  const store = readLocalStore();
  store.ip_logs.push({ id: store.nextLogId++, ...row });
  writeLocalStore(store);
}

async function getLastViewedLog(contractId) {
  if (useSupabase) {
    const { data } = await supabase
      .from('ip_logs')
      .select('created_at, ip_address')
      .eq('contract_id', Number(contractId))
      .eq('event_type', 'VIEWED')
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    return data || null;
  }

  const store = readLocalStore();
  const logs = store.ip_logs.filter((l) => l.contract_id === Number(contractId) && l.event_type === 'VIEWED');
  return logs.length ? logs[logs.length - 1] : null;
}

async function getContractByToken(token, { hydrateMedia = true } = {}) {
  if (useSupabase) {
    const { data, error } = await supabase
      .from('contracts')
      .select('*')
      .eq('token', token)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const hydrated = await hydrateSupabaseContractSidecar(data);
    const norm = normalizeContractRow(hydrated);
    return hydrateMedia ? hydrateContractMedia(norm) : norm;
  }

  const store = readLocalStore();
  const found = store.contracts.find((c) => c.token === token);
  return normalizeContractRow(found);
}

const VERIFY_COLUMNS = [
  'id', 'contract_no', 'token', 'status', 'created_by',
  'game_name', 'account_code', 'total_price', 'down_payment', 'remaining_balance',
  'installment_count', 'installment_amount', 'paid_installments',
  'buyer_fullname', 'signed_ip', 'device_summary', 'document_hash',
  'created_at', 'signed_at'
].join(', ');

const VERIFY_COLUMNS_EXT = `${VERIFY_COLUMNS}, contract_type, data_change_date`;

async function getContractByNo(contractNo) {
  const upper = String(contractNo || '').trim().toUpperCase();
  if (useSupabase) {
    let { data, error } = await supabase
      .from('contracts')
      .select(VERIFY_COLUMNS_EXT)
      .ilike('contract_no', upper)
      .maybeSingle();
    if (error && OPTIONAL_DB_COLUMN_REGEX.test(error.message || '')) {
      const retry = await supabase
        .from('contracts')
        .select(VERIFY_COLUMNS)
        .ilike('contract_no', upper)
        .maybeSingle();
      data = retry.data ? await hydrateSupabaseContractSidecar(retry.data) : null;
      error = retry.error;
    }
    if (error) throw new Error(error.message);
    return normalizeContractRow(data);
  }

  const store = readLocalStore();
  const found = store.contracts.find((c) => String(c.contract_no).toUpperCase() === upper);
  return normalizeContractRow(found);
}

async function getContractById(id) {
  const numId = Number(id);
  if (useSupabase) {
    const { data, error } = await supabase
      .from('contracts')
      .select('*')
      .eq('id', numId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const sidecarHydrated = normalizeContractRow(await hydrateSupabaseContractSidecar(data));
    return hydrateContractMedia(sidecarHydrated);
  }

  const store = readLocalStore();
  const found = store.contracts.find((c) => Number(c.id) === numId);
  return normalizeContractRow(found);
}

async function generateUniqueContractNo() {
  for (let i = 0; i < 8; i++) {
    const candidate = generateContractNo();
    const existing = await getContractByNo(candidate);
    if (!existing) return candidate;
  }
  return `${generateContractNo()}-${Date.now().toString().slice(-3)}`;
}

async function createContract(record) {
  const nowIso = new Date().toISOString();
  const contractNo = record.contract_no || (await generateUniqueContractNo());
  const rawIdCard = record.id_card_image || '';
  const rawIdCardOrig = record.id_card_raw_image || '';
  const rawSig = record.signature_image || '';

  let storedIdCard = rawIdCard;
  let storedIdCardOrig = rawIdCardOrig;
  let storedSig = rawSig;
  if (useSupabase && (rawIdCard || rawIdCardOrig || rawSig)) {
    [storedIdCard, storedIdCardOrig, storedSig] = await Promise.all([
      offloadDataUrlToStorage(rawIdCard, `${contractNo}-id`),
      offloadDataUrlToStorage(rawIdCardOrig, `${contractNo}-id-raw`),
      offloadDataUrlToStorage(rawSig, `${contractNo}-sig`)
    ]);
  }

  const payload = {
    contract_no: contractNo,
    token: record.token || generateToken(),
    status: record.status || 'pending',
    created_by: record.created_by || 'admin',
    contract_type: record.contract_type === 'data_lock' ? 'data_lock' : 'installment',

    game_name: record.game_name || 'RoV (Arena of Valor)',
    account_code: record.account_code || '',
    account_details: record.account_details || '',
    total_price: Number(record.total_price || 0),
    down_payment: Number(record.down_payment || 0),
    remaining_balance: Number(record.remaining_balance || 0),
    installment_count: Number(record.installment_count || 1),
    installment_amount: Number(record.installment_amount || 0),
    paid_installments: Number(record.paid_installments || 0),
    payment_schedule: record.payment_schedule || '',
    data_change_date: record.data_change_date || '',
    special_terms: record.special_terms || '',

    buyer_fullname: record.buyer_fullname || '',
    buyer_nickname: record.buyer_nickname || '',
    buyer_age: record.buyer_age !== undefined && record.buyer_age !== null ? Number(record.buyer_age) : null,
    buyer_dob: record.buyer_dob || '',
    buyer_phone: record.buyer_phone || '',
    buyer_contact_channel: record.buyer_contact_channel || '',
    contact_facebook: record.contact_facebook || '',
    contact_line: record.contact_line || '',
    contact_instagram: record.contact_instagram || '',
    contact_x: record.contact_x || '',

    id_doc_type: record.id_doc_type || 'บัตรประชาชน (ใช้เท่าที่จำเป็น)',
    id_doc_fullname: record.id_doc_fullname || '',
    verification_date: record.verification_date || '',
    id_card_image: storedIdCard,
    id_card_raw_image: storedIdCardOrig,
    bank_name: record.bank_name || '',
    bank_account_no: record.bank_account_no || '',
    bank_account_name: record.bank_account_name || '',

    emergency_name: record.emergency_name || '',
    emergency_relation: record.emergency_relation || '',
    emergency_phone: record.emergency_phone || '',
    emergency_aware: record.emergency_aware || '',

    edu_school: record.edu_school || '',
    edu_grade: record.edu_grade || '',

    consent_truth: Boolean(record.consent_truth),
    consent_no_hijack: Boolean(record.consent_no_hijack),
    consent_blacklist: Boolean(record.consent_blacklist),
    signature_image: storedSig,
    signer_printed_name: record.signer_printed_name || '',

    signed_ip: record.signed_ip || '',
    public_ip: record.public_ip || '',
    forwarded_for: record.forwarded_for || '',
    user_agent: record.user_agent || '',
    device_summary: record.device_summary || '',
    document_hash: record.document_hash || '',

    admin_notes: record.admin_notes || '',
    created_at: record.created_at || nowIso,
    signed_at: record.signed_at || null,
    updated_at: record.updated_at || nowIso
  };

  if (useSupabase) {
    let usedSidecar = false;
    let { data, error } = await supabase
      .from('contracts')
      .insert(payload)
      .select('*')
      .single();
    if (error && OPTIONAL_DB_COLUMN_REGEX.test(error.message || '')) {
      usedSidecar = true;
      const fallbackPayload = stripOptionalDbColumns(payload);
      const retry = await supabase
        .from('contracts')
        .insert(fallbackPayload)
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }
    if (error) throw new Error(error.message);
    const normalized = normalizeContractRow(data);
    if (usedSidecar && normalized) {
      await saveSupabaseContractSidecar(normalized.id, payload);
      if (payload.consent_blacklist) normalized.consent_blacklist = true;
      for (const k of EXTRA_FIELDS) normalized[k] = payload[k] || '';
    }
    if (normalized) {
      normalized.id_card_image = rawIdCard;
      normalized.id_card_raw_image = rawIdCardOrig;
      normalized.signature_image = rawSig;
    }
    return normalized;
  }

  const store = readLocalStore();
  const inserted = { id: store.nextContractId++, ...payload };
  store.contracts.push(inserted);
  writeLocalStore(store);
  return normalizeContractRow(inserted);
}

async function updateContractSign(id, updates) {
  const numId = Number(id);
  const keyPrefix = updates.contract_no || `id-${numId}`;
  const rawIdCard = updates.id_card_image || '';
  const rawIdCardOrig = updates.id_card_raw_image || '';
  const rawSig = updates.signature_image || '';

  let storedIdCard = rawIdCard;
  let storedIdCardOrig = rawIdCardOrig;
  let storedSig = rawSig;
  if (useSupabase && (rawIdCard || rawIdCardOrig || rawSig)) {
    [storedIdCard, storedIdCardOrig, storedSig] = await Promise.all([
      offloadDataUrlToStorage(rawIdCard, `${keyPrefix}-id`),
      offloadDataUrlToStorage(rawIdCardOrig, `${keyPrefix}-id-raw`),
      offloadDataUrlToStorage(rawSig, `${keyPrefix}-sig`)
    ]);
  }

  const payload = {
    status: 'signed',
    buyer_fullname: updates.buyer_fullname,
    buyer_nickname: updates.buyer_nickname,
    buyer_age: Number(updates.buyer_age),
    buyer_dob: updates.buyer_dob,
    buyer_phone: updates.buyer_phone,
    buyer_contact_channel: updates.buyer_contact_channel,
    contact_facebook: updates.contact_facebook || '',
    contact_line: updates.contact_line || '',
    contact_instagram: updates.contact_instagram || '',
    contact_x: updates.contact_x || '',
    id_doc_type: updates.id_doc_type,
    id_doc_fullname: updates.id_doc_fullname,
    verification_date: updates.verification_date,
    id_card_image: storedIdCard,
    id_card_raw_image: storedIdCardOrig,
    bank_name: updates.bank_name || '',
    bank_account_no: updates.bank_account_no || '',
    bank_account_name: updates.bank_account_name || '',
    emergency_name: updates.emergency_name,
    emergency_relation: updates.emergency_relation,
    emergency_phone: updates.emergency_phone,
    emergency_aware: updates.emergency_aware,
    edu_school: updates.edu_school || '',
    edu_grade: updates.edu_grade || '',
    consent_truth: true,
    consent_no_hijack: true,
    consent_blacklist: true,
    signature_image: storedSig,
    signer_printed_name: updates.signer_printed_name,
    signed_ip: updates.signed_ip,
    public_ip: updates.public_ip,
    forwarded_for: updates.forwarded_for,
    user_agent: updates.user_agent,
    device_summary: updates.device_summary,
    document_hash: updates.document_hash,
    signed_at: updates.signed_at,
    updated_at: updates.signed_at
  };

  if (useSupabase) {
    let usedSidecar = false;
    let { data, error } = await supabase
      .from('contracts')
      .update(payload)
      .eq('id', numId)
      .select('*')
      .single();
    if (error && OPTIONAL_DB_COLUMN_REGEX.test(error.message || '')) {
      usedSidecar = true;
      const fallbackPayload = stripOptionalDbColumns(payload);
      const retry = await supabase
        .from('contracts')
        .update(fallbackPayload)
        .eq('id', numId)
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }
    if (error) throw new Error(error.message);
    const normalized = normalizeContractRow(data);
    if (usedSidecar && normalized) {
      await saveSupabaseContractSidecar(normalized.id, payload);
      if (payload.consent_blacklist) normalized.consent_blacklist = true;
      for (const k of EXTRA_FIELDS) normalized[k] = payload[k] || '';
    }
    if (normalized) {
      normalized.id_card_image = rawIdCard;
      normalized.id_card_raw_image = rawIdCardOrig;
      normalized.signature_image = rawSig;
    }
    return normalized;
  }

  const store = readLocalStore();
  const idx = store.contracts.findIndex((c) => Number(c.id) === numId);
  if (idx === -1) throw new Error('ไม่พบใบสัญญา');
  store.contracts[idx] = { ...store.contracts[idx], ...payload };
  writeLocalStore(store);
  return normalizeContractRow(store.contracts[idx]);
}

async function patchContractAdmin(id, updates) {
  const numId = Number(id);
  const payload = {
    ...updates,
    updated_at: new Date().toISOString()
  };

  if (useSupabase) {
    let { error } = await supabase
      .from('contracts')
      .update(payload)
      .eq('id', numId);
    if (error && OPTIONAL_DB_COLUMN_REGEX.test(error.message || '')) {
      const fallbackPayload = stripOptionalDbColumns(payload);
      const retry = await supabase
        .from('contracts')
        .update(fallbackPayload)
        .eq('id', numId);
      error = retry.error;
      if (!error) {
        await saveSupabaseContractSidecar(numId, payload);
      }
    }
    if (error) throw new Error(error.message);
    return getContractById(numId);
  }

  const store = readLocalStore();
  const idx = store.contracts.findIndex((c) => Number(c.id) === numId);
  if (idx === -1) throw new Error('ไม่พบใบสัญญา');
  store.contracts[idx] = { ...store.contracts[idx], ...payload };
  writeLocalStore(store);
  return normalizeContractRow(store.contracts[idx]);
}

async function deleteContract(id) {
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) return;

  if (useSupabase) {
    const { data: existing } = await supabase
      .from('contracts')
      .select('id_card_image, id_card_raw_image, signature_image')
      .eq('id', numId)
      .maybeSingle();
    if (existing) {
      await removeContractStorageObjects(existing);
    }
    await supabase.from('ip_logs').delete().eq('contract_id', numId).catch(() => {});
    const { error } = await supabase.from('contracts').delete().eq('id', numId);
    if (error) throw new Error(error.message);
    await deleteSupabaseContractSidecar(numId);
    return;
  }

  const store = readLocalStore();
  store.contracts = store.contracts.filter((c) => Number(c.id) !== numId);
  store.ip_logs = store.ip_logs.filter((l) => Number(l.contract_id) !== numId);
  writeLocalStore(store);
}

async function deleteContractsBulk(ids = []) {
  const validIds = Array.from(
    new Set(ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
  );
  if (!validIds.length) return 0;

  if (useSupabase) {
    const { data: rows } = await supabase
      .from('contracts')
      .select('id, id_card_image, id_card_raw_image, signature_image')
      .in('id', validIds);
    if (Array.isArray(rows) && rows.length) {
      await Promise.all(rows.map((r) => removeContractStorageObjects(r)));
    }
    await supabase.from('ip_logs').delete().in('contract_id', validIds).catch(() => {});
    const { error } = await supabase.from('contracts').delete().in('id', validIds);
    if (error) throw new Error(error.message);
    await Promise.all(validIds.map((id) => deleteSupabaseContractSidecar(id)));
    return validIds.length;
  }

  const idSet = new Set(validIds);
  const store = readLocalStore();
  const before = store.contracts.length;
  store.contracts = store.contracts.filter((c) => !idSet.has(Number(c.id)));
  store.ip_logs = store.ip_logs.filter((l) => !idSet.has(Number(l.contract_id)));
  writeLocalStore(store);
  return before - store.contracts.length;
}

const LIST_COLUMNS = [
  'id', 'contract_no', 'token', 'status', 'created_by',
  'game_name', 'account_code', 'total_price', 'down_payment', 'remaining_balance',
  'installment_count', 'installment_amount', 'paid_installments', 'payment_schedule',
  'buyer_fullname', 'buyer_nickname', 'buyer_age', 'buyer_phone', 'buyer_contact_channel',
  'emergency_name', 'emergency_relation', 'emergency_phone',
  'signed_ip', 'public_ip', 'device_summary', 'document_hash',
  'admin_notes', 'created_at', 'signed_at'
].join(', ');

const LIST_COLUMNS_EXT = `${LIST_COLUMNS}, contract_type, data_change_date`;

function sanitizePostgrestTerm(raw) {
  return String(raw || '').replace(/[,()%_*\\]/g, ' ').trim();
}

async function listContracts({ q = '', status = 'all', contractType = 'all', page = 1, pageSize = 25 } = {}) {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(5, parseInt(pageSize, 10) || 25));
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;

  if (useSupabase) {
    const buildQuery = (selectCols, includeTypeFilter) => {
      let qBuilder = supabase
        .from('contracts')
        .select(selectCols, { count: 'exact' })
        .order('id', { ascending: false });

      if (status && status !== 'all') {
        qBuilder = qBuilder.eq('status', status);
      }
      if (includeTypeFilter && contractType && contractType !== 'all') {
        qBuilder = qBuilder.eq('contract_type', contractType);
      }

      const cleanQ = sanitizePostgrestTerm(q);
      if (cleanQ) {
        const cols = [
          'contract_no', 'buyer_fullname', 'buyer_nickname',
          'buyer_phone', 'buyer_contact_channel', 'account_code',
          'signed_ip', 'public_ip'
        ];
        qBuilder = qBuilder.or(cols.map((col) => `${col}.ilike.%${cleanQ}%`).join(','));
      }
      return qBuilder;
    };

    let { data, error, count } = await buildQuery(LIST_COLUMNS_EXT, true).range(from, to);
    let usedFallback = false;
    if (error && OPTIONAL_DB_COLUMN_REGEX.test(error.message || '')) {
      usedFallback = true;
      const retry = await buildQuery(LIST_COLUMNS, false).range(from, to);
      data = retry.data;
      error = retry.error;
      count = retry.count;
    }
    if (error) throw new Error(error.message);

    let hydratedData = data || [];
    if (usedFallback && hydratedData.length) {
      hydratedData = await hydrateSupabaseExtraBatch(hydratedData);
    }

    let pageRows = hydratedData.map(normalizeContractRow);
    if (usedFallback && contractType && contractType !== 'all') {
      pageRows = pageRows.filter((r) => r.contract_type === contractType);
    }
    const total = Number(count || 0);

    // Targeted duplicate IP, duplicate phone, and log count lookups ONLY for rows on this page
    const pageIps = [...new Set(pageRows.map((c) => c.signed_ip).filter((ip) => ip && ip !== 'unknown'))];
    const pagePhones = [...new Set(pageRows.map((c) => c.buyer_phone).filter(Boolean))];
    const pageIds = pageRows.map((c) => c.id);

    const ipCounts = new Map();
    const phoneCounts = new Map();
    const logCounts = new Map();

    await Promise.all([
      pageIps.length
        ? supabase.from('contracts').select('signed_ip').in('signed_ip', pageIps).then(({ data: rows }) => {
            for (const r of rows || []) ipCounts.set(r.signed_ip, (ipCounts.get(r.signed_ip) || 0) + 1);
          })
        : Promise.resolve(),
      pagePhones.length
        ? supabase.from('contracts').select('buyer_phone').in('buyer_phone', pagePhones).then(({ data: rows }) => {
            for (const r of rows || []) phoneCounts.set(r.buyer_phone, (phoneCounts.get(r.buyer_phone) || 0) + 1);
          })
        : Promise.resolve(),
      pageIds.length
        ? supabase.from('ip_logs').select('contract_id').in('contract_id', pageIds).then(({ data: rows }) => {
            for (const l of rows || []) {
              const cid = Number(l.contract_id);
              logCounts.set(cid, (logCounts.get(cid) || 0) + 1);
            }
          })
        : Promise.resolve()
    ]);

    const contracts = pageRows.map((c) => ({
      ...c,
      same_ip_count: c.signed_ip && c.signed_ip !== 'unknown'
        ? Math.max(0, (ipCounts.get(c.signed_ip) || 1) - 1)
        : 0,
      same_phone_count: c.buyer_phone
        ? Math.max(0, (phoneCounts.get(c.buyer_phone) || 1) - 1)
        : 0,
      log_count: logCounts.get(c.id) || 0
    }));

    return {
      contracts,
      pagination: {
        page: safePage,
        pageSize: safePageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / safePageSize))
      }
    };
  }

  // Local Demo Store
  const store = readLocalStore();
  const allRows = [...store.contracts]
    .sort((a, b) => Number(b.id) - Number(a.id))
    .map((c) => {
      const copy = { ...c };
      delete copy.id_card_image;
      delete copy.id_card_raw_image;
      delete copy.signature_image;
      return normalizeContractRow(copy);
    });

  const ipCounts = new Map();
  const phoneCounts = new Map();
  const logCounts = new Map();

  for (const c of allRows) {
    if (c.signed_ip && c.signed_ip !== 'unknown') {
      ipCounts.set(c.signed_ip, (ipCounts.get(c.signed_ip) || 0) + 1);
    }
    if (c.buyer_phone) {
      phoneCounts.set(c.buyer_phone, (phoneCounts.get(c.buyer_phone) || 0) + 1);
    }
  }
  for (const l of store.ip_logs) {
    const cid = Number(l.contract_id);
    logCounts.set(cid, (logCounts.get(cid) || 0) + 1);
  }

  const queryLower = String(q || '').trim().toLowerCase();
  const filtered = allRows.filter((c) => {
    if (status !== 'all' && c.status !== status) return false;
    if (contractType !== 'all' && c.contract_type !== contractType) return false;
    if (!queryLower) return true;
    const haystack = [
      c.contract_no,
      c.buyer_fullname,
      c.buyer_nickname,
      c.buyer_phone,
      c.buyer_contact_channel,
      c.account_code,
      c.signed_ip,
      c.public_ip
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(queryLower);
  });

  const total = filtered.length;
  const contracts = filtered.slice(from, to + 1).map((c) => ({
    ...c,
    same_ip_count: c.signed_ip && c.signed_ip !== 'unknown'
      ? Math.max(0, (ipCounts.get(c.signed_ip) || 1) - 1)
      : 0,
    same_phone_count: c.buyer_phone
      ? Math.max(0, (phoneCounts.get(c.buyer_phone) || 1) - 1)
      : 0,
    log_count: logCounts.get(c.id) || 0
  }));

  return {
    contracts,
    pagination: {
      page: safePage,
      pageSize: safePageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / safePageSize))
    }
  };
}

async function getStats() {
  let rows = [];
  if (useSupabase) {
    const { data, error } = await supabase
      .from('contracts')
      .select('status, total_price, signed_ip')
      .limit(5000);
    if (error) throw new Error(error.message);
    rows = data || [];
  } else {
    rows = readLocalStore().contracts;
  }

  let pending = 0;
  let signed = 0;
  let completed = 0;
  let defaulted = 0;
  let totalVolume = 0;
  const ipCounts = new Map();

  for (const c of rows) {
    if (c.status === 'pending') pending++;
    else if (c.status === 'signed') {
      signed++;
      totalVolume += Number(c.total_price || 0);
    } else if (c.status === 'completed') {
      completed++;
      totalVolume += Number(c.total_price || 0);
    } else if (c.status === 'defaulted') {
      defaulted++;
    }

    if (c.signed_ip && c.signed_ip !== 'unknown') {
      ipCounts.set(c.signed_ip, (ipCounts.get(c.signed_ip) || 0) + 1);
    }
  }

  let duplicateIpGroups = 0;
  for (const cnt of ipCounts.values()) {
    if (cnt > 1) duplicateIpGroups++;
  }

  return {
    total: rows.length,
    pending,
    signed,
    completed,
    defaulted,
    total_volume: totalVolume,
    duplicate_ip_groups: duplicateIpGroups,
    storage_mode: getStorageMode()
  };
}

async function getContractIpLogs(contractId) {
  const numId = Number(contractId);
  if (useSupabase) {
    const { data, error } = await supabase
      .from('ip_logs')
      .select('*')
      .eq('contract_id', numId)
      .order('id', { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return data || [];
  }

  const store = readLocalStore();
  return store.ip_logs
    .filter((l) => Number(l.contract_id) === numId)
    .sort((a, b) => Number(b.id) - Number(a.id));
}

async function getRelatedContracts(contractId, signedIp, buyerPhone) {
  const numId = Number(contractId);
  const validIp = signedIp && signedIp !== 'unknown' ? sanitizePostgrestTerm(signedIp) : '';
  const validPhone = buyerPhone ? sanitizePostgrestTerm(buyerPhone) : '';
  if (!validIp && !validPhone) return [];

  if (useSupabase) {
    const orParts = [];
    if (validIp) orParts.push(`signed_ip.eq.${validIp}`);
    if (validPhone) orParts.push(`buyer_phone.eq.${validPhone}`);
    const { data, error } = await supabase
      .from('contracts')
      .select('id, contract_no, status, buyer_fullname, buyer_phone, signed_ip, signed_at')
      .neq('id', numId)
      .or(orParts.join(','))
      .order('id', { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);
    return (data || []).map(normalizeContractRow);
  }

  const store = readLocalStore();
  return [...store.contracts]
    .sort((a, b) => Number(b.id) - Number(a.id))
    .filter((c) => {
      if (Number(c.id) === numId) return false;
      const ipMatch = validIp && c.signed_ip === validIp;
      const phoneMatch = validPhone && c.buyer_phone === validPhone;
      return Boolean(ipMatch || phoneMatch);
    })
    .slice(0, 20)
    .map((c) => ({
      id: Number(c.id),
      contract_no: c.contract_no,
      status: c.status,
      buyer_fullname: c.buyer_fullname,
      buyer_phone: c.buyer_phone,
      signed_ip: c.signed_ip,
      signed_at: c.signed_at
    }));
}

module.exports = {
  getStorageMode,
  hashPassword,
  verifyPassword,
  generateContractNo,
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
};
