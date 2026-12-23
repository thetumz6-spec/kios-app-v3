import { clinicArrivalCount, clinicProfile, filterClinics, serviceProgressLabel, sortClinics, topClinicsByArrivals, zeroQueueCardTone } from './clinic-display.mjs?v=careflow-card-health-ui-20261022-v20';

let scene3DModule = null;
let scene3DImport = null;
let hospitalMap3DModule = null;
let hospitalMap3DImport = null;
let chartLibraryImport = null;

function loadScene3D() {
  if (scene3DModule) return Promise.resolve(scene3DModule);
  if (!scene3DImport) {
    scene3DImport = import('./scene3d.js?v=active-scene-perf-20261022-v42')
      .then((module) => {
        scene3DModule = module;
        module.setPickHandler(handleScenePick);
        return module;
      })
      .catch((error) => { scene3DImport = null; throw error; });
  }
  return scene3DImport;
}

function loadHospitalMap3D() {
  if (hospitalMap3DModule) return Promise.resolve(hospitalMap3DModule);
  if (!hospitalMap3DImport) {
    hospitalMap3DImport = import('./hospital-map3d.js?v=hospital-service-points-exclude-nutri-morgue-20261023-v3')
      .then((module) => { hospitalMap3DModule = module; return module; })
      .catch((error) => { hospitalMap3DImport = null; throw error; });
  }
  return hospitalMap3DImport;
}

// โหลดโมดูลแผนผังในช่วง browser ว่าง เพื่อให้การเปิดครั้งแรกไม่ต้องรอ parse
// โมดูลขนาดใหญ่บน interaction ของผู้ใช้โดยตรง
function installKioskMapActivityReporter() {
  if (window.parent === window || new URLSearchParams(window.location.search).get('embed') !== 'kiosk') return;
  const countdownLabel = document.getElementById('kiosk-return-countdown');
  if (countdownLabel) {
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent || event.origin !== window.location.origin || event.data?.type !== 'kios:map3d:idle-countdown') return;
      const seconds = Number(event.data.seconds);
      if (!Number.isFinite(seconds)) return;
      countdownLabel.textContent = `${Math.max(0, Math.ceil(seconds))} SEC`;
    });
  }
  let lastSentAt = 0;
  const reportActivity = () => {
    const now = Date.now();
    if (now - lastSentAt < 750) return;
    lastSentAt = now;
    window.parent.postMessage({ type: 'kios:map3d:activity' }, window.location.origin);
  };
  ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel', 'click'].forEach((type) => {
    document.addEventListener(type, reportActivity, { capture: true, passive: true });
  });
}
installKioskMapActivityReporter();

const mapLoadingProgressTimers = new Map();

function stopMapLoadingEstimate(id) {
  const timer = mapLoadingProgressTimers.get(id);
  if (timer) clearInterval(timer);
  mapLoadingProgressTimers.delete(id);
}

function startMapLoadingEstimate(id) {
  stopMapLoadingEstimate(id);
  let estimate = 0;
  const timer = setInterval(() => {
    const overlay = document.getElementById(id);
    if (!overlay || overlay.hidden || overlay.classList.contains('is-error') || estimate >= 30) {
      stopMapLoadingEstimate(id);
      if (overlay && estimate >= 30) mapLoadingElements(overlay).progress.classList.add('is-indeterminate');
      return;
    }
    estimate = Math.min(30, estimate + 2);
    setMapLoadingProgress(id, estimate, 'กำลังโหลดส่วนประกอบ 3D...');
    if (estimate >= 30) stopMapLoadingEstimate(id);
  }, 260);
  mapLoadingProgressTimers.set(id, timer);
}

function waitForMapPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function waitForMapProgressPaint(id) {
  const fill = document.querySelector(`#${id} .map-loading-fill`);
  const counterPromise = fill?.closest('.map-loading-progress')?.counterPromise || Promise.resolve();
  if (!fill || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return Promise.all([waitForMapPaint(), counterPromise]).then(() => undefined);
  }
  const transitionPromise = new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      fill.removeEventListener('transitionend', onTransitionEnd);
      resolve();
    };
    const onTransitionEnd = (event) => { if (event.propertyName === 'width') finish(); };
    const timeout = setTimeout(finish, 520);
    fill.addEventListener('transitionend', onTransitionEnd);
  });
  return Promise.all([transitionPromise, counterPromise]).then(() => undefined);
}

function mapLoadingElements(overlay) {
  let message = overlay.querySelector('.map-loading-message');
  if (!message) {
    message = [...overlay.children].find((child) => !child.classList.contains('map-loading-spinner'));
    if (message) message.classList.add('map-loading-message');
  }
  if (!message) {
    message = document.createElement('span');
    message.className = 'map-loading-message';
    overlay.append(message);
  }
  let card = overlay.querySelector('.map-loading-card');
  if (!card) {
    card = document.createElement('div');
    card.className = 'map-loading-card';
    const spinner = overlay.querySelector('.map-loading-spinner');
    if (spinner) card.append(spinner);
    card.append(message);
    overlay.append(card);
  }
  let progress = overlay.querySelector('.map-loading-progress');
  if (!progress) {
    progress = document.createElement('div');
    progress.className = 'map-loading-progress';
    progress.innerHTML = '<div class="map-loading-progress-head"><span>ความคืบหน้าโดยประมาณ</span><span class="map-loading-percent" aria-hidden="true">0%</span></div><div class="map-loading-track" role="progressbar" aria-label="ความคืบหน้าการโหลดฉาก 3D" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="เริ่มโหลด 0%"><span class="map-loading-fill"></span></div>';
    card.append(progress);
  }
  return { message, progress, value: progress.querySelector('.map-loading-percent'), bar: progress.querySelector('[role="progressbar"]'), fill: progress.querySelector('.map-loading-fill') };
}

function setMapLoadingProgress(id, percent, message) {
  const overlay = document.getElementById(id);
  if (!overlay) return;
  const parts = mapLoadingElements(overlay);
  const value = Math.round(Math.max(0, Math.min(100, Number(percent) || 0)));
  parts.progress.classList.toggle('is-indeterminate', value <= 30);
  if (parts.progress.counterFrame) {
    cancelAnimationFrame(parts.progress.counterFrame);
    parts.progress.counterFrame = 0;
    parts.progress.counterResolve?.();
    parts.progress.counterResolve = null;
  }
  const startValue = Number.parseInt(parts.value.textContent, 10) || 0;
  if (message) parts.message.textContent = message;
  parts.bar.setAttribute('aria-valuenow', String(value));
  parts.bar.setAttribute('aria-valuetext', `${message || 'กำลังโหลด'} ${value}%`);
  parts.fill.style.width = `${value}%`;
  const startTime = performance.now();
  const duration = Math.min(420, Math.max(180, Math.abs(value - startValue) * 8));
  parts.progress.counterPromise = new Promise((resolve) => {
    parts.progress.counterResolve = resolve;
    const animateCounter = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - ((1 - t) ** 3);
      parts.value.textContent = `${Math.round(startValue + ((value - startValue) * eased))}%`;
      if (t < 1) parts.progress.counterFrame = requestAnimationFrame(animateCounter);
      else {
        parts.progress.counterFrame = 0;
        parts.progress.counterResolve = null;
        resolve();
      }
    };
    parts.progress.counterFrame = requestAnimationFrame(animateCounter);
  });
}

async function finishMapLoading(id, expectedView) {
  await waitForMapProgressPaint(id);
  if (state.view !== expectedView) return;
  const overlay = document.getElementById(id);
  if (!overlay) return;
  if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    overlay.classList.add('is-closing');
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  if (state.view === expectedView) setMapLoading(id, false);
}

function setMapLoading(id, visible, failed = false) {
  const overlay = document.getElementById(id);
  if (!overlay) return;
  overlay.hidden = !visible;
  overlay.classList.toggle('is-error', failed);
  if (!visible) {
    stopMapLoadingEstimate(id);
    const progress = overlay.querySelector('.map-loading-progress');
    if (progress?.counterFrame) {
      cancelAnimationFrame(progress.counterFrame);
      progress.counterFrame = 0;
      progress.counterResolve?.();
      progress.counterResolve = null;
    }
    return;
  }
  overlay.classList.remove('is-closing');
  const parts = mapLoadingElements(overlay);
  parts.progress.hidden = failed;
  if (failed) {
    stopMapLoadingEstimate(id);
    if (parts.progress.counterFrame) {
      cancelAnimationFrame(parts.progress.counterFrame);
      parts.progress.counterFrame = 0;
      parts.progress.counterResolve?.();
      parts.progress.counterResolve = null;
    }
    parts.message.textContent = 'โหลดแผนผังไม่สำเร็จ กรุณาลองเข้าใหม่';
  } else {
    setMapLoadingProgress(id, 0, 'กำลังเตรียมแผนผัง 3D...');
    startMapLoadingEstimate(id);
  }
}

function loadChartLibrary() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (!chartLibraryImport) {
    chartLibraryImport = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/chart.umd.js';
      script.async = true;
      script.onload = () => {
        if (window.Chart) resolve(window.Chart);
        else { chartLibraryImport = null; reject(new Error('chart_library_missing')); }
      };
      script.onerror = () => {
        script.remove();
        chartLibraryImport = null;
        reject(new Error('chart_library_load_failed'));
      };
      document.head.appendChild(script);
    });
  }
  return chartLibraryImport;
}

window.__wrDashboardAppActive = true;

const state = {
  overview: [], view: 'cards', selectedCln: null, dailyChart: null, hourlyChart: null,
  zoomCln: null, conversationFocus: false, simulatedAt: null, predictionNonce: 0, snapshotNonce: 0, timeTravelOpen: false, cardsFilter: '', overviewReady: false,
  lastWaitByCln: new Map()
};
const TOP_CLINIC_LIMIT = Number.MAX_SAFE_INTEGER;

function topOverviewClinics() {
  return topClinicsByArrivals(
    state.overview.filter((clinic) => clinicArrivalCount(clinic) > 0),
    TOP_CLINIC_LIMIT
  );
}

let es = null;

/* ---------- helpers ---------- */
// โทนความหนาแน่น: เขียว → เหลือง → ส้ม → แดง ตามค่า 0-1
// คลินิกปิดบริการไม่ใช้สีนี้ — การ์ดจะเป็นโทนขาว/เทา
function densityBase(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
  const stops = [
    [34, 197, 94],   // เขียว: ความหนาแน่นต่ำ
    [234, 179, 8],   // เหลือง
    [249, 115, 22],  // ส้ม
    [239, 68, 68]    // แดง: ความหนาแน่นสูง
  ];
  const value = Math.max(0, Math.min(1, Number(v)));
  const segment = Math.min(stops.length - 2, Math.floor(value * (stops.length - 1)));
  const amount = value * (stops.length - 1) - segment;
  return stops[segment].map((color, i) =>
    Math.round(color + (stops[segment + 1][i] - color) * amount)
  );
}
const rgbStr = (rgb) => `rgb(${rgb.join(',')})`;
function densityColor(v) {
  const base = densityBase(v);
  return base ? rgbStr(base) : '#94a3b8';
}
// โทนพาสเทล (ผสมขาว) สำหรับพื้น/ขอบการ์ด — ตัวหนังสือยังเป็นโทนเข้ม
function pastelColor(v) {
  const base = densityBase(v);
  return base ? rgbStr(base.map((x) => Math.round(x + (255 - x) * 0.72))) : '#e8edf3';
}
// โทนเข้มขึ้นเล็กน้อย สำหรับเส้นขอบ/ไอคอน ⏱ ของ wait-est ให้มองเห็นชัดบนพื้นขาว
function deepColor(v) {
  const base = densityBase(v);
  return base ? rgbStr(base.map((x) => Math.round(x * 0.84))) : '#8fa0b3';
}

