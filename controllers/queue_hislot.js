const PDFDocument = require('pdfkit-table');
const QRCode = require('qrcode');
const moment = require('moment-timezone');
const { db_ } = require('./db_config');
const settings = require('./settings');
const { formatQueueDisplay } = require('./queue_display');
const { getSavedLayout, renderTicketPdf, generateQrBuffer } = require('./ticket_renderer');

/*=========================== Helpers ===========================*/

function parseTimeToInt(timeStr) {
  if (!timeStr) return 0;
  const m = String(timeStr).match(/(\d{1,2})[:.](\d{2})/);
  if (!m) return 0;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return 0;
  return h * 100 + min;
}

function isValidFutime(futime) {
  const n = parseInt(futime, 10);
  if (!Number.isFinite(n) || n <= 0 || n >= 2400) return false;
  const h = Math.floor(n / 100);
  const m = n % 100;
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function formatFutime(futime) {
  const n = parseInt(futime, 10);
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = String(n).padStart(4, '0');
  return `${s.slice(0, 2)}:${s.slice(2, 4)} น.`;
}

function subtractMinutesFromFutime(futimeInt, minutes) {
  if (!isValidFutime(futimeInt)) return null;
  const n = parseInt(futimeInt, 10);
  const h = Math.floor(n / 100);
  const m = n % 100;
  const sub = Math.max(0, parseInt(minutes, 10) || 0);
  const totalMin = Math.max(0, h * 60 + m - sub);
  const newH = Math.floor(totalMin / 60);
  const newM = totalMin % 60;
  return {
    timeInt: newH * 100 + newM,
    formatted: `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')} น.`,
  };
}

function getRegisterBeforeMin() {
  const v = settings.get('hislot_register_before_min');
  return Number.isFinite(v) ? Math.max(0, v) : 30;
}

function stripEndTimeRange(text) {
  if (!text) return '';
  // แสดงเฉพาะเวลาแรก เช่น "9.00-10.00" -> "9.00", "09:00 - 10:00 น." -> "09:00 น."
  return String(text)
    .trim()
    .replace(/(\d{1,2}[:.]\d{2})(?:\s*น\.?)?\s*(?:[-–—~]|ถึง)\s*\d{1,2}[:.]\d{2}/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatSlotTime(slotSetup, futime) {
  if (slotSetup && slotSetup.slot_label && String(slotSetup.slot_label).trim()) {
    const label = stripEndTimeRange(slotSetup.slot_label);
    return /น\.\s*$/.test(label) ? label : `${label} น.`;
  }
  if (slotSetup && slotSetup.start_time) {
    const st = String(slotSetup.start_time).slice(0, 5);
    return `${st} น.`;
  }
  return formatFutime(futime);
}

function formatItemList(names, maxShow = 6) {
  const uniq = [...new Set(names.map(s => String(s || '').trim()).filter(Boolean))];
  if (uniq.length <= maxShow) return uniq.join(', ');
  return `${uniq.slice(0, maxShow).join(', ')} และอื่นๆ`;
}

function buildSlotSchedule(rows, primaryRow, activeCln, fallbackClinicName, registerBeforeMin = getRegisterBeforeMin()) {
  const labGroups = new Map();
  const xrayGroups = new Map();
  const otherClinicItems = [];
  const seenClinic = new Set();

  const primaryOappClnCode = primaryRow && primaryRow.oapp_cln_code ? String(primaryRow.oapp_cln_code) : null;
  const primaryId = primaryRow ? primaryRow.id : null;

  // เวลาของคลินิกหลักใน slot นี้
  const clinicSortTime = parseInt(primaryRow.futime_int, 10)
    || parseTimeToInt(primaryRow.start_time)
    || parseTimeToInt(primaryRow.slot_label)
    || (primaryRow.item_type === 'CLINIC' ? (parseInt(primaryRow.futime, 10) || 0) : 0)
    || 9999;
  const clinicSlotTimeStr = formatSlotTime(primaryRow, primaryRow.futime_int || primaryRow.futime);
  const clinicName = String(primaryRow.slot_clinic_name || fallbackClinicName || 'ตรวจคลินิก').trim();

  // เก็บเวลาที่เร็วที่สุดจากทุกรายการ (LAB / X-RAY / คลินิกหลัก / คลินิกอื่น) เพื่อแสดงเป็นรายการแรกบนบัตรและคำนวณเวลาเปิดลงทะเบียน
  const clinicDisplayLabel = [clinicSlotTimeStr, clinicName].filter(Boolean).join(' ').trim();
  let earliestSlotItem = {
    sortTime: clinicSortTime,
    kind: 'CLINIC',
    displayTime: clinicDisplayLabel || clinicSlotTimeStr,
  };

  for (const r of rows) {
    const t = parseInt(r.futime, 10) || 0;

    if (r.item_type === 'LAB') {
      if (!labGroups.has(t)) labGroups.set(t, []);
      labGroups.get(t).push(r.item_name || r.dscrptn || r.oapp_cln);
      if (isValidFutime(t) && t < earliestSlotItem.sortTime) {
        earliestSlotItem = {
          sortTime: t,
          kind: 'LAB',
          displayTime: `${formatFutime(t)} ตรวจแล๊ป`.trim(),
        };
      }
    } else if (r.item_type === 'XRAY') {
      if (!xrayGroups.has(t)) xrayGroups.set(t, []);
      xrayGroups.get(t).push(r.item_name || r.dscrptn || r.oapp_cln);
      if (isValidFutime(t) && t < earliestSlotItem.sortTime) {
        earliestSlotItem = {
          sortTime: t,
          kind: 'XRAY',
          displayTime: `${formatFutime(t)} X-RAY`.trim(),
        };
      }
    } else {
      // ข้ามรายการของคลินิกหลักที่กำลังพิมพ์บัตรอยู่ (จะไปเพิ่มตามลำดับเวลาด้านล่างหากมีรายการก่อนหน้า)
      if (primaryId && r.id === primaryId) continue;
      if (activeCln && (
        r.oapp_cln === activeCln ||
        (primaryOappClnCode && r.oapp_cln === primaryOappClnCode) ||
        (r.slot_cln && r.slot_cln === activeCln)
      )) {
        continue;
      }
      const name = String(r.item_name || r.dscrptn || r.oapp_cln || '').trim();
      if (!name) continue;
      const key = `${t}|${name}`;
      if (seenClinic.has(key)) continue;
      seenClinic.add(key);
      const timeStr = formatFutime(t);
      otherClinicItems.push({
        sortTime: t > 0 ? t : 9999,
        text: `- ${timeStr ? `${timeStr} ` : ''}${name}`,
      });
      if (isValidFutime(t) && t < earliestSlotItem.sortTime) {
        earliestSlotItem = {
          sortTime: t,
          kind: 'OTHER_CLINIC',
          displayTime: `${timeStr} ${name}`.trim(),
        };
      }
    }
  }

  // คำนวณเวลาเริ่มลงทะเบียนก่อนนัด (ใช้สำหรับตรวจสิทธิ์ช่วงเวลาเปิดลงทะเบียนที่ตู้ KIOS — ไม่แสดงแทนรายการแรกบนบัตร)
  const beforeMin = Number.isFinite(registerBeforeMin) ? Math.max(0, Math.floor(registerBeforeMin)) : 0;
  let registerSlotTime = '';
  let registerOpenTimeInt = isValidFutime(earliestSlotItem.sortTime) ? earliestSlotItem.sortTime : null;
  let registerOpenTimeStr = isValidFutime(earliestSlotItem.sortTime) ? formatFutime(earliestSlotItem.sortTime) : '';
  const firstSlotTime = earliestSlotItem.displayTime || clinicDisplayLabel || clinicSlotTimeStr;
  const firstSlotKind = earliestSlotItem.kind;

  if (beforeMin > 0 && isValidFutime(earliestSlotItem.sortTime)) {
    const reg = subtractMinutesFromFutime(earliestSlotItem.sortTime, beforeMin);
    if (reg) {
      registerSlotTime = `เริ่มลงทะเบียน ${reg.formatted}`;
      registerOpenTimeInt = reg.timeInt;
      registerOpenTimeStr = reg.formatted;
    }
  }

  const entries = [];

  for (const [t, names] of labGroups.entries()) {
    const timeStr = formatFutime(t);
    const uniq = [...new Set(names.map(s => String(s || '').trim()).filter(Boolean))];
    entries.push({
      sortTime: t > 0 ? t : 9999,
      text: `- ${timeStr ? `${timeStr} ` : ''}ตรวจแล๊ป (${uniq.length} รายการ): ${formatItemList(uniq)}`,
    });
  }

  for (const [t, names] of xrayGroups.entries()) {
    const timeStr = formatFutime(t);
    const uniq = [...new Set(names.map(s => String(s || '').trim()).filter(Boolean))];
    entries.push({
      sortTime: t > 0 ? t : 9999,
      text: `- ${timeStr ? `${timeStr} ` : ''}X-RAY (${uniq.length} รายการ): ${formatItemList(uniq)}`,
    });
  }

  // ถ้าเวลาแรกของบัตรไม่ใช่เวลาคลินิกหลัก (เช่น เป็นเวลาเริ่มลงทะเบียน, LAB หรือ X-RAY) ให้แสดงเวลานัดตรวจคลินิกหลักในรายการตามลำดับเวลาด้วย
  if (firstSlotKind !== 'CLINIC' && clinicSlotTimeStr) {
    entries.push({
      sortTime: clinicSortTime,
      text: `- ${clinicSlotTimeStr} ${clinicName}`,
    });
  }

  for (const c of otherClinicItems) {
    entries.push(c);
  }

  entries.sort((a, b) => a.sortTime - b.sortTime);
  return {
    firstSlotTime,
    firstSlotKind,
    registerSlotTime,
    registerBeforeMin: beforeMin,
    registerOpenTimeInt,
    registerOpenTimeStr,
    earliestTimeInt: isValidFutime(earliestSlotItem.sortTime) ? earliestSlotItem.sortTime : null,
    earliestTimeStr: isValidFutime(earliestSlotItem.sortTime) ? formatFutime(earliestSlotItem.sortTime) : '',
    earliestItemLabel: earliestSlotItem.displayTime || clinicSlotTimeStr,
    clinicSlotTime: clinicSlotTimeStr,
    otherItems: entries.map(e => e.text).join('\n'),
  };
}

/*=========================== DB Lookup (slot_id) ===========================*/

/**
 * ตรวจสอบว่า queue/visit นี้เป็นนัดแบบ Hislot (มี oapp.slot_id > 0) หรือไม่
 * คืน object ข้อมูล slot ถ้าใช่ หรือ null ถ้าไม่ใช่นัดแบบ slot
 */
async function resolveHislotInfo(body) {
  const b = body || {};
  const pool = db_.promise();

  let cln = b.cln ? String(b.cln).trim() : '';
  const hn = b.hn ? String(b.hn).trim() : '';
  const vn = b.vn ? String(b.vn).trim() : '';
  const explicitSlotId = parseInt(b.slot_id, 10) || 0;
  const targetDate = b.fudate ? String(b.fudate).trim() : null;

  try {
    // ถ้าไม่ได้ส่ง cln มา ให้ลองดึงจาก ovst ด้วย vn
    if (!cln && vn) {
      const [ovstRows] = await pool.query('SELECT cln FROM ovst WHERE vn = ? LIMIT 1', [vn]);
      if (ovstRows.length > 0 && ovstRows[0].cln) {
        cln = String(ovstRows[0].cln).trim();
      }
    }

    let rows = [];
    if (hn) {
      const [oappRows] = await pool.query(
        `SELECT
          o.id, o.vn, o.hn, o.cln AS oapp_cln, o.fudate, o.futime, o.fuok, o.slot_id, o.dscrptn,
          s.cln AS slot_cln, s.slot_no, s.slot_label, s.start_time, s.end_time, s.futime_int,
          s.note_template, s.print_instruction,
          sc.oapp_cln_code, sc.clinic_name AS slot_clinic_name,
          CASE
            WHEN SUBSTR(o.cln, 1, 1) = '7' THEN 'LAB'
            WHEN LENGTH(o.cln) = 5 AND SUBSTR(o.cln, 1, 1) = '8' THEN 'XRAY'
            ELSE 'CLINIC'
          END AS item_type,
          CASE
            WHEN SUBSTR(o.cln, 1, 1) = '7' THEN (SELECT l.labname FROM lab l WHERE l.labcode = SUBSTR(o.cln, 2) LIMIT 1)
            WHEN LENGTH(o.cln) = 5 AND SUBSTR(o.cln, 1, 1) = '8' THEN (SELECT x.xryname FROM xray x WHERE x.xrycode = SUBSTR(o.cln, 2) LIMIT 1)
            WHEN LENGTH(o.cln) = 1 THEN (SELECT c.namecln FROM cln c WHERE c.id = o.cln LIMIT 1)
            ELSE (SELECT c.namecln FROM cln c WHERE c.cln = o.cln LIMIT 1)
          END AS item_name
        FROM oapp o
        LEFT JOIN slot_setup s ON s.id = o.slot_id
        LEFT JOIN slot_clinic sc ON sc.cln = s.cln
        WHERE o.hn = ? AND o.fudate = COALESCE(?, CURDATE())
        ORDER BY CASE WHEN o.futime IS NULL OR o.futime = 0 THEN 9999 ELSE o.futime END ASC, o.id ASC`,
        [hn, targetDate]
      );
      rows = oappRows || [];
    }

    const slotRows = rows.filter(r => Number(r.slot_id) > 0);
    let primaryRow = null;

    if (explicitSlotId > 0) {
      const matching = slotRows.filter(r => Number(r.slot_id) === explicitSlotId);
      primaryRow = matching.find(r => r.item_type === 'CLINIC') || matching[0] || null;
      if (!primaryRow) {
        // กรณีส่ง slot_id มาตรงๆ แต่ไม่พบใน oapp วันนี้ (เช่นทดสอบพิมพ์)
        const [ssRows] = await pool.query(
          `SELECT s.id AS slot_id, s.cln AS slot_cln, s.slot_no, s.slot_label,
                  s.start_time, s.end_time, s.futime_int, s.note_template, s.print_instruction,
                  sc.oapp_cln_code, sc.clinic_name AS slot_clinic_name
           FROM slot_setup s
           LEFT JOIN slot_clinic sc ON sc.cln = s.cln
           WHERE s.id = ? LIMIT 1`,
          [explicitSlotId]
        );
        if (ssRows.length > 0) {
          primaryRow = { ...ssRows[0], item_type: 'CLINIC', futime: null, dscrptn: '' };
        }
      }
    } else if (slotRows.length > 0) {
      if (cln) {
        const matching = slotRows.filter(r =>
          r.slot_cln === cln ||
          r.oapp_cln === cln ||
          (r.oapp_cln_code && r.oapp_cln === r.oapp_cln_code && r.slot_cln === cln)
        );
        primaryRow = matching.find(r => r.item_type === 'CLINIC') || matching[0] || null;
      } else {
        primaryRow = slotRows.find(r => r.item_type === 'CLINIC') || slotRows[0] || null;
      }
    }

    if (!primaryRow) {
      return null;
    }

    const activeCln = cln || primaryRow.slot_cln || primaryRow.oapp_cln || '';
    const schedule = buildSlotSchedule(rows, primaryRow, activeCln, b.clnname);
    const slotType = (b.slot_type && String(b.slot_type).trim())
      || settings.getStr('hislot_type_label')
      || 'ประเภท: นัดตามเวลา (SLOT)';
    const slotTime = (b.slot_time && String(b.slot_time).trim())
      ? stripEndTimeRange(b.slot_time)
      : schedule.firstSlotTime;
    const slotOtherItems = (b.slot_other_items !== undefined && b.slot_other_items !== null && String(b.slot_other_items).trim() !== '')
      ? String(b.slot_other_items).trim()
      : schedule.otherItems;
    const slotNote = (b.slot_note && String(b.slot_note).trim())
      || primaryRow.print_instruction
      || primaryRow.note_template
      || '';

    return {
      is_slot: true,
      slot_id: Number(primaryRow.slot_id),
      slot_no: primaryRow.slot_no != null ? String(primaryRow.slot_no) : '',
      slot_type: slotType,
      slot_time: slotTime || '-',
      slot_register_time: schedule.registerSlotTime || '',
      slot_register_before_min: schedule.registerBeforeMin,
      register_open_time_int: schedule.registerOpenTimeInt,
      register_open_time_str: schedule.registerOpenTimeStr || '',
      earliest_time_int: schedule.earliestTimeInt,
      earliest_time_str: schedule.earliestTimeStr || '',
      earliest_item_label: schedule.earliestItemLabel || '',
      slot_clinic_time: schedule.clinicSlotTime || '',
      slot_first_kind: schedule.firstSlotKind,
      slot_other_items: slotOtherItems,
      slot_note: slotNote,
      slot_cln: activeCln,
    };
  } catch (err) {
    console.error('resolveHislotInfo error:', err.message);
    return null;
  }
}

/*=========================== PDF Generator ===========================*/

async function PDF_hislot(body) {
  const b = body || {};
  // ถ้ายังไม่มีข้อมูล slot_time ให้ลอง resolve จาก DB (รองรับการเรียก /getpdf/hislot ตรงๆ)
  let enriched = { ...b };
  if (!enriched.slot_time) {
    const info = await resolveHislotInfo(enriched);
    if (info) {
      enriched = { ...enriched, ...info };
    }
  }
  if (!enriched.slot_type) {
    enriched.slot_type = settings.getStr('hislot_type_label') || 'ประเภท: นัดตามเวลา (SLOT)';
  }
  if (!enriched.slot_time) {
    enriched.slot_time = enriched.queueNumber || '-';
  } else {
    enriched.slot_time = stripEndTimeRange(enriched.slot_time);
  }

  const saved = getSavedLayout('hislot');
  if (saved) {
    try {
      return await renderTicketPdf(saved, enriched);
    } catch (e) {
      console.error('hislot ticket layout render failed, fallback to default:', e.message);
    }
  }

  return new Promise(async (resolve, reject) => {
    try {
      const vn = enriched.vn || '';
      const hn = enriched.hn || '-';
      const fullname = enriched.fullname || ' ';
      const sex = enriched.sex == 1 ? 'ชาย' : 'หญิง';
      const age = enriched.age || '-';
      const pttype = enriched.pttype || ' ';
      const authencode = enriched.authencode || '-';
      const datetime = enriched.datetime || '-';
      const kios_name = enriched.kios_name || '-';
      const hospname = enriched.hospname || ' ';
      const slotType = enriched.slot_type || 'ประเภท: นัดตามเวลา (SLOT)';
      const slotTime = enriched.slot_time || '-';
      const slotOtherItems = String(enriched.slot_other_items || '').trim();

      // สร้าง QR Code และลิงก์ติดตามคิว (MyQ) — ขอบบาง คมชัดสูง
      const trackBaseUrl = settings.getStr('queue_qr_track_url') || 'https://www.warin.go.th/myQ/index.html';
      const myqUrl = vn ? `${trackBaseUrl}?vn=${vn}#${vn}` : trackBaseUrl;
      const imageBuffer = await generateQrBuffer(myqUrl);

      const FONT_PATH = './fonts/THSarabun Bold.ttf';
      const PAGE_W = 842;
      const PAGE_H = 1190;
      const PAD_X = 50;
      const CONTENT_W = PAGE_W - PAD_X * 2; // 742
      const BOTTOM_LIMIT = PAGE_H - 22;     // 1168

      const doc = new PDFDocument({
        size: 'A3',
        margins: { top: 24, bottom: 20, left: PAD_X, right: PAD_X },
      });
      const buffers = [];

      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      const fitFontSize = (text, maxW, maxSize, minSize) => {
        const s = String(text || '');
        let sz = maxSize;
        while (sz > minSize) {
          doc.font(FONT_PATH).fontSize(sz);
          if (doc.widthOfString(s) <= maxW) break;
          sz -= 2;
        }
        return sz;
      };

      const drawCentered = (text, yPos, fontSize, opts = {}) => {
        const s = String(text || '');
        const lineGap = opts.lineGap || 0;
        doc.font(FONT_PATH).fontSize(fontSize).fillColor('black');
        const h = doc.heightOfString(s, { width: CONTENT_W, lineGap });
        doc.text(s, PAD_X, yPos, { width: CONTENT_W, align: 'center', lineGap });
        return yPos + h;
      };

      /* ---- 1. ส่วนหัว: โลโก้ซ้าย + ชื่อโรงพยาบาลและประเภทนัดด้านขวา (ไม่ซ้อนทับโลโก้) ---- */
      const logoSize = 96;
      const headerTop = 24;
      doc.image('./img/logo-mini.png', PAD_X, headerTop, { width: logoSize, height: logoSize });

      const hdrX = PAD_X + logoSize + 18;
      const hdrW = PAGE_W - PAD_X - hdrX; // 628
      const hospFont = fitFontSize(hospname, hdrW, 56, 36);
      doc.font(FONT_PATH).fontSize(hospFont).fillColor('black');
      const hospH = doc.heightOfString(hospname, { width: hdrW });
      doc.text(hospname, hdrX, headerTop + 2, { width: hdrW, align: 'left' });

      const typeFont = fitFontSize(slotType, hdrW, 42, 28);
      doc.font(FONT_PATH).fontSize(typeFont).fillColor('black');
      const typeY = headerTop + 2 + hospH + 2;
      const typeH = doc.heightOfString(slotType, { width: hdrW });
      doc.text(slotType, hdrX, typeY, { width: hdrW, align: 'left' });

      let y = Math.max(headerTop + logoSize + 10, typeY + typeH + 10);
      doc.moveTo(PAD_X, y).lineTo(PAGE_W - PAD_X, y).lineWidth(2).strokeColor('black').stroke();
      y += 12;

      /* ---- 2. ข้อมูลผู้รับบริการ (จัดระยะห่างชัดเจน ไม่ใช้ moveUp ป้องกันสระ/วรรณยุกต์ชนกัน) ---- */
      const hnText = `HN ${hn}`;
      const hnFont = fitFontSize(hnText, CONTENT_W, 80, 56);
      y = drawCentered(hnText, y, hnFont) + 2;

      const nameFont = fitFontSize(fullname, CONTENT_W, 60, 42);
      y = drawCentered(fullname, y, nameFont, { lineGap: 2 }) + 2;

      y = drawCentered(`เพศ: ${sex}   อายุ: ${age} ปี`, y, 46) + 2;

      const pttypeFont = fitFontSize(pttype, CONTENT_W, 44, 34);
      y = drawCentered(pttype, y, pttypeFont, { lineGap: 2 }) + 10;

      /* ---- 3. กรอบเด่นแสดงเวลาลงทะเบียน / เวลานัดหลัก ---- */
      const slotInnerW = CONTENT_W - 40;
      const slotFont = fitFontSize(slotTime, slotInnerW, 78, 46);
      doc.font(FONT_PATH).fontSize(slotFont).fillColor('black');
      const slotTextH = doc.heightOfString(slotTime, { width: slotInnerW });
      const slotBoxH = Math.ceil(slotTextH + 22);

      doc.roundedRect(PAD_X, y, CONTENT_W, slotBoxH, 14).lineWidth(3).strokeColor('black').stroke();
      doc.text(slotTime, PAD_X + 20, y + 10, { width: slotInnerW, align: 'center' });
      y += slotBoxH + 8;

      const qDisp = enriched.queueDisplay !== undefined
        ? { text: String(enriched.queueDisplay || '').trim(), fontSize: Number(enriched.queueDisplayFontSize) || 56 }
        : formatQueueDisplay(enriched);
      if (qDisp && qDisp.text) {
        const subFontMax = Math.min(qDisp.fontSize || 56, 52);
        const subFont = fitFontSize(qDisp.text, CONTENT_W, subFontMax, 28);
        y = drawCentered(qDisp.text, y, subFont) + 6;
      } else {
        y += 2;
      }

      /* ---- 4. ข้อมูล Authen / วันที่ / ตู้ KIOS ---- */
      const authenText = `เลข Authen ${authencode}`;
      y = drawCentered(authenText, y, fitFontSize(authenText, CONTENT_W, 44, 32)) + 2;

      const dateText = `วันที่ ${datetime} น.`;
      y = drawCentered(dateText, y, fitFontSize(dateText, CONTENT_W, 38, 28)) + 2;

      const kiosText = `ระบบตู้ KIOS : ${kios_name}`;
      y = drawCentered(kiosText, y, fitFontSize(kiosText, CONTENT_W, 38, 28)) + 12;

      /* ---- 5. คำนวณพื้นที่ท้ายบัตร (QR + ลิงก์ MyQ) และกล่องรายการตามเวลานัดอื่นๆ ---- */
      const footerLabel = 'สแกน QR Code หรือเข้าลิงก์ติดตามคิว (MyQ)';
      const footerLabelFont = 28;
      doc.font(FONT_PATH).fontSize(footerLabelFont);
      const footerLabelH = doc.heightOfString(footerLabel, { width: CONTENT_W });

      const footerUrlFont = fitFontSize(myqUrl, CONTENT_W, 24, 16);
      doc.font(FONT_PATH).fontSize(footerUrlFont);
      const footerUrlH = doc.heightOfString(myqUrl, { width: CONTENT_W });

      const footerTopGap = 8;
      const footerBlockH = footerTopGap + footerLabelH + 4 + footerUrlH;
      const availH = BOTTOM_LIMIT - y;

      let qrY;
      let qrSize;

      if (slotOtherItems) {
        const itemLines = slotOtherItems.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const boxPadX = 20;
        const innerW = CONTENT_W - boxPadX * 2; // 702
        const minQrReserve = 160 + 16; // QR ขั้นต่ำ + ระยะห่างบน
        const maxBoxH = Math.max(120, availH - footerBlockH - minQrReserve);

        const sizePresets = [
          { header: 40, body: 36, lineGap: 2, itemGap: 6 },
          { header: 38, body: 32, lineGap: 2, itemGap: 5 },
          { header: 34, body: 28, lineGap: 1, itemGap: 4 },
          { header: 30, body: 24, lineGap: 1, itemGap: 3 },
          { header: 26, body: 20, lineGap: 0, itemGap: 2 },
        ];

        const measureBox = (preset, lines) => {
          doc.font(FONT_PATH).fontSize(preset.header);
          const headerH = doc.heightOfString('รายการตามเวลานัดอื่นๆ', { width: innerW });
          doc.font(FONT_PATH).fontSize(preset.body);
          let itemsH = 0;
          const heights = lines.map((ln, idx) => {
            const h = doc.heightOfString(ln, { width: innerW, lineGap: preset.lineGap });
            itemsH += h + (idx > 0 ? preset.itemGap : 0);
            return h;
          });
          // padding บน 8 + header + ระยะเส้นคั่น 8 + items + padding ล่าง 12
          const totalH = Math.ceil(8 + headerH + 8 + itemsH + 12);
          return { headerH, heights, totalH };
        };

        let chosen = sizePresets[sizePresets.length - 1];
        let measured = measureBox(chosen, itemLines);
        for (const p of sizePresets) {
          const m = measureBox(p, itemLines);
          if (m.totalH <= maxBoxH) {
            chosen = p;
            measured = m;
            break;
          }
        }

        // กรณีรายการเยอะมากจนฟอนต์เล็กสุดยังเกินพื้นที่ ให้ตัดบรรทัดท้ายที่เกินเพื่อไม่ให้ล้นกรอบหรือตกหน้า 2
        let renderLines = itemLines;
        if (measured.totalH > maxBoxH && itemLines.length > 1) {
          const kept = [];
          for (let i = 0; i < itemLines.length; i++) {
            const candidate = [...kept, itemLines[i]];
            const m = measureBox(chosen, candidate);
            if (m.totalH <= maxBoxH) {
              kept.push(itemLines[i]);
            } else {
              if (kept.length > 0) {
                const restCount = itemLines.length - kept.length;
                kept[kept.length - 1] = `${kept[kept.length - 1]} (...และอีก ${restCount} รายการ)`;
              } else {
                kept.push(itemLines[i]);
              }
              break;
            }
          }
          renderLines = kept;
          measured = measureBox(chosen, renderLines);
        }

        const boxH = measured.totalH;
        doc.roundedRect(PAD_X, y, CONTENT_W, boxH, 10).lineWidth(2).strokeColor('black').stroke();

        // หัวกล่อง + เส้นคั่นบางภายในกล่อง
        doc.font(FONT_PATH).fontSize(chosen.header).fillColor('black')
          .text('รายการตามเวลานัดอื่นๆ', PAD_X + boxPadX, y + 8, { width: innerW, align: 'left' });
        const sepY = y + 8 + measured.headerH + 2;
        doc.moveTo(PAD_X + boxPadX, sepY).lineTo(PAGE_W - PAD_X - boxPadX, sepY)
          .lineWidth(1).strokeColor('black').stroke();

        // เนื้อหารายการทีละบรรทัด
        let curY = sepY + 6;
        doc.font(FONT_PATH).fontSize(chosen.body).fillColor('black');
        renderLines.forEach((ln, idx) => {
          doc.text(ln, PAD_X + boxPadX, curY, { width: innerW, align: 'left', lineGap: chosen.lineGap });
          curY += measured.heights[idx] + chosen.itemGap;
        });

        y += boxH + 14;
        const qrAvail = BOTTOM_LIMIT - footerBlockH - y;
        qrSize = Math.max(130, Math.min(230, Math.floor(qrAvail)));
        qrY = y + Math.max(0, Math.floor((qrAvail - qrSize) / 2));
      } else {
        const qrAvail = BOTTOM_LIMIT - footerBlockH - y;
        qrSize = Math.max(180, Math.min(320, Math.floor(qrAvail - 16)));
        qrY = y + Math.max(8, Math.floor((qrAvail - qrSize) / 2));
      }

      const qrX = Math.round((PAGE_W - qrSize) / 2);
      doc.image(imageBuffer, qrX, qrY, { width: qrSize, height: qrSize });

      // ลิงก์ติดตามคิว MyQ ท้ายบัตรนัด (ไม่ให้ตัดขึ้นหน้าใหม่)
      const footerY = qrY + qrSize + footerTopGap;
      doc.font(FONT_PATH).fontSize(footerLabelFont).fillColor('black')
        .text(footerLabel, PAD_X, footerY, { width: CONTENT_W, align: 'center', lineBreak: false });
      doc.font(FONT_PATH).fontSize(footerUrlFont).fillColor('black')
        .text(myqUrl, PAD_X, footerY + footerLabelH + 4, {
          width: CONTENT_W,
          align: 'center',
          link: myqUrl,
          underline: true,
          lineBreak: false,
        });

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * ประเมินว่าขณะนี้ถึงเวลาที่อนุญาตให้ลงทะเบียนนัดแบบ Slot แล้วหรือยัง
 * (เช่น นัดรายการแรก เจาะเลือด 07:00 น. และตั้งค่าก่อนนัด 30 นาที -> ลงทะเบียนได้ตั้งแต่ 06:30 น.)
 */
function evaluateRegisterWindow(slotInfo, nowMoment, opts = {}) {
  if (!slotInfo || !slotInfo.is_slot) {
    return { allowed: true, is_slot: false };
  }
  const enforce = opts.enforce !== undefined
    ? Boolean(opts.enforce)
    : settings.get('hislot_enforce_register_time') !== false;
  const beforeMin = Number.isFinite(slotInfo.slot_register_before_min)
    ? Math.max(0, slotInfo.slot_register_before_min)
    : getRegisterBeforeMin();
  const openInt = slotInfo.register_open_time_int;
  const openStr = slotInfo.register_open_time_str || '';
  const earliestLabel = slotInfo.earliest_item_label || slotInfo.earliest_time_str || '';

  if (!enforce || beforeMin <= 0 || openInt === null || openInt === undefined || !Number.isFinite(openInt)) {
    return {
      allowed: true,
      is_slot: true,
      enforced: false,
      register_before_min: beforeMin,
      register_open_time_int: openInt,
      register_open_time_str: openStr,
      earliest_item_label: earliestLabel,
      message: '',
    };
  }

  const now = nowMoment ? moment(nowMoment).tz('Asia/Bangkok') : moment().tz('Asia/Bangkok');
  const nowMinutes = now.hours() * 60 + now.minutes();
  const openH = Math.floor(openInt / 100);
  const openM = openInt % 100;
  const openMinutes = openH * 60 + openM;

  if (nowMinutes < openMinutes) {
    const waitMinutes = openMinutes - nowMinutes;
    const title = (opts.title !== undefined ? String(opts.title) : settings.getStr('hislot_early_alert_title')).trim()
      || 'ยังไม่ถึงเวลาลงทะเบียนนัดตามเวลา';
    const template = (opts.messageTemplate !== undefined ? String(opts.messageTemplate) : settings.getStr('hislot_early_alert_message')).trim()
      || 'ขออภัยในความไม่สะดวก\nขณะนี้ยังไม่ถึงเวลาเปิดลงทะเบียนสำหรับผู้รับบริการตามนัดหมาย ({first_item})\nสามารถลงทะเบียนได้ตั้งแต่เวลา {open_time} (ก่อนเวลานัด {before_min} นาที)\nเพื่อความเป็นระเบียบและความสะดวกรวดเร็ว ขอความกรุณาลงทะเบียนเมื่อใกล้ถึงเวลานัดหมาย';
    const alignRaw = (opts.align !== undefined ? String(opts.align) : settings.getStr('hislot_early_alert_align')).trim().toLowerCase();
    const align = ['left', 'center', 'right'].includes(alignRaw) ? alignRaw : 'center';
    const vars = {
      open_time: openStr,
      first_item: earliestLabel,
      before_min: String(beforeMin),
      wait_min: String(waitMinutes),
    };
    const message = template
      .replace(/\r\n/g, '\n')
      .replace(/\{(open_time|first_item|before_min|wait_min)\}/g, (_, k) => vars[k] ?? '')
      .replace(/\(\s*\)/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
    return {
      allowed: false,
      is_slot: true,
      enforced: true,
      wait_minutes: waitMinutes,
      register_before_min: beforeMin,
      register_open_time_int: openInt,
      register_open_time_str: openStr,
      earliest_item_label: earliestLabel,
      title,
      message,
      align,
    };
  }

  return {
    allowed: true,
    is_slot: true,
    enforced: true,
    wait_minutes: 0,
    register_before_min: beforeMin,
    register_open_time_int: openInt,
    register_open_time_str: openStr,
    earliest_item_label: earliestLabel,
    title: '',
    message: '',
  };
}

async function checkHislotRegisterWindow(body, nowMoment, opts = {}) {
  const slotInfo = await resolveHislotInfo(body);
  if (!slotInfo) return { allowed: true, is_slot: false };
  return {
    ...evaluateRegisterWindow(slotInfo, nowMoment, opts),
    slot_info: slotInfo,
  };
}

module.exports = {
  PDF_hislot,
  resolveHislotInfo,
  buildSlotSchedule,
  evaluateRegisterWindow,
  checkHislotRegisterWindow,
  formatFutime,
  formatSlotTime,
  subtractMinutesFromFutime,
  getRegisterBeforeMin,
};
