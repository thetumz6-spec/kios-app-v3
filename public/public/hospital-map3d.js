import * as THREE from './vendor/three.module.js';
import { BUILDINGS as DIRECTORY_BUILDINGS, searchDirectory, findDirectoryEntry } from './hospital-directory.mjs';
import { buildAvatar } from './avatars.js?v=careflow-dental-avatar-20261020-v4';

/* ------------------------------------------------------------------ *
 *  โรงพยาบาลวารินชำราบ – แผนที่ 3 มิติ (สมจริง, หมุนได้ 360°)
 *  พิกัดแปลงมาจากแผนผังแบน: 1 หน่วย ≈ 1 เมตร, ศูนย์กลาง = กลางแผนผัง
 *  X ไปทางขวา, Z ไปทางล่าง (ถนนใหญ่อยู่ที่ Z+)
 *
 *  การควบคุม
 *   - ลาก 1 นิ้ว / ลากเมาส์ซ้าย  = หมุนรอบ 360° และเงยก้ม
 *   - ลากเมาส์ขวา / Shift+ลาก / ลาก 2 นิ้ว = เลื่อนแผนที่
 *   - ล้อเมาส์ / ถ่างนิ้ว = ซูม,  บิดสองนิ้ว = หมุน
 *   - คลิก/แตะอาคาร = โฟกัสอาคาร (ยิงอีเวนต์ 'hospital-building-select')
 *   - ดับเบิลคลิก = รีเซ็ตมุมมอง
 *
 *  อาคาร 5 ตัวหลัก: makeBuilding5() — เสากลมมุมหน้า-ขวา, ผนังบานเกล็ดด้านตะวันออก, ระเบียงเว้า, หลังคาลูกฟูก 2 แผง
 *  อาคาร 1: makeBuilding1() — หอคอยแดงมีป้ายชื่อ รพ., บันไดใหญ่ใต้ระเบียงหนา + เสาขาว 4 ต้น, กระโจมอิฐมุมหน้า, ทางลาดซ้าย-ขวา, ดาดฟ้าฟ้า/ขาว
 *  อาคาร 5: มีส่วนต่อเติมชั้นเดียวด้านซ้าย (id 'b5er' = ซุ้มอุบัติเหตุและฉุกเฉิน) สร้างใน makeErAnnex()
 *  พื้นที่ รพ. ขยายไปทางตะวันตก (SITE.x0 = -53.1) เพื่อรองรับแนวถนนและอาคารสนับสนุน
 *  API: initHospitalMap3D(canvas, { ui: true }), destroyHospitalMap3D (เดิม)
 *       + setAutoRotate, resetView, focusBuilding, setLabelsVisible
 *       + setGeoReferencePoints(anchors), latLonToLocal3D(lat, lon, altitude?)
 *  UI : การ์ดรายชื่ออาคารด้านข้าง (กดแล้วซูมเข้า, อาคารอื่นจางลง) + ปุ่ม "กลับภาพรวม" / Esc
 *       ปิด UI อัตโนมัติได้ด้วย initHospitalMap3D(canvas, { ui: false })
 *       เหตุการณ์: 'hospital-building-select', 'hospital-building-clear'
 * ------------------------------------------------------------------ */

/* x0 ขยายจาก -35.1 → -53.1 (เพิ่มพื้นที่ฝั่งตะวันตก 18 หน่วย) เพื่อรองรับส่วนต่อเติมอาคาร 5 แนวถนน และอาคารสนับสนุน
   หมายเหตุ: จุดอ้างอิง GPS (WARIN_GEO_REFERENCE_POINTS) ยังใช้ขอบเดิม จึงไม่กระทบการแปลงพิกัด */
const SITE = { x0: -53.1, x1: 35.1, z0: -41.4, z1: 32.4 };
// ไม่ย่อพื้นที่โรงพยาบาล อาคาร หรือถนน — พิกัดฉากจริงคงเดิมทั้งหมด
const MAP_WIDTH_SCALE = 1;
// ลดเฉพาะพื้นที่ว่างรอบนอกของแผนผังลง 50% โดยไม่กระทบพื้นที่โรงพยาบาล/ถนน
const OUTER_MAP_WIDTH = 350;
const OUTER_MAP_DEPTH = 350;
const mapX = (x) => x * MAP_WIDTH_SCALE;
// WGS84 control points: NW, NE, SE, SW matched to the existing map's north=+Z, west=+X axes.
// All latitudes are positive (Warin Chamrap, Thailand).
const WARIN_GEO_REFERENCE_POINTS = [
  { lat: 15.194161, lon: 104.837368, x: 35.1, z: 32.4 },
  { lat: 15.193881, lon: 104.839409, x: -35.1, z: 32.4 },
  { lat: 15.191698, lon: 104.839177, x: -35.1, z: -41.4 },
  { lat: 15.192394, lon: 104.837370, x: 35.1, z: -41.4 }
];
// Reference points are supplied at runtime: { lat, lon, x, z, y? }.
// Scene X/Z are calibrated directly from the four hospital boundary corners below.
const GEO_EARTH_RADIUS_M = 6378137;
const GEO_WGS84_F = 1 / 298.257223563;
const GEO_WGS84_E2 = GEO_WGS84_F * (2 - GEO_WGS84_F);
let geoTransform = null;
const HOSPITAL_GEOFENCE_RADIUS_M = 150;

function localWgs84Radii(phi) {
  const w = Math.sqrt(1 - GEO_WGS84_E2 * Math.sin(phi) ** 2);
  return {
    east: GEO_EARTH_RADIUS_M / w * Math.cos(phi),
    north: GEO_EARTH_RADIUS_M * (1 - GEO_WGS84_E2) / (w ** 3)
  };
}

function validCoordinate(value, min, max, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new TypeError(`Invalid ${name}: ${value}`);
  return n;
}

function solveLinearSystem(matrix, rhs) {
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  const n = rhs.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-12) throw new RangeError('Geographic anchors do not define a stable projective transform');
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let j = col; j <= n; j++) a[col][j] /= divisor;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j <= n; j++) a[row][j] -= factor * a[col][j];
    }
  }
  return a.map((row) => row[n]);
}

function fitProjectiveTransform(points) {
  if (points.length !== 4) return null;
  const matrix = [], rhs = [];
  for (const p of points) {
    matrix.push([p.e, p.n, 1, 0, 0, 0, -p.x * p.e, -p.x * p.n]); rhs.push(p.x);
    matrix.push([0, 0, 0, p.e, p.n, 1, -p.z * p.e, -p.z * p.n]); rhs.push(p.z);
  }
  return solveLinearSystem(matrix, rhs);
}

function applyProjectiveTransform(h, e, n) {
  const denominator = h[6] * e + h[7] * n + 1;
  if (Math.abs(denominator) < 1e-10) throw new RangeError('Coordinate is outside the usable projective map domain');
  return { x: (h[0] * e + h[1] * n + h[2]) / denominator, z: (h[3] * e + h[4] * n + h[5]) / denominator };
}

/** Configure the geographic-to-scene transform using >=3 surveyed control points.
 * Each point must pair WGS84 degrees {lat, lon} with scene coordinates {x, z}; y is optional.
 * Exactly 4 anchors use a projective site registration; other counts use a 2D similarity transform.
 */
export function setGeoReferencePoints(points) {
  if (!Array.isArray(points) || points.length < 3) {
    throw new TypeError('At least 3 geographic reference points are required');
  }
  const anchors = points.map((p, i) => ({
    lat: validCoordinate(p?.lat, -90, 90, `reference[${i}].lat`),
    lon: validCoordinate(p?.lon, -180, 180, `reference[${i}].lon`),
    x: validCoordinate(p?.x, -1e7, 1e7, `reference[${i}].x`),
    z: validCoordinate(p?.z, -1e7, 1e7, `reference[${i}].z`),
    y: p?.y == null ? 0 : validCoordinate(p.y, -1e7, 1e7, `reference[${i}].y`),
    altitude: p?.altitude == null ? null : validCoordinate(p.altitude, -12000, 100000, `reference[${i}].altitude`)
  }));

  // Equirectangular local tangent plane in meters, centered on the anchors.
  const lat0 = anchors.reduce((s, p) => s + p.lat, 0) / anchors.length;
  const lon0 = anchors.reduce((s, p) => s + p.lon, 0) / anchors.length;
  const phi0 = THREE.MathUtils.degToRad(lat0);
  const radii = localWgs84Radii(phi0);
  const geo = anchors.map((p) => ({
    e: radii.east * THREE.MathUtils.degToRad(p.lon - lon0),
    n: radii.north * THREE.MathUtils.degToRad(p.lat - lat0),
    ...p
  }));
  const mean = (key) => geo.reduce((s, p) => s + p[key], 0) / geo.length;
  const e0 = mean('e'), n0 = mean('n'), x0 = mean('x'), z0 = mean('z'), y0 = mean('y');
  const altitudeAnchors = geo.filter((p) => p.altitude != null);
  const altitude0 = altitudeAnchors.length
    ? altitudeAnchors.reduce((s, p) => s + p.altitude, 0) / altitudeAnchors.length
    : 0;
  const centered = geo.map((p) => ({ e: p.e - e0, n: p.n - n0, x: p.x - x0, z: p.z - z0, y: p.y }));
  const denom = centered.reduce((s, p) => s + p.e * p.e + p.n * p.n, 0);
  if (denom < 1e-8) throw new RangeError('Reference points are geographically coincident');
  const [g0, g1, g2] = centered;
  const triangleArea2 = Math.abs((g1.e - g0.e) * (g2.n - g0.n) - (g2.e - g0.e) * (g1.n - g0.n));
  if (triangleArea2 < 1e-4) throw new RangeError('Reference points must not be collinear');

  // Use the best similarity fit for local meters-to-scene scale and as the fallback for 3 anchors.
  const candidates = [
    { hand: 1,
      a: centered.reduce((s, p) => s + p.e * p.x + p.n * p.z, 0) / denom,
      b: centered.reduce((s, p) => s - p.n * p.x + p.e * p.z, 0) / denom },
    { hand: -1,
      a: centered.reduce((s, p) => s + p.e * p.x - p.n * p.z, 0) / denom,
      b: centered.reduce((s, p) => s + p.n * p.x + p.e * p.z, 0) / denom }
  ];
  for (const c of candidates) {
    c.tx = x0;
    c.tz = z0;
    c.sse = centered.reduce((s, p) => {
      const x = c.a * p.e - c.hand * c.b * p.n;
      const z = c.b * p.e + c.hand * c.a * p.n;
      return s + (x - p.x) ** 2 + (z - p.z) ** 2;
    }, 0);
  }
  const best = candidates.reduce((a, b) => a.sse <= b.sse ? a : b);
  const scale = Math.hypot(best.a, best.b);
  if (!Number.isFinite(scale) || scale < 1e-8) throw new RangeError('Reference points do not define a usable scene transform');
  const projective = fitProjectiveTransform(centered);

  const residuals = centered.map((p) => {
    if (projective) {
      const mapped = applyProjectiveTransform(projective, p.e, p.n);
      return Math.hypot(mapped.x - p.x, mapped.z - p.z);
    }
    const x = best.a * p.e - best.hand * best.b * p.n;
    const z = best.b * p.e + best.hand * best.a * p.n;
    return Math.hypot(x - p.x, z - p.z);
  });
  geoTransform = {
    lat0, lon0, phi0, e0, n0, centerX: x0, centerZ: z0, a: best.a, b: best.b, hand: best.hand,
    tx: best.tx, tz: best.tz, projective, y0, altitude0,
    residuals,
    calibration: {
      scaleSceneUnitsPerMeter: scale,
      rmsErrorSceneUnits: Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length),
      maxErrorSceneUnits: Math.max(...residuals),
      referenceCount: anchors.length,
      transformType: projective ? 'projective-four-corner' : 'similarity'
    }
  };
  if (scene) buildGeoBoundary();
  return { ...geoTransform.calibration };
}

/** Convert WGS84 degrees to local THREE.Vector3; optional altitude is in meters. */
export function latLonToLocal3D(lat, lon, altitude = null) {
  if (!geoTransform) throw new Error('Call setGeoReferencePoints(points) before converting coordinates');
  const latitude = validCoordinate(lat, -90, 90, 'latitude');
  const longitude = validCoordinate(lon, -180, 180, 'longitude');
  const radii = localWgs84Radii(geoTransform.phi0);
  const e = radii.east * THREE.MathUtils.degToRad(longitude - geoTransform.lon0) - geoTransform.e0;
  const n = radii.north * THREE.MathUtils.degToRad(latitude - geoTransform.lat0) - geoTransform.n0;
  const mapped = geoTransform.projective
    ? applyProjectiveTransform(geoTransform.projective, e, n)
    : { x: geoTransform.a * e - geoTransform.hand * geoTransform.b * n + geoTransform.tx, z: geoTransform.b * e + geoTransform.hand * geoTransform.a * n + geoTransform.tz };
  const x = mapped.x + (geoTransform.projective ? geoTransform.centerX : 0);
  const z = mapped.z + (geoTransform.projective ? geoTransform.centerZ : 0);
  const heightM = altitude == null ? geoTransform.altitude0 : validCoordinate(altitude, -12000, 100000, 'altitude');
  const y = geoTransform.y0 + (heightM - geoTransform.altitude0) * geoTransform.calibration.scaleSceneUnitsPerMeter;
  if (!Number.isFinite(y)) throw new TypeError(`Invalid altitude: ${altitude}`);
  return new THREE.Vector3(x, y, z);
}

function convexHullXZ(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower = [], upper = [];
  for (const p of sorted) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); }
  for (const p of sorted.slice().reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

function orientedGeoFootprint(corners) {
  const points = convexHullXZ(corners.map(([lat, lon]) => latLonToLocal3D(lat, lon)));
  if (points.length < 3) throw new RangeError('A building footprint must contain at least 3 distinct corners');
  let best = null;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
    const vx = -uz, vz = ux;
    const u = points.map((p) => p.x * ux + p.z * uz), v = points.map((p) => p.x * vx + p.z * vz);
    const u0 = Math.min(...u), u1 = Math.max(...u), v0 = Math.min(...v), v1 = Math.max(...v);
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, ux, uz, vx, vz, u0, u1, v0, v1 };
  }
  let { ux, uz, vx, vz, u0, u1, v0, v1 } = best;
  if (u1 - u0 < v1 - v0) {
    [ux, vx] = [vx, ux]; [uz, vz] = [vz, uz];
    [u0, v0] = [v0, u0]; [u1, v1] = [v1, u1];
  }
  const midU = (u0 + u1) / 2, midV = (v0 + v1) / 2;
  return {
    x: midU * ux + midV * vx, z: midU * uz + midV * vz,
    w: Math.max(0.8, u1 - u0), d: Math.max(0.8, v1 - v0),
    ux, uz,
    rotation: (() => { let angle = Math.atan2(-uz, ux); if (angle > Math.PI / 2) angle -= Math.PI; if (angle < -Math.PI / 2) angle += Math.PI; return angle; })()
  };
}

function applyGeoBuildingFootprints() {
  for (const [id, corners] of Object.entries(GEO_PLACE_FOOTPRINTS)) {
    if (id === 'nurse') continue;
    const item = BUILDINGS.find((b) => b.id === id);
    if (!item) continue;
    Object.assign(item, orientedGeoFootprint(corners));
  }
  const dorm = orientedGeoFootprint(GEO_PLACE_FOOTPRINTS.nurse);
  const nurseA = BUILDINGS.find((b) => b.id === 'nurse1'), nurseB = BUILDINGS.find((b) => b.id === 'nurse2');
  if (nurseA && nurseB) {
    const gap = Math.min(0.7, dorm.w * 0.12), halfW = Math.max(1.2, (dorm.w - gap) / 2), offset = halfW / 2 + gap / 2;
    for (const [item, sign] of [[nurseA, -1], [nurseB, 1]]) {
      Object.assign(item, { x: dorm.x + dorm.ux * offset * sign, z: dorm.z + dorm.uz * offset * sign, w: halfW, d: dorm.d, rotation: dorm.rotation });
    }
  }
}

function applyGeoPointLocations() {
  const toScene = ([lat, lon]) => latLonToLocal3D(lat, lon);
  geoGateLocations = { entrance: toScene(GEO_POINT_LOCATIONS.entrance), exit: toScene(GEO_POINT_LOCATIONS.exit) };
  const area = SERVICE_POINTS.find((p) => p.id === 'multipurpose');
  if (area) Object.assign(area, orientedGeoFootprint(GEO_AREA_FOOTPRINTS.multipurpose));
}

/* st = style: base สีผนัง, win สีกระจก, stripe/stripeEvery แถบสีแนวตั้ง,
   band เส้นคาดชั้น, foot แถบสีโคนอาคาร, roof สีดาดฟ้า/หลังคา, awning กันสาด
   pitched = หลังคาจั่ว (กระเบื้อง), type 'parking' = อาคารจอดรถหลายชั้น */
const BUILDINGS = [
  { id: 'b1', num: 1, n: 'อาคาร 1', sub: 'ผู้ป่วยนอก', x: 10.3, z: 18.2, w: 20, d: 11.7, h: 11, type: 'b1main', topY: 14.8,
    st: { base: '#f4f6f9', win: '#7fb2e4', band: '#bcd6f0', foot: '#e0485f', roof: '#a9b1ba' } },
  { id: 'b2', num: 2, n: 'อาคาร 2', sub: 'หลวงปู่ชา สุภทฺโท', x: 13.5, z: 4.35, w: 14.2, d: 7.4, h: 10,
    st: { base: '#f1f3f6', win: '#8ec1ee', stripe: '#f6b81c', stripeEvery: 3, roof: '#b2b9c2' } },
  { id: 'b3', num: 3, n: 'อาคาร 3', sub: 'อาคารบำบัด', x: 13.5, z: -5.5, w: 14.2, d: 11.4, h: 9,
    st: { base: '#eceff3', win: '#9bc4e8', band: '#d3dce6', roof: '#b2b9c2' } },
  { id: 'b4', num: 4, n: 'อาคาร 4', sub: 'พระโพธิญาณเถร', x: -4.4, z: -8, w: 13, d: 6.5, h: 10,
    st: { base: '#d7c2a4', win: '#a4cdee', stripe: '#e8707f', stripeEvery: 4, roof: '#b2b9c2' } },
  { id: 'b5', num: 5, n: 'อาคาร 5', sub: 'พระเทพวิสุทธญาณ', x: -14.7, z: 18, w: 17, d: 16.7, h: 14, type: 'b5main',
    st: { base: '#f4f6f8', win: '#79aee3', band: '#cfe0f1', roof: '#aab2bb' } },
  { id: 'b6', num: 6, n: 'อาคาร 6', sub: 'หลวงพ่อสุเมโธ', x: -9, z: -0.7, w: 13, d: 7.1, h: 12,
    st: { base: '#dfe7f2', win: '#9fc7ee', stripe: '#3a5fe0', stripeEvery: 3, roof: '#b2b9c2' } },
  /* ส่วนต่อเติมชั้นเดียวด้านซ้ายของอาคาร 5 (ซุ้มอุบัติเหตุและฉุกเฉิน) — w,d ก่อนคูณ FOOTPRINT 0.9 → 12.2 × 11.6 */
  { id: 'b5er', n: 'อุบัติเหตุและฉุกเฉิน', sub: 'ER & Trauma Center', x: -28.3, z: 19.7, w: 13.56, d: 12.9, h: 6.6, type: 'erannex',
    st: { base: '#f6f4ee', win: '#2a2f35', roof: '#b5babf' } },

  { id: 'pharm', n: 'ห้องยาผู้ป่วยใน', x: 0.25, z: 5.8, w: 8, d: 4.6, h: 3.2,
    st: { base: '#fbeaea', win: '#8cc3ee', roof: '#f27d86' } },
  { id: '7eleven', n: 'เซเว่น 7-ELEVEN', x: -7.2, z: 6, w: 3.2, d: 4.2, h: 3,
    st: { base: '#ffffff', win: '#8cc3ee', roof: '#e9edf1', awning: ['#f58220', '#ffffff', '#00814a', '#ffffff', '#e31837', '#ffffff'] } },
  { id: 'rehab', n: 'อาคารบำบัดยาเสพติด', x: -24.3, z: -5.3, w: 8.6, d: 7.6, h: 4.5, pitched: true,
    st: { base: '#f3e6c0', win: '#8cc3ee', roof: '#c98a2b' } },
  { id: 'store', n: 'คลังเวชภัณฑ์', x: -46.8, z: 7.5, w: 4.6, d: 7.7, h: 3.4, pitched: true,
    st: { base: '#f4e8e0', win: '#8cc3ee', roof: '#c4552d' } },
  { id: 'fam', n: 'อาคารเวชปฏิบัติครอบครัวและชุมชน', x: -46.8, z: 15.5, w: 7.7, d: 4.1, h: 4.2, pitched: true,
    st: { base: '#f7ecd0', win: '#8cc3ee', roof: '#c98a2b' } },
  { id: 'canteen', n: 'โรงอาหาร', x: -46.8, z: 23.7, w: 7.7, d: 10.8, h: 4, pitched: true,
    st: { base: '#f6f1ee', win: '#8cc3ee', roof: '#d04458', awning: ['#e0485f', '#ffffff'] } },
  { id: 'laundry', n: 'อาคารซักฟอก/ซัพพลาย', x: -10.5, z: -18.9, w: 14.3, d: 8.6, h: 5,
    st: { base: '#e8f3ec', win: '#8cc3ee', roof: '#2fa36b' } },
  { id: 'dorm', n: 'หอพักริมน้ำ', x: 27.9, z: -17.9, w: 6.25, d: 15, h: 9,
    st: { base: '#e9edf2', win: '#8cb9e6', band: '#c9d3df', roof: '#d9552b' } },
  { id: 'garage', n: 'อาคารจอดรถและแพทย์แผนไทย', x: 29.5, z: 4.7, w: 9.1, d: 19.9, h: 11, type: 'parking',
    st: { base: '#e24a5e', win: '#8f2638', band: '#c93a4e', roof: '#aeb4bb' } },
  { id: 'nurse1', n: 'หอพักพยาบาล', x: 3.9, z: -33.6, w: 3.7, d: 9.4, h: 8,
    st: { base: '#eef2f7', win: '#4f93d9', band: '#d3dce6', roof: '#aab2bb' } },
  { id: 'nurse2', n: '', x: 9.4, z: -33.6, w: 3.7, d: 9.4, h: 8,
    st: { base: '#eef2f7', win: '#4f93d9', band: '#d3dce6', roof: '#aab2bb' } },
  { id: 'official', n: 'บ้านพักข้าราชการ', x: -12.75, z: -30.6, w: 11, d: 3.4, h: 6,
    st: { base: '#f3f5f8', win: '#8cc3ee', stripe: '#4a8be0', stripeEvery: 2, roof: '#b2b9c2' } },
  { id: 'util', n: '', x: -1, z: -30.6, w: 3.35, d: 3.35, h: 3,
    st: { base: '#d8dde3', win: '#8cb0cc', roof: '#6c7885' } },
  { id: 'struct', n: 'อาคารกลุ่มงานโครงสร้าง', x: -32.4, z: -28.3, w: 4, d: 6.5, h: 6,
    st: { base: '#e9f0f7', win: '#4f93d9', band: '#cfdae6', roof: '#aab2bb' } },
  { id: 'water', n: 'ประปาโรงพยาบาล', x: -32.6, z: -21.5, w: 3.5, d: 5.75, h: 3.5,
    st: { base: '#e6f2ea', win: '#8cc3ee', roof: '#2fa36b' }, tower: true },
  { id: 'misc', n: '', x: -32.6, z: -13.2, w: 3.5, d: 4.65, h: 2.6, pitched: true,
    st: { base: '#e3e6ea', win: '#8cc3ee', roof: '#7d8791' } },
  { id: 'amazon', n: 'คาเฟ่ อเมซอล', x: 32.3, z: 18, w: 3.25, d: 4.1, h: 3,
    st: { base: '#f4f1ea', win: '#8cc3ee', roof: '#2f6b3a', awning: ['#2f6b3a', '#d8c79a'] } },
  { id: 'shine', n: 'Shine Kitchen', x: 32.3, z: 24.8, w: 3.25, d: 4.1, h: 3,
    st: { base: '#eef1f6', win: '#8cc3ee', roof: '#1b2a4a', awning: ['#1b2a4a', '#ffffff'] } }
];

/* จุดบริการพิเศษที่มีโมเดลแยกจากกลุ่มอาคารหลัก */
const SERVICE_POINTS = [
  { id: 'atm', n: 'ตู้ ATM', sub: 'จุดบริการการเงิน (ใกล้ทางออก)', x: 3.3, z: 31.7, w: 3.5, d: 1.2, h: 2.4, kind: 'จุดบริการ' },
  { id: 'security', n: 'จุดเจ้าหน้าที่ รปภ.', sub: 'จุดรักษาความปลอดภัย', x: -6, z: 31.2, w: 2.2, d: 2.2, h: 4.6, kind: 'จุดบริการ' },
  { id: 'multipurpose', n: 'ลานอเนกประสงค์', sub: 'พื้นที่ลานกลางแจ้ง', x: -10, z: -25, w: 7, d: 7, h: 0.2, kind: 'พื้นที่' }
];

// จุดบริการที่ให้แสดงในรายการ/ค้นหา แยกจากอาคารหลักและแผนกย่อย
const KIOSK_SERVICE_POINT_IDS = new Set([
  'b5er', 'pharm', '7eleven', 'rehab', 'fam', 'canteen', 'laundry',
  'garage', 'util', 'misc', 'amazon'
]);
const KIOSK_SERVICE_POINTS = [
  ...BUILDINGS.filter((b) => !b.num && b.n && KIOSK_SERVICE_POINT_IDS.has(b.id)),
  ...SERVICE_POINTS.filter((b) => b.n && KIOSK_SERVICE_POINT_IDS.has(b.id))
];

// GPS footprints digitized by the hospital, ordered only as corner sets (convex hull is used).
const GEO_PLACE_FOOTPRINTS = {
  b5: [[15.193806,104.838482],[15.193382,104.838422],[15.193338,104.839040],[15.193740,104.839084]],
  b1: [[15.193933,104.837747],[15.193482,104.838339],[15.193472,104.838346],[15.193832,104.838425]],
  b2: [[15.193418,104.837666],[15.193345,104.838112],[15.193216,104.837659],[15.193160,104.838082]],
  b3: [[15.193189,104.837612],[15.193132,104.838072],[15.192824,104.838025],[15.192866,104.837559]],
  b4: [[15.193016,104.838188],[15.192950,104.838581],[15.192774,104.838557],[15.192818,104.838116]],
  b6: [[15.193221,104.838359],[15.193013,104.838292],[15.192957,104.838725],[15.193152,104.838757]],
  garage: [[15.193736,104.837274],[15.193190,104.837171],[15.193131,104.837495],[15.193649,104.837579]],
  dorm: [[15.192940,104.837430],[15.192523,104.837367],[15.192534,104.837189],[15.192963,104.837269]],
  laundry: [[15.192646,104.838282],[15.192600,104.838703],[15.192372,104.838666],[15.192414,104.838249]],
  rehab: [[15.192937,104.839194],[15.192997,104.838855],[15.192747,104.838830],[15.192724,104.839175]],
  canteen: [[15.193892,104.839153],[15.193868,104.839396],[15.193650,104.839135],[15.193627,104.839373]],
  fam: [[15.193562,104.839144],[15.193538,104.839358],[15.193440,104.839130],[15.193423,104.839338]],
  store: [[15.193253,104.839172],[15.193234,104.839335],[15.192983,104.839187],[15.192964,104.839310]],
  nurse: [[15.192262,104.837779],[15.192240,104.838056],[15.191989,104.838026],[15.192007,104.837747]],
  official: [[15.192220,104.838346],[15.192195,104.838739],[15.192102,104.838330],[15.192053,104.838682]],
  struct: [[15.192247,104.839072],[15.192033,104.839067],[15.192013,104.839217],[15.192218,104.839229]],
  amazon: [[15.193929,104.837328],[15.193919,104.837451],[15.193757,104.837293],[15.193697,104.837389]]
};
const GEO_POINT_LOCATIONS = {
  entrance: [15.194030,104.839520],
  exit: [15.194026,104.838412],
  atm: [15.194049,104.838332]
};
const GEO_AREA_FOOTPRINTS = {
  multipurpose: [[15.192030,104.838475],[15.191992,104.838765],[15.191847,104.838455],[15.191780,104.838740]]
};

/* อาคารที่ไม่มี footprint GPS ใช้ขนาดเผื่อช่องว่าง 10%; อาคารที่มี survey ใช้มิติจริงจากพิกัด */
const FOOTPRINT = 0.9;
BUILDINGS.forEach((b) => { b.w = +(b.w * FOOTPRINT).toFixed(2); b.d = +(b.d * FOOTPRINT).toFixed(2); });

const HOUSE_X = [-0.75, 5.4, 11.75, 18.2];
const HOUSE_Z = [-23.2, -16.3];

/* ถนนภายใน: dir = +1 วิ่งตามลำดับจุด, -1 วิ่งย้อน (ลูกศรบนถนน) */
const ROADS = [
  { pts: [[-28.1, -37.5], [-28.1, -27.2], [22.4, -27.2], [22.4, 25.9], [-1.85, 25.9], [-1.85, 32.4]], dir: 1 },
  { pts: [[-28.1, -27.2], [-28.1, -12.4], [22.4, -12.4]], dir: -1 },
  { pts: [[-28.1, -12.4], [-30.85, -8.6], [-30.85, -1.1], [-39.1, 8.9], [-39.1, 28.3], [-39.1, 32.4]], dir: -1 },
  { pts: [[-39.1, 28.3], [-25.1, 28.3], [-4.1, 28.3], [-4.1, 10.4], [22.4, 10.4]], dir: 1 }
];
const ROAD_W = 3.8;
const LANE_E = 35.1, LANE_W = 38.7; // ช่องจราจรถนนใหญ่ (ขับชิดซ้าย)
const TRAFFIC_ENTRANCE_X = -39.1; // ประตูทางเข้าฝั่งซ้ายของโรงพยาบาล
const TRAFFIC_EXIT_X = -1.85; // ประตูทางออกด้านเหนือ
const TRAFFIC_EXIT_LANE_X = TRAFFIC_EXIT_X - 2.25; // ช่องซ้ายของป้อมยาม
const TRAFFIC_SIGNAL_X = TRAFFIC_ENTRANCE_X; // ทางแยกไฟแดงย้ายมาอยู่ตรงประตูทางเข้า

const CAR_COLORS = ['#f2f3f5', '#dfe2e6', '#2b3440', '#b9232f', '#c9a227', '#2f6db0', '#7b8591', '#f5f5f5', '#f5c518', '#ee5f9a', '#1f6b45'];
const TRAFFIC_SIGNAL_CYCLE = { throughGreen: 10, throughYellow: 2, turnGreen: 8, turnYellow: 2 };

/* ---------------------------- module state ---------------------------- */
let renderer, scene, camera, canvas, mapRoot;
let initialized = false;
let mapActive = false;
let animationLoop = null;
let abortController = null;
let targetFrameMs = 1000 / 45;
let envTex = null;
let skyMesh = null;
let waterTex = null;
let raycaster = null;
let lastT = 0;
let clock = 0;
const matCache = new Map();
const texCache = new Map();
const texLib = new Map();
const labels = [];
const pins = [];
const cars = [];
const trafficSignal = { phase: 'through', elapsed: 0, peak: false };
const trafficLightBulbs = [];
const pickables = [];
const BYID = new Map();
let riverPts = [];
const placedBlock = [];
const buildingGroups = new Map();   // id -> THREE.Group (ใช้ทำเอฟเฟกต์จาง)
const fadeMats = new Map();         // material เดิม -> material สำเนาแบบโปร่ง
const fade = { f: 0, target: 0, applied: false };
let selectedId = null;
let ui = null;
let userLocationGroup = null;
let userGeoWatchId = null;
let userAccuracyRing = null;
let userRedHalo = null;
let userBeam = null;
let userBeamCore = null;
let userPulseRings = [];
let userCoordinateSprite = null;
let userCoordinateCanvas = null;
let userCoordinateContext = null;
let geoBoundaryGroup = null;
let geoGateLocations = {};
let userLocationFocused = false;
let lastUserLocalPosition = null;
// ถามพาเส้นทางครั้งเดียวต่อการเข้าพื้นที่ไกลหนึ่งครั้ง กัน watchPosition สั่งถามซ้ำทุกวินาที
let outOfAreaPrompted = false;
let navigationTargetId = null;
let navigationRouteGroup = null;
let navigationMarkerRing = null;
let navigationArrowMarkers = [];
let navigationRoutePoints = [];
let navigationRouteCumulative = [];
let navigationRouteLength = 0;
let navigationRoadGraph = null;
let kioskNavigationStart = null;
let kioskStartMarker = null;
let kioskPinPlacementActive = false;

