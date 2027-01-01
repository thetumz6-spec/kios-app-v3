/**
 * settings.js — Central configuration service (DB-backed with env/default fallback)
 *
 * Resolution order for every key:
 *   1. Value stored in MySQL table `kios_settings` (editable from Admin page)
 *   2. Environment variable (seed value, e.g. MINIO_ENDPOINT)
 *   3. Built-in default (identical to the previously hard-coded values)
 *
 * The service is safe to use before/without DB: get() always falls back to
 * env/default so the kiosk API keeps working exactly like before.
 */
const { db_ } = require('./db_config');
const bcrypt = require('bcryptjs');

/*=========================== Settings catalog ===========================*/
const CATALOG = [
  // ---- MinIO (patient images) ----
  { key: 'minio_endpoint',       group: 'minio',     label: 'MinIO Endpoint (IP/Hostname)', type: 'string', default: '',          env: 'MINIO_ENDPOINT' },
  { key: 'minio_port',           group: 'minio',     label: 'MinIO Port',                   type: 'int',    default: 9000,        env: 'MINIO_PORT' },
  { key: 'minio_use_ssl',        group: 'minio',     label: 'MinIO ใช้ SSL',                type: 'bool',   default: false,       env: 'MINIO_USE_SSL' },
  { key: 'minio_access_key',     group: 'minio',     label: 'MinIO Access Key',             type: 'secret', default: '',          env: 'MINIO_ACCESS_KEY' },
  { key: 'minio_secret_key',     group: 'minio',     label: 'MinIO Secret Key',             type: 'secret', default: '',          env: 'MINIO_SECRET_KEY' },
  { key: 'minio_bucket',         group: 'minio',     label: 'MinIO Bucket (รูปผู้ป่วย)',    type: 'string', default: 'ptimage',   env: 'MINIO_BUCKET' },
  { key: 'minio_public_base_url',group: 'minio',     label: 'URL สาธารณะรูปผู้ป่วย (ให้ Kiosk โหลดรูป)', type: 'string', default: '', env: 'MINIO_PUBLIC_URL' },

  // ---- MOPH / LINE (Mor Prom) notification API ----
  { key: 'moph_token_api_url',   group: 'moph',      label: 'Token API URL (ภายใน)',        type: 'string', default: '',          env: 'MOPH_TOKEN_API_URL' },
  { key: 'moph_user',            group: 'moph',      label: 'MOPH User (เลขบัตร 13 หลัก)',  type: 'secret', default: '',          env: 'MOPH_USER' },
  { key: 'moph_password_hash',   group: 'moph',      label: 'MOPH Password Hash',           type: 'secret', default: '',          env: 'MOPH_PASSWORD_HASH' },
  { key: 'moph_hospital_code',   group: 'moph',      label: 'รหัสสถานพยาบาล (hcode)',      type: 'string', default: '',          env: 'MOPH_HOSPITAL_CODE' },
  { key: 'moph_send_url',        group: 'moph',      label: 'Send Message URL (LINE หมอพร)',type: 'string', default: 'https://morpromt2c.moph.go.th/api/v2/send-message/send-now/', env: 'MOPH_SEND_URL' },

  // ---- UI Theme / Appearance ----
  { key: 'admin_ui_theme',       group: 'appearance', label: 'ธีมหน้าจอ Admin (Default Theme / Modern / Legacy)', type: 'string', options: ['default', 'modern', 'legacy'], default: 'default', env: 'ADMIN_UI_THEME' },

  // ---- Hospital / branding ----
  { key: 'hosp_name',            group: 'hospital',  label: 'ชื่อโรงพยาบาล',               type: 'string', default: 'โรงพยาบาลวารินชำราบ', env: 'HOSP_NAME' },
  { key: 'hosp_website_url',     group: 'hospital',  label: 'เว็บไซต์โรงพยาบาล',            type: 'string', default: 'https://www.warin.go.th/', env: 'HOSP_WEBSITE_URL' },
  { key: 'kiosk_logo_url',       group: 'hospital',  label: 'โลโก้ Header ตู้ KIOS',        type: 'string', default: '/public/img/LOGO-HOSP.png', env: 'KIOSK_LOGO_URL' },
  { key: 'kiosk_slides',         group: 'hospital',  label: 'ตั้งค่ารูปสไลด์หน้าตู้ KIOS',  type: 'string', default: '', hidden: true },
  { key: 'queue_logo_url',       group: 'hospital',  label: 'โลโก้ (แจ้งเตือนคิว)',         type: 'string', default: 'https://www.warin.go.th/hospital_warin/assets/img/logo_warin.png', env: 'QUEUE_LOGO_URL' },
  { key: 'dm_logo_url',          group: 'hospital',  label: 'โลโก้ (แจ้งเตือนเบาหวาน)',     type: 'string', default: 'https://www.warin.go.th/hospital_warin/assets/img/logo.png',    env: 'DM_LOGO_URL' },
  { key: 'massage_logo_url',     group: 'hospital',  label: 'โลโก้ (แจ้งเตือนนัดหมาย)',     type: 'string', default: 'https://www.warin.go.th/hospital_warin/assets/img/LOGO-HOSP.png', env: 'MASSAGE_LOGO_URL' },
  { key: 'queue_qr_track_url',   group: 'hospital',  label: 'URL ติดตามคิว (QR/ปุ่ม)',       type: 'string', default: 'https://www.warin.go.th/myQ/index.html', env: 'QUEUE_QR_TRACK_URL' },
  { key: 'queue_qrcode_img_url', group: 'hospital',  label: 'รูป QR Code (แจ้งเตือนคิว)',   type: 'string', default: 'https://warin.go.th/hospital_warin/assets/img/qrcode.png', env: 'QUEUE_QRCODE_IMG_URL' },
  { key: 'dm_app_url',           group: 'hospital',  label: 'ปุ่มลิงก์ดูแลสุขภาพ (DM)',      type: 'string', default: 'https://warin.go.th/dm_app/ncd_list.html', env: 'DM_APP_URL' },

  // ---- Queue system (Q4U / hi7) ----
  { key: 'queue_system_mode',      group: 'queue_system', label: 'ระบบคิวที่ใช้ (q4u / hi7)',             type: 'string', options: ['q4u', 'hi7'], default: 'q4u', env: 'QUEUE_SYSTEM_MODE' },
  { key: 'hi7_queue_type_default', group: 'queue_system', label: 'ประเภทคิวเริ่มต้น hi7 (priority_id)',   type: 'int',    default: 1, env: 'HI7_QUEUE_TYPE_DEFAULT' },

  // ---- Queue display format (รหัสคิวเสริมใต้เลขคิวเดิม เช่น O1-S09-001) ----
  { key: 'queue_display_enabled',        group: 'queue_display', label: 'เปิดแสดงรหัสคิวรูปแบบใหม่ (แสดงด้านล่าง เล็กลง ต่อจากคิวเดิม)', type: 'bool', default: false, env: 'QUEUE_DISPLAY_ENABLED' },
  { key: 'queue_display_template',       group: 'queue_display', label: 'รูปแบบการแสดงรหัสคิว (Template)', type: 'string', default: '{clinic_code}-{queue_type}-{queue_seq}', env: 'QUEUE_DISPLAY_TEMPLATE' },
  { key: 'queue_display_prefix_label',   group: 'queue_display', label: 'ข้อความนำหน้า (ไม่บังคับ เช่น รหัสคิว:)', type: 'string', default: '', env: 'QUEUE_DISPLAY_PREFIX_LABEL' },
  { key: 'queue_display_clinic_map',     group: 'queue_display', label: 'Mapping รหัสคลินิก (1 บรรทัดต่อคลินิก เช่น 10100=O1)', type: 'string', default: '', env: 'QUEUE_DISPLAY_CLINIC_MAP' },
  { key: 'queue_display_clinic_default', group: 'queue_display', label: 'รหัสคลินิกเริ่มต้น (กรณีไม่พบใน Mapping, เว้นว่าง = ดึงอัตโนมัติ)', type: 'string', default: '', env: 'QUEUE_DISPLAY_CLINIC_DEFAULT' },
  { key: 'queue_display_type_walkin',    group: 'queue_display', label: 'รหัสประเภทคิว — ปกติ / Walk-in (W)', type: 'string', default: 'W', env: 'QUEUE_DISPLAY_TYPE_WALKIN' },
  { key: 'queue_display_type_fu',        group: 'queue_display', label: 'รหัสประเภทคิว — นัดปกติ / Appointment (F)', type: 'string', default: 'F', env: 'QUEUE_DISPLAY_TYPE_FU' },
  { key: 'queue_display_type_slot',      group: 'queue_display', label: 'รหัสประเภทคิว — นัดแบบ Slot / Time slot (รองรับ {slot_hour} เช่น S09, {slot_no})', type: 'string', default: 'S{slot_hour}', env: 'QUEUE_DISPLAY_TYPE_SLOT' },
  { key: 'queue_display_seq_pad',        group: 'queue_display', label: 'จำนวนหลักของเลขลำดับคิว (เช่น 3 = 001)', type: 'int', default: 3, env: 'QUEUE_DISPLAY_SEQ_PAD' },
  { key: 'queue_display_font_size',      group: 'queue_display', label: 'ขนาดฟอนต์รหัสคิวเสริมบนบัตร PDF (pt)', type: 'int', default: 56, env: 'QUEUE_DISPLAY_FONT_SIZE' },

  // ---- Queue PDF texts ----
  { key: 'queue30_note1',        group: 'queue_pdf', label: 'ข้อความบัตรคิว 30 บาท (บรรทัด 1)', type: 'string', default: '- ไปห้องการเงิน (เบอร์ 9) ชำระ 30 บาท', env: 'QUEUE30_NOTE1' },
  { key: 'queue30_note2',        group: 'queue_pdf', label: 'ข้อความบัตรคิว 30 บาท (บรรทัด 2)', type: 'string', default: '- ยื่นห้องทำแผล (เบอร์ 11)', env: 'QUEUE30_NOTE2' },
  { key: 'hislot_type_label',    group: 'queue_pdf', label: 'ข้อความประเภทบัตรนัด Hislot', type: 'string', default: 'ประเภท: นัดตามเวลา (SLOT)', env: 'HISLOT_TYPE_LABEL' },
  { key: 'hislot_register_before_min', group: 'queue_pdf', label: 'เวลาลงทะเบียนก่อนนัด Slot (นาที, 0 = ไม่จำกัด)', type: 'int', default: 30, env: 'HISLOT_REGISTER_BEFORE_MIN' },
  { key: 'hislot_enforce_register_time', group: 'queue_pdf', label: 'จำกัดเวลาลงทะเบียนนัด Slot (ห้ามลงทะเบียนก่อนเวลาที่กำหนด)', type: 'bool', default: true, env: 'HISLOT_ENFORCE_REGISTER_TIME' },
  { key: 'hislot_early_alert_title', group: 'queue_pdf', label: 'หัวข้อแจ้งเตือนเมื่อยังไม่ถึงเวลาลงทะเบียน Slot', type: 'string', default: 'ยังไม่ถึงเวลาลงทะเบียนนัดตามเวลา', env: 'HISLOT_EARLY_ALERT_TITLE' },
  { key: 'hislot_early_alert_message', group: 'queue_pdf', label: 'ข้อความแจ้งเตือนเมื่อยังไม่ถึงเวลาลงทะเบียน Slot (รองรับขึ้นบรรทัดใหม่)', type: 'string', default: 'ขออภัยในความไม่สะดวก\nขณะนี้ยังไม่ถึงเวลาเปิดลงทะเบียนสำหรับผู้รับบริการตามนัดหมาย ({first_item})\nสามารถลงทะเบียนได้ตั้งแต่เวลา {open_time} (ก่อนเวลานัด {before_min} นาที)\nเพื่อความเป็นระเบียบและความสะดวกรวดเร็ว ขอความกรุณาลงทะเบียนเมื่อใกล้ถึงเวลานัดหมาย', env: 'HISLOT_EARLY_ALERT_MESSAGE' },
  { key: 'hislot_early_alert_align', group: 'queue_pdf', label: 'การจัดวางข้อความแจ้งเตือนนัด Slot', type: 'string', options: ['center', 'left', 'right'], default: 'center', env: 'HISLOT_EARLY_ALERT_ALIGN' },
  { key: 'queue_ticket_layout',   group: 'queue_pdf', label: 'Ticket layout (queue)',   type: 'string', default: '', hidden: true },
  { key: 'queue_ticket30_layout', group: 'queue_pdf', label: 'Ticket layout (queue30)', type: 'string', default: '', hidden: true },
  { key: 'queue_ticket_hislot_layout', group: 'queue_pdf', label: 'Ticket layout (hislot)', type: 'string', default: '', hidden: true },
  { key: 'queue_print_copies',   group: 'queue_pdf', label: 'จำนวนใบที่ปริ้นบัตรคิว (1 หรือ 2)', type: 'int', default: 2, env: 'QUEUE_PRINT_COPIES' },

  // ---- Registration defaults ----
  { key: 'register_user',        group: 'registration', label: 'รหัสผู้บันทึกลงทะเบียน (register)', type: 'string', default: '116', env: 'REGISTER_USER' },
  { key: 'screen_text',          group: 'registration', label: 'ข้อความการคัดกรอง (hi7_screen)',    type: 'string', default: 'ตู้ลงทะเบียนอัตโนมัติ ไม่ได้ผ่านการคัดกรอง', env: 'SCREEN_TEXT' },
  { key: 'note_text',            group: 'registration', label: 'หมายเหตุ (visitlogs/note)',          type: 'string', default: 'kios สปสช.', env: 'NOTE_TEXT' },

  // ---- Smart card service (Thai smart card reader) ----
  { key: 'smartcard_base_url',   group: 'smartcard', label: 'Smart Card Service URL',        type: 'string', default: 'http://localhost:8189', env: 'SMARTCARD_BASE_URL' },

  // ---- Background jobs (seconds) ----
  { key: 'job_dashboard_interval_sec',  group: 'jobs', label: 'Dashboard refresh (วินาที)',  type: 'int', default: 180, env: 'JOB_DASHBOARD_INTERVAL' },
  { key: 'job_reclaim_interval_sec',    group: 'jobs', label: 'Reclaim code (วินาที)',       type: 'int', default: 30,  env: 'JOB_RECLAIM_INTERVAL' },
  { key: 'job_authen_pcu_interval_sec', group: 'jobs', label: 'Authen PCU check (วินาที)',   type: 'int', default: 10,  env: 'JOB_AUTHEN_PCU_INTERVAL' },
  { key: 'job_status_check_interval_sec', group: 'jobs', label: 'Kiosk status check (วินาที)', type: 'int', default: 60, env: 'JOB_STATUS_CHECK_INTERVAL' },

  // ---- Kiosk status / heartbeat ----
  { key: 'kiosk_offline_sec',                group: 'kiosk_status', label: 'ถือว่าตู้ Offline ถ้าไม่มี heartbeat (วินาที)', type: 'int',    default: 120,     env: 'KIOSK_OFFLINE_SEC' },
  { key: 'kiosk_admin_service_time_enabled', group: 'kiosk_status', label: 'ควบคุมเวลาเปิด-ปิดทุกตู้จาก Admin (ปิด = ให้แต่ละตู้ตั้งเวลาเอง)', type: 'bool', default: false, env: 'KIOSK_ADMIN_SERVICE_TIME_ENABLED' },
  { key: 'kiosk_service_open',               group: 'kiosk_status', label: 'เวลาเปิดให้บริการทุกตู้ (00:00 = เปิด 24 ชม.)', type: 'string', default: '06:30', env: 'KIOSK_SERVICE_OPEN' },
  { key: 'kiosk_service_close',              group: 'kiosk_status', label: 'เวลาปิดให้บริการทุกตู้', type: 'string', default: '20:00', env: 'KIOSK_SERVICE_CLOSE' },

  // ---- LINE Notify (admin alerts) ----
  { key: 'line_notify_enabled',        group: 'line_notify', label: 'เปิดใช้ LINE Notify (แจ้งเตือนผู้ดูแล)', type: 'bool',   default: false, env: 'LINE_NOTIFY_ENABLED' },
  { key: 'line_notify_token',          group: 'line_notify', label: 'LINE Notify Token',      type: 'secret', default: '',     env: 'LINE_NOTIFY_TOKEN' },
  { key: 'line_notify_kiosk_offline',  group: 'line_notify', label: 'แจ้งเตือนเมื่อตู้ Kiosk Offline',        type: 'bool',   default: true,  env: 'LINE_NOTIFY_KIOSK_OFFLINE' },
];

