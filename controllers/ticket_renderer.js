/**
 * ticket_renderer.js — ตัว render บัตรคิวจาก layout JSON (หน้าออกแบบบัตรคิว)
 *
 * Layout schema (เก็บใน kios_settings: queue_ticket_layout / queue_ticket30_layout):
 * {
 *   "enabled": true,
 *   "elements": [
 *     { "type": "logo",    "x":120, "y":15,  "width":110, "height":110, "src":"public/img/uploads/logo.png" },
 *     { "type": "text",    "x":110, "y":33,  "width":650, "fontSize":60, "align":"center", "color":"black", "content":"{hospname}" },
 *     { "type": "qr",      "x":190, "y":680, "size":480,  "mode":"track|text", "content":"{vn}" },
 *     { "type": "notebox", "x":90,  "y":670, "width":700, "fontSize":60, "align":"left", "color":"black", "lines":["{queue30_note1}","{queue30_note2}"] }
 *   ]
 * }
 *
 * หน่วยพิกัด = pt ของกระดาษ A3 (842x1190) เท่ากับที่ pdfkit ใช้
 * ถ้า layout ไม่ได้เปิดใช้ / JSON พัง → caller ใช้โค้ด procedural เดิม (แบบปัจจุบัน)
 */
const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit-table');
const QRCode = require('qrcode');
const settings = require('./settings');
const { formatQueueDisplay } = require('./queue_display');

const APP_ROOT = path.join(__dirname, '..');
const FONT_PATH = path.join(APP_ROOT, 'fonts', 'THSarabun Bold.ttf');

/*=========================== Params ===========================*/

function buildParams(body) {
  const moment = require('moment-timezone');
  const b = body || {};
  const vnStr = str(b.vn);
  const trackBaseUrl = settings.getStr('queue_qr_track_url') || 'https://www.warin.go.th/myQ/index.html';
  const myqUrl = trackBaseUrl ? (vnStr ? `${trackBaseUrl}?vn=${vnStr}#${vnStr}` : trackBaseUrl) : '';
  const qDisp = b.queueDisplay !== undefined
    ? {
        text: str(b.queueDisplay),
        code: str(b.queueDisplayCode || b.queueDisplay),
        fontSize: Number(b.queueDisplayFontSize) || Number(settings.get('queue_display_font_size')) || 56,
        parts: {
          clinic_code: str(b.queue_clinic_code),
          queue_type: str(b.queue_type),
          queue_seq: str(b.queue_seq),
        },
      }
    : formatQueueDisplay(b);
  return {
    vn: vnStr,
    hn: str(b.hn),
    cid: str(b.cid),
    fullname: str(b.fullname),
    sex: b.sex == 1 ? 'ชาย' : 'หญิง',
    age: str(b.age),
    pttype: str(b.pttype),
    queueNumber: str(b.queueNumber),
    queueDisplay: str(qDisp && qDisp.text),
    queue_clinic_code: str(qDisp && qDisp.parts && qDisp.parts.clinic_code),
    queue_type: str(qDisp && qDisp.parts && qDisp.parts.queue_type),
    queue_seq: str(qDisp && qDisp.parts && qDisp.parts.queue_seq),
    authencode: str(b.authencode),
    datetime: str(b.datetime),
    kios_name: str(b.kios_name),
    hospname: str(b.hospname),
    clnname: str(b.clnname),
    hosp_name: settings.getStr('hosp_name'),
    queue30_note1: settings.getStr('queue30_note1'),
    queue30_note2: settings.getStr('queue30_note2'),
    slot_id: str(b.slot_id),
    slot_no: str(b.slot_no),
    slot_type: str(b.slot_type) || settings.getStr('hislot_type_label') || 'ประเภท: นัดตามเวลา (SLOT)',
    slot_time: str(b.slot_time),
    slot_register_time: str(b.slot_register_time),
    slot_other_items: str(b.slot_other_items),
    slot_other_items_block: str(b.slot_other_items) ? `รายการตามเวลานัดอื่นๆ\n${str(b.slot_other_items)}` : '',
    slot_note: str(b.slot_note),
    myq_url: myqUrl,
    queue_qr_track_url: trackBaseUrl,
    today: moment().tz('Asia/Bangkok').format('DD/MM/YYYY HH:mm'),
  };
}