const HOME = { th: 0.62, ph: 1.0, r: 150, x: 0, z: -4, y: 1.5 };
const cam = { th: HOME.th, ph: HOME.ph, r: HOME.r, x: HOME.x, z: HOME.z, y: HOME.y, tth: HOME.th, tph: HOME.ph, tr: HOME.r, tx: HOME.x, tz: HOME.z, ty: HOME.y };
const homeRadius = () => window.matchMedia?.('(max-width:700px)').matches ? HOME.r * 2 : HOME.r;
const vel = { th: 0, ph: 0 };
const ctl = { autoRotate: false, labels: true };
const pointers = new Map();
const drag = { on: false, moved: false, pan: false, x: 0, y: 0, sx: 0, sy: 0 };
const pinch = { d: 0, a: 0, cx: 0, cy: 0 };
// กดจอค้าง (touch/pen) แล้วลาก = เลื่อนมุมมองอิสระ แทนการหมุน; ลากทันที = หมุนตามเดิม
const LONG_PRESS_MS = 350;
const LONG_PRESS_SLOP = 8;
const longPress = { timer: 0, on: false, id: null };
function cancelLongPress() {
  if (longPress.timer) { clearTimeout(longPress.timer); longPress.timer = 0; }
  longPress.id = null;
}
function endLongPressPan() {
  cancelLongPress();
  if (longPress.on) {
    longPress.on = false;
    drag.pan = false;
    canvas.style.cursor = '';
  }
}
const FOV = 36;
const WHITE = new THREE.Color(1, 1, 1);
const DARK = new THREE.Color('#06121f');
const _c = new THREE.Color();
// Center the 150 m geofence at the mean of the four supplied campus boundary points.
setGeoReferencePoints(WARIN_GEO_REFERENCE_POINTS);
applyGeoPointLocations();

/* ---------------------------- helpers ---------------------------- */
function rng(seed) {
  let s = 0;
  for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shade(hex, t) {
  _c.set(hex);
  if (t >= 0) _c.lerp(WHITE, t); else _c.lerp(DARK, -t);
  return '#' + _c.getHexString();
}
function material(color, roughness = 0.82, env = 0) {
  const key = `${color}|${roughness}|${env}`;
  if (!matCache.has(key)) {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: env ? 0.15 : 0.02 });
    if (env && envTex) { m.envMap = envTex; m.envMapIntensity = env; }
    matCache.set(key, m);
  }
  return matCache.get(key);
}
function texMaterial(key, map, color = 0xffffff, roughness = 0.9) {
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ map, color, roughness, metalness: 0 }));
  return matCache.get(key);
}
function box(parent, w, h, d, x, y, z, mat, cast = true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function cyl(parent, rt, rb, h, x, y, z, mat, seg = 16, cast = true) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function flat(parent, w, d, x, z, mat, y = 0.02, tile = 0) {
  const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
  if (tile) {
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * d) / tile);
  }
  const mesh = new THREE.Mesh(g, mat);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function toTex(c, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  return t;
}
function lib(name, build) {
  if (!texLib.has(name)) texLib.set(name, build());
  return texLib.get(name);
}
function distSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/* ---------------------------- procedural textures ---------------------------- */
function speckle(g, W, H, n, rand, cols, sMin = 1, sMax = 2.5) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = cols[Math.floor(rand() * cols.length)];
    g.fillRect(rand() * W, rand() * H, sMin + rand() * (sMax - sMin), sMin + rand() * (sMax - sMin));
  }
}
function grassTex() {
  return lib('grass', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('grass');
    g.fillStyle = '#7aa95a'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 70; i++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(60,110,40,.10)' : 'rgba(170,205,110,.10)';
      g.beginPath(); g.arc(rand() * 256, rand() * 256, 10 + rand() * 24, 0, 7); g.fill();
    }
    speckle(g, 256, 256, 3500, rand, ['rgba(40,90,30,.28)', 'rgba(175,215,115,.25)', 'rgba(95,140,60,.25)'], 1, 3);
    return toTex(c);
  });
}
function asphaltTex() {
  return lib('asphalt', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('asphalt');
    g.fillStyle = '#3d434a'; g.fillRect(0, 0, 256, 256);
    speckle(g, 256, 256, 5000, rand, ['rgba(255,255,255,.10)', 'rgba(0,0,0,.18)', 'rgba(130,135,140,.14)'], 1, 2);
    return toTex(c);
  });
}
function concreteTex() {
  return lib('concrete', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('concrete');
    g.fillStyle = '#cfd2d4'; g.fillRect(0, 0, 256, 256);
    speckle(g, 256, 256, 2500, rand, ['rgba(0,0,0,.06)', 'rgba(255,255,255,.18)', 'rgba(110,100,90,.08)'], 1, 3);
    g.strokeStyle = 'rgba(0,0,0,.14)'; g.lineWidth = 1.5;
    g.strokeRect(0.5, 0.5, 255, 255); g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke();
    return toTex(c);
  });
}
function roofTex() {
  return lib('roofConcrete', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('roofc');
    g.fillStyle = '#c8ccd0'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 30; i++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(60,70,60,.07)' : 'rgba(255,255,255,.10)';
      g.beginPath(); g.arc(rand() * 256, rand() * 256, 8 + rand() * 30, 0, 7); g.fill();
    }
    speckle(g, 256, 256, 2200, rand, ['rgba(0,0,0,.08)', 'rgba(255,255,255,.2)'], 1, 2.5);
    g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 128); g.lineTo(256, 128); g.moveTo(128, 0); g.lineTo(128, 256); g.stroke();
    return toTex(c);
  });
}
function tileTex() {
  return lib('roofTile', () => {
    const [c, g] = canvas2d(128, 128), rand = rng('tile');
    for (let y = 0; y < 128; y += 8) {
      const gr = g.createLinearGradient(0, y, 0, y + 8);
      gr.addColorStop(0, '#f2f2f2'); gr.addColorStop(1, '#a8a8a8');
      g.fillStyle = gr; g.fillRect(0, y, 128, 8);
      g.fillStyle = 'rgba(0,0,0,.28)';
      const off = (y / 8) % 2 ? 6 : 0;
      for (let x = off; x < 128; x += 12) g.fillRect(x, y, 1.2, 8);
    }
    speckle(g, 128, 128, 500, rand, ['rgba(0,0,0,.08)', 'rgba(255,255,255,.12)'], 1, 2);
    const t = toTex(c); t.repeat.set(0.45, 0.45);
    return t;
  });
}
function waterTexture() {
  const [c, g] = canvas2d(256, 256), rand = rng('water');
  g.fillStyle = '#52897c'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 80; i++) {
    g.strokeStyle = rand() < 0.5 ? 'rgba(255,255,255,.12)' : 'rgba(10,50,60,.12)';
    g.lineWidth = 1 + rand() * 2;
    const x = rand() * 256, y = rand() * 256;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 14, y - 4, x + 30 + rand() * 20, y); g.stroke();
  }
  return toTex(c);
}

/* ---------------------------- labels ---------------------------- */
function labelSprite(text, color = '#16345c', bg = 'rgba(255,255,255,.94)') {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 150;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  rr(ctx, 6, 6, 628, 138, 28);
  ctx.fill();
  ctx.strokeStyle = 'rgba(64,105,145,.25)'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = '800 46px "Segoe UI", "Noto Sans Thai", "Sarabun", "Tahoma", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 320, 76, 580);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, toneMapped: false, fog: false }));
  sprite.scale.set(4.4, 1.03, 1);
  sprite.renderOrder = 10;
  return sprite;
}
function addLabel(parent, text, sx, sy, x, y, z, color, bg) {
  const lb = labelSprite(text, color, bg);
  lb.scale.set(sx, sy, 1); lb.position.set(x, y, z);
  lb.userData.base = [sx, sy];
  parent.add(lb); labels.push(lb);
  return lb;
}
function numberSprite(num) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(64, 64, 52, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8821c';
  ctx.font = '800 78px "Segoe UI", "Noto Sans Thai", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 64, 70);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, toneMapped: false, fog: false }));
  s.scale.set(1.2, 1.2, 1);
  s.renderOrder = 12;
  return s;
}

/* ---------------------------- facades ---------------------------- */
function drawWindow(g, x, y, w, h, st, rand, ac) {
  g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(x - 3, y - 6, w + 6, 6);          // เงาคานเหนือหน้าต่าง
  g.fillStyle = '#f1f3f5'; g.fillRect(x - 3, y - 3, w + 6, h + 6);               // วงกบ
  const gr = g.createLinearGradient(x, y, x + w * 0.5, y + h);
  gr.addColorStop(0, shade(st.win, 0.4)); gr.addColorStop(0.5, shade(st.win, 0.02)); gr.addColorStop(1, shade(st.win, -0.4));
  g.fillStyle = gr; g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(255,255,255,.2)';                                          // แสงสะท้อนเฉียง
  g.beginPath(); g.moveTo(x, y + h * 0.55); g.lineTo(x + w * 0.55, y); g.lineTo(x + w * 0.85, y); g.lineTo(x, y + h * 0.85); g.fill();
  const r = rand();
  if (r < 0.38) {                                                                // ผ้าม่าน
    g.fillStyle = ['rgba(245,236,214,.85)', 'rgba(220,235,230,.8)', 'rgba(240,215,220,.8)'][Math.floor(rand() * 3)];
    const cw = w * (0.3 + rand() * 0.25);
    if (rand() < 0.5) g.fillRect(x, y, cw, h); else g.fillRect(x + w - cw, y, cw, h);
  }
  g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x, y, w, 4);                       // เงาในกรอบ
  g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(x + w / 2 - 1.2, y, 2.4, h);   // เสาคั่น
  g.fillRect(x, y + h * 0.62, w, 2);
  g.fillStyle = '#d5dae0'; g.fillRect(x - 5, y + h + 3, w + 10, 4);              // ขอบล่าง
  g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(x - 5, y + h + 7, w + 10, 3);
  if (ac) {                                                                      // คอนเดนเซอร์แอร์
    const aw = w * 0.55, ah = h * 0.2, ax = x + w * 0.2, ay = y + h + 12;
    g.fillStyle = '#e6e9ec'; g.fillRect(ax, ay, aw, ah);
    g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(ax + 2, ay + 2, aw * 0.4, ah - 4);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.strokeRect(ax, ay, aw, ah);
  }
}
function facadeMat(wU, hU, st) {
  const key = ['F', wU.toFixed(1), hU, st.base, st.win, st.stripe, st.stripeEvery, st.foot, st.band].join('|');
  if (texCache.has(key)) return texCache.get(key);
  const PX = 44;
  const W = Math.min(1500, Math.max(96, Math.round(wU * PX))), H = Math.min(1500, Math.max(96, Math.round(hU * PX)));
  const [c, g] = canvas2d(W, H), rand = rng(key);
  g.fillStyle = st.base; g.fillRect(0, 0, W, H);
  speckle(g, W, H, Math.round(W * H / 220), rand, ['rgba(0,0,0,.035)', 'rgba(255,255,255,.07)'], 1, 3);
  const floors = Math.max(1, Math.round(hU / 3)), fh = H / floors;
  const cols = Math.max(1, Math.round(wU / 2.6)), cw = W / cols;
  if (st.stripe) {
    g.fillStyle = st.stripe;
    for (let i = 0; i < cols; i++) if (i % (st.stripeEvery || 3) === 1) g.fillRect(i * cw + cw * 0.06, 0, cw * 0.88, H);
  }
  for (let f = 0; f < floors; f++) {
    const ground = f === floors - 1;
    for (let i = 0; i < cols; i++) {
      const wx = i * cw + cw * 0.2, ww = cw * 0.6;
      if (ground && floors > 1 && i === Math.floor(cols / 2)) {                  // ประตูทางเข้า
        const dw = cw * 1.1, dx = i * cw + cw / 2 - dw / 2, dy = f * fh + fh * 0.2, dh = fh * 0.8;
        g.fillStyle = '#dfe3e8'; g.fillRect(dx - 4, dy - 4, dw + 8, dh + 4);
        g.fillStyle = '#2c4156'; g.fillRect(dx, dy, dw, dh);
        const gl = g.createLinearGradient(dx, dy, dx + dw, dy + dh);
        gl.addColorStop(0, 'rgba(160,210,255,.55)'); gl.addColorStop(1, 'rgba(160,210,255,.05)');
        g.fillStyle = gl; g.fillRect(dx + 3, dy + 3, dw - 6, dh - 3);
        g.fillStyle = '#e8ecf0'; g.fillRect(dx + dw / 2 - 2, dy, 4, dh);
        continue;
      }
      const wy = f * fh + fh * (ground ? 0.3 : 0.24), wh = fh * (ground ? 0.5 : 0.46);
      drawWindow(g, wx, wy, ww, wh, st, rand, !ground && rand() < 0.22);
    }
  }
  for (let f = 1; f < floors; f++) {                                              // แนวพื้นชั้น
    g.fillStyle = st.band || 'rgba(0,0,0,.08)'; g.fillRect(0, f * fh - 4, W, 8);
    g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, f * fh + 4, W, 3);
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, f * fh - 5, W, 1.5);
  }
  for (let i = 0; i < Math.max(4, Math.round(W / 40)); i++) {                     // คราบน้ำฝน
    const x = rand() * W, w = 3 + rand() * 7, len = H * (0.15 + rand() * 0.35);
    const gr = g.createLinearGradient(0, 0, 0, len);
    gr.addColorStop(0, 'rgba(70,55,40,.16)'); gr.addColorStop(1, 'rgba(70,55,40,0)');
    g.fillStyle = gr; g.fillRect(x, 0, w, len);
  }
  if (st.foot) { g.fillStyle = st.foot; g.fillRect(0, H - fh * 0.2, W, fh * 0.2); }
  const sh = g.createLinearGradient(0, H - fh * 0.45, 0, H);                      // ฝุ่นโคนผนัง
  sh.addColorStop(0, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(60,50,40,.18)');
  g.fillStyle = sh; g.fillRect(0, H - fh * 0.45, W, fh * 0.45);
  const tex = toTex(c, false);
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.02 });
  texCache.set(key, m);
  return m;
}

/* ---------------------------- vehicles ---------------------------- */
function buildCar(color) {
  const g = new THREE.Group();
  const body = material(color, 0.32, 0.7), glass = material('#1d2b3a', 0.12, 1.0), black = material('#16181b', 0.9);
  box(g, 2.3, 0.5, 1.05, 0, 0.5, 0, body);
  box(g, 0.75, 0.14, 1.0, 0.85, 0.78, 0, body, false);
  box(g, 1.25, 0.42, 0.96, -0.15, 0.97, 0, glass, false);
  box(g, 1.05, 0.07, 0.9, -0.15, 1.22, 0, body, false);
  [[0.72, 0.5], [0.72, -0.5], [-0.72, 0.5], [-0.72, -0.5]].forEach(([x, z]) => {
    const w = cyl(g, 0.27, 0.27, 0.2, x, 0.27, z, black, 12, false); w.rotation.x = Math.PI / 2;
  });
  const hl = new THREE.MeshStandardMaterial({ color: 0xfff6d0, emissive: 0xfff0b0, emissiveIntensity: 0.6 });
  const tl = new THREE.MeshStandardMaterial({ color: 0xc01818, emissive: 0x800000, emissiveIntensity: 0.5 });
  [-0.35, 0.35].forEach((z) => { box(g, 0.05, 0.1, 0.22, 1.16, 0.58, z, hl, false); box(g, 0.05, 0.1, 0.22, -1.16, 0.6, z, tl, false); });
  return g;
}
function pathLen(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}
function addTraffic(parent) {
  const rand = rng('traffic');
  const mk = (pts, count, speed, signalRole = null, vehicleType = 'normal') => {
    const cum = pathLen(pts), L = cum[cum.length - 1];
    let stopS = null;
    if (signalRole) {
      const stopX = signalRole === 'through-east' ? TRAFFIC_SIGNAL_X - 5 : signalRole === 'turn-west' ? TRAFFIC_SIGNAL_X + 7 : TRAFFIC_SIGNAL_X + 5;
      for (let j = 1; j < pts.length; j++) {
        const a = pts[j - 1], b = pts[j];
        if (Math.abs(a[1] - b[1]) < 0.01 && (a[0] - stopX) * (b[0] - stopX) <= 0) {
          const t = (stopX - a[0]) / (b[0] - a[0]); stopS = cum[j - 1] + Math.abs(b[0] - a[0]) * t; break;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const g = vehicleType === 'ambulance' ? buildAmbulance() : buildCar(CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]);
      parent.add(g);
      cars.push({ g, pts, cum, L, stopS, signalRole, emergency: vehicleType === 'ambulance', s: (L * (i + rand() * 0.6)) / count, v: speed * (0.85 + rand() * 0.3), h: null });
    }
  };
  // วนเส้นทางจริง: เข้าประตูฝั่งซ้าย -> ถนนภายใน -> ออกช่องซ้ายของป้อมยาม
  // ใช้ช่อง TRAFFIC_EXIT_LANE_X เพื่อไม่ให้ตัวรถวิ่งผ่านตัวป้อมยามที่อยู่กลางประตู
  mk([[-110, 33.35], [TRAFFIC_ENTRANCE_X, 33.35], [TRAFFIC_ENTRANCE_X, 32.4], [TRAFFIC_ENTRANCE_X, 28.3], [TRAFFIC_ENTRANCE_X, 8.9], [-30.85, -1.1], [-30.85, -8.6], [-28.1, -12.4], [-28.1, -27.2], [22.4, -27.2], [22.4, 25.9], [TRAFFIC_EXIT_X, 25.9], [TRAFFIC_EXIT_LANE_X, 27.0], [TRAFFIC_EXIT_LANE_X, 36.9], [110, 36.9], [110, 40.25], [-110, 40.25], [-110, 33.35]], 5, 5.5);
  // รถจากถนนเส้นที่ 2 สามารถรอไฟแล้วกลับรถเข้าทิศทางตรงข้ามได้
  mk([[110, LANE_W], [TRAFFIC_SIGNAL_X + 7, LANE_W], [TRAFFIC_SIGNAL_X + 7, 33.35], [110, 33.35]], 1, 7, 'turn-west');
  // รถพยาบาลใช้เส้นทางฉุกเฉินเฉพาะและผ่านไฟแดงได้ โดยยังคงใช้เส้นทางที่ไม่ชนเกาะกลาง
  mk([[110, LANE_W], [TRAFFIC_SIGNAL_X + 7, LANE_W], [TRAFFIC_SIGNAL_X + 7, 33.35], [110, 33.35]], 1, 12, 'turn-west', 'ambulance');
  mk([[-110, 33.35], [110, 33.35]], 3, 8.5, 'through-east');
  mk([[110, LANE_W], [-110, LANE_W]], 5, 9, 'through-west');
  mk([[110, 40.25], [-110, 40.25]], 3, 8.5);
  mk([[-110, LANE_E + 0.1], [110, LANE_E + 0.1]], 3, 10);
}
function updateCars(dt) {
  for (const c of cars) {
    const signalAllows = c.emergency || !c.signalRole || (c.signalRole === 'turn-west' ? trafficSignal.phase === 'turn' : trafficSignal.phase === 'through');
    const nextS = c.s + c.v * dt;
    if (c.stopS !== null && !signalAllows && c.s >= c.stopS - 0.02) c.s = c.stopS;
    else if (c.stopS !== null && !signalAllows && c.s < c.stopS && nextS >= c.stopS) c.s = c.stopS;
    else c.s = nextS % c.L;
  }
  // รถในเส้นทางเดียวกันห้ามซ้อนกัน: กันชนรถยาวประมาณ 2.3 หน่วย + ระยะปลอดภัย 2.5 หน่วย
  const lanes = new Map();
  cars.forEach((c) => { if (!lanes.has(c.pts)) lanes.set(c.pts, []); lanes.get(c.pts).push(c); });
  lanes.forEach((lane) => {
    if (lane.length < 2) return;
    for (let pass = 0; pass < 3; pass++) {
      const ordered = [...lane].sort((a, b) => a.s - b.s);
      ordered.forEach((follower, i) => {
        const leader = ordered[(i + 1) % ordered.length];
        const gap = (leader.s - follower.s + follower.L) % follower.L;
        if (gap < 4.8) follower.s = (leader.s - 4.8 + follower.L) % follower.L;
      });
    }
  });
  for (const c of cars) {
    if (c.emergency && c.g.userData.sirenMaterials) {
      const active = Math.floor(clock * 6) % 2 === 0;
      c.g.userData.sirenMaterials[0].color.set(active ? 0xef2028 : 0x401014);
      c.g.userData.sirenMaterials[1].color.set(active ? 0x245ee8 : 0x101b48);
    }
    let i = 1;
    while (i < c.cum.length - 1 && c.cum[i] < c.s) i++;
    const a = c.pts[i - 1], b = c.pts[i], seg = c.cum[i] - c.cum[i - 1] || 1, t = (c.s - c.cum[i - 1]) / seg;
    c.g.position.set(a[0] + (b[0] - a[0]) * t, 0.02, a[1] + (b[1] - a[1]) * t);
    const target = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
    if (c.h === null) c.h = target;
    let dl = target - c.h; dl = Math.atan2(Math.sin(dl), Math.cos(dl));
    c.h += dl * Math.min(1, dt * 7);
    c.g.rotation.y = c.h;
  }
}

/* ---------------------------- buildings ---------------------------- */
function roofKit(group, item, rand) {
  const { w, d, h } = item;
  const unit = material('#a9b2bb', 0.7), white = material('#f2f4f6'), tank = material('#d3d9df', 0.45, 0.4), dark = material('#3a4350');
  const n = Math.min(7, 2 + Math.floor((w * d) / 40));
  for (let i = 0; i < n; i++) {
    const x = (rand() - 0.5) * (w - 3), z = (rand() - 0.5) * (d - 3);
    const r = rand();
    if (r > 0.6) {
      cyl(group, 0.65, 0.65, 0.8, x, h + 0.4, z, tank, 14);
      cyl(group, 0.5, 0.5, 0.06, x, h + 0.83, z, dark, 14, false);
    } else {
      box(group, 1.3, 0.9, 1.2, x, h + 0.45, z, unit);
      cyl(group, 0.42, 0.42, 0.06, x, h + 0.93, z, dark, 14, false);
    }
  }
  if (h >= 8) {
    const mw = Math.min(3.6, w * 0.3), md = Math.min(3, d * 0.35);
    const mx = (rand() - 0.5) * (w - 6), mz = (rand() - 0.5) * (d - 5);
    box(group, mw, 1.9, md, mx, h + 0.95, mz, white);
    box(group, mw * 0.28, 1.2, 0.08, mx, h + 0.7, mz + md / 2 + 0.04, dark, false);
    cyl(group, 0.04, 0.04, 3, mx + mw / 2 - 0.3, h + 3.4, mz, unit, 6, false);
  }
}
function gableGeometry(w, d, rise, ridgeAlongX, ov = 0.5) {
  const span = ridgeAlongX ? d : w, len = ridgeAlongX ? w : d;
  const half = span / 2 + ov;
  const s = new THREE.Shape();
  s.moveTo(-half, 0); s.lineTo(half, 0); s.lineTo(0, rise); s.lineTo(-half, 0);
  const geo = new THREE.ExtrudeGeometry(s, { depth: len + ov * 2, bevelEnabled: false });
  geo.translate(0, 0, -(len / 2 + ov));
  if (ridgeAlongX) geo.rotateY(Math.PI / 2);
  return geo;
}
function tileMaterial(color) {
  return texMaterial('tile|' + color, tileTex(), color, 0.75);
}
function contactShadow(parent, w, d) {
  const m = lib('contactMat', () => new THREE.MeshBasicMaterial({ color: 0x1a2a1a, transparent: true, opacity: 0.16, depthWrite: false }));
  flat(parent, w + 1.6, d + 1.6, 0, 0, m, 0.025).receiveShadow = false;
}
function entrance(group, item) {
  const { w, d, h } = item;
  if (h < 7) return;
  const cw = Math.min(6, w * 0.4), cz = d / 2 + 1.5;
  box(group, cw, 0.3, 3, 0, 3.5, cz, material('#e8ecef', 0.6));
  box(group, cw + 0.2, 0.12, 3.1, 0, 3.72, cz, material(item.st.foot || item.st.stripe || '#c8d1db', 0.6), false);
  [-cw / 2 + 0.25, cw / 2 - 0.25].forEach((x) => cyl(group, 0.15, 0.15, 3.4, x, 1.7, cz + 1.2, material('#f1f3f5'), 10));
  for (let i = 0; i < 3; i++) box(group, cw, 0.14, 0.5, 0, 0.07 + i * 0.14, d / 2 + 2.2 - i * 0.5, material('#c9ced3'), false);
}
function pinMarker(group, item, topY) {
  const g = new THREE.Group();
  const orange = new THREE.MeshStandardMaterial({ color: 0xf39a2b, roughness: 0.4, emissive: 0x7a3d00, emissiveIntensity: 0.35 });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.5, 20).rotateX(Math.PI), orange);
  cone.position.y = 0.6; cone.castShadow = true; g.add(cone);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.85, 20, 16), orange);
  ball.position.y = 1.45; ball.castShadow = true; g.add(ball);
  const ns = numberSprite(item.num); ns.position.set(0, 1.45, 0.9); g.add(ns);
  g.position.y = topY;
  group.add(g);
  pins.push({ g, y0: topY, ph: Math.random() * 6 });
  return g;
}
function finishBuilding(parent, group, item) {
  const { h } = item;
  group.position.set(item.x, 0, item.z);
  group.rotation.y = item.rotation || 0;
  group.userData.bid = item.id;
  parent.add(group);
  pickables.push(group);
  BYID.set(item.id, item);
  buildingGroups.set(item.id, group);
  placedBlock.push(item);
  const top = item.topY || h;   // topY = ความสูงยอดอาคาร (เช่น หอคอยอาคาร 1) ใช้วางหมุด/ป้ายให้พ้นยอด
  if (item.num) pinMarker(group, item, top + 2.4);
  if (item.n) {
    const text = item.num ? `${item.n} · ${item.sub}` : item.n;
    const y = item.num ? top + 6.4 : h + 2.2 + (item.tower ? 5 : 0);
    addLabel(group, text, item.num ? 4.6 : 3.8, item.num ? 1.08 : 0.9, 0, y, 0, '#18395f');
  }
}
/* ---------------------------- ส่วนต่อเติมอาคาร 5 (ชั้นเดียว + ซุ้มอุบัติเหตุและฉุกเฉิน) ----------------------------
   อ้างอิงจากภาพถ่ายจริง: ดาดฟ้าชั้นเดียวเสริมด้านซ้ายของอาคาร 5 ขอบปูนสีชมพูมนโค้งมุมหน้า-ซ้าย
   พื้นดาดฟ้ามีแผ่นปูกระเบื้องสีขาว หลังคาปิรามิดสีแดงตรงรอยต่อกับอาคาร 5
   ซุ้มทางเข้า ER ด้านหน้าฝั่งติดอาคาร 5: แผ่นอลูมิเนียมคอมโพสิตสีเงินเอียง ลายฉลุสีเข้ม
   เสาทอง/เสากลมสีเงิน ฉากไม้ระแนง ป้าย EMERGENCY & TRAUMA CENTER ทางลาดลายเหลือง-ดำ และรถพยาบาล */
