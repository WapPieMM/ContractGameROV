# ระบบออกใบสัญญาซื้อขายและยืนยันตัวตนผ่อนชำระไอดีเกม RoV (Vercel + Supabase Ready)

เว็บแอปพลิเคชันสำหรับออกใบสัญญาซื้อขายและยืนยันตัวตนผ่อนชำระไอดีเกม RoV รองรับการ Deploy บน **Vercel** และเก็บข้อมูลถาวรบน **Supabase (PostgreSQL)** พร้อมระบบสำรอง Demo Mode อัตโนมัติหากยังไม่ได้ตั้งค่า Environment Variables

## วิธีเชื่อมต่อ Supabase และ Deploy บน Vercel

### ขั้นตอนที่ 1: สร้างตารางฐานข้อมูลบน Supabase
1. เข้าไปที่โปรเจกต์ของคุณบน [Supabase Dashboard](https://supabase.com/dashboard)
2. เปิดเมนู **SQL Editor** → กด **New query**
3. คัดลอกโค้ดทั้งหมดจากไฟล์ [`supabase/schema.sql`](./supabase/schema.sql) ไปวางแล้วกด **Run**

### ขั้นตอนที่ 2: ตั้งค่า Environment Variables บน Vercel
เมื่อ Import GitHub Repository `WapPieMM/ContractGameROV` เข้าสู่ Vercel ให้เพิ่มตัวแปรใน **Settings → Environment Variables** ดังนี้:

| ชื่อตัวแปร (Key) | ค่าที่ต้องใส่ (Value) |
| --- | --- |
| `SUPABASE_URL` | Project URL จากหน้า **Project Settings → API** บน Supabase (เช่น `https://xxxx.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` secret key จากหน้า **Project Settings → API** บน Supabase |
| `ADMIN_PASSWORD` | รหัสผ่านเริ่มต้นสำหรับเข้าหน้า `/admin` (เช่น `admin1234`) |
| `SESSION_SECRET` | ข้อความสุ่มยาวๆ สำหรับเข้ารหัสเซสชันแอดมิน |

> **หมายเหตุสำหรับเวอร์ชันเดโม่**: หาก Publish บน Vercel โดยยังไม่ได้ใส่ค่า `SUPABASE_URL` ระบบจะยังทำงานในโหมดชั่วคราว (`Demo Storage`) ได้ทันทีโดยไม่ Error และเมื่อใส่ค่า Supabase แล้วกด Redeploy ป้ายสถานะบนหน้า `/admin` จะเปลี่ยนเป็น **`● Supabase Connected`** อัตโนมัติ

## วิธีเปิดและแก้ไขใน Google AI Studio (Build Mode)

1. เข้าไปที่ [Google AI Studio](https://aistudio.google.com/) แล้วเลือกเมนู **Build** ทางซ้ายมือ
2. กดปุ่ม **`+`** (Add files) ในช่องพิมพ์ด้านล่าง → เลือก **Import from GitHub**
3. เลือก Repository `WapPieMM/ContractGameROV` (branch `main`) แล้วกด **Import repository**
4. ระบบจะติดตั้งแพ็กเกจและรัน `npm run dev` บนพอร์ต `3000` (`0.0.0.0`) พร้อมแสดงหน้าพรีวิวทันที (สามารถตั้งค่า `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` ใน Settings → Secrets/Environment Variables ของ AI Studio ได้เช่นกัน)

## วิธีรันในเครื่อง (Local Development)

```bash
npm install
npm run dev
```

- หน้าฟอร์มลูกค้า: `http://localhost:3000/`
- หน้าจัดการสำหรับร้านค้า (Admin): `http://localhost:3000/admin`
