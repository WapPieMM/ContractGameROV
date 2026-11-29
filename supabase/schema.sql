-- =============================================================================
-- Supabase SQL Schema: ระบบสัญญาซื้อขายและยืนยันตัวตนผ่อนชำระไอดีเกม RoV
-- วิธีใช้งาน: คัดลอกโค้ดทั้งหมดนี้ไปวางในเมนู SQL Editor บน Supabase แล้วกด Run
-- =============================================================================

-- 1. ตารางเก็บการตั้งค่าร้านค้า ลายน้ำ และ Webhook (settings)
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. ตารางเก็บข้อมูลใบสัญญาซื้อขายและยืนยันตัวตน (contracts)
CREATE TABLE IF NOT EXISTS public.contracts (
  id BIGSERIAL PRIMARY KEY,
  contract_no TEXT UNIQUE NOT NULL,
  token TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'signed', 'completed', 'defaulted')),
  created_by TEXT NOT NULL DEFAULT 'admin',
  contract_type TEXT NOT NULL DEFAULT 'installment'
    CHECK (contract_type IN ('installment', 'data_lock')),

  -- รายละเอียดไอดีเกม ตารางผ่อนชำระ หรือกำหนดวันที่เปลี่ยนข้อมูลได้
  game_name TEXT NOT NULL DEFAULT 'RoV (Arena of Valor)',
  account_code TEXT NOT NULL DEFAULT '',
  account_details TEXT NOT NULL DEFAULT '',
  total_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  down_payment NUMERIC(12, 2) NOT NULL DEFAULT 0,
  remaining_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  installment_count INTEGER NOT NULL DEFAULT 1,
  installment_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  paid_installments INTEGER NOT NULL DEFAULT 0,
  payment_schedule TEXT NOT NULL DEFAULT '',
  data_change_date TEXT NOT NULL DEFAULT '',
  special_terms TEXT NOT NULL DEFAULT '',

  -- 1. ข้อมูลผู้ซื้อและช่องทางการติดต่อ
  buyer_fullname TEXT NOT NULL DEFAULT '',
  buyer_nickname TEXT NOT NULL DEFAULT '',
  buyer_age INTEGER,
  buyer_dob TEXT NOT NULL DEFAULT '',
  buyer_phone TEXT NOT NULL DEFAULT '',
  buyer_contact_channel TEXT NOT NULL DEFAULT '',
  contact_facebook TEXT NOT NULL DEFAULT '',
  contact_line TEXT NOT NULL DEFAULT '',
  contact_instagram TEXT NOT NULL DEFAULT '',
  contact_x TEXT NOT NULL DEFAULT '',

  -- 2. ข้อมูลสำหรับยืนยันตัวตนและบัญชีโอนเงินของลูกค้า
  id_doc_type TEXT NOT NULL DEFAULT 'บัตรประชาชน (ใช้เท่าที่จำเป็น)',
  id_doc_fullname TEXT NOT NULL DEFAULT '',
  verification_date TEXT NOT NULL DEFAULT '',
  id_card_image TEXT NOT NULL DEFAULT '',
  id_card_raw_image TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  bank_account_no TEXT NOT NULL DEFAULT '',
  bank_account_name TEXT NOT NULL DEFAULT '',

  -- 3. ข้อมูลผู้ติดต่อสำรอง
  emergency_name TEXT NOT NULL DEFAULT '',
  emergency_relation TEXT NOT NULL DEFAULT '',
  emergency_phone TEXT NOT NULL DEFAULT '',
  emergency_aware TEXT NOT NULL DEFAULT '',

  -- 4. ข้อมูลการศึกษา
  edu_school TEXT NOT NULL DEFAULT '',
  edu_grade TEXT NOT NULL DEFAULT '',

  -- 5. คำรับรอง ลายมือชื่ออิเล็กทรอนิกส์ และหลักฐาน IP Address
  consent_truth BOOLEAN NOT NULL DEFAULT FALSE,
  consent_no_hijack BOOLEAN NOT NULL DEFAULT FALSE,
  consent_blacklist BOOLEAN NOT NULL DEFAULT FALSE,
  signature_image TEXT NOT NULL DEFAULT '',
  signer_printed_name TEXT NOT NULL DEFAULT '',

  signed_ip TEXT NOT NULL DEFAULT '',
  public_ip TEXT NOT NULL DEFAULT '',
  forwarded_for TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  device_summary TEXT NOT NULL DEFAULT '',
  document_hash TEXT NOT NULL DEFAULT '',

  admin_notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  signed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. ตารางบันทึกประวัติ IP Audit Trail ทุกเหตุการณ์ (ip_logs)
