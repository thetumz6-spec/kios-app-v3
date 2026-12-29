/**
 * queue_display.js — จัดรูปแบบรหัสคิวเสริมสำหรับแสดงใต้เลขคิวเดิม (ขนาดเล็กลง)
 *
 * ตัวอย่าง: O1-S09-001 = รหัสคลินิก-ประเภทคิว-เลขลำดับคิว
 *   - รหัสคลินิก (clinic_code): แปลงจาก mapping (เช่น 10100=O1) หรือค่า default / prefix จากคิวเดิม
 *   - ประเภทคิว (queue_type):  แยกตาม Walk-in (W) / นัดปกติ (F) / นัดแบบ Slot (S{slot_hour} เช่น S09)
 *   - เลขลำดับคิว (queue_seq): แยกตัวเลขลำดับท้ายสุดจากคิวเดิมของ Q4U / hi7 แล้วเติม 0 ตามจำนวนหลัก
 */
const { db_ } = require('./db_config');
const settings = require('./settings');

/*=========================== Parsers & Helpers ===========================*/

function parseClinicMap(raw) {
  const map = {};
  if (!raw) return map;
  const lines = String(raw).split(/[\r\n,;]+/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([^=:]+?)\s*[=:]\s*(.+)$/);
    if (!m) continue;
    const k = m[1].trim();
    const v = m[2].trim();
    if (k && v) {
      map[k] = v;
      map[k.toUpperCase()] = v;
    }
  }
  return map;
}

function extractQueueSeq(queueNumber, padLen) {
  const raw = String(queueNumber || '').trim();
  const pad = Math.max(1, Math.min(8, parseInt(padLen, 10) || 3));
  if (!raw || raw === '-') return '';
  const m = raw.match(/(\d+)\s*$/);
  if (!m) return '';
  const numVal = parseInt(m[1], 10);
  if (!Number.isFinite(numVal)) return '';
  return String(numVal).padStart(pad, '0');
}

function extractQueuePrefix(queueNumber) {
  const raw = String(queueNumber || '').trim();
  if (!raw || raw === '-') return '';
  const dashIdx = raw.indexOf('-');
  if (dashIdx > 0) return raw.slice(0, dashIdx).trim();
  const m = raw.match(/^([A-Za-zก-๙]+)/);
  return m ? m[1].trim() : '';
}

function extractSlotHour(body) {
  const b = body || {};
  // ลองดึงจากเวลาคลินิกหลักใน slot ก่อน แล้วค่อย fallback ไปเวลาแรกของ slot
  const candidates = [
    b.slot_clinic_time,
    b.slot_time,
    b.earliest_time_str,
    b.slot_label,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const m = String(c).match(/(\d{1,2})[:.](\d{2})/);
    if (m) {
      const h = parseInt(m[1], 10);
      if (h >= 0 && h <= 23) return String(h).padStart(2, '0');
    }
  }
  const intTime = parseInt(b.earliest_time_int, 10);
  if (Number.isFinite(intTime) && intTime > 0 && intTime < 2400) {
    return String(Math.floor(intTime / 100)).padStart(2, '0');
  }
  return '';
}

function getConfig(override) {
  const o = override || {};
  return {
    enabled: o.enabled !== undefined ? Boolean(o.enabled) : Boolean(settings.get('queue_display_enabled')),
    template: o.template !== undefined ? String(o.template) : (settings.getStr('queue_display_template') || '{clinic_code}-{queue_type}-{queue_seq}'),
    prefixLabel: o.prefixLabel !== undefined ? String(o.prefixLabel) : settings.getStr('queue_display_prefix_label'),
    clinicMapRaw: o.clinicMapRaw !== undefined ? String(o.clinicMapRaw) : settings.getStr('queue_display_clinic_map'),
    clinicDefault: o.clinicDefault !== undefined ? String(o.clinicDefault).trim() : settings.getStr('queue_display_clinic_default').trim(),
    typeWalkin: o.typeWalkin !== undefined ? String(o.typeWalkin).trim() : (settings.getStr('queue_display_type_walkin').trim() || 'W'),
    typeFu: o.typeFu !== undefined ? String(o.typeFu).trim() : (settings.getStr('queue_display_type_fu').trim() || 'F'),
    typeSlot: o.typeSlot !== undefined ? String(o.typeSlot).trim() : (settings.getStr('queue_display_type_slot').trim() || 'S{slot_hour}'),
    seqPad: o.seqPad !== undefined ? Math.max(1, Math.min(8, parseInt(o.seqPad, 10) || 3)) : Math.max(1, Math.min(8, Number(settings.get('queue_display_seq_pad')) || 3)),
    fontSize: o.fontSize !== undefined ? Math.max(18, Math.min(120, parseInt(o.fontSize, 10) || 56)) : Math.max(18, Math.min(120, Number(settings.get('queue_display_font_size')) || 56)),
  };
}

/**
 * สร้างข้อความคิวเสริมแบบ synchronous จากข้อมูลที่มีใน body + config
 * คืน { enabled, text, code, fontSize, parts: { clinic_code, queue_type, queue_seq, slot_hour } }
 */
