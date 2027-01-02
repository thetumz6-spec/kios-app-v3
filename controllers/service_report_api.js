const { db_ } = require('./db_config');

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];
const THAI_DAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const KIOSK_REGISTER_CODES = new Set(['116', 'KIOS', 'KIOSK']);

let baseSnapshotCache = null; // { expiresAt, data }

function fmtYmd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addMonthsYmd(baseDate, deltaMonths) {
  const d = new Date(baseDate.getTime());
  d.setMonth(d.getMonth() + deltaMonths);
  return fmtYmd(d);
}

function normalizeKioskName(rawCln) {
  const s = String(rawCln || '').trim();
  if (!s) return 'KIOS_ไม่ระบุตู้';
  let name = '';
  if (s.toUpperCase().startsWith('KIOS_')) {
    name = s.split(':')[0].trim();
  } else if (s.includes(':')) {
    name = s.split(':').slice(1).join(':').trim();
  } else {
    name = s;
  }
  name = name.replace(/\s*\(ReSend\)\s*$/i, '').trim();
  if (!name || name === 'KIOS_' || name === 'KIOS') return 'KIOS_ไม่ระบุชื่อตู้';
  return name;
}

function extractKioskClinic(rawCln) {
  const s = String(rawCln || '').trim();
  if (!s) return '';
  if (s.toUpperCase().startsWith('KIOS_') && s.includes(':')) {
    return s.split(':').slice(1).join(':').trim();
  }
  if (s.includes(':')) {
    return s.split(':')[0].trim();
  }
  return '';
}

function round1(val) {
  return Number(Number(val || 0).toFixed(1));
}

function pct(part, total) {
  if (!total || total <= 0) return 0;
  return Number(((part / total) * 100).toFixed(1));
}

function trendPct(current, baseline) {
  if (!baseline || baseline <= 0) return null;
  return Number((((current - baseline) / baseline) * 100).toFixed(1));
}

function emptyTypeAcc() {
  return { total: 0, slot: 0, normalAppt: 0, walkin: 0, kiosk: 0, staff: 0 };
}

function addVisitToAcc(acc, apptType, isKiosk, weight = 1) {
  acc.total += weight;
  if (apptType === 'slot') acc.slot += weight;
  else if (apptType === 'normal_appt') acc.normalAppt += weight;
  else acc.walkin += weight;
  if (isKiosk) acc.kiosk += weight;
  else acc.staff += weight;
}

async function safeQuery(pool, sql, params = []) {
  try {
    const [rows] = await pool.query(sql, params);
    return rows || [];
  } catch (err) {
    console.warn('[service_report_api] optional query skipped:', err.message);
    return [];
  }
}