const CATALOG_BY_KEY = Object.fromEntries(CATALOG.map(c => [c.key, c]));
const GROUP_LABELS = {
  appearance: 'ธีมและการแสดงผล (UI Theme)',
  minio: 'MinIO (รูปผู้ป่วย)',
  moph: 'LINE หมอพร (MOPH API)',
  hospital: 'โรงพยาบาล / รูปภาพ / URL',
  queue_system: 'ระบบคิว (Q4U / hi7)',
  queue_display: 'จัดการรูปแบบแสดงคิว (เช่น O1-S09-001)',
  queue_pdf: 'ข้อความบัตรคิว (PDF)',
  registration: 'ค่าเริ่มต้นการลงทะเบียน',
  smartcard: 'Smart Card Service',
  jobs: 'งานพื้นหลัง (Background jobs)',
  kiosk_status: 'สถานะตู้ Kiosk',
  line_notify: 'LINE Notify (แจ้งเตือนผู้ดูแล)',
};

/*=========================== State ===========================*/
let cache = {};            // key -> raw string value from DB
let ready = false;         // DB table created & seeded
let refreshTimer = null;

/*=========================== Helpers ===========================*/
function envSeed(entry) {
  const v = entry.env ? process.env[entry.env] : undefined;
  return v === undefined || v === '' ? null : v;
}