// รูปแบบเวลารอแบบกระชับ: "0 ชม. 50 นาที" / "1 ชม. 5 นาที" / "0 นาที"
function fmtWaitClock(min) {
  const total = Math.max(0, Math.round(Number(min)));
  if (!total) return '0 นาที';
  return `${Math.floor(total / 60)} ชม. ${total % 60} นาที`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function clinicDisplayName(clinic) {
  return clinicProfile(clinic).displayName || clinic?.cln || '';
}

function clinicSceneData(clinic) {
  const profile = clinicProfile(clinic);
  const interiorType = profile.sceneType === 'dentist'
    ? 'dental'
    : (clinic.interior_type || (clinicHours(clinic).isEr ? 'er' : 'opd'));
  const data = {
    ...clinic,
    name: profile.displayName || clinic.name,
    staff_label: profile.roleLabel,
    staff_kind: profile.sceneType,
    staff_shirt: profile.shirt,
    interior_type: interiorType
  };
  return clinicIsOpenAt(clinic, selectedServiceMinutes())
    ? data
    : { ...data, queue: { ...clinic.queue, waiting_total: 0 } };
}

function clockTick() {
  const el = document.getElementById('clock');
  const tick = () => {
    const d = new Date();
    el.textContent = d.toLocaleDateString('th-TH', {
      timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric'
    }) + ' ' + d.toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
  };
  tick(); setInterval(tick, 1000);
}

const NEXT_DAY_HINT = 'กรุณาตรวจสอบเวลารับบริการของวันถัดไป';
const TIME_TRAVEL_MIN = 6 * 60;
const TIME_TRAVEL_MAX = 22 * 60;
const PREDICT_TIME_MIN = 6 * 60;
const PREDICT_TIME_MAX = 18 * 60;
const PREDICT_TIME_STEP = 15;

function localDate() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)));
  if (Number(values.hour) < 6) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function bangkokCalendarDate() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function minToTime(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function formatThaiDate(isoDate) {
  if (!isoDate) return '';
  const [year, month, day] = isoDate.split('-').map(Number);
  if (![year, month, day].every(Number.isFinite)) return '';
  return new Intl.DateTimeFormat('th-TH-u-ca-buddhist', {
    day: 'numeric', month: 'long', year: 'numeric'
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function updateThaiDateLabel() {
  const input = document.getElementById('pred-date');
  const display = document.getElementById('pred-date-display');
  if (input && display) display.value = formatThaiDate(input.value);
}

function formatTimeOption(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}.${String(min % 60).padStart(2, '0')}`;
}

function initPredictionTimeOptions() {
  const select = document.getElementById('pred-time');
  if (!select || select.options.length) return;
  for (let min = PREDICT_TIME_MIN; min <= PREDICT_TIME_MAX; min += PREDICT_TIME_STEP) {
    const option = document.createElement('option');
    option.value = minToTime(min);
    option.textContent = formatTimeOption(min);
    select.appendChild(option);
  }
}

function setPredictionTimeDefault() {
  initPredictionTimeOptions();
  const select = document.getElementById('pred-time');
  if (!select) return;
  const rounded = Math.round(bangkokMinutesNow() / PREDICT_TIME_STEP) * PREDICT_TIME_STEP;
  const bounded = Math.min(PREDICT_TIME_MAX, Math.max(PREDICT_TIME_MIN, rounded));
  select.value = minToTime(bounded);
}

function updateTimeTravelUi() {
  const active = state.simulatedAt !== null;
  document.getElementById('time-travel-value').textContent = active
    ? `${state.simulatedAt} น.`
    : 'เวลาปัจจุบัน';
  document.getElementById('time-travel-range').setAttribute('aria-valuetext', active
    ? `จำลองเวลาที่ ${state.simulatedAt} น.`
    : 'ตั้งค่าจำลองเวลา');
  const toggle = document.getElementById('btn-time-travel');
  const label = active ? 'ปิดการจำลองเวลา' : 'เปิดการจำลองเวลา';
  toggle.setAttribute('aria-expanded', String(state.timeTravelOpen));
  toggle.classList.toggle('active', active);
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
}

const hhmm = (s) => (s === null || s === undefined ? null : (String(s).match(/\d{1,2}:\d{2}/) || [null])[0]);
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// ??�????????�?????????????????�?????????????????� + ???????????????????????�?????�????????�????????�?????????????????� ????????�????????????????????� (?????????????????????????????????????????????????????�??? ??�????????????????????????????????????????????�??�??????????????�??????????????�???????????�??????????????�)
function closingInfo(data) {
  const r = data.closing_risk || {};
  const closeTime = hhmm(r.close_time ?? r.closing_time ?? r.close_at ?? r.clinic_close
    ?? data.close_time ?? data.closing_time ?? data.clinic_close);
  let over = [r.minutes_over, r.over_min, r.overrun_min, r.minutes_after_close]
    .map(Number).find((n) => Number.isFinite(n));
  if (over === undefined && closeTime && data.doctor_finish?.range_label) {
    const times = String(data.doctor_finish.range_label).match(/\d{1,2}:\d{2}/g);
    if (times) over = toMin(times[times.length - 1]) - toMin(closeTime); // ???????????????????????????????????????????????�??????????????�
  }
  return { closeTime, over };
}

// ???????????????????????�?????????????????????????????�????????????????????�???????????�??�????????�?????????/?????�??????????????�
function closingMessage(data) {
  const r = data.closing_risk;
  const { closeTime, over } = closingInfo(data);
  if (closeTime && over > 0) {
    return `คลินิกใกล้ปิดรับบริการ (${closeTime} น.) กรุณาเผื่อเวลาสำหรับขั้นตอนถัดไป ${NEXT_DAY_HINT}`;
  }
  if (closeTime) {
    return `คาดว่าจะให้บริการต่อเนื่องหลังเวลาปิด (${closeTime} น.) ${NEXT_DAY_HINT}`;
  }
  return `${r.message} · ${NEXT_DAY_HINT}`;
}

function closingHintHtml(data, compact = false) {
  const r = data.closing_risk;
  if (!r) return '';
  const level = esc(r.level);
  const msg = esc(closingMessage(data));
  if (compact) return `<div class="closing-risk risk-${level}"><b>แจ้งเตือน: ${msg}</b></div>`;
  let html = `<div class="closing-risk risk-${level}"><b>แจ้งเตือน: ${msg}</b>`;
  if (r.note) html += `<div>${esc(r.note)}</div>`;
  if (data.next_day && !data.next_day.closed) {
    html += `<div class="next-day">ทางเลือก: มารับบริการวันที่ <b>${esc(data.next_day.date)}</b> เวลา ${esc(data.next_day.at)} น.
      → คาดว่าจบการพบแพทย์ <b>${esc(data.next_day.doctor_finish.range_label)}</b> น.</div>`;
  }
  return html + '</div>';
}

/* ---------- overview rendering ---------- */
function bangkokMinutesNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

function clinicHours(clinic) {
  const name = String(clinic.name || '');
  const code = String(clinic.cln || '');
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', weekday: 'short' }).format(new Date()).toLowerCase();
  const weekly = clinic.operating_hours?.weekly?.[weekday];
  if (weekly && typeof weekly.enabled === 'boolean') {
    const parseTime = (value) => value === '24:00' ? 1440 : toMin(String(value || '00:00'));
    const openAt = parseTime(weekly.open), closeAt = parseTime(weekly.close);
    return { isEr: openAt === 0 && closeAt === 1440, isOpenDay: weekly.enabled, openAt, closeAt, isDental: false };
  }
  const isEr = clinic.interior_type === 'er' || clinic.open_hours?.is_24h === true || code === '20100'
    || /(^|\b)ER(\b|$)/i.test(name);
  if (isEr) return { isEr: true, isOpenDay: true, openAt: 0, closeAt: 24 * 60 };

  const isDental = code === '40100' || /ทันต|dental/i.test(name);
  if (isDental) {
    const bangkokDay = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Bangkok', weekday: 'short'
    }).format(new Date());
    const isWeekend = bangkokDay === 'Sat' || bangkokDay === 'Sun' || clinic.is_holiday_today === true;
    return {
      isEr: false,
      isOpenDay: true,
      openAt: isWeekend ? 8 * 60 : 6 * 60,
      closeAt: isWeekend ? 12 * 60 : 16 * 60,
      isDental: true,
      isWeekend
    };
  }

  const isSmc = /\bSMC\b/i.test(`${name} ${code}`);
  return { isEr: false, isOpenDay: true, openAt: isSmc ? 16 * 60 : 6 * 60, closeAt: isSmc ? 20 * 60 : 16 * 60 };
}

function clinicHoursLabel(clinic) {
  const hours = clinicHours(clinic);
  const format = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}.${String(minutes % 60).padStart(2, '0')}`;
  if (hours.isEr) return 'เปิดบริการตลอด 24 ชั่วโมง';
  const range = `เปิด ${format(hours.openAt)}–${format(hours.closeAt)} น.`;
  return hours.isOpenDay ? range : `ปิดวันนี้ · ${range}`;
}

function serviceHoursNotice(clinic) {
  return `<div class="service-hours" role="status"><span>เวลาทำการปกติ</span>${esc(clinicHoursLabel(clinic))}</div>`;
}

function clinicIsOpenAt(clinic, minutes = bangkokMinutesNow()) {
  const override = (clinic.schedule_overrides || []).find((row) => {
    const start = toMin(row.start_time), end = toMin(row.end_time);
    return Number.isFinite(start) && Number.isFinite(end) && minutes >= start && minutes < end;
  });
  if (override) return override.action === 'open';
  const hours = clinicHours(clinic);
  return hours.isEr || (hours.isOpenDay && minutes >= hours.openAt && minutes < hours.closeAt);
}

// Do not present stale HIS backlog as a currently serviceable queue after closing.
function displayWaitingTotal(clinic) {
  return clinicIsOpenAt(clinic, selectedServiceMinutes())
    ? Number(clinic?.queue?.waiting_total) || 0
    : 0;
}

function updateZoomServiceStatus(clinic = state.overview.find((item) => item.cln === state.zoomCln)) {
  if (!clinic) return;
  const hours = clinicHours(clinic);
  const format = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}.${String(minutes % 60).padStart(2, '0')}`;
  const open = clinicIsOpenAt(clinic, selectedServiceMinutes());
  const override = (clinic.schedule_overrides || []).find((row) => {
    const start = toMin(row.start_time), end = toMin(row.end_time);
    const now = selectedServiceMinutes();
    return now >= start && now < end;
  });
  const serviceLabel = override
    ? `${override.action === 'close' ? 'ปิดชั่วคราว' : 'เปิดชั่วคราว'} ${override.start_time.replace(':', '.')}–${override.end_time.replace(':', '.')} น. · ${override.reason_label_snapshot || ''}`
    : !hours.isOpenDay
    ? 'ปิดบริการวันนี้'
    : hours.isEr
    ? 'เปิดบริการตลอด 24 ชั่วโมง' 
    : open
      ? `เปิดบริการ ${format(hours.openAt)}–${format(hours.closeAt)} น.`
      : `ปิดบริการ · เปิด ${format(hours.openAt)}–${format(hours.closeAt)} น.`;
  const simulatedLabel = state.simulatedAt ? `จำลองเวลา ${state.simulatedAt} น. ` : '';
  const subtitle = document.getElementById('zp-sub');
  subtitle.textContent = `${simulatedLabel}${serviceLabel}`;
  subtitle.classList.toggle('is-open', open);
  subtitle.classList.toggle('is-closed', !open);
}

function selectedServiceMinutes() {
  if (state.simulatedAt) {
    const [hour, minute] = state.simulatedAt.split(':').map(Number);
    return hour * 60 + minute;
  }
  return bangkokMinutesNow();
}

function serviceClosingNotice(clinic, nowMinutes = bangkokMinutesNow()) {
  const hours = clinicHours(clinic);
  if (clinicIsOpenAt(clinic, nowMinutes)) return '';
  if (!hours.isOpenDay) return '<div class="closed-notice" role="status">วันนี้ไม่มีเวลาเปิดให้บริการปกติ</div>';
  return '<div class="closed-notice" role="status">คลินิกปิดให้บริการ</div>';
}

function renderCards() {
  const grid = document.getElementById('cards-grid');
  const items = filterClinics(state.overview, state.cardsFilter)
    .filter((clinic) => clinicArrivalCount(clinic) > 0);
  const empty = document.getElementById('cards-empty');
  const clear = document.getElementById('cards-filter-clear');
  grid.hidden = items.length === 0;
  empty.hidden = items.length > 0 || !state.cardsFilter.trim();
  clear.hidden = !state.cardsFilter.trim();
  grid.innerHTML = items.map((c) => {
    const open = clinicIsOpenAt(c, selectedServiceMinutes());
    const zeroQueueTone = zeroQueueCardTone(open, displayWaitingTotal(c));
    const col = zeroQueueTone?.accent || (open ? pastelColor(c.density.value) : '#e8edf3');
    const deep = zeroQueueTone?.deep || (open ? deepColor(c.density.value) : '#8fa0b3');
    const surface = zeroQueueTone?.surface || 'var(--card)';
    const pct = Math.round((c.density.value ?? 0) * 100);
    const wait = Number(c.estimated_wait_min);
    const waitHtml = open && Number.isFinite(wait)
      ? `รอประมาณ <b>${esc(fmtWaitClock(wait))}</b>`
      : 'ปิดบริการ';
    return `
    <div class="card${open ? '' : ' is-closed'}" data-cln="${esc(c.cln)}" style="--card-accent:${col};--card-deep:${deep};--card-surface:${surface};border-top-color:${col}">
      <div class="card-head"><span class="card-kicker">คิวปัจจุบัน</span><span class="card-dot" aria-hidden="true"></span></div>
      <h3>${esc(clinicDisplayName(c))}</h3>
      ${serviceHoursNotice(c)}
      ${serviceClosingNotice(c)}
      <div class="big"><strong>${displayWaitingTotal(c)}</strong><small>คิวรอ</small></div>
      <div class="wait-est${open ? '' : ' closed'}"><span class="wait-ico">⏱</span> ${waitHtml}</div>
      <div class="meta">
        <span>ยอดวันนี้ ${clinicArrivalCount(c).toLocaleString('th-TH')}</span>
        <span>ตรวจแล้ว ${c.queue.finished_today}</span>
        ${c.queue.returned_home ? `<span>กลับบ้านหลังคัดกรอง ${c.queue.returned_home}</span>` : ''}
        ${c.queue.at_lab ? `<span>แล็บ ${c.queue.at_lab}</span>` : ''}
        ${c.queue.at_xray ? `<span>เอ็กซเรย์ ${c.queue.at_xray}</span>` : ''}
        ${c.queue.waiting_pharmacy ? `<span>รอห้องยา ${c.queue.waiting_pharmacy}</span>` : ''}
      </div>
      ${open ? `<div class="density-bar"><i style="width:${pct}%;background:${deep}"></i></div>` : ''}
    </div>`;
  }).join('');
  renderDesktopDeptList();
}

function renderDesktopDeptList() {
  const list = document.getElementById('desktop-dept-list');
  const count = document.getElementById('desktop-dept-count');
  const items = topOverviewClinics();
  count.textContent = items.length;
  list.innerHTML = items.map((c) => {
    const color = densityColor(c.density.value);
    const selected = c.cln === state.zoomCln;
    return `<button type="button" class="desktop-dept-card${selected ? ' is-selected' : ''}" data-cln="${esc(c.cln)}" style="--dept-color:${color}" aria-pressed="${selected}">
      <span class="desktop-dept-name">${esc(clinicDisplayName(c))}</span>
      <span class="desktop-dept-hours">${esc(clinicHoursLabel(c))}</span>
      <span class="desktop-dept-metrics"><b>${clinicArrivalCount(c).toLocaleString('th-TH')}</b><small>ยอดวันนี้</small><span>คิวรอ ${displayWaitingTotal(c)}</span></span>
    </button>`;
  }).join('');
}

function renderOverviewFinishedTotal() {
  const totals = state.overview.reduce((acc, clinic) => {
    const finished = Number(clinic?.queue?.finished_today);
    const arrivals = Number(clinic?.queue?.arrivals_today);
    acc.finished += Number.isFinite(finished) && finished > 0 ? finished : 0;
    acc.total += Number.isFinite(arrivals) && arrivals > 0 ? arrivals : 0;
    return acc;
  }, { finished: 0, total: 0 });
  const fmt = new Intl.NumberFormat('th-TH');
  document.getElementById('overview-finished-total').textContent = `${fmt.format(totals.finished)} / ${fmt.format(totals.total)}`;
}

function syncOverviewStatCardVisibility() {
  const card = document.getElementById('overview-stat-card');
  card.hidden = state.view !== '3d' || Boolean(state.zoomCln);
  const note = document.getElementById('scene-overview-note');
  if (note) note.hidden = state.view !== '3d' || Boolean(state.zoomCln);
  const toggle = document.getElementById('conversation-toggle');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(state.conversationFocus));
    toggle.setAttribute('aria-label', state.conversationFocus ? 'กลับสู่ภาพรวม' : 'ดูบทสนทนา');
    toggle.title = state.conversationFocus ? 'กลับสู่ภาพรวม' : 'ดูบทสนทนา';
    const label = toggle.querySelector('.conversation-toggle-label');
    if (label) label.textContent = state.conversationFocus ? 'กลับ' : 'บทสนทนา';
  }
}

function applyUpdate(payload) {
  state.overview = sortClinics(payload.data);
  state.overviewReady = true;
  const loading = document.getElementById('cards-loading');
  loading.hidden = true;
  loading.classList.remove('is-error');
  document.getElementById('cards-grid').setAttribute('aria-busy', 'false');
  renderOverviewFinishedTotal();
  const st = document.getElementById('live-status');
  st.textContent = '● เรียลไทม์';
  st.classList.remove('offline', 'is-loading');
  document.getElementById('updated-at').textContent =
    payload.updated_at ? 'อัปเดต ' + new Date(payload.updated_at).toLocaleTimeString('th-TH') : '';
  renderCards();
  if (state.view === '3d') {
    const scenePayload = {
      ...payload,
      data: topOverviewClinics().map(clinicSceneData)
    };
    scene3DModule?.update3D(scenePayload);
    if (state.zoomCln && !state.simulatedAt) refreshZoomPeople(state.zoomCln); // ?????????????????????????????????????????�?????????????????? ??�?????????????????�?????????????????�??????
  }
  if (combo.open) renderCombo();
}

async function loadInitialOverview() {
  const loading = document.getElementById('cards-loading');
  const retry = document.getElementById('cards-retry-button');
  if (retry) retry.disabled = true;
  loading.classList.remove('is-error');
  loading.querySelector('.loading-error').hidden = true;
  loading.hidden = false;
  document.getElementById('cards-grid').setAttribute('aria-busy', 'true');
  const status = document.getElementById('live-status');
  status.innerHTML = '<span class="status-spinner" aria-hidden="true"></span>กำลังเชื่อมต่อข้อมูลแบบเรียลไทม์...';
  status.classList.remove('offline');
  status.classList.add('is-loading');
  try {
    const response = await fetch('/api/overview', { cache: 'no-store' });
    if (!response.ok) throw new Error(`overview_http_${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload.data)) throw new Error('overview_invalid_payload');
    applyUpdate(payload);
  } catch (_error) {
    if (!state.overviewReady) {
      loading.hidden = false;
      loading.classList.add('is-error');
      loading.querySelector('.loading-error').hidden = false;
      document.getElementById('cards-grid').setAttribute('aria-busy', 'false');
      status.textContent = 'โหลดข้อมูลไม่สำเร็จ';
      status.classList.remove('is-loading');
      status.classList.add('offline');
    }
  } finally {
    if (retry) retry.disabled = false;
  }
}

function connectSSE() {
  es = new EventSource('/api/realtime/stream');
  es.onmessage = (ev) => {
    try { applyUpdate(JSON.parse(ev.data)); } catch (_e) { /* ???????????? malformed frame */ }
  };
  es.onerror = () => {
    const st = document.getElementById('live-status');
    st.textContent = '● การเชื่อมต่อขาด กำลังเชื่อมใหม่...';
    st.classList.add('offline');
    // EventSource reconnect ??�??????
  };
}

/* ---------- ????????�???????????????????????�???????????� ---------- */
function newUsageEventId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.random() * 16 | 0;
    return (char === 'x' ? value : (value & 0x3 | 0x8)).toString(16);
  });
}