function str(v) { return v === undefined || v === null ? '' : String(v); }

function replaceParams(text, params) {
  return String(text || '').replace(/\{(\w+)\}/g, (m, key) =>
    Object.prototype.hasOwnProperty.call(params, key) ? params[key] : m
  );
}

/*=========================== Layout loading ===========================*/

function layoutKey(type) {
  if (type === 'queue30') return 'queue_ticket30_layout';
  if (type === 'hislot') return 'queue_ticket_hislot_layout';
  return 'queue_ticket_layout';
}

// ขนาดกระดาษที่อนุญาต (pt ของ pdfkit) — นอกลิสต์ = ใช้ A3 เหมือนแบบปัจจุบัน
const PAGE_SIZES = { A3: [842, 1190], A4: [595, 842], A5: [420, 595], letter: [612, 792], legal: [612, 1008] };

function pageOpts(layout) {
  const p = (layout && layout.page) || {};
  let w, h;
  if (p.size === 'custom' && Array.isArray(p.custom)) {
    w = Math.min(2000, Math.max(100, num(p.custom[0], 842)));
    h = Math.min(3000, Math.max(100, num(p.custom[1], 1190)));
  } else if (PAGE_SIZES[p.size]) {
    [w, h] = PAGE_SIZES[p.size];
  } else {
    [w, h] = PAGE_SIZES.A3;
  }
  return { size: [w, h], margin: Math.min(300, Math.max(0, num(p.margin, 110))) };
}

/** อ่าน layout ที่บันทึกไว้ — คืน object ถ้าเปิดใช้และ JSON ถูกต้อง ไม่งั้น null (fallback แบบปัจจุบัน) */
function getSavedLayout(type) {
  const raw = settings.getStr(layoutKey(type));
  if (!raw) return null;
  try {
    const layout = JSON.parse(raw);
    if (layout && layout.enabled && Array.isArray(layout.elements) && layout.elements.length > 0) {
      return layout;
    }
  } catch (e) { /* JSON พัง → ใช้แบบปัจจุบัน */ }
  return null;
}

/*=========================== Default presets (แบบปัจจุบัน) ===========================*/

