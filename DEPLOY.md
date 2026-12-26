# คู่มือการนำขึ้น GitHub และ Deploy สู่ Production Server

เอกสารนี้อธิบายขั้นตอนการนำโปรเจกต์ `kios-app-api` ขึ้น GitHub อย่างปลอดภัย และการนำไปติดตั้งใช้งานจริง (Production) บน Server อื่น

---

## ส่วนที่ 1: การนำโปรเจกต์ขึ้น GitHub (ทำบนเครื่องพัฒนา)

โปรเจกต์นี้ถูกตั้งค่า `.gitignore` เพื่อป้องกันไม่ให้ไฟล์ความลับ (`config.env`, `.env`), ไฟล์ PDF บัตรคิวผู้ป่วย (`public/img/queue_*.pdf`), ไฟล์ SQL dump ที่มีข้อมูลจริง, `node_modules/` และไฟล์สำรอง (`.rar`, `.manus/`, `.work/`) หลุดขึ้น GitHub แล้ว

### ขั้นตอน

#### กรณีอัปเดตโค้ดขึ้น Repository เดิม (เชื่อมต่อ `origin` อยู่แล้ว)

1. ตรวจสอบไฟล์ที่จะ Commit ด้วย `git status`:
   ```bash
   git status
   ```
   > ⚠️ **ตรวจสอบผลลัพธ์จาก `git status` ให้แน่ใจว่าไม่มีไฟล์เหล่านี้ปรากฏอยู่:**
   > - `config.env` หรือ `.env`
   > - `sql/kios_settings.sql`, `sql/kios_admin_users.sql`, `sql/kios_heartbeat.sql`
   > - `public/img/queue_*.pdf` หรือรูปอัปโหลดทดสอบใน `public/img/uploads/`
   > - `node_modules/` หรือไฟล์ `.rar`

2. Commit และ Push ขึ้น GitHub:
   ```bash
   git add .
   git commit -m "Add auto-visit pattern engine, kiosk slides management, and deploy docs"
   git push origin main
   ```

#### กรณีสร้าง Repository ใหม่บน GitHub

1. **สร้าง Repository ใหม่บน GitHub** (แนะนำให้ตั้งเป็น **Private** สำหรับระบบภายในโรงพยาบาล) โดยยังไม่ต้องสร้าง `README` หรือ `.gitignore` บน GitHub
2. **ตั้งค่า Remote ใหม่ (หรือ `git init` หากยังไม่ได้ทำ)** แล้ว Push:
   ```bash
   git remote set-url origin https://github.com/<your-org-or-user>/<your-repo>.git
   git push -u origin main
   ```

---

## ส่วนที่ 2: การนำไปติดตั้งบน Production Server ใหม่

### ข้อกำหนดเบื้องต้นของ Server ปลายทาง
- **กรณีใช้ Docker (แนะนำ):** Docker Engine + Docker Compose v2
- **กรณีไม่ใช้ Docker:** Node.js v20 LTS ขึ้นไป + PM2 (`npm install -g pm2`)
- **ฐานข้อมูล:** MySQL / MariaDB (ฐานข้อมูล HIS `hi`) ที่ Server นี้เชื่อมต่อได้ทาง Network (พอร์ต 3306)
- **MinIO:** (ถ้าใช้เก็บรูปผู้ป่วย) เข้าถึงได้จากทั้ง Server และเครื่องตู้ KIOS

---

### ขั้นตอนที่ 1: ดึงโค้ดลงบน Server ปลายทาง

```bash
git clone https://github.com/<your-org-or-user>/<your-repo>.git
cd <your-repo>
```

---

### ขั้นตอนที่ 2: เตรียมฐานข้อมูล (DBA รันครั้งเดียว)

1. รันสคริปต์สร้างตารางระบบ Admin, Heartbeat และคิวรวม บนฐานข้อมูล `hi`:

```bash
mysql -u root -p hi < sql/init_admin_tables.sql
```

2. รันสคริปต์สร้างตารางระบบ **Auto-Insert Visit Pattern** (ลงข้อมูลอัตโนมัติผูกคลินิก เช่น โครงการตรวจสุขภาพ `Z6100`):

```bash
mysql -u root -p hi < sql/init_auto_visit_pattern.sql
```

3. หากฐานข้อมูลปลายทางยังไม่มีตารางสิทธิ์การรักษา ให้รันเพิ่มตามความจำเป็น:
```bash
mysql -u root -p hi < sql/kios_pttype_map.sql
mysql -u root -p hi < sql/kios_pttype_map_cln.sql
```

> ตรวจสอบสิทธิ์ของ DB User (`DB_USER` ใน `.env`) ให้มีสิทธิ์ `SELECT, INSERT, UPDATE, DELETE` บนตาราง `kios_*` และตารางเวชระเบียนที่ใช้ใน Auto-Insert (`ovstdx`, `symptm`, `pillness`, `sign`, `visitadvice`, `lbbk`, `oprt`, `incoth`) — ดูตัวอย่างคำสั่ง `GRANT` ท้ายไฟล์ `sql/init_admin_tables.sql` และ `sql/init_auto_visit_pattern.sql`

---

### ขั้นตอนที่ 3: สร้างและตั้งค่าไฟล์ `.env`

```bash
cp .env.example .env
```

สร้าง `JWT_SECRET` แบบสุ่มที่ปลอดภัย:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