async function loadBaseSnapshot(forceRefresh = false) {
  if (!forceRefresh && baseSnapshotCache && baseSnapshotCache.expiresAt > Date.now()) {
    return baseSnapshotCache.data;
  }

  const pool = db_.promise();
  const now = new Date();
  const todayYmd = fmtYmd(now);
  const start6m = addMonthsYmd(now, -6);
  const start3m = addMonthsYmd(now, -3);
  const start1m = addMonthsYmd(now, -1);

  const [ovstRes, kiosRes, oappRes, clnRes, staffRes, holRes, slotClnRows, labAggRows, xryAggRows, oappSvcRows] = await Promise.all([
    pool.query(
      `SELECT vn, hn,
              DATE_FORMAT(vstdttm, '%Y-%m-%d') AS d,
              HOUR(vstdttm) AS hr,
              DAYOFWEEK(vstdttm) AS dow,
              TRIM(COALESCE(cln, '')) AS cln,
              TRIM(COALESCE(register, '')) AS reg
       FROM ovst
       WHERE vstdttm >= ? AND vstdttm < DATE_ADD(?, INTERVAL 1 DAY)`,
      [`${start6m} 00:00:00`, todayYmd]
    ),
    pool.query(
      `SELECT vn, hn,
              DATE_FORMAT(regist_date, '%Y-%m-%d') AS d,
              HOUR(regist_time) AS hr,
              DAYOFWEEK(regist_date) AS dow,
              cln
       FROM kios_pttype_log
       WHERE regist_date >= ? AND regist_date <= ?`,
      [start6m, todayYmd]
    ),
    pool.query(
      `SELECT DATE_FORMAT(fudate, '%Y-%m-%d') AS d,
              hn,
              MAX(CASE WHEN slot_id IS NOT NULL AND slot_id > 0 THEN 1 ELSE 0 END) AS has_slot
       FROM oapp
       WHERE fudate >= ? AND fudate <= ?
         AND NOT (LENGTH(cln) >= 2 AND LEFT(cln, 1) IN ('7','8','2'))
       GROUP BY fudate, hn`,
      [start6m, todayYmd]
    ),
    pool.query(`SELECT TRIM(cln) AS cln, TRIM(dspname) AS dspname, TRIM(namecln) AS namecln FROM cln`),
    pool.query(`SELECT TRIM(staff) AS staff, TRIM(COALESCE(pname,'')) AS pname, TRIM(COALESCE(fname,'')) AS fname, TRIM(COALESCE(lname,'')) AS lname, TRIM(COALESCE(pstn,'')) AS pstn FROM opstaff`),
    pool.query(`SELECT DATE_FORMAT(date, '%Y-%m-%d') AS d FROM holiday WHERE date BETWEEN ? AND ?`, [start6m, todayYmd]),
    safeQuery(pool, `SELECT cln, clinic_name FROM slot_clinic WHERE is_active = 1`),
    safeQuery(
      pool,
      `SELECT DATE_FORMAT(vstdttm, '%Y-%m-%d') AS d,
              HOUR(vstdttm) AS hr,
              COUNT(DISTINCT vn) AS vns,
              COUNT(*) AS orders
       FROM lbbk
       WHERE vstdttm >= ? AND vstdttm < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY d, hr`,
      [`${start6m} 00:00:00`, todayYmd]
    ),
    safeQuery(
      pool,
      `SELECT DATE_FORMAT(vstdate, '%Y-%m-%d') AS d,
              FLOOR(COALESCE(vsttime, 0) / 100) AS hr,
              COUNT(DISTINCT vn) AS vns,
              COUNT(*) AS orders
       FROM xryrqt
       WHERE vstdate >= ? AND vstdate <= ?
       GROUP BY d, hr`,
      [start6m, todayYmd]
    ),
    safeQuery(
      pool,
      `SELECT DATE_FORMAT(fudate, '%Y-%m-%d') AS d,
              FLOOR(COALESCE(futime, 0) / 100) AS hr,
              CASE
                WHEN LENGTH(cln) >= 2 AND LEFT(cln, 1) = '7' THEN 'lab'
                WHEN LENGTH(cln) >= 2 AND LEFT(cln, 1) = '8' THEN 'xray'
                WHEN LENGTH(cln) >= 2 AND LEFT(cln, 1) = '2' THEN 'prcd'
                ELSE 'clinic'
              END AS svc,
              COUNT(DISTINCT CONCAT(fudate, ':', hn)) AS pts
       FROM oapp
       WHERE fudate >= ? AND fudate <= ?
       GROUP BY d, hr, svc`,
      [start6m, todayYmd]
    ),
  ]);

  const ovstRows = ovstRes[0] || [];
  const kiosRows = kiosRes[0] || [];
  const oappRows = oappRes[0] || [];
  const clnRows = clnRes[0] || [];
  const staffRows = staffRes[0] || [];
  const holRows = holRes[0] || [];

  const clinicNameMap = new Map();
  for (const r of clnRows) {
    if (r.cln) clinicNameMap.set(r.cln, r.dspname || r.namecln || r.cln);
  }
  for (const r of slotClnRows) {
    if (r.cln && r.clinic_name) clinicNameMap.set(r.cln, r.clinic_name);
  }
  clinicNameMap.set('LAB', 'ห้องปฏิบัติการ (LAB)');

  const staffNameMap = new Map();
  for (const s of staffRows) {
    if (!s.staff) continue;
    const fullName = `${s.pname}${s.fname} ${s.lname}`.replace(/\s+/g, ' ').trim();
    staffNameMap.set(s.staff, {
      code: s.staff,
      name: fullName || `เจ้าหน้าที่ #${s.staff}`,
      position: s.pstn || '-',
    });
  }

  const holidaySet = new Set(holRows.map(r => r.d));

  const oappMap = new Map();
  for (const r of oappRows) {
    oappMap.set(`${r.d}|${r.hn}`, Number(r.has_slot) === 1 ? 'slot' : 'normal_appt');
  }

  const kioskByVn = new Map();
  for (const k of kiosRows) {
    const vn = Number(k.vn || 0);
    if (!vn) continue;
    const kName = normalizeKioskName(k.cln);
    const prev = kioskByVn.get(vn);
    if (!prev || (prev.kioskName === 'KIOS_ไม่ระบุชื่อตู้' && kName !== 'KIOS_ไม่ระบุชื่อตู้')) {
      kioskByVn.set(vn, {
        kioskName: kName,
        kioskCln: extractKioskClinic(k.cln),
        d: k.d,
        hr: Number(k.hr || 0),
        dow: Number(k.dow || 1),
        hn: Number(k.hn || 0),
      });
    }
  }

  const visits = [];
  const seenOvstVns = new Set();

  for (const o of ovstRows) {
    const vn = Number(o.vn || 0);
    if (vn) seenOvstVns.add(vn);
    const reg = String(o.reg || '').trim();
    const kInfo = vn ? kioskByVn.get(vn) : null;
    const isKiosk = Boolean(kInfo) || KIOSK_REGISTER_CODES.has(reg.toUpperCase());
    const kioskName = kInfo
      ? kInfo.kioskName
      : (isKiosk ? 'KIOS_ไม่ระบุชื่อตู้' : '');
    const apptType = oappMap.get(`${o.d}|${o.hn}`) || 'walkin';

    visits.push({
      d: o.d,
      ym: o.d.slice(0, 7),
      hr: Number(o.hr || 0),
      dow: Number(o.dow || 1),
      cln: o.cln || 'UNKNOWN',
      reg: reg || 'UNKNOWN',
      isKiosk,
      kioskName,
      apptType,
    });
  }

  for (const [vn, k] of kioskByVn.entries()) {
    if (seenOvstVns.has(vn)) continue;
    const apptType = oappMap.get(`${k.d}|${k.hn}`) || 'walkin';
    visits.push({
      d: k.d,
      ym: k.d.slice(0, 7),
      hr: k.hr,
      dow: k.dow,
      cln: k.kioskCln || 'LAB',
      reg: '116',
      isKiosk: true,
      kioskName: k.kioskName,
      apptType,
    });
  }

  const countDays = (startYmd) => {
    let calDays = 0;
    let workdays = 0;
    const cur = new Date(`${startYmd}T00:00:00`);
    const end = new Date(`${todayYmd}T00:00:00`);
    while (cur <= end) {
      calDays++;
      const dow = cur.getDay();
      const ymd = fmtYmd(cur);
      if (dow !== 0 && dow !== 6 && !holidaySet.has(ymd)) workdays++;
      cur.setDate(cur.getDate() + 1);
    }
    return { calDays: Math.max(1, calDays), workdays: Math.max(1, workdays) };
  };

  const windows = {
    '1m': { label: '1 เดือน (30 วัน)', startYmd: start1m, endYmd: todayYmd, ...countDays(start1m) },
    '3m': { label: '3 เดือน (90 วัน)', startYmd: start3m, endYmd: todayYmd, ...countDays(start3m) },
    '6m': { label: '6 เดือน (180 วัน)', startYmd: start6m, endYmd: todayYmd, ...countDays(start6m) },
  };

  const kioskSet = new Set();
  const clinicCountAll = new Map();
  for (const v of visits) {
    if (v.isKiosk && v.kioskName) kioskSet.add(v.kioskName);
    clinicCountAll.set(v.cln, (clinicCountAll.get(v.cln) || 0) + 1);
  }

  const filterKiosks = [...kioskSet].sort((a, b) => a.localeCompare(b, 'th'));
  const filterClinics = [...clinicCountAll.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60)
    .map(([cln, total]) => ({
      cln,
      clinicName: clinicNameMap.get(cln) || cln,
      total,
    }));

  const data = {
    generatedAt: new Date().toISOString(),
    todayYmd,
    windows,
    visits,
    labAggRows,
    xryAggRows,
    oappSvcRows,
    clinicNameMap,
    staffNameMap,
    filterKiosks,
    filterClinics,
  };

  baseSnapshotCache = { expiresAt: Date.now() + CACHE_TTL_MS, data };
  return data;
}