/** replay flow ของโค้ดปัจจุบันเพื่อจับพิกัด (x,y) จริงของทุกบรรทัด — preset จึงตรงกับแบบปัจจุบัน */
function buildPresetFromFlow(kind) {
  const doc = new PDFDocument({ margin: 110, size: 'A3' });
  doc.on('data', () => {}); // ไม่บริโภคก็ได้ แค่กัน buffer error
  const els = [];

  const step = (content, fontSize, align, width, measureText) => {
    els.push({ type: 'text', x: Math.round(doc.x), y: Math.round(doc.y * 10) / 10, width: width || 650, fontSize, align: align || 'center', color: 'black', content });
    doc.font(FONT_PATH).fontSize(fontSize).text(measureText || content, { width: width || 650, align: align || 'center' });
  };

  els.push({ type: 'logo', x: 120, y: kind === 'queue30' ? 0 : 15, width: 110, height: 110, src: 'img/logo-mini.png' });
  doc.image(path.join(APP_ROOT, 'img', 'logo-mini.png'), 120, kind === 'queue30' ? 0 : 15, { width: 110, height: 110 });

  if (kind === 'hislot') {
    const hislotEls = [
      { type: 'logo', x: 50, y: 24, width: 96, height: 96, src: 'img/logo-mini.png' },
      { type: 'text', x: 164, y: 26, width: 628, fontSize: 56, align: 'left', color: 'black', content: '{hospname}' },
      { type: 'text', x: 164, y: 88, width: 628, fontSize: 42, align: 'left', color: 'black', content: '{slot_type}' },
      { type: 'text', x: 50, y: 146, width: 742, fontSize: 80, align: 'center', color: 'black', content: 'HN {hn}' },
      { type: 'text', x: 50, y: 238, width: 742, fontSize: 60, align: 'center', color: 'black', content: '{fullname}' },
      { type: 'text', x: 50, y: 308, width: 742, fontSize: 46, align: 'center', color: 'black', content: 'เพศ: {sex}   อายุ: {age} ปี' },
      { type: 'text', x: 50, y: 362, width: 742, fontSize: 44, align: 'center', color: 'black', content: '{pttype}' },
      { type: 'text', x: 50, y: 426, width: 742, fontSize: 78, align: 'center', color: 'black', content: '{slot_time}' },
      { type: 'text', x: 50, y: 506, width: 742, fontSize: 44, align: 'center', color: 'black', content: '{queueDisplay}' },
      { type: 'text', x: 50, y: 558, width: 742, fontSize: 44, align: 'center', color: 'black', content: 'เลข Authen {authencode}' },
      { type: 'text', x: 50, y: 608, width: 742, fontSize: 38, align: 'center', color: 'black', content: 'วันที่ {datetime} น.' },
      { type: 'text', x: 50, y: 652, width: 742, fontSize: 38, align: 'center', color: 'black', content: 'ระบบตู้ KIOS : {kios_name}' },
      {
        type: 'notebox',
        x: 50, y: 702, width: 742, fontSize: 34, align: 'left', color: 'black',
        lines: ['รายการตามเวลานัดอื่นๆ', '{slot_other_items}'],
      },
      {
        type: 'qr',
        x: 326, y: 896, size: 190, mode: 'track', content: '{vn}',
      },
      {
        type: 'text',
        x: 50, y: 1094, width: 742, fontSize: 28, align: 'center', color: 'black',
        content: 'สแกน QR Code หรือเข้าลิงก์ติดตามคิว (MyQ)',
      },
      {
        type: 'text',
        x: 50, y: 1128, width: 742, fontSize: 24, align: 'center', color: 'black',
        content: '{myq_url}',
      },
    ];
    return { enabled: false, page: { size: 'A3', margin: 24 }, elements: hislotEls };
  }

  // เหมือนโค้ดจริง: moveUp ของบรรทัดแรกเกิดก่อนเซ็ตฟอนต์ (line height ยังเป็น default font)
  doc.moveUp(kind === 'queue' ? 5.5 : 7);

  step('{hospname}', 60);
  doc.moveUp(0.20);
  step('{clnname}', 80);
  doc.moveUp(kind === 'queue' ? 0.30 : 0.35);
  step('HN {hn}', 100);
  doc.moveUp(0.30);
  step('{fullname}', 80);
  doc.moveUp(0.20);
  step('เพศ: {sex} อายุ: {age} ปี', 60);
  doc.moveUp(0.20);
  step('{pttype}', 60);
  doc.moveUp(kind === 'queue' ? 0.5 : 0.8);
  step('{queueNumber}', 150, 'center', 650, 'E-47');
  doc.moveUp(kind === 'queue' ? 0.15 : 0.25);
  step('{queueDisplay}', Number(settings.get('queue_display_font_size')) || 56, 'center', 650, 'O1-W-047');
  doc.moveUp(kind === 'queue' ? 0.05 : 0.10);
  step('เลข Authen {authencode}', 60);
  doc.moveUp(0.10);
  step('วันที่ {datetime} น.', 45);
  doc.moveUp(0.10);
  step('ระบบตู้ KIOS : {kios_name}', 45);
  doc.moveUp(0.10);
  step(kind === 'queue30' ? '* บัตร 2 ส่วน สำหรับ จนท. และ ผู้รับบริการ *' : '** บัตร 2 ส่วน สำหรับ จนท. และ ผู้รับบริการ **', 45, 'left', 750);

  els.push({
    type: 'qr',
    x: 190,
    y: kind === 'queue30' ? 760 : 680,
    size: 480,
    mode: kind === 'queue30' ? 'text' : 'track',
    content: '{vn}',
  });

  if (kind === 'queue30') {
    els.push({
      type: 'notebox',
      x: 90, y: 670, width: 700, fontSize: 60, align: 'left', color: 'black',
      lines: ['{queue30_note1}', '{queue30_note2}'],
    });
  }

  return { enabled: false, page: { size: 'A3', margin: 110 }, elements: els };
}

