# KIOS App API — ระบบตู้ลงทะเบียนอัตโนมัติ (Fastify)

ระบบ API สำหรับตู้ KIOS โรงพยาบาล + **หน้า Admin สำหรับผู้ดูแลระบบ** (Dashboard, สถานะตู้, จัดการข้อมูลสิทธิ์, ตั้งค่าระบบทั้งหมด)

---

## สิ่งที่เพิ่มเข้ามาใหม่

| ส่วน | รายละเอียด |
|---|---|
| **หน้า Admin** | `http://<server>:40004/admin` (login ที่ `/admin/login`) — JWT auth, มี role `admin` / `viewer` |
| **Dashboard** | สถิติผู้ป่วยวันนี้, กราฟช่วงเวลา, สรุปตู้ออนไลน์, แจ้งเตือนล่าสุด, สถานะระบบ |
| **สถานะตู้ KIOS** | ตู้ส่ง heartbeat ทุก 30 วิ → หน้า Admin แสดง Online/Offline, IP, หน้าจอ, ช่วงเวลาบริการ, การเสียบบัตร |
| **LINE Notify** | แจ้งเตือนผู้ดูแลเมื่อตู้ Offline / กลับมา Online — ตั้งค่า token ได้จากหน้า Admin + ปุ่มทดสอบ |
| **จัดการข้อมูลสิทธิ์** | ตาราง Tabulator (ค้นหา, sort, เพิ่ม/แก้ไข/ลบ, แบ่งหน้า) สำหรับ `kios_pttype_map` (แผนที่สิทธิ์ สปสช.) และ `kios_pttype_map_cln` (สิทธิ์↔คลินิก) สลับตารางได้ในหน้าเดียว |
| **ตั้งค่าระบบจากหน้า Admin** | MinIO, MOPH/LINE หมอพร, URL/โลโก้โรงพยาบาล, ข้อความบัตรคิว, ค่าลงทะเบียน, ช่วงเวลางานพื้นหลัง — แก้แล้วมีผลทันที |
| **Auto-Insert Visit Pattern** | ตั้งค่าแพทเทิร์นลงข้อมูลอัตโนมัติผูกกับคลินิก (ovstost, DX, CC/PI/PE/Advice, Lab พร้อมตรวจ cooldown ประวัติย้อนหลัง, หัตถการ, incoth) + Dry-run Simulator |
| **จัดการสไลด์หน้าตู้ KIOS** | อัปโหลด เปิด/ปิด จัดลำดับ และตั้งค่าการเล่นสไลด์ประชาสัมพันธ์บนหน้าตู้ได้จากหน้า Admin |
| **Docker** | `Dockerfile` + `docker-compose.yml` + healthcheck อัตโนมัติ |
| **มาตรฐานทั่วไป** | env-driven config, `/health`, graceful shutdown, parameterized SQL จุดเสี่ยง, error handler JSON |

> ⚠️ **สำคัญ:** route เดิมทั้งหมด (`/getData/*`, `/getpdf/*`, `/ptimage/base64`) ยังเปิด public เหมือนเดิม
> เพื่อให้ตู้ KIOS ทุกตัวทำงานเหมือนเดิมโดยไม่ต้องแก้อะไร — มีเพียง `/admin/api/*` เท่านั้นที่ต้อง login

---

## เริ่มต้นติดตั้ง (ครั้งแรก)

### 1. สร้างตารางระบบ Admin (DBA รันครั้งเดียว)

ผู้ใช้ `kios_user` มีสิทธิ์แค่ `SELECT/INSERT/UPDATE/INDEX/EXECUTE` จึงสร้างตารางเองไม่ได้ —
ให้ผู้ดูแล MySQL รันสคริปต์นี้ **ครั้งเดียว** บนฐานข้อมูล `hi`:

```bash
mysql -u root -p hi < sql/init_admin_tables.sql
mysql -u root -p hi < sql/init_auto_visit_pattern.sql
```

สร้าง 4 ตาราง: `kios_settings` (ตั้งค่า), `kios_admin_users` (ผู้ใช้), `kios_heartbeat` (สถานะตู้ —
ตั้งชื่อเลี่ยง `kios_status` ซึ่งเป็นตารางเดิมของระบบอื่นในฐานข้อมูล), `kios_alerts` (ประวัติแจ้งเตือน) —
แอปจะ seed ค่าเริ่มต้น + สร้างบัญชี admin ให้อัตโนมัติเมื่อรีสตาร์ท
(ระบบทำงานต่อได้ทันทีแม้ยังไม่รัน SQL — จะใช้ค่าจาก env/ค่าเริ่มต้น และเชื่อมต่อใหม่เองภายใน 15 วินาทีหลังตารางพร้อม)

