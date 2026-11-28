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
    shop_name: 'ร้านซื้อขาย-ผ่อนไอดีเกม RoV',
    shop_contact: 'ติดต่อแอดมินผ่านแชทหลักของทางร้าน',
    watermark_text: 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV กับทางร้านเท่านั้น ห้ามนำไปใช้ทำธุรกรรมอื่น',
    allow_walkin: '1',
    discord_webhook_url: '',
    line_channel_token: '',
    line_target_id: '',
    line_notify_token: '',
    admin_password_hash: hashPassword(defaultAdminPassword)
  };
}

function normalizeContractRow(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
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

async function saveSupabaseContractSidecar(contractId, { id_card_raw_image, consent_blacklist }) {
  if (!useSupabase || !contractId) return;
  const rows = [];
  if (id_card_raw_image) {
    rows.push({ key: `internal:raw-id:${contractId}`, value: String(id_card_raw_image) });
  }
  if (consent_blacklist) {
    rows.push({ key: `internal:blacklist:${contractId}`, value: '1' });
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
  if (!needRaw && !needBlacklist) return row;

  const keys = [];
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
  }
  return out;
}

async function deleteSupabaseContractSidecar(contractId) {
  if (!useSupabase || !contractId) return;
  await supabase
    .from('settings')
    .delete()
    .in('key', [`internal:raw-id:${contractId}`, `internal:blacklist:${contractId}`]);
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

async function getContractByToken(token) {
  if (useSupabase) {
    const { data, error } = await supabase
      .from('contracts')
      .select('*')
      .eq('token', token)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return normalizeContractRow(data);
  }

  const store = readLocalStore();
  const found = store.contracts.find((c) => c.token === token);
  return normalizeContractRow(found);
}

async function getContractByNo(contractNo) {
  const upper = String(contractNo || '').trim().toUpperCase();
  if (useSupabase) {
    const { data, error } = await supabase
      .from('contracts')
      .select('*')
      .ilike('contract_no', upper)
      .maybeSingle();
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
    const hydrated = await hydrateSupabaseContractSidecar(normalizeContractRow(data));
    return hydrated;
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
  const payload = {
    contract_no: record.contract_no || (await generateUniqueContractNo()),
    token: record.token || generateToken(),
    status: record.status || 'pending',
    created_by: record.created_by || 'admin',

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
    special_terms: record.special_terms || '',

    buyer_fullname: record.buyer_fullname || '',
    buyer_nickname: record.buyer_nickname || '',
    buyer_age: record.buyer_age !== undefined && record.buyer_age !== null ? Number(record.buyer_age) : null,
    buyer_dob: record.buyer_dob || '',
    buyer_phone: record.buyer_phone || '',
    buyer_contact_channel: record.buyer_contact_channel || '',

    id_doc_type: record.id_doc_type || 'บัตรประชาชน (ใช้เท่าที่จำเป็น)',
    id_doc_fullname: record.id_doc_fullname || '',
    verification_date: record.verification_date || '',
    id_card_image: record.id_card_image || '',
    id_card_raw_image: record.id_card_raw_image || '',

    emergency_name: record.emergency_name || '',
    emergency_relation: record.emergency_relation || '',
    emergency_phone: record.emergency_phone || '',
    emergency_aware: record.emergency_aware || '',

    edu_school: record.edu_school || '',
    edu_grade: record.edu_grade || '',

    consent_truth: Boolean(record.consent_truth),
    consent_no_hijack: Boolean(record.consent_no_hijack),
    consent_blacklist: Boolean(record.consent_blacklist),
    signature_image: record.signature_image || '',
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
    if (error && /id_card_raw_image|consent_blacklist/i.test(error.message || '')) {
      usedSidecar = true;
      const fallbackPayload = { ...payload };
      delete fallbackPayload.id_card_raw_image;
      delete fallbackPayload.consent_blacklist;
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
      await saveSupabaseContractSidecar(normalized.id, {
        id_card_raw_image: payload.id_card_raw_image,
        consent_blacklist: payload.consent_blacklist
      });
      if (payload.id_card_raw_image) normalized.id_card_raw_image = payload.id_card_raw_image;
      if (payload.consent_blacklist) normalized.consent_blacklist = true;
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
  const payload = {
    status: 'signed',
    buyer_fullname: updates.buyer_fullname,
    buyer_nickname: updates.buyer_nickname,
    buyer_age: Number(updates.buyer_age),
    buyer_dob: updates.buyer_dob,
    buyer_phone: updates.buyer_phone,
    buyer_contact_channel: updates.buyer_contact_channel,
    id_doc_type: updates.id_doc_type,
    id_doc_fullname: updates.id_doc_fullname,
    verification_date: updates.verification_date,
    id_card_image: updates.id_card_image || '',
    id_card_raw_image: updates.id_card_raw_image || '',
    emergency_name: updates.emergency_name,
    emergency_relation: updates.emergency_relation,
    emergency_phone: updates.emergency_phone,
    emergency_aware: updates.emergency_aware,
    edu_school: updates.edu_school || '',
    edu_grade: updates.edu_grade || '',
    consent_truth: true,
    consent_no_hijack: true,
    consent_blacklist: true,
    signature_image: updates.signature_image,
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
    if (error && /id_card_raw_image|consent_blacklist/i.test(error.message || '')) {
      usedSidecar = true;
      const fallbackPayload = { ...payload };
      delete fallbackPayload.id_card_raw_image;
      delete fallbackPayload.consent_blacklist;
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
      await saveSupabaseContractSidecar(normalized.id, {
        id_card_raw_image: payload.id_card_raw_image,
        consent_blacklist: payload.consent_blacklist
      });
      if (payload.id_card_raw_image) normalized.id_card_raw_image = payload.id_card_raw_image;
      if (payload.consent_blacklist) normalized.consent_blacklist = true;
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
    const { data, error } = await supabase
      .from('contracts')
      .update(payload)
      .eq('id', numId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return hydrateSupabaseContractSidecar(normalizeContractRow(data));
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
  if (useSupabase) {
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

const LIST_COLUMNS = [
  'id', 'contract_no', 'token', 'status', 'created_by',
  'game_name', 'account_code', 'total_price', 'down_payment', 'remaining_balance',
  'installment_count', 'installment_amount', 'paid_installments', 'payment_schedule',
  'buyer_fullname', 'buyer_nickname', 'buyer_age', 'buyer_phone', 'buyer_contact_channel',
  'emergency_name', 'emergency_relation', 'emergency_phone',
  'signed_ip', 'public_ip', 'device_summary', 'document_hash',
  'admin_notes', 'created_at', 'signed_at'
].join(', ');

async function fetchAllContractsLight() {
  if (useSupabase) {
    const { data, error } = await supabase
      .from('contracts')
      .select(LIST_COLUMNS)
      .order('id', { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return (data || []).map(normalizeContractRow);
  }

  const store = readLocalStore();
  return [...store.contracts]
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 500)
    .map((c) => {
      const copy = { ...c };
      delete copy.id_card_image;
      delete copy.id_card_raw_image;
      delete copy.signature_image;
      return normalizeContractRow(copy);
    });
}

async function listContracts({ q = '', status = 'all' } = {}) {
  const allRows = await fetchAllContractsLight();

  // Build frequency maps for duplicate IP & duplicate phone anti-fraud badges
  const ipCounts = new Map();
  const phoneCounts = new Map();
  for (const c of allRows) {
    if (c.signed_ip && c.signed_ip !== 'unknown') {
      ipCounts.set(c.signed_ip, (ipCounts.get(c.signed_ip) || 0) + 1);
    }
    if (c.buyer_phone) {
      phoneCounts.set(c.buyer_phone, (phoneCounts.get(c.buyer_phone) || 0) + 1);
    }
  }

  // Log counts per contract
  const logCounts = new Map();
  if (useSupabase && allRows.length > 0) {
    const ids = allRows.map((c) => c.id);
    const { data: logs } = await supabase
      .from('ip_logs')
      .select('contract_id')
      .in('contract_id', ids);
    for (const l of logs || []) {
      const cid = Number(l.contract_id);
      logCounts.set(cid, (logCounts.get(cid) || 0) + 1);
    }
  } else if (!useSupabase) {
    const store = readLocalStore();
    for (const l of store.ip_logs) {
      const cid = Number(l.contract_id);
      logCounts.set(cid, (logCounts.get(cid) || 0) + 1);
    }
  }

  const queryLower = String(q || '').trim().toLowerCase();

  return allRows
    .filter((c) => {
      if (status !== 'all' && c.status !== status) return false;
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
    })
    .slice(0, 300)
    .map((c) => ({
      ...c,
      same_ip_count: c.signed_ip && c.signed_ip !== 'unknown'
        ? Math.max(0, (ipCounts.get(c.signed_ip) || 1) - 1)
        : 0,
      same_phone_count: c.buyer_phone
        ? Math.max(0, (phoneCounts.get(c.buyer_phone) || 1) - 1)
        : 0,
      log_count: logCounts.get(c.id) || 0
    }));
}

async function getStats() {
  const allRows = await fetchAllContractsLight();
  let pending = 0;
  let signed = 0;
  let completed = 0;
  let defaulted = 0;
  let totalVolume = 0;
  const ipCounts = new Map();

  for (const c of allRows) {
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
    total: allRows.length,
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
      .order('id', { ascending: false });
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
  const validIp = signedIp && signedIp !== 'unknown' ? signedIp : '';
  const validPhone = buyerPhone || '';
  if (!validIp && !validPhone) return [];

  const allRows = await fetchAllContractsLight();
  return allRows
    .filter((c) => {
      if (c.id === numId) return false;
      const ipMatch = validIp && c.signed_ip === validIp;
      const phoneMatch = validPhone && c.buyer_phone === validPhone;
      return Boolean(ipMatch || phoneMatch);
    })
    .slice(0, 20)
    .map((c) => ({
      id: c.id,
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
  listContracts,
  getStats,
  getContractIpLogs,
  getRelatedContracts
};