function summarizeWindow(visits, winMeta) {
  const acc = emptyTypeAcc();
  const activeDates = new Set();
  for (const v of visits) {
    if (v.d < winMeta.startYmd) continue;
    addVisitToAcc(acc, v.apptType, v.isKiosk, 1);
    activeDates.add(v.d);
  }
  const activeDays = Math.max(1, activeDates.size);
  const wd = winMeta.workdays;
  return {
    label: winMeta.label,
    startDate: winMeta.startYmd,
    endDate: winMeta.endYmd,
    calendarDays: winMeta.calDays,
    workdays: wd,
    activeDays,
    total: acc.total,
    slot: acc.slot,
    normalAppt: acc.normalAppt,
    walkin: acc.walkin,
    kiosk: acc.kiosk,
    staff: acc.staff,
    slotPct: pct(acc.slot, acc.total),
    normalApptPct: pct(acc.normalAppt, acc.total),
    walkinPct: pct(acc.walkin, acc.total),
    kioskPct: pct(acc.kiosk, acc.total),
    staffPct: pct(acc.staff, acc.total),
    avgPerWorkday: round1(acc.total / wd),
    avgPerActiveDay: round1(acc.total / activeDays),
    avgPerCalDay: round1(acc.total / winMeta.calDays),
    avgKioskPerWorkday: round1(acc.kiosk / wd),
    avgStaffPerWorkday: round1(acc.staff / wd),
    avgSlotPerWorkday: round1(acc.slot / wd),
    avgNormalApptPerWorkday: round1(acc.normalAppt / wd),
    avgWalkinPerWorkday: round1(acc.walkin / wd),
  };
}