function logUsage(event, cln) {
  if (!usageConsentGranted) return;
  const payload = { event_id: newUsageEventId(), event };
  if (cln) payload.cln = String(cln);
  fetch('/api/usage', {
    method: 'POST', keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(() => {});
}

async function openDetail(cln) {
  logUsage('clinic_view', cln);
  state.selectedCln = cln;
  const c = state.overview.find((x) => x.cln === cln);
  document.getElementById('modal-title').textContent = c ? `${clinicDisplayName(c)} (${cln})` : cln;
  // ???????????�???????????????????????????????????? = ??????????????????/??�???????????????
  document.getElementById('pred-date').value = bangkokCalendarDate();
  updateThaiDateLabel();
  setPredictionTimeDefault();

  document.getElementById('predict-result').hidden = true;
  document.getElementById('modal').hidden = false;
  document.body.style.overflow = 'hidden';

  const charts = Promise.all([loadClinicStats(cln), loadChartLibrary()]).then(([stats, ChartConstructor]) => {
    if (state.selectedCln !== cln) return;
    renderDailyChart(stats.daily, ChartConstructor);
    renderHourlyChart(stats.profile, ChartConstructor);
  });
  await Promise.all([charts, runPredict(true)]);
}

function closeModal() {
  state.selectedCln = null;
  document.getElementById('modal').hidden = true;
  document.body.style.overflow = '';
  if (state.dailyChart) { state.dailyChart.destroy(); state.dailyChart = null; }
  if (state.hourlyChart) { state.hourlyChart.destroy(); state.hourlyChart = null; }
}

async function loadClinicStats(cln) {
  const res = await fetch(`/api/departments/${encodeURIComponent(cln)}/stats?days=30`);
  if (!res.ok) throw new Error(`clinic_stats_http_${res.status}`);
  return res.json();
}

function renderDailyChart(daily, ChartConstructor) {
  const ctx = document.getElementById('chart-daily');
  if (state.dailyChart) state.dailyChart.destroy();
  state.dailyChart = new ChartConstructor(ctx, {
    type: 'line',
    data: {
      labels: daily.map((d) => d.date.slice(5)),
      datasets: [{
        label: 'ผู้มารับบริการ (คน/วัน)',
        data: daily.map((d) => d.visits),
        borderColor: '#2563eb', tension: .3, pointRadius: 2
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true } }
    }
  });
}

function renderHourlyChart(profile, ChartConstructor) {
  const labels = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}`);
  const mk = (dt, key) => (profile[dt] || []).map((h) => h ? h[key] : null);
  const ctx = document.getElementById('chart-hourly');
  if (state.hourlyChart) state.hourlyChart.destroy();
  state.hourlyChart = new ChartConstructor(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'p50 วันธรรมดา', data: mk('weekday', 'doc_p50'), backgroundColor: 'rgba(37,99,235,.75)' },
        { label: 'p50 วันหยุด', data: mk('weekend', 'doc_p50'), backgroundColor: 'rgba(148,163,184,.75)' },
        { label: 'p90 วันธรรมดา', data: mk('weekday', 'doc_p90'), backgroundColor: 'rgba(37,99,235,.25)' }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, title: { display: true, text: 'นาที' } } }
    }
  });
}

async function runPredict(silent = false) {
  const cln = state.selectedCln;
  if (!cln) return;
  const btn = document.getElementById('pred-btn');
  const out = document.getElementById('predict-result');
  try {
    if (!silent) btn.disabled = true;
    const date = document.getElementById('pred-date').value;
    const time = document.getElementById('pred-time').value;
    const res = await fetch(`/api/departments/${encodeURIComponent(cln)}/predict?date=${date}&at=${encodeURIComponent(time)}`);
    const { data } = await res.json();
    if (data.closed) {
      out.innerHTML = `<div class="closed">${esc(data.reason)} · ${NEXT_DAY_HINT}</div>`;
    } else {
      let html = `
        ถ้าเข้ามา <b>${esc(data.requested_at)}</b> นาทีนี้ (คลินิก${data.day_type === 'weekday' ? 'วันธรรมดา' : 'วันหยุด'}):
        <div>ถึงพยาบาลคัดกรองประมาณ <b>${esc(data.nurse_screening ? data.nurse_screening.estimate : '-')}</b></div>
        <div>คาดว่าจบการพบแพทย์ <span class="est">${esc(data.doctor_finish.range_label)}</span> น.
        (กรณีคิวหนาแน่นประมาณ ${esc(data.doctor_finish.busy_case_estimate)})</div>
        <div class="note">${esc(data.sample.basis)}${data.live_adjusted ? ' · ปรับด้วยคิวจริงปัจจุบันแล้ว' : ''} · ค่าประมาณอาจคลาดเคลื่อนตามสถานการณ์จริง</div>`;
      html += closingHintHtml(data);
      out.innerHTML = html;
    }
    out.hidden = false;
  } catch (_e) {
    if (!silent) { out.innerHTML = '<div class="closed">การเชื่อมต่อผิดพลาด กรุณาลองอีกครั้ง</div>'; out.hidden = false; }
  } finally {
    btn.disabled = false;
  }
}

/* ---------- view toggle ---------- */
function setView(v) {
  state.view = v;
  scene3DModule?.setScene3DActive(v === '3d');
  hospitalMap3DModule?.setHospitalMapActive(v === 'hospital3d');
  if (v !== '3d') setMapLoading('clinic3d-loading', false);
  if (v !== 'hospital3d') setMapLoading('hospital3d-loading', false);
  if (v !== '3d' && state.conversationFocus) {
    scene3DModule?.stopConversationFocus();
    state.conversationFocus = false;
  }
  if (v !== 'hospital3d') hospitalMap3DModule?.stopMyLocationTracking();
  if (v !== '3d' && state.zoomCln) closeZoom();
  if (v === '3d') document.getElementById('zoom-panel').hidden = false;
  if (v === 'hospital3d') document.getElementById('zoom-panel').hidden = true;
  syncOverviewStatCardVisibility();
  document.getElementById('cards-view').hidden = v !== 'cards';
  document.getElementById('scene3d-view').hidden = v !== '3d';
  document.getElementById('hospital3d-view').hidden = v !== 'hospital3d';
  document.getElementById('btn-view-cards').classList.toggle('active', v === 'cards');
  document.getElementById('btn-view-3d').classList.toggle('active', v === '3d');
  document.getElementById('btn-view-hospital3d').classList.toggle('active', v === 'hospital3d');
  if (v === '3d') {
    setMapLoading('clinic3d-loading', true);
    void loadScene3D().then(async (module) => {
      if (state.view !== '3d') return;
      stopMapLoadingEstimate('clinic3d-loading');
      setMapLoadingProgress('clinic3d-loading', 35, 'โหลดส่วนประกอบแล้ว กำลังเตรียมฉาก...');
      await waitForMapPaint();
      if (state.view !== '3d') return;
      setMapLoadingProgress('clinic3d-loading', 60, 'กำลังสร้างฉากคลินิก 3D...');
      await waitForMapPaint();
      if (state.view !== '3d') return;
      module.setScene3DActive(true);
      module.init3D(document.getElementById('canvas3d'), topOverviewClinics().map(clinicSceneData));
      setMapLoadingProgress('clinic3d-loading', 90, 'กำลังวาดฉากคลินิก...');
      await waitForMapPaint();
      if (state.view === '3d') {
        setMapLoadingProgress('clinic3d-loading', 100, 'พร้อมใช้งาน');
        await finishMapLoading('clinic3d-loading', '3d');
      }
    }).catch((error) => {
      console.error('[view] clinic 3D load failed:', error);
      if (state.view === '3d') setMapLoading('clinic3d-loading', true, true);
    });
  }
  if (v === 'hospital3d') {
    setMapLoading('hospital3d-loading', true);
    void loadHospitalMap3D().then(async (module) => {
      if (state.view !== 'hospital3d') return;
      stopMapLoadingEstimate('hospital3d-loading');
      setMapLoadingProgress('hospital3d-loading', 35, 'โหลดส่วนประกอบแล้ว กำลังเตรียมฉาก...');
      await waitForMapPaint();
      if (state.view !== 'hospital3d') return;
      setMapLoadingProgress('hospital3d-loading', 60, 'กำลังสร้างแผนที่โรงพยาบาล 3D...');
      await waitForMapPaint();
      if (state.view !== 'hospital3d') return;
      module.setHospitalMapActive(true);
      module.initHospitalMap3D(document.getElementById('canvas-hospital3d'));
      setMapLoadingProgress('hospital3d-loading', 90, 'กำลังวาดแผนที่โรงพยาบาล...');
      await waitForMapPaint();
      if (state.view === 'hospital3d') {
        setMapLoadingProgress('hospital3d-loading', 100, 'พร้อมใช้งาน');
        await finishMapLoading('hospital3d-loading', 'hospital3d');
      }
    }).catch((error) => {
      console.error('[view] hospital 3D map load failed:', error);
      if (state.view === 'hospital3d') setMapLoading('hospital3d-loading', true, true);
    });
  }
}

/* ---------- ??�?????????????????????????????�????????� (???????????� 3D) ---------- */
// ??�?????????????????�??? -> "X ??????. Y ????????�???" (??�?????????????????�?????? 1 ??????. ??�?????�?????�????????????????????�???)
function fmtDuration(min) {
  if (min === null || min === undefined || isNaN(min)) return '–';
  const total = Math.round(Number(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} นาที`;
  return m === 0 ? `${h} ชั่วโมง` : `${h} ชั่วโมง ${m} นาที`;
}

function renderZoomPanel(j) {
  const clinic = state.overview.find((item) => item.cln === j.cln) || j;
  const profile = clinicProfile(clinic);
  document.getElementById('top-stats').classList.remove('is-loading');
  document.getElementById('top-stats').setAttribute('aria-busy', 'false');
  document.getElementById('zp-title').textContent = profile.displayName || j.cln;
  const s = j.summary || {};

  // ??????????????�????????�?????????????????� (public) ?�� ???????????�?????�????????????????????�???????????�??????????????�?????????/?????????????????????????????????????????????
  const isTimeTravel = state.simulatedAt !== null;
  document.getElementById('st-queue').textContent = isTimeTravel ? '–' : (s.queue_waiting ?? '–');
  document.getElementById('st-service').textContent = isTimeTravel ? '–' : (s.with_doctor ?? '–');
  document.getElementById('st-doctors').textContent = isTimeTravel ? '–' : (s.doctors ?? '–');
  document.getElementById('st-doctors-label').textContent = profile.roleLabel;
  document.getElementById('st-nurses').textContent = isTimeTravel ? '–' : (profile.sceneType === 'dentist' ? 0 : (s.nurses ?? j.nurses ?? '–'));
  const finishedToday = Number(s.finished_today);
  const patientsToday = Number(s.patients_today);
  const serviceToday = serviceProgressLabel(finishedToday, patientsToday);
  const patientsStat = document.getElementById('st-patients');
  patientsStat.textContent = isTimeTravel ? '–' : serviceToday;
  patientsStat.nextElementSibling.textContent = 'ตรวจแล้ว / ทั้งหมด';
  // avg_wait_min is queue dwell time, and can include stale records.  The
  // public card intentionally shows the calibrated prediction below instead.
  const estimatedWait = Number(s.estimated_wait_min);
  if (!isTimeTravel && Number.isFinite(estimatedWait) && estimatedWait >= 0) {
    state.lastWaitByCln.set(j.cln, estimatedWait);
  }
  const stableWait = Number.isFinite(estimatedWait) && estimatedWait >= 0
    ? estimatedWait
    : state.lastWaitByCln.get(j.cln);
  document.getElementById('st-wait').textContent = !isTimeTravel && Number.isFinite(stableWait)
    ? fmtDuration(stableWait) : '–';
  updateZoomServiceStatus(clinic);
  renderDentalActiveList(isTimeTravel ? [] : (j.doctors || []), { loading: isTimeTravel });

  const combo = document.getElementById('clinic-combo');
  if (document.activeElement !== combo) combo.value = profile.displayName || j.cln;

  const snapshotPromise = renderHistoricalSnapshot(j.cln);
  renderQuickPredict(j, snapshotPromise);
}

function simulatedAvatar(index, role = 'patient') {
  const people = [
    ['f', 'adult', 'blue', 'light'], ['m', 'adult', 'green', 'tan'],
    ['f', 'elder', 'rose', 'medium'], ['m', 'elder', 'teal', 'tan'],
    ['f', 'adult', 'purple', 'light'], ['m', 'adult', 'orange', 'medium']
  ];
  const [gender, ageGroup, shirt, skin] = people[index % people.length];
  return { gender, ageGroup, hair: ageGroup === 'elder' ? 'gray' : 'black', shirt: role === 'doctor' ? 'blue' : shirt, skin };
}

function renderDentalActiveList(doctors = [], options = {}) {
  const panel = document.getElementById('dental-active');
  const clinic = state.overview.find((item) => item.cln === state.zoomCln) || {};
  const isDental = clinicProfile(clinic).sceneType === 'dentist';
  panel.hidden = !isDental;
  if (!isDental) return;

  const list = document.getElementById('dental-active-list');
  const count = document.getElementById('dental-active-count');
  const note = document.getElementById('dental-active-note');
  const items = Array.isArray(doctors) ? doctors : [];
  count.textContent = `${items.length} คน`;
  if (options.loading) note.textContent = 'กำลังโหลดรายชื่อทันตแพทย์...';
  else if (options.unavailable) note.textContent = 'ไม่พบข้อมูลทันตแพทย์สำหรับช่วงเวลานี้';
  else if (options.closed) note.textContent = 'คลินิกปิดให้บริการในช่วงเวลานี้';
  else if (options.historical) note.textContent = `ข้อมูล ณ ${options.date || ''} ${options.at || ''} น.`;
  else note.textContent = 'รายชื่ออ้างอิงจากข้อมูล HIS ล่าสุดภายใน 3 ชั่วโมง';

  if (options.loading || options.unavailable || options.closed || !items.length) {
    const message = options.loading ? 'กำลังโหลดข้อมูล...' 
      : options.unavailable ? 'ไม่พบข้อมูลสำหรับช่วงเวลานี้'
        : options.closed ? 'คลินิกปิดให้บริการในขณะนี้'
          : 'ยังไม่มีทันตแพทย์ active';
    list.innerHTML = `<li class="dental-active-empty">${esc(message)}</li>`;
    return;
  }
  list.innerHTML = items.map((doctor, index) => {
    const code = String(doctor.code || '');
    const name = doctor.name || `ทันตแพทย์ ${code}`;
    const age = doctor.last_record_min ?? doctor.record_age_min;
    const room = Number(doctor.room) || index + 1;
    return `<li><span class="dental-person-main"><b>${esc(name)}</b><small>รหัส ${esc(code)}</small></span>
      <span class="dental-person-meta">ห้อง ${room}<small>อัปเดต ${esc(fmtDuration(age))} ที่แล้ว</small></span></li>`;
  }).join('');
}

function snapshotToInterior(base, snapshot) {
  const c = snapshot.conditions;
  const profile = clinicProfile(base);
  const isDental = profile.sceneType === 'dentist';
  const hallTotal = c.waiting_nurse + c.waiting_doctor;
  const hallCount = isDental ? Math.max(0, Number(c.waiting_doctor) || 0) : Math.min(hallTotal, 12);
  const hall = Array.from({ length: hallCount }, (_, i) => ({
    stage: !isDental && i < c.waiting_nurse ? 'at_nurse' : 'wait_doctor',
    avatar: simulatedAvatar(i)
  }));
  const hasDoctorCodeHistory = Array.isArray(snapshot.active_doctor_codes)
    || Array.isArray(snapshot.doctors_examined_by_code);
  const examinedByCode = new Map((snapshot.doctors_examined_by_code || [])
    .map((doctor) => [String(doctor.code || '').trim(), Math.max(0, Number(doctor.count) || 0)])
    .filter(([code]) => code));
  const historicalDoctorCodes = [...new Set([
    ...(snapshot.active_doctor_codes || []).map((code) => String(code).trim()).filter(Boolean),
    ...examinedByCode.keys()
  ])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 4);
  const doctors = isDental && Array.isArray(snapshot.active_dentists)
    ? snapshot.active_dentists.map((doctor, i) => ({
      ...doctor, room: i + 1, patient: null, room_type: 'dental',
      room_label: `ห้องทันตกรรม ${i + 1}\n${doctor.name || `ทันตแพทย์ ${doctor.code || ''}`}`
    }))
    : hasDoctorCodeHistory
      ? historicalDoctorCodes.map((code, i) => ({
        code,
        room: i + 1,
        patient: { avatar: simulatedAvatar(i + 1) },
        completed_visits: examinedByCode.get(code) ?? 0
      }))
      : Array.from({ length: Math.min(snapshot.doctors_active, 4) }, (_, i) => ({
        code: `SIM-${String(i + 1).padStart(2, '0')}`,
        room: i + 1,
        patient: { avatar: simulatedAvatar(i + 1) }
      }));
  return {
    ...base,
    name: profile.displayName,
    staff_label: profile.roleLabel,
    staff_kind: profile.sceneType,
    staff_shirt: profile.shirt,
    interior_type: isDental ? 'dental' : (clinicHours(base).isEr ? 'er' : 'opd'),
    hall,
    hall_total: isDental ? hallCount : hallTotal,
    doctors: isDental ? doctors.map((doctor) => ({ ...doctor, patient: null, room_type: 'dental' })) : doctors,
    // HIS has no historical nurse presence event. A visible triage queue gets
    // one generic nurse station rather than inventing an exact headcount.
    nurses: isDental ? 0 : (c.waiting_nurse > 0 ? 1 : 0),
    transports: [],
    simulation_at: snapshot.at,
    historical_simulation: true
  };
}

// ??????????????�??�????????? "??�??????????????�???????????????" ??�?????�????????? sheet (public)
async function renderQuickPredict(j, snapshotPromise = Promise.resolve(null)) {
  const el = document.getElementById('zp-predict');
  const nonce = ++state.predictionNonce;
  const simulatedAt = state.simulatedAt;
  const query = simulatedAt
    ? `?date=${encodeURIComponent(localDate())}&at=${encodeURIComponent(simulatedAt)}`
    : '';
  try {
    const res = await fetch(`/api/departments/${encodeURIComponent(j.cln)}/predict${query}`);
    const { data } = await res.json();
    if (state.zoomCln !== j.cln || state.predictionNonce !== nonce || state.simulatedAt !== simulatedAt || !data) return;
    const snapshot = simulatedAt ? await snapshotPromise : null;
    if (state.zoomCln !== j.cln || state.predictionNonce !== nonce || state.simulatedAt !== simulatedAt) return;
    const conditions = snapshot?.available ? snapshot.conditions : null;
    const noHistoricalBacklog = conditions
      && Number(conditions.waiting_nurse || 0) + Number(conditions.waiting_doctor || 0) === 0
      && Number(conditions.with_doctor || 0) === 0;
    if (!data.closed && noHistoricalBacklog && data.doctor_finish) {
      data.doctor_finish = {
        ...data.doctor_finish,
        estimate: simulatedAt,
        wait_min: 0,
        busy_case_min: 0,
        busy_case_estimate: simulatedAt,
        range_label: `${simulatedAt}–${simulatedAt}`
      };
      data.live_adjusted = true;
    }
    if (data.closed) {
      document.getElementById('st-wait').textContent = '–';
      el.innerHTML = `<span class="closed">${esc(data.reason)} · ${NEXT_DAY_HINT}</span>`;
    } else {
      const predictedWait = Number(data.doctor_finish?.wait_min);
      if (Number.isFinite(predictedWait) && predictedWait >= 0) {
        state.lastWaitByCln.set(j.cln, predictedWait);
        document.getElementById('st-wait').textContent = fmtDuration(predictedWait);
      }
      const sampleCount = data.sample?.wait_samples;
      const sampleNote = sampleCount !== null && sampleCount !== undefined && Number.isFinite(Number(sampleCount))
        ? ` · จากตัวอย่างข้อมูล ${esc(sampleCount)} รายการ`
        : '';
      const basis = simulatedAt
        ? `<span class="note">จำลองตามเวลา ${esc(simulatedAt)} น. ${sampleNote}</span>`
        : (data.live_adjusted
          ? `<span class="note">ปรับด้วยคิวจริงปัจจุบันแล้ว${sampleNote}</span>`
          : `<span class="note">อ้างอิงสถิติย้อนหลัง 30 วัน${sampleNote}</span>`);
      el.innerHTML = `คาดว่าจบการพบแพทย์ <b>${esc(data.doctor_finish.range_label)}</b> น.
        ${basis}
        ${data.doctor_finish.capped ? '<span class="note">จำกัดการคาดการณ์ไว้ไม่เกิน 4 ชั่วโมง</span>' : ''}
        ${closingHintHtml(data, true)}`;
    }
  } catch (_e) {
    const fallbackWait = Number(j.summary?.estimated_wait_min);
    if (state.zoomCln === j.cln && state.predictionNonce === nonce && state.simulatedAt === simulatedAt
      && !simulatedAt && Number.isFinite(fallbackWait)) {
      document.getElementById('st-wait').textContent = fmtDuration(fallbackWait);
    }
    el.textContent = 'ไม่สามารถคำนวณได้';
  }
}

async function renderHistoricalSnapshot(cln) {
  const el = document.getElementById('zp-snapshot');
  const simulatedAt = state.simulatedAt;
  const patientsLabel = document.getElementById('st-patients').nextElementSibling;
  patientsLabel.textContent = 'ตรวจแล้ว / ทั้งหมด';
  if (!simulatedAt) {
    el.hidden = true;
    return null;
  }
  const selectedClinic = state.overview.find((item) => item.cln === cln) || {};
  if (clinicProfile(selectedClinic).sceneType === 'dentist') {
    renderDentalActiveList([], { loading: true, historical: true });
  }
  const nonce = ++state.snapshotNonce;
  el.hidden = false;
  el.innerHTML = `<span class="loading-inline"><span class="inline-spinner" aria-hidden="true"></span>กำลังโหลดข้อมูลย้อนหลัง ณ ${esc(simulatedAt)} น.</span>`;
  try {
    const res = await fetch(`/api/departments/${encodeURIComponent(cln)}/snapshot?date=${encodeURIComponent(localDate())}&at=${encodeURIComponent(simulatedAt)}`);
    const { data } = await res.json();
    if (state.zoomCln !== cln || state.snapshotNonce !== nonce || state.simulatedAt !== simulatedAt || !data) return null;
    if (!data.available) {
      renderDentalActiveList([], { historical: true, unavailable: true });
      document.getElementById('st-queue').textContent = '–';
      document.getElementById('st-service').textContent = '–';
      document.getElementById('st-doctors').textContent = '–';
      document.getElementById('st-nurses').textContent = '–';
      document.getElementById('st-patients').textContent = '–';
      el.innerHTML = `<span class="note">ไม่มีข้อมูลย้อนหลังสำหรับเวลา ${esc(simulatedAt)} น. (ข้อมูลยังไม่พร้อมใช้งาน)</span>`;
      return null;
    }
    const c = data.conditions;
    const base = state.overview.find((item) => item.cln === cln);
    const profile = clinicProfile(base || {});
    const clinicOpen = base ? clinicIsOpenAt(base, selectedServiceMinutes()) : true;
    if (profile.sceneType === 'dentist') {
      renderDentalActiveList(clinicOpen ? (data.active_dentists || []) : [], {
        historical: true, date: data.date, at: data.at, closed: !clinicOpen
      });
    }
    document.getElementById('st-queue').textContent = c.waiting_nurse + c.waiting_doctor;
    document.getElementById('st-service').textContent = c.with_doctor;
    document.getElementById('st-doctors').textContent = data.doctors_active;
    document.getElementById('st-doctors-label').textContent = profile.roleLabel;
    document.getElementById('st-nurses').textContent = profile.sceneType === 'dentist' ? 0 : (c.waiting_nurse > 0 ? 1 : 0);
    document.getElementById('st-patients').textContent = serviceProgressLabel(c.examined_by_doctor ?? c.finished, data.patients_total);
    // Replace live persons in the focused diorama with deterministic synthetic
    // figures derived from this historical aggregate; no historic PII is sent.
    if (base) {
      const historicalInterior = snapshotToInterior(base, data);
      if (!clinicOpen) {
        historicalInterior.doctors = [];
        historicalInterior.hall = [];
        historicalInterior.nurses = 0;
        historicalInterior.transports = [];
      }
      scene3DModule?.setZoomPeople(cln, historicalInterior);
    }
    el.innerHTML = `<div class="snapshot-title">ข้อมูลย้อนหลัง ณ ${esc(data.at)} น. <span>คำนวณจากข้อมูล HIS</span></div>
      <div class="snapshot-grid">
        <span><b>${data.patients_total}</b> ทั้งหมด</span>
        <span><b>${c.waiting_nurse}</b> รอคัดกรอง</span>
        <span><b>${c.waiting_doctor}</b> รอพบแพทย์</span>
        <span><b>${c.with_doctor}</b> อยู่กับแพทย์</span>
        <span><b>${data.doctors_active}</b>${data.dental ? ' ทันตแพทย์ active' : ' แพทย์ active'}</span>
        <span><b>${c.examined_by_doctor ?? c.finished}</b> ตรวจแล้ว</span>
        <span><b>${c.cancelled_no_show}</b>${data.dental ? ' ยกเลิก/ไม่มาตามนัด' : ' ยกเลิก'}</span>
      </div>
      <p>ข้อมูลสรุปตามเวลาเพื่อการจำลอง ไม่ใช่ข้อมูลระบุตัวบุคคล และอาจแตกต่างจากสถานะปัจจุบัน</p>`;
    return data;
  } catch (_e) {
    if (state.zoomCln === cln && state.snapshotNonce === nonce) {
      el.innerHTML = '<span class="note">ไม่สามารถโหลดข้อมูลย้อนหลังได้</span>';
    }
    return null;
  }
}

async function refreshZoomPeople(cln) {
  try {
    const res = await fetch(`/api/departments/${encodeURIComponent(cln)}/people`);
    if (!res.ok) throw new Error(`clinic_people_http_${res.status}`);
    const j = await res.json();
    if (state.zoomCln !== cln) return;
    const clinic = state.overview.find((item) => item.cln === cln) || j;
    const profile = clinicProfile(clinic);
    const isDental = profile.sceneType === 'dentist';
    const peopleData = {
      ...j,
      name: profile.displayName || j.name || j.cln,
      staff_label: profile.roleLabel,
      staff_kind: profile.sceneType,
      staff_shirt: profile.shirt,
      interior_type: isDental ? 'dental' : j.interior_type,
      ...(isDental ? {
        doctors: (j.doctors || []).map((doctor) => ({ ...doctor, patient: null, room_type: 'dental' })),
        hall: Array.isArray(j.hall) ? j.hall : [],
        hall_total: Number.isFinite(Number(j.summary?.queue_waiting))
          ? Number(j.summary.queue_waiting)
          : (Array.isArray(j.hall) ? j.hall.length : 0),
        nurses: 0, transports: [],
        summary: { ...(j.summary || {}), nurses: 0 }
      } : {})
    };
    const displayData = clinicIsOpenAt(clinic, selectedServiceMinutes()) ? peopleData : {
      ...peopleData, doctors: [], hall: [], nurses: 0, transports: [],
      summary: { ...(peopleData.summary || {}), doctors: 0, nurses: 0 }
    };
    renderZoomPanel(displayData);
    scene3DModule?.setZoomPeople(cln, displayData);
  } catch (_e) {
    if (state.zoomCln === cln) {
      document.getElementById('top-stats').classList.remove('is-loading');
      document.getElementById('top-stats').setAttribute('aria-busy', 'false');
      document.getElementById('zp-title').textContent = clinicDisplayName(state.overview.find((item) => item.cln === cln) || { cln });
      document.getElementById('zp-predict').innerHTML = '<span class="loading-inline is-error">โหลดข้อมูลคลินิกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง</span>';
    }
  }
}

function closeZoom() {
  const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
  state.zoomCln = null;
  state.conversationFocus = false;
  scene3DModule?.stopConversationFocus();
  scene3DModule?.exitZoom();
  document.getElementById('zoom-panel').hidden = !isDesktop;
  syncOverviewStatCardVisibility();
  document.getElementById('top-stats').hidden = true;
  document.getElementById('picker-selected').hidden = true;
  document.getElementById('clinic-combo').value = '';
  closeCombo();
  if (isDesktop) setSheetCollapsed(true);
  renderDesktopDeptList();
}

function setSheetCollapsed(collapsed) {
  const panel = document.getElementById('zoom-panel');
  const grip = document.getElementById('sheet-grip-button');
  const stateLabel = grip?.querySelector('.sheet-state');
  panel?.classList.toggle('collapsed', collapsed);
  grip?.setAttribute('aria-expanded', String(!collapsed));
  if (stateLabel) stateLabel.textContent = collapsed ? 'แตะเพื่อขยาย' : 'แตะเพื่อพับ';
}

function collapseSheet() {
  if (state.zoomCln) setSheetCollapsed(true);
}

async function openZoom(cln) {
  const scene = await loadScene3D();
  if (state.view !== '3d') return;
  const clinic = state.overview.find((x) => x.cln === cln);
  state.conversationFocus = false;
  scene.init3D(document.getElementById('canvas3d'), topOverviewClinics().map(clinicSceneData));
  if (!scene.focusDept(cln, clinic ? clinicSceneData(clinic) : null)) return;
  document.getElementById('zoom-panel').hidden = false;
  setSheetCollapsed(false);
  if (state.zoomCln !== cln) logUsage('clinic_view', cln);
  state.zoomCln = cln;
  syncOverviewStatCardVisibility();
  document.getElementById('top-stats').hidden = false;
  document.getElementById('picker-selected').hidden = false;
  document.getElementById('top-stats').classList.add('is-loading');
  document.getElementById('top-stats').setAttribute('aria-busy', 'true');
  document.getElementById('zp-title').textContent = 'กำลังโหลดข้อมูลคลินิก...';
  ['st-queue', 'st-service', 'st-doctors', 'st-nurses', 'st-patients', 'st-wait'].forEach((id) => {
    document.getElementById(id).textContent = '–';
  });
  document.getElementById('zp-predict').innerHTML = '<span class="loading-inline"><span class="inline-spinner" aria-hidden="true"></span>กำลังโหลดข้อมูลและคำนวณเวลารอ...</span>';
  const c = clinic;
  if (c) document.getElementById('clinic-combo').value = clinicDisplayName(c);
  renderDesktopDeptList();
  await refreshZoomPeople(cln);
}

async function toggleConversationFocus() {
  if (state.view !== '3d' || state.zoomCln) return;
  const scene = await loadScene3D();
  if (state.view !== '3d' || state.zoomCln) return;
  if (state.conversationFocus) {
    scene.stopConversationFocus();
    state.conversationFocus = false;
  } else if (scene.startConversationFocus()) {
    state.conversationFocus = true;
  }
  syncOverviewStatCardVisibility();
}

/* ---------- combobox ??�???????????�?????????????????� ---------- */
const combo = { open: false, active: -1, items: [] };

function comboFilter() {
  const q = document.getElementById('clinic-combo').value.trim().toLocaleLowerCase('th');
  const selected = state.overview.find((c) => c.cln === state.zoomCln);
  // ??�????????????????????�???????????????????????�????????�???????????�??????????????�????????? ???????????�?????�?????�?????????????????� (???????????�?????????)
  if (!q || (selected && clinicDisplayName(selected).toLocaleLowerCase('th') === q)) return state.overview;
  return filterClinics(state.overview, q);
}

function renderCombo() {
  const ul = document.getElementById('clinic-listbox');
  combo.items = comboFilter();
  if (combo.active >= combo.items.length) combo.active = combo.items.length - 1;
  ul.innerHTML = combo.items.length
    ? combo.items.map((c, i) => `
      <li role="option" id="opt-${i}" data-cln="${esc(c.cln)}"
          class="${i === combo.active ? 'active' : ''}${c.cln === state.zoomCln ? ' selected' : ''}"
          aria-selected="${c.cln === state.zoomCln}">
        <i class="dot" style="background:${densityColor(c.density.value)}"></i>
        <span class="nm">${esc(clinicDisplayName(c))}</span>
        <span class="qn">${displayWaitingTotal(c)} คิวรอ</span>
      </li>`).join('')
    : '<li class="combo-empty" role="presentation">ไม่พบคลินิกที่ค้นหา</li>';
  const input = document.getElementById('clinic-combo');
  if (combo.active >= 0) input.setAttribute('aria-activedescendant', `opt-${combo.active}`);
  else input.removeAttribute('aria-activedescendant');
}

function openCombo() {
  combo.open = true;
  document.getElementById('picker-panel').classList.add('combo-open');
  document.getElementById('zoom-panel')?.classList.add('picker-open');
  document.getElementById('clinic-listbox').hidden = false;
  document.getElementById('clinic-combo').setAttribute('aria-expanded', 'true');
  renderCombo();
  document.querySelector('#clinic-listbox li.selected')?.scrollIntoView({ block: 'nearest' });
}

function closeCombo() {
  combo.open = false;
  combo.active = -1;
  document.getElementById('picker-panel').classList.remove('combo-open');
  document.getElementById('zoom-panel')?.classList.remove('picker-open');
  document.getElementById('clinic-listbox').hidden = true;
  const input = document.getElementById('clinic-combo');
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

function pickClinic(cln) {
  closeCombo();
  document.getElementById('clinic-combo').blur();
  if (cln && cln !== state.zoomCln) openZoom(cln);
  else if (cln) document.getElementById('clinic-combo').value = clinicDisplayName(state.overview.find((c) => c.cln === cln));
}

function initCombo() {
  const input = document.getElementById('clinic-combo');
  const list = document.getElementById('clinic-listbox');

  input.addEventListener('focus', () => { input.select(); openCombo(); });
  input.addEventListener('click', () => { if (!combo.open) openCombo(); });
  input.addEventListener('input', () => { combo.active = 0; if (!combo.open) openCombo(); else renderCombo(); });
  input.addEventListener('blur', () => {
    closeCombo();
    // ???????????????????????�????????�???????????�???????????? ??�?????????????????????????????????????????????????????�??�?????????????????�?????�???????????�
    const c = state.overview.find((x) => x.cln === state.zoomCln);
    input.value = c ? clinicDisplayName(c) : '';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!combo.open) { openCombo(); return; }
      const n = combo.items.length;
      if (!n) return;
      combo.active = e.key === 'ArrowDown' ? (combo.active + 1) % n : (combo.active - 1 + n) % n;
      renderCombo();
      document.getElementById(`opt-${combo.active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      if (combo.open && combo.items[combo.active]) { e.preventDefault(); pickClinic(combo.items[combo.active].cln); }
    } else if (e.key === 'Escape' && combo.open) {
      e.stopPropagation();
      closeCombo();
      input.blur();
    }
  });
  // pointerdown รองรับทั้งเมาส์และ touch และกัน blur ก่อนเลือก option
  list.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const li = e.target.closest('li[data-cln]');
    if (li) pickClinic(li.dataset.cln);
  });
  document.getElementById('combo-toggle').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (combo.open) { closeCombo(); input.blur(); } else { input.focus(); }
  });
}

function initTimeTravel() {
  const panel = document.getElementById('time-travel-panel');
  const toggle = document.getElementById('btn-time-travel');
  const range = document.getElementById('time-travel-range');
  let debounce;
  const resetToRealtime = () => {
    state.simulatedAt = null;
    const currentMin = Math.round(bangkokMinutesNow() / 60) * 60;
    range.value = Math.min(TIME_TRAVEL_MAX, Math.max(TIME_TRAVEL_MIN, currentMin));
    updateTimeTravelUi();
    updateZoomServiceStatus();
    if (state.zoomCln) {
      const snapshotPromise = renderHistoricalSnapshot(state.zoomCln);
      renderQuickPredict({ cln: state.zoomCln }, snapshotPromise);
      refreshZoomPeople(state.zoomCln);
    }
  };
  const setOpen = (open) => {
    state.timeTravelOpen = open;
    panel.hidden = !open;
    if (!open) {
      resetToRealtime();
      return;
    }
    state.simulatedAt = minToTime(Number(range.value));
    updateTimeTravelUi();
    updateZoomServiceStatus();
    if (state.zoomCln) {
      const snapshotPromise = renderHistoricalSnapshot(state.zoomCln);
      renderQuickPredict({ cln: state.zoomCln }, snapshotPromise);
    }
  };
  const apply = () => {
    state.simulatedAt = minToTime(Number(range.value));
    updateTimeTravelUi();
    updateZoomServiceStatus();
    if (state.zoomCln) {
      const snapshotPromise = renderHistoricalSnapshot(state.zoomCln);
      renderQuickPredict({ cln: state.zoomCln }, snapshotPromise);
    }
  };
  range.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(apply, 120);
  });
  range.addEventListener('change', () => { clearTimeout(debounce); apply(); });
  toggle.addEventListener('click', () => setOpen(!state.timeTravelOpen));
  updateTimeTravelUi();
}

/* วัด header + visual viewport (คีย์บอร์ดมือถือ) เพื่อกัน bottom sheet ซ้อนทับ header/ถูกคีย์บอร์ดบัง */
function syncSheetViewport() {
  const root = document.documentElement;
  const header = document.querySelector('header');
  if (header) root.style.setProperty('--header-h', `${Math.ceil(header.getBoundingClientRect().height)}px`);
  const vv = window.visualViewport;
  const zoomed = vv && vv.scale > 1.01;
  const vh = vv && !zoomed ? vv.height : window.innerHeight;
  const kb = vv && !zoomed ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  root.style.setProperty('--vv-h', `${Math.round(vh)}px`);
  root.style.setProperty('--kb-offset', `${kb > 80 ? kb : 0}px`);
  document.getElementById('zoom-panel')?.classList.toggle('keyboard-open', kb > 80);
}

function initSheetCard() {
  const panel = document.getElementById('zoom-panel');
  const grip = document.getElementById('sheet-grip-button');
  syncSheetViewport();
  window.addEventListener('resize', syncSheetViewport);
  window.addEventListener('orientationchange', syncSheetViewport);
  window.visualViewport?.addEventListener('resize', syncSheetViewport);
  window.visualViewport?.addEventListener('scroll', syncSheetViewport);
  const headerEl = document.querySelector('header');
  if (headerEl && 'ResizeObserver' in window) new ResizeObserver(syncSheetViewport).observe(headerEl);
  if (window.matchMedia('(min-width: 1024px)').matches && !state.zoomCln) setSheetCollapsed(true);
  window.addEventListener('resize', () => {
    if (window.matchMedia('(min-width: 1024px)').matches && !state.zoomCln) setSheetCollapsed(true);
  });
  grip.addEventListener('click', () => {
    setSheetCollapsed(!panel.classList.contains('collapsed'));
  });
  document.addEventListener('pointerdown', (event) => {
    const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
    if (!isDesktop && state.view === '3d' && state.zoomCln && !panel.contains(event.target)) collapseSheet();
  });
}

function initCardsFilter() {
  const input = document.getElementById('cards-filter-input');
  const clear = document.getElementById('cards-filter-clear');
  input.addEventListener('input', () => {
    state.cardsFilter = input.value;
    renderCards();
  });
  clear.addEventListener('click', () => {
    input.value = '';
    state.cardsFilter = '';
    renderCards();
    input.focus();
  });
}

/* ---------- รายงานการเข้าใช้งาน (admin: เปิดด้วย double-click ที่โลโก้) ---------- */
const USAGE_KEY_STORAGE = 'wr_usage_admin_key';
let usageLoading = false;
let usageAuthenticated = false;

function usageAdminKey() {
  try { return sessionStorage.getItem(USAGE_KEY_STORAGE) || ''; } catch (_e) { return ''; }
}

function saveUsageAdminKey(key) {
  try { sessionStorage.setItem(USAGE_KEY_STORAGE, key); } catch (_e) { /* storage อาจถูกปิด */ }
}

function clearUsageAdminKey() {
  try { sessionStorage.removeItem(USAGE_KEY_STORAGE); } catch (_e) { /* ignore */ }
}

function showUsageAuth(message) {
  usageAuthenticated = false;
  document.getElementById('usage-report').hidden = false;
  document.getElementById('usage-tab-content').hidden = false;
  document.getElementById('usage-auth').hidden = false;
  document.querySelectorAll('#usage-report > .usage-stats, #usage-report > .usage-section').forEach((el) => { el.hidden = true; });
  document.getElementById('usage-status').hidden = true;
  const err = document.getElementById('usage-auth-error');
  if (message) { err.textContent = message; err.hidden = false; }
  else err.hidden = true;
}

function setUsageStatus(text) {
  const el = document.getElementById('usage-status');
  el.hidden = !text;
  el.textContent = text || '';
}

function renderUsageReport(payload) {
  const fmt = new Intl.NumberFormat('th-TH');
  const totals = payload.totals || {};
  document.getElementById('usage-total-app').textContent = fmt.format(Number(totals.app_open) || 0);
  document.getElementById('usage-total-view').textContent = fmt.format(Number(totals.clinic_view) || 0);

  const clinics = Array.isArray(payload.by_clinic) ? payload.by_clinic : [];
  const list = document.getElementById('usage-clinic-list');
  document.getElementById('usage-clinic-empty').hidden = clinics.length > 0;
  const maxViews = clinics.length ? Math.max(...clinics.map((r) => Number(r.views) || 0)) : 0;
  list.innerHTML = clinics.map((row, index) => {
    const views = Number(row.views) || 0;
    const pct = maxViews ? Math.max(3, Math.round((views / maxViews) * 100)) : 0;
    return `<li>
      <span class="usage-rank-no${index < 3 ? ' top' : ''}">${index + 1}</span>
      <span class="usage-rank-info">
        <b>${esc(row.name || row.cln)}</b>
        <small>รหัส ${esc(row.cln)}</small>
        <span class="usage-rank-bar"><i style="width:${pct}%"></i></span>
      </span>
      <b class="usage-rank-count">${fmt.format(views)}</b>
    </li>`;
  }).join('');

  const days = Array.isArray(payload.by_day) ? payload.by_day : [];
  const chart = document.getElementById('usage-day-chart');
  const note = document.getElementById('usage-chart-note');
  document.getElementById('usage-day-empty').hidden = days.length > 0;
  const maxShownDays = window.matchMedia('(min-width: 900px)').matches ? 31 : 14;
  const shown = days.slice(0, maxShownDays); // จอใหญ่แสดงได้มากขึ้น ส่วนมือถือคงกราฟกระชับ
  note.hidden = days.length <= shown.length;
  if (!note.hidden) note.textContent = `แสดง ${shown.length} วันล่าสุด จากทั้งหมด ${fmt.format(days.length)} วัน`;
  chart.hidden = !shown.length;
  const maxTotal = shown.length
    ? Math.max(...shown.map((d) => (Number(d.app_open) || 0) + (Number(d.clinic_view) || 0)))
    : 0;
  chart.innerHTML = shown.map((row) => {
    const app = Number(row.app_open) || 0;
    const view = Number(row.clinic_view) || 0;
    const total = app + view;
    const h = maxTotal ? Math.max(4, Math.round((total / maxTotal) * 100)) : 0;
    const viewPct = total ? Math.round((view / total) * 100) : 0;
    const label = `${Number(row.date.slice(8, 10))}/${Number(row.date.slice(5, 7))}`;
    return `<div class="usage-col" title="${esc(formatThaiDate(row.date))} · เปิดใช้งาน ${fmt.format(app)} · เข้าดูคลินิก ${fmt.format(view)}">
      <span class="usage-col-bars" style="height:${h}%"><i class="b-app" style="height:${100 - viewPct}%"></i><i class="b-view" style="height:${viewPct}%"></i></span>
      <small>${label}</small>
    </div>`;
  }).join('');
}

async function loadUsageReport() {
  if (usageLoading) return;
  usageLoading = true;
  const report = document.getElementById('usage-report');
  const auth = document.getElementById('usage-auth');
  auth.hidden = true;
  report.hidden = false;
  document.getElementById('usage-tab-content').hidden = false;
  document.querySelectorAll('#usage-report > .usage-stats, #usage-report > .usage-section').forEach((el) => { el.hidden = false; });
  setUsageStatus('กำลังโหลดรายงาน...');
  const headers = {};
  const key = usageAdminKey();
  if (!key) {
    usageAuthenticated = false;
    showUsageAuth('กรุณากรอก Admin Key เพื่อดูรายงาน');
    usageLoading = false;
    return;
  }
  if (key) headers['x-admin-api-key'] = key;
  try {
    const days = document.querySelector('#usage-period button.active')?.dataset.days ?? '0';
    const res = await fetch(`/api/admin/usage/report?days=${encodeURIComponent(days)}`, { headers, cache: 'no-store' });
    if (res.status === 401) {
      clearUsageAdminKey();
      usageAuthenticated = false;
      showUsageAuth('Admin Key ไม่ถูกต้อง กรุณาลองใหม่');
      return;
    }
    if (res.status === 503) {
      usageAuthenticated = false;
      showUsageAuth('ระบบยังไม่ได้ตั้งค่า Admin Key (ADMIN_API_KEY) จึงเปิดรายงานไม่ได้');
      return;
    }
    if (!res.ok) throw new Error(`http_${res.status}`);
    renderUsageReport(await res.json());
    usageAuthenticated = true;
    setUsageStatus('');
  } catch (_e) {
    showUsageAuth('โหลดรายงานไม่สำเร็จ กรุณาลองอีกครั้ง');
  } finally {
    usageLoading = false;
  }
}

let scheduleLoading = false;
let clinicSession = null;
let operatingClinics = [];
let scheduleClinicOptions = [];
let clinicDashboardClinics = [];
function adminHeaders() { return clinicSession?.csrf_token ? { 'x-csrf-token': clinicSession.csrf_token } : {}; }
function reasonMutationHeaders() {
  if (!clinicSession) { showClinicLogin(); return null; }
  return { ...adminHeaders(), 'Content-Type': 'application/json' };
}
function showClinicLogin(message = '') {
  clinicSession = null;
  const activeTab = document.querySelector('[data-admin-tab].active')?.dataset.adminTab;
  document.getElementById('clinic-session-login').hidden = !['schedule', 'settings', 'hours'].includes(activeTab);
  document.getElementById('clinic-session-bar').hidden = true;
  document.getElementById('clinic-session-content').hidden = true;
  document.getElementById('clinic-settings-content').hidden = true;
  document.getElementById('clinic-operating-hours-content').hidden = true;
  document.getElementById('clinic-settings-login-note').hidden = activeTab !== 'settings';
  document.getElementById('clinic-admin-only-content').hidden = false;
  document.getElementById('clinic-admin-required-note').hidden = true;
  document.querySelector('[data-admin-tab="approvals"]').hidden = false;
  const error = document.getElementById('clinic-login-error'); error.textContent = message; error.hidden = !message;
}
function setClinicSession(session) {
  clinicSession = session || null;
  document.getElementById('clinic-session-bar').hidden = !session;
  document.getElementById('clinic-session-login').hidden = Boolean(session);
  document.getElementById('clinic-session-content').hidden = !session;
  document.getElementById('clinic-settings-content').hidden = !session;
  document.getElementById('clinic-operating-hours-content').hidden = !session;
  document.getElementById('clinic-settings-login-note').hidden = Boolean(session) || document.querySelector('[data-admin-tab].active')?.dataset.adminTab !== 'settings';
  const isAdmin = session?.user?.role === 'admin';
  document.querySelector('[data-admin-tab="approvals"]').hidden = Boolean(session) && !isAdmin;
  document.getElementById('clinic-admin-only-content').hidden = Boolean(session) && !isAdmin;
  document.getElementById('clinic-admin-required-note').hidden = !session || isAdmin;
  if (session) {
    document.getElementById('clinic-session-user').textContent = `${session.user.display_name} (${session.user.username})`;
    document.getElementById('clinic-session-role').textContent = isAdmin ? 'ADMIN' : 'USER';
  }
}
async function loadClinicAdminSession() {
  try {
    const response = await fetch('/api/admin/auth/session', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) { showClinicLogin(); return; }
    const session = await response.json(); setClinicSession(session); await Promise.all([loadClinicSchedule(), loadClinicSettings(), loadClinicDashboard(), loadClinicOperatingHours()]);
  } catch (_error) { showClinicLogin('เชื่อมต่อระบบเข้าสู่ระบบไม่ได้ กรุณาลองใหม่'); }
}
function scheduleMessage(text, isError = false) {
  const el = document.getElementById('schedule-message');
  if (!el) return;
  el.textContent = text || ''; el.hidden = !text; el.classList.toggle('error', isError);
}
function clinicSettingsMessage(text, isError = false) {
  const el = document.getElementById('clinic-settings-message'); el.textContent = text || ''; el.hidden = !text; el.classList.toggle('error', isError);
}
function scheduleStatus(row, now) {
  const start = toMin(row.start_time), end = toMin(row.end_time);
  if (now >= start && now < end) return { label: row.action === 'close' ? 'กำลังปิด' : 'กำลังเปิด', cls: row.action === 'close' ? '' : 'open' };
  if (now < start) return { label: 'รอเริ่ม', cls: 'pending' };
  return { label: 'สิ้นสุดแล้ว', cls: 'done' };
}
function renderScheduleClinicList(query = document.getElementById('schedule-clinic-search')?.value || '') {
  const list = document.getElementById('schedule-clinic-listbox');
  if (!list) return;
  const needle = String(query).trim().toLocaleLowerCase('th');
  const matches = scheduleClinicOptions.filter((clinic) => !needle || `${clinic.name} ${clinic.cln}`.toLocaleLowerCase('th').includes(needle));
  list.innerHTML = matches.length
    ? matches.map((clinic) => `<li role="option" id="schedule-clinic-option-${esc(clinic.cln)}" data-schedule-clinic-option="${esc(clinic.cln)}"><span>${esc(clinic.name)}</span><small>${esc(clinic.cln)}</small></li>`).join('')
    : '<li class="schedule-clinic-empty" role="presentation">ไม่พบคลินิก</li>';
}
function setScheduleClinic(cln, openList = false) {
  const hidden = document.getElementById('schedule-clinic'), input = document.getElementById('schedule-clinic-search'), list = document.getElementById('schedule-clinic-listbox');
  const clinic = scheduleClinicOptions.find((item) => item.cln === cln) || scheduleClinicOptions[0];
  if (!hidden || !input || !list || !clinic) return;
  hidden.value = clinic.cln;
  input.value = `${clinic.name} (${clinic.cln})`;
  input.setAttribute('aria-activedescendant', `schedule-clinic-option-${clinic.cln}`);
  list.hidden = !openList;
  input.setAttribute('aria-expanded', String(openList));
  if (openList) renderScheduleClinicList('');
}
function initScheduleClinicCombobox() {
  const input = document.getElementById('schedule-clinic-search'), list = document.getElementById('schedule-clinic-listbox');
  if (!input || !list) return;
  const open = () => { renderScheduleClinicList(input.value); list.hidden = false; input.setAttribute('aria-expanded', 'true'); };
  input.addEventListener('focus', open);
  input.addEventListener('input', () => { document.getElementById('schedule-clinic').value = ''; open(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { list.hidden = true; input.setAttribute('aria-expanded', 'false'); }
    if (event.key === 'Enter') { const first = list.querySelector('[data-schedule-clinic-option]'); if (first) { event.preventDefault(); setScheduleClinic(first.dataset.scheduleClinicOption); } }
  });
  list.addEventListener('pointerdown', (event) => { event.preventDefault(); const option = event.target.closest('[data-schedule-clinic-option]'); if (option) setScheduleClinic(option.dataset.scheduleClinicOption); });
  document.addEventListener('click', (event) => { if (!event.target.closest('.schedule-clinic-combobox')) { list.hidden = true; input.setAttribute('aria-expanded', 'false'); } });
  document.getElementById('clinic-status-search-input')?.addEventListener('input', () => renderClinicDashboard());
}
function renderClinicReasonSettings(reasons, auditRows) {
  const reasonList = document.getElementById('reason-options');
  reasonList.innerHTML = reasons.map((r) => `<li class="${r.enabled ? '' : 'reason-option-disabled'}"><span>${esc(r.label)}${r.enabled ? '' : ' (ปิดใช้งาน)'}</span><span class="reason-option-actions"><button type="button" data-reason-edit="${esc(r.id)}" data-reason-label="${esc(r.label)}">แก้ไข</button><button type="button" data-reason-toggle="${esc(r.id)}" data-enabled="${r.enabled}">${r.enabled ? 'ปิดใช้' : 'เปิดใช้'}</button></span></li>`).join('');
  const auditList = document.getElementById('reason-audit-list'), actionLabels = { create: 'เพิ่มเหตุผล', update: 'แก้ไขเหตุผล', disable: 'ปิดใช้เหตุผล', enable: 'เปิดใช้เหตุผล', migration_disable_duplicate: 'ปิดรายการชื่อซ้ำระหว่างปรับฐานข้อมูล' };
  auditList.innerHTML = auditRows.map((entry) => {
    const when = entry.occurred_at ? new Date(entry.occurred_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' }) : '—';
    const label = entry.after?.label || entry.before?.label || 'ไม่ทราบชื่อเหตุผล';
    return `<li><div><strong>${esc(actionLabels[entry.action] || entry.action)}</strong> · ${esc(label)}<small>โดย ${esc(entry.actor?.display_name || entry.actor?.username || entry.actor?.label || 'ไม่ระบุ')} · บัญชี ${esc(entry.actor?.username || entry.actor?.type || 'system')} · ${esc(when)}</small></div><span class="audit-status ${esc(entry.status)}">${entry.status === 'applied' ? 'สำเร็จ' : entry.status === 'pending' ? 'รอตรวจสอบ' : 'ไม่สำเร็จ'}</span></li>`;
  }).join('');
  document.getElementById('reason-audit-empty').hidden = auditRows.length > 0;
}
async function loadClinicSettings() {
  if (!clinicSession) return;
  try {
    const [reasonRes, auditRes] = await Promise.all([
      fetch('/api/admin/clinic-schedule/reasons', { headers: adminHeaders(), credentials: 'same-origin', cache: 'no-store' }),
      fetch('/api/admin/clinic-schedule/reasons/audit?limit=50', { headers: adminHeaders(), credentials: 'same-origin', cache: 'no-store' })
    ]);
    if ([reasonRes, auditRes].some((res) => res.status === 401 || res.status === 403)) { setClinicSession(null); showClinicLogin('session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'); return; }
    if ([reasonRes, auditRes].some((res) => !res.ok)) throw new Error('โหลดการตั้งค่าไม่สำเร็จ');
    renderClinicReasonSettings((await reasonRes.json()).rows || [], (await auditRes.json()).rows || []);
    clinicSettingsMessage('');
  } catch (_error) { clinicSettingsMessage('โหลดเหตุผลและประวัติไม่สำเร็จ', true); }
}
const operatingDayLabels = { mon: 'วันจันทร์', tue: 'วันอังคาร', wed: 'วันพุธ', thu: 'วันพฤหัสบดี', fri: 'วันศุกร์', sat: 'วันเสาร์', sun: 'วันอาทิตย์' };
function operatingHoursMessage(text, isError = false) {
  const el = document.getElementById('operating-hours-message'); el.textContent = text || ''; el.hidden = !text; el.classList.toggle('error', isError);
}
function operatingTimeOptions(value, allowEndOfDay = false) {
  const options = Array.from({ length: 96 }, (_, i) => {
    const h = String(Math.floor(i / 4)).padStart(2, '0'), m = String((i % 4) * 15).padStart(2, '0');
    return `<option value="${h}:${m}">${h}.${m}</option>`;
  });
  if (allowEndOfDay) options.push('<option value="24:00">24.00</option>');
  return options.join('');
}
function renderOperatingClinicList(query = document.getElementById('operating-clinic-search')?.value || '') {
  const list = document.getElementById('operating-clinic-listbox'); if (!list) return;
  const needle = String(query).trim().toLocaleLowerCase('th');
  const matches = operatingClinics.filter((clinic) => !needle || `${clinic.name} ${clinic.cln}`.toLocaleLowerCase('th').includes(needle));
  list.innerHTML = matches.length ? matches.map((clinic) => `<li role="option" data-operating-clinic-option="${esc(clinic.cln)}"><span>${esc(clinic.name)}</span><small>${esc(clinic.cln)}</small></li>`).join('') : '<li class="schedule-clinic-empty" role="presentation">ไม่พบคลินิก</li>';
}
function setOperatingClinic(cln, openList = false) {
  const hidden = document.getElementById('operating-clinic-select'), input = document.getElementById('operating-clinic-search'), list = document.getElementById('operating-clinic-listbox');
  const clinic = operatingClinics.find((item) => item.cln === cln) || operatingClinics[0]; if (!hidden || !input || !list || !clinic) return;
  hidden.value = clinic.cln; input.value = `${clinic.name} (${clinic.cln})`; list.hidden = !openList; input.setAttribute('aria-expanded', String(openList));
  if (openList) renderOperatingClinicList('');
  renderOperatingHoursEditor();
}
function initOperatingClinicCombobox() {
  const input = document.getElementById('operating-clinic-search'), list = document.getElementById('operating-clinic-listbox'); if (!input || !list) return;
  const open = () => { renderOperatingClinicList(input.value); list.hidden = false; input.setAttribute('aria-expanded', 'true'); };
  input.addEventListener('focus', open);
  input.addEventListener('input', () => { document.getElementById('operating-clinic-select').value = ''; open(); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { list.hidden = true; input.setAttribute('aria-expanded', 'false'); } if (event.key === 'Enter') { const first = list.querySelector('[data-operating-clinic-option]'); if (first) { event.preventDefault(); setOperatingClinic(first.dataset.operatingClinicOption); } } });
  list.addEventListener('pointerdown', (event) => { event.preventDefault(); const option = event.target.closest('[data-operating-clinic-option]'); if (option) setOperatingClinic(option.dataset.operatingClinicOption); });
}
function renderOperatingHoursEditor() {
  const select = document.getElementById('operating-clinic-select'), clinic = operatingClinics.find((item) => item.cln === select.value) || operatingClinics[0];
  if (!clinic) { document.getElementById('operating-weekly-rows').innerHTML = ''; return; }
  select.value = clinic.cln;
  const weekly = clinic.weekly || {};
  document.getElementById('operating-weekly-rows').innerHTML = Object.entries(operatingDayLabels).map(([day, label]) => {
    const row = weekly[day] || { enabled: false, open: '06:00', close: '20:00' };
    return `<tr data-operating-day="${day}"><td><input type="checkbox" data-operating-enabled aria-label="เปิดทำการ${label}" ${row.enabled ? 'checked' : ''}></td><td>${label}</td><td><select data-operating-open aria-label="เวลาเปิด${label}">${operatingTimeOptions(row.open)}</select></td><td><select data-operating-close aria-label="เวลาปิด${label}">${operatingTimeOptions(row.close, true)}</select></td></tr>`;
  }).join('');
  document.querySelectorAll('#operating-weekly-rows tr').forEach((tr) => {
    tr.querySelector('[data-operating-open]').value = weekly[tr.dataset.operatingDay]?.open || '06:00';
    tr.querySelector('[data-operating-close]').value = weekly[tr.dataset.operatingDay]?.close || '20:00';
    const enabled = tr.querySelector('[data-operating-enabled]').checked;
    tr.querySelector('[data-operating-open]').disabled = !enabled;
    tr.querySelector('[data-operating-close]').disabled = !enabled;
  });
}
function weeklyHoursSummary(weekly) {
  return Object.entries(operatingDayLabels).filter(([day]) => weekly?.[day]?.enabled).map(([day]) => `${day === 'mon' ? 'จ.' : day === 'tue' ? 'อ.' : day === 'wed' ? 'พ.' : day === 'thu' ? 'พฤ.' : day === 'fri' ? 'ศ.' : day === 'sat' ? 'ส.' : 'อา.'} ${String(weekly[day].open).replace(':', '.')}–${String(weekly[day].close).replace(':', '.')}`).join(', ') || 'ปิดทุกวัน';
}
async function loadClinicOperatingHours() {
  if (!clinicSession) return;
  try {
    const response = await fetch('/api/admin/clinic-operating-hours', { headers: adminHeaders(), credentials: 'same-origin', cache: 'no-store' });
    if (response.status === 401 || response.status === 403) { setClinicSession(null); showClinicLogin('session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'); return; }
    if (!response.ok) throw new Error('โหลดเวลาเปิดปกติไม่สำเร็จ');
    const data = await response.json(); operatingClinics = data.departments || [];
    const selected = document.getElementById('operating-clinic-select').value;
    setOperatingClinic(operatingClinics.some((clinic) => clinic.cln === selected) ? selected : operatingClinics[0]?.cln);
    const audit = document.getElementById('operating-hours-audit');
    audit.innerHTML = (data.audit || []).map((entry) => {
      const when = entry.occurred_at ? new Date(entry.occurred_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' }) : '—';
      return `<li><div><strong>${esc(entry.clinic_name || entry.cln)} (${esc(entry.cln)})</strong><small>ก่อน: ${esc(weeklyHoursSummary(entry.before))}</small><small>หลัง: ${esc(weeklyHoursSummary(entry.after))}</small><small>โดย ${esc(entry.actor?.display_name || entry.actor?.username || 'ไม่ทราบ')} · ${esc(when)}</small></div><span class="audit-status ${esc(entry.status)}">${entry.status === 'applied' ? 'สำเร็จ' : 'ไม่สำเร็จ'}</span></li>`;
    }).join('');
    document.getElementById('operating-hours-audit-empty').hidden = (data.audit || []).length > 0;
    operatingHoursMessage('');
  } catch (_error) { operatingHoursMessage('โหลดเวลาเปิดปกติไม่สำเร็จ กรุณาลองใหม่', true); }
}
async function loadClinicDashboard() {
  if (!clinicSession) return;
  try {
    const response = await fetch('/api/admin/clinic-schedule/dashboard', { headers: adminHeaders(), credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('dashboard unavailable');
    const data = await response.json();
    clinicDashboardClinics = data.clinics || [];
    renderClinicDashboard();
  } catch (_error) { document.getElementById('clinic-status-empty').hidden = false; document.getElementById('clinic-status-empty').textContent = 'โหลด dashboard สถานะคลินิกไม่สำเร็จ'; }
}
function renderClinicDashboard() {
    const query = document.getElementById('clinic-status-search-input')?.value.trim().toLocaleLowerCase('th') || '';
    const clinics = clinicDashboardClinics.filter((clinic) => !query || `${clinic.name} ${clinic.cln}`.toLocaleLowerCase('th').includes(query));
    const root = document.getElementById('clinic-status-cards');
    root.innerHTML = clinics.map((clinic) => {
      const scheduled = clinic.schedules?.length ? clinic.schedules.map((row) => `${row.action === 'close' ? 'ปิด' : 'เปิด'} ${esc(String(row.start_time).replace(':','.'))}–${esc(String(row.end_time).replace(':','.'))} · ${esc(row.reason || '')}`).join('<br>') : 'ไม่มีการตั้งเวลา';
      const baseTime = clinic.base_hours?.enabled ? `${String(clinic.base_hours.open).replace(':','.')}–${String(clinic.base_hours.close).replace(':','.')}` : 'ปิดประจำวันนี้';
      const current = clinic.active_override ? `กำหนดอยู่: ${clinic.active_override.action === 'close' ? 'ปิด' : 'เปิด'} ถึง ${String(clinic.active_override.end_time).replace(':','.')}` : `${clinic.is_open ? 'ตามเวลาปกติ' : 'นอกเวลาปกติ'} · ${baseTime}`;
      return `<button type="button" class="clinic-status-card ${clinic.is_open ? 'is-open' : 'is-closed'}" data-clinic-card="${esc(clinic.cln)}" data-is-open="${clinic.is_open}"><span class="clinic-status-card-top"><strong>${esc(clinic.name)}</strong><span class="schedule-pill ${clinic.is_open ? 'open' : ''}">${clinic.is_open ? 'เปิดอยู่' : 'ปิดอยู่'}</span></span><small>${esc(clinic.cln)} · ${esc(current)}</small><span class="clinic-status-schedule">${scheduled}</span><span class="clinic-card-cta">คลิกเพื่อกำหนดเวลา</span></button>`;
    }).join('');
    const empty = document.getElementById('clinic-status-empty');
    empty.hidden = clinics.length > 0;
    empty.textContent = clinicDashboardClinics.length && query ? 'ไม่พบคลินิกที่ค้นหา' : 'ไม่พบคลินิกที่เปิดใช้งาน';
}
async function loadClinicSchedule() {
  if (!clinicSession) return showClinicLogin();
  if (scheduleLoading) return;
  scheduleLoading = true; scheduleMessage('กำลังโหลดกำหนดการ...');
  try {
    const [scheduleRes, auditRes] = await Promise.all([
      fetch('/api/admin/clinic-schedule', { headers: adminHeaders(), credentials: 'same-origin', cache: 'no-store' }),
      fetch('/api/admin/clinic-schedule/audit?limit=50', { headers: adminHeaders(), credentials: 'same-origin', cache: 'no-store' })
    ]);
    if ([scheduleRes, auditRes].some((response) => response.status === 401)) { setClinicSession(null); showClinicLogin('session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'); return; }
    if ([scheduleRes, auditRes].some((response) => response.status === 403)) { setClinicSession(null); showClinicLogin('session หรือ CSRF token ไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่'); return; }
    if ([scheduleRes, auditRes].some((response) => !response.ok)) throw new Error('โหลดข้อมูลไม่สำเร็จ');
    const data = await scheduleRes.json(), reasons = data.reasons || [], auditRows = (await auditRes.json()).rows || [];
    document.getElementById('schedule-today').textContent = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${data.date}T00:00:00+07:00`));
    scheduleClinicOptions = (data.departments || []).map((d) => ({ cln: String(d.cln), name: String(d.name || d.cln) }));
    const previousClinic = document.getElementById('schedule-clinic').value;
    setScheduleClinic(previousClinic || scheduleClinicOptions[0]?.cln);
    const reasonSelect = document.getElementById('schedule-reason');
    reasonSelect.innerHTML = reasons.map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`).join('') + '<option value="__custom__">อื่น ๆ (พิมพ์เอง)</option>';
    reasonSelect.value = reasons[0]?.id || '__custom__';
    document.getElementById('schedule-reason-text').hidden = reasonSelect.value !== '__custom__';
    const nowParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const parts = Object.fromEntries(nowParts.map((p) => [p.type, p.value])); const now = Number(parts.hour) * 60 + Number(parts.minute);
    const tbody = document.getElementById('schedule-rows');
    tbody.innerHTML = (data.rows || []).map((row) => {
      const state = scheduleStatus(row, now), op = row.action === 'close' ? 'ปิด' : 'เปิดชั่วคราว';
      return `<tr><td>${esc(row.clinic_name)}<small> · ${esc(row.cln)}</small></td><td><span class="schedule-pill ${row.action === 'open' ? 'open' : ''}">${op}</span> <span class="schedule-time">${esc(row.start_time.replace(':','.'))}–${esc(row.end_time.replace(':','.'))}</span></td><td>${esc(row.reason)}</td><td><span class="schedule-pill ${state.cls}">${state.label}</span></td><td><button class="schedule-cancel" type="button" data-schedule-cancel="${esc(row.id)}">ยกเลิก</button></td></tr>`;
    }).join('');
    document.getElementById('schedule-empty').hidden = (data.rows || []).length > 0;
    const scheduleAudit = document.getElementById('schedule-audit-list'), labels = { create: 'เพิ่มกำหนดการ', cancel: 'ยกเลิกกำหนดการ' };
    scheduleAudit.innerHTML = auditRows.map((entry) => { const when = entry.occurred_at ? new Date(entry.occurred_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' }) : '—'; const sched = entry.schedule || {}; return `<li><div><strong>${esc(labels[entry.action] || entry.action)}</strong> · ${esc(entry.clinic_name || entry.cln)}<small>${esc(sched.action === 'close' ? 'ปิด' : 'เปิด')} ${esc(String(sched.start_time || '').replace(':','.'))}–${esc(String(sched.end_time || '').replace(':','.'))} · ${esc(sched.reason || '')}</small><small>โดย ${esc(entry.actor?.display_name || entry.actor?.username || 'ไม่ทราบ')} · ${esc(when)}</small></div><span class="audit-status ${esc(entry.status)}">${entry.status === 'applied' ? 'สำเร็จ' : entry.status === 'pending' ? 'กำลังบันทึก' : 'ไม่สำเร็จ'}</span></li>`; }).join('');
    document.getElementById('schedule-audit-empty').hidden = auditRows.length > 0;
    scheduleMessage('');
    await loadClinicDashboard();
  } catch (_e) { scheduleMessage('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่', true); }
  finally { scheduleLoading = false; }
}
function clinicApprovalHeaders() {
  if (clinicSession?.csrf_token) return { 'x-csrf-token': clinicSession.csrf_token, 'Content-Type': 'application/json' };
  const key = document.getElementById('clinic-approval-key').value.trim() || usageAdminKey();
  return key ? { 'x-admin-api-key': key, 'Content-Type': 'application/json' } : null;
}
function clinicApprovalMessage(text, isError = false) {
  const el = document.getElementById('clinic-approval-status'); el.textContent = text || ''; el.hidden = !text; el.classList.toggle('error', isError);
}
async function loadClinicAccessRequests() {
  const headers = clinicApprovalHeaders();
  if (!headers) { clinicApprovalMessage('เข้าสู่ระบบผู้ดูแลที่ได้รับอนุมัติ หรือกรอก Admin Key เพื่อเปิดคิวอนุมัติ', true); return; }
  clinicApprovalMessage('กำลังโหลดคำขอ...');
  try {
    const response = await fetch('/api/admin/auth/requests?status=pending&limit=100', { headers, credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) { clinicApprovalMessage(response.status === 401 ? 'Admin Key/session ไม่ถูกต้อง หรือยังไม่มีผู้ดูแลที่ได้รับอนุมัติ' : 'โหลดคิวอนุมัติไม่สำเร็จ', true); return; }
    const data = await response.json(), requests = data.requests || [];
    document.getElementById('clinic-approval-rows').innerHTML = requests.map((item) => {
      const requested = item.requested_at ? new Date(item.requested_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' }) : '—';
      return `<tr><td>${esc(item.display_name)}</td><td>${esc(item.pop_id || item.username)}</td><td>${esc(requested)}</td><td><select class="access-role-select" data-approval-role="${esc(item.id)}"><option value="user">user · จัดการคลินิก</option><option value="admin">admin · จัดการทั้งหมด</option></select></td><td><button type="button" data-access-decision="approved" data-access-id="${esc(item.id)}">อนุมัติ</button> <button type="button" class="schedule-cancel" data-access-decision="rejected" data-access-id="${esc(item.id)}">ปฏิเสธ</button></td></tr>`;
    }).join('');
    document.getElementById('clinic-approval-empty').hidden = requests.length > 0;
    clinicApprovalMessage(`คำขอรอพิจารณา ${requests.length} รายการ`);
  } catch (_error) { clinicApprovalMessage('เชื่อมต่อคิวอนุมัติไม่ได้ กรุณาลองใหม่', true); }
}
function managedAccountMessage(text, isError = false) {
  const el = document.getElementById('clinic-managed-status-message'); el.textContent = text || ''; el.hidden = !text; el.classList.toggle('error', isError);
}
async function loadManagedClinicAccounts() {
  const headers = clinicApprovalHeaders();
  if (!headers) { managedAccountMessage('กรุณาเข้าสู่ระบบผู้ดูแลหรือใส่ Admin Key', true); return; }
  managedAccountMessage('กำลังโหลดบัญชี...');
  try {
    const status = document.getElementById('clinic-managed-status').value;
    const response = await fetch(`/api/admin/auth/users?status=${encodeURIComponent(status)}&limit=100`, { headers, credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) { managedAccountMessage(response.status === 401 ? 'Admin Key/session ไม่ถูกต้อง' : 'โหลดบัญชีไม่สำเร็จ', true); return; }
    const data = await response.json(), users = data.users || [], currentId = clinicSession?.user?.id;
    const rows = document.getElementById('clinic-managed-rows');
    rows.innerHTML = users.map((user) => {
      const self = currentId && user.id === currentId, active = user.status === 'approved';
      const lastSeen = user.last_session_seen_at || user.last_login_at;
      const lastSeenText = lastSeen ? new Date(lastSeen).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' }) : '—';
      const role = user.role || 'user';
      const roleCell = self ? `<strong>${esc(role)}</strong>` : `<select class="access-role-select" data-account-role="${esc(user.id)}"><option value="user" ${role === 'user' ? 'selected' : ''}>user</option><option value="admin" ${role === 'admin' ? 'selected' : ''}>admin</option></select> <button type="button" data-account-action="role" data-account-id="${esc(user.id)}">บันทึก role</button>`;
      const actions = self ? '<span class="access-self-note">บัญชีปัจจุบัน</span>' : `${active ? `<button type="button" class="schedule-cancel" data-account-action="disable" data-account-id="${esc(user.id)}">ปิดสิทธิ์</button>` : `<button type="button" data-account-action="enable" data-account-id="${esc(user.id)}">เปิดสิทธิ์</button>`}${user.active_session_count > 0 ? ` <button type="button" class="schedule-cancel" data-account-action="revoke" data-account-id="${esc(user.id)}">Revoke Session</button>` : ''}`;
      return `<tr><td>${esc(user.display_name)}</td><td>${esc(user.pop_id || user.username)}</td><td>${roleCell}</td><td><span class="schedule-pill ${active ? 'open' : 'pending'}">${active ? 'ใช้งานอยู่' : 'ปิดสิทธิ์'}</span></td><td>${Number(user.active_session_count) || 0}</td><td>${esc(lastSeenText)}</td><td class="access-actions-cell">${actions}</td></tr>`;
    }).join('');
    document.getElementById('clinic-managed-empty').hidden = users.length > 0;
    managedAccountMessage(`บัญชี ${users.length} รายการ`);
  } catch (_error) { managedAccountMessage('เชื่อมต่อรายการบัญชีไม่ได้ กรุณาลองใหม่', true); }
}

function initClinicSchedule() {
  const timeSelects = [document.getElementById('schedule-start'), document.getElementById('schedule-end')];
  initScheduleClinicCombobox();
  initOperatingClinicCombobox();
  for (const select of timeSelects) select.innerHTML = Array.from({ length: 96 }, (_, i) => { const h = String(Math.floor(i / 4)).padStart(2, '0'), m = String((i % 4) * 15).padStart(2, '0'); return `<option value="${h}:${m}">${h}.${m}</option>`; }).join('');
  timeSelects[0].value = '06:00'; timeSelects[1].value = '06:15';
  document.getElementById('operating-weekly-rows').addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-operating-enabled]'); if (!checkbox) return;
    const row = checkbox.closest('tr'); row.querySelector('[data-operating-open]').disabled = !checkbox.checked; row.querySelector('[data-operating-close]').disabled = !checkbox.checked;
  });
  document.getElementById('operating-hours-refresh').addEventListener('click', loadClinicOperatingHours);
  document.getElementById('operating-hours-save').addEventListener('click', async () => {
    const cln = document.getElementById('operating-clinic-select').value, weekly = {};
    document.querySelectorAll('#operating-weekly-rows tr').forEach((row) => {
      weekly[row.dataset.operatingDay] = { enabled: row.querySelector('[data-operating-enabled]').checked, open: row.querySelector('[data-operating-open]').value, close: row.querySelector('[data-operating-close]').value };
    });
    if (!cln || !Object.values(weekly).some((row) => row.enabled)) return operatingHoursMessage('เลือกคลินิกและเปิดทำการอย่างน้อย 1 วัน', true);
    operatingHoursMessage('กำลังบันทึกเวลา...');
    try {
      const response = await fetch(`/api/admin/clinic-operating-hours/${encodeURIComponent(cln)}`, { method: 'PUT', credentials: 'same-origin', headers: { ...adminHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ weekly }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error === 'invalid_time_range' ? 'เวลาเปิดต้องน้อยกว่าเวลาปิด และเลือกเวลาเป็นช่วงละ 15 นาที' : data.error === 'at_least_one_open_day_required' ? 'ต้องเลือกวันเปิดทำการอย่างน้อย 1 วัน' : 'บันทึกเวลาเปิดปกติไม่สำเร็จ');
      await Promise.all([loadClinicOperatingHours(), loadClinicDashboard()]);
      operatingHoursMessage('บันทึกเวลาทำการแล้ว มีผลกับสถานะคลินิกตามวันในสัปดาห์');
    } catch (error) { operatingHoursMessage(error.message || 'บันทึกเวลาเปิดปกติไม่สำเร็จ', true); }
  });
  document.getElementById('schedule-reason').addEventListener('change', (event) => {
    const custom = event.target.value === '__custom__', input = document.getElementById('schedule-reason-text');
    input.hidden = !custom; input.required = custom;
    if (custom) input.focus(); else input.value = '';
  });
  setInterval(() => { if (clinicSession && document.querySelector('[data-admin-tab].active')?.dataset.adminTab === 'schedule') loadClinicDashboard(); }, 60_000);
  document.querySelectorAll('[data-admin-tab]').forEach((button) => button.addEventListener('click', () => {
    const selected = button.dataset.adminTab, schedule = selected === 'schedule', settings = selected === 'settings', hours = selected === 'hours', approvals = selected === 'approvals', clinicAdminTab = schedule || settings || hours || approvals;
    document.querySelectorAll('[data-admin-tab]').forEach((tab) => { const active = tab === button; tab.classList.toggle('active', active); tab.setAttribute('aria-selected', String(active)); });
    document.querySelectorAll('#usage-report > .usage-stats, #usage-report > .usage-section').forEach((el) => { el.hidden = clinicAdminTab; });
    document.getElementById('usage-tab-content').hidden = clinicAdminTab;
    const report = document.getElementById('usage-report'), usageAuth = document.getElementById('usage-auth'), schedulePanel = document.getElementById('clinic-schedule-panel'), settingsPanel = document.getElementById('clinic-settings-panel'), operatingHoursPanel = document.getElementById('clinic-operating-hours-panel'), accessPanel = document.getElementById('clinic-access-panel');
    document.getElementById('usage-status').hidden = clinicAdminTab;
    schedulePanel.hidden = !schedule;
    settingsPanel.hidden = !settings;
    operatingHoursPanel.hidden = !hours;
    accessPanel.hidden = !approvals;
    document.getElementById('clinic-session-login').hidden = !((schedule || settings || hours) && !clinicSession);
    document.getElementById('clinic-settings-login-note').hidden = !settings || Boolean(clinicSession);
    if (schedule || settings || hours) { usageAuth.hidden = true; report.hidden = false; if (clinicSession) { if (schedule) { loadClinicSchedule(); loadClinicDashboard(); } else if (settings) loadClinicSettings(); else loadClinicOperatingHours(); } else loadClinicAdminSession(); }
    else if (approvals) {
      usageAuth.hidden = true; report.hidden = false;
      if (clinicSession && clinicSession.user.role !== 'admin') { document.getElementById('clinic-admin-only-content').hidden = true; document.getElementById('clinic-admin-required-note').hidden = false; }
      else { document.getElementById('clinic-admin-only-content').hidden = false; document.getElementById('clinic-admin-required-note').hidden = true; loadClinicAccessRequests(); loadManagedClinicAccounts(); }
    }
    else { schedulePanel.hidden = true; settingsPanel.hidden = true; operatingHoursPanel.hidden = true; accessPanel.hidden = true; document.getElementById('usage-tab-content').hidden = false; if (usageAuthenticated) { usageAuth.hidden = true; report.hidden = false; document.querySelectorAll('#usage-report > .usage-stats, #usage-report > .usage-section').forEach((el) => { el.hidden = false; }); loadUsageReport(); } else { showUsageAuth(''); if (usageAdminKey()) loadUsageReport(); } }
  }));
  document.getElementById('clinic-login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = document.getElementById('clinic-login-error'); error.hidden = true;
    const submit = event.currentTarget.querySelector('button[type="submit"]'); submit.disabled = true;
    try {
      const passwordInput = document.getElementById('clinic-login-password'), password = passwordInput.value; passwordInput.value = '';
      const response = await fetch('/api/admin/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: document.getElementById('clinic-login-username').value.trim(), password }) });
      const data = await response.json();
      if (!response.ok) throw new Error(response.status === 401 ? 'เลขประจำตัวหรือรหัสผ่าน HIS ไม่ถูกต้อง' : data.message || (data.error === 'approval_pending' ? 'ตรวจสอบข้อมูลแล้ว แต่กำลังรอผู้ดูแล DooQ อนุมัติ' : data.error === 'approval_denied' ? 'คำขอถูกปฏิเสธหรือบัญชียังไม่ได้รับสิทธิ์' : data.error === 'identity_provider_unavailable' ? 'เชื่อมต่อระบบตรวจสอบ HIS ไม่ได้ กรุณาลองใหม่ภายหลัง' : 'เข้าสู่ระบบไม่สำเร็จ'));
      document.getElementById('clinic-login-password').value = '';
      setClinicSession(data); await Promise.all([loadClinicSchedule(), loadClinicSettings(), loadClinicDashboard(), loadClinicOperatingHours()]);
    } catch (err) { error.textContent = err.message; error.hidden = false; }
    finally { submit.disabled = false; }
  });
  document.getElementById('clinic-session-logout').addEventListener('click', async () => {
    try { await fetch('/api/admin/auth/logout', { method: 'POST', credentials: 'same-origin', headers: adminHeaders() }); } catch (_error) { /* clear local view either way */ }
    setClinicSession(null); showClinicLogin('ออกจากระบบแล้ว');
  });
  document.getElementById('clinic-approval-auth-form').addEventListener('submit', (event) => { event.preventDefault(); loadClinicAccessRequests(); loadManagedClinicAccounts(); });
  document.getElementById('clinic-approval-refresh').addEventListener('click', loadClinicAccessRequests);
  document.getElementById('clinic-managed-refresh').addEventListener('click', loadManagedClinicAccounts);
  document.getElementById('clinic-managed-status').addEventListener('change', loadManagedClinicAccounts);
  document.getElementById('clinic-managed-rows').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-account-action]'); if (!button) return;
    const action = button.dataset.accountAction, accountId = button.dataset.accountId;
    const selectedRole = action === 'role' ? button.closest('tr').querySelector('[data-account-role]')?.value : null;
    const confirmed = action === 'role'
      ? confirm(`เปลี่ยน role ของบัญชีนี้เป็น ${selectedRole} หรือไม่?`)
      : action === 'disable'
      ? confirm('ปิดสิทธิ์บัญชีนี้และเพิกถอน session ที่มีอยู่ทั้งหมดทันทีหรือไม่?')
      : action === 'enable'
        ? confirm('เปิดสิทธิ์บัญชีนี้ให้เข้าสู่ระบบ DooQ ได้อีกครั้งหรือไม่?')
        : confirm('เพิกถอน session ที่มีอยู่ทั้งหมดของบัญชีนี้ทันทีหรือไม่?');
    if (!confirmed) return;
    const headers = clinicApprovalHeaders(); if (!headers) return managedAccountMessage('กรุณาเข้าสู่ระบบผู้ดูแลหรือใส่ Admin Key', true);
    const url = action === 'revoke' ? `/api/admin/auth/users/${encodeURIComponent(accountId)}/revoke-sessions` : `/api/admin/auth/users/${encodeURIComponent(accountId)}`;
    const options = action === 'revoke'
      ? { method: 'POST', credentials: 'same-origin', headers, body: '{}' }
      : { method: 'PUT', credentials: 'same-origin', headers, body: JSON.stringify(action === 'role' ? { role: selectedRole } : { status: action === 'disable' ? 'disabled' : 'approved' }) };
    try {
      const response = await fetch(url, options), data = await response.json();
      if (!response.ok) return managedAccountMessage(data.error === 'cannot_disable_current_user' || data.error === 'cannot_revoke_current_user' || data.error === 'cannot_demote_current_user' ? 'ไม่สามารถเปลี่ยนสิทธิ์/session ของบัญชีที่กำลังใช้งานอยู่ได้' : data.error === 'admin_role_required' ? 'รายการนี้สงวนไว้สำหรับ admin' : 'ดำเนินการไม่สำเร็จ กรุณารีเฟรชแล้วลองใหม่', true);
      const n = Number(data.revoked_sessions) || 0;
      managedAccountMessage(action === 'disable' ? `ปิดสิทธิ์แล้ว และเพิกถอน ${n} session` : action === 'enable' ? 'เปิดสิทธิ์บัญชีแล้ว' : action === 'role' ? `เปลี่ยน role เป็น ${data.role} แล้ว` : `เพิกถอน ${n} session แล้ว`);
      await loadManagedClinicAccounts();
    } catch (_error) { managedAccountMessage('ดำเนินการไม่สำเร็จ กรุณาลองใหม่', true); }
  });
  document.getElementById('clinic-approval-rows').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-access-decision]'); if (!button) return;
    const status = button.dataset.accessDecision, label = status === 'approved' ? 'อนุมัติ' : 'ปฏิเสธ';
    const role = button.closest('tr').querySelector('[data-approval-role]')?.value || 'user';
    if (!confirm(status === 'approved' ? `ยืนยันอนุมัติบัญชีนี้เป็น role ${role} หรือไม่?` : 'ยืนยันปฏิเสธคำขอบัญชีนี้หรือไม่?')) return;
    const headers = clinicApprovalHeaders(); if (!headers) return clinicApprovalMessage('กรุณาเข้าสู่ระบบผู้ดูแลหรือใส่ Admin Key', true);
    try {
      const response = await fetch(`/api/admin/auth/requests/${encodeURIComponent(button.dataset.accessId)}`, { method: 'PUT', credentials: 'same-origin', headers, body: JSON.stringify({ status, ...(status === 'approved' ? { role } : {}) }) });
      const data = await response.json();
      if (!response.ok) return clinicApprovalMessage(data.error === 'request_already_decided' ? 'คำขอนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่' : 'บันทึกผลอนุมัติไม่สำเร็จ', true);
      await loadClinicAccessRequests();
    } catch (_error) { clinicApprovalMessage('บันทึกผลอนุมัติไม่สำเร็จ', true); }
  });
  document.getElementById('clinic-schedule-form').addEventListener('submit', async (event) => {
    event.preventDefault(); scheduleMessage('กำลังบันทึก...');
    const reasonSelect = document.getElementById('schedule-reason'), customReason = document.getElementById('schedule-reason-text').value.trim();
    const body = { cln: document.getElementById('schedule-clinic').value, action: document.getElementById('schedule-action').value, start_time: timeSelects[0].value, end_time: timeSelects[1].value, ...(reasonSelect.value === '__custom__' ? { reason_text: customReason } : { reason_id: reasonSelect.value }) };
    if (!body.cln || (!body.reason_id && !body.reason_text)) return scheduleMessage('ต้องตั้งค่าคลินิกและเหตุผลก่อนบันทึก', true);
    try { const res = await fetch('/api/admin/clinic-schedule', { method: 'POST', credentials: 'same-origin', headers: { ...adminHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const data = await res.json(); if (!res.ok) throw new Error(data.message || (data.error === 'schedule_overlap' ? 'ช่วงเวลานี้ซ้อนกับรายการเดิม' : 'บันทึกไม่สำเร็จ')); event.target.reset(); timeSelects[0].value = '06:00'; timeSelects[1].value = '06:15'; await loadClinicSchedule(); scheduleMessage('บันทึกกำหนดการแล้ว'); } catch (error) { scheduleMessage(error.message, true); }
  });
  document.getElementById('schedule-refresh').addEventListener('click', loadClinicSchedule);
  document.getElementById('schedule-audit-refresh').addEventListener('click', loadClinicSchedule);
  document.getElementById('clinic-dashboard-refresh').addEventListener('click', loadClinicDashboard);
  document.getElementById('clinic-status-cards').addEventListener('click', (event) => {
    const card = event.target.closest('[data-clinic-card]'); if (!card) return;
    setScheduleClinic(card.dataset.clinicCard);
    document.getElementById('schedule-action').value = card.dataset.isOpen === 'true' ? 'close' : 'open';
    document.getElementById('clinic-schedule-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('schedule-action').focus();
    scheduleMessage(`เลือก ${document.getElementById('schedule-clinic-search').value} แล้ว ปรับช่วงเวลาและเหตุผลก่อนบันทึก`);
  });
  document.getElementById('schedule-rows').addEventListener('click', async (event) => { const button = event.target.closest('[data-schedule-cancel]'); if (!button || !confirm('ยืนยันยกเลิกกำหนดการนี้?')) return; const res = await fetch(`/api/admin/clinic-schedule/${encodeURIComponent(button.dataset.scheduleCancel)}`, { method: 'DELETE', credentials: 'same-origin', headers: adminHeaders() }); if (!res.ok) return scheduleMessage('ยกเลิกรายการไม่สำเร็จ', true); await loadClinicSchedule(); scheduleMessage('ยกเลิกกำหนดการแล้ว'); });
  document.getElementById('reason-form').addEventListener('submit', async (event) => { event.preventDefault(); const headers = reasonMutationHeaders(); if (!headers) return; const input = document.getElementById('reason-new-label'); const res = await fetch('/api/admin/clinic-schedule/reasons', { method: 'POST', credentials: 'same-origin', headers, body: JSON.stringify({ label: input.value.trim() }) }); if (!res.ok) return clinicSettingsMessage(res.status === 409 ? 'มีเหตุผลชื่อนี้หรือชื่อมาตรฐานนี้อยู่แล้ว' : 'เพิ่มเหตุผลไม่สำเร็จ', true); input.value = ''; await Promise.all([loadClinicSettings(), loadClinicSchedule()]); clinicSettingsMessage('เพิ่มเหตุผลแล้ว'); });
  document.getElementById('reason-options').addEventListener('click', async (event) => { const edit = event.target.closest('[data-reason-edit]'), toggle = event.target.closest('[data-reason-toggle]'); if (!edit && !toggle) return; const headers = reasonMutationHeaders(); if (!headers) return; let body; if (edit) { const label = prompt('แก้ไขชื่อเหตุผล', edit.dataset.reasonLabel); if (label === null || !label.trim()) return; body = { label: label.trim() }; } else body = { enabled: toggle.dataset.enabled !== 'true' }; const id = (edit || toggle).dataset.reasonEdit || (edit || toggle).dataset.reasonToggle; const res = await fetch(`/api/admin/clinic-schedule/reasons/${encodeURIComponent(id)}`, { method: 'PUT', credentials: 'same-origin', headers, body: JSON.stringify(body) }); if (!res.ok) return clinicSettingsMessage(res.status === 409 ? 'ชื่อเหตุผลซ้ำกับรายการที่เปิดใช้งานอยู่' : 'บันทึกเหตุผลไม่สำเร็จ', true); await Promise.all([loadClinicSettings(), loadClinicSchedule()]); clinicSettingsMessage('อัปเดตรายการเหตุผลแล้ว'); });
}

function openUsageReport() {
  document.getElementById('usage-modal').hidden = false;
  document.body.style.overflow = 'hidden';
  const usageTab = document.querySelector('[data-admin-tab="usage"]');
  if (usageTab && !usageTab.classList.contains('active')) usageTab.click();
  else loadUsageReport();
}

function closeUsageReport() {
  document.getElementById('usage-modal').hidden = true;
  document.body.style.overflow = '';
  setUsageStatus('');
}

function initUsageReport() {
  initClinicSchedule();
  const modal = document.getElementById('usage-modal');
  document.querySelector('.hosp-logo')?.addEventListener('dblclick', openUsageReport);
  document.getElementById('usage-modal-close').onclick = closeUsageReport;
  modal.addEventListener('click', (e) => { if (e.target.id === 'usage-modal') closeUsageReport(); });
  document.getElementById('usage-auth-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const key = document.getElementById('usage-admin-key').value.trim();
    if (key) saveUsageAdminKey(key);
    loadUsageReport();
  });
  document.querySelectorAll('#usage-period button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('active')) return;
      document.querySelectorAll('#usage-period button').forEach((b) => b.classList.toggle('active', b === btn));
      loadUsageReport();
    });
  });
}

/* ---------- Usage logging consent (ไม่มี modal; บันทึกเฉพาะผู้ที่เคยยินยอมแล้ว) ---------- */
const PDPA_POLICY_VERSION = '2026-10-17-v1';
const CONSENT_STORAGE = 'wr_pdpa_consent';
let usageLogged = false;
let usageConsentGranted = false;

function startUsageLog() {
  if (!usageConsentGranted || usageLogged) return;
  usageLogged = true;
  logUsage('app_open'); // บันทึกหลังยอมรับเท่านั้น — ไม่ประมวลผลก่อนได้รับความยินยอม
}

function initConsentGate() {
  let saved = null;
  try {
    const raw = JSON.parse(localStorage.getItem(CONSENT_STORAGE) || 'null');
    saved = raw && raw.version === PDPA_POLICY_VERSION && raw.acceptedAt ? raw : null;
  } catch (_e) { saved = null; }
  usageConsentGranted = Boolean(saved);
  if (usageConsentGranted) startUsageLog();
}

/* ---------- boot ---------- */
clockTick();
connectSSE();
initPredictionTimeOptions();
initTimeTravel();
initSheetCard();
initCardsFilter();
initUsageReport();
initConsentGate();

fetch('/api/meta', { cache: 'no-store' })
  .then((response) => response.ok ? response.json() : null)
  .then((meta) => {
    if (meta?.version) {
      document.querySelectorAll('.brand-version').forEach((el) => {
        el.textContent = `v${meta.version}`;
      });
    }
  })
  .catch(() => {});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}), { once: true });
}

// โหลดภาพรวมเริ่มต้นพร้อม skeleton; SSE สามารถอัปเดตข้อมูลได้ก่อน fetch นี้เสร็จ
document.getElementById('cards-retry-button').addEventListener('click', loadInitialOverview);
loadInitialOverview();

document.getElementById('btn-view-cards').onclick = () => setView('cards');
document.getElementById('btn-view-3d').onclick = () => setView('3d');
document.getElementById('btn-view-hospital3d').onclick = () => setView('hospital3d');
document.getElementById('cards-grid').addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (card) openDetail(card.dataset.cln);
});
document.getElementById('desktop-dept-list').addEventListener('click', (e) => {
  const card = e.target.closest('.desktop-dept-card');
  if (card) openZoom(card.dataset.cln);
});
document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal').addEventListener('click', (e) => {
  if (e.target.id === 'modal') closeModal();
});
document.getElementById('predict-form').addEventListener('submit', (e) => {
  e.preventDefault();
  runPredict(false);
});
document.getElementById('pred-date').addEventListener('change', updateThaiDateLabel);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeZoom(); closeUsageReport(); } });

// แตะ/คลิกอาคารในแผนผัง 3D เพื่อเปิดคลินิก; แตะพื้นหลังบนมือถือเพื่อพับแผง
function handleScenePick(cln) {
  if (cln) { void openZoom(cln); return; }
  if (!window.matchMedia('(min-width: 1024px)').matches) collapseSheet();
}
document.getElementById('zp-back').onclick = closeZoom;
document.getElementById('zp-detail').onclick = () => { if (state.zoomCln) openDetail(state.zoomCln); };
document.getElementById('conversation-toggle')?.addEventListener('click', toggleConversationFocus);
initCombo();
const startupViewParams = new URLSearchParams(window.location.search);
if (startupViewParams.get('view') === 'hospital3d') {
  if (startupViewParams.get('embed') === 'kiosk') {
    document.body.classList.add('kiosk-hospital3d-embed');
    const returnButton = document.getElementById('kiosk-return-registration');
    if (returnButton) {
      returnButton.hidden = false;
      returnButton.addEventListener('click', () => {
        window.parent.postMessage({ type: 'kios:map3d:return-to-registration' }, window.location.origin);
      });
    }
  }
  setView('hospital3d');
}

// hook ????????????????????�??�?????????/?????????????????�?????? (??�???????????� openZoom ??�??????????????� console ?????�???)
window.__app = { openZoom, closeZoom, state };