เปิดแก้ไขไฟล์ `.env` (เช่น `nano .env`) และกรอกค่าจริงของ Server ปลายทาง:
- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`
- `DB2_HOST`, `DB2_PORT`, `DB2_USER`, `DB2_PASSWORD`, `DB2_NAME` (ถ้ามี DB เครื่องเดียวให้ใส่เหมือน DB1)
- `PORT` (ค่าเริ่มต้น `40004`)
- `JWT_SECRET` (วางค่าสุ่มที่สร้างไว้ด้านบน)
- `ADMIN_USERNAME`, `ADMIN_PASSWORD` (รหัสผ่านเริ่มต้นสำหรับเข้า `/admin`)
- `MINIO_*` และ `MOPH_*` (กรอกใน `.env` หรือเข้าไปตั้งค่าในหน้า Admin ภายหลังก็ได้)

> 🔒 จำกัดสิทธิ์อ่านไฟล์ `.env` บน Linux:
> ```bash
> chmod 600 .env
> ```

---

### ขั้นตอนที่ 4: รันระบบ (เลือกวิธี A หรือ B)

#### วิธี A: รันด้วย Docker Compose (แนะนำ)

```bash
docker compose up -d --build
```

ตรวจสอบสถานะและ Log:
```bash
docker compose ps
docker compose logs -f kios-api
```

#### วิธี B: รันด้วย Node.js + PM2 (ไม่ใช้ Docker)

```bash
# ข้ามการดาวน์โหลด Chromium ของ puppeteer เพื่อความรวดเร็ว
PUPPETEER_SKIP_DOWNLOAD=true npm ci --omit=dev

# สร้างโฟลเดอร์สำหรับ log
mkdir -p logs

# เริ่มต้นระบบด้วย PM2
pm2 start ecosystem.config.js

# บันทึกให้เปิดอัตโนมัติเมื่อรีสตาร์ทเครื่อง
pm2 save
pm2 startup
```

ตรวจสอบสถานะและ Log:
```bash
pm2 status
pm2 logs kios-app-api
```

---

### ขั้นตอนที่ 5: ตรวจสอบหลังติดตั้ง (Production Checklist)

1. **ทดสอบ Healthcheck:**
   ```bash
   curl http://localhost:40004/health
   ```
   ควรได้ JSON ที่มี `"status": "ok"` และ `"settings_ready": true`

2. **เข้าหน้า Admin Console:**
   - เปิด `http://<server-ip>:40004/admin`
   - เข้าสู่ระบบด้วย `hcode` ของโรงพยาบาล หรือบัญชี `ADMIN_USERNAME` / `ADMIN_PASSWORD`
   - ไปที่เมนู **ตั้งค่าระบบ** เพื่อตรวจสอบ/ตั้งค่า MinIO, LINE หมอพร้อม, ชื่อ/โลโก้โรงพยาบาล, ระบบคิว (`q4u`/`hi7`), และ LINE Notify
   - กดปุ่ม **ทดสอบ MinIO** และ **ทดสอบ LINE**
   - (ถ้าใช้งาน Auto-Insert Visit Pattern) ไปที่เมนู **Auto-Insert Pattern** เพื่อตรวจสอบแพทเทิร์น หรือกดปุ่มโหลดแพทเทิร์นตั้งต้น `Z6100` และทดสอบด้วย **Dry-run Simulator**
   - (ถ้าต้องการปรับภาพหน้าตู้) ไปที่เมนู **สไลด์หน้าตู้ KIOS** เพื่ออัปโหลด/จัดเรียงรูปสไลด์

3. **ทดสอบหน้าตู้ KIOS:**
   - เปิด `http://<server-ip>:40004/` จากเครื่องตู้ KIOS
   - ตรวจสอบว่าหน้า Admin → **สถานะตู้ KIOS** เห็นตู้ขึ้นสถานะ **Online**

4. **ความปลอดภัยเครือข่าย (Firewall / Intranet):**
   - ควรเปิดพอร์ต `40004` เฉพาะเครือข่ายภายในโรงพยาบาล (Intranet/VLAN ของตู้ KIOS และเจ้าหน้าที่) ไม่ควรเปิดตรงสู่ Public Internet โดยไม่ผ่าน VPN หรือ Reverse Proxy

---

### ตัวอย่าง Nginx Reverse Proxy (กรณีต้องการใช้ผ่าน Domain / HTTPS)

```nginx
server {
    listen 80;
    server_name kios.your-hospital.go.th;

    client_max_body_size 50M;

    location / {
        proxy_pass http://127.0.0.1:40004;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

---

## การอัปเดตเวอร์ชันในอนาคต (บน Production Server)

```bash
git pull origin main
```

หากมีการเพิ่มตารางใหม่ในโฟลเดอร์ `sql/` (เช่น `sql/init_auto_visit_pattern.sql`) ให้รันบนฐานข้อมูล `hi` ก่อนรีสตาร์ท:
```bash
mysql -u root -p hi < sql/init_auto_visit_pattern.sql
```

- **ถ้าใช้ Docker:**
  ```bash
  docker compose up -d --build
  ```
- **ถ้าใช้ PM2:**
  ```bash
  PUPPETEER_SKIP_DOWNLOAD=true npm ci --omit=dev
  pm2 reload ecosystem.config.js
  ```
