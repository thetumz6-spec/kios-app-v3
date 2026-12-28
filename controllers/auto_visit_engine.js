'use strict';

const moment = require('moment-timezone');
const { db_ } = require('./db_config');

const TZ = 'Asia/Bangkok';

/* ============================================================================
 * Default Z6100 Seed Definition (from 9-page Health Checkup PDF)
 * ============================================================================ */
const DEFAULT_Z6100_PATTERN = {
  pattern_code: 'PP_CHECKUP_Z6100',
  pattern_name: 'โครงการตรวจสุขภาพฟรีตามกลุ่มวัย (Z6100)',
  cln: 'Z6100',
  override_pttype: '95',
  auto_ovstost: 1,
  default_dct: '',
  service_type: '1',
  lab_request_by: 'AUTO/Z6100',
  lab_auto_finish: 0,
  lab_price_mode: 'auto_ptright',
  service_fee_enabled: 0,
  service_fee_income: '05',
  service_fee_cgd: '55020',
  service_fee_amount: 50.0,
  extra_incoth_json: null,
  active: 1,
};

const DEFAULT_Z6100_RULES = [
  {
    rule_name: 'ตรวจสุขภาพ วัย 0-5 เดือน',
    priority: 10,
    age_min_months: 0,
    age_max_months: 5,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 0-5 เดือน และ 1-2 ปี',
    pi_text: [
      'ประเมินพัฒนาการ',
      'โภชนาการ',
      'คัดกรองสายตา',
      'ประเมินสุขภาพช่องปากและฟัน',
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z001', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z135', is_primary: 0, gender: 'ALL' },
    ],
    labs: [],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 6-12 เดือน',
    priority: 20,
    age_min_months: 6,
    age_max_months: 12,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 6-12 เดือน และ 3-5 ปี',
    pi_text: [
      'พัฒนาการ',
      'โภชนาการ',
      'คัดกรองสายตา',
      'ประเมินสุขภาพช่องปากและฟัน',
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'ฟังผลเลือด', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z001', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z135', is_primary: 0, gender: 'ALL' },
    ],
    labs: [
      {
        labcode: '002', // HCT (สามารถเปลี่ยนเป็น E67 ในหน้า Admin ได้)
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '002,E67',
      },
    ],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 1-2 ปี',
    priority: 30,
    age_min_months: 13,
    age_max_months: 35,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 0-5 เดือน และ 1-2 ปี',
    pi_text: [
      'ประเมินพัฒนาการ',
      'โภชนาการ',
      'คัดกรองสายตา',
      'ประเมินสุขภาพช่องปากและฟัน',
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z001', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z135', is_primary: 0, gender: 'ALL' },
    ],
    labs: [],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 3-5 ปี',
    priority: 40,
    age_min_months: 36,
    age_max_months: 71,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 6-12 เดือน และ 3-5 ปี',
    pi_text: [
      'พัฒนาการ',
      'โภชนาการ',
      'คัดกรองสายตา',
      'ประเมินสุขภาพช่องปากและฟัน',
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'ฟังผลเลือด', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z001', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z135', is_primary: 0, gender: 'ALL' },
    ],
    labs: [
      {
        labcode: '002', // HCT
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '002,E67',
      },
    ],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 6-12 ปี',
    priority: 50,
    age_min_months: 72,
    age_max_months: 155,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 6-12 ปี',
    pi_text: [
      'ประเมินพัฒนาการ',
      'โภชนาการ',
      'คัดกรองสายตา',
      'ประเมินสุขภาพช่องปากและฟัน',
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z001', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z135', is_primary: 0, gender: 'ALL' },
    ],
    labs: [],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 13-29 ปี',
    priority: 60,
    age_min_months: 156,
    age_max_months: 359,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 13-29 ปี',
    pi_text: [
      'ประเมินสุขภาพช่องปากและฟัน',
      'วัคซีนตามเกณฑ์อายุ',
      'คัดกรองโลหิตจาง',
      'ประเมิน 2Q 8Q 9Q',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'ฟังผลเลือด', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z000', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z133', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z018', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z130', is_primary: 0, gender: '2' }, // เพิ่มเฉพาะผู้หญิง
    ],
    labs: [
      {
        labcode: '001', // CBC เฉพาะเพศหญิง อายุ 13-24 ปี (156-299 เดือน)
        gender: '2',
        age_min_months: 156,
        age_max_months: 299,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '001,D98',
      },
    ],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 30-34 ปี',
    priority: 70,
    age_min_months: 360,
    age_max_months: 419,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 30-34 ปี',
    pi_text: [
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมิน 2Q 8Q 9Q',
      'คัดกรองมะเร็งปากมดลูก',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z000', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z133', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z130', is_primary: 0, gender: '2' },
      { icd10: 'Z124', is_primary: 0, gender: '2' },
      { icd10: 'Z014', is_primary: 0, gender: '2' },
    ],
    labs: [
      {
        labcode: '830', // HPV DNA เฉพาะหญิง ทำทุก 5 ปี
        gender: '2',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '830,846',
      },
    ],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 35-49 ปี',
    priority: 80,
    age_min_months: 420,
    age_max_months: 599,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 35-49 ปี',
    pi_text: [
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมิน 2Q 8Q 9Q',
      'คัดกรองมะเร็งปากมดลูก',
      'คัดกรองโรคเรื้อรังไม่ติดต่อ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'ฟังผลเลือด', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z000', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z133', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z131', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z115', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z018', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z130', is_primary: 0, gender: '2' },
      { icd10: 'Z124', is_primary: 0, gender: '2' },
      { icd10: 'Z014', is_primary: 0, gender: '2' },
    ],
    labs: [
      {
        labcode: '830', // HPV DNA เฉพาะหญิง ทุก 5 ปี
        gender: '2',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '830,846',
      },
      {
        labcode: '028', // FBS
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '028',
      },
      {
        labcode: '035', // Total cholesterol ทุก 5 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '035,E01',
      },
      {
        labcode: '036', // HDL ทุก 5 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '036,E02',
      },
      {
        labcode: '070', // HBsAg 1 ครั้งในชีวิต
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'LIFETIME',
        cooldown_value: 0,
        history_labcodes: '070,583,D63',
      },
      {
        labcode: 'D64', // HCV Ab (Screening)- STRIP
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '224,D64',
      },
    ],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 50-59 ปี',
    priority: 90,
    age_min_months: 600,
    age_max_months: 719,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 50-59 ปี',
    pi_text: [
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมิน 2Q 8Q 9Q',
      'คัดกรองโรคเรื้อรังไม่ติดต่อ',
      'คัดกรองมะเร็งลำไส้',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'ฟังผลเลือด', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z000', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z133', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z131', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z115', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z018', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z121', is_primary: 0, gender: 'ALL' },
    ],
    labs: [
      {
        labcode: '830', // HPV DNA เฉพาะหญิง ทุก 5 ปี
        gender: '2',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '830,846',
      },
      {
        labcode: '028', // FBS
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '028',
      },
      {
        labcode: '035', // Total cholesterol ทุก 5 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '035,E01',
      },
      {
        labcode: '036', // HDL ทุก 5 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '036,E02',
      },
      {
        labcode: '070', // HBsAg 1 ครั้งในชีวิต
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'LIFETIME',
        cooldown_value: 0,
        history_labcodes: '070,583,D63',
      },
      {
        labcode: 'D64', // HCV Ab (Screening)- STRIP
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '224,D64',
      },
      {
        labcode: '212', // Stool occult blood ทุก 2 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 2,
        history_labcodes: '212,546',
      },
    ],
    oprt: [],
  },
  {
    rule_name: 'ตรวจสุขภาพ วัย 60 ปีขึ้นไป',
    priority: 100,
    age_min_months: 720,
    age_max_months: null,
    gender: 'ALL',
    cc_text: 'ตรวจสุขภาพตามกลุ่มวัย 60 ปี ขึ้นไป',
    pi_text: [
      'วัคซีนตามเกณฑ์อายุ',
      'ประเมิน 2Q 8Q 9Q',
      'คัดกรองโรคเรื้อรังไม่ติดต่อ',
      'คัดกรองมะเร็งลำไส้',
      'ประเมิน ADL ผู้สูงอายุ',
      'ประเมินความเสี่ยง ไม่พบความเสี่ยง',
    ].join('\n'),
    pe_text: ['ตรวจร่างกาย', 'ฟังผลเลือด', 'พบแพทย์'].join('\n'),
    advice_text: '',
    dx: [
      { icd10: 'Z000', is_primary: 1, gender: 'ALL' },
      { icd10: 'Z133', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z115', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z018', is_primary: 0, gender: 'ALL' },
      { icd10: 'Z121', is_primary: 0, gender: 'ALL' },
    ],
    labs: [
      {
        labcode: '035', // Total cholesterol ทุก 5 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '035,E01',
      },
      {
        labcode: '036', // HDL ทุก 5 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 5,
        history_labcodes: '036,E02',
      },
      {
        labcode: '070', // HBsAg 1 ครั้งในชีวิต
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'LIFETIME',
        cooldown_value: 0,
        history_labcodes: '070,583,D63',
      },
      {
        labcode: 'D64', // HCV Ab (Screening)- STRIP
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'NONE',
        cooldown_value: 0,
        history_labcodes: '224,D64',
      },
      {
        labcode: '212', // Stool occult blood ทุก 2 ปี
        gender: 'ALL',
        age_min_months: null,
        age_max_months: null,
        cooldown_type: 'CALENDAR_YEARS',
        cooldown_value: 2,
        history_labcodes: '212,546',
      },
    ],
    oprt: [],
  },
];