function seedValue(entry) {
  const fromEnv = envSeed(entry);
  if (fromEnv !== null) return fromEnv;
  return String(entry.default);
}

function cast(value, entry) {
  if (value === null || value === undefined) return entry.default;
  const v = String(value).trim();
  switch (entry.type) {
    case 'int': {
      const n = parseInt(v, 10);
      return Number.isNaN(n) ? entry.default : n;
    }
    case 'bool':
      return v === '1' || v.toLowerCase() === 'true' || v === 'yes';
    default:
      return v;
  }
}

/*=========================== Public API ===========================*/

/** Get a typed setting. Works with or without DB (env/default fallback). */
function get(key) {
  const entry = CATALOG_BY_KEY[key];
  if (!entry) return undefined;
  const raw = Object.prototype.hasOwnProperty.call(cache, key) ? cache[key] : seedValue(entry);
  return cast(raw, entry);
}

/** Get raw string (for URL building etc.) */
function getStr(key) {
  const v = get(key);
  return v === undefined || v === null ? '' : String(v);
}

/** MOPH token URL built from current settings */
function mophTokenUrl() {
  const params = new URLSearchParams({
    Action: 'get_moph_access_token',
    user: getStr('moph_user'),
    password_hash: getStr('moph_password_hash'),
    hospital_code: getStr('moph_hospital_code'),
  });
  return `${getStr('moph_token_api_url')}?${params.toString()}`;
}