function erShape(w, d, r, inset = 0) {
  // แปลนสี่เหลี่ยมมนเฉพาะมุมหน้า-ซ้าย (x ลบ, z บวก)  shape.y = -z ของโลก
  const hw = w / 2 - inset, hd = d / 2 - inset, rad = Math.max(0.15, r - inset);
  const s = new THREE.Shape();
  s.moveTo(-hw + rad, -hd);
  s.lineTo(hw, -hd);
  s.lineTo(hw, hd);
  s.lineTo(-hw, hd);
  s.lineTo(-hw, -hd + rad);
  s.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return s;
}
function erSlab(parent, shape, h, y, mat, x = 0, z = 0) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 14 });
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  parent.add(m);
  return m;
}
function acpTex() {
  return lib('acp', () => {
    const [c, g] = canvas2d(256, 256);
    const gr = g.createLinearGradient(0, 0, 256, 256);
    gr.addColorStop(0, '#f4f6f8'); gr.addColorStop(0.5, '#cdd3d9'); gr.addColorStop(1, '#e8ecf0');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(70,80,92,.55)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 253, 253);
    const t = toTex(c); t.repeat.set(0.42, 0.52);
    return t;
  });
}
function latticeTex() {
  return lib('lattice', () => {
    const [c, g] = canvas2d(128, 256);
    g.fillStyle = '#2a2f35'; g.fillRect(0, 0, 128, 256);
    for (let y = 0; y < 256; y += 32) for (let x = 0; x < 128; x += 32) {
      g.fillStyle = ((x + y) / 32) % 2 ? 'rgba(190,196,204,.42)' : 'rgba(120,128,138,.3)';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 32, y); g.lineTo(x + 32, y + 32); g.closePath(); g.fill();
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 32); g.lineTo(x + 32, y + 32); g.closePath(); g.fill();
    }
    return toTex(c, false);
  });
}
function woodTex() {
  return lib('louverWood', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('louver');
    g.fillStyle = '#2f2418'; g.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 16) {
      const gr = g.createLinearGradient(x, 0, x + 12, 0);
      gr.addColorStop(0, '#9a6e3a'); gr.addColorStop(0.5, '#c79858'); gr.addColorStop(1, '#8a5f31');
      g.fillStyle = gr; g.fillRect(x + 2, 0, 12, 256);
    }
    speckle(g, 256, 256, 1200, rand, ['rgba(60,35,10,.18)', 'rgba(255,230,180,.12)'], 1, 2);
    return toTex(c, false);
  });
}
function hazardTex() {
  return lib('hazard', () => {
    const [c, g] = canvas2d(128, 128);
    g.fillStyle = '#25272a'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#e9b823';
    for (let i = -2; i < 6; i++) {
      g.beginPath(); g.moveTo(i * 32, 128); g.lineTo(i * 32 + 16, 128); g.lineTo(i * 32 + 16 + 128, 0); g.lineTo(i * 32 + 128, 0); g.closePath(); g.fill();
    }
    const t = toTex(c); t.repeat.set(5, 1);
    return t;
  });
}
function louverWindowTex() {
  return lib('louverWin', () => {
    const [c, g] = canvas2d(128, 112);
    g.fillStyle = '#e9ecef'; g.fillRect(0, 0, 128, 112);
    g.fillStyle = '#262c33'; g.fillRect(8, 8, 112, 96);
    for (let y = 14; y < 100; y += 9) { g.fillStyle = 'rgba(150,160,172,.5)'; g.fillRect(8, y, 112, 2); }
    return toTex(c, false);
  });
}
function erSignTex() {
  return lib('erSign', () => {
    const [c, g] = canvas2d(1024, 170);
    g.fillStyle = '#23282e'; g.fillRect(0, 0, 1024, 170);
    g.fillStyle = '#e8eaed'; g.fillRect(34, 40, 90, 90);
    g.fillStyle = '#d0262c'; g.fillRect(66, 46, 26, 78); g.fillRect(40, 72, 78, 26);
    g.fillStyle = '#e0343a';
    g.font = '900 78px "Segoe UI","Noto Sans Thai",Arial,sans-serif';
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText('EMERGENCY & TRAUMA CENTER', 146, 88, 850);
    return toTex(c, false);
  });
}
function erFacadeTextTex() {
  return lib('erFacadeText', () => {
    const [c, g] = canvas2d(512, 360);
    g.fillStyle = '#d8a21c'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = '700 46px "Noto Sans Thai","Sarabun","Tahoma",sans-serif';
    g.fillText('โรงพยาบาลวารินชำราบ', 14, 44, 490);
    g.font = '600 32px "Segoe UI","Noto Sans Thai",Arial,sans-serif';
    g.fillText('Warinchamrab Hospital', 14, 94, 490);
    g.font = '800 62px "Noto Sans Thai","Sarabun","Tahoma",sans-serif';
    g.fillText('อุบัติเหตุและฉุกเฉิน', 14, 260, 490);
    const t = toTex(c, false);
    return t;
  });
}
function erGuideSignTex() {
  return lib('erGuideSign', () => {
    const [c, g] = canvas2d(320, 240);
    g.fillStyle = '#1d5fa6'; rr(g, 4, 4, 312, 232, 18); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 4; rr(g, 10, 10, 300, 220, 14); g.stroke();
    g.fillStyle = '#ffffff'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = '700 28px "Noto Sans Thai","Sarabun","Tahoma",sans-serif';
    g.fillText('↑ เฉพาะเจ้าหน้าที่', 24, 52, 190);
    g.fillText('→ รับส่งผู้ป่วยฉุกเฉิน', 24, 100, 190);
    g.fillText('→ อาคารจอดรถ', 24, 148, 190);
    g.beginPath(); g.arc(262, 120, 34, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1d5fa6'; g.font = '900 52px "Segoe UI",Arial,sans-serif'; g.textAlign = 'center';
    g.fillText('5', 262, 124);
    return toTex(c, false);
  });
}
function buildAmbulance() {
  const g = new THREE.Group();
  const white = material('#f4f1e6', 0.45, 0.35), glass = material('#26323f', 0.15, 0.9), black = material('#17191c', 0.9);
  const green = material('#2e9e5b', 0.6), red = material('#d1342f', 0.5), sirenBlue = material('#1464d2', 0.18, 0.5);
  box(g, 2.0, 1.25, 1.1, -0.35, 0.95, 0, white);
  box(g, 0.9, 0.85, 1.08, 0.95, 0.75, 0, white);
  box(g, 0.06, 0.4, 0.9, 1.4, 0.95, 0, glass, false);
  [0.555, -0.555].forEach((z) => {
    box(g, 0.6, 0.32, 0.03, 0.95, 1.0, z, glass, false);
    box(g, 2.9, 0.14, 0.03, 0.0, 0.8, z, green, false);
    box(g, 0.5, 0.35, 0.03, -0.9, 1.1, z, red, false);
  });
  box(g, 0.6, 0.1, 0.2, -0.6, 1.62, 0, red, false);
  box(g, 0.28, 0.12, 0.22, -0.18, 1.72, 0, red, false);
  box(g, 0.28, 0.12, 0.22, 0.18, 1.72, 0, sirenBlue, false);
  box(g, 2.9, 0.22, 1.0, 0, 0.42, 0, black);
  [[0.9, 0.5], [0.9, -0.5], [-0.9, 0.5], [-0.9, -0.5]].forEach(([x, z]) => {
    const wh = cyl(g, 0.3, 0.3, 0.2, x, 0.3, z, black, 12, false); wh.rotation.x = Math.PI / 2;
  });
  g.userData.emergency = true;
  g.userData.sirenMaterials = [red, sirenBlue];
  return g;
}
function makeErAnnex(parent, item) {
  const { w: W, d: D } = item;
  const group = new THREE.Group();
  const rand = rng(item.id);
  contactShadow(group, W, D);
  const H = 3.6, R = Math.min(2.9, W * 0.24), E = W / 2, F = D / 2;
  const wall = material('#f6f4ee', 0.86), pink = material('#e4b4a8', 0.8), pinkL = material('#efc9be', 0.8);
  const dark = material('#2a2f35', 0.7), steel = material('#b9c0c7', 0.45, 0.4), white = material('#f0f1ef', 0.6);
  const silver = new THREE.MeshStandardMaterial({ map: acpTex(), color: 0xe4e8ec, roughness: 0.3, metalness: 0.5, envMap: envTex || null, envMapIntensity: 1.0 });
  const silverPlain = material('#d5dade', 0.28, 1.0);
  const gold = material('#c9a24a', 0.32, 1.0);

  // ตัวอาคาร + ขอบล่าง + แผ่นดาดฟ้าชมพูมนโค้ง
  erSlab(group, erShape(W + 0.16, D + 0.16, R + 0.08), 0.3, 0, material('#b8bcc1', 0.9));
  erSlab(group, erShape(W, D, R), H, 0, wall);
  erSlab(group, erShape(W + 0.8, D + 0.8, R + 0.4), 0.5, H, pink);
  const rim = erShape(W + 0.8, D + 0.8, R + 0.4);
  rim.holes.push(erShape(W + 0.8, D + 0.8, R + 0.4, 0.3));
  erSlab(group, rim, 0.55, H + 0.5, pinkL);
  const deckY = H + 0.5;
  const deckMat = texMaterial('roofc|#b5babf', roofTex(), '#b5babf', 0.92);
  erSlab(group, erShape(W + 0.8, D + 0.8, R + 0.4, 0.3), 0.04, deckY, deckMat);

  // แผ่นปูกระเบื้องสีขาวบนดาดฟ้า (เหมือนภาพถ่ายทางอากาศ)
  const pyrX = 2.6, pyrZ = F - 3.4;
  const pads = [];
  for (let x = -E + 0.9; x < E - 0.9; x += 1.05) for (let z = -F + 0.9; z < F - 0.9; z += 1.05) {
    if (x < -E + R && z > F - R) { const dx = x - (-E + R), dz = z - (F - R); if (dx * dx + dz * dz > (R - 0.9) ** 2) continue; }
    if (Math.abs(x - pyrX) < 2.3 && Math.abs(z - pyrZ) < 2.3) continue;
    if (rand() < 0.14) continue;
    pads.push([x, z]);
  }
  const padMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.82, 0.05, 0.82), material('#efede6', 0.92), pads.length);
  const m4 = new THREE.Matrix4();
  pads.forEach(([x, z], i) => { m4.makeTranslation(x, deckY + 0.06, z); padMesh.setMatrixAt(i, m4); });
  padMesh.receiveShadow = true; group.add(padMesh);

  // เครื่องปรับอากาศริมดาดฟ้าด้านหลัง-ซ้าย
  const unit = material('#aeb7c0', 0.7);
  for (let i = 0; i < 3; i++) {
    box(group, 0.9, 0.7, 0.5, -E + 0.9, deckY + 0.38, -F + 1.0 + i * 1.5, unit);
    cyl(group, 0.26, 0.26, 0.04, -E + 0.9, deckY + 0.75, -F + 1.0 + i * 1.5, dark, 12, false);
  }

  // หลังคาปิรามิดสีแดงตรงรอยต่อกับอาคาร 5
  box(group, 3.0, 1.0, 3.0, pyrX, deckY + 0.5, pyrZ, pinkL);
  const pyr = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.3, 4).rotateY(Math.PI / 4), tileMaterial('#c8473a'));
  pyr.position.set(pyrX, deckY + 1.0 + 0.65, pyrZ); pyr.castShadow = true; pyr.receiveShadow = true;
  group.add(pyr);

  // หน้าต่างบานเกล็ดสีเข้ม ผนังด้านซ้าย (ทิศตะวันตก)
  const winMat = new THREE.MeshStandardMaterial({ map: louverWindowTex(), roughness: 0.6, metalness: 0.05 });
  for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
    box(group, 0.06, 0.8, 0.9, -E - 0.01, 1.2 + r * 1.2, -F + 1.5 + c * 1.45, winMat, false);
  }
  // ป้ายสีน้ำเงินบอกทาง + เลข 5 ที่ผนังหน้า
  const guide = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.12), new THREE.MeshBasicMaterial({ map: erGuideSignTex(), toneMapped: false }));
  guide.position.set(-2.4, 2.65, F + 0.03); group.add(guide);

  // ---- ซุ้มทางเข้า ER (ฝั่งติดอาคาร 5) ----
  const pz = F;                                   // ระนาบหน้าผนัง
  const porchD = 1.55;
  // ลานยกพื้น (คราบน้ำ/ตะไคร่แบบในรูป)
  const plinth = texMaterial('plinth|er', concreteTex(), '#e6e3da', 0.96);
  box(group, 5.6, 0.45, porchD + 0.5, 3.3, 0.225, pz + (porchD + 0.5) / 2 - 0.1, plinth);
  for (let k = 0; k < 2; k++) box(group, 1.6, 0.3 - 0.15 * k, 0.3, 2.6, (0.3 - 0.15 * k) / 2, pz + porchD + 0.55 + 0.3 * k, plinth, false);
  // ปริมาตรสีเงิน (มุมหน้า-ซ้ายมน) + ตัวอักษรทอง
  const volX = 2.75, volW = 3.7, volD = porchD + 0.2;
  erSlab(group, erShape(volW, volD, 0.75), 3.2, 3.4, silver, volX, pz + volD / 2 - 0.2);
  const faceText = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 2.32), new THREE.MeshBasicMaterial({ map: erFacadeTextTex(), transparent: true, depthWrite: false, toneMapped: false }));
  faceText.position.set(volX + 0.05, 5.0, pz + porchD + 0.01); group.add(faceText);
  // แผงลายฉลุสีเข้ม
  const latMat = new THREE.MeshStandardMaterial({ map: latticeTex(), roughness: 0.6, metalness: 0.2 });
  box(group, 0.7, 2.9, 0.14, 0.9, deckY + 1.45, pz + 0.55, latMat);
  box(group, 0.55, 3.1, 0.12, volX + volW / 2 - 0.3, 5.05, pz + porchD + 0.02, latMat);
  // ฝ้าและป้าย EMERGENCY & TRAUMA CENTER
  box(group, volW - 0.2, 0.06, porchD, volX, 3.38, pz + porchD / 2, dark, false);
  box(group, volW - 0.1, 0.7, 0.22, volX, 3.05, pz + porchD - 0.02, dark);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(volW - 0.25, 0.6), new THREE.MeshBasicMaterial({ map: erSignTex(), toneMapped: false }));
  sign.position.set(volX, 3.05, pz + porchD + 0.1); group.add(sign);
  // ผนังด้านในซุ้ม + ประตูกระจกเข้าห้องฉุกเฉิน
  box(group, volW - 0.1, 2.95, 0.1, volX, 0.45 + 1.475, pz + 0.05, material('#262c33', 0.6, 0.3), false);
  box(group, 1.6, 2.2, 0.06, volX, 0.45 + 1.1, pz + 0.12, material('#4d6f8c', 0.15, 1.0), false);
  // เสาขาวคู่หน้า / เสากลมสีเงิน / เสาทอง
  [1.35, 4.1].forEach((x) => box(group, 0.5, 2.95, 0.5, x, 0.45 + 1.475, pz + porchD - 0.1, white));
  const pillar = cyl(group, 0.5, 0.5, 6.9, 4.95, 3.45, pz + 0.9, silverPlain, 28);
  box(group, 1.0, 6.9, 1.6, E - 0.5, 3.45, pz + 0.85, gold);
  box(group, 0.12, 6.9, 1.6, E - 1.06, 3.45, pz + 0.85, material('#8a6d28', 0.4, 0.8), false);

  // ปีกแผ่นเงินเอียง (ด้านซ้ายของซุ้ม) + ผนังไม้ระแนง + ลิ่มสีทอง
  const wingShape = new THREE.Shape();
  [[0, deckY], [0, 6.7], [-4.2, 7.5], [-4.2, deckY]].forEach(([x, y], i) => (i ? wingShape.lineTo(x, y) : wingShape.moveTo(x, y)));
  const wing = new THREE.Mesh(new THREE.ExtrudeGeometry(wingShape, { depth: 0.32, bevelEnabled: false }), silver);
  const wingPivot = new THREE.Group();
  wingPivot.position.set(0.55, 0, pz + 0.22); wingPivot.rotation.y = 0.14;
  wing.position.z = -0.16; wing.castShadow = true; wing.receiveShadow = true;
  wingPivot.add(wing); group.add(wingPivot);
  const louver = new THREE.MeshStandardMaterial({ map: woodTex(), roughness: 0.75 });
  louver.map.repeat.set(1, 1);
  box(group, 1.8, 3.4, 0.22, 0.1, 1.7, pz + 0.11, louver);
  box(group, 1.5, 1.9, 0.14, -1.45, 0.95, pz + 0.07, material('#e9edf0', 0.55, 0.3));
  const wedge = new THREE.Shape();
  wedge.moveTo(-2.2, 0); wedge.lineTo(-0.8, 0); wedge.lineTo(-0.8, 3.55); wedge.closePath();
  const wm = new THREE.Mesh(new THREE.ExtrudeGeometry(wedge, { depth: 0.1, bevelEnabled: false }), gold);
  wm.position.set(0, 0, pz + 0.14); wm.castShadow = true; group.add(wm);

  // ทางลาดลายเหลือง-ดำ + ราวกันตก
  const hz = new THREE.MeshStandardMaterial({ map: hazardTex(), roughness: 0.8 });
  const slope = Math.atan2(0.45, 6);
  const ramp = box(group, 6.0, 0.12, 1.7, -2.5, 0.22, pz + 1.05, hz);
  ramp.rotation.z = slope;
  [-5.0, -3.5, -2.0, -0.5].forEach((x) => box(group, 0.07, 0.9, 0.07, x, (x + 5.5) * 0.075 + 0.5, pz + 1.85, steel, false));
  [0.8, 0.45].forEach((hy) => { const rl = box(group, 5.8, 0.05, 0.05, -2.6, hy + 0.3, pz + 1.85, steel, false); rl.rotation.z = slope; });

  // รถพยาบาลจอดใต้ซุ้ม
  const amb = buildAmbulance();
  amb.scale.setScalar(0.85); amb.position.set(2.65, 0.45, pz + 0.8);
  group.add(amb);

  finishBuilding(parent, group, item);
}

/* ---------------------------- อาคาร 5 (ตัวอาคารหลัก) ----------------------------
   อ้างอิงภาพถ่ายจริง: มุมหน้า-ขวา (ทิศตะวันออก) เป็นเสากลมโค้งมนสีขาวขีดร่องแนวนอนพร้อมช่องเกล็ดแนวตั้ง
   ชั้นล่างฝั่งขวามีผนังบานเกล็ดเทา แถบสีชมพูคาดชั้น 2 ชั้นบนเป็นระเบียงเว้าพร้อมหน้าต่างผ้าม่าน
   หลังคาเป็นสังกะสีลูกฟูกลาดเอียง 2 แผง ด้านหน้าฝั่งซ้ายเป็นผนังไม้ระแนง + ครีบขาว */
function b5Shape(w, d, r) {
  // แปลนสี่เหลี่ยมมนเฉพาะมุมหน้า-ขวา (x บวก, z บวก)  shape.y = -z
  const hw = w / 2, hd = d / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hd);
  s.lineTo(hw - r, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + r);
  s.lineTo(hw, hd);
  s.lineTo(-hw, hd);
  s.closePath();
  return s;
}
function b5Win(g, x, y, w, h, curtain) {
  g.fillStyle = '#e8eaec'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
  const gr = g.createLinearGradient(x, y, x + w * 0.6, y + h);
  gr.addColorStop(0, '#7f9db8'); gr.addColorStop(1, '#2f4558');
  g.fillStyle = gr; g.fillRect(x, y, w, h);
  if (curtain) { g.fillStyle = curtain; g.fillRect(x, y, w * 0.42, h); g.fillRect(x + w * 0.62, y, w * 0.38, h); }
  g.fillStyle = 'rgba(235,240,245,.9)'; g.fillRect(x + w / 2 - 1.5, y, 3, h);
  g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x, y, w, 4);
}
function b5LouverWin(g, x, y, w, h) {
  g.fillStyle = '#e8eaec'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
  g.fillStyle = '#23292f'; g.fillRect(x, y, w, h);
  for (let yy = y + 5; yy < y + h - 2; yy += 7) { g.fillStyle = 'rgba(150,160,172,.5)'; g.fillRect(x, yy, w, 2); }
}
function b5FrontTex(wU, hU) {
  return lib('b5front', () => {
    const PX = 60, W = Math.round(wU * PX), H = Math.round(hU * PX);
    const [c, g] = canvas2d(W, H), rand = rng('b5front');
    const Y = (u) => H - u * PX, X = (u) => u * PX;
    g.fillStyle = '#f3f1ec'; g.fillRect(0, 0, W, H);
    speckle(g, W, H, Math.round(W * H / 300), rand, ['rgba(0,0,0,.035)', 'rgba(255,255,255,.07)'], 1, 3);
    const gh = 3.4, pb = 0.9, fl = (hU - gh - pb) / 4;
    // ชั้นล่าง: ผนังไม้ระแนง
    g.fillStyle = '#2f2418'; g.fillRect(X(2.2), Y(gh), X(5.2), gh * PX);
    for (let x = 2.2; x < 7.4; x += 0.28) {
      const gr = g.createLinearGradient(X(x), 0, X(x + 0.22), 0);
      gr.addColorStop(0, '#9a6e3a'); gr.addColorStop(0.5, '#c79858'); gr.addColorStop(1, '#8a5f31');
      g.fillStyle = gr; g.fillRect(X(x) + 1, Y(gh), X(0.22), gh * PX);
    }
    // ครีบขาวแนวตั้ง
    g.fillStyle = '#35363a'; g.fillRect(X(7.4), Y(gh), X(2.2), gh * PX);
    for (let x = 7.5; x < 9.5; x += 0.42) { g.fillStyle = '#f4f4f2'; g.fillRect(X(x), Y(gh), X(0.24), gh * PX); }
    // หน้าต่างชั้นล่างฝั่งขวา
    for (let x = 9.9; x + 1.4 < wU; x += 1.75) b5Win(g, X(x), Y(2.7), X(1.4), 1.5 * PX, 'rgba(235,228,240,.8)');
    // แถบสีชมพูคาดชั้น 2
    g.fillStyle = '#e9c1b2'; g.fillRect(0, Y(gh + pb), W, pb * PX);
    g.fillStyle = 'rgba(0,0,0,.13)'; g.fillRect(0, Y(gh + pb), W, 6);
    // ชั้น 2–5
    for (let i = 0; i < 4; i++) {
      const y0 = gh + pb + i * fl, y1 = y0 + fl;
      g.fillStyle = '#ddd7ce'; g.fillRect(X(2.3), Y(y1), X(4.9), fl * PX * 0.98);           // ระเบียงเว้า
      g.fillStyle = '#3a3f46'; g.fillRect(X(2.3), Y(y1), X(4.9), 0.55 * PX);              // เงาใต้พื้นระเบียง
      for (let x = 2.45; x < 7.0; x += 1.5) b5LouverWin(g, X(x), Y(y0 + fl * 0.62), X(1.3), fl * 0.42 * PX);
      for (let x = 7.7; x + 1.2 < wU; x += 1.9) b5Win(g, X(x), Y(y1 - 0.45), X(1.2), (fl - 0.85) * PX, ['rgba(244,236,222,.85)', 'rgba(240,215,222,.8)'][(i + Math.floor(x)) % 2]);
      g.fillStyle = '#e1d9cd'; g.fillRect(0, Y(y0) - 5, W, 8);                               // แนวพื้นชั้น
      g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(0, Y(y0) + 3, W, 3);
      // หอซ้าย: หน้าต่างเกล็ด + แถบสีส้มอิฐสลับชั้น
      b5LouverWin(g, X(0.55), Y(y0 + fl * 0.62), X(1.2), fl * 0.36 * PX);
      if (i % 2 === 0) { g.fillStyle = '#c4763f'; g.fillRect(0, Y(y1 - 0.2), X(2.2), fl * 0.42 * PX); }
    }
    // ป้ายชื่ออาคารที่หอซ้าย
    g.fillStyle = '#4a3b2a'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = '700 22px "Noto Sans Thai","Sarabun","Tahoma",sans-serif';
    g.fillText('อาคาร', X(0.5), Y(hU - 1.0), 130);
    g.fillText('พระเทพวิสุทธญาณ', X(0.2), Y(hU - 1.5), 200);
    for (let i = 0; i < Math.max(8, W / 70); i++) {                                        // คราบน้ำฝน
      const x = rand() * W, w = 3 + rand() * 7, len = H * (0.1 + rand() * 0.3);
      const gr = g.createLinearGradient(0, 0, 0, len); gr.addColorStop(0, 'rgba(70,55,40,.15)'); gr.addColorStop(1, 'rgba(70,55,40,0)');
      g.fillStyle = gr; g.fillRect(x, 0, w, len);
    }
    const sh = g.createLinearGradient(0, H - 70, 0, H); sh.addColorStop(0, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(60,50,40,.22)');
    g.fillStyle = sh; g.fillRect(0, H - 70, W, 70);
    return toTex(c, false);
  });
}
function b5EastTex(dU, hU) {
  return lib('b5east', () => {
    const PX = 60, W = Math.round(dU * PX), H = Math.round(hU * PX);
    const [c, g] = canvas2d(W, H), rand = rng('b5east');
    const Y = (u) => H - u * PX, X = (u) => u * PX;
    g.fillStyle = '#f3f1ec'; g.fillRect(0, 0, W, H);
    speckle(g, W, H, Math.round(W * H / 300), rand, ['rgba(0,0,0,.035)', 'rgba(255,255,255,.07)'], 1, 3);
    const gh = 3.4, pb = 0.9, fl = (hU - gh - pb) / 4;
    // ซ้าย (ใกล้เสากลม): ผนังขาว + หน้าต่าง + ป้ายเลข 5
    b5Win(g, X(0.7), Y(2.7), X(1.5), 1.5 * PX, 'rgba(235,228,240,.8)');
    b5Win(g, X(2.6), Y(2.7), X(1.5), 1.5 * PX, 'rgba(235,228,240,.8)');
    g.fillStyle = '#1d6fb8'; g.fillRect(X(0.12), Y(2.5), X(0.34), 0.7 * PX);
    g.fillStyle = '#fff'; g.font = '800 26px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('5', X(0.29), Y(2.15));
    // ขวา: ผนังบานเกล็ดเทาแนวนอน
    const lx = 4.9, lw = dU - lx - 0.2, ly1 = gh + pb * 0.9;
    g.fillStyle = '#6f757b'; g.fillRect(X(lx), Y(ly1), X(lw), (ly1 - 0.35) * PX);
    for (let y = 0.4; y < ly1; y += 0.13) { g.fillStyle = 'rgba(226,230,234,.85)'; g.fillRect(X(lx), Y(y + 0.08), X(lw), 0.07 * PX); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(X(lx), Y(y), X(lw), 0.025 * PX); }
    // แถบสีชมพู (เฉพาะส่วนซ้ายที่ไม่มีบานเกล็ด)
    g.fillStyle = '#e9c1b2'; g.fillRect(0, Y(gh + pb), X(lx), pb * PX);
    g.fillStyle = 'rgba(0,0,0,.13)'; g.fillRect(0, Y(gh + pb), W, 6);
    for (let i = 0; i < 4; i++) {
      const y0 = gh + pb + i * fl, y1 = y0 + fl;
      g.fillStyle = '#ddd7ce'; g.fillRect(X(lx + 0.5), Y(y1), X(dU - lx - 0.7), fl * PX * 0.98);
      g.fillStyle = '#3a3f46'; g.fillRect(X(lx + 0.5), Y(y1), X(dU - lx - 0.7), 0.55 * PX);
      for (let x = lx + 0.7; x + 1.3 < dU - 0.3; x += 1.6) b5LouverWin(g, X(x), Y(y0 + fl * 0.62), X(1.3), fl * 0.42 * PX);
      for (let x = 0.7; x + 1.3 < lx - 0.2; x += 1.6) b5Win(g, X(x), Y(y1 - 0.45), X(1.3), (fl - 0.85) * PX, ['rgba(244,236,222,.85)', 'rgba(240,215,222,.8)'][(i + Math.floor(x)) % 2]);
      g.fillStyle = '#e1d9cd'; g.fillRect(0, Y(y0) - 5, W, 8);
      g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(0, Y(y0) + 3, W, 3);
    }
    g.fillStyle = '#b5703f'; g.fillRect(X(lx - 0.35), 0, X(0.3), H);                       // เสาสีน้ำตาลส้มแนวตั้ง
    const sh = g.createLinearGradient(0, H - 70, 0, H); sh.addColorStop(0, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(60,50,40,.22)');
    g.fillStyle = sh; g.fillRect(0, H - 70, W, 70);
    return toTex(c, false);
  });
}
function b5DrumTex(arcU, hU) {
  return lib('b5drum', () => {
    const PX = 60, W = Math.round(arcU * PX), H = Math.round(hU * PX);
    const [c, g] = canvas2d(W, H), rand = rng('b5drum');
    g.fillStyle = '#f4f2ee'; g.fillRect(0, 0, W, H);
    speckle(g, W, H, Math.round(W * H / 280), rand, ['rgba(0,0,0,.04)', 'rgba(255,255,255,.08)'], 1, 3);
    for (let y = 0; y < H; y += 0.5 * PX) {                                                // ร่องแนวนอน
      g.fillStyle = 'rgba(60,55,50,.2)'; g.fillRect(0, y, W, 2.5);
      g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(0, y + 3, W, 1.5);
    }
    g.fillStyle = '#e9c1b2'; g.fillRect(0, H - 4.3 * PX, W, 0.9 * PX);                     // แถบชมพูต่อเนื่อง
    g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, H - 4.3 * PX, W, 5);
    // ช่องเกล็ดแนวตั้งเป็นกลุ่ม (ชั้นบน)
    const groups = [[0.12, 5.1, 5], [0.3, 6.4, 5], [0.5, 7.7, 6], [0.72, 9.0, 5], [0.88, 10.2, 4]];
    groups.forEach(([u, yb, n]) => { for (let i = 0; i < n; i++) { g.fillStyle = '#4a5560'; g.fillRect(u * W + i * 12, H - (yb + 1.5) * PX, 5, 1.5 * PX); } });
    // หน้าต่างบานเกล็ดแนวนอนชั้นล่าง
    b5LouverWin(g, W * 0.55, H - 2.7 * PX, 90, 70);
    g.fillStyle = 'rgba(70,55,40,.2)'; g.fillRect(0, 0, W, 16);                           // คราบด้านบนเสา
    const sh = g.createLinearGradient(0, H - 90, 0, H); sh.addColorStop(0, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(60,50,40,.28)');
    g.fillStyle = sh; g.fillRect(0, H - 90, W, 90);
    return toTex(c, false);
  });
}
function corrugatedTex() {
  return lib('corrugated', () => {
    const [c, g] = canvas2d(128, 128);
    for (let i = 0; i < 4; i++) {
      const gr = g.createLinearGradient(i * 32, 0, i * 32 + 32, 0);
      gr.addColorStop(0, '#e0e2e4'); gr.addColorStop(0.5, '#b8bcc0'); gr.addColorStop(1, '#9fa4a9');
      g.fillStyle = gr; g.fillRect(i * 32, 0, 32, 128);
    }
    speckle(g, 128, 128, 500, rng('corr'), ['rgba(60,70,60,.12)', 'rgba(255,255,255,.12)'], 1, 2);
    return toTex(c);
  });
}
function makeBuilding5(parent, item) {
  const { w: W, d: D, h: H } = item;
  const group = new THREE.Group();
  contactShadow(group, W, D);
  const E = W / 2, F = D / 2, R = 2.7;
  const wall = new THREE.MeshStandardMaterial({ color: '#f1efe9', roughness: 0.85 });
  const roofMat = texMaterial('roofc|#b3b8bd', roofTex(), '#b3b8bd', 0.92);
  // ตัวอาคาร: มุมหน้า-ขวามนโค้ง  (caps = ดาดฟ้า, sides = ผนัง)
  erSlab(group, b5Shape(W, D, R), 0.25, 0, material('#9aa3ac', 0.9)).scale.set(1.012, 1, 1.012);
  const geo = new THREE.ExtrudeGeometry(b5Shape(W, D, R), { depth: H, bevelEnabled: false, curveSegments: 16 });
  geo.rotateX(-Math.PI / 2);
  const body = new THREE.Mesh(geo, [roofMat, wall]);
  body.castShadow = true; body.receiveShadow = true; group.add(body);
  // ผนังหน้า (ตรง) และผนังด้านตะวันออก (ตรง) พร้อมลวดลายจริง
  const frontW = W - R, eastD = D - R;
  const front = new THREE.Mesh(new THREE.PlaneGeometry(frontW, H), new THREE.MeshStandardMaterial({ map: b5FrontTex(frontW, H), roughness: 0.8 }));
  front.position.set(-E + frontW / 2, H / 2, F + 0.02); group.add(front);
  const east = new THREE.Mesh(new THREE.PlaneGeometry(eastD, H), new THREE.MeshStandardMaterial({ map: b5EastTex(eastD, H), roughness: 0.8 }));
  east.rotation.y = Math.PI / 2; east.position.set(E + 0.02, H / 2, -F + eastD / 2); group.add(east);
  // เสากลมโค้งมุมหน้า-ขวา
  const arc = (R * Math.PI) / 2;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.03, R + 0.03, H, 36, 1, true, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ map: b5DrumTex(arc, H), roughness: 0.8 }));
  drum.position.set(E - R, H / 2, F - R); drum.castShadow = true; group.add(drum);
  // ผนังหลัง/ซ้าย ใช้ลายผนังทั่วไป
  const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), facadeMat(W, H, item.st));
  back.rotation.y = Math.PI; back.position.set(0, H / 2, -F - 0.02); group.add(back);
  const west = new THREE.Mesh(new THREE.PlaneGeometry(D, H), facadeMat(D, H, item.st));
  west.rotation.y = -Math.PI / 2; west.position.set(-E - 0.02, H / 2, 0); group.add(west);
  // แนวชายคาคอนกรีตคาดชั้น (เกิดเงาบนผนัง)
  const cornice = material('#e0d8cd', 0.8);
  [3.4, 4.3, 6.73, 9.16, 11.59, H - 0.1].forEach((y) => {
    box(group, frontW, 0.16, 0.34, -E + frontW / 2, y, F + 0.17, cornice, false);
    box(group, 0.34, 0.16, eastD, E + 0.17, y, -F + eastD / 2, cornice, false);
  });
  // หลังคาสังกะสีลูกฟูกลาดเอียง 2 แผง (เหมือนภาพมุมสูง)
  const corr = new THREE.MeshStandardMaterial({ map: corrugatedTex(), roughness: 0.6, metalness: 0.2 });
  corr.map.repeat.set(1, 1);
  [-3.2, 3.2].forEach((zz) => {
    const roof = new THREE.Mesh(gableGeometry(W - 1.6, 5.2, 1.0, true, 0.15), corr);
    roof.position.set(0.4, H, zz); roof.castShadow = true; roof.receiveShadow = true; group.add(roof);
  });
  box(group, W - 1.4, 0.4, 0.5, 0.4, H + 0.2, 0, material('#c9ccd0', 0.6), false);         // รางน้ำกลาง
  // เครื่องปรับอากาศบนหลังคาหอซ้าย + ถังน้ำ
  const unit = material('#3a4350', 0.6);
  for (let i = 0; i < 4; i++) box(group, 0.9, 0.7, 0.7, -E + 1.0 + (i % 2) * 1.0, H + 0.35, -1.6 + Math.floor(i / 2) * 1.0, unit);
  cyl(group, 0.5, 0.5, 0.9, -E + 1.2, H + 0.45, 3.0, material('#d3d9df', 0.45, 0.4), 14);

  finishBuilding(parent, group, item);
}

/* ---------------------------- อาคาร 1 (อาคารหลักผู้ป่วยนอก–อุบัติเหตุ หลังเก่า) ----------------------------
   อ้างอิงจากภาพถ่ายจริง 5 ภาพ + ภาพมุมสูง:
   - หอคอยสีแดงอิฐ มีป้าย "โรงพยาบาลวารินชำราบ" + โคมสปอตไลต์บนยอด อยู่เหนือบันไดใหญ่
   - บันไดคอนกรีตกว้างขึ้นสู่ชั้นพอร์ติโคใต้ระเบียงหนา มีเสาสี่เหลี่ยมสีขาว 4 ต้น ราวสแตนเลส/ทองเหลือง กำแพงอิฐข้างบันไดมีไม้พุ่มตัดแต่ง
   - ชั้นล่างซ้ายบันไดเป็นที่จอดรับส่งผู้ป่วยใต้พอร์ติโคมืด (ที่นั่งสีน้ำเงิน ประตูเหล็กกั้น) ผนังอิฐ
   - ขอบระเบียงขาวหนา → แถบหน้าต่างกระจกเขียวอมฟ้า + เครื่องปรับอากาศ → ชายคาสีแดง (หลังคาส้มแดงเหนือพอร์ติโค)
   - ผนังอิฐหินแตกลายมุมหน้าซ้าย/ขวา เป็นกระโจมหกเหลี่ยม คาดแถบสีแดงบน-ล่าง มีเสาอิฐตั้งรับ
   - ทางลาดคอนกรีตราวสแตนเลสด้านหน้าซ้าย/ขวาขึ้นสู่ชั้นพอร์ติโค ใต้ทางลาดเป็นกำแพงอิฐเข้ม
   - ด้านข้าง: ผนังขาว ช่องแสงแนวตั้งสีดำ เครื่องปรับอากาศ แถบบานเกล็ดเทาชั้น 3 ขอบแดง
   - ดาดฟ้าส่วนหลัง: ทาสีฟ้าอ่อน/ขาว ขอบแดง ชั้น 4 มีกันสาดไม้สีน้ำตาล */