let _presetQueue = null;
let _presetQueue30 = null;
let _presetHislot = null;
function defaultPreset(type) {
  if (type === 'queue30') {
    if (!_presetQueue30) _presetQueue30 = buildPresetFromFlow('queue30');
    return JSON.parse(JSON.stringify(_presetQueue30));
  }
  if (type === 'hislot') {
    if (!_presetHislot) _presetHislot = buildPresetFromFlow('hislot');
    return JSON.parse(JSON.stringify(_presetHislot));
  }
  if (!_presetQueue) _presetQueue = buildPresetFromFlow('queue');
  return JSON.parse(JSON.stringify(_presetQueue));
}

/*=========================== Render ===========================*/

function num(v, dflt) { const n = Number(v); return Number.isFinite(n) ? n : dflt; }

/** สร้าง PNG Buffer ของ QR Code แบบคมชัดและขอบบาง (ค่าเริ่มต้น margin=1, scale=16) */
async function generateQrBuffer(data, opts = {}) {
  const margin = Number.isFinite(Number(opts.margin)) ? Math.max(0, Math.min(8, Math.round(Number(opts.margin)))) : 1;
  const scale = Number.isFinite(Number(opts.scale)) ? Math.max(4, Math.min(32, Math.round(Number(opts.scale)))) : 16;
  const qrDataUrl = await QRCode.toDataURL(String(data), {
    margin,
    scale,
    errorCorrectionLevel: opts.errorCorrectionLevel || 'M',
    color: { dark: '#000000', light: '#FFFFFF' },
  });
  return Buffer.from(qrDataUrl.split(',')[1], 'base64');
}

function resolveImageSrc(src) {
  if (!src) return null;
  const candidates = [
    path.isAbsolute(src) ? src : path.join(APP_ROOT, src),
    path.isAbsolute(src) ? src : path.join(APP_ROOT, 'img', src),
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (e) { /* ignore */ }
  }
  return null;
}