/* ============================================================================
 * Pure Utility & Evaluation Functions
 * ============================================================================ */

function isTableMissingError(err) {
  return Boolean(err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146));
}

function normalizeGender(val) {
  const s = String(val ?? '').trim().toUpperCase();
  if (s === '1' || s === 'M' || s === 'MALE' || s === 'ชาย') return '1';
  if (s === '2' || s === 'F' || s === 'FEMALE' || s === 'หญิง') return '2';
  return 'ALL';
}

function genderMatches(ruleGender, patientGender) {
  const rg = String(ruleGender || 'ALL').trim().toUpperCase();
  if (rg === 'ALL' || rg === '') return true;
  return rg === normalizeGender(patientGender);
}

function ageMatches(minMonths, maxMonths, ageMonths) {
  if (ageMonths === null || ageMonths === undefined || Number.isNaN(Number(ageMonths))) return false;
  const age = Number(ageMonths);
  if (minMonths !== null && minMonths !== undefined && minMonths !== '' && age < Number(minMonths)) return false;
  if (maxMonths !== null && maxMonths !== undefined && maxMonths !== '' && age > Number(maxMonths)) return false;
  return true;
}

function computeAgeMonths(brthdate, refDate = null) {
  if (!brthdate || String(brthdate).startsWith('0000')) return null;
  const birth = moment.tz(String(brthdate).slice(0, 10), 'YYYY-MM-DD', TZ);
  if (!birth.isValid()) return null;
  const ref = refDate ? moment.tz(String(refDate).slice(0, 10), 'YYYY-MM-DD', TZ) : moment().tz(TZ);
  const diff = ref.diff(birth, 'months');
  return diff < 0 ? 0 : diff;
}

/**
 * แบ่งข้อความเป็นแถวละไม่เกิน maxLen ตัวอักษร (สำหรับ hi.symptm / hi.pillness / hi.sign ที่เป็น VARCHAR(40))
 */
function splitToMaxLen(text, maxLen = 40) {
  if (!text) return [];
  const out = [];
  const rawLines = String(text).replace(/\r\n/g, '\n').split('\n');
  for (const raw of rawLines) {
    let line = raw.trim();
    if (!line) continue;
    while (line.length > maxLen) {
      let cut = line.lastIndexOf(' ', maxLen);
      if (cut < Math.floor(maxLen * 0.4)) cut = maxLen;
      out.push(line.slice(0, cut).trim());
      line = line.slice(cut).trim();
    }
    if (line) out.push(line);
  }
  return out;
}