function registerServiceReportRoutes(app, { authMiddleware }) {
  app.get('/admin/api/service-report', { preHandler: authMiddleware }, async (request, reply) => {
    try {
      const range = ['1m', '3m', '6m'].includes(String(request.query?.range || '1m'))
        ? String(request.query.range)
        : '1m';
      const clnFilter = String(request.query?.cln || 'ALL').trim() || 'ALL';
      const kioskFilter = String(request.query?.kiosk || 'ALL').trim() || 'ALL';
      const channelFilter = ['all', 'kiosk', 'staff'].includes(String(request.query?.channel || 'all'))
        ? String(request.query.channel)
        : 'all';
      const forceRefresh = String(request.query?.refresh || '0') === '1';

      const snap = await loadBaseSnapshot(forceRefresh);
      const { windows, clinicNameMap, staffNameMap } = snap;
      const activeWin = windows[range];

      const filtered6m = snap.visits.filter((v) => {
        if (clnFilter !== 'ALL' && v.cln !== clnFilter) return false;
        if (channelFilter === 'kiosk' && !v.isKiosk) return false;
        if (channelFilter === 'staff' && v.isKiosk) return false;
        if (kioskFilter !== 'ALL' && (!v.isKiosk || v.kioskName !== kioskFilter)) return false;
        return true;
      });

      const staff6m = snap.visits.filter((v) => !v.isKiosk && (clnFilter === 'ALL' || v.cln === clnFilter));
      const kiosk6m = snap.visits.filter((v) => v.isKiosk && (clnFilter === 'ALL' || v.cln === clnFilter));

      const benchmarks = {
        '1m': summarizeWindow(filtered6m, windows['1m']),
        '3m': summarizeWindow(filtered6m, windows['3m']),
        '6m': summarizeWindow(filtered6m, windows['6m']),
      };
      const staffBenchmarks = {
        '1m': summarizeWindow(staff6m, windows['1m']),
        '3m': summarizeWindow(staff6m, windows['3m']),
        '6m': summarizeWindow(staff6m, windows['6m']),
      };

      const activeVisits = filtered6m.filter((v) => v.d >= activeWin.startYmd);
      const activeStaffVisits = staff6m.filter((v) => v.d >= activeWin.startYmd);
      const activeKioskVisits = kiosk6m.filter((v) => v.d >= activeWin.startYmd);
      const wd = activeWin.workdays;

      // Hourly & Heatmap
      const hourAccMap = new Map();
      for (let h = 6; h <= 18; h++) hourAccMap.set(h, emptyTypeAcc());

      const heatmapAcc = new Map();
      const dowOrder = [2, 3, 4, 5, 6, 7, 1];
      for (const dow of dowOrder) {
        for (let h = 6; h <= 17; h++) heatmapAcc.set(`${dow}|${h}`, emptyTypeAcc());
      }

      for (const v of activeVisits) {
        const hBucket = v.hr < 6 ? 6 : (v.hr >= 18 ? 18 : v.hr);
        addVisitToAcc(hourAccMap.get(hBucket), v.apptType, v.isKiosk, 1);

        const hmHr = v.hr < 6 ? 6 : (v.hr > 17 ? 17 : v.hr);
        const hmCell = heatmapAcc.get(`${v.dow}|${hmHr}`);
        if (hmCell) addVisitToAcc(hmCell, v.apptType, v.isKiosk, 1);
      }

      const byHour = [];
      for (let h = 6; h <= 18; h++) {
        const a = hourAccMap.get(h);
        byHour.push({
          hour: h,
          label: h === 18 ? '18:00+' : `${String(h).padStart(2, '0')}:00`,
          rangeLabel: h === 18 ? '18:00 น. เป็นต้นไป' : `${String(h).padStart(2, '0')}:00 - ${String(h).padStart(2, '0')}:59`,
          ...a,
          avgPerWorkday: round1(a.total / wd),
          sharePct: pct(a.total, activeVisits.length),
        });
      }

      const dowCounts = new Map();
      const curDt = new Date(`${activeWin.startYmd}T00:00:00`);
      const endDt = new Date(`${activeWin.endYmd}T00:00:00`);
      while (curDt <= endDt) {
        const myDow = curDt.getDay() + 1;
        dowCounts.set(myDow, (dowCounts.get(myDow) || 0) + 1);
        curDt.setDate(curDt.getDate() + 1);
      }

      let heatmapMaxAvg = 0;
      const heatmap = dowOrder.map((dow) => {
        const dCount = Math.max(1, dowCounts.get(dow) || 1);
        const cells = [];
        for (let h = 6; h <= 17; h++) {
          const c = heatmapAcc.get(`${dow}|${h}`);
          const avgDay = round1(c.total / dCount);
          if (avgDay > heatmapMaxAvg) heatmapMaxAvg = avgDay;
          cells.push({
            hour: h,
            total: c.total,
            avg: avgDay,
            slot: c.slot,
            normalAppt: c.normalAppt,
            walkin: c.walkin,
            kiosk: c.kiosk,
            staff: c.staff,
          });
        }
        return { dow, dayLabel: THAI_DAYS_SHORT[dow - 1], cells };
      });

      // Per-Kiosk Breakdown
      const kioskStatsMap = new Map();
      for (const v of kiosk6m) {
        const name = v.kioskName || 'KIOS_ไม่ระบุชื่อตู้';
        if (!kioskStatsMap.has(name)) {
          kioskStatsMap.set(name, {
            kioskName: name,
            active: emptyTypeAcc(),
            c1m: 0,
            c3m: 0,
            c6m: 0,
            hourMap: new Map(),
            topClinics: new Map(),
          });
        }
        const entry = kioskStatsMap.get(name);
        entry.c6m++;
        if (v.d >= windows['3m'].startYmd) entry.c3m++;
        if (v.d >= windows['1m'].startYmd) entry.c1m++;
        if (v.d >= activeWin.startYmd) {
          addVisitToAcc(entry.active, v.apptType, true, 1);
          const hr = v.hr < 6 ? 6 : (v.hr >= 18 ? 18 : v.hr);
          entry.hourMap.set(hr, (entry.hourMap.get(hr) || 0) + 1);
          entry.topClinics.set(v.cln, (entry.topClinics.get(v.cln) || 0) + 1);
        }
      }

      const totalActiveKiosk = activeKioskVisits.length;
      const byKiosk = [...kioskStatsMap.values()]
        .filter((k) => k.active.total > 0 || k.c6m > 0)
        .map((k) => {
          let peakHr = null;
          let peakCnt = 0;
          for (const [hr, cnt] of k.hourMap.entries()) {
            if (cnt > peakCnt) { peakCnt = cnt; peakHr = hr; }
          }
          const topClnEntry = [...k.topClinics.entries()].sort((a, b) => b[1] - a[1])[0];
          return {
            kioskName: k.kioskName,
            total: k.active.total,
            slot: k.active.slot,
            normalAppt: k.active.normalAppt,
            walkin: k.active.walkin,
            sharePct: pct(k.active.total, totalActiveKiosk),
            slotPct: pct(k.active.slot, k.active.total),
            avg1m: round1(k.c1m / windows['1m'].workdays),
            avg3m: round1(k.c3m / windows['3m'].workdays),
            avg6m: round1(k.c6m / windows['6m'].workdays),
            peakHourLabel: peakHr !== null ? (peakHr === 18 ? '18:00+' : `${String(peakHr).padStart(2, '0')}:00`) : '-',
            topClinicName: topClnEntry ? (clinicNameMap.get(topClnEntry[0]) || topClnEntry[0]) : '-',
          };
        })
        .sort((a, b) => b.total - a.total);

      // Per-Clinic Pareto 80/20
      const clinicStatsMap = new Map();
      for (const v of filtered6m) {
        if (!clinicStatsMap.has(v.cln)) {
          clinicStatsMap.set(v.cln, {
            cln: v.cln,
            clinicName: clinicNameMap.get(v.cln) || v.cln,
            active: emptyTypeAcc(),
            c1m: 0,
            c3m: 0,
            c6m: 0,
            hourMap: new Map(),
          });
        }
        const entry = clinicStatsMap.get(v.cln);
        entry.c6m++;
        if (v.d >= windows['3m'].startYmd) entry.c3m++;
        if (v.d >= windows['1m'].startYmd) entry.c1m++;
        if (v.d >= activeWin.startYmd) {
          addVisitToAcc(entry.active, v.apptType, v.isKiosk, 1);
          const hr = v.hr < 6 ? 6 : (v.hr >= 18 ? 18 : v.hr);
          entry.hourMap.set(hr, (entry.hourMap.get(hr) || 0) + 1);
        }
      }

      const totalActiveAll = activeVisits.length;
      let cumTotal = 0;
      const byClinic = [...clinicStatsMap.values()]
        .filter((c) => c.active.total > 0)
        .sort((a, b) => b.active.total - a.active.total)
        .map((c) => {
          cumTotal += c.active.total;
          let peakHr = null;
          let peakCnt = 0;
          for (const [hr, cnt] of c.hourMap.entries()) {
            if (cnt > peakCnt) { peakCnt = cnt; peakHr = hr; }
          }
          return {
            cln: c.cln,
            clinicName: c.clinicName,
            total: c.active.total,
            slot: c.active.slot,
            normalAppt: c.active.normalAppt,
            walkin: c.active.walkin,
            kiosk: c.active.kiosk,
            staff: c.active.staff,
            sharePct: pct(c.active.total, totalActiveAll),
            cumPct: pct(cumTotal, totalActiveAll),
            kioskPct: pct(c.active.kiosk, c.active.total),
            staffPct: pct(c.active.staff, c.active.total),
            slotPct: pct(c.active.slot, c.active.total),
            avg1m: round1(c.c1m / windows['1m'].workdays),
            avg3m: round1(c.c3m / windows['3m'].workdays),
            avg6m: round1(c.c6m / windows['6m'].workdays),
            peakHourLabel: peakHr !== null ? (peakHr === 18 ? '18:00+' : `${String(peakHr).padStart(2, '0')}:00`) : '-',
          };
        });

      // Monthly Trend (6m)
      const monthAccMap = new Map();
      for (const v of filtered6m) {
        if (!monthAccMap.has(v.ym)) monthAccMap.set(v.ym, { acc: emptyTypeAcc(), days: new Set() });
        const m = monthAccMap.get(v.ym);
        addVisitToAcc(m.acc, v.apptType, v.isKiosk, 1);
        m.days.add(v.d);
      }
      const monthlyTrend = [...monthAccMap.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([ym, m]) => {
          const [yStr, mStr] = ym.split('-');
          const y = Number(yStr);
          const mIdx = Number(mStr) - 1;
          const activeDays = Math.max(1, m.days.size);
          return {
            ym,
            label: `${THAI_MONTHS_SHORT[mIdx]} ${String(y + 543).slice(-2)}`,
            fullLabel: `${THAI_MONTHS_SHORT[mIdx]} พ.ศ. ${y + 543}`,
            ...m.acc,
            activeDays,
            avgPerActiveDay: round1(m.acc.total / activeDays),
            kioskPct: pct(m.acc.kiosk, m.acc.total),
            slotPct: pct(m.acc.slot, m.acc.total),
          };
        });

      // Dedicated Staff Registration Report
      const staffHourMap = new Map();
      for (let h = 6; h <= 18; h++) staffHourMap.set(h, emptyTypeAcc());
      const staffMemberMap = new Map();
      const staffClinicMap = new Map();

      for (const v of staff6m) {
        const code = v.reg;
        if (!staffMemberMap.has(code)) {
          const info = staffNameMap.get(code) || {
            code,
            name: code === 'UNKNOWN' ? 'ไม่ระบุรหัสเจ้าหน้าที่' : `เจ้าหน้าที่รหัส ${code}`,
            position: '-',
          };
          staffMemberMap.set(code, {
            ...info,
            active: emptyTypeAcc(),
            c1m: 0,
            c3m: 0,
            c6m: 0,
            hourMap: new Map(),
            clinicMap: new Map(),
          });
        }
        const sm = staffMemberMap.get(code);
        sm.c6m++;
        if (v.d >= windows['3m'].startYmd) sm.c3m++;
        if (v.d >= windows['1m'].startYmd) sm.c1m++;
        if (v.d >= activeWin.startYmd) {
          addVisitToAcc(sm.active, v.apptType, false, 1);
          const hr = v.hr < 6 ? 6 : (v.hr >= 18 ? 18 : v.hr);
          sm.hourMap.set(hr, (sm.hourMap.get(hr) || 0) + 1);
          sm.clinicMap.set(v.cln, (sm.clinicMap.get(v.cln) || 0) + 1);
          addVisitToAcc(staffHourMap.get(hr), v.apptType, false, 1);

          if (!staffClinicMap.has(v.cln)) {
            staffClinicMap.set(v.cln, {
              cln: v.cln,
              clinicName: clinicNameMap.get(v.cln) || v.cln,
              acc: emptyTypeAcc(),
            });
          }
          addVisitToAcc(staffClinicMap.get(v.cln).acc, v.apptType, false, 1);
        }
      }

      const totalActiveStaff = activeStaffVisits.length;
      const totalHospitalWindow = snap.visits.filter(
        (v) => v.d >= activeWin.startYmd && (clnFilter === 'ALL' || v.cln === clnFilter)
      ).length;

      const staffByHour = [];
      for (let h = 6; h <= 18; h++) {
        const a = staffHourMap.get(h);
        staffByHour.push({
          hour: h,
          label: h === 18 ? '18:00+' : `${String(h).padStart(2, '0')}:00`,
          rangeLabel: h === 18 ? '18:00 น. เป็นต้นไป' : `${String(h).padStart(2, '0')}:00 - ${String(h).padStart(2, '0')}:59`,
          ...a,
          avgPerWorkday: round1(a.total / wd),
          sharePct: pct(a.total, totalActiveStaff),
        });
      }

      const staffByMember = [...staffMemberMap.values()]
        .filter((s) => s.active.total > 0)
        .map((s) => {
          let peakHr = null;
          let peakCnt = 0;
          for (const [hr, cnt] of s.hourMap.entries()) {
            if (cnt > peakCnt) { peakCnt = cnt; peakHr = hr; }
          }
          const topCln = [...s.clinicMap.entries()].sort((a, b) => b[1] - a[1])[0];
          return {
            code: s.code,
            name: s.name,
            position: s.position,
            total: s.active.total,
            slot: s.active.slot,
            normalAppt: s.active.normalAppt,
            walkin: s.active.walkin,
            sharePct: pct(s.active.total, totalActiveStaff),
            avg1m: round1(s.c1m / windows['1m'].workdays),
            avg3m: round1(s.c3m / windows['3m'].workdays),
            avg6m: round1(s.c6m / windows['6m'].workdays),
            peakHourLabel: peakHr !== null ? (peakHr === 18 ? '18:00+' : `${String(peakHr).padStart(2, '0')}:00`) : '-',
            topClinicName: topCln ? (clinicNameMap.get(topCln[0]) || topCln[0]) : '-',
          };
        })
        .sort((a, b) => b.total - a.total);

      const staffByClinic = [...staffClinicMap.values()]
        .map((c) => {
          const totalInCln = byClinic.find((x) => x.cln === c.cln)?.total || c.acc.total;
          return {
            cln: c.cln,
            clinicName: c.clinicName,
            total: c.acc.total,
            slot: c.acc.slot,
            normalAppt: c.acc.normalAppt,
            walkin: c.acc.walkin,
            shareOfStaffPct: pct(c.acc.total, totalActiveStaff),
            staffRatioInClinicPct: pct(c.acc.total, totalInCln),
            avgPerWorkday: round1(c.acc.total / wd),
          };
        })
        .sort((a, b) => b.total - a.total);

      const peakHour = [...byHour].sort((a, b) => b.total - a.total)[0] || null;
      const peakStaffHour = [...staffByHour].sort((a, b) => b.total - a.total)[0] || null;
      const topKiosk = byKiosk[0] || null;
      const topClinic = byClinic[0] || null;
      const topStaff = staffByMember[0] || null;
      const pareto80Count = byClinic.filter((c) => c.cumPct <= 80).length || (byClinic.length ? 1 : 0);

      // 7. Service Type Breakdown by Time Slot: Clinic / LAB / X-RAY (Actual + Scheduled oapp)
      const normHr = (h) => {
        const n = Number(h || 0);
        if (n < 6) return 6;
        if (n >= 18) return 18;
        return n;
      };

      const actualSvcHours = new Map();
      const schedSvcHours = new Map();
      for (let h = 6; h <= 18; h++) {
        actualSvcHours.set(h, { clinic: 0, lab: 0, labOrders: 0, xray: 0, xrayOrders: 0 });
        schedSvcHours.set(h, { clinic: 0, lab: 0, xray: 0, prcd: 0 });
      }

      const svcBench = {
        '1m': { clinic: 0, lab: 0, labOrders: 0, xray: 0, xrayOrders: 0, schedClinic: 0, schedLab: 0, schedXray: 0 },
        '3m': { clinic: 0, lab: 0, labOrders: 0, xray: 0, xrayOrders: 0, schedClinic: 0, schedLab: 0, schedXray: 0 },
        '6m': { clinic: 0, lab: 0, labOrders: 0, xray: 0, xrayOrders: 0, schedClinic: 0, schedLab: 0, schedXray: 0 },
      };

      for (const v of snap.visits) {
        svcBench['6m'].clinic++;
        if (v.d >= windows['3m'].startYmd) svcBench['3m'].clinic++;
        if (v.d >= windows['1m'].startYmd) svcBench['1m'].clinic++;
        if (v.d >= activeWin.startYmd) {
          actualSvcHours.get(normHr(v.hr)).clinic++;
        }
      }

      for (const r of snap.labAggRows || []) {
        const vns = Number(r.vns || 0);
        const orders = Number(r.orders || 0);
        svcBench['6m'].lab += vns;
        svcBench['6m'].labOrders += orders;
        if (r.d >= windows['3m'].startYmd) { svcBench['3m'].lab += vns; svcBench['3m'].labOrders += orders; }
        if (r.d >= windows['1m'].startYmd) { svcBench['1m'].lab += vns; svcBench['1m'].labOrders += orders; }
        if (r.d >= activeWin.startYmd) {
          const b = actualSvcHours.get(normHr(r.hr));
          b.lab += vns;
          b.labOrders += orders;
        }
      }

      for (const r of snap.xryAggRows || []) {
        const vns = Number(r.vns || 0);
        const orders = Number(r.orders || 0);
        svcBench['6m'].xray += vns;
        svcBench['6m'].xrayOrders += orders;
        if (r.d >= windows['3m'].startYmd) { svcBench['3m'].xray += vns; svcBench['3m'].xrayOrders += orders; }
        if (r.d >= windows['1m'].startYmd) { svcBench['1m'].xray += vns; svcBench['1m'].xrayOrders += orders; }
        if (r.d >= activeWin.startYmd) {
          const b = actualSvcHours.get(normHr(r.hr));
          b.xray += vns;
          b.xrayOrders += orders;
        }
      }

      for (const r of snap.oappSvcRows || []) {
        const pts = Number(r.pts || 0);
        const svc = r.svc;
        const addBench = (bk) => {
          if (svc === 'clinic') bk.schedClinic += pts;
          else if (svc === 'lab') bk.schedLab += pts;
          else if (svc === 'xray') bk.schedXray += pts;
        };
        addBench(svcBench['6m']);
        if (r.d >= windows['3m'].startYmd) addBench(svcBench['3m']);
        if (r.d >= windows['1m'].startYmd) addBench(svcBench['1m']);
        if (r.d >= activeWin.startYmd) {
          const b = schedSvcHours.get(normHr(r.hr));
          if (svc === 'clinic') b.clinic += pts;
          else if (svc === 'lab') b.lab += pts;
          else if (svc === 'xray') b.xray += pts;
          else if (svc === 'prcd') b.prcd += pts;
        }
      }

      const formatSvcBench = (k) => {
        const b = svcBench[k];
        const w = windows[k].workdays;
        const totalActual = b.clinic + b.lab + b.xray;
        return {
          label: windows[k].label,
          workdays: w,
          clinic: b.clinic,
          lab: b.lab,
          labOrders: b.labOrders,
          xray: b.xray,
          xrayOrders: b.xrayOrders,
          totalActual,
          clinicPct: pct(b.clinic, totalActual),
          labPct: pct(b.lab, totalActual),
          xrayPct: pct(b.xray, totalActual),
          avgClinic: round1(b.clinic / w),
          avgLab: round1(b.lab / w),
          avgLabOrders: round1(b.labOrders / w),
          avgXray: round1(b.xray / w),
          avgXrayOrders: round1(b.xrayOrders / w),
          schedClinic: b.schedClinic,
          schedLab: b.schedLab,
          schedXray: b.schedXray,
          avgSchedClinic: round1(b.schedClinic / w),
          avgSchedLab: round1(b.schedLab / w),
          avgSchedXray: round1(b.schedXray / w),
        };
      };

      const serviceActualByHour = [];
      const serviceSchedByHour = [];
      for (let h = 6; h <= 18; h++) {
        const label = h === 18 ? '18:00+' : `${String(h).padStart(2, '0')}:00`;
        const rangeLabel = h === 18 ? '18:00 น. เป็นต้นไป' : `${String(h).padStart(2, '0')}:00 - ${String(h).padStart(2, '0')}:59`;
        const a = actualSvcHours.get(h);
        const aTot = a.clinic + a.lab + a.xray;
        serviceActualByHour.push({
          hour: h,
          label,
          rangeLabel,
          clinic: a.clinic,
          lab: a.lab,
          labOrders: a.labOrders,
          xray: a.xray,
          xrayOrders: a.xrayOrders,
          total: aTot,
          avgClinic: round1(a.clinic / wd),
          avgLab: round1(a.lab / wd),
          avgXray: round1(a.xray / wd),
          avgTotal: round1(aTot / wd),
        });

        const s = schedSvcHours.get(h);
        const sTot = s.clinic + s.lab + s.xray + s.prcd;
        serviceSchedByHour.push({
          hour: h,
          label,
          rangeLabel,
          clinic: s.clinic,
          lab: s.lab,
          xray: s.xray,
          prcd: s.prcd,
          total: sTot,
          avgClinic: round1(s.clinic / wd),
          avgLab: round1(s.lab / wd),
          avgXray: round1(s.xray / wd),
          avgTotal: round1(sTot / wd),
        });
      }

      const pickPeak = (arr, field) => [...arr].sort((x, y) => y[field] - x[field])[0] || null;
      const serviceBreakdown = {
        benchmarks: {
          '1m': formatSvcBench('1m'),
          '3m': formatSvcBench('3m'),
          '6m': formatSvcBench('6m'),
        },
        actualByHour: serviceActualByHour,
        scheduledByHour: serviceSchedByHour,
        peaks: {
          clinic: pickPeak(serviceActualByHour, 'clinic'),
          lab: pickPeak(serviceActualByHour, 'lab'),
          xray: pickPeak(serviceActualByHour, 'xray'),
          schedClinic: pickPeak(serviceSchedByHour, 'clinic'),
          schedLab: pickPeak(serviceSchedByHour, 'lab'),
          schedXray: pickPeak(serviceSchedByHour, 'xray'),
        },
      };

      return reply.send({
        generatedAt: snap.generatedAt,
        range,
        clnFilter,
        kioskFilter,
        channelFilter,
        activeWindow: activeWin,
        filters: {
          kiosks: snap.filterKiosks,
          clinics: snap.filterClinics,
        },
        benchmarks,
        trends: {
          avg1mVs3m: trendPct(benchmarks['1m'].avgPerWorkday, benchmarks['3m'].avgPerWorkday),
          avg1mVs6m: trendPct(benchmarks['1m'].avgPerWorkday, benchmarks['6m'].avgPerWorkday),
          kiosk1mVs6m: trendPct(benchmarks['1m'].avgKioskPerWorkday, benchmarks['6m'].avgKioskPerWorkday),
          staff1mVs6m: trendPct(benchmarks['1m'].avgStaffPerWorkday, benchmarks['6m'].avgStaffPerWorkday),
        },
        highlights: {
          peakHour,
          topKiosk,
          topClinic,
          pareto80Count,
          totalClinicsActive: byClinic.length,
          totalKiosksActive: byKiosk.filter((k) => k.total > 0).length,
        },
        byHour,
        heatmap,
        heatmapMaxAvg,
        byKiosk,
        byClinic,
        monthlyTrend,
        serviceBreakdown,
        staffReport: {
          benchmarks: staffBenchmarks,
          hospitalSharePct: pct(totalActiveStaff, totalHospitalWindow),
          activeStaffCount: staffByMember.length,
          appointedByStaffCount: activeStaffVisits.filter((v) => v.apptType !== 'walkin').length,
          appointedByStaffPct: pct(
            activeStaffVisits.filter((v) => v.apptType !== 'walkin').length,
            totalActiveStaff
          ),
          peakHour: peakStaffHour,
          topStaff,
          byHour: staffByHour,
          byMember: staffByMember,
          byClinic: staffByClinic,
        },
      });
    } catch (err) {
      console.error('[service_report_api] error:', err);
      return reply.status(500).send({ error: err.message || 'ไม่สามารถประมวลผลรายงานการรับบริการได้' });
    }
  });
}

module.exports = { registerServiceReportRoutes };