CREATE TABLE IF NOT EXISTS public.ip_logs (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL, -- CREATED | VIEWED | SIGNED | VERIFIED
  ip_address TEXT NOT NULL,
  public_ip TEXT NOT NULL DEFAULT '',
  forwarded_for TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. สร้าง Indexes เพื่อความรวดเร็วในการค้นหาและตรวจจับ IP / เบอร์โทรซ้ำ
CREATE INDEX IF NOT EXISTS idx_contracts_token ON public.contracts(token);
CREATE INDEX IF NOT EXISTS idx_contracts_no ON public.contracts(contract_no);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON public.contracts(status);
CREATE INDEX IF NOT EXISTS idx_contracts_signed_ip ON public.contracts(signed_ip);
CREATE INDEX IF NOT EXISTS idx_contracts_buyer_phone ON public.contracts(buyer_phone);
CREATE INDEX IF NOT EXISTS idx_contracts_created_at ON public.contracts(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ip_logs_contract_id ON public.ip_logs(contract_id);
CREATE INDEX IF NOT EXISTS idx_ip_logs_ip_address ON public.ip_logs(ip_address);

-- 5. Trigger อัปเดตเวลา updated_at อัตโนมัติ
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_contracts_updated_at ON public.contracts;
CREATE TRIGGER trg_contracts_updated_at
  BEFORE UPDATE ON public.contracts
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_settings_updated_at ON public.settings;
CREATE TRIGGER trg_settings_updated_at
  BEFORE UPDATE ON public.settings
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- 6. เปิดใช้งาน Row Level Security (RLS) เพื่อความปลอดภัยของข้อมูลส่วนบุคคลลูกค้า
-- หมายเหตุ: Backend บน Vercel จะเชื่อมต่อด้วย SUPABASE_SERVICE_ROLE_KEY (Server-side เท่านั้น)
-- ซึ่งสามารถอ่าน/เขียนผ่าน API หลังบ้านได้โดยตรง และป้องกันบุคคลภายนอกดึงข้อมูลตรงจากฝั่ง Browser
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ip_logs ENABLE ROW LEVEL SECURITY;

-- 7. เพิ่มค่าเริ่มต้นของร้านค้า (หากยังไม่มีในตาราง settings)
INSERT INTO public.settings (key, value) VALUES
  ('shop_name', 'ร้านค้า Jellybet'),
  ('shop_contact', 'ติดต่อแอดมินผ่านแชทหลักของทางร้าน'),
  ('watermark_text', 'ใช้สำหรับยืนยันตัวตนผ่อนชำระไอดีเกม RoV กับทางร้านเท่านั้น ห้ามนำไปใช้ทำธุรกรรมอื่น'),
  ('allow_walkin', '1'),
  ('require_id_photo', '1'),
  ('discord_webhook_url', ''),
  ('line_channel_token', ''),
  ('line_target_id', ''),
  ('line_notify_token', '')
ON CONFLICT (key) DO NOTHING;

-- 8. อัปเกรดคอลัมน์เพิ่มเติมสำหรับฐานข้อมูลที่เคยสร้างไว้ก่อนหน้า (รันซ้ำได้อย่างปลอดภัย)
ALTER TABLE public.contracts
  ADD COLUMN IF NOT EXISTS contract_type TEXT NOT NULL DEFAULT 'installment',
  ADD COLUMN IF NOT EXISTS data_change_date TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS id_card_raw_image TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS consent_blacklist BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS contact_facebook TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_line TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_instagram TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_x TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account_no TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account_name TEXT NOT NULL DEFAULT '';

-- 9. (แนะนำ) สร้าง Private Bucket สำหรับเก็บรูปบัตรประชาชนและลายเซ็นแยกจากตารางหลัก
INSERT INTO storage.buckets (id, name, public)
VALUES ('contract-assets', 'contract-assets', false)
ON CONFLICT (id) DO NOTHING;