function formatQueueDisplay(body, configOverride) {
  const b = body || {};
  const cfg = getConfig(configOverride);

  if (!cfg.enabled) {
    return { enabled: false, text: '', code: '', fontSize: cfg.fontSize, parts: { clinic_code: '', queue_type: '', queue_seq: '', slot_hour: '' } };
  }

  const cln = String(b.cln || b.slot_cln || '').trim();
  const queueRaw = String(b.queueNumber || '').trim();
  const clinicMap = parseClinicMap(cfg.clinicMapRaw);

  // 1. รหัสคลินิก
  let clinicCode = clinicMap[cln] || clinicMap[cln.toUpperCase()] || '';
  if (!clinicCode && cfg.clinicDefault) clinicCode = cfg.clinicDefault;
  if (!clinicCode) clinicCode = extractQueuePrefix(queueRaw) || (cln ? cln.slice(0, 2).toUpperCase() : '');

  // 2. ประเภทคิว (Slot / นัดปกติ / Walk-in)
  const isSlot = Boolean(b.is_slot) || (Number(b.slot_id) > 0);
  const isFu = Boolean(b.is_fu) || Boolean(b.has_fu) || /\(มาตามนัด\)/.test(String(b.clnname || ''));
  const slotHour = isSlot ? extractSlotHour(b) : '';
  const slotNo = b.slot_no !== undefined && b.slot_no !== null ? String(b.slot_no).trim() : '';

  let queueType = '';
  if (isSlot) {
    queueType = cfg.typeSlot
      .replace(/\{slot_hour\}/g, slotHour)
      .replace(/\{slot_no\}/g, slotNo);
  } else if (isFu) {
    queueType = cfg.typeFu;
  } else {
    queueType = cfg.typeWalkin;
  }

  // 3. เลขลำดับคิว (แยกจากคิวเดิมของ Q4U / hi7)
  const queueSeq = extractQueueSeq(queueRaw, cfg.seqPad);

  // 4. ประกอบตาม template
  const vars = {
    clinic_code: clinicCode,
    queue_type: queueType,
    queue_seq: queueSeq,
    queue_raw: queueRaw,
    cln,
    slot_hour: slotHour,
    slot_no: slotNo,
  };

  let code = String(cfg.template || '{clinic_code}-{queue_type}-{queue_seq}')
    .replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m))
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim();

  if (!code) {
    return { enabled: true, text: '', code: '', fontSize: cfg.fontSize, parts: { clinic_code: clinicCode, queue_type: queueType, queue_seq: queueSeq, slot_hour: slotHour } };
  }

  const label = cfg.prefixLabel ? `${cfg.prefixLabel.trim()} ` : '';
  const text = `${label}${code}`.trim();

  return {
    enabled: true,
    text,
    code,
    fontSize: cfg.fontSize,
    parts: { clinic_code: clinicCode, queue_type: queueType, queue_seq: queueSeq, slot_hour: slotHour },
  };
}

/**
 * ตรวจสอบสถานะนัด (registerfu) และดึง cln/queueNumber เพิ่มจาก DB หากจำเป็น แล้วคืนข้อมูลเสริมสำหรับแปะเข้า body
 */
async function resolveQueueDisplay(body) {
  const b = { ...(body || {}) };
  if (!settings.get('queue_display_enabled')) {
    return {
      queueDisplay: '',
      queueDisplayCode: '',
      queueDisplayFontSize: Number(settings.get('queue_display_font_size')) || 56,
      queue_clinic_code: '',
      queue_type: '',
      queue_seq: '',
    };
  }

  const vn = String(b.vn || '').trim();
  const isSlot = Boolean(b.is_slot) || (Number(b.slot_id) > 0);

  if (vn && !isSlot && b.is_fu === undefined && b.has_fu === undefined) {
    try {
      const [rows] = await db_.promise().query('SELECT vn FROM hi.registerfu WHERE vn = ? LIMIT 1', [vn]);
      b.is_fu = rows.length > 0;
    } catch (_) {
      b.is_fu = false;
    }
  }

  // กรณีไม่ได้ส่ง queueNumber มา (เช่น /getpdf/hislot ตรงๆ) ลองดึงจาก visitqueueid
  if (vn && (!b.queueNumber || String(b.queueNumber).trim() === '' || String(b.queueNumber).trim() === '-')) {
    try {
      const [qRows] = await db_.promise().query('SELECT queue_number FROM hi.visitqueueid WHERE vn = ? LIMIT 1', [vn]);
      if (qRows.length > 0 && qRows[0].queue_number) {
        b.queueNumber = String(qRows[0].queue_number).trim();
      }
    } catch (_) { /* ignore */ }
  }

  const res = formatQueueDisplay(b);
  return {
    queueDisplay: res.text,
    queueDisplayCode: res.code,
    queueDisplayFontSize: res.fontSize,
    queue_clinic_code: res.parts.clinic_code,
    queue_type: res.parts.queue_type,
    queue_seq: res.parts.queue_seq,
  };
}

module.exports = {
  formatQueueDisplay,
  resolveQueueDisplay,
  parseClinicMap,
  extractQueueSeq,
  extractSlotHour,
};