/** MinIO client options from current settings */
function minioOptions() {
  return {
    endPoint: getStr('minio_endpoint'),
    port: get('minio_port'),
    useSSL: get('minio_use_ssl'),
    accessKey: getStr('minio_access_key'),
    secretKey: getStr('minio_secret_key'),
  };
}

/** Everything the admin UI needs (mask secrets unless asked; skip hidden keys) */
function getAllForAdmin(includeSecrets = false) {
  return CATALOG.filter(entry => !entry.hidden).map(entry => ({
    key: entry.key,
    group: entry.group,
    group_label: GROUP_LABELS[entry.group] || entry.group,
    label: entry.label,
    type: entry.type === 'secret' ? 'secret' : entry.type,
    options: entry.options || null,
    value: cast(Object.prototype.hasOwnProperty.call(cache, entry.key) ? cache[entry.key] : seedValue(entry), entry),
    from_db: Object.prototype.hasOwnProperty.call(cache, entry.key),
    env: entry.env || null,
    ...(entry.type === 'secret' && !includeSecrets ? { value: entry.default === get(entry.key) ? '__DEFAULT__' : '__SET__' } : {}),
  }));
}

function groups() {
  return GROUP_LABELS;
}

/** Save settings (upsert), then refresh cache in-process.
 *  allowReset: value '__RESET__' restores the env-seeded default. */