/** render บัตรจาก layout JSON — คืน Promise<Buffer> */
async function renderTicketPdf(layout, body, opts = {}) {
  const params = buildParams(body);
  const popts = pageOpts(layout);
  const disableAutoQueueDisplay = Boolean(opts && opts.disableAutoQueueDisplay);

  return new Promise((resolve, reject) => {
    // ทุก element ใน Ticket Designer ใช้พิกัดสัมบูรณ์ (x, y) จึงใช้ margin=0 เพื่อไม่ให้ข้อความท้ายหน้าตกไปหน้า 2 และตรงกับพรีวิว 100%
    const doc = new PDFDocument({ margin: 0, size: popts.size });
    const buffers = [];
    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    const run = async () => {
      // เรียงลำดับการวาดตาม zIndex (ค่าน้อยอยู่ล่าง ค่ามากอยู่บน — เท่ากันเรียงตามลำดับเดิมใน array)
      const orderedEls = (layout.elements || [])
        .map((el, idx) => ({
          el,
          idx,
          z: (el && el.zIndex !== undefined && el.zIndex !== null && el.zIndex !== '' && Number.isFinite(Number(el.zIndex)))
            ? Number(el.zIndex)
            : idx,
        }))
        .sort((a, b) => (a.z - b.z) || (a.idx - b.idx))
        .map(item => item.el);

      const hasExplicitQueueDisplay = orderedEls.some(
        el => el && el.type === 'text' && String(el.content || '').includes('{queueDisplay}')
      );
      let autoQueueDisplayDrawn = false;
      const autoSubFontSize = Number(body && body.queueDisplayFontSize) || Number(settings.get('queue_display_font_size')) || 56;

      for (const el of orderedEls) {
        switch (el.type) {
          case 'logo': {
            const src = resolveImageSrc(el.src);
            if (src) {
              doc.image(src, num(el.x, 0), num(el.y, 0), { width: num(el.width, 110), height: num(el.height, 110) });
            }
            break;
          }
          case 'qr': {
            let data;
            if ((el.mode || 'track') === 'track') {
              data = `${settings.getStr('queue_qr_track_url')}?vn=${params.vn}#${params.vn}`;
            } else {
              data = replaceParams(el.content, params) || params.vn;
            }
            const qrBuf = await generateQrBuffer(data, { margin: el.margin });
            doc.image(qrBuf, num(el.x, 190), num(el.y, 680), { width: num(el.size, 480), height: num(el.size, 480) });
            break;
          }
          case 'text': {
            const rendered = replaceParams(el.content, params);
            const trimmed = rendered.trim();
            const isUrl = /^https?:\/\/\S+$/i.test(trimmed);
            const textOpts = { width: num(el.width, 650), align: el.align || 'center' };
            if (isUrl) {
              textOpts.link = trimmed;
              textOpts.underline = true;
            }
            doc.font(FONT_PATH)
               .fontSize(num(el.fontSize, 60))
               .fillColor(el.color || 'black')
               .text(rendered, num(el.x, 110), num(el.y, 110), textOpts);
            // ถ้าเปิดแสดงรหัสคิวเสริมและ layout ยังไม่ได้วาง {queueDisplay} เอง ให้แสดงด้านล่างเล็กลงต่อจาก {queueNumber}/{slot_time}
            // (ปิด auto-draw ในโหมดพรีวิว Ticket Designer เพื่อให้เห็นเฉพาะ element ที่จับลากได้จริง)
            if (
              !disableAutoQueueDisplay &&
              !hasExplicitQueueDisplay &&
              !autoQueueDisplayDrawn &&
              params.queueDisplay &&
              (String(el.content || '').includes('{queueNumber}') || String(el.content || '').includes('{slot_time}'))
            ) {
              autoQueueDisplayDrawn = true;
              const mainH = doc.heightOfString(rendered || ' ', { width: textOpts.width });
              const subSize = Math.min(autoSubFontSize, Math.max(20, Math.round(num(el.fontSize, 60) * 0.65)));
              doc.font(FONT_PATH)
                 .fontSize(subSize)
                 .fillColor(el.color || 'black')
                 .text(params.queueDisplay, num(el.x, 110), num(el.y, 110) + mainH - 4, {
                   width: textOpts.width,
                   align: el.align || 'center',
                 });
            }
            doc.fillColor('black');
            break;
          }
          case 'notebox': {
            const fsize = num(el.fontSize, 60);
            const lineSpacing = 5;
            const bx = num(el.x, 90), by = num(el.y, 670), bw = num(el.width, 700);
            const renderedLines = (el.lines || []).map(ln => replaceParams(ln, params));
            // กรณีกล่อง Hislot ที่บรรทัดรายการอื่นๆ ว่างเปล่า ไม่ต้องวาดกรอบเปล่า
            const hasMultiOrContent = renderedLines.some((t, idx) => idx > 0 && String(t).trim() !== '');
            const isAutoHideEmpty = (el.lines || []).some(ln => String(ln).includes('{slot_other_items}'));
            if (isAutoHideEmpty && !hasMultiOrContent) break;

            doc.font(FONT_PATH).fontSize(fsize).fillColor(el.color || 'black');
            let contentH = 0;
            const textW = Math.max(100, bw - 40);
            const lineHeights = renderedLines.map(t => {
              const h = t ? doc.heightOfString(t, { width: textW }) : fsize;
              contentH += h + lineSpacing;
              return h;
            });
            const minH = fsize * 2 + lineSpacing + 15;
            const boxH = Math.max(minH, contentH + 15);
            doc.rect(bx, by, bw, boxH).lineWidth(2).strokeColor(el.color || 'black').stroke();
            let curY = by + 5;
            renderedLines.forEach((t, i) => {
              if (t) {
                doc.text(t, bx + 20, curY, { width: textW, align: el.align || 'left' });
              }
              curY += lineHeights[i] + lineSpacing;
            });
            doc.fillColor('black');
            break;
          }
          default:
            break;
        }
      }
      doc.end();
    };

    run().catch(reject);
  });
}