### 2. ตั้งค่า environment

```bash
cp .env.example .env   # แล้วแก้ค่า DB, JWT_SECRET, ADMIN_PASSWORD
```

รันบนเครื่อง Windows เดิม: ใช้ `config.env` ตามเดิมได้เลย (ค่าใหม่ถูกเพิ่มให้แล้ว)

### 3. รันระบบ

```bash
npm install
npm start          # หรือ npm run dev (nodemon)
```

### 4. Docker

```bash
cp .env.example .env   # แก้ค่าก่อน
docker compose up -d --build
```

---

## เข้าสู่ระบบผู้ดูแล

- URL: `http://<server>:40004/admin` (login ที่ `/admin/login`)
- **วิธีหลัก: กรอก hcode ของโรงพยาบาล** — รหัสเดียวกับ PIN ตั้งค่าหน้าตู้ KIOS
  (อ่านจากตาราง `setup.hcode` ถ้าอ่านไม่ได้จะ fallback เป็นค่า `moph_hospital_code` ในการตั้งค่าระบบ)
- ทางเลือก: ลิงก์ "เข้าสู่ระบบด้วยบัญชีผู้ใช้" สำหรับบัญชีส่วนตัว (จากหน้าผู้ใช้งาน /
  seed ครั้งแรกจาก env `ADMIN_USERNAME` / `ADMIN_PASSWORD`)
- ป้องกันการเดา hcode: ผิดเกิน 5 ครั้งต่อ IP จะถูกล็อก 5 นาที
- **การลบข้อมูลทุกชนิด** (แถวในตารางสิทธิ์, ตู้, ผู้ใช้) จะแสดง **modal ยืนยัน** และต้อง**กรอก hcode ให้ถูกต้อง**
  จึงลบได้ — ตรวจทั้งฝั่งหน้าจอและฝั่ง server (ส่ง `confirm_hcode` ไปกับคำขอ DELETE)

### หน้าต่างๆ ใน Admin

1. **แดชบอร์ด** — จำนวน VN/HN วันนี้, ตรวจเสร็จ, กราฟช่วงเวลา, ตู้ออนไลน์, สถานะระบบ (`/health`)
2. **สถานะตู้ KIOS** — รายชื่อตู้ทั้งหมด + Online/Offline (อัปเดตอัตโนมัติทุก 30 วิ)
3. **จัดการข้อมูลสิทธิ์ (kios_pttype_map)** — Tabulator CRUD ค้นหา/เพิ่ม/แก้/ลบ
   สลับดู `kios_pttype_map_cln` (สิทธิ์↔คลินิก) ได้จากปุ่มด้านบนตาราง
4. **ตั้งค่าระบบ** — 9 กลุ่ม: MinIO, LINE หมอพร, โรงพยาบาล/URL, ข้อความบัตรคิว, ค่าลงทะเบียน,
   Smart Card, งานพื้นหลัง, สถานะตู้, LINE Notify (มีปุ่มทดสอบ LINE/MinIO)
5. **ผู้ใช้งาน** — เพิ่ม/แก้/ปิด/ลบบัญชี (role viewer ดูได้อย่างเดียว)

---

## ค่าที่เคย hardcode → ย้ายมาที่ไหนแล้ว

| ค่าเดิม | ตอนนี้อยู่ที่ |
|---|---|
| MinIO `192.168.8.5:9000` + access/secret key + bucket | กลุ่ม `minio` (หน้า Admin) / env `MINIO_*` |
| MOPH token URL `192.168.8.107:3329` + user/hash/hcode | กลุ่ม `moph` / env `MOPH_*` |
| LINE หมอพร send URL, โลโก้, QR URL, ปุ่มติดตามคิว | กลุ่ม `moph` + `hospital` |
| ข้อความ "ไปห้องการเงิน (เบอร์ 9)..." บัตรคิว 30 บาท | กลุ่ม `queue_pdf` |
| register user `116`, ข้อความคัดกรอง, note 'kios สปสช' | กลุ่ม `registration` |
| Smart card `http://localhost:8189` | กลุ่ม `smartcard` |
| interval งานพื้นหลัง (180/30/10 วิ) | กลุ่ม `jobs` — เปลี่ยนแล้วมีผลรอบถัดไปทันที |
| พอร์ต 40004, host | env `PORT` / `HOST` |
| URL รูปผู้ป่วย MinIO ในหน้าตู้ | `/getData/public_config` (ดึงจากกลุ่ม minio) |
| API base ในหน้าตู้ (`192.168.8.107:40004`) | auto `window.location.origin` (override ได้ด้วย `localStorage.kios_api_manual`) |