/**
 * คำนวณราคา Lab ตามสูตร HI จริง:
 * - auto_ptright: ถ้า pttype อยู่ใน lab.ptright (คั่นด้วย ,) -> pricelab, ไม่อยู่ -> pricelabcgd (fallback pricelab ถ้า 0)
 * - pricelabcgd: ใช้ pricelabcgd (fallback pricelab ถ้า 0)
 * - pricelab: ใช้ pricelab
 */
function computeLabPrice(labRow, pttype, labPriceMode = 'auto_ptright', priceOverride = null) {
  if (priceOverride !== null && priceOverride !== undefined && priceOverride !== '') {
    return Number(priceOverride) || 0;
  }
  if (!labRow) return 0;
  const pricelab = Number(labRow.pricelab ?? 0);
  const pricelabcgd = Number(labRow.pricelabcgd ?? 0);
  const mode = String(labPriceMode || 'auto_ptright').toLowerCase();

  if (mode === 'pricelab') return pricelab;
  if (mode === 'pricelabcgd') return pricelabcgd > 0 ? pricelabcgd : pricelab;

  // auto_ptright (ตาม his.route.js บรรทัด 202)
  const ptrightList = String(labRow.ptright ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (ptrightList.includes(String(pttype ?? '').trim())) {
    return pricelab;
  }
  return pricelabcgd > 0 ? pricelabcgd : pricelab;
}

/**
 * ตรวจสอบเงื่อนไข Cooldown ของ Lab จากวันที่ตรวจล่าสุด (latestSendDate = 'YYYY-MM-DD' หรือ null)
 * คืนค่า { allowed: boolean, reason: string }
 */
function checkLabCooldown(labRule, latestSendDate, refDate = null) {
  const type = String(labRule.cooldown_type || 'NONE').toUpperCase();
  const val = Number(labRule.cooldown_value || 0);

  if (type === 'NONE' || !latestSendDate || String(latestSendDate).startsWith('0000')) {
    return { allowed: true, reason: '' };
  }

  const last = moment.tz(String(latestSendDate).slice(0, 10), 'YYYY-MM-DD', TZ);
  if (!last.isValid()) return { allowed: true, reason: '' };

  const ref = refDate ? moment.tz(String(refDate).slice(0, 10), 'YYYY-MM-DD', TZ) : moment().tz(TZ);
  const lastThaiYear = last.year() + 543;
  const lastStr = `${last.format('DD/MM')}/${lastThaiYear}`;

  if (type === 'LIFETIME') {
    return { allowed: false, reason: `เคยตรวจแล้วในชีวิตนี้เมื่อ ${lastStr}` };
  }

  if (type === 'CALENDAR_YEARS' && val > 0) {
    // เช่น ทุก 5 ปี: ปีปัจจุบัน 2569 (2026) - ปีที่ตรวจ 2565 (2022) = 4 < 5 => ข้าม (ตรงกับเกณฑ์ 2565-2569)
    // เช่น ทุก 2 ปี: ปีปัจจุบัน 2569 (2026) - ปีที่ตรวจ 2568 (2025) = 1 < 2 => ข้าม (ตรงกับเกณฑ์ ตั้งแต่ปี 2568)
    const yearDiff = ref.year() - last.year();
    if (yearDiff < val) {
      return { allowed: false, reason: `เคยตรวจเมื่อ ${lastStr} (อยู่ในรอบ ${val} ปีปฏิทิน)` };
    }
    return { allowed: true, reason: '' };
  }

  if (type === 'YEARS' && val > 0) {
    const yearsElapsed = ref.diff(last, 'years', true);
    if (yearsElapsed < val) {
      return { allowed: false, reason: `เคยตรวจเมื่อ ${lastStr} (ยังไม่ครบ ${val} ปี)` };
    }
    return { allowed: true, reason: '' };
  }

  if (type === 'DAYS' && val > 0) {
    const daysElapsed = ref.diff(last, 'days');
    if (daysElapsed < val) {
      return { allowed: false, reason: `เคยตรวจเมื่อ ${lastStr} (ยังไม่ครบ ${val} วัน)` };
    }
    return { allowed: true, reason: '' };
  }

  return { allowed: true, reason: '' };
}

function getHistoryLabCodeList(labRule) {
  const raw = String(labRule.history_labcodes || '').trim();
  const list = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  const main = String(labRule.labcode || '').trim();
  if (main && !list.includes(main)) list.unshift(main);
  return list;
}

/**
 * Pure Evaluator: ประเมิน Pattern กับข้อมูลผู้ป่วยและประวัติ Lab -> คืนแผนการลงข้อมูลทั้งหมด
 */
function evaluateRulesPure(pattern, rules, patient, labHistoryMap = {}, labMasterMap = {}, icdMasterMap = {}, refDate = null) {
  const gender = normalizeGender(patient.gender ?? patient.male);
  const ageMonths =
    patient.age_months !== undefined && patient.age_months !== null
      ? Number(patient.age_months)
      : computeAgeMonths(patient.brthdate, refDate);

  const effectivePttype = (pattern.override_pttype && String(pattern.override_pttype).trim())
    ? String(pattern.override_pttype).trim()
    : String(patient.pttype || '').trim();

  // เรียงตาม priority น้อยไปมาก แล้วเลือก rule แรกที่ active และ match ช่วงอายุ+เพศ
  const sortedRules = [...(rules || [])]
    .filter((r) => Number(r.active) === 1)
    .sort((a, b) => (Number(a.priority || 0) - Number(b.priority || 0)) || (Number(a.id || 0) - Number(b.id || 0)));

  const matchedRule = sortedRules.find(
    (r) => genderMatches(r.gender, gender) && ageMatches(r.age_min_months, r.age_max_months, ageMonths)
  ) || null;

  if (!matchedRule) {
    return {
      matched: false,
      effectivePttype,
      ageMonths,
      gender,
      matchedRule: null,
      ccLines: [],
      piLines: [],
      peLines: [],
      adviceText: '',
      dxList: [],
      labsToInsert: [],
      labsSkipped: [],
      oprtToInsert: [],
      incothItems: [],
      totalIncoth: 0,
    };
  }

  const ccLines = splitToMaxLen(matchedRule.cc_text, 40);
  const piLines = splitToMaxLen(matchedRule.pi_text, 40);
  const peLines = splitToMaxLen(matchedRule.pe_text, 40);
  const adviceText = String(matchedRule.advice_text || '').trim().slice(0, 200);

  // Filter DX by gender
  const rawDx = [...(matchedRule.dx || [])]
    .filter((d) => genderMatches(d.gender, gender))
    .sort((a, b) => (Number(b.is_primary || 0) - Number(a.is_primary || 0)) || (Number(a.sort_order || 0) - Number(b.sort_order || 0)));

  const seenDx = new Set();
  const dxList = [];
  for (const d of rawDx) {
    const code = String(d.icd10 || '').trim().toUpperCase();
    if (!code || seenDx.has(code)) continue;
    seenDx.add(code);
    const cnt = dxList.length === 0 ? 1 : (Number(d.is_primary) === 1 ? 1 : 0);
    dxList.push({
      icd10: code,
      icd10name: String(icdMasterMap[code] || '').slice(0, 90),
      cnt,
    });
  }

  // Filter Labs by gender, sub-age range, and cooldown history
  const labsToInsert = [];
  const labsSkipped = [];
  const seenLab = new Set();

  for (const l of (matchedRule.labs || [])) {
    const labcode = String(l.labcode || '').trim();
    if (!labcode || seenLab.has(labcode)) continue;
    const labMaster = labMasterMap[labcode] || null;
    const labname = labMaster ? labMaster.labname : labcode;

    if (!genderMatches(l.gender, gender)) {
      labsSkipped.push({ labcode, labname, reason: `เฉพาะเพศ${l.gender === '2' ? 'หญิง' : 'ชาย'}` });
      continue;
    }
    if (!ageMatches(l.age_min_months, l.age_max_months, ageMonths)) {
      labsSkipped.push({ labcode, labname, reason: `อยู่นอกช่วงอายุเฉพาะรายการ (${l.age_min_months ?? '-'} - ${l.age_max_months ?? '-'} เดือน)` });
      continue;
    }

    // หาวันที่ตรวจล่าสุดจาก history_labcodes ทั้งหมด
    const checkCodes = getHistoryLabCodeList(l);
    let latestDate = null;
    for (const c of checkCodes) {
      const dt = labHistoryMap[c];
      if (dt && (!latestDate || String(dt) > String(latestDate))) {
        latestDate = dt;
      }
    }

    const cd = checkLabCooldown(l, latestDate, refDate);
    if (!cd.allowed) {
      labsSkipped.push({ labcode, labname, reason: cd.reason, last_date: latestDate });
      continue;
    }

    seenLab.add(labcode);
    const price = computeLabPrice(labMaster, effectivePttype, pattern.lab_price_mode, l.price_override);
    labsToInsert.push({
      labcode,
      labname,
      labgroup: (labMaster && labMaster.labgroup) ? String(labMaster.labgroup) : '1',
      cgd: (labMaster && labMaster.cgd) ? String(labMaster.cgd) : '',
      price,
    });
  }

  // Filter OPRT (procedures) by gender
  const oprtToInsert = [];
  for (const op of (matchedRule.oprt || [])) {
    if (!genderMatches(op.gender, gender)) continue;
    const icd9cm = String(op.icd9cm || '').trim();
    if (!icd9cm) continue;
    const qty = Math.max(1, Number(op.qty || 1));
    const charge = Number(op.charge_override || 0);
    oprtToInsert.push({
      icd9cm,
      codeicd9id: String(op.codeicd9id || '').trim(),
      icd9name: String(op.icd9name || '').trim().slice(0, 90),
      qty,
      charge,
      income_code: String(op.income_code || '04').trim() || '04',
    });
  }

  // Build preview incoth list
  const incothItems = [];
  for (const lb of labsToInsert) {
    incothItems.push({
      source: 'LAB',
      labcode: lb.labcode,
      label: lb.labname,
      income: '01',
      cgd: lb.cgd,
      rcptamt: Number(lb.price || 0),
    });
  }
  for (const op of oprtToInsert) {
    if (op.charge > 0) {
      incothItems.push({
        source: 'OPRT',
        icd9cm: op.icd9cm,
        label: op.icd9name || op.icd9cm,
        income: op.income_code,
        cgd: op.icd9cm,
        rcptamt: Number(op.charge * op.qty),
      });
    }
  }
  if (Number(pattern.service_fee_enabled) === 1 && Number(pattern.service_fee_amount) > 0) {
    incothItems.push({
      source: 'SERVICE_FEE',
      label: 'ค่าบริการผู้ป่วยนอก',
      income: String(pattern.service_fee_income || '05').trim() || '05',
      cgd: String(pattern.service_fee_cgd || '55020').trim(),
      rcptamt: Number(pattern.service_fee_amount),
    });
  }
  if (pattern.extra_incoth_json) {
    try {
      const extras = JSON.parse(pattern.extra_incoth_json);
      if (Array.isArray(extras)) {
        for (const ex of extras) {
          if (ex && ex.income && Number(ex.rcptamt) > 0) {
            incothItems.push({
              source: 'EXTRA',
              label: ex.label || `ค่าบริการ (${ex.income})`,
              income: String(ex.income).trim(),
              cgd: String(ex.cgd || '').trim(),
              rcptamt: Number(ex.rcptamt),
            });
          }
        }
      }
    } catch (_) { /* ignore invalid json */ }
  }

  const totalIncoth = incothItems.reduce((sum, item) => sum + Number(item.rcptamt || 0), 0);

  return {
    matched: true,
    effectivePttype,
    ageMonths,
    gender,
    matchedRule: {
      id: matchedRule.id,
      rule_name: matchedRule.rule_name,
      age_min_months: matchedRule.age_min_months,
      age_max_months: matchedRule.age_max_months,
    },
    ccLines,
    piLines,
    peLines,
    adviceText,
    dxList,
    labsToInsert,
    labsSkipped,
    oprtToInsert,
    incothItems,
    totalIncoth: Number(totalIncoth.toFixed(2)),
  };
}

/* ============================================================================
 * Database Helpers
 * ============================================================================ */

function getDayTableName(dateObj = null) {
  const m = dateObj ? moment.tz(dateObj, TZ) : moment().tz(TZ);
  const dd = m.format('DD');
  const mm = m.format('MM');
  const yy = String(m.year() + 543).slice(-2);
  const table = `o${dd}${mm}${yy}`;
  if (!/^o\d{6}$/.test(table)) throw new Error('invalid day table');
  return `hi.${table}`;
}

async function getActivePatternByClinic(cln) {
  if (!cln) return null;
  try {
    const [rows] = await db_.promise().query(
      `SELECT * FROM kios_auto_visit_patterns WHERE cln = ? AND active = 1 ORDER BY id ASC LIMIT 1`,
      [String(cln).trim()]
    );
    return rows[0] || null;
  } catch (err) {
    if (isTableMissingError(err)) return null;
    console.error('[auto_visit] getActivePatternByClinic error:', err.message);
    return null;
  }
}

async function loadPatternFull(patternId) {
  const pool = db_.promise();
  const [pRows] = await pool.query(`SELECT * FROM kios_auto_visit_patterns WHERE id = ? AND active >= 0 LIMIT 1`, [patternId]);
  if (!pRows.length) return null;
  const pattern = pRows[0];

  const [rules] = await pool.query(
    `SELECT * FROM kios_auto_visit_rules WHERE pattern_id = ? AND active >= 0 ORDER BY priority ASC, id ASC`,
    [pattern.id]
  );

  if (rules.length === 0) {
    return { pattern, rules: [] };
  }

  const ruleIds = rules.map((r) => r.id);
  const [dxRows] = await pool.query(
    `SELECT * FROM kios_auto_visit_rule_dx WHERE rule_id IN (?) ORDER BY sort_order ASC, id ASC`,
    [ruleIds]
  );
  const [labRows] = await pool.query(
    `SELECT * FROM kios_auto_visit_rule_labs WHERE rule_id IN (?) ORDER BY sort_order ASC, id ASC`,
    [ruleIds]
  );
  const [oprtRows] = await pool.query(
    `SELECT * FROM kios_auto_visit_rule_oprt WHERE rule_id IN (?) ORDER BY sort_order ASC, id ASC`,
    [ruleIds]
  );

  const dxByRule = new Map();
  for (const d of dxRows) {
    if (!dxByRule.has(d.rule_id)) dxByRule.set(d.rule_id, []);
    dxByRule.get(d.rule_id).push(d);
  }
  const labByRule = new Map();
  for (const l of labRows) {
    if (!labByRule.has(l.rule_id)) labByRule.set(l.rule_id, []);
    labByRule.get(l.rule_id).push(l);
  }
  const oprtByRule = new Map();
  for (const o of oprtRows) {
    if (!oprtByRule.has(o.rule_id)) oprtByRule.set(o.rule_id, []);
    oprtByRule.get(o.rule_id).push(o);
  }

  const fullRules = rules.map((r) => ({
    ...r,
    dx: dxByRule.get(r.id) || [],
    labs: labByRule.get(r.id) || [],
    oprt: oprtByRule.get(r.id) || [],
  }));

  return { pattern, rules: fullRules };
}

async function fetchMasterAndHistoryMaps(rules, hn = null) {
  const pool = db_.promise();
  const icdCodes = new Set();
  const labCodes = new Set();
  const historyLabCodes = new Set();

  for (const r of rules) {
    for (const d of (r.dx || [])) {
      if (d.icd10) icdCodes.add(String(d.icd10).trim().toUpperCase());
    }
    for (const l of (r.labs || [])) {
      if (l.labcode) labCodes.add(String(l.labcode).trim());
      for (const hc of getHistoryLabCodeList(l)) historyLabCodes.add(hc);
    }
  }

  const icdMasterMap = {};
  if (icdCodes.size > 0) {
    const [rows] = await pool.query(`SELECT icd10, icd10name FROM hi.icd101 WHERE icd10 IN (?)`, [[...icdCodes]]);
    for (const r of rows) icdMasterMap[String(r.icd10).trim().toUpperCase()] = r.icd10name || '';
  }

  const labMasterMap = {};
  if (labCodes.size > 0) {
    const [rows] = await pool.query(
      `SELECT labcode, labname, pricelab, pricelabcgd, ptright, labgroup, cgd FROM hi.lab WHERE labcode IN (?)`,
      [[...labCodes]]
    );
    for (const r of rows) labMasterMap[String(r.labcode).trim()] = r;
  }

  const labHistoryMap = {};
  if (hn && historyLabCodes.size > 0) {
    const [rows] = await pool.query(
      `SELECT labcode, MAX(senddate) AS last_date
       FROM hi.lbbk
       WHERE hn = ? AND labcode IN (?) AND senddate > '0000-00-00'
       GROUP BY labcode`,
      [hn, [...historyLabCodes]]
    );
    for (const r of rows) {
      if (r.last_date) labHistoryMap[String(r.labcode).trim()] = String(r.last_date).slice(0, 10);
    }
  }

  return { icdMasterMap, labMasterMap, labHistoryMap };
}

/**
 * Dry-run Simulator (ใช้ในหน้า Admin เพื่อทดสอบก่อนเปิดใช้งานจริง)
 */
async function simulatePattern(patternId, params = {}) {
  const loaded = await loadPatternFull(patternId);
  if (!loaded) throw new Error('ไม่พบ Pattern ที่ระบุ');

  const pool = db_.promise();
  let patient = {
    hn: params.hn || null,
    fullname: params.fullname || 'ผู้ป่วยจำลอง',
    brthdate: params.brthdate || null,
    gender: params.gender || '1',
    pttype: params.pttype || loaded.pattern.override_pttype || '95',
    age_months: null,
  };

  if (params.hn) {
    const [ptRows] = await pool.query(
      `SELECT hn, fname, lname, male, brthdate, pttype FROM hi.pt WHERE hn = ? LIMIT 1`,
      [params.hn]
    );
    if (!ptRows.length) throw new Error(`ไม่พบ HN ${params.hn} ในฐานข้อมูลผู้ป่วย`);
    const pt = ptRows[0];
    patient = {
      hn: pt.hn,
      fullname: `${pt.fname || ''} ${pt.lname || ''}`.trim(),
      brthdate: pt.brthdate,
      gender: pt.male,
      pttype: params.pttype || pt.pttype,
      age_months: computeAgeMonths(pt.brthdate, params.ref_date || null),
    };
  } else if (params.age_months !== undefined && params.age_months !== null && params.age_months !== '') {
    patient.age_months = Number(params.age_months);
  } else if (params.age_years !== undefined && params.age_years !== null && params.age_years !== '') {
    patient.age_months = Math.round(Number(params.age_years) * 12);
  }

  const { icdMasterMap, labMasterMap, labHistoryMap } = await fetchMasterAndHistoryMaps(loaded.rules, patient.hn);
  const evaluation = evaluateRulesPure(
    loaded.pattern,
    loaded.rules,
    patient,
    labHistoryMap,
    labMasterMap,
    icdMasterMap,
    params.ref_date || null
  );

  return {
    pattern: {
      id: loaded.pattern.id,
      pattern_code: loaded.pattern.pattern_code,
      pattern_name: loaded.pattern.pattern_name,
      cln: loaded.pattern.cln,
      override_pttype: loaded.pattern.override_pttype,
      auto_ovstost: loaded.pattern.auto_ovstost,
      service_type: loaded.pattern.service_type,
    },
    patient,
    labHistoryMap,
    evaluation,
  };
}

/**
 * ทำงาน Auto-Insert ข้อมูลทางคลินิก + Lab + incoth + ปิด ovstost = 1 ใน Transaction เดียว
 * เรียกหลังลงทะเบียน hi.ovst ได้ VN แล้ว
 */
async function executeAutoVisit({ vn, hn, cln, pttype, vstdttm, date, time, register }) {
  if (!vn || !hn || !cln) return { executed: false, reason: 'missing_params' };

  const activePattern = await getActivePatternByClinic(cln);
  if (!activePattern) return { executed: false, reason: 'no_active_pattern' };

  const loaded = await loadPatternFull(activePattern.id);
  if (!loaded || loaded.rules.length === 0) {
    return { executed: false, reason: 'pattern_has_no_rules', pattern_id: activePattern.id };
  }

  const pool = db_.promise();

  // ป้องกันรันซ้ำใน VN เดิม
  try {
    const [existingLog] = await pool.query(`SELECT id, status FROM kios_auto_visit_logs WHERE vn = ? LIMIT 1`, [vn]);
    if (existingLog.length > 0) {
      return { executed: false, reason: 'already_executed', vn };
    }
  } catch (err) {
    if (isTableMissingError(err)) return { executed: false, reason: 'tables_not_ready' };
    throw err;
  }

  // ดึงข้อมูลผู้ป่วยจาก hi.pt เพื่อคำนวณอายุ (เดือน) และเพศอย่างแม่นยำ
  const [ptRows] = await pool.query(`SELECT hn, male, brthdate, pttype FROM hi.pt WHERE hn = ? LIMIT 1`, [hn]);
  if (!ptRows.length) return { executed: false, reason: 'patient_not_found' };
  const pt = ptRows[0];

  const nowMoment = vstdttm ? moment.tz(vstdttm, 'YYYY-MM-DD HH:mm:ss', TZ) : moment().tz(TZ);
  const vstDateStr = date || nowMoment.format('YYYY-MM-DD');
  const vstTimeInt = parseInt(String(time || nowMoment.format('HHmm')).replace(':', '').slice(0, 4), 10) || parseInt(nowMoment.format('HHmm'), 10);
  const vstDttmStr = vstdttm || nowMoment.format('YYYY-MM-DD HH:mm:ss');

  const patient = {
    hn,
    brthdate: pt.brthdate,
    gender: pt.male,
    pttype: pttype || pt.pttype,
    age_months: computeAgeMonths(pt.brthdate, vstDateStr),
  };

  const { icdMasterMap, labMasterMap, labHistoryMap } = await fetchMasterAndHistoryMaps(loaded.rules, hn);
  const evalResult = evaluateRulesPure(loaded.pattern, loaded.rules, patient, labHistoryMap, labMasterMap, icdMasterMap, vstDateStr);

  if (!evalResult.matched) {
    await pool.query(
      `INSERT IGNORE INTO kios_auto_visit_logs
        (vn, hn, cln, pttype, pattern_id, age_months, gender, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'SKIPPED', ?)`,
      [vn, hn, cln, evalResult.effectivePttype, loaded.pattern.id, evalResult.ageMonths, evalResult.gender, 'ไม่พบ Rule ที่ตรงกับอายุและเพศ']
    );
    return { executed: false, reason: 'no_matching_rule', evaluation: evalResult };
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const effPttype = evalResult.effectivePttype;
    const pat = loaded.pattern;
    const dctCode = String(pat.default_dct || '').trim();

    // 1. C.C. -> hi.symptm
    for (const line of evalResult.ccLines) {
      await conn.execute(`INSERT INTO hi.symptm (vn, symptom, consultid) VALUES (?, ?, 0)`, [vn, line]);
    }

    // 2. P.I. -> hi.pillness
    for (const line of evalResult.piLines) {
      await conn.execute(`INSERT INTO hi.pillness (vn, pillness, consultid) VALUES (?, ?, 0)`, [vn, line]);
    }

    // 3. P.E. -> hi.sign
    for (const line of evalResult.peLines) {
      await conn.execute(`INSERT INTO hi.sign (vn, an, sign, consultid) VALUES (?, 0, ?, 0)`, [vn, line]);
    }

    // 4. คำแนะนำ -> hi.visitadvice
    if (evalResult.adviceText) {
      await conn.execute(`INSERT INTO hi.visitadvice (vn, an, advice) VALUES (?, 0, ?)`, [vn, evalResult.adviceText]);
    }

    // 5. ICD-10 -> hi.ovstdx
    for (const dx of evalResult.dxList) {
      await conn.execute(
        `INSERT INTO hi.ovstdx (vn, icd10, icd10name, cnt, consultid) VALUES (?, ?, ?, ?, 0)`,
        [vn, dx.icd10, dx.icd10name, dx.cnt]
      );
    }

    // 6. Labs -> hi.lbbk + hi.incoth (income = '01')
    const insertedLabs = [];
    let totalIncothActual = 0;
    const requestBy = String(pat.lab_request_by || `AUTO/${cln}`).slice(0, 100);
    const labFinish = Number(pat.lab_auto_finish) === 1 ? 1 : 0;

    for (const lb of evalResult.labsToInsert) {
      const [lbRes] = await conn.execute(
        `INSERT INTO hi.lbbk
          (vn, an, hn, vstdttm, labcode, senddate, sendtime, pttype, requestby, labgroup, finish)
         VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [vn, hn, vstDttmStr, lb.labcode, vstDateStr, vstTimeInt, effPttype, requestBy, lb.labgroup, labFinish]
      );
      const ln = lbRes.insertId;
      const amt = Number(lb.price || 0);

      await conn.execute(
        `INSERT INTO hi.incoth
          (vn, an, date, time, income, pttype, paidst, rcptno, rcptamt, recno, cgd, ln, codecheck)
         VALUES (?, 0, ?, ?, '01', ?, '', 0, ?, 0, ?, '', ?)`,
        [vn, vstDateStr, vstTimeInt, effPttype, amt, lb.cgd || '', String(ln)]
      );
      totalIncothActual += amt;
      insertedLabs.push({ ln, labcode: lb.labcode, labname: lb.labname, price: amt });
    }

    // 7. Procedures -> hi.oprt + hi.incoth (ถ้ามี)
    for (const op of evalResult.oprtToInsert) {
      await conn.execute(
        `INSERT INTO hi.oprt
          (vn, opdttm, an, icd9cm, icd9name, dct, orno, charge, oppnote, rcptno, codeicd9id, qty, starttime, endtime)
         VALUES (?, ?, 0, ?, ?, ?, 0, ?, '', 0, ?, ?, ?, ?)`,
        [vn, vstDttmStr, op.icd9cm, op.icd9name, dctCode, Math.round(op.charge), op.codeicd9id, op.qty, vstDttmStr, vstDttmStr]
      );
      const opAmt = Number(op.charge * op.qty);
      if (opAmt > 0) {
        await conn.execute(
          `INSERT INTO hi.incoth
            (vn, an, date, time, income, pttype, paidst, rcptno, rcptamt, recno, cgd, ln, codecheck)
           VALUES (?, 0, ?, ?, ?, ?, '', 0, ?, 0, ?, ?, '0')`,
          [vn, vstDateStr, vstTimeInt, op.income_code, effPttype, opAmt, op.icd9cm, String(op.qty)]
        );
        totalIncothActual += opAmt;
      }
    }

    // 8. ค่าบริการผู้ป่วยนอก / รายการ incoth เพิ่มเติม (ถ้าเปิดใช้งาน)
    for (const item of evalResult.incothItems) {
      if (item.source === 'SERVICE_FEE' || item.source === 'EXTRA') {
        const amt = Number(item.rcptamt || 0);
        if (amt > 0) {
          await conn.execute(
            `INSERT INTO hi.incoth
              (vn, an, date, time, income, pttype, paidst, rcptno, rcptamt, recno, cgd, ln, codecheck)
             VALUES (?, 0, ?, ?, ?, ?, '', 0, ?, 0, ?, '', '')`,
            [vn, vstDateStr, vstTimeInt, item.income, effPttype, amt, item.cgd || '']
          );
          totalIncothActual += amt;
        }
      }
    }

    // 9. อัปเดตตารางประจำวัน oDDMMYY (lab = 1 ถ้ามี Lab, dct ถ้าตั้งค่า)
    try {
      const tableDay = getDayTableName(nowMoment);
      const daySets = [];
      const dayVals = [];
      if (insertedLabs.length > 0) {
        daySets.push(`lab = '1'`);
      }
      if (dctCode) {
        daySets.push(`dct = ?`);
        dayVals.push(dctCode);
      }
      if (daySets.length > 0) {
        dayVals.push(vn);
        await conn.execute(`UPDATE ${tableDay} SET ${daySets.join(', ')} WHERE vn = ?`, dayVals);
      }
    } catch (dayErr) {
      console.warn('[auto_visit] update day table warning:', dayErr.message);
    }

    // 10. อัปเดต hi.ovst (ovstost = 1 กลับบ้าน, dct ถ้าตั้งค่า)
    const ovstSets = [];
    const ovstVals = [];
    if (pat.auto_ovstost !== null && pat.auto_ovstost !== undefined && pat.auto_ovstost !== '') {
      ovstSets.push(`ovstost = ?`);
      ovstVals.push(Number(pat.auto_ovstost));
    }
    if (dctCode) {
      ovstSets.push(`dct = ?`);
      ovstVals.push(dctCode);
    }
    if (ovstSets.length > 0) {
      ovstVals.push(vn);
      await conn.execute(`UPDATE hi.ovst SET ${ovstSets.join(', ')} WHERE vn = ?`, ovstVals);
    }

    // 11. บันทึก Audit Log
    await conn.execute(
      `INSERT INTO kios_auto_visit_logs
        (vn, hn, cln, pttype, pattern_id, rule_id, rule_name, age_months, gender,
         inserted_dx_json, inserted_labs_json, skipped_labs_json, inserted_oprt_json, total_incoth, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUCCESS')`,
      [
        vn,
        hn,
        cln,
        effPttype,
        pat.id,
        evalResult.matchedRule.id,
        evalResult.matchedRule.rule_name,
        evalResult.ageMonths,
        evalResult.gender,
        JSON.stringify(evalResult.dxList),
        JSON.stringify(insertedLabs),
        JSON.stringify(evalResult.labsSkipped),
        JSON.stringify(evalResult.oprtToInsert),
        Number(totalIncothActual.toFixed(2)),
      ]
    );

    await conn.commit();
    return {
      executed: true,
      vn,
      pattern_id: pat.id,
      rule_id: evalResult.matchedRule.id,
      rule_name: evalResult.matchedRule.rule_name,
      dx_count: evalResult.dxList.length,
      lab_count: insertedLabs.length,
      skipped_lab_count: evalResult.labsSkipped.length,
      total_incoth: Number(totalIncothActual.toFixed(2)),
    };
  } catch (err) {
    await conn.rollback();
    console.error('[auto_visit] executeAutoVisit rollback error:', err.message);
    try {
      await pool.query(
        `INSERT IGNORE INTO kios_auto_visit_logs
          (vn, hn, cln, pttype, pattern_id, rule_id, rule_name, age_months, gender, status, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ERROR', ?)`,
        [
          vn,
          hn,
          cln,
          evalResult.effectivePttype,
          loaded.pattern.id,
          evalResult.matchedRule?.id || null,
          evalResult.matchedRule?.rule_name || null,
          evalResult.ageMonths,
          evalResult.gender,
          err.message,
        ]
      );
    } catch (_) { /* ignore log error */ }
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Seed แพทเทิร์นตั้งต้นคลินิก Z6100 (10 กลุ่มวัยจาก PDF) แบบ idempotent
 */
async function seedZ6100Pattern(forceReplaceRules = false) {
  const pool = db_.promise();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    let patternId = null;
    const [existing] = await conn.execute(
      `SELECT id FROM kios_auto_visit_patterns WHERE pattern_code = ? LIMIT 1`,
      [DEFAULT_Z6100_PATTERN.pattern_code]
    );

    if (existing.length > 0) {
      patternId = existing[0].id;
      await conn.execute(
        `UPDATE kios_auto_visit_patterns SET active = 1 WHERE id = ?`,
        [patternId]
      );
    } else {
      const p = DEFAULT_Z6100_PATTERN;
      const [ins] = await conn.execute(
        `INSERT INTO kios_auto_visit_patterns
          (pattern_code, pattern_name, cln, override_pttype, auto_ovstost, default_dct, service_type,
           lab_request_by, lab_auto_finish, lab_price_mode, service_fee_enabled, service_fee_income,
           service_fee_cgd, service_fee_amount, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.pattern_code, p.pattern_name, p.cln, p.override_pttype, p.auto_ovstost, p.default_dct,
          p.service_type, p.lab_request_by, p.lab_auto_finish, p.lab_price_mode, p.service_fee_enabled,
          p.service_fee_income, p.service_fee_cgd, p.service_fee_amount, p.active,
        ]
      );
      patternId = ins.insertId;
    }

    const [existingRules] = await conn.execute(
      `SELECT id FROM kios_auto_visit_rules WHERE pattern_id = ? AND active >= 0`,
      [patternId]
    );

    if (existingRules.length > 0 && !forceReplaceRules) {
      await conn.commit();
      return { ok: true, pattern_id: patternId, seeded: false, rule_count: existingRules.length };
    }

    if (existingRules.length > 0 && forceReplaceRules) {
      const ids = existingRules.map((r) => r.id);
      try {
        await conn.query(`DELETE FROM kios_auto_visit_rule_dx WHERE rule_id IN (?)`, [ids]);
        await conn.query(`DELETE FROM kios_auto_visit_rule_labs WHERE rule_id IN (?)`, [ids]);
        await conn.query(`DELETE FROM kios_auto_visit_rule_oprt WHERE rule_id IN (?)`, [ids]);
        await conn.query(`DELETE FROM kios_auto_visit_rules WHERE id IN (?)`, [ids]);
      } catch (delErr) {
        if (delErr && (delErr.code === 'ER_TABLEACCESS_DENIED_ERROR' || delErr.errno === 1142)) {
          await conn.query(`UPDATE kios_auto_visit_rules SET active = -1 WHERE id IN (?)`, [ids]);
        } else {
          throw delErr;
        }
      }
    }

    for (const rule of DEFAULT_Z6100_RULES) {
      const [rIns] = await conn.execute(
        `INSERT INTO kios_auto_visit_rules
          (pattern_id, rule_name, priority, age_min_months, age_max_months, gender, cc_text, pi_text, pe_text, advice_text, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          patternId, rule.rule_name, rule.priority, rule.age_min_months, rule.age_max_months,
          rule.gender, rule.cc_text, rule.pi_text, rule.pe_text, rule.advice_text || null,
        ]
      );
      const ruleId = rIns.insertId;

      for (let i = 0; i < (rule.dx || []).length; i++) {
        const d = rule.dx[i];
        await conn.execute(
          `INSERT INTO kios_auto_visit_rule_dx (rule_id, icd10, is_primary, gender, sort_order) VALUES (?, ?, ?, ?, ?)`,
          [ruleId, d.icd10, d.is_primary ? 1 : 0, d.gender || 'ALL', i + 1]
        );
      }

      for (let i = 0; i < (rule.labs || []).length; i++) {
        const l = rule.labs[i];
        await conn.execute(
          `INSERT INTO kios_auto_visit_rule_labs
            (rule_id, labcode, gender, age_min_months, age_max_months, cooldown_type, cooldown_value, history_labcodes, price_override, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ruleId, l.labcode, l.gender || 'ALL',
            l.age_min_months ?? null, l.age_max_months ?? null,
            l.cooldown_type || 'NONE', Number(l.cooldown_value || 0),
            l.history_labcodes || null, l.price_override ?? null, i + 1,
          ]
        );
      }
    }

    await conn.commit();
    return { ok: true, pattern_id: patternId, seeded: true, rule_count: DEFAULT_Z6100_RULES.length };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  DEFAULT_Z6100_PATTERN,
  DEFAULT_Z6100_RULES,
  isTableMissingError,
  normalizeGender,
  computeAgeMonths,
  splitToMaxLen,
  computeLabPrice,
  checkLabCooldown,
  evaluateRulesPure,
  getActivePatternByClinic,
  loadPatternFull,
  simulatePattern,
  executeAutoVisit,
  seedZ6100Pattern,
};