const B1C = { red: '#c4493a', redD: '#a63a2f', redL: '#d8664d', brick: '#84483a', wall: '#f2f0eb', glass: '#5fa9a6', steel: '#cfd5da', wood: '#6b3f27' };

function b1Tex(key, wU, hU, draw, px = 52) {
  const k = `b1|${key}|${wU.toFixed(2)}|${hU.toFixed(2)}`;
  return lib(k, () => {
    const W = Math.max(48, Math.min(1536, Math.round(wU * px))), H = Math.max(48, Math.min(1536, Math.round(hU * px)));
    const [c, g] = canvas2d(W, H);
    const sx = W / wU, sy = H / hU;
    draw(g, { W, H, sx, sy, X: (u) => u * sx, Y: (u) => H - u * sy, rand: rng(k) });
    return toTex(c, false);
  });
}
function b1Mat(tex, rough = 0.84) {
  const key = `b1m|${tex.uuid}|${rough}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: 0.02 }));
  return matCache.get(key);
}
function b1Stain(g, k, alpha = 0.14) {
  for (let i = 0; i < Math.max(6, k.W / 55); i++) {
    const x = k.rand() * k.W, w = 3 + k.rand() * 9, len = k.H * (0.12 + k.rand() * 0.35);
    const gr = g.createLinearGradient(0, 0, 0, len);
    gr.addColorStop(0, `rgba(70,55,40,${alpha})`); gr.addColorStop(1, 'rgba(70,55,40,0)');
    g.fillStyle = gr; g.fillRect(x, 0, w, len);
  }
}
function b1ShadeTop(g, k, hU, a = 0.3) {
  const gr = g.createLinearGradient(0, 0, 0, k.sy * hU);
  gr.addColorStop(0, `rgba(0,0,0,${a})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, k.W, k.sy * hU);
}
function b1Win(g, x, y, w, h, glass = '#5fa9a6') {
  g.fillStyle = '#eceae5'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
  const gr = g.createLinearGradient(x, y, x + w * 0.7, y + h);
  gr.addColorStop(0, shade(glass, 0.35)); gr.addColorStop(0.55, glass); gr.addColorStop(1, shade(glass, -0.35));
  g.fillStyle = gr; g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(255,255,255,.25)';
  g.beginPath(); g.moveTo(x, y + h * 0.6); g.lineTo(x + w * 0.5, y); g.lineTo(x + w * 0.75, y); g.lineTo(x, y + h * 0.95); g.fill();
  g.fillStyle = '#eceae5';
  const n = Math.max(1, Math.round(w / 38));
  for (let i = 1; i <= n; i++) g.fillRect(x + (w * i) / (n + 1) - 1.5, y, 3, h);
  g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x, y, w, 4);
}
function b1AC(g, x, y, w, h) {
  g.fillStyle = '#e9ebed'; g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x, y + h - 3, w, 3);
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  g.fillStyle = '#c9cdd1'; g.beginPath(); g.arc(x + w * 0.35, y + h * 0.5, Math.min(w, h) * 0.3, 0, 7); g.fill();
  g.fillStyle = '#c73a2e'; g.fillRect(x + w * 0.7, y + 3, Math.max(3, w * 0.16), 4);
}
function b1WhiteTex() {
  return lib('b1white', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('b1white');
    g.fillStyle = '#f2f0eb'; g.fillRect(0, 0, 256, 256);
    speckle(g, 256, 256, 2200, rand, ['rgba(0,0,0,.05)', 'rgba(255,255,255,.18)', 'rgba(120,100,80,.05)'], 1, 3);
    for (let i = 0; i < 10; i++) {
      const x = rand() * 256, w = 4 + rand() * 10, gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, 'rgba(80,65,50,.10)'); gr.addColorStop(1, 'rgba(80,65,50,0)');
      g.fillStyle = gr; g.fillRect(x, 0, w, 256);
    }
    return toTex(c);
  });
}
function b1BrickTex() {
  return lib('b1brick', () => {
    const [c, g] = canvas2d(256, 256), rand = rng('b1brick');
    g.fillStyle = '#5a3126'; g.fillRect(0, 0, 256, 256);
    const cols = ['#8a4a3b', '#7c4132', '#96523f', '#703a2d', '#84483a', '#a05a45'];
    for (let y = 0; y < 256; y += 16) {
      let x = -rand() * 40;
      while (x < 256) {
        const w = 28 + rand() * 54;
        g.fillStyle = cols[Math.floor(rand() * cols.length)]; g.fillRect(x + 1.5, y + 1.5, w - 3, 13);
        g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(x + 1.5, y + 1.5, w - 3, 2);
        x += w;
      }
    }
    speckle(g, 256, 256, 900, rand, ['rgba(0,0,0,.12)', 'rgba(255,255,255,.06)'], 1, 2);
    return toTex(c);
  });
}
// สำเนาสำหรับ ExtrudeGeometry (UV เป็นเมตร) — 1 ภาพ = 2.4 ม.
function b1BrickUTex() {
  return lib('b1brickU', () => {
    const t = b1BrickTex().clone();
    t.needsUpdate = true; t.repeat.set(1 / 2.4, 1 / 2.4);
    return t;
  });
}
function b1ParapetTex(wU, hU) {
  return b1Tex('parapet', wU, hU, (g, k) => {
    g.fillStyle = '#eeece6'; g.fillRect(0, 0, k.W, k.H);
    speckle(g, k.W, k.H, Math.round(k.W * k.H / 260), k.rand, ['rgba(0,0,0,.05)', 'rgba(255,255,255,.1)', 'rgba(100,90,70,.06)'], 1, 3);
    b1Stain(g, k, 0.24);
    g.strokeStyle = 'rgba(60,50,40,.35)'; g.lineWidth = 1.2;
    for (let i = 0; i < k.W / 90; i++) {
      let x = k.rand() * k.W, y = k.rand() * k.H * 0.5;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 4; j++) { x += (k.rand() - 0.5) * 10; y += 5 + k.rand() * 10; g.lineTo(x, y); }
      g.stroke();
    }
    const sh = g.createLinearGradient(0, k.H - 30, 0, k.H); sh.addColorStop(0, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(60,50,40,.28)');
    g.fillStyle = sh; g.fillRect(0, k.H - 30, k.W, 30);
  });
}
function b1BandTex(wU, hU) {              // แถบหน้าต่างกระจกเขียวอมฟ้าชั้น 3 + แอร์
  return b1Tex('band', wU, hU, (g, k) => {
    g.fillStyle = '#f1efea'; g.fillRect(0, 0, k.W, k.H);
    speckle(g, k.W, k.H, Math.round(k.W * k.H / 260), k.rand, ['rgba(0,0,0,.04)', 'rgba(255,255,255,.08)'], 1, 3);
    for (let x = 0.5, i = 0; x + 1.2 < wU - 0.3; x += 1.6, i++) {
      b1Win(g, k.X(x), k.Y(2.05), 1.15 * k.sx, 0.8 * k.sy, '#58a6a3');
      if (k.rand() < 0.6) b1AC(g, k.X(x + 0.15), k.Y(2.55), 0.8 * k.sx, 0.38 * k.sy);
    }
    b1Stain(g, k, 0.16); b1ShadeTop(g, k, 0.9, 0.35);
  });
}
function b1WingTex(wU, hU, key) {         // ผนังปีกซ้าย/ขวาชั้น 2 (ใต้ระเบียง)
  return b1Tex('wing' + key, wU, hU, (g, k) => {
    g.fillStyle = '#f1efea'; g.fillRect(0, 0, k.W, k.H);
    speckle(g, k.W, k.H, Math.round(k.W * k.H / 260), k.rand, ['rgba(0,0,0,.04)', 'rgba(255,255,255,.08)'], 1, 3);
    for (let x = 0.4; x + 1.2 < wU - 0.2; x += 1.8) {
      b1Win(g, k.X(x), k.Y(2.05), 1.2 * k.sx, 1.0 * k.sy, '#5d9fb0');
      if (k.rand() < 0.45) b1AC(g, k.X(x + 0.2), k.Y(0.95), 0.8 * k.sx, 0.42 * k.sy);
    }
    b1Stain(g, k, 0.18); b1ShadeTop(g, k, 1.1, 0.45);
  });
}
function b1LobbyTex(wU, hU) {             // กระจกทางเข้าล็อบบี้ใต้พอร์ติโค
  return b1Tex('lobby', wU, hU, (g, k) => {
    g.fillStyle = '#e9e7e2'; g.fillRect(0, 0, k.W, k.H);
    const n = Math.max(4, Math.round(wU / 1.5)), pw = k.W / n;
    for (let i = 0; i < n; i++) {
      const x = i * pw + 3, y = k.Y(hU - 0.45), w = pw - 6, h = k.sy * (hU - 0.45 - 0.35);
      const gr = g.createLinearGradient(x, y, x + w, y + h);
      gr.addColorStop(0, '#3f89a8'); gr.addColorStop(0.5, '#1f566e'); gr.addColorStop(1, '#12394b');
      g.fillStyle = gr; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.moveTo(x, y + h * 0.7); g.lineTo(x + w * 0.6, y); g.lineTo(x + w * 0.85, y); g.lineTo(x, y + h); g.fill();
      g.fillStyle = 'rgba(255,240,200,.55)'; g.fillRect(x + w * 0.3, y + 6, w * 0.4, 3);        // ไฟเพดาน
    }
    g.fillStyle = '#d9d7d2'; g.fillRect(0, k.Y(0.35), k.W, 0.35 * k.sy);
    b1ShadeTop(g, k, 0.9, 0.4);
  });
}
function b1DropoffTex(wU, hU) {           // ใต้พอร์ติโค (จุดรับส่งผู้ป่วยชั้นล่าง)
  return b1Tex('dropoff', wU, hU, (g, k) => {
    const gr = g.createLinearGradient(0, 0, 0, k.H); gr.addColorStop(0, '#201d1a'); gr.addColorStop(1, '#4a443e');
    g.fillStyle = gr; g.fillRect(0, 0, k.W, k.H);
    g.fillStyle = '#6e6a66'; g.fillRect(0, k.Y(0.35), k.W, 0.35 * k.sy);
    for (let i = 0; i < 4; i++) {                                                           // เก้าอี้สีน้ำเงิน
      const x = k.X(0.5 + i * 0.75);
      g.fillStyle = '#2b6fc2'; g.fillRect(x, k.Y(0.85), 0.5 * k.sx, 0.4 * k.sy);
      g.fillStyle = '#1d4f8f'; g.fillRect(x, k.Y(0.45), 0.5 * k.sx, 0.1 * k.sy);
    }
    g.fillStyle = 'rgba(210,215,220,.9)';                                                   // ประตูเหล็กกั้น
    g.fillRect(0, k.Y(1.15), k.W, 4); g.fillRect(0, k.Y(0.45), k.W, 4);
    for (let x = 0; x < k.W; x += 14) g.fillRect(x, k.Y(1.15), 3, 0.7 * k.sy);
    g.fillStyle = 'rgba(255,240,200,.7)'; for (let i = 0; i < 4; i++) g.fillRect(k.X(0.4 + i * 0.9), 6, 0.5 * k.sx, 4);
  });
}
function b1UFrontTex(wU, hU) {            // ผนังหน้าชั้น 4 (ด้านหลังหลังคาพอร์ติโค): หน้าต่าง + กันสาดไม้
  return b1Tex('ufront', wU, hU, (g, k) => {
    g.fillStyle = '#f1efea'; g.fillRect(0, 0, k.W, k.H);
    speckle(g, k.W, k.H, Math.round(k.W * k.H / 260), k.rand, ['rgba(0,0,0,.04)', 'rgba(255,255,255,.08)'], 1, 3);
    for (let x = 0.5; x + 1.25 < wU - 0.3; x += 1.75) {
      const px = k.X(x), w = 1.25 * k.sx;
      b1Win(g, px, k.Y(1.85), w, 0.95 * k.sy, '#6fa4bd');
      g.fillStyle = B1C.wood;
      g.beginPath(); g.moveTo(px - 4, k.Y(1.9)); g.lineTo(px + w + 4, k.Y(1.9)); g.lineTo(px + w + 10, k.Y(2.45)); g.lineTo(px - 10, k.Y(2.45)); g.fill();
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(px - 4, k.Y(1.9), w + 8, 3);
    }
    b1Stain(g, k, 0.16);
  });
}
function b1SideM(dU, hU, flip) {          // ผนังข้าง ชั้น 1–3 (s = ระยะจากด้านหน้า)
  return b1Tex(flip ? 'sideML' : 'sideMR', dU, hU, (g, k) => {
    const { W, H, sx, sy, X, Y, rand } = k, fl = hU / 3;
    const R = (s0, w) => (flip ? W - (s0 + w) * sx : s0 * sx);
    g.fillStyle = '#f2f0eb'; g.fillRect(0, 0, W, H);
    speckle(g, W, H, Math.round(W * H / 260), rand, ['rgba(0,0,0,.035)', 'rgba(255,255,255,.07)'], 1, 3);
    for (let s = 1.9; s + 1.0 < dU - 0.3; s += 1.9) {                                       // ชั้น 1
      b1Win(g, R(s, 1.0), Y(2.1), 1.0 * sx, 1.0 * sy, '#6fa9b8');
      if (rand() < 0.4) b1AC(g, R(s + 0.1, 0.8), Y(0.95), 0.8 * sx, 0.45 * sy);
    }
    g.fillStyle = B1C.red; g.fillRect(0, Y(fl + 0.12), W, 0.24 * sy);                      // แถบแดงคาดชั้น
    for (let i = 0; i < 6; i++) {                                                           // ช่องแสงแนวตั้งสีดำ (ชั้น 2)
      g.fillStyle = '#1b1c1e'; g.fillRect(R(1.7 + i * 0.42, 0.17), Y(fl + 2.25), 0.17 * sx, 1.7 * sy);
      g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(R(1.7 + i * 0.42, 0.17) + (flip ? 0 : 0.17 * sx - 1), Y(fl + 2.25), 1, 1.7 * sy);
    }
    for (let s = 4.0; s + 1.0 < dU - 0.3; s += 1.8) {
      b1Win(g, R(s, 1.0), Y(fl + 1.95), 1.0 * sx, 1.0 * sy, '#6fa9b8');
      b1AC(g, R(s + 0.1, 0.8), Y(fl + 0.8), 0.8 * sx, 0.42 * sy);
    }
    g.fillStyle = B1C.red; g.fillRect(0, Y(2 * fl + 0.1), W, 0.2 * sy);
    const lx = R(1.3, dU - 1.3), lw = (dU - 1.3) * sx, ly = Y(2 * fl + 2.2);              // ชั้น 3: แถบบานเกล็ดเทา
    g.fillStyle = '#58595c'; g.fillRect(lx, ly, lw, 1.1 * sy);
    for (let y = 0; y < 1.1; y += 0.09) { g.fillStyle = 'rgba(205,208,212,.75)'; g.fillRect(lx, ly + y * sy, lw, 0.035 * sy); }
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(lx, Y(2 * fl + 1.0), lw, 0.08 * sy);
    b1Stain(g, k, 0.16);
    const sh = g.createLinearGradient(0, H - 60, 0, H); sh.addColorStop(0, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(60,50,40,.2)');
    g.fillStyle = sh; g.fillRect(0, H - 60, W, 60);
  });
}
function b1SideU(dU, hU, flip) {          // ผนังข้าง ชั้น 4
  return b1Tex(flip ? 'sideUL' : 'sideUR', dU, hU, (g, k) => {
    const { W, sx, sy, Y, rand } = k;
    const R = (s0, w) => (flip ? W - (s0 + w) * sx : s0 * sx);
    g.fillStyle = '#f1efea'; g.fillRect(0, 0, W, k.H);
    speckle(g, W, k.H, Math.round(W * k.H / 260), rand, ['rgba(0,0,0,.04)', 'rgba(255,255,255,.08)'], 1, 3);
    for (let s = 0.5; s + 1.2 < dU - 0.2; s += 1.7) {
      const x = R(s, 1.2), w = 1.2 * sx;
      b1Win(g, x, Y(1.85), w, 0.95 * sy, '#6fa4bd');
      g.fillStyle = B1C.wood;
      g.beginPath(); g.moveTo(x - 4, Y(1.9)); g.lineTo(x + w + 4, Y(1.9)); g.lineTo(x + w + 9, Y(2.4)); g.lineTo(x - 9, Y(2.4)); g.fill();
      if (rand() < 0.35) b1AC(g, x + w * 0.1, Y(0.75), w * 0.7, 0.4 * sy);
    }
    b1Stain(g, k, 0.16);
  });
}
function b1TowerFront(wU, hU) {           // หอคอยสีแดง + ป้ายชื่อโรงพยาบาล + หน้าต่างขาว
  return b1Tex('towerF', wU, hU, (g, k) => {
    const gr = g.createLinearGradient(0, 0, 0, k.H); gr.addColorStop(0, '#cf5640'); gr.addColorStop(1, '#bb4533');
    g.fillStyle = gr; g.fillRect(0, 0, k.W, k.H);
    speckle(g, k.W, k.H, Math.round(k.W * k.H / 260), k.rand, ['rgba(0,0,0,.05)', 'rgba(255,255,255,.06)'], 1, 3);
    g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(0, 0, 0.1 * k.sx, k.H); g.fillRect(k.W - 0.1 * k.sx, 0, 0.1 * k.sx, k.H);
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, k.Y(hU - 0.15), k.W, 0.15 * k.sy);
    g.save();
    g.fillStyle = '#e4e7ea'; g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 3; g.shadowOffsetY = 1.5;
    g.font = `700 ${Math.round(0.4 * k.sy)}px "Noto Sans Thai","Sarabun","Tahoma",sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('โรงพยาบาลวารินชำราบ', k.W / 2, k.Y(hU - 0.65), k.W * 0.9);
    g.restore();
    const wx = k.X(wU * 0.57), ww = wU * 0.36 * k.sx;                                     // หน้าต่างขาวซ้อน 2 ช่อง
    [[4.05, 2.0], [1.75, 1.0]].forEach(([top, h]) => {
      g.fillStyle = '#f2f2f0'; g.fillRect(wx - 5, k.Y(top) - 5, ww + 10, h * k.sy + 10);
      const gg = g.createLinearGradient(wx, k.Y(top), wx + ww, k.Y(top) + h * k.sy);
      gg.addColorStop(0, '#9db8c8'); gg.addColorStop(1, '#5d7d92'); g.fillStyle = gg; g.fillRect(wx, k.Y(top), ww, h * k.sy);
      g.fillStyle = '#f2f2f0'; g.fillRect(wx + ww / 2 - 2, k.Y(top), 4, h * k.sy);
      for (let y = 1; y < Math.round(h / 0.5); y++) g.fillRect(wx, k.Y(top) + y * 0.5 * k.sy, ww, 3);
    });
    b1Stain(g, k, 0.12);
  }, 90);
}
function b1TowerSide(dU, hU, flip) {
  return b1Tex(flip ? 'towerSL' : 'towerSR', dU, hU, (g, k) => {
    g.fillStyle = '#c24c39'; g.fillRect(0, 0, k.W, k.H);
    speckle(g, k.W, k.H, Math.round(k.W * k.H / 260), k.rand, ['rgba(0,0,0,.05)', 'rgba(255,255,255,.05)'], 1, 3);
    const x = flip ? k.W - (0.35 + 0.5) * k.sx : 0.35 * k.sx;
    g.fillStyle = '#f2f2f0'; g.fillRect(x - 4, k.Y(4.4) - 4, 0.5 * k.sx + 8, 1.4 * k.sy + 8);
    g.fillStyle = '#6f8ea3'; g.fillRect(x, k.Y(4.4), 0.5 * k.sx, 1.4 * k.sy);
    b1Stain(g, k, 0.12);
  }, 64);
}
function b1PSignTex() {
  return b1Tex('psign', 0.9, 1.3, (g, k) => {
    g.fillStyle = '#e8e8e8'; rr(g, 0, 0, k.W, k.H, 10); g.fill();
    g.fillStyle = '#1f5fb0'; rr(g, 4, 4, k.W - 8, k.H - 8, 8); g.fill();
    g.fillStyle = '#fff'; rr(g, k.W * 0.28, 8, k.W * 0.44, k.W * 0.44, 6); g.fill();
    g.fillStyle = '#1f5fb0'; g.font = `800 ${Math.round(k.W * 0.38)}px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('P', k.W / 2, 8 + k.W * 0.23);
    g.fillStyle = '#fff'; g.font = `700 ${Math.round(k.W * 0.12)}px "Noto Sans Thai","Tahoma",sans-serif`;
    g.fillText('เฉพาะรับ-ส่งผู้ป่วย', k.W / 2, k.H * 0.66, k.W * 0.86);
    g.fillText('ห้ามจอดรถ', k.W / 2, k.H * 0.8, k.W * 0.86);
  }, 90);
}
function b1OneWayTex() {
  return b1Tex('oneway', 1.1, 0.55, (g, k) => {
    g.fillStyle = '#e8e8e8'; rr(g, 0, 0, k.W, k.H, 12); g.fill();
    g.fillStyle = '#1f5fb0'; rr(g, 4, 4, k.W - 8, k.H - 8, 10); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.moveTo(k.W * 0.12, k.H * 0.42); g.lineTo(k.W * 0.34, k.H * 0.2); g.lineTo(k.W * 0.34, k.H * 0.33); g.lineTo(k.W * 0.88, k.H * 0.33);
    g.lineTo(k.W * 0.88, k.H * 0.51); g.lineTo(k.W * 0.34, k.H * 0.51); g.lineTo(k.W * 0.34, k.H * 0.64); g.closePath(); g.fill();
    g.font = `700 ${Math.round(k.H * 0.17)}px "Noto Sans Thai","Tahoma",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('เดินรถทางเดียว', k.W / 2, k.H * 0.82, k.W * 0.86);
  }, 90);
}

function makeBuilding1(parent, item) {
  const { w: W, d: D, h: H, st } = item;
  const group = new THREE.Group();
  contactShadow(group, W, D);
  const k = W / 18, E = W / 2, F = D / 2, FL = H / 4;
  const zf = F - 3.4;                         // ผนังหน้าหลัก (ถอยจากแนวเขตให้บันไดมีระยะ)
  const zu = zf - 1.7;                        // ผนังหน้าชั้น 4 / หอคอย
  const slabF = zf + 1.5;                     // ขอบหน้าของระเบียงหนา
  const TOP = H + 3.6;                        // ยอดหอคอย
  const px0 = -3.6 * k, px1 = 5.4 * k;        // ช่วงพอร์ติโค
  const wl0 = 0, sx0 = 0.5 * k, sx1 = 3.9 * k, wr1 = 4.4 * k;   // กำแพงอิฐซ้าย [wl0,sx0] / ขวา [sx1,wr1] ข้างบันไดกลาง [sx0,sx1]
  const tx0 = 0.9 * k, tx1 = 4.6 * k;         // หอคอย
  const stairsN = 15, stairRun = 3.2, zS = zf + 0.4;

  const white = texMaterial('b1|white', b1WhiteTex(), '#ffffff', 0.88);
  const brickM = texMaterial('b1|brick', b1BrickTex(), '#ffffff', 0.9);
  const brickU = texMaterial('b1|brickU', b1BrickUTex(), '#ffffff', 0.9);
  const brickUdk = texMaterial('b1|brickUdk', b1BrickUTex(), '#a8948c', 0.92);
  const roofMat = texMaterial('roofc|#b3b8bd', roofTex(), '#b3b8bd', 0.92);
  const red = material(B1C.red, 0.7), redD = material(B1C.redD, 0.7), steel = material(B1C.steel, 0.35, 0.5), gold = material('#c9a24a', 0.4, 0.4);
  const deckTop = material('#bfc2c4', 0.9), stairMat = material('#8a8884', 0.95), bushMat = material('#3b7a3a', 0.9);

  const bx = (x0, x1, y0, y1, z0, z1, mat, tile = 0, shadow = true) => {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    const g = new THREE.BoxGeometry(w, h, d);
    if (tile) {
      const uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
      for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const n = f * 4 + i; uv.setXY(n, (uv.getX(n) * dims[f][0]) / tile, (uv.getY(n) * dims[f][1]) / tile); }
    }
    const m = new THREE.Mesh(g, mat);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    m.castShadow = shadow; m.receiveShadow = true;
    group.add(m); return m;
  };
  const pl = (wU, hU, cx, cy, cz, mat, tile = 0, ry = 0) => {   // ระนาบหันหน้า +z (ry หมุนรอบแกน y)
    const g = new THREE.PlaneGeometry(wU, hU);
    if (tile) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * wU) / tile, (uv.getY(i) * hU) / tile); }
    const m = new THREE.Mesh(g, mat);
    m.position.set(cx, cy, cz); m.rotation.y = ry; m.receiveShadow = true;
    group.add(m); return m;
  };
  const rect = (x0, x1, z0, z1, sg = 1) => {
    const s = new THREE.Shape();
    [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].forEach(([x, z], i) => { if (i) s.lineTo(sg * x, -z); else s.moveTo(sg * x, -z); });
    s.closePath(); return s;
  };
  const bar = (a, b, t = 0.04, mat = steel) => {
    const v = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = v.length();
    const m = new THREE.Mesh(new THREE.BoxGeometry(t, t, L), mat);
    m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v.normalize());
    group.add(m); return m;
  };
  const post = (x, y0, y1, z, mat = steel, r = 0.035) => cyl(group, r, r, y1 - y0, x, (y0 + y1) / 2, z, mat, 6, false);
  const railLine = (a, b, hs = [0.95, 0.5], n = 4, pm = steel) => {       // ราวสแตนเลสตามเส้น a→b (จุดบนพื้นผิว)
    hs.forEach((h) => bar([a[0], a[1] + h, a[2]], [b[0], b[1] + h, b[2]], 0.045));
    for (let i = 0; i <= n; i++) { const t = i / n; post(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[1] + (b[1] - a[1]) * t + hs[0], a[2] + (b[2] - a[2]) * t, pm); }
  };
  const bushGeo = lib('b1bush', () => new THREE.SphereGeometry(1, 8, 6));
  const bush = (x, y, z, r) => { const m = new THREE.Mesh(bushGeo, bushMat); m.scale.set(r, r * 0.85, r); m.position.set(x, y, z); m.castShadow = true; group.add(m); };

  /* ===== ตัวอาคารหลัก: ชั้น 1–3 (M) และชั้น 4 ส่วนหลัง (U) ===== */
  const dM = zf + F, dU = zu + F;
  bx(-E, E, 0, 3 * FL, -F, zf, [b1Mat(b1SideM(dM, 3 * FL, false)), b1Mat(b1SideM(dM, 3 * FL, true)), roofMat, white, white, white]);
  bx(-E, E, 3 * FL, 4 * FL, -F, zu, [b1Mat(b1SideU(dU, FL, false)), b1Mat(b1SideU(dU, FL, true)), roofMat, white, b1Mat(b1UFrontTex(W, FL)), white]);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), facadeMat(W, H, st));
  back.rotation.y = Math.PI; back.position.set(0, H / 2, -F - 0.02); group.add(back);

  /* ===== ฐานอิฐชั้นล่าง + จุดรับส่งใต้พอร์ติโค ===== */
  pl(px0 + E, FL, (px0 - E) / 2, FL / 2, zf + 0.02, brickM, 2.4);
  pl(E - sx0, FL, (E + sx0) / 2, FL / 2, zf + 0.02, brickM, 2.4);
  const dW = wl0 - px0;
  pl(dW, FL, (px0 + wl0) / 2, FL / 2, zf + 0.02, b1Mat(b1DropoffTex(dW, FL)));

  /* ===== พอร์ติโค: พื้นชั้น 2, ผนังกระจก, เสา, ระเบียงหนา ===== */
  const deckBrick = [white, white, deckTop, white, brickM, white];
  bx(px0, wl0, FL - 0.6, FL, zf, slabF - 0.1, deckBrick, 2.4);
  bx(wr1, px1, FL - 0.6, FL, zf, slabF - 0.1, deckBrick, 2.4);
  bx(wl0, wr1, FL - 0.6, FL, zf, zS + 0.02, [white, white, deckTop, white, white, white], 2.4);
  pl(px1 - px0, 2 * FL - 0.15 - FL, (px0 + px1) / 2, (FL + 2 * FL - 0.15) / 2, zf + 0.02, b1Mat(b1LobbyTex(px1 - px0, 2 * FL - 0.15 - FL)));
  pl(px0 + E, FL - 0.15, (px0 - E) / 2, FL + (FL - 0.15) / 2, zf + 0.02, b1Mat(b1WingTex(px0 + E, FL - 0.15, 'L')));
  pl(E - px1, FL - 0.15, (E + px1) / 2, FL + (FL - 0.15) / 2, zf + 0.02, b1Mat(b1WingTex(E - px1, FL - 0.15, 'R')));
  const sxe = E - 1.0 * k;                                                            // ระเบียงหนา (ขอบหน้าสีขาวหนา)
  bx(-sxe, sxe, 2 * FL - 0.15, 2 * FL + 0.1, zf, slabF - 0.4, white, 2.4);
  bx(-sxe, sxe, 2 * FL - 0.15, 2 * FL + 1.2, slabF - 0.45, slabF, white, 2.4);
  pl(2 * sxe, 1.35, 0, 2 * FL + 0.525, slabF + 0.01, b1Mat(b1ParapetTex(2 * sxe, 1.35)));
  pl(2 * sxe, 2.65, 0, (2 * FL + 0.1 + 3 * FL) / 2, zf + 0.03, b1Mat(b1BandTex(2 * sxe, 2.65)));
  [-3.3 * k, 0.25 * k, 4.15 * k, 5.1 * k].forEach((cx) => bx(cx - 0.25, cx + 0.25, 0, 2 * FL - 0.15, slabF - 0.7, slabF - 0.2, white, 2.4));

  /* ===== ชายคาสีแดง + หลังคาส้มเหนือพอร์ติโค ===== */
  bx(-E - 0.15, E + 0.15, 3 * FL, 3 * FL + 0.6, zu, slabF + 0.12, red);
  const cMat = new THREE.MeshStandardMaterial({ color: '#cf5b40', roughness: 0.55, metalness: 0.15 });
  const gMat = texMaterial('b1|roofgrey', roofTex(), '#aeb3b8', 0.92);
  const flatY = (w, d, cx, cz, y, m) => { const f = flat(group, w, d, cx, cz, m, y, 0); f.receiveShadow = true; return f; };
  flatY(px1 - px0 + 0.4, slabF + 0.1 - zu, (px0 + px1) / 2, (zu + slabF + 0.1) / 2, 3 * FL + 0.61, cMat);
  flatY(px0 + E - 0.3, slabF + 0.1 - zu, (-E + px0 - 0.2) / 2, (zu + slabF + 0.1) / 2, 3 * FL + 0.61, gMat);
  flatY(E - px1 - 0.3, slabF + 0.1 - zu, (E + px1 + 0.2) / 2, (zu + slabF + 0.1) / 2, 3 * FL + 0.61, gMat);
  for (let x = px0; x <= px1; x += 0.55) bx(x - 0.015, x + 0.015, 3 * FL + 0.61, 3 * FL + 0.66, zu + 0.1, slabF + 0.08, material('#a8452f', 0.6), 0, false);

  /* ===== บันไดกลาง + กำแพงอิฐข้างบันได + ราว ===== */
  const rise = FL / stairsN, tread = stairRun / stairsN;
  for (let i = 0; i < stairsN; i++) bx(sx0, sx1, 0, rise * (i + 1), zS + stairRun - (i + 1) * tread, zS + stairRun - i * tread, stairMat, 2);
  [[sx0, 0], [sx1 + 0.5 * k, 1]].forEach(([xe, isRight]) => {
    const sh = new THREE.Shape();
    sh.moveTo(zS, 0); sh.lineTo(zS + stairRun, 0); sh.lineTo(zS + stairRun, 0.45); sh.lineTo(zS, FL + 0.45); sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.5 * k, bevelEnabled: false });
    g.rotateY(-Math.PI / 2);
    const m = new THREE.Mesh(g, brickU); m.position.x = xe; m.castShadow = true; m.receiveShadow = true; group.add(m);
    for (let i = 0; i < 5; i++) { const t = (i + 0.5) / 5; bush(xe - 0.25 * k, FL * (1 - t) + 0.45 + 0.18, zS + t * stairRun, 0.27); }
  });
  [sx0 + 0.08, (sx0 + sx1) / 2, sx1 - 0.08].forEach((x) => railLine([x, FL, zS], [x, 0, zS + stairRun], [0.95, 0.5], 5, gold));

  /* ===== ทางลาดคอนกรีตซ้าย/ขวา + กำแพงอิฐใต้ทางลาด ===== */
  const rampZ0 = zf + 0.12, rampW = 1.75;
  [[-9.9 * k, px0], [9.9 * k, px1]].forEach(([xLow, xHigh]) => {
    const run = Math.abs(xHigh - xLow), L = Math.hypot(run, FL), ang = Math.atan2(FL, run), sg = Math.sign(xHigh - xLow);
    const sh = new THREE.Shape(); sh.moveTo(xLow, 0); sh.lineTo(xHigh, 0); sh.lineTo(xHigh, FL); sh.closePath();
    const wg = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: rampW, bevelEnabled: false }), brickUdk);
    wg.position.z = rampZ0; wg.castShadow = true; wg.receiveShadow = true; group.add(wg);
    const deck = bx(-L / 2, L / 2, -0.08, 0.08, -rampW / 2, rampW / 2, texMaterial('b1|ramp', concreteTex(), '#a9acaf', 0.95), 2);
    deck.position.set((xLow + xHigh) / 2, FL / 2 + 0.1, rampZ0 + rampW / 2); deck.rotation.z = sg * ang;
    railLine([xLow, 0.1, rampZ0 + rampW - 0.06], [xHigh, FL + 0.1, rampZ0 + rampW - 0.06], [0.95, 0.5], Math.max(4, Math.round(run / 1.1)));
  });

  /* ===== ราวพอร์ติโคหน้าที่จอดรับส่ง + ไม้พุ่ม ===== */
  const zr = slabF - 0.25;
  [[px0, wl0], [wr1, px1]].forEach(([x0, x1]) => {
    railLine([x0 + 0.1, FL, zr], [x1 - 0.1, FL, zr], [0.95, 0.5], Math.max(3, Math.round((x1 - x0) / 0.9)));
    for (let x = x0 + 0.3; x < x1 - 0.2; x += 0.6) bush(x, FL + 0.2, zr - 0.35, 0.22);
  });

  /* ===== กระโจมอิฐมุมหน้าซ้าย/ขวา (หกเหลี่ยม คาดแถบแดงบน-ล่าง) ===== */
  const bayShape = (sg, g) => {
    const x0 = E - 2.6 - g, x1 = E + 0.9 + g, z0 = zf - 1.0 - g, z1 = slabF + 0.12 + g, c = 0.9;
    const pts = [[x0, z0], [x1 - c, z0], [x1, z0 + c], [x1, z1 - c], [x1 - c, z1], [x0, z1]];
    const s = new THREE.Shape();
    pts.forEach(([x, z], i) => { if (i) s.lineTo(sg * x, -z); else s.moveTo(sg * x, -z); });
    s.closePath(); return s;
  };
  [1, -1].forEach((sg) => {
    erSlab(group, rect(E - 1.6, E + 0.2, zf - 1.0, zf + 0.1, sg), FL, 0, brickUdk);
    erSlab(group, bayShape(sg, 0.1), 0.65, FL, red);
    erSlab(group, bayShape(sg, 0), FL - 0.1, FL + 0.65, brickU);
    erSlab(group, bayShape(sg, 0.1), 0.65, 2 * FL + 1.2 - 0.65, red);
    erSlab(group, bayShape(sg, 0.14), 0.12, 2 * FL + 1.2, redD);
  });

  /* ===== ดาดฟ้าชั้น 4 (ขอบแดง ทาสีฟ้าอ่อน/ขาว) ===== */
  bx(-E - 0.3, E + 0.3, 4 * FL, 4 * FL + 0.7, -F - 0.3, zu + 0.3, red);
  const rimY = 4 * FL + 0.7;
  [[-E - 0.3, E + 0.3, -F - 0.3, -F - 0.12], [-E - 0.3, tx0, zu + 0.12, zu + 0.3], [tx1, E + 0.3, zu + 0.12, zu + 0.3]].forEach(([x0, x1, z0, z1]) => bx(x0, x1, rimY, rimY + 0.3, z0, z1, redD, 0, false));
  [[-E - 0.3, -E - 0.12], [E + 0.12, E + 0.3]].forEach(([x0, x1]) => bx(x0, x1, rimY, rimY + 0.3, -F - 0.12, zu + 0.12, redD, 0, false));
  const blueRoof = new THREE.MeshStandardMaterial({ color: '#9fd4e4', roughness: 0.6 });
  const whiteRoof = new THREE.MeshStandardMaterial({ color: '#e7eaed', roughness: 0.7 });
  flatY(tx0 + E - 0.1, zu + F + 0.1 - 0.2, (-E + tx0 - 0.1) / 2 - 0.0, (-F + zu) / 2, rimY + 0.01, blueRoof);
  flatY(E - tx0 - 0.1, zu + F + 0.1 - 0.2, (E + tx0 + 0.1) / 2, (-F + zu) / 2, rimY + 0.01, whiteRoof);
  [[-6.8, -3.6], [-4.8, -3.6], [-2.8, -3.6]].forEach(([x, z]) => bx(x * k - 0.6, x * k + 0.6, rimY, rimY + 0.7, z - 0.5, z + 0.5, material('#9aa3ac', 0.6)));

  /* ===== หอคอยสีแดง + ป้ายชื่อ + สปอตไลต์ ===== */
  const tz0 = -2.6, tz1 = zu + 0.06, tY0 = 3 * FL + 0.6, th = TOP - tY0;
  bx(tx0, tx1, tY0, TOP, tz0, tz1, [b1Mat(b1TowerSide(tz1 - tz0, th, false)), b1Mat(b1TowerSide(tz1 - tz0, th, true)), red, red, b1Mat(b1TowerFront(tx1 - tx0, th)), red]);
  bx(tx0 - 0.2, tx1 + 0.2, TOP, TOP + 0.3, tz0 - 0.2, tz1 + 0.2, redD);
  [0.2, 0.5, 0.8].forEach((f) => {
    const lx = tx0 + (tx1 - tx0) * f;
    cyl(group, 0.025, 0.025, 0.9, lx, TOP + 0.75, tz1 - 0.1, steel, 6, false);
    cyl(group, 0.05, 0.14, 0.18, lx, TOP + 1.25, tz1 - 0.1, material('#7d858c', 0.5, 0.3), 8, false);
  });
  [tx0 + 0.9, tx1 - 0.9].forEach((x) => cyl(group, 0.45, 0.45, 0.9, x, TOP + 0.75, tz0 + 0.9, material('#d3d9df', 0.45, 0.4), 14));

  /* ===== ป้าย/เสาไฟหน้าอาคาร ===== */
  const sgnPost = (x, z, tex, w, h, y) => {
    cyl(group, 0.04, 0.04, y + h / 2, x, (y + h / 2) / 2, z, material('#cfd2d6', 0.5, 0.2), 6, false);
    pl(w, h, x, y, z + 0.05, b1Mat(tex, 0.6), 0, 0);
  };
  sgnPost(-4.2 * k, F - 0.5, b1PSignTex(), 0.9, 1.3, 2.1);
  sgnPost(-6.9 * k, F - 0.5, b1OneWayTex(), 1.1, 0.55, 1.9);
  const lampX = -5.4 * k, lampZ = F - 0.3, lampM = material('#1c1e21', 0.6);
  cyl(group, 0.08, 0.1, 3.0, lampX, 1.5, lampZ, lampM, 8, false);
  [-0.35, 0.35].forEach((o) => { box(group, 0.7, 0.04, 0.04, lampX, 3.0, lampZ, lampM, false); const gm = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: '#f6f6f0', roughness: 0.3, emissive: '#fff4d0', emissiveIntensity: 0.25 })); gm.position.set(lampX + o, 3.15, lampZ); group.add(gm); });
  finishBuilding(parent, group, item);
}

function makeBuilding(parent, item) {
  if (item.type === 'parking') return makeGarage(parent, item);
  if (item.type === 'erannex') return makeErAnnex(parent, item);
  if (item.type === 'b5main') return makeBuilding5(parent, item);
  if (item.type === 'b1main') return makeBuilding1(parent, item);
  const { w, d, h, st } = item;
  const group = new THREE.Group();
  const rand = rng(item.id);
  contactShadow(group, w, d);
  const sideX = facadeMat(d, h, st), sideZ = facadeMat(w, h, st);
  const roofMat = texMaterial('roofc|' + (st.roof || '#aeb6bf'), roofTex(), st.roof || '#aeb6bf', 0.9);
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [sideX, sideX, roofMat, roofMat, sideZ, sideZ]);
  body.position.y = h / 2; body.castShadow = true; body.receiveShadow = true;
  group.add(body);
  const trim = material('#dfe3e8');
  // ขอบดาดฟ้าเป็นราว 4 ด้าน แทนแผ่นทึบที่ซ้อนกับผิวหลังคา (ป้องกัน z-fighting)
  const parapetH = 0.16, parapetT = 0.18;
  const roofY = h + parapetH / 2 + 0.015;
  box(group, w + 0.24, parapetH, parapetT, 0, roofY, d / 2, trim, false);
  box(group, w + 0.24, parapetH, parapetT, 0, roofY, -d / 2, trim, false);
  box(group, parapetT, parapetH, Math.max(0.2, d - 0.12), w / 2, roofY, 0, trim, false);
  box(group, parapetT, parapetH, Math.max(0.2, d - 0.12), -w / 2, roofY, 0, trim, false);
  box(group, w + 0.2, 0.22, d + 0.2, 0, 0.11, 0, material('#9aa3ac'), false);
  if (item.pitched) {
    const rise = Math.min(2.6, Math.min(w, d) * 0.38);
    const roof = new THREE.Mesh(gableGeometry(w, d, rise, w >= d, 0.55), tileMaterial(st.roof));
    roof.position.y = h; roof.castShadow = true; roof.receiveShadow = true;
    group.add(roof);
  } else if (h >= 5) {
    const t = 0.3, ph = 0.55, pm = material('#e6eaee');
    box(group, w, ph, t, 0, h + ph / 2, d / 2 - t / 2, pm, false);
    box(group, w, ph, t, 0, h + ph / 2, -d / 2 + t / 2, pm, false);
    box(group, t, ph, d - 2 * t, w / 2 - t / 2, h + ph / 2, 0, pm, false);
    box(group, t, ph, d - 2 * t, -w / 2 + t / 2, h + ph / 2, 0, pm, false);
    roofKit(group, item, rand);
  }
  if (item.num) entrance(group, item);
  if (st.awning) {
    const n = Math.max(4, Math.round(w / 0.8)), sw = w / n;
    for (let i = 0; i < n; i++) {
      const a = box(group, sw, 0.12, 1.3, -w / 2 + sw * (i + 0.5), 2.5, d / 2 + 0.65, material(st.awning[i % st.awning.length]), false);
      a.rotation.x = 0.22;
    }
  }
  if (item.tower) {
    const leg = material('#8d98a5', 0.5, 0.3);
    [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]].forEach(([lx, lz]) => cyl(group, 0.1, 0.1, 5, lx, h + 2.5, lz, leg, 8));
    cyl(group, 1.5, 1.5, 2.4, 0, h + 6.2, 0, material('#e8edf2', 0.4, 0.5));
    cyl(group, 0, 1.6, 1, 0, h + 7.9, 0, material('#9fb0c0', 0.5, 0.4));
  }
  finishBuilding(parent, group, item);
}
function makeGarage(parent, item) {
  const { w, d, h, st } = item;
  const group = new THREE.Group();
  contactShadow(group, w, d);
  const conc = texMaterial('conc|garage', concreteTex(), '#c7cbce', 0.9);
  const decks = 3, dh = h / decks;
  for (let i = 0; i < decks; i++) {
    box(group, w, 0.4, d, 0, i * dh + 0.2, 0, conc);
    const y = i * dh + 0.4;
    box(group, w - 0.6, 0.9, 0.35, -0.3, y + 0.45, d / 2 - 0.17, material(st.base, 0.7));
    box(group, w - 0.6, 0.9, 0.35, -0.3, y + 0.45, -d / 2 + 0.17, material(st.base, 0.7));
    box(group, 0.35, 0.9, d, -w / 2 + 0.17, y + 0.45, 0, material(st.base, 0.7));
  }
  const cols = 5;
  for (let i = 0; i < cols; i++) {
    const z = -d / 2 + 0.6 + ((d - 1.2) * i) / (cols - 1);
    box(group, 0.5, h, 0.5, -w / 2 + 0.5, h / 2, z, conc);
    box(group, 0.5, h, 0.5, 0.5, h / 2, z, conc);
  }
  const wallMat = facadeMat(d, h, { ...st, base: st.base, win: '#7a1f2f', band: '#c93a4e' });
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.4, h, d), [wallMat, wallMat, conc, conc, wallMat, wallMat]);
  wall.position.set(w / 2 - 0.2, h / 2, 0); wall.castShadow = true; wall.receiveShadow = true; group.add(wall);
  box(group, w + 1.8, 0.4, d + 1.8, 0, h + 1.4, 0, material('#aeb6be', 0.5, 0.3));
  [[-w / 2 + 0.5, -d / 2 + 0.6], [-w / 2 + 0.5, d / 2 - 0.6], [w / 2 - 0.5, -d / 2 + 0.6], [w / 2 - 0.5, d / 2 - 0.6], [0.5, 0]].forEach(([x, z]) => box(group, 0.4, 1.3, 0.4, x, h + 0.65, z, conc));
  const rand = rng('garage');
  for (let k = 0; k < decks; k++) {
    for (let i = 0; i < 3; i++) {
      if (rand() < 0.3) continue;
      const car = buildCar(CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]);
      car.position.set(-w / 2 + 2.4, k * dh + 0.4, -d / 2 + 3.5 + i * 6.2); car.rotation.y = Math.PI / 2;
      group.add(car);
    }
  }
  finishBuilding(parent, group, item);
}
function makeHouses(parent) {
  const st = { base: '#e8edf2', win: '#8bb5dd' };
  const wall = facadeMat(3.3, 2.4, st);
  const roofM = tileMaterial('#4c5d73');
  const geo = gableGeometry(3.3, 3.3, 1.5, true, 0.35);
  HOUSE_Z.forEach((z) => HOUSE_X.forEach((x) => {
    const g = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(3.3, 2.4, 3.3), wall);
    walls.position.y = 1.2; walls.castShadow = true; walls.receiveShadow = true; g.add(walls);
    const r = new THREE.Mesh(geo, roofM); r.position.y = 2.4; r.castShadow = true; g.add(r);
    box(g, 3.4, 0.14, 3.4, 0, 0.07, 0, material('#9aa3ac'), false);
    g.position.set(x, 0, z); parent.add(g);
  }));
  addLabel(parent, 'บ้านพักแพทย์', 3.4, 0.8, 8.7, 6.2, -19.75, '#18395f');
}
function makeWastePond(parent) {
  const g = new THREE.Group();
  const wall = texMaterial('conc|pond', concreteTex(), '#c7cdd2', 0.9);
  box(g, 4.6, 1.2, 8.3, 0, 0.6, 0, wall);
  const wm = new THREE.MeshStandardMaterial({ color: 0x3d8a86, roughness: 0.12, metalness: 0.1, envMap: envTex, envMapIntensity: 0.9 });
  const w = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.05, 7.5), wm); w.position.y = 1.12; g.add(w);
  box(g, 0.25, 1.3, 7.5, 0, 0.7, 0, wall, false);
  g.position.set(28.4, 0, -32); parent.add(g);
  addLabel(parent, 'บ่อบำบัดน้ำเสีย', 3.6, 0.85, 28.4, 3.4, -32, '#18395f');
}
function makeATM(parent) {
  // ตู้ ATM 2 ตู้ ชิดกำแพงรั้วด้านเหนือ ใกล้ประตูทางออก (หลังคาหันเข้าถนน)
  const wallZ = SITE.z1 - 1.2 - 0.62; // ย้ายตู้เข้าไปชิดกำแพงด้านใน หลังขยับแนวรั้วเข้าทางเท้า
  const mk = (palette) => {
    const g = new THREE.Group();
    const body = material(palette.body, 0.42, 0.25);
    const dark = material('#16344b', 0.28, 0.3);
    const white = material('#f4f8fb', 0.6);
    box(g, 1.65, 2.15, 1.05, 0, 1.08, 0, body);
    box(g, 1.72, 0.34, 1.12, 0, 2.34, 0, material(palette.top, 0.4, 0.2));
    box(g, 1.08, 0.46, 0.055, 0, 1.78, 0.54, dark, false);
    box(g, 0.68, 0.38, 0.06, 0, 1.25, 0.56, white, false);
    box(g, 0.48, 0.07, 0.04, 0, 0.94, 0.59, material('#172c3e'), false);
    box(g, 0.8, 0.12, 0.05, 0, 0.55, 0.57, material('#e3edf4'), false);
    return g;
  };
  // สีฟ้า (เดิม) + สีเขียววางข้างกัน ชิดกำแพงใกล้ทางออก
  const blue = mk({ body: '#168bd0', top: '#0873b5' });
  blue.position.set(2.35, 0, wallZ);
  parent.add(blue);
  const green = mk({ body: '#2f9e52', top: '#237a3f' });
  green.position.set(4.2, 0, wallZ);
  parent.add(green);
  addLabel(parent, 'ตู้ ATM', 2.6, 0.72, 3.3, 3.3, wallZ, '#0b6b4a', 'rgba(232,255,238,.96)');
}
function makeSign(parent) {
  const tex = new THREE.TextureLoader().load(new URL('./img/hospital-sign-reference.png', import.meta.url).href);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const grp = new THREE.Group();
  const stone = material('#deded8', 0.92);
  box(grp, 12.2, 0.78, 1.05, 0, 0.39, 0, stone);
  [-4.45, 4.45].forEach((x) => box(grp, 0.38, 2.15, 0.48, x, 1.72, 0, stone));
  const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72 });
  const board = new THREE.Mesh(new THREE.BoxGeometry(10.5, 3.24, 0.24), [stone, stone, stone, stone, face, face]);
  board.position.y = 2.82; board.castShadow = true; grp.add(board);
  // ย้ายป้ายมาแทนช่องประตูทางเข้าเดิม หลังย้ายทางเข้าไปติดถนนโรงอาหาร
  grp.position.set(-25.1, 0, 31.7); parent.add(grp);
}

/* ---------------------------- roads & ground ---------------------------- */
function road(parent, pts, w, mat, y = 0.05) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    const m = flat(parent, len, w, (x1 + x2) / 2, (z1 + z2) / 2, mat, y, 5);
    m.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  }
  pts.forEach(([x, z]) => {
    const g = new THREE.CircleGeometry(w / 2, 20).rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / 5, (uv.getY(i) * w) / 5);
    const c = new THREE.Mesh(g, mat);
    c.position.set(x, y, z); c.receiveShadow = true; parent.add(c);
  });
}
function makeRoads(parent) {
  const asphalt = texMaterial('asphalt', asphaltTex(), 0xffffff, 0.95);
  ROADS.forEach((r) => road(parent, r.pts, ROAD_W, asphalt));
  // ต่อถนนทางออกจากแนวประตูไปถึงถนนใหญ่ โดยไม่เปลี่ยนจุดอ้างอิงของ gate
  road(parent, [[-1.85, 32.4], [-1.85, 36.9]], ROAD_W, asphalt);
  // ถนนใหญ่ 4 เลน: 2 เลนต่อทิศทาง พร้อมเกาะกลาง และช่องเปิดตรงประตูทางเข้า
  const sw = texMaterial('conc|sw', concreteTex(), '#d6d9db', 0.95);
  flat(parent, 240, 2.4, 0, 31.2, sw, 0.03, 4);
  flat(parent, 240, 2.4, 0, 42.6, sw, 0.03, 4);
  flat(parent, 240, 10.8, 0, 36.9, asphalt, 0.04, 6);
  const median = material('#b9bec2', 0.82);
  const medianGapHalf = 4.2;
  const medianLeft = TRAFFIC_SIGNAL_X - medianGapHalf;
  const medianRight = TRAFFIC_SIGNAL_X + medianGapHalf;
  flat(parent, medianLeft + 120, 1.1, (medianLeft - 120) / 2, 36.9, median, 0.085, 3);
  flat(parent, 120 - medianRight, 1.1, (medianRight + 120) / 2, 36.9, median, 0.085, 3);
  // ช่องเปิดเกาะกลางตรงประตูทางเข้า สำหรับรถเลี้ยวเข้าและรถยูเทิร์น
  [36.32, 37.48].forEach((z) => {
    box(parent, medianLeft + 120, 0.12, 0.16, (medianLeft - 120) / 2, 0.14, z, material('#8f969b'), false);
    box(parent, 120 - medianRight, 0.12, 0.16, (medianRight + 120) / 2, 0.14, z, material('#8f969b'), false);
  });
  flat(parent, medianGapHalf * 2, 1.55, TRAFFIC_SIGNAL_X, 36.9, asphalt, 0.105, 5);
  box(parent, 240, 0.16, 0.25, 0, 0.08, 32.5, material('#e1e4e6'), false);
  box(parent, 240, 0.16, 0.25, 0, 0.08, 41.3, material('#e1e4e6'), false);
  const line = material('#f1f3f5');
  flat(parent, 240, 0.14, 0, 32.8, line, 0.06);
  flat(parent, 240, 0.14, 0, 41.0, line, 0.06);
  // เส้นแบ่งเลนของแต่ละทิศทาง (เกาะกลางแยกทิศทางอยู่ที่ z=36.9)
  for (let x = -110; x < 110; x += 6) {
    flat(parent, 3, 0.12, x, 34.35, line, 0.06);
    flat(parent, 3, 0.12, x, 39.45, line, 0.06);
  }
  // เส้นหยุดรถก่อนถึงไฟแดง แยกตามทิศทางการวิ่งของถนน 2 เส้น
  flat(parent, 0.22, 4.7, TRAFFIC_SIGNAL_X - 5, 33.35, line, 0.075, 4);
  flat(parent, 0.22, 4.7, TRAFFIC_SIGNAL_X + 5, 38.7, line, 0.075, 4);
  // เส้นนำทางช่องเลี้ยวเข้าและช่องกลับรถหน้าประตู
  flat(parent, 4.8, 0.16, TRAFFIC_SIGNAL_X - 2.4, 34.35, line, 0.075);
  flat(parent, 4.8, 0.16, TRAFFIC_SIGNAL_X + 2.4, 39.45, line, 0.075);
  for (let z = 33.2; z < 40.8; z += 1) flat(parent, 3.2, 0.5, -14, z, line, 0.065);   // ทางม้าลาย
  // ลูกศรทิศทางถนนในโรงพยาบาล
  const arrowShape = new THREE.Shape();
  [[-0.6, -0.12], [0.2, -0.12], [0.2, -0.3], [0.7, 0], [0.2, 0.3], [0.2, 0.12], [-0.6, 0.12]].forEach(([x, y], i) => (i ? arrowShape.lineTo(x, y) : arrowShape.moveTo(x, y)));
  const arrowGeo = new THREE.ShapeGeometry(arrowShape).rotateX(-Math.PI / 2).scale(1.35, 1, 1.35);
  const spots = [];
  ROADS.forEach((r) => {
    const pts = r.dir > 0 ? r.pts : [...r.pts].reverse();
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[i + 1], len = Math.hypot(x2 - x1, z2 - z1);
      const ang = Math.atan2(-(z2 - z1), x2 - x1);
      for (let s = 4; s < len - 2; s += 11) spots.push([x1 + ((x2 - x1) * s) / len, z1 + ((z2 - z1) * s) / len, ang]);
    }
  });
  const arrows = new THREE.InstancedMesh(arrowGeo, new THREE.MeshBasicMaterial({ color: 0xe9eef2, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), spots.length);
  const m4 = new THREE.Matrix4();
  spots.forEach(([x, z, a], i) => { m4.makeRotationY(a); m4.setPosition(x, 0.075, z); arrows.setMatrixAt(i, m4); });
  parent.add(arrows);
  // เสาไฟ
  const poles = [];
  for (let x = -60; x <= 60; x += 13) poles.push([x, 31.8, 0]);
  ROADS.forEach((r) => {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, z1] = r.pts[i], [x2, z2] = r.pts[i + 1], len = Math.hypot(x2 - x1, z2 - z1);
      const nx = -(z2 - z1) / len, nz = (x2 - x1) / len;
      for (let s = 6; s < len - 2; s += 16) poles.push([x1 + ((x2 - x1) * s) / len + nx * (ROAD_W / 2 + 0.9), z1 + ((z2 - z1) * s) / len + nz * (ROAD_W / 2 + 0.9), 1]);
    }
  });
  const pm = material('#59626c', 0.5, 0.2);
  const ip = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 5.4, 8), pm, poles.length);
  const ih = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.14, 0.34), new THREE.MeshStandardMaterial({ color: 0xfff4d6, emissive: 0xfff0c0, emissiveIntensity: 0.4 }), poles.length);
  poles.forEach(([x, z], i) => {
    m4.makeTranslation(x, 2.7, z); ip.setMatrixAt(i, m4);
    m4.makeTranslation(x + 0.45, 5.45, z); ih.setMatrixAt(i, m4);
  });
  ip.castShadow = true; parent.add(ip, ih);
}
function makeTrafficLights(parent) {
  const dark = [0x3b0808, 0x3b2604, 0x062d12];
  const colors = [0xf02020, 0xffc107, 0x20d66b];
  const unit = (x, z, role, rot = 0) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 5.2, 8), material('#414b55', 0.7, 0.25));
    pole.position.y = 2.6; g.add(pole);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.72, 0.48), material('#20262c', 0.35, 0.2));
    head.position.y = 4.35; g.add(head);
    const bulbs = colors.map((color, i) => {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8), new THREE.MeshBasicMaterial({ color: dark[i] }));
      bulb.position.set(0, 4.82 - i * 0.47, 0.27); g.add(bulb); return { bulb, color, dark: dark[i] };
    });
    trafficLightBulbs.push({ role, bulbs });
    parent.add(g);
  };
  // ไฟหันให้รถบนถนนเส้นที่ 1/2 และไฟควบคุมรถเลี้ยวเข้ารพ./กลับรถ
  unit(TRAFFIC_SIGNAL_X - 5.2, 33.0, 'through', 0);
  unit(TRAFFIC_SIGNAL_X + 5.2, 40.8, 'through', Math.PI);
  unit(TRAFFIC_SIGNAL_X - 5.2, 40.8, 'turn', Math.PI / 2);
}
function makeEntranceTrafficSigns(parent) {
  const poleMat = material('#4a535b', 0.75, 0.2);
  const sign = (x, z, text, color, bg, rot = 0) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 2.7, 8), poleMat);
    pole.position.y = 1.35; g.add(pole);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.08, text === 'หยุด' ? 8 : 4), new THREE.MeshBasicMaterial({ color }));
    plate.rotation.x = Math.PI / 2; plate.position.set(0, 2.55, 0); g.add(plate);
    parent.add(g);
    addLabel(parent, text, 2.4, 0.58, x, 3.2, z, color, bg);
  };
  sign(TRAFFIC_SIGNAL_X - 6.5, 31.0, 'หยุด', '#ffffff', '#c92b2b');
  sign(TRAFFIC_SIGNAL_X + 6.5, 42.8, 'ชะลอ', '#17365f', '#f5c451', Math.PI);
  addLabel(parent, 'ทางเข้า รพ.', 3.1, 0.72, TRAFFIC_SIGNAL_X, 3.1, 29.8, '#ffffff', '#1676b8');
}
function updateTrafficLights(dt) {
  trafficSignal.elapsed += dt;
  const throughQueue = cars.filter((c) => !c.emergency && (c.signalRole === 'through-east' || c.signalRole === 'through-west') && c.stopS !== null && c.stopS - c.s > 0 && c.stopS - c.s < 28).length;
  const turnQueue = cars.filter((c) => !c.emergency && c.signalRole === 'turn-west' && c.stopS !== null && c.stopS - c.s > 0 && c.stopS - c.s < 28).length;
  const peak = throughQueue >= 3 || turnQueue >= 2;
  const durations = peak
    ? { throughGreen: 16, throughYellow: 2, turnGreen: 7, turnYellow: 2 }
    : TRAFFIC_SIGNAL_CYCLE;
  trafficSignal.peak = peak;
  const sequence = [['through', durations.throughGreen], ['through-yellow', durations.throughYellow], ['turn', durations.turnGreen], ['turn-yellow', durations.turnYellow]];
  let index = sequence.findIndex(([phase]) => phase === trafficSignal.phase);
  if (index < 0) index = 0;
  if (trafficSignal.elapsed >= sequence[index][1]) {
    trafficSignal.elapsed = 0;
    trafficSignal.phase = sequence[(index + 1) % sequence.length][0];
  }
  const throughColor = trafficSignal.phase === 'through' ? 2 : trafficSignal.phase === 'through-yellow' ? 1 : 0;
  const turnColor = trafficSignal.phase === 'turn' ? 2 : trafficSignal.phase === 'turn-yellow' ? 1 : 0;
  trafficLightBulbs.forEach(({ role, bulbs }) => bulbs.forEach(({ bulb, color, dark }, i) => {
    bulb.material.color.setHex(i === (role === 'through' ? throughColor : turnColor) ? color : dark);
  }));
}
function makeParking(parent) {
  const p = texMaterial('asphalt|lot', asphaltTex(), '#9aa3ac', 0.92);
  flat(parent, 5.7, 13, 26.8, 22.4, p, 0.045, 5);
  flat(parent, 28.4, 2.2, 15.5, 28.3, p, 0.045, 5);
  const line = material('#eef7fb');
  for (let i = 0; i <= 5; i++) flat(parent, 5.2, 0.1, 26.8, 16.7 + i * 2.4, line, 0.07);
  for (let x = 1.3; x <= 29.7; x += 3) flat(parent, 0.1, 1.9, x, 28.3, line, 0.07);
  const rand = rng('cars');
  const car = (x, z, rot) => {
    const g = buildCar(CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]);
    g.position.set(x, 0.03, z); g.rotation.y = rot; parent.add(g);
  };
  for (let i = 0; i < 5; i++) {
    if (rand() > 0.2) car(25.3, 17.9 + i * 2.4, Math.PI / 2 + Math.PI);
    if (rand() > 0.35) car(28.3, 17.9 + i * 2.4, Math.PI / 2);
  }
  for (let x = 3; x <= 28; x += 3) if (rand() > 0.4) car(x, 28.3, Math.PI / 2 + (rand() > 0.5 ? Math.PI : 0));
  addLabel(parent, 'P  ลานจอดรถ', 3.6, 0.85, 26.8, 3.2, 22.4, '#7a4a00', 'rgba(255,236,190,.95)');
}
function makePlazas(parent) {
  const conc = texMaterial('conc|plaza', concreteTex(), '#cfd2d5', 0.95);
  BUILDINGS.forEach((b) => {
    if (b.h < 4 && !b.num) return;
    const plaza = flat(parent, b.w + 3, b.d + 3, b.x, b.z, conc, 0.02, 4);
    plaza.rotation.y = b.rotation || 0;
  });
  flat(parent, 18, 6, 10, 23.7, conc, 0.021, 4);
}
function makeWalkways(parent) {
  const deck = material('#c3c9cf'), roofM = material('#21a37a', 0.5, 0.3), col = material('#a7b0b9');
  const pane = new THREE.MeshStandardMaterial({ color: 0xa7d6f0, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.1, envMap: envTex, envMapIntensity: 0.9 });
  const W = 1.9;
  const run = (ax, az, bx, bz) => {
    const len = Math.hypot(bx - ax, bz - az), cx = (ax + bx) / 2, cz = (az + bz) / 2;
    const alongX = Math.abs(bx - ax) > Math.abs(bz - az);
    const sx = alongX ? len : W, sz = alongX ? W : len;
    box(parent, sx, 0.3, sz, cx, 3, cz, deck);
    box(parent, sx + 0.3, 0.22, sz + 0.3, cx, 4.75, cz, roofM);
    if (alongX) {
      box(parent, len, 1.45, 0.06, cx, 3.9, cz + W / 2, pane, false);
      box(parent, len, 1.45, 0.06, cx, 3.9, cz - W / 2, pane, false);
    } else {
      box(parent, 0.06, 1.45, len, cx + W / 2, 3.9, cz, pane, false);
      box(parent, 0.06, 1.45, len, cx - W / 2, 3.9, cz, pane, false);
    }
    const n = Math.ceil(len / 6);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      box(parent, 0.35, 3, 0.35, ax + (bx - ax) * t, 1.5, az + (bz - az) * t, col);
    }
  };
  run(-17.1, 9.15, 17.9, 9.15);
  run(5.4, -7.35, 5.4, 9.15);
  run(2.15, -7.35, 5.4, -7.35);
  run(-4.6, 2.9, -4.6, 9.15);
  run(17.4, 9.15, 17.4, 12.3);
  addLabel(parent, 'ทางเชื่อมระหว่างตึก', 3.8, 0.88, -6, 7.4, 9.15, '#0b6b4a');
}
// ตำแหน่งช่องประตูรั้วด้านเหนือ ต้องตรงกับปลายถนนที่ชนแนวรั้ว (z = SITE.z1)
// ปัจจุบันปิดช่องทางเข้า เหลือเฉพาะช่อง "ออก" ที่เปิดใช้งานจริง
function roadGateXs(includeClosed = false) {
  const xs = [];
  ROADS.forEach((r) => {
    [[r.pts[0], -r.dir], [r.pts[r.pts.length - 1], r.dir]].forEach(([p, flowDir]) => {
      if (Math.abs(p[1] - SITE.z1) < 0.05) xs.push({ x: p[0], out: flowDir > 0 });
    });
  });
  return (includeClosed ? xs : xs.filter((gate) => gate.out)).sort((a, b) => a.x - b.x);
}
function makeFence(parent) {
  const rail = material('#cfd6dd'), postGeo = new THREE.BoxGeometry(0.18, 1.3, 0.18);
  const posts = [];
  const fenceNorthZ = SITE.z1 - 1.2, gateHalfWidth = 3.4;
  const seg = (x1, z1, x2, z2) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const along = Math.abs(x2 - x1) > Math.abs(z2 - z1);
    box(parent, along ? len : 0.3, 0.45, along ? 0.3 : len, (x1 + x2) / 2, 0.225, (z1 + z2) / 2, material('#e4e7ea'), false);
    [0.75, 1.15].forEach((y) => box(parent, along ? len : 0.07, 0.07, along ? 0.07 : len, (x1 + x2) / 2, y, (z1 + z2) / 2, rail, false));
    const n = Math.max(1, Math.round(len / 3));
    for (let i = 0; i <= n; i++) posts.push([x1 + ((x2 - x1) * i) / n, z1 + ((z2 - z1) * i) / n]);
  };
  seg(SITE.x0, SITE.z0, SITE.x1, SITE.z0);
  seg(SITE.x0, SITE.z0, SITE.x0, fenceNorthZ);
  seg(SITE.x1, SITE.z0, SITE.x1, fenceNorthZ);
  // เปิดช่องว่างทั้งตรงทางออกและถนนทางเข้าเดิม เพื่อไม่ให้รั้วพาดขวางผิวถนน
  const gateXs = roadGateXs(true).map((g) => g.x);
  let cursor = SITE.x0;
  for (const gateX of gateXs) {
    const gapStart = Math.max(cursor, gateX - gateHalfWidth), gapEnd = Math.min(SITE.x1, gateX + gateHalfWidth);
    if (gapStart > cursor) seg(cursor, fenceNorthZ, gapStart, fenceNorthZ);
    cursor = Math.max(cursor, gapEnd);
  }
  if (cursor < SITE.x1) seg(cursor, fenceNorthZ, SITE.x1, fenceNorthZ);
  const inst = new THREE.InstancedMesh(postGeo, material('#b4bec8'), posts.length);
  const m = new THREE.Matrix4();
  posts.forEach(([x, z], i) => { m.setPosition(x, 0.7, z); inst.setMatrixAt(i, m); });
  inst.castShadow = true; parent.add(inst);
  const pil = material('#f2f4f7');
  gateXs.forEach((gx) => [-gateHalfWidth, gateHalfWidth].forEach((o) => {
    box(parent, 0.7, 2.4, 0.7, gx + o, 1.2, fenceNorthZ, pil);
    box(parent, 0.9, 0.15, 0.9, gx + o, 2.45, fenceNorthZ, material('#c8cfd6'), false);
  }));
}
function makeGateMarkers(parent) {
  const gates = roadGateXs();
  if (!gates.length) return;
  const exit = gates[gates.length - 1];
  addLabel(parent, 'ออก', 2.2, 0.52, exit.x, 3.6, exit.z, '#ffffff', '#e04455');
}
function makeExitGateReference(parent) {
  const gates = roadGateXs();
  if (!gates.length) return;
  const exitX = gates[gates.length - 1].x;
  const fenceZ = SITE.z1 - 1.2;
  const insideZ = fenceZ - 1.45;
  const houseWall = material('#e9e5d8', 0.78);
  const facadeWhite = material('#f7f7f2', 0.72);
  const roofRed = tileMaterial('#a8342e');
  const crossGold = material('#d3a735', 0.55, 0.2);
  const logoGold = material('#b88718', 0.48, 0.3);
  const gate = new THREE.Group();

  // สองช่องจราจรขนานกัน เปิดใช้งานทั้งซ้ายและขวา ความกว้างรวมเท่าช่องทางเข้าเดิม
  const exitAsphalt = texMaterial('asphalt|exit-extension', asphaltTex(), 0xffffff, 0.95);
  flat(gate, 2.45, 8.4, -2.25, 1.65, exitAsphalt, 0.075, 5);
  flat(gate, 2.45, 8.4, 2.25, 1.65, exitAsphalt, 0.075, 5);
  // ไม่มีเกาะ/แถบสีแดงยื่นออกจากฐานป้อมยาม

  // ป้อมยามเป็นซุ้มบ้านเล็กหน้าจั่วสีขาว หลังคากระเบื้องสีแดงตามภาพอ้างอิง
  const booth = new THREE.Group();
  box(booth, 2.35, 1.85, 2.05, 0, 0.93, 0, houseWall);
  box(booth, 1.55, 0.72, 0.06, 0, 1.18, 1.08, material('#8cc7df', 0.18, 0.8), false);
  const front = new THREE.Shape();
  front.moveTo(-1.55, 0); front.lineTo(1.55, 0); front.lineTo(0, 1.72); front.closePath();
  const frontMesh = new THREE.Mesh(new THREE.ShapeGeometry(front), facadeWhite);
  frontMesh.position.set(0, 1.82, 1.08); frontMesh.castShadow = true; booth.add(frontMesh);
  const roof = new THREE.Mesh(gableGeometry(3.25, 2.7, 1.8, false, 0.18), roofRed);
  roof.position.y = 1.82; roof.castShadow = true; roof.receiveShadow = true; booth.add(roof);
  // โลโก้พยาบาล/กากบาทสีทองขนาดใหญ่ที่หน้าป้อม
  const logoDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.08, 40), logoGold);
  logoDisc.rotation.x = Math.PI / 2; logoDisc.position.set(0, 2.62, 1.25); logoDisc.castShadow = true; booth.add(logoDisc);
  box(booth, 0.66, 1.82, 0.12, 0, 2.62, 1.32, crossGold, false);
  box(booth, 1.72, 0.62, 0.12, 0, 2.62, 1.33, crossGold, false);
  box(booth, 1.45, 0.3, 0.12, 0, 1.95, 1.2, houseWall, false);
  booth.position.set(0, 0, 0.25); gate.add(booth);
  addLabel(gate, 'ป้อมยาม', 2.15, 0.42, 0, 3.05, 0.35, '#7b2422', 'rgba(255,244,226,.98)');

  addLabel(gate, 'ออก  EXIT', 2.15, 0.42, 2.25, 3.18, -1.5, '#155c32', 'rgba(226,255,234,.98)');
  gate.position.set(exitX, 0, insideZ);
  parent.add(gate);
}

/* ---------------------------- nature ---------------------------- */
function buildRiver(parent) {
  const curve = new THREE.CatmullRomCurve3([
    [44, -190], [47, -120], [43, -62], [46, -22], [54, 0], [74, 10], [120, 6], [190, -8]
  ].map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const N = 140, pts = curve.getPoints(N);
  riverPts = pts.map((p, i) => ({ x: p.x, z: p.z, hw: 6.5 + 2 * Math.sin(i * 0.17) + (i > N * 0.55 ? 1.5 : 0) }));
  const strip = (extra, y, mat, vscale) => {
    const pos = [], uv = [], idx = [];
    let run = 0;
    riverPts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N, i + 1)];
      let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const nx = -tz, nz = tx, hw = p.hw + extra;
      if (i) run += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
      pos.push(p.x + nx * hw, y, p.z + nz * hw, p.x - nx * hw, y, p.z - nz * hw);
      uv.push(0, run / vscale, 1, run / vscale);
    });
    for (let i = 0; i < N; i++) {
      const L0 = i * 2, R0 = L0 + 1, L1 = L0 + 2, R1 = L0 + 3;
      idx.push(L0, L1, R0, R0, L1, R1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; parent.add(m);
    return m;
  };
  strip(1.6, -0.05, material('#8d7a58', 1), 10);
  waterTex = waterTexture();
  waterTex.repeat.set(2, 1);
  const wm = new THREE.MeshStandardMaterial({ map: waterTex, roughness: 0.18, metalness: 0.05, envMap: envTex, envMapIntensity: 0.95 });
  strip(0, -0.03, wm, 14);
}
function nearRiver(x, z, m = 3) {
  for (let i = 0; i < riverPts.length; i += 2) {
    const p = riverPts[i];
    if (Math.abs(p.x - x) < p.hw + m + 4 && Math.abs(p.z - z) < p.hw + m + 4 && Math.hypot(p.x - x, p.z - z) < p.hw + m) return true;
  }
  return false;
}
function blocked(x, z, m = 2) {
  for (const b of placedBlock) if (Math.abs(x - b.x) < b.w / 2 + m && Math.abs(z - b.z) < b.d / 2 + m) return true;
  if (x > -3 && x < 22 && z > -26 && z < -13) return true;                    // บ้านพักแพทย์
  if (x > 22 && x < 31 && z > 15 && z < 29) return true;                       // ลานจอดรถ
  if (x > 1 && x < 31 && z > 26 && z < 30) return true;
  if (x > 25 && x < 32 && z > -37 && z < -27) return true;                     // บ่อบำบัด
  for (const r of ROADS) for (let i = 0; i < r.pts.length - 1; i++) if (distSeg(x, z, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]) < ROAD_W / 2 + m) return true;
  if (z > 29.5 && z < 46) return true;                                         // ถนนใหญ่
  return false;
}
function treeField(parent, list, shadow) {
  const n = list.length;
  if (!n) return;
  const blobGeo = new THREE.SphereGeometry(1, 14, 10);
  const p = blobGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.16 * Math.sin(x * 4.1 + y * 2.3) * Math.cos(z * 3.7 + x * 1.9) + 0.08 * Math.sin(y * 7 + z * 5);
    p.setXYZ(i, x * k, y * k * 0.85, z * k);
  }
  blobGeo.computeVertexNormals();
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.34, 1, 7), material('#6b4c33', 0.95), n);
  const canopy = new THREE.InstancedMesh(blobGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), n * 3);
  const o = new THREE.Object3D(), col = new THREE.Color(), rand = rng('treefield' + n);
  list.forEach(([x, z, s0], i) => {
    const s = s0 * (0.85 + rand() * 0.6), th = 3.2 * s;
    o.position.set(x, th / 2, z); o.rotation.set(0, 0, 0); o.scale.set(s, th, s); o.updateMatrix(); trunks.setMatrixAt(i, o.matrix);
    const base = new THREE.Color().setHSL(0.26 + rand() * 0.06, 0.45 + rand() * 0.2, 0.26 + rand() * 0.1);
    for (let b = 0; b < 3; b++) {
      const r = (b === 0 ? 3 : 2.1) * s * (0.85 + rand() * 0.3);
      const ox = b === 0 ? 0 : (rand() - 0.5) * 3.2 * s, oz = b === 0 ? 0 : (rand() - 0.5) * 3.2 * s, oy = th + (b === 0 ? 1.7 : 0.9 + rand() * 1.4) * s;
      o.position.set(x + ox, oy, z + oz); o.rotation.set(0, rand() * 6, 0); o.scale.set(r, r, r); o.updateMatrix();
      canopy.setMatrixAt(i * 3 + b, o.matrix);
      col.copy(base).offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.07);
      canopy.setColorAt(i * 3 + b, col);
    }
  });
  trunks.castShadow = canopy.castShadow = shadow;
  trunks.receiveShadow = canopy.receiveShadow = shadow;
  parent.add(trunks, canopy);
}
function makeVillage(parent) {
  const rand = rng('village');
  const geo = gableGeometry(4.5, 6, 1.8, false, 0.4);
  const walls = ['#efe9df', '#e7dcc8', '#cfd8e0', '#f2e3d3', '#dfe6d3'], roofs = ['#a5442f', '#8c3b2e', '#5a6a82', '#b0522d', '#7b8591'];
  for (let i = 0; i < 70; i++) {
    const x = 70 + rand() * 110, z = -190 + rand() * 170;
    if (nearRiver(x, z, 10)) continue;
    const g = new THREE.Group();
    const wH = 2.6 + rand() * 1.2;
    box(g, 4.5, wH, 6, 0, wH / 2, 0, material(walls[Math.floor(rand() * walls.length)], 0.9));
    const r = new THREE.Mesh(geo, tileMaterial(roofs[Math.floor(rand() * roofs.length)])); r.position.y = wH; r.castShadow = false; g.add(r);
    g.position.set(x, 0, z); g.rotation.y = Math.floor(rand() * 2) * Math.PI / 2 + (rand() - 0.5) * 0.2;
    parent.add(g);
    placedBlock.push({ x, z, w: 9, d: 9 });
  }
}
function makeTrees(parent) {
  const rand = rng('trees');
  const site = [
    [-37, -12.5], [-19, 3], [-0.5, -1.5], [27, -8], [33, -8], [-22, -34], [-5, -35], [16, -33], [24, -37]
  ].map(([x, z]) => [x, z, 0.95]);
  for (let i = 0, tries = 0; i < 7 && tries < 600; tries++) {
    const x = SITE.x0 + 2 + rand() * (SITE.x1 - SITE.x0 - 4), z = SITE.z0 + 2 + rand() * (30 - SITE.z0 - 2);
    if (blocked(x, z, 5)) continue;
    site.push([x, z, 0.8 + rand() * 0.3]); i++;
  }
  treeField(parent, site, true);
  const forest = [];
  // ป่าโดยรอบให้อยู่ในกรอบพื้นที่ 350x350 และลดจำนวนลงเพื่อไม่ให้บังแผนผัง/ใช้ GPU เกินจำเป็น
  for (let i = 0, tries = 0; i < 220 && tries < 2200; tries++) {
    const x = (rand() - 0.5) * OUTER_MAP_WIDTH, z = -OUTER_MAP_DEPTH / 2 + rand() * OUTER_MAP_DEPTH;
    if (x > SITE.x0 - 4 && x < SITE.x1 + 4 && z > SITE.z0 - 4 && z < 34) continue;
    if (z > 26 && z < 48) continue;
    if (nearRiver(x, z, 2) || blocked(x, z, 1)) continue;
    if (x > 60 && x < 200 && z > -200 && z < -15 && rand() < 0.55) continue;   // เว้นที่ให้หมู่บ้าน
    forest.push([x, z, 1.1 + rand() * 0.6]); i++;
  }
  treeField(parent, forest, false);
}

/* ---------------------------- input / resize ---------------------------- */
const clampPh = (v) => Math.max(0.08, Math.min(1.48, v));
const clampR = (v) => Math.max(14, Math.min(320, v));
function pointerEnd(e) {
  pointers.delete(e.pointerId);
  if (pointers.size === 0) { drag.on = false; endLongPressPan(); }
  if (pointers.size < 2) pinch.d = 0;
}
function twoFinger() {
  const [a, b] = [...pointers.values()];
  return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
}
function panBy(dx, dy) {
  const h = Math.max(canvas.clientHeight, 1);
  const k = (2 * cam.r * Math.tan((FOV * Math.PI) / 360)) / h;
  const sx = Math.sin(cam.th), cz = Math.cos(cam.th);
  // กลับทิศเฉพาะแกนแนวตั้ง: ลากลง = เลื่อนมุมมองขึ้น, ลากขึ้น = เลื่อนลง
  cam.tx += -(cz * dx) * k + sx * dy * k;
  cam.tz += (sx * dx) * k + cz * dy * k;
  cam.tx = Math.max(-90, Math.min(90, cam.tx)); cam.tz = Math.max(-90, Math.min(90, cam.tz));
}
function pointerMove(e) {
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // ขยับนิ้วก่อนครบเวลากดค้าง = เป็นการลากหมุนธรรมดา ยกเลิกโหมดกดค้าง
  if (longPress.timer && !longPress.on
    && (Math.abs(e.clientX - drag.sx) > LONG_PRESS_SLOP || Math.abs(e.clientY - drag.sy) > LONG_PRESS_SLOP)) {
    cancelLongPress();
  }
  if (pointers.size >= 2) {
    const n = twoFinger();
    if (pinch.d > 0 && n.d > 0) {
      cam.tr = clampR(cam.tr * pinch.d / n.d);
      let da = n.a - pinch.a; da = Math.atan2(Math.sin(da), Math.cos(da));
      cam.tth += da;
      cam.th += da;
      cam.tx += 0; cam.tz += 0;
      panBy(n.cx - pinch.cx, n.cy - pinch.cy);
    }
    Object.assign(pinch, n); drag.moved = true; return;
  }
  if (!drag.on) return;
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 5) drag.moved = true;
  if (drag.pan) { panBy(dx, dy); return; }
  cam.tth -= dx * 0.0062; cam.tph = clampPh(cam.tph - dy * 0.0048);
  vel.th = -dx * 0.0062; vel.ph = -dy * 0.0048;
}
function pick(e) {
  if (kioskPinPlacementActive) { placeKioskNavigationStart(e); return; }
  const r = canvas.getBoundingClientRect();
  const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(v, camera);
  const hits = raycaster.intersectObjects(pickables, true);
  if (!hits.length) return;
  let o = hits[0].object;
  while (o && !o.userData.bid) o = o.parent;
  if (o) focusBuilding(o.userData.bid, true);
}
function resize() {
  if (!canvas || !camera || !renderer) return;
  const w = Math.max(canvas.clientWidth, 1), h = Math.max(canvas.clientHeight, 1);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

/* ---------------------------- focus / fade ---------------------------- */
function fadedOf(m) {
  let c = fadeMats.get(m);
  if (!c) {
    c = m.clone();
    c.transparent = true;
    c.userData.src = { o: m.opacity, ei: m.emissiveIntensity ?? 0, e: m.emissive ? m.emissive.clone() : null };
    fadeMats.set(m, c);
  }
  return c;
}
function setGroupFaded(group, on) {
  group.traverse((o) => {
    if (!o.material) return;
    if (on) {
      if (o.userData.origMat) return;
      o.userData.origMat = o.material;
      o.userData.origCast = o.castShadow;
      o.material = Array.isArray(o.material) ? o.material.map(fadedOf) : fadedOf(o.material);
      o.castShadow = false;
    } else if (o.userData.origMat) {
      o.material = o.userData.origMat;
      o.castShadow = o.userData.origCast;
      delete o.userData.origMat; delete o.userData.origCast;
    }
  });
  group.userData.faded = on;
}
function syncFade() {
  fade.applied = true;
  buildingGroups.forEach((g, id) => {
    const want = id !== selectedId;
    if (want !== !!g.userData.faded) setGroupFaded(g, want);
  });
}
function restoreAll() {
  buildingGroups.forEach((g) => { if (g.userData.faded) setGroupFaded(g, false); });
  fade.applied = false;
}
function updateFade(dt) {
  const t = fade.target;
  if (fade.f !== t) {
    fade.f += (t - fade.f) * Math.min(1, dt * 5);
    if (Math.abs(t - fade.f) < 0.01) fade.f = t;
  }
  if (t === 0 && fade.f === 0) { if (fade.applied) restoreAll(); return; }
  const f = fade.f;
  for (const c of fadeMats.values()) {
    const s = c.userData.src;
    c.opacity = s.o * (1 - 0.72 * f);
    c.depthWrite = f < 0.05;
    if (c.emissive && s.e) {
      c.emissive.copy(s.e).lerp(WHITE, f);
      c.emissiveIntensity = s.ei * (1 - f) + 0.32 * f;
    }
  }
}

/* ---------------------------- side panel UI ---------------------------- */
const UI_CSS = `
.hm3d-ui{position:absolute;inset:0;pointer-events:none;z-index:20;isolation:isolate;font-family:"Noto Sans Thai","Sarabun","Segoe UI",Tahoma,sans-serif;--hm-navy:#142b4d;--hm-muted:#64758b}
.hm3d-ui *{box-sizing:border-box}
.hm3d-ui button{font-family:inherit;touch-action:manipulation}
.hm3d-panel{position:absolute;z-index:2;top:12px;right:12px;bottom:12px;width:310px;display:flex;flex-direction:column;pointer-events:auto;
  background:rgba(250,252,255,.96);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  border:1px solid rgba(40,80,120,.14);border-radius:20px;box-shadow:0 12px 32px rgba(20,50,90,.18);overflow:hidden}
.hm3d-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:16px 16px 12px;color:var(--hm-navy);font-weight:800;font-size:21px;border-bottom:1px solid #e8edf3}
.hm3d-head small{flex-basis:100%;font-weight:600;font-size:14px;color:var(--hm-muted);white-space:normal}
.hm3d-list{position:relative;flex:1;min-height:0;overflow-y:auto;padding:8px 10px 12px;display:flex;flex-direction:column;gap:7px;scrollbar-width:thin;overscroll-behavior:contain}
.hm3d-sec{display:flex;align-items:center;min-height:42px;margin:12px 2px 3px;padding:8px 12px;border:1px solid #b9d9f2;border-left:5px solid #1673b8;border-radius:10px;background:linear-gradient(110deg,#dcefff 0%,#f2f9ff 100%);color:#123e5a;font-size:17px;font-weight:900;letter-spacing:.01em;line-height:1.3;box-shadow:0 3px 9px rgba(24,95,145,.14)}
.hm3d-card{all:unset;position:relative;z-index:1;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:11px;padding:10px 11px;min-height:58px;border-radius:14px;
  background:#fff;border:1px solid #e4eaf1;transition:border-color .15s,background .15s,box-shadow .15s;min-width:0}
.hm3d-card:hover{border-color:#f0a13b;background:#fffaf2}
.hm3d-card:focus-visible{outline:2px solid #2a6fdb;outline-offset:1px}
.hm3d-card.on{background:#fff3df;border-color:#f39a2b;box-shadow:inset 3px 0 #f39a2b}
.hm3d-num{flex:none;width:40px;height:40px;border-radius:12px;background:#eaf1f9;color:#244a78;font-weight:800;font-size:21px;display:grid;place-items:center}
.hm3d-card.on .hm3d-num{background:#f39a2b;color:#fff}
.hm3d-dot{flex:none;width:9px;height:9px;border-radius:50%;background:#a6b6c8;margin:0 13px}
.hm3d-card.on .hm3d-dot{background:#f39a2b}
.hm3d-txt{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
.hm3d-txt b{font-size:17px;color:#12284f;line-height:1.35;overflow-wrap:anywhere}
.hm3d-txt small{font-size:14px;color:#64758b;line-height:1.35;overflow-wrap:anywhere}
.hm3d-top{position:absolute;z-index:3;top:12px;left:12px;right:334px;display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap}
.hm3d-back,.hm3d-title{pointer-events:auto;border-radius:14px;box-shadow:0 6px 18px rgba(20,50,90,.18)}
.hm3d-back{position:relative;z-index:4;display:inline-flex;align-items:center;justify-content:center;min-height:42px;all:unset;box-sizing:border-box;cursor:pointer;padding:10px 15px;background:#142b4d;color:#fff;font-weight:700;font-size:17px}
.hm3d-back:hover{background:#1c3a70}
.hm3d-back:focus-visible{outline:2px solid #f39a2b;outline-offset:2px}
.hm3d-back[hidden],.hm3d-title[hidden]{display:none}
.hm3d-title{padding:10px 13px;background:rgba(255,255,255,.96);color:#12284f;font-weight:700;font-size:16px;max-width:100%;overflow-wrap:anywhere}
.hm3d-panel[hidden],.hm3d-dept-panel[hidden]{display:none!important}
.hm3d-dept-panel{position:absolute;z-index:5;top:12px;right:334px;bottom:12px;width:min(280px,max(220px,26vw));display:flex;flex-direction:column;pointer-events:auto;background:rgba(250,252,255,.97);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(40,80,120,.16);border-radius:20px;box-shadow:0 12px 32px rgba(20,50,90,.2);overflow:hidden;color:#142b4d}
.hm3d-ui.hm3d-ui-has-departments .hm3d-top{right:calc(334px + 292px)}
.hm3d-dept-head{display:flex;align-items:center;gap:10px;padding:12px;border-bottom:1px solid #e8edf3}
.hm3d-dept-overview,.hm3d-detail-back{flex:none;border:0;border-radius:10px;padding:8px 10px;background:#eaf1f9;color:#244a78;font-family:inherit;font-size:16px;font-weight:700;cursor:pointer;touch-action:manipulation}
.hm3d-dept-heading{display:flex;flex:1;min-width:0;flex-direction:column;gap:3px}
.hm3d-dept-building{font-size:20px;font-weight:850;line-height:1.35;overflow-wrap:anywhere}
.hm3d-dept-subtitle{font-size:14px;color:#64758b;line-height:1.35}
.hm3d-dept-list{flex:1;min-height:0;overflow-y:auto;padding:8px 10px 12px;overscroll-behavior:contain;scrollbar-width:thin}
.hm3d-floor-group{margin:0 0 9px}
.hm3d-floor-label{display:inline-flex;align-items:center;margin:9px 5px 8px;padding:6px 12px;border-left:4px solid #1266a0;border-radius:8px;background:linear-gradient(135deg,#e4f3fb,#d5eaf6);color:#123e5a;font-size:18px;font-weight:900;letter-spacing:.01em;line-height:1.25;box-shadow:0 2px 7px rgba(18,62,90,.16)}
.hm3d-dept-card{display:flex;width:100%;min-height:42px;align-items:center;text-align:left;margin:4px 0;padding:9px 11px;border:1px solid #e4eaf1;border-radius:12px;background:#fff;color:#12284f;font-family:inherit;font-size:16px;font-weight:650;line-height:1.4;cursor:pointer;touch-action:manipulation}
.hm3d-dept-card:hover,.hm3d-dept-card:focus-visible{border-color:#f0a13b;background:#fffaf2;outline:none}
.hm3d-dept-detail{flex:1;min-height:0;overflow-y:auto;padding:14px;overscroll-behavior:contain}
.hm3d-detail-kicker{margin:0 0 6px;color:#718198;font-size:14px;font-weight:800}
.hm3d-detail-name{margin:0 0 14px;color:#12284f;font-size:25px;font-weight:850;line-height:1.4;overflow-wrap:anywhere}
.hm3d-location-card{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 14px}
.hm3d-location-item{padding:10px;border:1px solid #e4eaf1;border-radius:12px;background:#fff}
.hm3d-location-item small{display:block;margin-bottom:4px;color:#718198;font-size:13px;font-weight:700}
.hm3d-location-item strong{display:block;color:#17365f;font-size:17px;line-height:1.4}
.hm3d-nav-note{margin:0 0 12px;color:#607189;font-size:14px;line-height:1.55}
.hm3d-navigate-button{display:flex;width:100%;min-height:50px;align-items:center;justify-content:center;gap:8px;border:0;border-radius:13px;background:#1476c8;color:#fff;font-family:inherit;font-size:18px;font-weight:800;cursor:pointer;touch-action:manipulation;box-shadow:0 6px 16px rgba(20,118,200,.22)}
.hm3d-navigate-button:hover{background:#0e63aa}
.hm3d-navigate-button:focus-visible,.hm3d-dept-overview:focus-visible,.hm3d-detail-back:focus-visible{outline:2px solid #f39a2b;outline-offset:2px}
.hm3d-nav-status{min-height:18px;margin:9px 0 0;color:#21734b;font-size:14px;line-height:1.45}
.hm3d-settings-button{pointer-events:auto;display:inline-grid;place-items:center;width:46px;height:46px;flex:none;border:1px solid rgba(255,255,255,.72);border-radius:50%;background:#fff;color:#17365f;box-shadow:0 6px 18px rgba(20,50,90,.2);font-family:inherit;font-size:24px;line-height:1;cursor:pointer;touch-action:manipulation}
.hm3d-settings-button:hover,.hm3d-settings-button[aria-pressed="true"]{background:#fff3df;border-color:#f39a2b;color:#a65b00}
.hm3d-settings-button:focus-visible,.hm3d-pin-cancel:focus-visible{outline:3px solid #f39a2b;outline-offset:2px}
.hm3d-pin-mode-banner{position:absolute;z-index:8;top:68px;left:50%;transform:translateX(-50%);display:flex;align-items:center;justify-content:center;gap:12px;max-width:min(680px,calc(100% - 24px));padding:12px 16px;border:1px solid #f0b45d;border-radius:14px;background:rgba(255,250,239,.97);box-shadow:0 8px 24px rgba(20,50,90,.2);color:#704410;font-size:16px;font-weight:750;line-height:1.4;pointer-events:auto}
.hm3d-pin-mode-banner[hidden],.hm3d-pin-cancel[hidden]{display:none!important}
.hm3d-pin-cancel{flex:none;border:0;border-radius:9px;padding:8px 12px;background:#17365f;color:#fff;font:inherit;font-size:14px;font-weight:750;cursor:pointer;touch-action:manipulation}
@media (max-width:900px){
  .hm3d-panel{display:none !important}
  .hm3d-panel.hm3d-panel-mobile-active{display:flex!important;top:auto;left:auto;right:8px;bottom:90px;width:calc((100vw - 24px)/2);height:220px;z-index:4}
  .hm3d-dept-panel{top:auto;left:8px;right:auto;bottom:90px;width:calc((100vw - 24px)/2);height:220px;max-height:calc(100dvh - 190px);border-radius:16px}
  .hm3d-ui.hm3d-ui-has-departments .hm3d-top{right:8px}
  .hm3d-head{flex:none;padding:9px 12px 7px;font-size:17px}
  .hm3d-head small{font-size:13px}
  .hm3d-list{flex:1 1 auto;height:auto;min-height:0;min-width:0;flex-direction:column;align-items:stretch;overflow-x:hidden;overflow-y:auto;padding:8px 8px 10px;gap:6px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
  .hm3d-sec{display:block;margin:5px 4px 1px;font-size:13px}
  .hm3d-card{flex:0 0 auto;width:100%;min-height:48px;height:auto;max-height:none;padding:8px;gap:7px;align-self:stretch}
  .hm3d-num{width:34px;height:34px;border-radius:10px;font-size:20px}
  .hm3d-dot{margin:0 11px}
  .hm3d-txt b{font-size:16px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .hm3d-txt small{font-size:13px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .hm3d-dept-list{padding:6px 7px 8px}
  .hm3d-dept-card{min-height:44px;margin:3px 0;padding:7px 8px;font-size:14px}
  .hm3d-top{z-index:5;top:max(8px,env(safe-area-inset-top));left:8px;right:8px;gap:6px;pointer-events:none}.hm3d-top>*{pointer-events:auto}
  .hm3d-back{padding:9px 12px;font-size:16px}
  .hm3d-title{font-size:14px;padding:9px 11px;max-width:calc(100vw - 120px)}
  .hm3d-settings-button{width:44px;height:44px;font-size:23px}
  .hm3d-pin-mode-banner{top:62px;left:8px;right:8px;max-width:none;transform:none;justify-content:space-between;padding:10px 12px;font-size:14px}
}
@media (max-width:380px){
  .hm3d-panel.hm3d-panel-mobile-active{height:200px}
  .hm3d-card{flex-basis:auto;width:100%}
}
@media (max-height:500px) and (max-width:900px){
  .hm3d-panel{height:112px}
  .hm3d-head{padding:5px 10px 3px}
  .hm3d-card{max-height:76px;padding:6px 8px}
  .hm3d-num{width:28px;height:28px}
}`;

function buildUI(opts = {}) {
  if (opts.ui === false || typeof document === 'undefined') return;
  const host = canvas.parentElement;
  if (!host) return;
  const u = { host, posFixed: false, cards: new Map() };
  if (getComputedStyle(host).position === 'static') { host.style.position = 'relative'; u.posFixed = true; }
  u.style = document.createElement('style'); u.style.textContent = UI_CSS; document.head.appendChild(u.style);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  u.root = el('div', 'hm3d-ui');

  const top = el('div', 'hm3d-top');
  u.back = el('button', 'hm3d-back', '← กลับภาพรวม'); u.back.type = 'button'; u.back.hidden = true;
  u.back.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); resetView(); });
  u.title = el('div', 'hm3d-title'); u.title.hidden = true;
  u.settingsButton = el('button', 'hm3d-settings-button', '⚙'); u.settingsButton.type = 'button';
  u.settingsButton.setAttribute('aria-label', 'ตั้งค่าจุดเริ่มต้นนำทางของตู้ KIOS');
  u.settingsButton.setAttribute('title', 'ตั้งค่าจุดเริ่มต้นนำทางของตู้ KIOS');
  u.settingsButton.setAttribute('aria-pressed', 'false');
  u.settingsButton.addEventListener('click', (event) => {
    event.preventDefault(); event.stopPropagation();
    if (kioskPinPlacementActive) { cancelKioskPinPlacement(); return; }
    if (window.parent === window) { showKioskPinMessage('เปิดแผนผังจากหน้า KIOS เพื่อยืนยัน HCODE และตั้งหมุด'); return; }
    window.parent.postMessage({ type: 'kios:map3d:request-kiosk-pin-auth' }, window.location.origin);
  });
  top.append(u.back, u.title, u.settingsButton);

  const panel = el('aside', 'hm3d-panel');
  const head = el('div', 'hm3d-head');
  head.append(el('span', '', 'อาคารและจุดบริการ'), el('small', '', 'ค้นหาแล้วแตะเพื่อนำทาง'));
  u.list = el('div', 'hm3d-list');
  const mkCard = (b, main) => {
    const card = el('button', 'hm3d-card'); card.type = 'button';
    const txt = el('span', 'hm3d-txt'); txt.append(el('b', '', b.n));
    if (b.sub) txt.append(el('small', '', b.sub));
    card.append(main ? el('span', 'hm3d-num', String(b.num)) : el('span', 'hm3d-dot'), txt);
    card.addEventListener('click', () => focusBuilding(b.id, true));
    u.cards.set(b.id, card);
    return card;
  };
  const mains = BUILDINGS.filter((b) => b.num).sort((a, b) => a.num - b.num);
  const others = KIOSK_SERVICE_POINTS;
  u.list.append(el('div', 'hm3d-sec', 'อาคารหลัก'), ...mains.map((b) => mkCard(b, true)));
  u.list.append(el('div', 'hm3d-sec', 'จุดบริการ'), ...others.map((b) => mkCard(b, false)));
  panel.append(head, u.list);
  u.panel = panel;
  u.departmentPanel = el('aside', 'hm3d-dept-panel'); u.departmentPanel.hidden = true;
  u.departmentPanel.setAttribute('aria-label', 'แผนกภายในอาคาร');
  const deptHead = el('div', 'hm3d-dept-head');
  u.deptOverview = el('button', 'hm3d-dept-overview', '← ภาพรวม'); u.deptOverview.type = 'button';
  u.deptOverview.addEventListener('click', () => resetView());
  const deptHeading = el('div', 'hm3d-dept-heading');
  u.deptBuildingTitle = el('strong', 'hm3d-dept-building', '');
  u.deptSubtitle = el('small', 'hm3d-dept-subtitle', 'เลือกแผนกเพื่อดูตำแหน่ง');
  deptHeading.append(u.deptBuildingTitle, u.deptSubtitle);
  deptHead.append(u.deptOverview, deptHeading);
  u.deptList = el('div', 'hm3d-dept-list');
  u.deptDetail = el('section', 'hm3d-dept-detail'); u.deptDetail.hidden = true;
  u.departmentPanel.append(deptHead, u.deptList, u.deptDetail);
  u.pinModeBanner = el('div', 'hm3d-pin-mode-banner'); u.pinModeBanner.hidden = true;
  u.pinModeBanner.setAttribute('role', 'status'); u.pinModeBanner.setAttribute('aria-live', 'polite');
  u.pinModeMessage = el('span', '', '');
  u.pinModeCancel = el('button', 'hm3d-pin-cancel', 'ยกเลิก'); u.pinModeCancel.type = 'button';
  u.pinModeCancel.addEventListener('click', cancelKioskPinPlacement);
  u.pinModeBanner.append(u.pinModeMessage, u.pinModeCancel);
  u.root.append(top, panel, u.departmentPanel, u.pinModeBanner);
  host.appendChild(u.root);
  ui = u;
}

const KIOS_NAVIGATION_START_KEY = 'kios_hospital_map3d_navigation_start';
function showKioskPinMessage(message, allowCancel = false) {
  if (!ui?.pinModeBanner) return;
  ui.pinModeMessage.textContent = message;
  ui.pinModeCancel.hidden = !allowCancel;
  ui.pinModeBanner.hidden = false;
}
function setKioskPinMode(active) {
  kioskPinPlacementActive = Boolean(active);
  if (canvas) canvas.style.cursor = kioskPinPlacementActive ? 'crosshair' : '';
  if (ui?.settingsButton) {
    ui.settingsButton.setAttribute('aria-pressed', String(kioskPinPlacementActive));
    ui.settingsButton.setAttribute('aria-label', kioskPinPlacementActive ? 'ยกเลิกการปักหมุดตำแหน่ง KIOS' : 'ตั้งค่าจุดเริ่มต้นนำทางของตู้ KIOS');
    ui.settingsButton.title = kioskPinPlacementActive ? 'ยกเลิกการปักหมุด' : 'ตั้งค่าจุดเริ่มต้นนำทางของตู้ KIOS';
  }
}
function beginKioskPinPlacement() {
  if (!scene || !canvas || !ui) return;
  setKioskPinMode(true);
  showKioskPinMessage('แตะตำแหน่งตู้ KIOS บนพื้นหรือบนตัวอาคาร เพื่อบันทึกเป็นจุดเริ่มต้นลูกศร', true);
}
function cancelKioskPinPlacement() {
  setKioskPinMode(false);
  if (ui?.pinModeBanner) ui.pinModeBanner.hidden = true;
}
function isKioskStartWithinHospital(point) {
  const scale = geoTransform?.calibration?.scaleSceneUnitsPerMeter;
  if (!Number.isFinite(scale) || scale <= 0) return Number.isFinite(point.x) && Number.isFinite(point.z) && Math.abs(point.x) < 500 && Math.abs(point.z) < 500;
  const radius = HOSPITAL_GEOFENCE_RADIUS_M * scale;
  return Math.hypot(point.x - geoTransform.centerX, point.z - geoTransform.centerZ) <= radius;
}
function drawKioskStartMarker() {
  if (!scene) return;
  if (kioskStartMarker) {
    (mapRoot || scene).remove(kioskStartMarker);
    const materials = new Set();
    kioskStartMarker.traverse((object) => { object.geometry?.dispose?.(); if (object.material) materials.add(object.material); });
    materials.forEach((material) => material.dispose?.());
  }
  kioskStartMarker = null;
  if (!kioskNavigationStart) return;
  const marker = new THREE.Group();
  marker.name = 'kiosk-navigation-start-marker';
  const material = new THREE.MeshBasicMaterial({ color: 0xff8a00, depthTest: false, depthWrite: false, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.78, 1.02, 32), material);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.08; ring.renderOrder = 1004;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 1.05, 12), material);
  stem.position.y = 0.62; stem.renderOrder = 1004;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.36, 16, 12), material);
  head.position.y = 1.28; head.renderOrder = 1004;
  marker.add(ring, stem, head);
  marker.position.set(kioskNavigationStart.x, 0, kioskNavigationStart.z);
  (mapRoot || scene).add(marker);
  kioskStartMarker = marker;
}
function loadKioskNavigationStart() {
  kioskNavigationStart = null;
  try {
    const value = JSON.parse(localStorage.getItem(KIOS_NAVIGATION_START_KEY) || 'null');
    const point = { x: Number(value?.x), z: Number(value?.z) };
    if (Number.isFinite(point.x) && Number.isFinite(point.z) && isKioskStartWithinHospital(point)) kioskNavigationStart = point;
  } catch {}
  drawKioskStartMarker();
}
function placeKioskNavigationStart(event) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const ground = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02), new THREE.Vector3());
  const buildingHits = raycaster.intersectObjects(pickables, true);
  const groundDistance = ground ? raycaster.ray.origin.distanceTo(ground) : Infinity;
  const buildingHit = buildingHits[0] && buildingHits[0].distance < groundDistance - 0.35 ? buildingHits[0] : null;
  if (!ground && !buildingHit) { showKioskPinMessage('เลือกตำแหน่งบนพื้นหรือบนอาคารที่มองเห็นได้', true); return; }
  const selectedPoint = buildingHit?.point ?? ground;
  const point = { x: selectedPoint.x, z: selectedPoint.z };
  if (!isKioskStartWithinHospital(point)) { showKioskPinMessage('จุดปักหมุดต้องอยู่ภายในพื้นที่โรงพยาบาล', true); return; }
  try { localStorage.setItem(KIOS_NAVIGATION_START_KEY, JSON.stringify({ x: Number(point.x.toFixed(3)), z: Number(point.z.toFixed(3)) })); }
  catch { showKioskPinMessage('บันทึกหมุดไม่ได้ กรุณาตรวจสอบพื้นที่จัดเก็บของเบราว์เซอร์', true); return; }
  kioskNavigationStart = point;
  drawKioskStartMarker();
  setKioskPinMode(false);
  showKioskPinMessage('บันทึกหมุดตู้ KIOS แล้ว ลูกศรจะเริ่มจากตำแหน่งนี้', false);
  window.setTimeout(() => { if (ui?.pinModeBanner && !kioskPinPlacementActive) ui.pinModeBanner.hidden = true; }, 3500);
  if (navigationTargetId) {
    updateNavigationRoute(navigationTargetId, false);
    const routeStatus = ui?.deptDetail?.querySelector('.hm3d-nav-status');
    if (routeStatus) routeStatus.textContent = 'ลูกศรเริ่มจากหมุดตำแหน่งตู้ KIOS ไปยังอาคารนี้';
  }
}

function uiShowDepartmentList(number) {
  if (!ui) return;
  const directory = DIRECTORY_BUILDINGS[number];
  if (!directory) return;
  ui.departmentPanel.hidden = false;
  ui.panel.hidden = false;
  ui.panel.classList.add('hm3d-panel-mobile-active');
  ui.root.classList.add('hm3d-ui-has-departments');
  ui.deptBuildingTitle.textContent = directory.name;
  ui.deptSubtitle.textContent = 'เลือกแผนกเพื่อดูชั้นและรายละเอียด';
  ui.deptList.hidden = false;
  ui.deptDetail.hidden = true;
  ui.deptList.replaceChildren();
  const entries = searchDirectory(`อาคาร ${number}`, 100);
  for (const floor of directory.floors) {
    const onFloor = entries.filter((entry) => entry.floor === floor.key);
    if (!onFloor.length) continue;
    const group = document.createElement('section'); group.className = 'hm3d-floor-group';
    const label = document.createElement('div'); label.className = 'hm3d-floor-label';
    label.textContent = floor.key === 'G' ? 'ชั้น G · ชั้นล่าง' : `ชั้น ${floor.key}`;
    group.append(label);
    for (const entry of onFloor) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'hm3d-dept-card'; button.textContent = entry.name;
      button.addEventListener('click', () => showDepartment(entry));
      group.append(button);
    }
    ui.deptList.append(group);
  }
}

function uiShowDepartmentDetail(entry) {
  if (!ui) return;
  ui.departmentPanel.hidden = false;
  ui.panel.hidden = false;
  ui.panel.classList.add('hm3d-panel-mobile-active');
  ui.root.classList.add('hm3d-ui-has-departments');
  ui.deptBuildingTitle.textContent = entry.name;
  const floorLabel = entry.floor === 'G' ? 'ชั้น G (ชั้นล่าง)' : entry.floorLabel;
  ui.deptSubtitle.textContent = `${entry.buildingName} · ${floorLabel}`;
  ui.deptList.hidden = true;
  ui.deptDetail.hidden = false;
  ui.deptDetail.replaceChildren();
  const el = (tag, cls, text) => { const node = document.createElement(tag); node.className = cls; if (text != null) node.textContent = text; return node; };
  const back = el('button', 'hm3d-detail-back', '← กลับรายการแผนก'); back.type = 'button';
  back.addEventListener('click', () => uiShowDepartmentList(entry.building));
  const kicker = el('p', 'hm3d-detail-kicker', 'ตำแหน่งตามแผนผังโรงพยาบาล');
  const name = el('h3', 'hm3d-detail-name', entry.name);
  const location = el('div', 'hm3d-location-card');
  const buildingItem = el('div', 'hm3d-location-item'); buildingItem.append(el('small', '', 'อาคาร'), el('strong', '', entry.buildingName));
  const floorItem = el('div', 'hm3d-location-item'); floorItem.append(el('small', '', 'ชั้น'), el('strong', '', floorLabel));
  location.append(buildingItem, floorItem);
  const note = el('p', 'hm3d-nav-note', 'เส้นทางบนแผนที่จะแสดงไปยังอาคารที่ตั้งของแผนก หากตั้งหมุด KIOS ไว้ ลูกศรจะเริ่มจากหมุดนั้น มิฉะนั้นจะใช้ตำแหน่งของคุณหรือทางเข้าหลัก');
  const navigate = el('button', 'hm3d-navigate-button', 'แสดงเส้นทางนำทาง'); navigate.type = 'button'; navigate.setAttribute('aria-pressed', 'false');
  const status = el('p', 'hm3d-nav-status', ''); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  navigate.addEventListener('click', () => {
    clearNavigationRoute(true);
    updateNavigationRoute(`b${entry.building}`, true);
    navigate.textContent = 'กำลังแสดงลูกศรนำทาง';
    navigate.setAttribute('aria-pressed', 'true');
    status.textContent = kioskNavigationStart
      ? 'ลูกศรเริ่มจากหมุดตำแหน่งตู้ KIOS ไปยังอาคารนี้'
      : lastUserLocalPosition && userLocationGroup?.visible
        ? 'ลูกศรแสดงเส้นทางจากตำแหน่งของคุณไปยังอาคารนี้'
        : 'ลูกศรแสดงเส้นทางจากทางเข้าหลักไปยังอาคารนี้';
  });
  ui.deptDetail.append(back, kicker, name, location, note, navigate, status);
}

function uiSync() {
  if (!ui) return;
  ui.cards.forEach((c, id) => c.classList.toggle('on', id === selectedId));
  const b = selectedId && BYID.get(selectedId);
  const hasDepartments = !!(b?.num && DIRECTORY_BUILDINGS[b.num]);
  ui.departmentPanel.hidden = !hasDepartments;
  ui.panel.hidden = false;
  ui.panel.classList.toggle('hm3d-panel-mobile-active', hasDepartments);
  ui.root.classList.toggle('hm3d-ui-has-departments', hasDepartments);
  ui.back.hidden = !b; ui.title.hidden = !b;
  if (!b) {
    ui.deptList.replaceChildren();
    ui.deptDetail.hidden = true;
    return;
  }
  ui.title.textContent = b.sub ? `${b.n} · ${b.sub}` : b.n;
  if (hasDepartments) uiShowDepartmentList(b.num);
  else { ui.deptList.replaceChildren(); ui.deptDetail.hidden = true; }
  const c = ui.cards.get(selectedId);
  if (c) {
    ui.list.scrollTo({ top: Math.max(0, c.offsetTop - (ui.list.clientHeight - c.offsetHeight) / 2), behavior: 'smooth' });
  }
}
function shiftCameraForBuildingList() {
  if (!ui || !ui.panel || !canvas) return;
  let shiftPixels;
  if (window.matchMedia('(max-width:900px)').matches) {
    shiftPixels = Math.min(48, canvas.clientWidth * 0.08);
  } else {
    const panelEdge = Math.max(0, ui.departmentPanel.offsetLeft);
    const desiredCenter = panelEdge * 0.45;
    shiftPixels = Math.max(32, Math.min(canvas.clientWidth * 0.2, canvas.clientWidth / 2 - desiredCenter));
  }
  const worldPerPixel = (2 * cam.tr * Math.tan(FOV * Math.PI / 360)) / Math.max(canvas.clientHeight, 1);
  const shift = shiftPixels * worldPerPixel;
  cam.tx += Math.cos(cam.th) * shift;
  cam.tz -= Math.sin(cam.th) * shift;
}
function destroyUI() {
  if (!ui) return;
  ui.root.remove(); ui.style.remove();
  if (ui.posFixed) ui.host.style.position = '';
  ui = null;
}

/* ---------------------------- public API ---------------------------- */
function buildGeoBoundary() {
  if (!scene || !geoTransform) return;
  if (geoBoundaryGroup) {
    (mapRoot || scene).remove(geoBoundaryGroup);
    geoBoundaryGroup.traverse((o) => { o.geometry?.dispose?.(); if (o.material) o.material.dispose?.(); });
  }
  const radius = HOSPITAL_GEOFENCE_RADIUS_M * geoTransform.calibration.scaleSceneUnitsPerMeter;
  geoBoundaryGroup = new THREE.Group();
  geoBoundaryGroup.name = 'hospital-geofence-150m';
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(Math.max(0, radius - 0.16), radius, 128),
    new THREE.MeshBasicMaterial({ color: 0x22a06b, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(geoTransform.centerX, 0.045, geoTransform.centerZ);
  ring.renderOrder = 4;
  geoBoundaryGroup.add(ring);
  (mapRoot || scene).add(geoBoundaryGroup);
}

function makeGeoAreas(parent) {
  const item = SERVICE_POINTS.find((p) => p.id === 'multipurpose');
  const corners = GEO_AREA_FOOTPRINTS.multipurpose;
  if (!item || !corners) return;
  const hull = convexHullXZ(corners.map(([lat, lon]) => latLonToLocal3D(lat, lon)));
  const shape = new THREE.Shape();
  hull.forEach((p, i) => {
    const x = p.x - item.x, y = item.z - p.z;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  });
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color: 0x42a86b, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
  const group = new THREE.Group();
  group.name = 'geo-area-multipurpose';
  group.position.set(item.x, 0.075, item.z);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 5;
  group.add(mesh);
  group.userData.bid = item.id;
  parent.add(group);
  pickables.push(group);
  BYID.set(item.id, item);
  buildingGroups.set(item.id, group);
  placedBlock.push(item);
  addLabel(parent, item.n, 5.2, 0.82, item.x, 1.15, item.z, '#1b663a', 'rgba(239,255,245,.94)');
}

function setMyLocationStatus(message) {
  const status = document.getElementById('hospital-my-location-status');
  if (status) status.textContent = message;
}

// กึ่งกลางจากหมุดอ้างอิง 4 มุมเขต รพ. — ใช้เป็นจุดหมายปักหมุดนำทางใน Google Maps
const HOSPITAL_GEO_CENTER = (() => {
  const pts = WARIN_GEO_REFERENCE_POINTS;
  return {
    lat: pts.reduce((sum, p) => sum + p.lat, 0) / pts.length,
    lon: pts.reduce((sum, p) => sum + p.lon, 0) / pts.length
  };
})();

function hideOutOfAreaPrompt() {
  const box = document.getElementById('hospital-out-of-area');
  if (box) box.hidden = true;
}

function showOutOfAreaPrompt(distanceKm) {
  const box = document.getElementById('hospital-out-of-area');
  if (!box) return;
  const distance = document.getElementById('hospital-out-of-area-distance');
  if (distance) distance.textContent = `${distanceKm} กิโลเมตร`;
  box.hidden = false;
}

function openHospitalDirections() {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${HOSPITAL_GEO_CENTER.lat.toFixed(6)},${HOSPITAL_GEO_CENTER.lon.toFixed(6)}&travelmode=driving`;
  window.open(url, '_blank', 'noopener');
}

function ensureUserLocationModel() {
  if (userLocationGroup) return;
  userLocationGroup = new THREE.Group();
  userLocationGroup.name = 'my-location-user-avatar';
  const avatar = buildAvatar({ gender: 'm', ageGroup: 'adult', device: 'walk', shirt: '#2563eb', pants: 'navy', hairStyle: 'short' });
  avatar.scale.setScalar(1.35);
  avatar.position.y = 0.06;
  userLocationGroup.add(avatar);
  userAccuracyRing = new THREE.Mesh(
    new THREE.RingGeometry(0.86, 1, 48),
    new THREE.MeshBasicMaterial({ color: 0xef2020, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false })
  );
  userAccuracyRing.rotation.x = -Math.PI / 2;
  userAccuracyRing.position.y = 0.035;
  userLocationGroup.add(userAccuracyRing);

  // Red halo around the user's body and a vertical beacon extending above the tallest model.
  userRedHalo = new THREE.Mesh(
    new THREE.TorusGeometry(0.78, 0.055, 8, 48),
    new THREE.MeshBasicMaterial({ color: 0xff1717, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false })
  );
  userRedHalo.rotation.x = Math.PI / 2;
  userRedHalo.position.y = 0.82;
  userRedHalo.renderOrder = 1000;
  userLocationGroup.add(userRedHalo);
  userBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.42, 29, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthTest: false, depthWrite: false })
  );
  userBeam.position.y = 15.35;
  userBeam.renderOrder = 999;
  userLocationGroup.add(userBeam);
  userBeamCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 29, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff5555, transparent: true, opacity: 0.88, depthTest: false, depthWrite: false })
  );
  userBeamCore.position.y = 15.35;
  userBeamCore.renderOrder = 1000;
  userLocationGroup.add(userBeamCore);
  userPulseRings = [0, 0.5].map((phase) => {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.075, 6, 24),
      new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false })
    );
    ring.rotation.x = Math.PI / 2;
    ring.renderOrder = 1000;
    ring.userData.phase = phase;
    userLocationGroup.add(ring);
    return ring;
  });

  userCoordinateCanvas = document.createElement('canvas');
  userCoordinateCanvas.width = 1120;
  userCoordinateCanvas.height = 270;
  userCoordinateContext = userCoordinateCanvas.getContext('2d');
  const labelTexture = new THREE.CanvasTexture(userCoordinateCanvas);
  labelTexture.colorSpace = THREE.SRGBColorSpace;
  const labelMaterial = new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  userCoordinateSprite = new THREE.Sprite(labelMaterial);
  userCoordinateSprite.scale.set(19.5, 4.7, 1);
  userCoordinateSprite.position.set(0, 32.2, 0);
  userCoordinateSprite.renderOrder = 1001;
  userLocationGroup.add(userCoordinateSprite);
  userLocationGroup.visible = false;
  (mapRoot || scene).add(userLocationGroup);
}

function pointInPolygonXZ(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    const crosses = (a.z > point.z) !== (b.z > point.z)
      && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z || 1e-12) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function buildingContextLabel(local) {
  let closest = null;
  for (const [id, corners] of Object.entries(GEO_PLACE_FOOTPRINTS)) {
    const building = BUILDINGS.find((item) => item.id === id);
    if (!building?.n) continue;
    const polygon = corners.map(([lat, lon]) => latLonToLocal3D(lat, lon));
    if (pointInPolygonXZ(local, polygon)) return `บริเวณ ${building.n}`;
    const center = polygon.reduce((sum, point) => ({ x: sum.x + point.x / polygon.length, z: sum.z + point.z / polygon.length }), { x: 0, z: 0 });
    const distance = Math.hypot(local.x - center.x, local.z - center.z);
    if (!closest || distance < closest.distance) closest = { name: building.n, distance };
  }
  if (closest && closest.distance <= 18) return `บริเวณใกล้ ${closest.name}`;
  return 'บริเวณพื้นที่โรงพยาบาล';
}

function updateUserCoordinateIcon(lat, lon, local) {
  if (!userCoordinateContext || !userCoordinateSprite) return;
  const ctx = userCoordinateContext;
  const canvas = userCoordinateCanvas;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255,255,255,.97)';
  ctx.strokeStyle = '#ef2020';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 34);
  ctx.fill();
  ctx.stroke();
  // Red map-pin icon with a white center.
  ctx.fillStyle = '#ef2020';
  ctx.beginPath();
  ctx.moveTo(60, 142); ctx.bezierCurveTo(47, 115, 30, 91, 30, 65);
  ctx.arc(60, 65, 30, Math.PI, 0, false);
  ctx.bezierCurveTo(90, 91, 73, 115, 60, 142);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(60, 65, 11, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#b91c1c';
  ctx.font = '800 48px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('ตำแหน่งของคุณ', 120, 64, canvas.width - 150);
  ctx.fillStyle = '#7f1d1d';
  ctx.font = '700 38px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
  ctx.fillText(buildingContextLabel(local), 120, 142, canvas.width - 150);
  ctx.fillStyle = '#344054';
  ctx.font = '700 28px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
  ctx.fillText(`ละติจูด ${lat.toFixed(6)}   ลองจิจูด ${lon.toFixed(6)}`, 120, 220, canvas.width - 150);
  userCoordinateSprite.material.map.needsUpdate = true;
}

function metersFromGeoCenter(lat, lon) {
  const radii = localWgs84Radii(geoTransform.phi0);
  const east = radii.east * THREE.MathUtils.degToRad(lon - geoTransform.lon0) - geoTransform.e0;
  const north = radii.north * THREE.MathUtils.degToRad(lat - geoTransform.lat0) - geoTransform.n0;
  return Math.hypot(east, north);
}

function roadKey(x, z) { return `${x.toFixed(3)},${z.toFixed(3)}`; }
function roadCross(ax, az, bx, bz) { return ax * bz - az * bx; }
function getNavigationRoadGraph() {
  if (navigationRoadGraph) return navigationRoadGraph;
  const segments = [];
  ROADS.forEach((road) => {
    for (let i = 0; i < road.pts.length - 1; i++) {
      const [x1, z1] = road.pts[i], [x2, z2] = road.pts[i + 1];
      segments.push({ a: { x: x1, z: z1 }, b: { x: x2, z: z2 }, cuts: [0, 1] });
    }
  });
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) {
    const a = segments[i].a, b = segments[i].b, c = segments[j].a, d = segments[j].b;
    const rx = b.x - a.x, rz = b.z - a.z, sx = d.x - c.x, sz = d.z - c.z;
    const denom = roadCross(rx, rz, sx, sz);
    if (Math.abs(denom) < 1e-8) continue;
    const qx = c.x - a.x, qz = c.z - a.z;
    const t = roadCross(qx, qz, sx, sz) / denom, u = roadCross(qx, qz, rx, rz) / denom;
    if (t >= -1e-8 && t <= 1 + 1e-8 && u >= -1e-8 && u <= 1 + 1e-8) {
      segments[i].cuts.push(Math.max(0, Math.min(1, t)));
      segments[j].cuts.push(Math.max(0, Math.min(1, u)));
    }
  }
  const graph = new Map();
  const ensure = (x, z) => {
    const id = roadKey(x, z);
    if (!graph.has(id)) graph.set(id, { id, x, z, edges: [] });
    return graph.get(id);
  };
  const connect = (a, b) => {
    if (a.id === b.id) return;
    const length = Math.hypot(a.x - b.x, a.z - b.z);
    if (!a.edges.some((edge) => edge.to === b.id)) a.edges.push({ to: b.id, length });
    if (!b.edges.some((edge) => edge.to === a.id)) b.edges.push({ to: a.id, length });
  };
  segments.forEach((segment) => {
    const cuts = [...new Set(segment.cuts.map((t) => Math.round(t * 1e8) / 1e8))].sort((a, b) => a - b);
    const nodes = cuts.map((t) => ensure(segment.a.x + (segment.b.x - segment.a.x) * t, segment.a.z + (segment.b.z - segment.a.z) * t));
    for (let i = 0; i < nodes.length - 1; i++) connect(nodes[i], nodes[i + 1]);
  });
  navigationRoadGraph = graph;
  return graph;
}

function nearestRoadProjections(graph, point, limit = 8) {
  const candidates = [];
  for (const node of graph.values()) for (const edge of node.edges) {
    if (node.id > edge.to) continue;
    const other = graph.get(edge.to);
    if (!other) continue;
    const dx = other.x - node.x, dz = other.z - node.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-8) continue;
    const t = Math.max(0, Math.min(1, ((point.x - node.x) * dx + (point.z - node.z) * dz) / lengthSquared));
    const x = node.x + dx * t, z = node.z + dz * t;
    const distance = Math.hypot(point.x - x, point.z - z);
    const edgeKey = node.id < other.id ? `${node.id}|${other.id}` : `${other.id}|${node.id}`;
    candidates.push({ x, z, distance, a: node.id, b: other.id, edgeKey });
  }
  if (!candidates.length) return [];
  candidates.sort((a, b) => a.distance - b.distance);
  // Keep several nearby road entries so a locally-nearest but disconnected/awkward segment cannot force a long detour.
  const maxAccessDistance = candidates[0].distance + Math.max(8, candidates[0].distance * 0.35);
  return candidates.filter((candidate) => candidate.distance <= maxAccessDistance).slice(0, limit);
}

function calculateNavigationPath(start, destination) {
  const base = getNavigationRoadGraph();
  const graph = new Map([...base].map(([id, node]) => [id, { ...node, edges: node.edges.map((edge) => ({ ...edge })) }]));
  const ensure = (id, x, z) => {
    if (!graph.has(id)) graph.set(id, { id, x, z, edges: [] });
    return graph.get(id);
  };
  const connect = (a, b, length) => {
    if (a.id === b.id) return;
    a.edges.push({ to: b.id, length }); b.edges.push({ to: a.id, length });
  };
  const attach = (point, key) => {
    const projections = nearestRoadProjections(base, point);
    if (!projections.length) return null;
    const source = ensure(`@${key}`, point.x, point.z);
    const snaps = projections.map((projection, index) => {
      const snap = ensure(`@${key}-snap-${index}`, projection.x, projection.z);
      connect(source, snap, projection.distance);
      const a = graph.get(projection.a), b = graph.get(projection.b);
      connect(snap, a, Math.hypot(projection.x - a.x, projection.z - a.z));
      connect(snap, b, Math.hypot(projection.x - b.x, projection.z - b.z));
      return { node: snap, edgeKey: projection.edgeKey };
    });
    return { node: source, snaps };
  };
  const source = attach(start, 'source'), target = attach(destination, 'target');
  if (!source || !target) return { points: [start, destination], length: Math.hypot(start.x - destination.x, start.z - destination.z) };
  // If both endpoints project onto the same road segment, connect their projections directly along that segment.
  for (const from of source.snaps) for (const to of target.snaps) {
    if (from.edgeKey === to.edgeKey) connect(from.node, to.node, Math.hypot(from.node.x - to.node.x, from.node.z - to.node.z));
  }

  const sourceId = source.node.id, targetId = target.node.id;
  const distances = new Map([[sourceId, 0]]), previous = new Map(), pending = new Set(graph.keys());
  while (pending.size) {
    let current = null, best = Infinity;
    for (const id of pending) { const d = distances.get(id) ?? Infinity; if (d < best) { best = d; current = id; } }
    if (current == null || !Number.isFinite(best)) break;
    if (current === targetId) break;
    pending.delete(current);
    for (const edge of graph.get(current).edges) {
      if (!pending.has(edge.to)) continue;
      const next = best + edge.length;
      if (next < (distances.get(edge.to) ?? Infinity)) { distances.set(edge.to, next); previous.set(edge.to, current); }
    }
  }
  if (!distances.has(targetId)) return { points: [start, destination], length: Math.hypot(start.x - destination.x, start.z - destination.z) };
  const ids = [targetId];
  while (ids[0] !== sourceId) { const prev = previous.get(ids[0]); if (!prev) return { points: [start, destination], length: Math.hypot(start.x - destination.x, start.z - destination.z) }; ids.unshift(prev); }
  const points = ids.map((id) => graph.get(id)).map((p) => new THREE.Vector3(p.x, 0.22, p.z));
  points[0].set(start.x, 0.22, start.z); points[points.length - 1].set(destination.x, 0.22, destination.z);
  let length = 0;
  for (let i = 1; i < points.length; i++) length += points[i].distanceTo(points[i - 1]);
  return { points, length };
}

function clearNavigationRoute(clearTarget = false) {
  if (navigationRouteGroup) {
    (mapRoot || scene)?.remove(navigationRouteGroup);
    navigationRouteGroup.traverse((object) => { object.geometry?.dispose?.(); if (object.material) object.material.dispose?.(); });
  }
  navigationRouteGroup = null;
  navigationMarkerRing = null;
  navigationArrowMarkers = [];
  navigationRoutePoints = [];
  navigationRouteCumulative = [];
  navigationRouteLength = 0;
  if (clearTarget) navigationTargetId = null;
}

function updateNavigationArrowAnimation(timeSeconds) {
  if (!navigationArrowMarkers.length || navigationRouteLength < 0.1) return;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const sample = (distance) => {
    const d = ((distance % navigationRouteLength) + navigationRouteLength) % navigationRouteLength;
    let segment = 1;
    while (segment < navigationRouteCumulative.length - 1 && navigationRouteCumulative[segment] < d) segment++;
    const start = navigationRoutePoints[segment - 1], end = navigationRoutePoints[segment];
    const length = navigationRouteCumulative[segment] - navigationRouteCumulative[segment - 1];
    const t = length > 1e-6 ? (d - navigationRouteCumulative[segment - 1]) / length : 0;
    return { x: start.x + (end.x - start.x) * t, z: start.z + (end.z - start.z) * t };
  };
  for (const marker of navigationArrowMarkers) {
    const previousTime = marker.userData.lastAnimationTime;
    const dt = Number.isFinite(previousTime) ? Math.min(0.05, Math.max(0, timeSeconds - previousTime)) : 0;
    marker.userData.lastAnimationTime = timeSeconds;
    const speed = reducedMotion ? 1.8 : 2.8;
    const distance = ((timeSeconds * speed + marker.userData.phase * navigationRouteLength) % navigationRouteLength + navigationRouteLength) % navigationRouteLength;
    const position = sample(distance), lookAhead = sample(distance + Math.min(2.4, navigationRouteLength * 0.1));
    marker.position.set(position.x, 0.8, position.z);
    const targetHeading = Math.atan2(lookAhead.x - position.x, lookAhead.z - position.z);
    if (!Number.isFinite(marker.userData.heading)) marker.userData.heading = targetHeading;
    else {
      const turn = Math.atan2(Math.sin(targetHeading - marker.userData.heading), Math.cos(targetHeading - marker.userData.heading));
      marker.userData.heading += turn * (1 - Math.exp(-dt * 8));
    }
    marker.rotation.y = marker.userData.heading;
    const pulse = reducedMotion ? 0 : Math.sin(timeSeconds * 1.55 + marker.userData.phase * Math.PI * 2);
    const responsiveScale = window.matchMedia?.('(max-width:700px)').matches ? 1.4
      : window.matchMedia?.('(max-width:1024px)').matches ? 1.18 : 1;
    marker.scale.setScalar(responsiveScale * (1 + pulse * 0.022));
  }
}

function updateNavigationRoute(targetId = navigationTargetId, reframe = false) {
  if (!targetId || !scene) return;
  const target = BYID.get(targetId);
  if (!target) return;
  navigationTargetId = targetId;
  clearNavigationRoute(false);
  const hasKioskStart = !!kioskNavigationStart;
  const hasUserFix = !hasKioskStart && !!(lastUserLocalPosition && userLocationGroup?.visible);
  const start = hasKioskStart
    ? new THREE.Vector3(kioskNavigationStart.x, 0, kioskNavigationStart.z)
    : hasUserFix ? lastUserLocalPosition.clone() : new THREE.Vector3(geoGateLocations.entrance.x, 0, geoGateLocations.entrance.z);
  const destination = new THREE.Vector3(target.x, 0, target.z);
  const result = calculateNavigationPath(start, destination);
  const routePoints = result.points.map((point) => new THREE.Vector3(point.x, 0.22, point.z));
  navigationRoutePoints = routePoints;
  navigationRouteCumulative = [0];
  for (let i = 1; i < routePoints.length; i++) navigationRouteCumulative.push(navigationRouteCumulative[i - 1] + routePoints[i].distanceTo(routePoints[i - 1]));
  navigationRouteLength = navigationRouteCumulative.at(-1) || 0;
  navigationRouteGroup = new THREE.Group();
  navigationRouteGroup.name = `navigation-route-${targetId}`;
  // Tighter spacing makes the animated route read as a continuous flow, including on small screens.
  const arrowCount = Math.max(6, Math.min(36, Math.ceil(navigationRouteLength / 4.5)));
  navigationArrowMarkers = Array.from({ length: arrowCount }, (_, index) => {
    const marker = new THREE.Group();
    marker.name = 'navigation-flow-arrow';
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.72, 1.2, 3),
      new THREE.MeshBasicMaterial({ color: 0x35baff, transparent: true, opacity: 0.58, depthTest: false, depthWrite: false, toneMapped: false })
    );
    // A broad triangular arrow head only (no shaft), oriented forward along local +Z.
    arrow.rotation.x = Math.PI / 2;
    arrow.renderOrder = 1002;
    marker.add(arrow);
    marker.userData.phase = index / arrowCount;
    marker.renderOrder = 1002;
    navigationRouteGroup.add(marker);
    return marker;
  });
  const destinationHalo = new THREE.Mesh(
    new THREE.RingGeometry(0.78, 1.02, 40),
    new THREE.MeshBasicMaterial({ color: 0xff9a23, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
  );
  destinationHalo.rotation.x = -Math.PI / 2;
  destinationHalo.position.set(target.x, 0.09, target.z);
  navigationMarkerRing = destinationHalo;
  navigationRouteGroup.add(destinationHalo);
  const startDot = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 8), new THREE.MeshBasicMaterial({ color: hasKioskStart ? 0xff8a00 : hasUserFix ? 0xef2020 : 0x18a66a, depthTest: false }));
  startDot.position.set(start.x, 0.5, start.z);
  navigationRouteGroup.add(startDot);
  (mapRoot || scene).add(navigationRouteGroup);

  if (reframe) {
    const xs = routePoints.map((p) => p.x), zs = routePoints.map((p) => p.z);
    const span = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    cam.tx = mapX((Math.min(...xs) + Math.max(...xs)) / 2);
    cam.tz = (Math.min(...zs) + Math.max(...zs)) / 2;
    cam.ty = 0;
    cam.tph = 0.24;
    cam.tth = 0;
    cam.tr = clampR(Math.max(86, span * 1.8 + 28));
    shiftCameraForBuildingList();
  }
}

function handleUserPosition(position) {
  const { latitude, longitude, accuracy } = position.coords;
  const distanceM = metersFromGeoCenter(latitude, longitude);
  if (distanceM > HOSPITAL_GEOFENCE_RADIUS_M) {
    if (userLocationGroup) userLocationGroup.visible = false;
    lastUserLocalPosition = null;
    if (navigationTargetId) updateNavigationRoute(navigationTargetId, false);
    const distanceKm = (distanceM / 1000).toFixed(2);
    setMyLocationStatus(`คุณอยู่นอกพื้นที่ รพ.วาริน ${distanceKm} กิโลเมตรจากจุดศูนย์กลาง (เขตรัศมี ${HOSPITAL_GEOFENCE_RADIUS_M} ม.)`);
    if (!outOfAreaPrompted) {
      outOfAreaPrompted = true;
      showOutOfAreaPrompt(distanceKm);
    }
    return;
  }

  outOfAreaPrompted = false;
  hideOutOfAreaPrompt();
  const local = latLonToLocal3D(latitude, longitude);
  ensureUserLocationModel();
  userLocationGroup.visible = true;
  userLocationGroup.position.set(local.x, 0, local.z);
  lastUserLocalPosition = new THREE.Vector3(local.x, 0, local.z);
  if (navigationTargetId) updateNavigationRoute(navigationTargetId, false);
  updateUserCoordinateIcon(latitude, longitude, local);
  const accuracyM = Number.isFinite(accuracy) ? Math.min(Math.max(accuracy, 1), HOSPITAL_GEOFENCE_RADIUS_M) : 8;
  const accuracyRadius = Math.max(0.85, accuracyM * geoTransform.calibration.scaleSceneUnitsPerMeter);
  userAccuracyRing.scale.setScalar(accuracyRadius);
  const accuracyText = Number.isFinite(accuracy) ? ` · คลาดเคลื่อนประมาณ ±${Math.round(accuracy)} ม.` : '';
  setMyLocationStatus(`ตำแหน่งของคุณอยู่ในพื้นที่ รพ.วาริน${accuracyText}`);
  if (!userLocationFocused) {
    // Aim midway between the avatar and its overhead coordinate tag, then ease to a framing distance.
    cam.tx = mapX(local.x); cam.tz = local.z; cam.ty = 15.5;
    cam.tr = Math.min(homeRadius(), 82);
    userLocationFocused = true;
  }
}

function setupMyLocationControl(signal) {
  const button = document.getElementById('hospital-my-location-button');
  if (!button) return;
  document.getElementById('hospital-out-of-area-yes')?.addEventListener('click', () => {
    hideOutOfAreaPrompt();
    openHospitalDirections();
  }, { signal });
  document.getElementById('hospital-out-of-area-no')?.addEventListener('click', hideOutOfAreaPrompt, { signal });
  button.addEventListener('click', () => {
    if (userGeoWatchId !== null) {
      stopMyLocationTracking();
      setMyLocationStatus('หยุดติดตามตำแหน่งแล้ว');
      return;
    }
    if (!geoTransform) {
      setMyLocationStatus('ยังใช้ไม่ได้: ต้องกำหนดหมุดอ้างอิง Lat/Long 3 จุดก่อน');
      return;
    }
    if (!window.isSecureContext || !navigator.geolocation) {
      setMyLocationStatus('อุปกรณ์ไม่รองรับตำแหน่ง หรือหน้าเว็บต้องเปิดผ่าน HTTPS');
      return;
    }
    button.textContent = 'กำลังค้นหาตำแหน่ง…';
    button.setAttribute('aria-pressed', 'true');
    userLocationFocused = false;
    setMyLocationStatus('กำลังขออนุญาตและค้นหาตำแหน่งจากอุปกรณ์…');
    try {
      userGeoWatchId = navigator.geolocation.watchPosition(handleUserPosition, (error) => {
        stopMyLocationTracking();
        const message = error.code === 1 ? 'ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง' : error.code === 3 ? 'ค้นหาตำแหน่งหมดเวลา กรุณาลองอีกครั้ง' : 'ไม่สามารถอ่านตำแหน่งจากอุปกรณ์ได้';
        setMyLocationStatus(message);
      }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
      button.textContent = 'หยุดแชร์ตำแหน่ง';
    } catch {
      stopMyLocationTracking();
      setMyLocationStatus('เริ่มติดตามตำแหน่งไม่สำเร็จ');
    }
  }, { signal });
  signal.addEventListener('abort', stopMyLocationTracking, { once: true });
}

export function stopMyLocationTracking() {
  if (userGeoWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(userGeoWatchId);
  userGeoWatchId = null;
  userLocationFocused = false;
  outOfAreaPrompted = false;
  hideOutOfAreaPrompt();
  if (userLocationGroup) userLocationGroup.visible = false;
  lastUserLocalPosition = null;
  if (navigationTargetId) updateNavigationRoute(navigationTargetId, false);
  const button = document.getElementById('hospital-my-location-button');
  if (button) { button.textContent = 'ตำแหน่งของฉัน'; button.setAttribute('aria-pressed', 'false'); }
}

export function setAutoRotate(on = true) { ctl.autoRotate = !!on; }
export function setLabelsVisible(on = true) { ctl.labels = !!on; labels.forEach((l) => { l.visible = ctl.labels; }); }
export function resetView() {
  clearFloorHighlight();
  clearNavigationRoute(true);
  const had = selectedId;
  selectedId = null;
  fade.target = 0;
  cam.tth = cam.th + Math.atan2(Math.sin(HOME.th - cam.th), Math.cos(HOME.th - cam.th));
  cam.tph = HOME.ph; cam.tr = homeRadius(); cam.tx = HOME.x; cam.tz = HOME.z; cam.ty = HOME.y;
  uiSync();
  if (had && canvas) canvas.dispatchEvent(new CustomEvent('hospital-building-clear'));
}
export function focusBuilding(id, emit = false, keepHL = false) {
  const b = BYID.get(id);
  if (!b) return false;
  if (!keepHL) clearFloorHighlight();
  selectedId = id;
  cam.tx = mapX(b.x); cam.tz = b.z; cam.ty = Math.min(b.h * 0.5, 7);
  cam.tr = clampR(Math.max(22, Math.max(b.w, b.d) * 1.5 + b.h * 1.6));
  cam.tph = 1.08;
  fade.target = 1;
  syncFade();
  uiSync();
  if (b.num && DIRECTORY_BUILDINGS[b.num]) {
    clearNavigationRoute(true);
    shiftCameraForBuildingList();
  } else updateNavigationRoute(id, true);
  if (emit && canvas) canvas.dispatchEvent(new CustomEvent('hospital-building-select', { detail: { id: b.id, num: b.num || null, name: b.n, sub: b.sub || '' } }));
  return true;
}

/* ---------------------------- ไฮไลต์ชั้นของแผนก + การ์ดชี้ตำแหน่ง ---------------------------- */
let floorHL = null; // { band, edges, card, dot, group, y, bid }

const FLOOR_CSS = `
.hm3d-fcard{position:absolute;left:0;top:0;z-index:25;width:min(260px,76vw);padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.62);backdrop-filter:blur(10px) saturate(1.2);-webkit-backdrop-filter:blur(10px) saturate(1.2);color:#1f2933;
  box-shadow:0 8px 28px rgba(30,40,60,.22),0 0 0 1px rgba(220,38,38,.35);font:500 13px/1.45 "Noto Sans Thai","Sarabun","Segoe UI",Tahoma,sans-serif;will-change:transform}
.hm3d-fcard::before{content:"";position:absolute;top:50%;width:12px;height:12px;background:inherit;transform:translateY(-50%) rotate(45deg);box-shadow:-1px 1px 0 rgba(220,38,38,.3)}
.hm3d-fcard.right::before{left:-6px}
.hm3d-fcard.left::before{right:-6px;transform:translateY(-50%) rotate(225deg)}
.hm3d-fcard .fc-pin{display:inline-block;padding:2px 9px;border-radius:999px;background:#dc2626;color:#fff;font-size:12px;font-weight:700}
.hm3d-fcard .fc-name{margin:7px 22px 2px 0;font-size:16px;font-weight:800;line-height:1.3}
.hm3d-fcard .fc-sub{color:#475467;font-size:12px}
.hm3d-fcard .fc-more{margin-top:8px;padding-top:8px;border-top:1px solid rgba(100,116,139,.25);font-size:12px;color:#475467}
.hm3d-fcard .fc-more b{display:block;margin-bottom:3px;color:#1f2933}
.hm3d-fcard .fc-chips{display:flex;flex-wrap:wrap;gap:4px}
.hm3d-fcard .fc-chips span{padding:1px 8px;border-radius:999px;background:rgba(255,255,255,.55);font-size:11.5px}
.hm3d-fcard .fc-x{position:absolute;top:6px;right:8px;width:24px;height:24px;border:0;border-radius:50%;background:transparent;color:#667085;font-size:18px;line-height:24px;cursor:pointer}
.hm3d-fcard .fc-x:hover{background:#f2f4f7}
.hm3d-fdot{position:absolute;left:0;top:0;z-index:24;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#dc2626;box-shadow:0 0 0 3px rgba(220,38,38,.3);pointer-events:none;will-change:transform}`;

export function clearFloorHighlight() {
  if (!floorHL) return;
  const { band, edges, dot } = floorHL;
  band.parent?.remove(band); band.geometry.dispose(); band.material.dispose();
  edges.parent?.remove(edges); edges.geometry.dispose(); edges.material.dispose();
  dot.remove();
  floorHL = null;
}

/** เลื่อนกล้องไปที่อาคาร + แถบแดงจางๆ ที่ชั้นของแผนก + การ์ดชี้ตำแหน่ง (รับ entry หรือ id จากทำเนียบ) */
export function showDepartment(target) {
  const e = typeof target === 'string' ? findDirectoryEntry(target) : target;
  if (!e || !scene || !canvas) return false;
  const b = BYID.get(`b${e.building}`);
  const g = buildingGroups.get(`b${e.building}`);
  if (!b || !g) return false;
  clearFloorHighlight();
  focusBuilding(b.id, true, true);

  const fh = b.h / e.floorCount;
  const y = e.floorIndex * fh + fh / 2;
  const geo = new THREE.BoxGeometry(b.w + 0.34, fh, b.d + 0.34);
  const band = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe11d2e, transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false }));
  band.position.y = y; band.renderOrder = 15; band.castShadow = false;
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xff3b4a, transparent: true, opacity: 0.75, toneMapped: false }));
  edges.position.y = y; edges.renderOrder = 16;
  g.add(band, edges);

  if (!document.getElementById('hm3d-floor-style')) {
    const st = document.createElement('style'); st.id = 'hm3d-floor-style'; st.textContent = FLOOR_CSS; document.head.appendChild(st);
  }
  const host = canvas.parentElement;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const dot = document.createElement('div'); dot.className = 'hm3d-fdot';
  host.append(dot);
  floorHL = { band, edges, dot, group: g, y };
  uiShowDepartmentDetail(e);
  return true;
}

const _hlv = new THREE.Vector3();
function updateFloorHighlight(t) {
  if (!floorHL || !camera) return;
  floorHL.band.material.opacity = 0.22 + 0.12 * (0.5 + 0.5 * Math.sin(t * 2.6));
  _hlv.set(floorHL.group.position.x, floorHL.y, floorHL.group.position.z).project(camera);
  const behind = _hlv.z > 1;
  floorHL.dot.style.display = behind ? 'none' : '';
  if (behind) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const sx = canvas.offsetLeft + (_hlv.x * 0.5 + 0.5) * w;
  const sy = canvas.offsetTop + (-_hlv.y * 0.5 + 0.5) * h;
  floorHL.dot.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;
}

let mapSearchReady = false;
function initMapSearch() {
  if (mapSearchReady) return;
  const input = document.getElementById('hospital-map-combo');
  const list = document.getElementById('hospital-map-listbox');
  const toggle = document.getElementById('hospital-map-combo-toggle');
  if (!input || !list || !toggle) return;
  mapSearchReady = true;
  let active = -1;
  const items = () => {
    const q = input.value.trim().toLocaleLowerCase('th');
    const places = [...BUILDINGS.filter((b) => b.num), ...KIOSK_SERVICE_POINTS].filter((b) => b.n && (!q || `${b.n} ${b.sub || ''}`.toLocaleLowerCase('th').includes(q)));
    // แผนก/คลินิกในอาคาร (แสดงเมื่อพิมพ์ค้นหาเท่านั้น เพื่อไม่ให้รายการยาวตอนยังไม่พิมพ์)
    const depts = q ? searchDirectory(q, 30).map((e) => ({ dept: true, id: e.id, n: e.name, sub: `${e.buildingName} · ${e.floorLabel}`, entry: e })) : [];
    return [...places, ...depts];
  };
  const choose = (b) => {
    if (b.dept) showDepartment(b.entry); else focusBuilding(b.id, true);
    input.value = b.n; close(); input.blur();
  };
  const render = () => {
    const found = items();
    list.replaceChildren();
    if (!found.length) {
      const empty = document.createElement('li'); empty.className = 'hospital-map-empty'; empty.textContent = 'ไม่พบอาคารที่ค้นหา'; list.append(empty);
    } else {
      found.forEach((b, i) => {
        const li = document.createElement('li'); li.id = `hospital-map-opt-${i}`; li.dataset.id = b.id; if (b.dept) li.dataset.dept = '1'; li.setAttribute('role', 'option');
        const name = document.createElement('span'); name.className = 'hospital-map-name'; name.textContent = b.n;
        const sub = document.createElement('small'); sub.textContent = b.sub || 'พื้นที่บริการ';
        if (b.dept) { const tag = document.createElement('em'); tag.textContent = 'แผนก'; tag.style.cssText = 'font-style:normal;font-size:10px;margin-left:6px;padding:0 6px;border-radius:999px;background:#fde8ea;color:#c81e2f'; name.append(tag); }
        li.append(name, sub); li.classList.toggle('active', i === active); list.append(li);
      });
    }
    if (active >= found.length) active = found.length - 1;
    if (active >= 0) input.setAttribute('aria-activedescendant', `hospital-map-opt-${active}`);
    else input.removeAttribute('aria-activedescendant');
    return found;
  };
  const open = () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); render(); };
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  input.addEventListener('focus', () => { input.select(); open(); });
  input.addEventListener('click', () => {
    if (!list.hidden) { input.value = ''; active = 0; render(); }
    else open();
  });
  input.addEventListener('input', () => { active = 0; open(); render(); });
  input.addEventListener('blur', () => window.setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    const found = items();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (list.hidden) open(); if (!found.length) return;
      active = e.key === 'ArrowDown' ? (active + 1) % found.length : (active - 1 + found.length) % found.length;
      render(); document.getElementById(`hospital-map-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !list.hidden && found[active]) { e.preventDefault(); choose(found[active]); }
    else if (e.key === 'Escape') { close(); input.blur(); }
  });
  list.addEventListener('pointerdown', (e) => { e.preventDefault(); const li = e.target.closest('li[data-id]'); if (!li) return; const b = items().find((x) => x.id === li.dataset.id && !!x.dept === !!li.dataset.dept); if (b) choose(b); });
  toggle.addEventListener('pointerdown', (e) => { e.preventDefault(); if (list.hidden) { input.value = ''; active = 0; input.focus(); open(); } else { close(); input.blur(); } });
}

export function initHospitalMap3D(targetCanvas, options = {}) {
  canvas = targetCanvas;
  if (!initialized) cam.r = cam.tr = homeRadius();
  if (initialized) { resize(); return; }
  initialized = true;
  abortController = new AbortController();
  const sig = abortController.signal;
  canvas.style.touchAction = 'none';
  setupMyLocationControl(sig);

  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  // จอสัมผัส/เครื่อง kiosk มักมี GPU จำกัด: ลดพิกเซลและปิดเงาแบบ real-time ที่ไม่จำเป็นต่อการนำทาง
  targetFrameMs = coarse ? 1000 / 30 : 1000 / 45;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !coarse, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1 : 1.25));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !coarse;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xe0edf5, 260, 820);
  mapRoot = new THREE.Group();
  mapRoot.name = 'hospital-map-scaled-root';
  mapRoot.scale.x = MAP_WIDTH_SCALE;
  scene.add(mapRoot);
  buildGeoBoundary();

  // ท้องฟ้า (gradient) + environment map สำหรับสะท้อนบนน้ำ/กระจก/ตัวรถ
  const [sc, sg] = canvas2d(8, 512);
  const grd = sg.createLinearGradient(0, 0, 0, 512);
  [[0, '#4a98e0'], [0.28, '#8fc4ee'], [0.46, '#d4e8f5'], [0.5, '#e0edf5'], [0.56, '#c3d3c0'], [1, '#8aa77f']].forEach(([p, col]) => grd.addColorStop(p, col));
  sg.fillStyle = grd; sg.fillRect(0, 0, 8, 512);
  const skyTex = new THREE.CanvasTexture(sc); skyTex.colorSpace = THREE.SRGBColorSpace;
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false });
  skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 16), skyMat);
  skyMesh.renderOrder = -10; skyMesh.frustumCulled = false;
  scene.add(skyMesh);
  try {
    const pm = new THREE.PMREMGenerator(renderer);
    const es = new THREE.Scene(); es.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
    envTex = pm.fromScene(es, 0.04).texture;
    pm.dispose();
  } catch { envTex = null; }

  camera = new THREE.PerspectiveCamera(FOV, 1, 1, 3500);
  raycaster = new THREE.Raycaster();

  scene.add(new THREE.HemisphereLight(0xdcecff, 0x7d8a6c, 1.0));
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.1);
  sun.position.set(-50, 95, 60); sun.castShadow = true;
  const shadowRes = Math.min(1024, renderer.capabilities.maxTextureSize || 1024);
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 320 });
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.06; sun.shadow.radius = 2;
  scene.add(sun);

  const root = new THREE.Group(); mapRoot.add(root);
  // พื้นรอบนอก + พื้นที่โรงพยาบาล
  flat(root, OUTER_MAP_WIDTH, OUTER_MAP_DEPTH, 0, 0, texMaterial('grass|out', grassTex(), '#b9d6a0', 1), -0.06, 18);
  flat(root, SITE.x1 - SITE.x0, SITE.z1 - SITE.z0, 0, (SITE.z0 + SITE.z1) / 2, texMaterial('grass|site', grassTex(), '#e2f0cc', 1), 0.01, 10);

  buildRiver(root);
  makeRoads(root);
  makeTrafficLights(root);
  makeEntranceTrafficSigns(root);
  makePlazas(root);
  makeGeoAreas(root);
  makeParking(root);
  BUILDINGS.forEach((item) => makeBuilding(root, item));
  makeHouses(root);
  makeWastePond(root);
  makeWalkways(root);
  makeFence(root);
  makeExitGateReference(root);
  makeATM(root);
  makeSign(root);
  makeVillage(root);
  makeTrees(root);
  makeGateMarkers(root);
  addTraffic(root);
  SERVICE_POINTS.forEach((point) => BYID.set(point.id, point));
  buildUI(options);
  initMapSearch();
  loadKioskNavigationStart();
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    if (event.data?.type === 'kios:map3d:start-kiosk-pin') beginKioskPinPlacement();
  }, { signal: sig });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal: sig });
  canvas.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (kioskPinPlacementActive) canvas.style.cursor = 'crosshair';
    vel.th = vel.ph = 0;
    if (pointers.size >= 2) { Object.assign(pinch, twoFinger()); drag.on = false; drag.moved = true; endLongPressPan(); }
    else {
      drag.on = true; drag.moved = false; drag.sx = e.clientX; drag.sy = e.clientY;
      drag.pan = e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey || e.metaKey;
      if (!drag.pan && (e.pointerType === 'touch' || e.pointerType === 'pen')) {
        cancelLongPress();
        longPress.id = e.pointerId;
        longPress.timer = setTimeout(() => {
          longPress.timer = 0;
          if (!drag.on || drag.moved || pointers.size !== 1 || longPress.id !== e.pointerId) return;
          longPress.on = true;
          drag.pan = true;   // ลากต่อจากนี้ = เลื่อนมุมมองอิสระ
          drag.moved = true; // ไม่นับเป็นการแตะเลือกอาคารเมื่อปล่อยนิ้ว
          canvas.style.cursor = 'grabbing';
        }, LONG_PRESS_MS);
      }
    }
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  }, { signal: sig });
  canvas.addEventListener('pointermove', pointerMove, { signal: sig });
  canvas.addEventListener('pointerup', (e) => {
    const click = drag.on && !drag.moved && e.button === 0 && !drag.pan;
    pointerEnd(e);
    if (click) pick(e);
  }, { signal: sig });
  window.addEventListener('pointercancel', pointerEnd, { signal: sig });
  canvas.addEventListener('dblclick', () => resetView(), { signal: sig });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (kioskPinPlacementActive) { e.preventDefault(); cancelKioskPinPlacement(); return; }
    if (selectedId) resetView();
  }, { signal: sig });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.tr = clampR(cam.tr * Math.exp(e.deltaY * 0.0012));
  }, { passive: false, signal: sig });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(resize); ro.observe(canvas);
    sig.addEventListener('abort', () => ro.disconnect());
  } else window.addEventListener('resize', resize, { signal: sig });
  resize();

  lastT = performance.now();
  animationLoop = () => {
    const now = performance.now();
    if (now - lastT < targetFrameMs) return;
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now; clock += dt;

    if (!drag.on && pointers.size === 0) {
      if (Math.abs(vel.th) > 0.00005 || Math.abs(vel.ph) > 0.00005) {
        cam.tth += vel.th; cam.tph = clampPh(cam.tph + vel.ph);
        vel.th *= 0.93; vel.ph *= 0.93;
      } else if (ctl.autoRotate) cam.tth += dt * 0.14;
    }
    cam.tph = clampPh(cam.tph);
    const k = 1 - Math.pow(0.0005, dt);
    cam.th += (cam.tth - cam.th) * k; cam.ph += (cam.tph - cam.ph) * k; cam.r += (cam.tr - cam.r) * k;
    cam.x += (cam.tx - cam.x) * k; cam.z += (cam.tz - cam.z) * k; cam.y += (cam.ty - cam.y) * k;
    const sp = Math.sin(cam.ph), cp = Math.cos(cam.ph);
    camera.position.set(cam.x + cam.r * sp * Math.sin(cam.th), Math.max(2.5, cam.y + cam.r * cp), cam.z + cam.r * sp * Math.cos(cam.th));
    camera.lookAt(cam.x, cam.y, cam.z);
    skyMesh.position.copy(camera.position);

    updateTrafficLights(dt);
    updateCars(dt);
    updateFade(dt);
    updateFloorHighlight(clock);
    if (userLocationGroup?.visible) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const pulse = reducedMotion ? 0.6 : 0.5 + 0.5 * Math.sin(clock * 3.4);
      if (userRedHalo) { userRedHalo.scale.setScalar(reducedMotion ? 1.06 : 0.96 + pulse * 0.18); userRedHalo.material.opacity = 0.68 + pulse * 0.3; }
      if (userBeam) { userBeam.scale.set(reducedMotion ? 1.07 : 1 + pulse * 0.12, 1, reducedMotion ? 1.07 : 1 + pulse * 0.12); userBeam.material.opacity = 0.2 + pulse * 0.2; }
      if (userBeamCore) userBeamCore.material.opacity = 0.66 + pulse * 0.32;
      if (userCoordinateSprite) {
        const iconPulse = reducedMotion ? 1.018 : 1 + pulse * 0.025;
        userCoordinateSprite.scale.set(19.5 * iconPulse, 4.7 * iconPulse, 1);
        userCoordinateSprite.material.opacity = 0.9 + pulse * 0.1;
      }
      userPulseRings.forEach((ring) => {
        if (reducedMotion) { ring.visible = false; return; }
        ring.visible = true;
        const progress = (clock * 0.42 + ring.userData.phase) % 1;
        ring.position.y = 1 + progress * 28;
        ring.scale.setScalar(0.7 + progress * 0.55);
        ring.material.opacity = 0.82 * (1 - progress * 0.65);
      });
    }
    if (navigationMarkerRing) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const markerPulse = reducedMotion ? 1.08 : 1 + 0.16 * (0.5 + 0.5 * Math.sin(clock * 4.2));
      navigationMarkerRing.scale.setScalar(markerPulse);
      navigationMarkerRing.material.opacity = reducedMotion ? 0.84 : 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(clock * 4.2));
    }
    // Keep arrows moving even with reduced-motion enabled: their direction is essential navigation feedback.
    // updateNavigationArrowAnimation already reduces speed and disables pulsing for that preference.
    updateNavigationArrowAnimation(clock);
    pins.forEach((p) => { p.g.position.y = p.y0 + Math.sin(clock * 2 + p.ph) * 0.22; });
    if (waterTex) waterTex.offset.y -= dt * 0.006;
    const ls = Math.max(0.6, Math.min(2.4, cam.r / 105));
    labels.forEach((l) => l.scale.set(l.userData.base[0] * ls, l.userData.base[1] * ls, 1));
    renderer.render(scene, camera);
  };
  renderer.setAnimationLoop(mapActive && !document.hidden ? animationLoop : null);
  document.addEventListener('visibilitychange', () => {
    renderer?.setAnimationLoop(mapActive && !document.hidden ? animationLoop : null);
  }, { signal: sig });
}

export function setHospitalMapActive(active) {
  mapActive = Boolean(active);
  if (renderer) renderer.setAnimationLoop(mapActive && !document.hidden ? animationLoop : null);
}

export function destroyHospitalMap3D() {
  if (!initialized) return;
  clearNavigationRoute(true);
  stopMyLocationTracking();
  abortController?.abort(); renderer?.setAnimationLoop(null);
  animationLoop = null; mapActive = false;
  scene?.traverse((o) => {
    o.geometry?.dispose?.();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose?.(); m.dispose?.(); });
  });
  envTex?.dispose?.();
  renderer?.dispose();
  matCache.clear(); texCache.clear(); texLib.clear(); pointers.clear();
  clearFloorHighlight(); document.getElementById('hm3d-floor-style')?.remove();
  destroyUI(); fadeMats.forEach((m) => m.dispose?.()); fadeMats.clear(); buildingGroups.clear();
  selectedId = null; fade.f = 0; fade.target = 0; fade.applied = false;
  kioskNavigationStart = null; kioskStartMarker = null; kioskPinPlacementActive = false;
  labels.length = 0; pins.length = 0; cars.length = 0; trafficLightBulbs.length = 0; trafficSignal.phase = 'through'; trafficSignal.elapsed = 0; trafficSignal.peak = false; pickables.length = 0; placedBlock.length = 0; BYID.clear(); riverPts = [];
  waterTex = null; skyMesh = null; envTex = null; raycaster = null;
  Object.assign(cam, { th: HOME.th, ph: HOME.ph, r: HOME.r, x: HOME.x, z: HOME.z, y: HOME.y, tth: HOME.th, tph: HOME.ph, tr: HOME.r, tx: HOME.x, tz: HOME.z, ty: HOME.y });
  userLocationGroup = null; userAccuracyRing = null; userRedHalo = null; userBeam = null; userBeamCore = null; userPulseRings = [];
  userCoordinateSprite = null; userCoordinateCanvas = null; userCoordinateContext = null; geoBoundaryGroup = null;
  lastUserLocalPosition = null; navigationRoadGraph = null; navigationMarkerRing = null;
  navigationArrowMarkers = []; navigationRoutePoints = []; navigationRouteCumulative = []; navigationRouteLength = 0;
  scene = null; mapRoot = null; camera = null; renderer = null; canvas = null; initialized = false;
}
