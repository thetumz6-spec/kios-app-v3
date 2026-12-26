const { db_ } = require('./db_config');
const settings = require('./settings');
const { sendLineNotify } = require('./line_notify');

/** Format วินาที → "X วัน Y ชม." / "X ชม. Y นาที" / "Y นาที"
 *  คืน null ถ้า sec เป็น null/undefined/ติดลบ */
function humanDuration(sec) {
  if (sec === null || sec === undefined || sec < 0 || Number.isNaN(sec)) return null;
  // เพิ่มเงื่อนไข: ถ้ายังไม่ถึง 1 นาที ให้แสดงเป็นวินาที
  if (sec < 60) return `${sec} วินาที`;
  
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} วัน ${h} ชม.`;
  if (h > 0) return `${h} ชม. ${m} นาที`;
  return `${m} นาที`;
}

/** Upsert a heartbeat. All timing done with MySQL NOW() to avoid TZ mismatch. */
async function handleHeartbeat(body, ip, userAgent) {
  const name = String(body.kios_name || body.kiosname || '').trim().slice(0, 100) || 'UNKNOWN';
  const pool = db_.promise();

  let extra = null;
  if (body.extra && typeof body.extra === 'object') {
    extra = JSON.stringify(body.extra).slice(0, 2000);
  } else if (typeof body.extra === 'string') {
    extra = body.extra.slice(0, 2000);
  }

  await pool.query(
    `INSERT INTO kios_heartbeat
       (kios_name, ip, user_agent, page, screen, app_version, card_status, service_open, service_close, extra_json, active, first_seen, last_seen)
     VALUES (?,?,?,?,?,?,?,?,?,?, 1, NOW(), NOW())
     ON DUPLICATE KEY UPDATE
       ip = VALUES(ip), user_agent = VALUES(user_agent), page = VALUES(page), screen = VALUES(screen),
       app_version = VALUES(app_version), card_status = VALUES(card_status),
       service_open = VALUES(service_open), service_close = VALUES(service_close),
       extra_json = VALUES(extra_json), active = 1, last_seen = NOW()`,
    [
      name,
      ip ? String(ip).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
      body.page ? String(body.page).slice(0, 100) : null,
      body.screen ? String(body.screen).slice(0, 20) : null,
      body.version ? String(body.version).slice(0, 50) : null,
      body.card_status ? 1 : 0,
      body.service_open ? String(body.service_open).slice(0, 10) : null,
      body.service_close ? String(body.service_close).slice(0, 10) : null,
      extra,
    ]
  );
  return {
    ok: true,
    kios_name: name,
    kiosk_service_time: settings.getKioskServiceTimeConfig(),
  };
}

/** List all kiosks with computed online flag + seconds since last heartbeat
 *  + offline duration (จาก alert ที่ยังไม่ clear) และ
 *    online duration (จาก alert ล่าสุดที่ cleared_at, ถ้าไม่เคย offline ใช้ first_seen) */
async function listStatus() {
  const offlineSec = Number(settings.get('kiosk_offline_sec')) || 120;
  const pool = db_.promise();
  const [rows] = await pool.query(
    `SELECT k.kios_name, k.ip, k.page, k.screen, k.app_version, k.card_status,
            k.service_open, k.service_close, k.first_seen, k.last_seen,
            TIMESTAMPDIFF(SECOND, k.last_seen, NOW()) AS sec_since_seen,

            /* ระยะเวลา Offline ปัจจุบัน = NOW() − sent_at ของ alert ที่ยังไม่ clear */
            (SELECT TIMESTAMPDIFF(SECOND, a.sent_at, NOW())
               FROM kios_alerts a
              WHERE a.kios_name = k.kios_name
                AND a.type = 'kiosk_offline'
                AND a.cleared = 0
              ORDER BY a.id DESC LIMIT 1) AS offline_sec,

            /* ระยะเวลา Online ปัจจุบัน = NOW() − cleared_at ของ alert ล่าสุดที่ clear แล้ว
               ถ้าไม่เคยมี alert (ยังไม่เคย offline) ให้ใช้ NOW() − first_seen */
            COALESCE(
              (SELECT TIMESTAMPDIFF(SECOND, a.cleared_at, NOW())
                 FROM kios_alerts a
                WHERE a.kios_name = k.kios_name
                  AND a.type = 'kiosk_offline'
                  AND a.cleared = 1
                ORDER BY a.id DESC LIMIT 1),
              TIMESTAMPDIFF(SECOND, k.first_seen, NOW())
            ) AS online_sec

     FROM kios_heartbeat k
     WHERE k.active = 1
     ORDER BY k.last_seen DESC`
  );
  const now = Date.now();
  return rows.map(r => ({
    ...r,
    online: r.sec_since_seen !== null && r.sec_since_seen <= offlineSec,
    online_ms_horizon: offlineSec * 1000,
    _ts: now,
    offline_duration: humanDuration(r.offline_sec),
    online_duration:  humanDuration(r.online_sec),
  }));
}

/** Background job: transition alerts + LINE Notify. Idempotent per episode. */
async function checkOffline() {
  if (!settings.isReady()) return; // ตาราง kios_* ยังไม่ถูกสร้าง (รอ DBA รัน sql/init_admin_tables.sql)
  const offlineSec = Number(settings.get('kiosk_offline_sec')) || 120;
  const pool = db_.promise();

  const [offline] = await pool.query(
    `SELECT kios_name, sec_since_seen FROM (
       SELECT kios_name, TIMESTAMPDIFF(SECOND, last_seen, NOW()) AS sec_since_seen
       FROM kios_heartbeat WHERE active = 1
     ) t WHERE sec_since_seen > ?`,
    [offlineSec]
  );

  for (const row of offline) {
    const alertKey = `kiosk_offline:${row.kios_name}`;
    const [existing] = await pool.query('SELECT id FROM kios_alerts WHERE alert_key = ? AND cleared = 0 LIMIT 1', [alertKey]);
    if (existing.length > 0) continue; // already alerted for this episode

    const minutes = Math.floor(row.sec_since_seen / 60);
    const message = `⚠️ ตู้ KIOS "${row.kios_name}" Offline แล้ว (ไม่มีสัญญาณ ${minutes} นาที) กรุณาตรวจสอบอุปกรณ์`;
    await pool.query(
      'INSERT IGNORE INTO kios_alerts (alert_key, kios_name, type, message) VALUES (?,?,?,?)',
      [alertKey, row.kios_name, 'kiosk_offline', message]
    );

    if (settings.get('line_notify_enabled') && settings.get('line_notify_kiosk_offline')) {
      const res = await sendLineNotify(message);
      if (!res.sent) console.error('[kios_status] LINE Notify failed:', res.error || res.reason);
    }
    console.warn(`[kios_status] OFFLINE: ${row.kios_name} (${row.sec_since_seen}s)`);
  }

  // Back online → clear alert episode (UPDATE แทน DELETE เพื่อไม่ต้องใช้สิทธิ์ DELETE)
  const [online] = await pool.query(
    `SELECT kios_name FROM (
       SELECT kios_name, TIMESTAMPDIFF(SECOND, last_seen, NOW()) AS s FROM kios_heartbeat WHERE active = 1
     ) t WHERE s <= ?`,
    [offlineSec]
  );
  for (const row of online) {
    const alertKey = `kiosk_offline:${row.kios_name}`;
    const [existing] = await pool.query('SELECT id FROM kios_alerts WHERE alert_key = ? AND cleared = 0 LIMIT 1', [alertKey]);
    if (existing.length === 0) continue;
    
    // เพิ่ม cleared_at = NOW() เพื่อเก็บเวลาที่กลับมา Online
    await pool.query('UPDATE kios_alerts SET cleared = 1, cleared_at = NOW() WHERE alert_key = ?', [alertKey]);
    
    if (settings.get('line_notify_enabled') && settings.get('line_notify_kiosk_offline')) {
      await sendLineNotify(`✅ ตู้ KIOS "${row.kios_name}" กลับมา Online แล้ว`);
    }
    console.log(`[kios_status] ONLINE again: ${row.kios_name}`);
  }
}

/** Recent alerts for the admin dashboard */
async function recentAlerts(limit = 20) {
  const pool = db_.promise();
  const [rows] = await pool.query(
    `SELECT kios_name, type, message, sent_at, cleared_at, cleared,
            TIMESTAMPDIFF(SECOND, COALESCE(cleared_at, sent_at), NOW()) AS elapsed_sec
     FROM kios_alerts
     ORDER BY id DESC
     LIMIT ?`,
    [Number(limit) || 20]
  );
  return rows.map(r => ({
    ...r,
    elapsed_human: r.cleared
      ? `กลับ Online แล้ว ${humanDuration(r.elapsed_sec) || 'เมื่อสักครู่'} ที่แล้ว`
      : `Offline มาแล้ว ${humanDuration(r.elapsed_sec) || 'เมื่อสักครู่'}`,
  }));
}

module.exports = { handleHeartbeat, listStatus, checkOffline, recentAlerts };