async function setMany(obj, allowReset = false) {
  const pool = db_.promise();
  for (const [key, value] of Object.entries(obj)) {
    const entry = CATALOG_BY_KEY[key];
    if (!entry) continue;
    const v = (allowReset && value === '__RESET__') ? seedValue(entry)
            : (value === null || value === undefined ? '' : String(value));
    await pool.query(
      `INSERT INTO kios_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [key, v]
    );
  }
  await loadCache();
}

/*=========================== DB init / cache ===========================*/

const CREATE_SQL = [
  `CREATE TABLE IF NOT EXISTS kios_settings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(100) NOT NULL UNIQUE,
    setting_value TEXT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS kios_admin_users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(100) NOT NULL,
    display_name VARCHAR(100) NULL,
    role ENUM('admin','viewer') NOT NULL DEFAULT 'admin',
    active TINYINT(1) NOT NULL DEFAULT 1,
    last_login DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS kios_heartbeat (
    id INT AUTO_INCREMENT PRIMARY KEY,
    kios_name VARCHAR(100) NOT NULL UNIQUE,
    ip VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    page VARCHAR(100) NULL,
    screen VARCHAR(20) NULL,
    app_version VARCHAR(50) NULL,
    card_status TINYINT(1) NOT NULL DEFAULT 0,
    service_open VARCHAR(10) NULL,
    service_close VARCHAR(10) NULL,
    extra_json TEXT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    first_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_kios_heartbeat_last_seen (last_seen)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS kios_alerts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    alert_key VARCHAR(150) NOT NULL UNIQUE,
    kios_name VARCHAR(100) NULL,
    type VARCHAR(30) NOT NULL,
    message VARCHAR(500) NULL,
    cleared TINYINT(1) NOT NULL DEFAULT 0,
    sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

async function loadCache() {
  const pool = db_.promise();
  const [rows] = await pool.query('SELECT setting_key, setting_value FROM kios_settings');
  const next = {};
  for (const r of rows) next[r.setting_key] = r.setting_value === null ? '' : String(r.setting_value);
  cache = next;
}

let createFailLogged = false;

async function init(log) {
  const logger = log || console;
  try {
    const pool = db_.promise();

    // ตรวจก่อนว่าตารางครบไหม (ผู้ใช้ DB อาจไม่มีสิทธิ์ CREATE — ให้ DBA รัน sql/init_admin_tables.sql ครั้งเดียว)
    const [tables] = await pool.query('SHOW TABLES');
    const tableNames = new Set(Object.values(tables).map(o => Object.values(o)[0].toLowerCase()));
    const required = ['kios_settings', 'kios_admin_users', 'kios_heartbeat', 'kios_alerts'];
    const missing = required.filter(t => !tableNames.has(t));
    if (missing.length > 0) {
      for (const sql of CREATE_SQL) await pool.query(sql); // พยายามสร้างเองถ้ามีสิทธิ์
    }

    // Seed settings rows that don't exist yet (env value or default)
    const [existing] = await pool.query('SELECT setting_key FROM kios_settings');
    const have = new Set(existing.map(r => r.setting_key));
    for (const entry of CATALOG) {
      if (!have.has(entry.key)) {
        await pool.query('INSERT IGNORE INTO kios_settings (setting_key, setting_value) VALUES (?, ?)', [entry.key, seedValue(entry)]);
      }
    }

    // Seed default admin user from env (only if no users at all)
    const [users] = await pool.query('SELECT COUNT(*) AS c FROM kios_admin_users');
    if (users[0].c === 0) {
      const username = process.env.ADMIN_USERNAME || 'admin';
      const password = process.env.ADMIN_PASSWORD || 'admin123';
      const hash = bcrypt.hashSync(password, 10);
      await pool.query(
        'INSERT INTO kios_admin_users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)',
        [username, hash, 'ผู้ดูแลระบบ', 'admin']
      );
      logger.info(`[settings] default admin user created: "${username}" (เปลี่ยนรหัสผ่านได้ที่หน้า Admin)`);
    }

    await loadCache();
    ready = true;
    logger.info('[settings] initialized from DB');

    if (!refreshTimer) {
      refreshTimer = setInterval(async () => {
        try { if (ready) await loadCache(); } catch (_) { /* keep old cache */ }
      }, 30000);
      refreshTimer.unref?.();
    }
  } catch (err) {
    ready = false;
    if (err.code === 'ER_TABLEACCESS_DENIED_ERROR' || err.errno === 1142) {
      if (!createFailLogged) {
        createFailLogged = true;
        logger.error(`[settings] ผู้ใช้ฐานข้อมูล '${process.env.DB_USER}' ไม่มีสิทธิ์ CREATE TABLE — ให้ DBA รันสคริปต์ sql/init_admin_tables.sql ครั้งเดียว (ขณะนี้ระบบใช้ค่า env/ค่าเริ่มต้น และจะเชื่อมต่อใหม่อัตโนมัติเมื่อตารางพร้อม)`);
      }
    } else {
      logger.error(`[settings] DB not ready, using env/default values (${err.code || err.message}) — will retry in 15s`);
    }
    setTimeout(() => init(logger), 15000).unref?.();
  }
}

const DEFAULT_SLIDES_CONFIG = {
  enabled: true,
  autoplay: true,
  autoplay_timeout: 10000,
  loop: true,
  show_nav: true,
  slides: [
    { id: 'default_1', url: '/public/img/slide/slide_1.jpg', title: 'สไลด์ 1', active: true },
    { id: 'default_2', url: '/public/img/slide/slide_2.jpg', title: 'สไลด์ 2', active: true },
    { id: 'default_3', url: '/public/img/slide/slide_4.jpg', title: 'สไลด์ 3', active: true },
  ],
};

function sanitizeSlideUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  // อนุญาตเฉพาะ path ภายใน (/public/...) หรือ http(s)://
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function normalizeSlidesConfig(input) {
  if (!input || typeof input !== 'object') {
    return {
      ...DEFAULT_SLIDES_CONFIG,
      slides: DEFAULT_SLIDES_CONFIG.slides.map(s => ({ ...s })),
    };
  }
  const timeoutRaw = parseInt(input.autoplay_timeout, 10);
  const autoplay_timeout = Number.isNaN(timeoutRaw)
    ? DEFAULT_SLIDES_CONFIG.autoplay_timeout
    : Math.min(60000, Math.max(2000, timeoutRaw));
  const rawSlides = Array.isArray(input.slides) ? input.slides : DEFAULT_SLIDES_CONFIG.slides;
  const slides = [];
  for (let i = 0; i < rawSlides.length && slides.length < 30; i++) {
    const item = rawSlides[i];
    if (!item || typeof item !== 'object') continue;
    const url = sanitizeSlideUrl(item.url);
    if (!url) continue;
    slides.push({
      id: String(item.id || `slide_${i + 1}`).slice(0, 64),
      url,
      title: String(item.title || `สไลด์ ${slides.length + 1}`).trim().slice(0, 120),
      active: item.active !== false,
    });
  }
  return {
    enabled: input.enabled !== false,
    autoplay: input.autoplay !== false,
    autoplay_timeout,
    loop: input.loop !== false,
    show_nav: input.show_nav !== false,
    slides,
  };
}

/** Get parsed kiosk slides config (with safe fallback to default slides) */
function getSlidesConfig() {
  const raw = getStr('kiosk_slides');
  if (!raw) return normalizeSlidesConfig(null);
  try {
    return normalizeSlidesConfig(JSON.parse(raw));
  } catch (_) {
    return normalizeSlidesConfig(null);
  }
}

function parseServiceTimeInt(raw, fallbackInt) {
  const s = String(raw ?? '').trim();
  if (!s) return fallbackInt;
  if (s === '0' || s === '00:00' || s === '0:00' || s === '0000') return 0;
  const m = s.match(/^(\d{1,2})[:.](\d{2})$/);
  if (m) {
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return h * 100 + min;
  }
  const n = parseInt(s, 10);
  if (Number.isFinite(n) && n >= 0 && n <= 2359) return n;
  return fallbackInt;
}

function formatServiceTimeText(timeInt) {
  if (timeInt === 0) return '00:00';
  const s = String(timeInt).padStart(4, '0');
  return `${s.slice(0, 2)}:${s.slice(2, 4)}`;
}

/** Get centralized kiosk opening/closing time config */
function getKioskServiceTimeConfig() {
  const adminManaged = Boolean(get('kiosk_admin_service_time_enabled'));
  const openInt = parseServiceTimeInt(getStr('kiosk_service_open'), 630);
  const closeInt = parseServiceTimeInt(getStr('kiosk_service_close'), 2000);
  return {
    admin_managed: adminManaged,
    open: openInt,
    close: closeInt,
    open_text: openInt === 0 ? 'เปิด 24 ชม' : formatServiceTimeText(openInt),
    close_text: formatServiceTimeText(closeInt),
  };
}

function isReady() { return ready; }

module.exports = {
  CATALOG, GROUP_LABELS, DEFAULT_SLIDES_CONFIG,
  get, getStr, mophTokenUrl, minioOptions,
  getSlidesConfig, normalizeSlidesConfig, getKioskServiceTimeConfig,
  getAllForAdmin, groups, setMany,
  init, isReady, loadCache,
};