**ลำดับความสำคัญของค่า:** ตาราง `kios_settings` (หน้า Admin) → env → ค่าเริ่มต้น (เท่าค่า hardcode เดิม)

---

## LINE Notify (แจ้งเตือนผู้ดูแล)

1. สมัคร LINE Notify แล้วสร้าง token: https://notify-bot.line.me/th/
2. หน้า Admin → ตั้งค่าระบบ → กลุ่ม **LINE Notify** → ใส่ token, เปิดใช้งาน → กด **ทดสอบส่ง**
3. เมื่อตู้ Offline เกิน `kiosk_offline_sec` (default 120 วิ) จะส่งแจ้งเตือน 1 ครั้งต่อการล่ม 1 ครั้ง
   (ไม่ยิงซ้ำ) และแจ้งอีกครั้งเมื่อตู้กลับมา Online

---

## API ใหม่ที่เพิ่ม

| Method | Path | Auth | รายละเอียด |
|---|---|---|---|
| GET | `/health` | - | สถานะระบบ (uptime, memory, settings) |
| GET | `/getData/public_config` | - | config สาธารณะสำหรับหน้าตู้ (URL รูป MinIO) |
| POST | `/getData/kios_heartbeat` | - | ตู้รายงานสถานะทุก 30 วิ |
| POST | `/admin/api/login` | - | เข้าสู่ระบบ → JWT (อายุ 8 ชม.) รับ `{hcode}` หรือ `{username, password}` |
| GET | `/admin/api/me` / `POST /admin/api/change_password` | Bearer | ข้อมูล/เปลี่ยนรหัสผ่านตัวเอง |
| CRUD | `/admin/api/users` | admin | จัดการผู้ใช้ (ลบ = ปิดใช้งาน) |
| GET/PUT | `/admin/api/settings` (+ `/test_line`, `/test_minio`) | Bearer/admin | อ่าน/บันทึก/ทดสอบการตั้งค่า |
| GET | `/admin/api/dashboard`, `/admin/api/kios_status`, `/admin/api/db_health` | Bearer | ข้อมูลหน้าแดชบอร์ด/สถานะตู้ |
| CRUD | `/admin/api/table/{kios_pttype_map\|kios_pttype_map_cln}/rows` | Bearer/admin | Tabulator backend (whitelist ตาราง) |

---

## โครงสร้างไฟล์สำคัญ

```
app.js                        # Fastify server (route เดิมทั้งหมดคงเดิม + ส่วนใหม่)
controllers/
  settings.js                 # settings service (DB + env + default, cache 30 วิ)
  admin_api.js                # routes /admin/api/* + JWT auth + table CRUD + slides
  auto_visit_engine.js        # engine ประเมินและลงข้อมูล Auto-Insert Visit Pattern
  auto_visit_admin_api.js     # routes /admin/api/auto_patterns/* + simulator
  kios_status.js              # heartbeat + offline detection + alerts (ตาราง kios_heartbeat)
  line_notify.js              # ผู้ส่ง LINE Notify
  dashboard.js                # สถิติ (เขียน public/json/dashboard.json เหมือนเดิม)
  (ไฟล์เดิมอื่นๆ)              # แก้ hardcode → settings.get*()
public/admin/                 # หน้า Admin (login.html, index.html, auto_pattern.js)
public/plugins/tabulator/     # Tabulator 6 (local)
sql/init_admin_tables.sql     # สคริปต์ DBA รันครั้งแรก (Admin + Heartbeat)
sql/init_auto_visit_pattern.sql # สคริปต์ DBA รันครั้งแรก (Auto-Insert Visit Pattern)
Dockerfile / docker-compose.yml / .env.example / .dockerignore
```

## หมายเหตุด้านความปลอดภัย

- `/getData/*` เปิดสาธารณะเท่าเดิม (ตู้ต้องใช้งานได้เหมือนเดิม) — ควรจำกัด network ให้เฉพาะ intranet
- `JWT_SECRET` ต้องเปลี่ยนจากค่า default ก่อนใช้งานจริง
- ระบบตั้งใจใช้เฉพาะสิทธิ์ `SELECT/INSERT/UPDATE` ของ `kios_user` — ปุ่มลบแถวข้อมูลต้องมีสิทธิ์ `DELETE`
  (DBA พิจารณาเพิ่มได้ตามคำแนะนำท้ายไฟล์ `sql/init_admin_tables.sql`)
