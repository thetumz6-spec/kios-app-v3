const { db_, db2_ } = require('./db_config');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Minio = require('minio');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const settings = require('./settings');
const { listStatus, recentAlerts } = require('./kios_status');
const { sendLineNotify } = require('./line_notify');
const { queryDashboardStats } = require('./dashboard');
const { getSavedLayout, defaultPreset, renderTicketPdf, sampleBody, layoutKey } = require('./ticket_renderer');
const { registerAutoVisitAdminRoutes } = require('./auto_visit_admin_api');
const { registerServiceReportRoutes } = require('./service_report_api');

const JWT_SECRET = process.env.JWT_SECRET || 'kios-dev-secret-change-me';
if (!process.env.JWT_SECRET) {
  console.warn('[admin] JWT_SECRET not set in env — using development secret. ตั้งค่า JWT_SECRET ใน .env เพื่อความปลอดภัย');
}

/*=========================== Auth helpers ===========================*/
function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '8h' });
}

async function authMiddleware(request, reply) {
  const header = request.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return reply.status(401).send({ error: 'ต้องเข้าสู่ระบบก่อน (missing token)' });
  try {
    request.admin = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return reply.status(401).send({ error: 'Session หมดอายุ กรุณาเข้าสู่ระบบใหม่' });
  }
  // ensure user still active
  const [rows] = await db_.promise().query('SELECT id, active FROM kios_admin_users WHERE id = ? LIMIT 1', [request.admin.id]);
  if (rows.length === 0 || !rows[0].active) return reply.status(401).send({ error: 'บัญชีผู้ใช้ถูกปิดใช้งาน' });
}

async function requireAdmin(request, reply) {
  if (request.admin?.role !== 'admin') return reply.status(403).send({ error: 'ต้องเป็นผู้ดูแลระบบ (admin) เท่านั้น' });
}

/*=========================== Table CRUD (Tabulator backend) ===========================*/

// whitelist — only these tables can be managed from the admin UI
const MANAGED_TABLES = {
  kios_pttype_map:      { label: 'แผนที่สิทธิ์ สปสช. (kios_pttype_map)', db: 'db_' },
  kios_pttype_map_cln:  { label: 'สิทธิ์↔คลินิก (kios_pttype_map_cln)', db: 'db_' },
  kios_queue_group:     { label: 'คิวรวมคลินิก (kios_queue_group)', db: 'db_' },
};

const IDENT = /^[A-Za-z0-9_]+$/;

async function tableMeta(table) {
  const pool = db_.promise();
  const [cols] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
  const [idx] = await pool.query(`SHOW INDEX FROM \`${table}\``);
  let pk = cols.find(c => c.Key === 'PRI')?.Field || null;
  if (!pk) {
    const firstAuto = cols.find(c => c.Extra && c.Extra.includes('auto_increment'));
    if (firstAuto) pk = firstAuto.Field;
  }
  if (!pk) {
    // composite/unusual PK from index info
    const pkCols = idx.filter(i => i.Key_name === 'PRIMARY');
    if (pkCols.length === 1) pk = pkCols[0].Column_name;
  }
  return { columns: cols, pk, searchable: cols.filter(c => ['varchar', 'char', 'text', 'longtext', 'mediumtext'].includes((c.Type || '').toLowerCase().split('(')[0])).map(c => c.Field) };
}

function sanitizeRowAgainstColumns(row, columns) {
  const allowed = new Set(columns.map(c => c.Field));
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    if (k.startsWith('_')) continue;      // tabulator internals
    if (allowed.has(k)) out[k] = v === '' && isTextColumn(k, columns) ? '' : v;
  }
  return out;
}
function isTextColumn(name, columns) {
  const c = columns.find(c => c.Field === name);
  return c && /char|text/i.test(c.Type);
}

/*=========================== Route registration ===========================*/

// ---- hcode login helpers ----
// อ่าน hcode ของโรงพยาบาลจากตาราง setup (ค่าเดียวกับ PIN ตั้งค่าหน้าตู้)
// หากอ่านไม่ได้ (เช่น DB ขัดข้อง) ใช้ค่า fallback จาก settings (moph_hospital_code)
async function getHospHcode() {
  try {
    const [rows] = await db_.promise().query('SELECT hcode FROM setup LIMIT 1');
    if (rows.length && rows[0].hcode) return String(rows[0].hcode).trim();
  } catch (e) { /* fall through */ }
  return settings.getStr('moph_hospital_code');
}

// ยืนยัน hcode ก่อนการลบ (ส่งมาทาง body.confirm_hcode หรือ query ?confirm_hcode=)
// คืน true เมื่อผ่าน, false เมื่อตอบ error ไปแล้ว
async function requireHcodeConfirm(request, reply) {
  const provided = (request.body && request.body.confirm_hcode) || request.query.confirm_hcode;
  const expected = await getHospHcode();
  if (!provided || String(provided).trim() !== expected) {
    reply.status(400).send({ error: 'hcode ไม่ถูกต้อง — การลบต้องได้รับการยืนยันด้วย hcode ของโรงพยาบาล' });
    return false;
  }
  return true;
}

// กัน brute force hcode: ผิดเกิน 5 ครั้งใน 5 นาที ต่อ IP → ล็อกชั่วคราว
const loginAttempts = new Map();
function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (rec && rec.until > now) {
    return { locked: true, retryInSec: Math.ceil((rec.until - now) / 1000) };
  }
  return { locked: false };
}
function recordLoginFailure(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) { rec.until = now + 5 * 60 * 1000; rec.count = 0; }
  loginAttempts.set(ip, rec);
}