/** ข้อมูลตัวอย่างสำหรับพรีวิว */
function sampleBody(type = 'queue') {
  const beforeRaw = settings.get('hislot_register_before_min');
  const beforeMin = Number.isFinite(beforeRaw) ? Math.max(0, beforeRaw) : 30;
  const sampleSlotTime = '07:00 น. ตรวจแล๊ป';
  let sampleRegisterTime = '';
  if (beforeMin > 0) {
    const totalMin = Math.max(0, 7 * 60 - beforeMin);
    const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
    const mm = String(totalMin % 60).padStart(2, '0');
    sampleRegisterTime = `เริ่มลงทะเบียน ${hh}:${mm} น.`;
  }
  const isSlotType = type === 'hislot';
  const baseSample = {
    vn: '99999999',
    hn: '123456',
    cid: '1234567890123',
    fullname: 'ชื่อตัวอย่าง ทดสอบระบบ',
    sex: '1',
    age: '35',
    pttype: 'สิทธิ์รักษาพยาบาล (ตัวอย่าง)',
    queueNumber: '1-1-99',
    authencode: 'A1234567890',
    datetime: '16 ตุลาคม 2026 14:30',
    kios_name: 'KIOS_1',
    hospname: 'โรงพยาบาลวารินชำราบ',
    cln: '10100',
    clnname: 'จุดบริการผู้ป่วยนอกตึก 1',
    is_slot: isSlotType,
    slot_id: isSlotType ? '36' : '',
    slot_no: isSlotType ? '1' : '',
    slot_type: 'ประเภท: นัดตามเวลา (SLOT)',
    slot_time: sampleSlotTime,
    slot_clinic_time: '09:00 น.',
    slot_register_time: sampleRegisterTime,
    slot_other_items: '- 07:00 น. ตรวจแล๊ป (2 รายการ): CBC, CREATININE\n- 08:00 น. X-RAY (1 รายการ): CHEST PA\n- 09:00 น. อายุรกรรม',
    slot_note: 'กรุณามาตรงเวลานัดหมาย',
  };
  const qSample = formatQueueDisplay(baseSample, { enabled: true });
  return {
    ...baseSample,
    queueDisplay: qSample.text || (isSlotType ? 'O1-S09-099' : 'O1-W-099'),
    queueDisplayCode: qSample.code || (isSlotType ? 'O1-S09-099' : 'O1-W-099'),
    queueDisplayFontSize: qSample.fontSize,
    queue_clinic_code: qSample.parts.clinic_code,
    queue_type: qSample.parts.queue_type,
    queue_seq: qSample.parts.queue_seq,
  };
}

module.exports = { renderTicketPdf, generateQrBuffer, getSavedLayout, defaultPreset, buildParams, replaceParams, sampleBody, layoutKey, pageOpts, PAGE_SIZES };