async function registerAdminRoutes(app) {
  /*--------------- Auth ---------------*/
  app.post('/admin/api/login', async (request, reply) => {
    const { username, password, hcode } = request.body || {};
    const pool = db_.promise();

    // rate limit ต่อ IP
    const rl = checkLoginRateLimit(request.ip);
    if (rl.locked) return reply.status(429).send({ error: `พยายามเข้าสู่ระบบมากเกินไป กรุณารออีก ${rl.retryInSec} วินาที` });

    let user = null;

    try {
      if (hcode !== undefined && hcode !== null && String(hcode).trim() !== '') {
        // ---- โหมด hcode: ตรวจกับ hcode ของโรงพยาบาล (ตาราง setup) ----
        const expected = await getHospHcode();
        if (String(hcode).trim() !== expected) {
          recordLoginFailure(request.ip);
          return reply.status(401).send({ error: 'hcode ไม่ถูกต้อง' });
        }
        // ใช้บัญชีผู้ดูแล (role=admin) ตัวแรกเป็นตัวตนของ session
        const [rows] = await pool.query("SELECT * FROM kios_admin_users WHERE active = 1 AND role = 'admin' ORDER BY id LIMIT 1");
        user = rows[0];
        if (!user) {
          // ยังไม่มีบัญชี admin เลย → สร้างจาก env (กรณี DBA ลบผู้ใช้ทิ้ง)
          const uname = process.env.ADMIN_USERNAME || 'admin';
          const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD || 'admin123', 10);
          const [r] = await pool.query(
            'INSERT INTO kios_admin_users (username, password_hash, display_name, role) VALUES (?,?,?,?)',
            [uname, hash, 'ผู้ดูแลระบบ', 'admin']
          );
          const [created] = await pool.query('SELECT * FROM kios_admin_users WHERE id = ?', [r.insertId]);
          user = created[0];
        }
      } else if (username && password) {
        // ---- โหมดบัญชีผู้ใช้ (สำรอง/สำหรับบัญชีส่วนตัว) ----
        const [rows] = await pool.query('SELECT * FROM kios_admin_users WHERE username = ? AND active = 1 LIMIT 1', [username]);
        user = rows[0];
        if (!user || !bcrypt.compareSync(password, user.password_hash)) {
          recordLoginFailure(request.ip);
          return reply.status(401).send({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
        }
      } else {
        return reply.status(400).send({ error: 'กรอก hcode ของโรงพยาบาล' });
      }
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') {
        return reply.status(503).send({ error: 'ยังไม่ได้สร้างตารางระบบ Admin — ให้ DBA รันสคริปต์ sql/init_admin_tables.sql ก่อน' });
      }
      throw e;
    }

    loginAttempts.delete(request.ip);
    await pool.query('UPDATE kios_admin_users SET last_login = NOW() WHERE id = ?', [user.id]);
    return { token: signToken(user), user: { id: user.id, username: user.username, display_name: user.display_name, role: user.role } };
  });

  app.get('/admin/api/me', { preHandler: authMiddleware }, async (request) => {
    const [rows] = await db_.promise().query('SELECT id, username, display_name, role, last_login FROM kios_admin_users WHERE id = ?', [request.admin.id]);
    return {
      user: rows[0],
      ui_theme: settings.getStr('admin_ui_theme') || 'default',
      hosp_name: settings.getStr('hosp_name') || '',
    };
  });

  app.post('/admin/api/change_password', { preHandler: authMiddleware }, async (request, reply) => {
    const { old_password, new_password } = request.body || {};
    if (!new_password || String(new_password).length < 6) return reply.status(400).send({ error: 'รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัวอักษร' });
    const [rows] = await db_.promise().query('SELECT password_hash FROM kios_admin_users WHERE id = ?', [request.admin.id]);
    if (!rows[0] || !bcrypt.compareSync(old_password || '', rows[0].password_hash)) {
      return reply.status(400).send({ error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' });
    }
    await db_.promise().query('UPDATE kios_admin_users SET password_hash = ? WHERE id = ?', [bcrypt.hashSync(new_password, 10), request.admin.id]);
    return { ok: true };
  });

  /*--------------- Users (admin only) ---------------*/
  app.get('/admin/api/users', { preHandler: [authMiddleware, requireAdmin] }, async () => {
    const [rows] = await db_.promise().query('SELECT id, username, display_name, role, active, last_login, created_at FROM kios_admin_users ORDER BY id');
    return { rows };
  });

  app.post('/admin/api/users', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const { username, password, display_name, role } = request.body || {};
    if (!username || !password) return reply.status(400).send({ error: 'กรอกชื่อผู้ใช้และรหัสผ่าน' });
    if (String(password).length < 6) return reply.status(400).send({ error: 'รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร' });
    try {
      const [r] = await db_.promise().query(
        'INSERT INTO kios_admin_users (username, password_hash, display_name, role) VALUES (?,?,?,?)',
        [username, bcrypt.hashSync(password, 10), display_name || username, role === 'viewer' ? 'viewer' : 'admin']
      );
      return { ok: true, id: r.insertId };
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return reply.status(400).send({ error: 'มีชื่อผู้ใช้นี้แล้ว' });
      throw e;
    }
  });

  app.put('/admin/api/users/:id', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id, 10);
    const { display_name, role, active, password } = request.body || {};
    const sets = [];
    const vals = [];
    if (display_name !== undefined) { sets.push('display_name = ?'); vals.push(display_name); }
    if (role !== undefined) { sets.push('role = ?'); vals.push(role === 'viewer' ? 'viewer' : 'admin'); }
    if (active !== undefined) { sets.push('active = ?'); vals.push(active ? 1 : 0); }
    if (password) {
      if (String(password).length < 6) return reply.status(400).send({ error: 'รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร' });
      sets.push('password_hash = ?'); vals.push(bcrypt.hashSync(password, 10));
    }
    if (sets.length === 0) return reply.status(400).send({ error: 'ไม่มีข้อมูลที่ต้องแก้ไข' });
    if (id === request.admin.id && active === 0) return reply.status(400).send({ error: 'ไม่สามารถปิดใช้งานตัวเองได้' });
    vals.push(id);
    await db_.promise().query(`UPDATE kios_admin_users SET ${sets.join(', ')} WHERE id = ?`, vals);
    return { ok: true };
  });

  app.delete('/admin/api/users/:id', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id, 10);
    if (id === request.admin.id) return reply.status(400).send({ error: 'ไม่สามารถลบบัญชีตัวเองได้' });
    if (!(await requireHcodeConfirm(request, reply))) return;
    // soft-delete เพื่อไม่ต้องใช้สิทธิ์ DELETE ของฐานข้อมูล
    await db_.promise().query('UPDATE kios_admin_users SET active = 0 WHERE id = ?', [id]);
    return { ok: true };
  });

  /*--------------- Settings ---------------*/
  app.get('/admin/api/settings', { preHandler: authMiddleware }, async (request) => {
    const includeSecrets = request.query.secrets === '1';
    return { settings: settings.getAllForAdmin(includeSecrets), groups: settings.groups(), db_ready: settings.isReady() };
  });

  app.put('/admin/api/settings', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const obj = request.body || {};
    // "__DEFAULT__"/"__SET__" markers mean "keep current, don't change";
    // "__RESET__" restores the env-seeded default value.
    for (const k of Object.keys(obj)) {
      if (obj[k] === '__DEFAULT__' || obj[k] === '__SET__') delete obj[k];
    }
    if (Object.keys(obj).length === 0) return { ok: true, updated: 0 };
    await settings.setMany(obj, true);
    return { ok: true, updated: Object.keys(obj).length };
  });

  app.post('/admin/api/settings/test_line', { preHandler: [authMiddleware, requireAdmin] }, async (request) => {
    // Optional override so the admin can test a token before saving it
    if (request.body?.token) {
      try {
        const resp = await axios.post(
          'https://notify-api.line.me/api/notify',
          new URLSearchParams({ message: request.body?.message || 'ทดสอบการแจ้งเตือนจากหน้า Admin (KIOS)' }).toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${request.body.token}` }, timeout: 10000 }
        );
        return { sent: true, status: resp.status };
      } catch (err) {
        return { sent: false, error: err.response?.status === 401 ? 'Token ไม่ถูกต้อง' : err.message };
      }
    }
    return sendLineNotify(request.body?.message || 'ทดสอบการแจ้งเตือนจากหน้า Admin (KIOS)');
  });

  app.post('/admin/api/settings/test_minio', { preHandler: [authMiddleware, requireAdmin] }, async (request) => {
    const opts = request.body && request.body.endpoint ? {
      endPoint: String(request.body.endpoint).trim(),
      port: parseInt(request.body.port, 10) || 9000,
      useSSL: !!request.body.use_ssl,
      accessKey: String(request.body.access_key || ''),
      secretKey: String(request.body.secret_key || ''),
    } : settings.minioOptions();
    try {
      const client = new Minio.Client(opts);
      const bucket = (request.body && request.body.bucket) || settings.getStr('minio_bucket');
      const exists = await client.bucketExists(bucket);
      return { ok: true, bucket, exists };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  /*--------------- Ticket designer (ออกแบบบัตรคิว) ---------------*/
  const TICKET_TYPES = ['queue', 'queue30', 'hislot'];
  const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'img', 'uploads');

  app.get('/admin/api/ticket_layout', { preHandler: authMiddleware }, async (request) => {
    const type = TICKET_TYPES.includes(request.query.type) ? request.query.type : 'queue';
    // ?default=1 → คืน preset แบบปัจจุบันเสมอ (ใช้กับปุ่มรีเซ็ต)
    if (request.query.default === '1') return { type, layout: defaultPreset(type), is_saved: false };
    let saved = null;
    const raw = settings.getStr(layoutKey(type));
    if (raw) { try { saved = JSON.parse(raw); } catch (e) { saved = null; } }
    // กรณี layout เดิมที่บันทึกไว้ก่อนมีฟีเจอร์ {queueDisplay} ให้แยก element {queueDisplay} ออกมาเป็นชิ้นอิสระให้อัตโนมัติ (ถ้าผู้ใช้ยังไม่เคยลบออกเอง)
    if (saved && Array.isArray(saved.elements) && !saved.queueDisplayManaged) {
      const hasQD = saved.elements.some(el => el && el.type === 'text' && String(el.content || '').includes('{queueDisplay}'));
      if (!hasQD) {
        const anchor = saved.elements.find(el => el && el.type === 'text' && (String(el.content || '').includes('{queueNumber}') || String(el.content || '').includes('{slot_time}')));
        const isHislot = type === 'hislot';
        const subFontSize = isHislot ? 44 : (Number(settings.get('queue_display_font_size')) || 56);
        const anchorFont = anchor ? (Number(anchor.fontSize) || (isHislot ? 78 : 150)) : (isHislot ? 78 : 150);
        const subY = anchor ? Math.round((Number(anchor.y) || 0) + anchorFont * 1.15) : (isHislot ? 506 : 510);
        saved.elements.push({
          type: 'text',
          x: anchor ? (Number(anchor.x) || 0) : (isHislot ? 50 : 110),
          y: subY,
          width: anchor ? (Number(anchor.width) || 650) : (isHislot ? 742 : 650),
          fontSize: subFontSize,
          align: (anchor && anchor.align) || 'center',
          color: (anchor && anchor.color) || 'black',
          content: '{queueDisplay}',
        });
      }
    }
    return { type, layout: saved || defaultPreset(type), is_saved: !!saved };
  });

  app.put('/admin/api/ticket_layout', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const { type, layout } = request.body || {};
    if (!TICKET_TYPES.includes(type)) return reply.status(400).send({ error: 'type ต้องเป็น queue, queue30 หรือ hislot' });
    if (!layout || !Array.isArray(layout.elements)) return reply.status(400).send({ error: 'layout ไม่ถูกต้อง (ต้องมี elements เป็น array)' });
    const json = JSON.stringify({ enabled: !!layout.enabled, page: layout.page, elements: layout.elements, queueDisplayManaged: true });
    if (json.length > 55000) return reply.status(400).send({ error: 'layout ใหญ่เกินที่เก็บได้ — ลองลบ element ที่ไม่ใช้' });
    await settings.setMany({ [layoutKey(type)]: json }, true);
    return { ok: true, enabled: !!layout.enabled, elements: layout.elements.length };
  });

  app.post('/admin/api/ticket_logo', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const file = await request.file();
    if (!file) return reply.status(400).send({ error: 'ไม่พบไฟล์ (ต้องส่งแบบ multipart/form-data)' });
    if (!/image\/(png|jpe?g)/.test(file.mimetype)) return reply.status(400).send({ error: 'รองรับเฉพาะไฟล์ PNG/JPG' });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const ext = file.mimetype.includes('png') ? 'png' : 'jpg';
    const name = `ticket_logo_${Date.now()}.${ext}`;
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(path.join(UPLOAD_DIR, name));
      file.file.pipe(ws).on('finish', resolve).on('error', reject);
    });
    return { ok: true, src: `public/img/uploads/${name}`, url: `/public/img/uploads/${name}` };
  });

  app.post('/admin/api/kiosk_logo', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const file = await request.file();
    if (!file) return reply.status(400).send({ error: 'ไม่พบไฟล์ (ต้องส่งแบบ multipart/form-data)' });
    if (!/^image\/(png|jpe?g)$/.test(file.mimetype)) return reply.status(400).send({ error: 'รองรับเฉพาะไฟล์ PNG/JPG' });

    const logoDir = path.join(__dirname, '..', 'public', 'img', 'uploads');
    fs.mkdirSync(logoDir, { recursive: true });
    const ext = file.mimetype.includes('png') ? 'png' : 'jpg';
    const name = `kiosk_logo_${Date.now()}.${ext}`;
    const target = path.join(logoDir, name);
    let bytes = 0;
    const ws = fs.createWriteStream(target);
    try {
      for await (const chunk of file.file) {
        bytes += chunk.length;
        if (bytes > 5 * 1024 * 1024) {
          file.file.destroy();
          ws.destroy();
          fs.rmSync(target, { force: true });
          return reply.status(400).send({ error: 'ไฟล์โลโก้ต้องมีขนาดไม่เกิน 5 MB' });
        }
        if (!ws.write(chunk)) await new Promise(resolve => ws.once('drain', resolve));
      }
      await new Promise((resolve, reject) => ws.end(err => err ? reject(err) : resolve()));
      const url = `/public/img/uploads/${name}`;
      await settings.setMany({ kiosk_logo_url: url }, true);
      return { ok: true, url };
    } catch (err) {
      ws.destroy();
      fs.rmSync(target, { force: true });
      return reply.status(500).send({ error: 'บันทึกโลโก้ไม่สำเร็จ: ' + err.message });
    }
  });

  /*--------------- Kiosk Slides (จัดการรูปสไลด์หน้าตู้ KIOS) ---------------*/
  const SLIDE_UPLOAD_DIR = path.join(__dirname, '..', 'public', 'img', 'uploads', 'slides');
  const SLIDE_BUILTIN_DIR = path.join(__dirname, '..', 'public', 'img', 'slide');

  function listBuiltinSlideFiles() {
    try {
      if (!fs.existsSync(SLIDE_BUILTIN_DIR)) return [];
      return fs.readdirSync(SLIDE_BUILTIN_DIR)
        .filter(f => /\.(png|jpe?g|webp|gif)$/i.test(f))
        .sort()
        .map(f => ({ name: f, url: `/public/img/slide/${f}` }));
    } catch (_) {
      return [];
    }
  }

  app.get('/admin/api/slides', { preHandler: authMiddleware }, async () => {
    return {
      config: settings.getSlidesConfig(),
      defaults: settings.DEFAULT_SLIDES_CONFIG,
      builtin_files: listBuiltinSlideFiles(),
    };
  });

  app.put('/admin/api/slides', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const body = request.body || {};
    if (body.reset === true) {
      const def = settings.normalizeSlidesConfig(null);
      await settings.setMany({ kiosk_slides: JSON.stringify(def) }, true);
      return { ok: true, config: def };
    }
    const normalized = settings.normalizeSlidesConfig(body);
    const json = JSON.stringify(normalized);
    if (json.length > 55000) {
      return reply.status(400).send({ error: 'ข้อมูลรายการสไลด์ใหญ่เกินที่เก็บได้ (สูงสุด 30 รูป)' });
    }
    await settings.setMany({ kiosk_slides: json }, true);
    return { ok: true, config: normalized };
  });

  app.post('/admin/api/slides/upload', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const file = await request.file();
    if (!file) return reply.status(400).send({ error: 'ไม่พบไฟล์ (ต้องส่งแบบ multipart/form-data)' });
    const mimeMatch = /^image\/(png|jpe?g|webp|gif)$/i.exec(file.mimetype || '');
    if (!mimeMatch) return reply.status(400).send({ error: 'รองรับเฉพาะไฟล์รูปภาพ PNG, JPG, WebP หรือ GIF' });

    fs.mkdirSync(SLIDE_UPLOAD_DIR, { recursive: true });
    const extMap = { png: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp', gif: 'gif' };
    const ext = extMap[mimeMatch[1].toLowerCase()] || 'jpg';
    const rand = Math.random().toString(36).slice(2, 8);
    const name = `slide_${Date.now()}_${rand}.${ext}`;
    const target = path.join(SLIDE_UPLOAD_DIR, name);
    let bytes = 0;
    const ws = fs.createWriteStream(target);
    try {
      for await (const chunk of file.file) {
        bytes += chunk.length;
        if (bytes > 10 * 1024 * 1024) {
          file.file.destroy();
          ws.destroy();
          fs.rmSync(target, { force: true });
          return reply.status(400).send({ error: 'ไฟล์รูปสไลด์ต้องมีขนาดไม่เกิน 10 MB' });
        }
        if (!ws.write(chunk)) await new Promise(resolve => ws.once('drain', resolve));
      }
      await new Promise((resolve, reject) => ws.end(err => err ? reject(err) : resolve()));
      return {
        ok: true,
        url: `/public/img/uploads/slides/${name}`,
        filename: file.filename || name,
        size: bytes,
      };
    } catch (err) {
      ws.destroy();
      fs.rmSync(target, { force: true });
      return reply.status(500).send({ error: 'อัปโหลดรูปสไลด์ไม่สำเร็จ: ' + err.message });
    }
  });

  app.delete('/admin/api/slides/file', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const url = String((request.body && request.body.url) || (request.query && request.query.url) || '').trim();
    const prefix = '/public/img/uploads/slides/';
    if (!url.startsWith(prefix)) {
      return { ok: true, deleted: false, reason: 'not_uploaded_slide' };
    }
    const base = path.basename(url.slice(prefix.length));
    if (!base || base !== url.slice(prefix.length)) {
      return reply.status(400).send({ error: 'ชื่อไฟล์ไม่ถูกต้อง' });
    }
    const target = path.join(SLIDE_UPLOAD_DIR, base);
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
      return { ok: true, deleted: true };
    } catch (err) {
      return reply.status(500).send({ error: 'ลบไฟล์ไม่สำเร็จ: ' + err.message });
    }
  });

  // พรีวิว PDF จริง (render ด้วย pdfkit เหมือนหน้างาน) — ส่ง layout มาได้เพื่อดูก่อนบันทึก
  app.post('/admin/api/ticket_preview', { preHandler: authMiddleware }, async (request, reply) => {
    const { type, layout } = request.body || {};
    const t = TICKET_TYPES.includes(type) ? type : 'queue';
    const useLayout = (layout && Array.isArray(layout.elements)) ? layout : (getSavedLayout(t) || { ...defaultPreset(t), enabled: true });
    try {
      const buffer = await renderTicketPdf(useLayout, sampleBody(t), { disableAutoQueueDisplay: true });
      reply.type('application/pdf').header('Content-Disposition', 'inline; filename=preview.pdf').send(buffer);
    } catch (err) {
      reply.status(500).send({ error: 'render ไม่สำเร็จ: ' + err.message });
    }
  });

  /*--------------- Dashboard ---------------*/
  app.get('/admin/api/dashboard', { preHandler: authMiddleware }, async () => {
    const [stats, kiosks, alerts] = await Promise.all([
      queryDashboardStats().catch(err => ({ error: err.message })),
      listStatus().catch(() => []),
      recentAlerts(10).catch(() => []),
    ]);
    const online = kiosks.filter(k => k.online).length;
    return {
      generated_at: new Date().toISOString(),
      today: stats,
      kiosks: { total: kiosks.length, online, offline: kiosks.length - online },
      kiosks_detail: kiosks,
      alerts,
      settings_ready: settings.isReady(),
    };
  });

  /*--------------- Kiosk status ---------------*/
  app.get('/admin/api/kios_status', { preHandler: authMiddleware }, async () => ({ rows: await listStatus() }));

  app.delete('/admin/api/kios_status/:name', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const name = String(request.params.name);
    if (!/^[\wก-๙\-. ]{1,100}$/u.test(name)) return reply.status(400).send({ error: 'ชื่อตู้ไม่ถูกต้อง' });
    if (!(await requireHcodeConfirm(request, reply))) return;
    // soft-delete (UPDATE) เพราะ kios_user ไม่มีสิทธิ์ DELETE — ตู้จะกลับมาเองถ้ายังส่ง heartbeat
    await db_.promise().query('UPDATE kios_heartbeat SET active = 0 WHERE kios_name = ?', [name]);
    return { ok: true };
  });

  /*--------------- Generic managed-table CRUD ---------------*/
  app.get('/admin/api/tables', { preHandler: authMiddleware }, async () => ({ tables: Object.entries(MANAGED_TABLES).map(([name, meta]) => ({ name, label: meta.label })) }));

  app.get('/admin/api/table/:table', { preHandler: authMiddleware }, async (request, reply) => {
    const table = request.params.table;
    if (!MANAGED_TABLES[table]) return reply.status(404).send({ error: 'ไม่อนุญาตให้จัดการตารางนี้' });
    const meta = await tableMeta(table);
    return {
      table, label: MANAGED_TABLES[table].label,
      columns: meta.columns.map(c => ({ field: c.Field, type: c.Type, null: c.Null, key: c.Key, default: c.Default, extra: c.Extra })),
      pk: meta.pk,
      note: meta.pk ? null : 'ตารางนี้ไม่มี Primary Key — การแก้ไข/ลบจะจับคู่ทุกคอลัมน์ (แนะนำเพิ่มคอลัมน์ id INT AUTO_INCREMENT PRIMARY KEY)',
    };
  });

  app.get('/admin/api/table/:table/rows', { preHandler: authMiddleware }, async (request, reply) => {
    const table = request.params.table;
    if (!MANAGED_TABLES[table]) return reply.status(404).send({ error: 'ไม่อนุญาตให้จัดการตารางนี้' });
    const meta = await tableMeta(table);
    const pool = db_.promise();

    const page = Math.max(1, parseInt(request.query.page, 10) || 1);
    const size = Math.min(200, Math.max(5, parseInt(request.query.size, 10) || 20));
    let where = ''; const params = [];

    const q = (request.query.q || '').trim();
    if (q && meta.searchable.length) {
      const like = meta.searchable.slice(0, 8).map(f => `\`${f}\` LIKE ?`).join(' OR ');
      where = `WHERE ${like}`;
      for (let i = 0; i < Math.min(8, meta.searchable.length); i++) params.push(`%${q}%`);
    }

    const sortRaw = request.query.sort || meta.pk;
    const dir = String(request.query.dir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    const sortCol = meta.columns.find(c => c.Field === sortRaw)?.Field || meta.pk || meta.columns[0].Field;

    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM \`${table}\` ${where}`, params);
    const [rows] = await pool.query(
      `SELECT * FROM \`${table}\` ${where} ORDER BY \`${sortCol}\` ${dir} LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size]
    );
    return { total, page, size, rows, pk: meta.pk, last_page: Math.max(1, Math.ceil(total / size)) };
  });

  app.post('/admin/api/table/:table/rows', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const table = request.params.table;
    if (!MANAGED_TABLES[table]) return reply.status(404).send({ error: 'ไม่อนุญาตให้จัดการตารางนี้' });
    const meta = await tableMeta(table);
    const row = sanitizeRowAgainstColumns(request.body, meta.columns);
    // never insert into auto-increment pk
    if (meta.pk) delete row[meta.pk];
    const keys = Object.keys(row);
    if (keys.length === 0) return reply.status(400).send({ error: 'ไม่มีข้อมูลที่จะบันทึก' });
    const [r] = await db_.promise().query(
      `INSERT INTO \`${table}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
      keys.map(k => row[k])
    );
    return { ok: true, insertId: r.insertId };
  });

  app.put('/admin/api/table/:table/rows/:id', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const table = request.params.table;
    if (!MANAGED_TABLES[table]) return reply.status(404).send({ error: 'ไม่อนุญาตให้จัดการตารางนี้' });
    const meta = await tableMeta(table);
    const row = sanitizeRowAgainstColumns(request.body, meta.columns);
    if (meta.pk) delete row[meta.pk];
    const keys = Object.keys(row);
    if (keys.length === 0) return reply.status(400).send({ error: 'ไม่มีข้อมูลที่จะแก้ไข' });
    const pool = db_.promise();

    if (meta.pk) {
      await pool.query(`UPDATE \`${table}\` SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE \`${meta.pk}\` = ?`, [...keys.map(k => row[k]), request.params.id]);
    } else {
      // no PK: match on the full original row (sent as request.body.__orig) to target exactly one row
      const orig = sanitizeRowAgainstColumns(request.body.__orig, meta.columns);
      const origKeys = Object.keys(orig).filter(k => orig[k] !== null && orig[k] !== undefined && orig[k] !== '');
      if (origKeys.length === 0) return reply.status(400).send({ error: 'ตารางไม่มี Primary Key และไม่พบข้อมูลต้นฉบับสำหรับจับคู่' });
      await pool.query(
        `UPDATE \`${table}\` SET ${keys.map(k => `\`${k}\` = ?`).join(', ')} WHERE ${origKeys.map(k => `\`${k}\` = ?`).join(' AND ')} LIMIT 1`,
        [...keys.map(k => row[k]), ...origKeys.map(k => orig[k])]
      );
    }
    return { ok: true };
  });

  app.delete('/admin/api/table/:table/rows/:id', { preHandler: [authMiddleware, requireAdmin] }, async (request, reply) => {
    const table = request.params.table;
    if (!MANAGED_TABLES[table]) return reply.status(404).send({ error: 'ไม่อนุญาตให้จัดการตารางนี้' });
    if (!(await requireHcodeConfirm(request, reply))) return;
    const meta = await tableMeta(table);
    const pool = db_.promise();
    try {
      if (meta.pk) {
        await pool.query(`DELETE FROM \`${table}\` WHERE \`${meta.pk}\` = ?`, [request.params.id]);
      } else {
        const rawOrig = (request.body && request.body.orig) || JSON.parse(request.query.orig || '{}');
        const orig = sanitizeRowAgainstColumns(rawOrig, meta.columns);
        const origKeys = Object.keys(orig).filter(k => orig[k] !== null && orig[k] !== undefined && orig[k] !== '');
        if (origKeys.length === 0) return reply.status(400).send({ error: 'ตารางไม่มี Primary Key และไม่พบข้อมูลต้นฉบับสำหรับจับคู่' });
        await pool.query(`DELETE FROM \`${table}\` WHERE ${origKeys.map(k => `\`${k}\` = ?`).join(' AND ')} LIMIT 1`, origKeys.map(k => orig[k]));
      }
    } catch (e) {
      if (e.code === 'ER_TABLEACCESS_DENIED_ERROR' || e.errno === 1142) {
        return reply.status(403).send({ error: `ผู้ใช้ฐานข้อมูล '${process.env.DB_USER}' ไม่มีสิทธิ์ DELETE — ให้ DBA รันคำสั่ง GRANT ที่ระบุใน sql/init_admin_tables.sql หรือใช้การแก้ไขแถวแทนการลบ` });
      }
      throw e;
    }
    return { ok: true };
  });

  /*--------------- Kiosk status (from the other DB) sanity ---------------*/
  app.get('/admin/api/db_health', { preHandler: authMiddleware }, async () => {
    const out = { db1: 'down', db2: 'down' };
    await Promise.all([
      db_.promise().query('SELECT 1 AS ok').then(() => { out.db1 = 'up'; }).catch(() => {}),
      db2_.promise().query('SELECT 1 AS ok').then(() => { out.db2 = 'up'; }).catch(() => {}),
    ]);
    return out;
  });

  /**
   * GET /admin/api/kios_status/usage
   * ดึงยอดลงทะเบียนย้อนหลัง 7 วัน แยกตามตู้ KIOS เพื่อนำไปทำกราฟเทียบความหนาแน่น
   */
  app.get('/admin/api/kios_status/usage', { preHandler: authMiddleware }, async (request, reply) => {
    try {
      const pool = db_.promise();
      const [kiosks] = await pool.query('SELECT DISTINCT kios_name FROM kios_heartbeat WHERE active = 1');
      
      if (kiosks.length === 0) return reply.send({ labels: [], dailyMax: [], kiosks: [] });

      // ดึงยอดลงทะเบียน 7 วันล่าสุด (เปลี่ยนชื่อตาราง kios_pttype และ regist_date ให้ตรงกับฐานข้อมูลจริง)
      const [logs] = await pool.query(`
        SELECT 
          IF(REPLACE(SUBSTRING_INDEX(cln, ':', -1), 'KIOS_', '') = '', 'UNKNOWN', REPLACE(SUBSTRING_INDEX(cln, ':', -1), 'KIOS_', '')) AS kios_name, 
          DATE(regist_date) AS log_date, 
          COUNT(*) AS count 
        FROM kios_pttype 
        WHERE regist_date >= CURDATE() - INTERVAL 6 DAY 
          AND cln LIKE '%KIOS%'
        GROUP BY kios_name, log_date
      `);

      const today = new Date();
      const labels = [];
      const dailyMax = {};
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(today.getDate() - i);
        const iso = d.toISOString().split('T')[0];
        labels.push(iso);
        dailyMax[iso] = 0; // กำหนดค่าเริ่มต้น
      }

      const usageByKiosk = {};
      kiosks.forEach(k => {
        usageByKiosk[k.kios_name] = {};
        labels.forEach(l => usageByKiosk[k.kios_name][l] = 0);
      });

      logs.forEach(log => {
        const dStr = String(log.log_date).substring(0, 10);
        if (usageByKiosk[log.kios_name]) {
          usageByKiosk[log.kios_name][dStr] = log.count;
          if (log.count > dailyMax[dStr]) dailyMax[dStr] = log.count; // หายอดสูงสุดของแต่ละวัน
        }
      });

      const result = {
        labels: labels.map(l => l.substring(5)), // แสดงเป็น MM-DD
        dailyMax: labels.map(l => dailyMax[l]),
        kiosks: kiosks.map(k => ({
          kios_name: k.kios_name,
          counts: labels.map(l => usageByKiosk[k.kios_name][l])
        }))
      };

      return reply.send(result);
    } catch (err) {
      console.error('Error fetching kios usage:', err);
      return reply.status(500).send({ error: 'เกิดข้อผิดพลาดในการดึงข้อมูลสถิติ' });
    }
  });

  /*=========================== Shared Queue Group (คิวรวมคลินิก) ===========================*/

  app.get('/admin/api/queue-groups', { preHandler: authMiddleware }, async (req, reply) => {
    try {
      const [rows] = await db_.promise().query(
        `SELECT id, cln, cln_name, group_code, group_name, queue_mode, queue_prefix, pad_length, active, updated_at
         FROM kios_queue_group
         WHERE active >= 0
         ORDER BY group_code ASC, cln ASC`
      );
      let running = [];
      try {
        const [runRows] = await db_.promise().query(
          `SELECT group_code, last_no, updated_at
           FROM kios_queue_running
           WHERE queue_date = CURDATE()`
        );
        running = runRows;
      } catch (e) { /* ignore if running table not created yet */ }

      let clinics = [];
      try {
        const [clnRows] = await db_.promise().query(
          `SELECT cln, namecln, dspname FROM cln ORDER BY id ASC`
        );
        clinics = clnRows;
      } catch (e) { /* ignore */ }

      return { rows, running, clinics };
    } catch (err) {
      if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) {
        return reply.status(400).send({ error: 'ยังไม่ได้สร้างตาราง kios_queue_group — กรุณารันไฟล์ sql/kios_queue_group.sql ก่อนครับ' });
      }
      console.error('GET /admin/api/queue-groups error:', err.message);
      return reply.status(500).send({ error: err.message });
    }
  });

  app.post('/admin/api/queue-groups', { preHandler: authMiddleware }, async (req, reply) => {
    const b = req.body || {};
    const cln = String(b.cln || '').trim();
    const cln_name = String(b.cln_name || '').trim();
    const group_code = String(b.group_code || '').trim();
    const group_name = String(b.group_name || '').trim();
    const queue_mode = String(b.queue_mode || 'q4u').trim().toLowerCase() === 'local' ? 'local' : 'q4u';
    const queue_prefix = String(b.queue_prefix || 'A').trim().slice(0, 10) || 'A';
    const pad_length = Math.min(6, Math.max(1, parseInt(b.pad_length, 10) || 3));
    const active = b.active === 0 || b.active === false || b.active === '0' ? 0 : 1;

    if (!cln || !group_code) {
      return reply.status(400).send({ error: 'กรุณาระบุรหัสคลินิก (cln) และรหัสกลุ่มคิวรวม (group_code)' });
    }
    try {
      // หากเคยถูก soft-delete (active = -1) ให้กู้คืนแถวเดิมแทนการ error ซ้ำ
      const [delRows] = await db_.promise().query(
        `SELECT id FROM kios_queue_group WHERE cln = ? AND active < 0 LIMIT 1`,
        [cln]
      );
      if (delRows.length > 0) {
        await db_.promise().query(
          `UPDATE kios_queue_group
           SET cln_name = ?, group_code = ?, group_name = ?, queue_mode = ?, queue_prefix = ?, pad_length = ?, active = ?
           WHERE id = ?`,
          [cln_name || null, group_code, group_name || null, queue_mode, queue_prefix, pad_length, active, delRows[0].id]
        );
        return { ok: true, id: delRows[0].id, restored: true };
      }

      const [r] = await db_.promise().query(
        `INSERT INTO kios_queue_group (cln, cln_name, group_code, group_name, queue_mode, queue_prefix, pad_length, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [cln, cln_name || null, group_code, group_name || null, queue_mode, queue_prefix, pad_length, active]
      );
      return { ok: true, id: r.insertId };
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY') {
        return reply.status(409).send({ error: `คลินิก ${cln} มีอยู่ในระบบคิวรวมแล้ว` });
      }
      return reply.status(500).send({ error: err.message });
    }
  });

  app.put('/admin/api/queue-groups/:id', { preHandler: authMiddleware }, async (req, reply) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return reply.status(400).send({ error: 'id ไม่ถูกต้อง' });
    const b = req.body || {};

    if (Object.keys(b).length === 1 && Object.prototype.hasOwnProperty.call(b, 'active')) {
      const active = b.active ? 1 : 0;
      await db_.promise().query(`UPDATE kios_queue_group SET active = ? WHERE id = ?`, [active, id]);
      return { ok: true };
    }

    const cln = String(b.cln || '').trim();
    const cln_name = String(b.cln_name || '').trim();
    const group_code = String(b.group_code || '').trim();
    const group_name = String(b.group_name || '').trim();
    const queue_mode = String(b.queue_mode || 'q4u').trim().toLowerCase() === 'local' ? 'local' : 'q4u';
    const queue_prefix = String(b.queue_prefix || 'A').trim().slice(0, 10) || 'A';
    const pad_length = Math.min(6, Math.max(1, parseInt(b.pad_length, 10) || 3));
    const active = b.active === 0 || b.active === false || b.active === '0' ? 0 : 1;

    if (!cln || !group_code) {
      return reply.status(400).send({ error: 'กรุณาระบุรหัสคลินิก (cln) และรหัสกลุ่มคิวรวม (group_code)' });
    }
    try {
      await db_.promise().query(
        `UPDATE kios_queue_group
         SET cln = ?, cln_name = ?, group_code = ?, group_name = ?, queue_mode = ?, queue_prefix = ?, pad_length = ?, active = ?
         WHERE id = ?`,
        [cln, cln_name || null, group_code, group_name || null, queue_mode, queue_prefix, pad_length, active, id]
      );
      return { ok: true };
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY') {
        return reply.status(409).send({ error: `คลินิก ${cln} ซ้ำกับรายการอื่น` });
      }
      return reply.status(500).send({ error: err.message });
    }
  });

  app.put('/admin/api/queue-groups/group/:groupCode/mode', { preHandler: authMiddleware }, async (req, reply) => {
    const groupCode = String(req.params.groupCode || '').trim();
    const b = req.body || {};
    const queue_mode = String(b.queue_mode || 'q4u').trim().toLowerCase() === 'local' ? 'local' : 'q4u';
    if (!groupCode) return reply.status(400).send({ error: 'group_code ไม่ถูกต้อง' });
    await db_.promise().query(
      `UPDATE kios_queue_group SET queue_mode = ? WHERE group_code = ?`,
      [queue_mode, groupCode]
    );
    return { ok: true, group_code: groupCode, queue_mode };
  });

  app.delete('/admin/api/queue-groups/:id', { preHandler: authMiddleware }, async (req, reply) => {
    if (!(await requireHcodeConfirm(req, reply))) return;
    const id = parseInt(req.params.id, 10);
    if (!id) return reply.status(400).send({ error: 'id ไม่ถูกต้อง' });
    try {
      await db_.promise().query(`DELETE FROM kios_queue_group WHERE id = ?`, [id]);
      return { ok: true };
    } catch (err) {
      if (err && (err.code === 'ER_TABLEACCESS_DENIED_ERROR' || err.errno === 1142)) {
        // kios_user ไม่มีสิทธิ์ DELETE → ใช้ soft-delete (active = -1) ผ่าน UPDATE แทน
        await db_.promise().query(`UPDATE kios_queue_group SET active = -1 WHERE id = ?`, [id]);
        return { ok: true, soft_deleted: true };
      }
      return reply.status(500).send({ error: err.message });
    }
  });

  app.post('/admin/api/queue-groups/reset-running', { preHandler: authMiddleware }, async (req, reply) => {
    if (!(await requireHcodeConfirm(req, reply))) return;
    const groupCode = String((req.body && req.body.group_code) || '').trim();
    if (!groupCode) return reply.status(400).send({ error: 'กรุณาระบุ group_code' });
    await db_.promise().query(
      `UPDATE kios_queue_running SET last_no = 0 WHERE queue_date = CURDATE() AND group_code = ?`,
      [groupCode]
    );
    return { ok: true };
  });

  // ระบบ Auto-Insert Visit Pattern ผูกกับคลินิก
  registerAutoVisitAdminRoutes(app, { authMiddleware, requireAdmin, requireHcodeConfirm });

  // รายงานการรับบริการ & วิเคราะห์ภาระงานหน้างาน (1/3/6 เดือน, แยกตู้, Pareto, Heatmap, เจ้าหน้าที่ลงทะเบียน)
  registerServiceReportRoutes(app, { authMiddleware, requireAdmin });

} // ปิดฟังก์ชัน registerAdminRoutes

module.exports = { registerAdminRoutes, authMiddleware };
