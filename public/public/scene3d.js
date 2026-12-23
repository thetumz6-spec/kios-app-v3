import * as THREE from './vendor/three.module.js';
import { buildAvatar, buildProp } from './avatars.js?v=careflow-dental-avatar-20261020-v4';
import { clinicArrivalCount, dentalSceneLayout, topClinicsByArrivals } from './clinic-display.mjs?v=careflow-card-health-ui-20261022-v20';

/*=======================================
  ฉาก isometric แผนผังจุดบริการ (three.js) — เวอร์ชันปรับปรุง
  ภาพรวม: อาคารแผนก 1 หลัง = 1 คลินิก + chibi avatar ตามจำนวนคิวรอ
  ภาพในคลินิก (แตะอาคาร): จำลองภายในทีละคลินิก
  - OPD: ห้องตรวจย่อย (1 รหัสแพทย์ = 1 ห้อง) + โถงเก้าอี้ + พยาบาลหน้าห้อง
  - ER: แถวเตียงนอน ไม่มีห้องตรวจ
  - จุดเคลื่อนย้าย (er_track) ทางเข้า พร้อมอุปกรณ์

  สิ่งที่ปรับ
  [สี/แสง]  sRGB + tone mapping (Neutral) + วัสดุ PBR + แสง Hemisphere/ดวงอาทิตย์ + env map + เงา
  [รายละเอียด] อาคารมีหน้าต่าง/ประตู/กันสาด/ราวหลังคา/แอร์/ป้ายกากบาท + สนามหญ้า + ต้นไม้
              ภายในมีพื้นกระเบื้อง/บัวผนัง/พรม/เส้นนำทาง/ต้นไม้ประดับ
  [ภาพ/รอบ 2] ผนังมีลายแผ่นคลาดดิง+เกล็ดละเอียด, กระจกไล่เฉดมีแสงสะท้อน, หลังคามีแผ่นกันซึม,
              เงาอับแสง (contact AO) รอบฐานอาคาร, สนามหญ้าโทนนุ่มไม่เห็นลายซ้ำ + ขอบสนามจางหายเข้าท้องฟ้า,
              ต้นไม้ทรงพุ่มนุ่ม 3 ก้อน, ป้ายข้อความความละเอียด 2 เท่า, พื้นกระเบื้องในห้องมีเกล็ดหินขัด
              (ค่าโทนสี/แสงรวมอยู่ใน LOOK ด้านล่าง)
  [ประสิทธิภาพ] แชร์ geometry+material, รวมรายละเอียดอาคารเป็น mesh เดียว, cache ป้ายข้อความ,
              ข้ามการสร้างภายในใหม่เมื่อข้อมูลไม่เปลี่ยน, dispose ทรัพยากร GPU, หยุด render เมื่อแท็บถูกซ่อน
=======================================*/

const TILE = 18;
const BOX_W = 9, BOX_H = 5;
const OVERVIEW_CLINIC_LIMIT = Number.MAX_SAFE_INTEGER;
const OVERVIEW_COLUMNS = 5;

function overviewSlot(index) {
  const row = Math.floor(index / OVERVIEW_COLUMNS);
  // อันดับ 1–10 อยู่สองแถวด้านหน้า ส่วนคลินิกที่เหลือเรียงต่อไปด้านหลัง
  const z = row < 2 ? -1.8 + row * 1.1 : 0.8 + (row - 2) * 1.1;
  return { x: (index % OVERVIEW_COLUMNS) - 2, z };
}

// three r155+ เปลี่ยนหน่วยความสว่างของแสง (ไม่คูณ π อัตโนมัติ) → ชดเชยให้ได้ความสว่างใกล้เคียงกันทุกเวอร์ชัน
const REV = parseInt(THREE.REVISION, 10) || 150;
const LIGHT_K = REV >= 155 ? Math.PI : 1;
const ENV_INTENSITY = 0.4;

// ค่าปรับโทนภาพรวมไว้ที่เดียว (แก้ตรงนี้เพื่อจูนความสว่าง/ความนุ่มของฉาก)
const LOOK = {
  hemi: 0.66,          // แสงท้องฟ้า/พื้นสะท้อน (ยิ่งมาก เงายิ่งนุ่ม คอนทราสต์ลดลง)
  sun: 1.0,            // แสงอาทิตย์หลัก
  fill: 0.24,          // แสงเติมเย็นจากฝั่งตรงข้าม
  skyTop: '#cfe1f1',   // สีฟ้าด้านบนของฉากหลัง
  horizon: '#eaf1f6',  // สีขอบฟ้า — ขอบสนามจางเป็นสีนี้ ต้องตรงกับพื้นหลัง (รูปแบบ #rrggbb)
  edgeFade: 12,        // ความกว้างขอบสนามที่จางหายเข้าท้องฟ้า (หน่วยฉาก)
  aoStrength: 0.24     // ความเข้มเงาอับแสงรอบฐานอาคาร (0 = ปิด)
};

// texture/material ที่สร้างเองนอก cache — เก็บไว้ dispose ตอน destroy3D
const keepAlive = [];
const own = (x) => { keepAlive.push(x); return x; };

function canvasTexture(canvas, { repeat = null, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  t.anisotropy = maxAniso;
  shared.add(t);
  return own(t);
}

let renderer, scene, camera, raycaster, pointer, sun, ground;
let animationLoop = null;
let sceneActive = false;
const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const deptMeshes = new Map();
let pickCb = null;
let inited = false;
let latest = [];
let center = { x: 0, z: 0 };
let groundHalf = 60;
let panLimit = 50;
let maxAniso = 1;
let ac = new AbortController();
const overviewSlots = new Map();
let overviewNetwork = null;

function syncOverviewSlots(items) {
  overviewSlots.clear();
  items.forEach((item, index) => overviewSlots.set(item.cln, overviewSlot(index)));
  if (center && deptMeshes.size) {
    for (const item of items) {
      const slot = overviewSlots.get(item.cln);
      const entry = deptMeshes.get(item.cln);
      if (slot && entry) entry.group.position.set(slot.x * TILE - center.x, 0, slot.z * TILE - center.z);
    }
  }
}

function clinicsWithService(items) {
  return items.filter((item) => clinicArrivalCount(item) > 0);
}

// กล้อง: เป้าหมาย pan/zoom + ค่าปัจจุบัน (ค่อย ๆ เลื่อนใน loop)
const cam = { px: 0, pz: 0, zoom: 1, tpx: 0, tpz: 0, tzoom: 1 };
const zoomMode = { cln: null };
const conversationFocus = {
  active: false,
  current: null,
  currentKey: '',
  nextSwitchAt: 0,
  rotation: 0,
  switchEvery: 5.2,
  aWorld: new THREE.Vector3(),
  bWorld: new THREE.Vector3(),
  target: new THREE.Vector3()
};
// ไดโอรามาภายในคลินิก
const interior = { group: null, cln: null, figures: [], hallFigures: [], roomDoctors: [], dentalRooms: [], sig: '' };
const R = 120, DIR_Y = R * Math.tan(THREE.MathUtils.degToRad(35.264)) * Math.SQRT1_2 * 2;
const drag = { on: false, x: 0, y: 0, sx: 0, sy: 0, moved: false, vx: 0, vz: 0, lastMoveAt: 0 };
const activePointers = new Map();
let pinchDistance = 0;
let hoverCln = null;

const DEVICE_LABEL = { walk: 'เดิน', wheelchair: 'รถเข็น', stretcher: 'เปลนอน', bed: 'เตียง', crutch: 'ไม้ดาม', staff: 'จนท.' };

/* ---------- แคชทรัพยากรที่แชร์กัน (ห้าม dispose ตอนลบ object) ---------- */

const shared = new WeakSet();
const geoCache = new Map();
const matCache = new Map();

function sharedGeo(key, make) {
  let g = geoCache.get(key);
  if (!g) { g = make(); shared.add(g); geoCache.set(key, g); }
  return g;
}

function std(color, rough = 0.85, metal = 0) {
  const key = `${color}|${rough}|${metal}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: ENV_INTENSITY });
    shared.add(m);
    matCache.set(key, m);
  }
  return m;
}
const mat = (color) => std(color);

function box(parent, w, h, d, x, y, z, material, cast = false, receive = false) {
  const m = new THREE.Mesh(sharedGeo(`b${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d)), material);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  parent.add(m);
  return m;
}

// ระนาบแนวนอน (พรม/เส้นนำทาง)
function flat(parent, w, d, x, z, material, y = 0.02) {
  const m = new THREE.Mesh(sharedGeo(`p${w}|${d}`, () => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2)), material);
  m.position.set(x, y, z);
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

// รวมกล่องหลายใบเป็น geometry เดียว (ลด draw call)
function mergeBoxes(parts) {
  const pos = [], nor = [], uv = [], idx = [];
  let off = 0;
  for (const p of parts) {
    const g = new THREE.BoxGeometry(p.w, p.h, p.d);
    g.translate(p.x, p.y, p.z);
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    uv.push(...g.attributes.uv.array);
    for (const i of g.index.array) idx.push(i + off);
    off += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  shared.add(out);
  return out;
}

// ทิ้ง geometry/material/texture ของ object ที่ไม่ใช้แล้ว (ข้ามของที่แชร์) — ถ้าเป็นของที่ avatars.js แชร์เอง three จะอัปโหลดใหม่ให้เองเมื่อถูกใช้
function disposeTree(root) {
  root.traverse((o) => {
    if (o.isSprite) {
      if (o.userData.ownTexture) {
        o.material?.map?.dispose();
        o.material?.dispose();
      }
      return;
    }
    if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      if (shared.has(m)) continue;
      for (const v of Object.values(m)) if (v && v.isTexture && !shared.has(v)) v.dispose();
      m.dispose();
    }
  });
}

function enableShadows(root) {
  root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
}

/* ---------- สี ---------- */

// เขียว → เหลืองอำพัน → แดง (โทนธรรมชาติขึ้น แต่ยังอ่านระดับความหนาแน่นได้ชัด)
function densityColor(v) {
  if (v === null || v === undefined) return 0x8b95a1;
  const lo = [46, 158, 91], mid = [232, 163, 23], hi = [210, 62, 57];
  const lerp = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));
  const t = Math.min(1, Math.max(0, v));
  const rgb = t < 0.5 ? lerp(lo, mid, t * 2) : lerp(mid, hi, (t - 0.5) * 2);
  return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
}

const WALL_BASE = new THREE.Color(0xf1ece4);

/* ---------- ป้ายข้อความ (sprite) + cache ---------- */

const LABEL_RES = 2; // วาดป้ายที่ความละเอียด 2 เท่า ให้ตัวอักษรคมบนจอ retina/มือถือ

const LABEL_THEMES = {
  default: { top: 'rgba(255,255,255,.97)', bottom: 'rgba(241,246,252,.97)', border: 'rgba(120,150,190,.38)', text: '#1b3a66' },
  pastelBlue: { top: '#eff8ff', bottom: '#d9edff', border: '#9ac9ec', text: '#174b73' },
  pastelGreen: { top: '#effcf3', bottom: '#d8f4df', border: '#91d1a1', text: '#1d6132' }
};

function drawLabel(text, theme = 'default') {
  const palette = LABEL_THEMES[theme] || LABEL_THEMES.default;
  const lines = String(text).split('\n');
  const font = '700 28px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  const w = Math.max(Math.max(...lines.map((l) => Math.ceil(probe.measureText(l).width))) + 44, 90);
  const h = lines.length * 38 + 32;
  const canvas = document.createElement('canvas');
  canvas.width = w * LABEL_RES;
  canvas.height = h * LABEL_RES;
  const ctx = canvas.getContext('2d');
  ctx.scale(LABEL_RES, LABEL_RES);
  ctx.font = font;
  // การ์ดสีขาวนุ่ม + เงาฟุ้งบาง ๆ (เว้นขอบไว้ 6px กันเงาถูกตัด)
  ctx.shadowColor = 'rgba(30,55,100,.22)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  const bg = ctx.createLinearGradient(0, 5, 0, h - 9);
  bg.addColorStop(0, palette.top);
  bg.addColorStop(1, palette.bottom);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(6, 5, w - 12, h - 14, 16);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, w / 2, 25 + i * 38));
  return { canvas, w, h };
}

function createLabelEntry(text, theme = 'default') {
  const { canvas, w, h } = drawLabel(text, theme);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;
  return {
    map, w, h, gen: 0, // w/h = ขนาดเชิงตรรกะ (ไม่รวมตัวคูณความละเอียด) ใช้คำนวณสเกล sprite
    material: new THREE.SpriteMaterial({ map, transparent: true, toneMapped: false })
  };
}

const labelCache = new Map();
let labelGen = 0;

function labelSprite(entry, scaleDiv) {
  const sprite = new THREE.Sprite(entry.material);
  sprite.scale.set(entry.w / scaleDiv, entry.h / scaleDiv, 1);
  return sprite;
}

// ป้ายถาวร (ชื่อแผนก) — ไม่เข้า cache
function makeLabel(text, scaleDiv = 26) {
  const sprite = labelSprite(createLabelEntry(text), scaleDiv);
  sprite.userData.ownTexture = true;
  return sprite;
}

// ป้ายในภาพคลินิก — cache ตามข้อความ, ล้างของที่ไม่ได้ใช้ทุกครั้งที่สร้างฉากใหม่
function cachedLabel(text, scaleDiv, theme = 'default') {
  const key = `${theme}|${text}`;
  let e = labelCache.get(key);
  if (!e) { e = createLabelEntry(text, theme); labelCache.set(key, e); }
  e.gen = labelGen;
  return labelSprite(e, scaleDiv);
}

function sweepLabels() {
  for (const [k, e] of labelCache) {
    if (e.gen === labelGen) continue;
    e.map.dispose();
    e.material.dispose();
    labelCache.delete(k);
  }
}

// ป้ายจำนวนผู้รับบริการ ติดบนผนังอาคาร (เป็นระนาบจริง จึงบังกันถูกต้อง ไม่ลอยทับอาคารอื่น)
function makeServiceCount(total) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 250;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAniso;
  const material = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
  const sign = new THREE.Mesh(sharedGeo('signplane-large', () => new THREE.PlaneGeometry(10.4, 4.1)), material);
  let last;

  const draw = (value) => {
    const count = Math.max(0, Number(value) || 0);
    if (count === last) return; // ไม่ต้องวาดซ้ำถ้าตัวเลขเท่าเดิม
    last = count;
    const text = count.toLocaleString('th-TH');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, 'rgba(255,255,255,.96)');
    bg.addColorStop(1, 'rgba(240,245,251,.96)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 34);
    ctx.fill();
    ctx.strokeStyle = 'rgba(132,160,196,.42)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#345785';
    ctx.font = '800 31px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ยอดวันนี้', canvas.width / 2, 45);
    ctx.fillStyle = '#173b73';
    const fontSize = text.length > 6 ? 142 : text.length > 4 ? 174 : 202;
    ctx.font = `800 ${fontSize}px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif`;
    ctx.shadowColor = 'rgba(23,59,115,.18)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 3;
    ctx.fillText(text, canvas.width / 2, 150);
    ctx.shadowColor = 'transparent';
    texture.needsUpdate = true;
  };

  sign.userData.updateCount = draw;
  draw(total);
  return sign;
}

/* ---------- texture ผนัง/กระจก/เงาอับแสง (วาดด้วย canvas ไม่ต้องโหลดไฟล์) ---------- */

// ผนัง: เกล็ดละเอียดคูณกับสีผนัง (สีสถานะยังคงเดิม) + ร่องแผ่นคลาดดิงจาง ๆ
let wallTexCache = null;
function wallTexture() {
  if (wallTexCache) return wallTexCache;
  const S = 256, rnd = mulberry32(21);
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = Math.round(255 * (0.955 + rnd() * 0.045));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = 'rgba(70,80,95,.16)';
  ctx.fillRect(0, 0, S, 2);
  ctx.fillRect(0, 0, 2, S);
  wallTexCache = canvasTexture(c, { repeat: [4, 3] });
  return wallTexCache;
}

// กระจก: ไล่เฉดฟ้าบนอ่อนล่างเข้ม + แสงสะท้อนเฉียง
function glassTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#b4d6ee');
  g.addColorStop(0.5, '#86b2d2');
  g.addColorStop(1, '#5584a8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = 'rgba(255,255,255,.17)';
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(30, 0); ctx.lineTo(0, 62); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.10)';
  ctx.beginPath(); ctx.moveTo(40, 0); ctx.lineTo(54, 0); ctx.lineTo(10, 96); ctx.lineTo(0, 96); ctx.lineTo(0, 84); ctx.closePath(); ctx.fill();
  return canvasTexture(c);
}

// เงาอับแสง (contact AO) รอบฐานอาคาร: วงสี่เหลี่ยมมนจางออกด้านนอก
function aoTexture() {
  const S = 128, half = 7.2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const nx = ((x + 0.5) / S * 2 - 1) * half, ny = ((y + 0.5) / S * 2 - 1) * half;
    const d = Math.pow(Math.pow(Math.abs(nx), 4) + Math.pow(Math.abs(ny), 4), 0.25);
    let s = Math.min(1, Math.max(0, (d - 5.0) / (half - 5.0)));
    s = s * s * (3 - 2 * s);
    const a = LOOK.aoStrength * (1 - s) * (1 - s);
    const i = (y * S + x) * 4;
    img.data[i] = 22; img.data[i + 1] = 32; img.data[i + 2] = 46;
    img.data[i + 3] = Math.round(a * 255);
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(c);
}

/* ---------- รายละเอียดอาคาร (สร้างครั้งเดียว ใช้ร่วมกันทุกหลัง) ---------- */

let buildingParts = null;
function getBuildingParts() {
  if (buildingParts) return buildingParts;
  const H = BOX_W / 2;
  const trim = [], glass = [], metal = [], cross = [], roof = [];

  // หน้าต่าง (ด้าน +x ที่กล้องมองเห็น): กรอบ + กระจก + ขอบล่าง
  const win = (z, y, w, h) => {
    trim.push({ w: 0.12, h: h + 0.2, d: w + 0.2, x: H + 0.04, y, z });
    glass.push({ w: 0.08, h, d: w, x: H + 0.1, y, z });
    trim.push({ w: 0.3, h: 0.07, d: w + 0.3, x: H + 0.14, y: y - h / 2 - 0.14, z });
  };
  [-3.4, -1.7, 0, 1.7, 3.4].forEach((z) => win(z, 3.65, 1.0, 1.2));
  [-3.4, -2.0, 2.0, 3.4].forEach((z) => win(z, 1.5, 1.0, 1.2));

  // ประตูกระจก + กันสาด + ขั้นบันได
  trim.push({ w: 0.12, h: 2.3, d: 2.0, x: H + 0.04, y: 1.5, z: 0 });
  glass.push({ w: 0.08, h: 2.0, d: 1.7, x: H + 0.1, y: 1.5, z: 0 });
  trim.push({ w: 0.1, h: 2.0, d: 0.08, x: H + 0.16, y: 1.5, z: 0 });
  trim.push({ w: 1.1, h: 0.14, d: 2.9, x: H + 0.55, y: 2.75, z: 0 });
  trim.push({ w: 0.9, h: 0.15, d: 2.6, x: H + 0.45, y: 0.425, z: 0 });

  // เสามุมอาคาร
  [[H, H], [H, -H], [-H, H]].forEach(([x, z]) => trim.push({ w: 0.35, h: BOX_H, d: 0.35, x, y: BOX_H / 2, z }));

  // บัวหลังคา + ราวกันตก
  const top = BOX_H + 0.3;
  const W2 = BOX_W + 0.5;
  trim.push({ w: W2, h: 0.3, d: W2, x: 0, y: BOX_H + 0.15, z: 0 });
  trim.push({ w: W2, h: 0.35, d: 0.25, x: 0, y: top + 0.175, z: W2 / 2 - 0.125 });
  trim.push({ w: W2, h: 0.35, d: 0.25, x: 0, y: top + 0.175, z: -W2 / 2 + 0.125 });
  trim.push({ w: 0.25, h: 0.35, d: W2 - 0.5, x: W2 / 2 - 0.125, y: top + 0.175, z: 0 });
  trim.push({ w: 0.25, h: 0.35, d: W2 - 0.5, x: -W2 / 2 + 0.125, y: top + 0.175, z: 0 });

  // แผ่นกันซึมบนหลังคา (สีเข้มกว่าบัว ให้หลังคาดูมีมิติ)
  roof.push({ w: W2 - 0.5, h: 0.03, d: W2 - 0.5, x: 0, y: top + 0.015, z: 0 });

  // อุปกรณ์บนหลังคา
  metal.push({ w: 1.4, h: 0.7, d: 1.1, x: -1.8, y: top + 0.35, z: 1.6 });
  metal.push({ w: 1.4, h: 0.7, d: 1.1, x: -1.8, y: top + 0.35, z: -0.2 });
  metal.push({ w: 0.5, h: 1.2, d: 0.5, x: 1.8, y: top + 0.6, z: 1.8 });

  // ป้ายกากบาทการแพทย์
  trim.push({ w: 0.14, h: 1.6, d: 1.6, x: 2.0, y: top + 1.0, z: -2.4 });
  trim.push({ w: 0.2, h: 0.4, d: 0.2, x: 2.0, y: top + 0.2, z: -2.4 });
  cross.push({ w: 0.06, h: 1.0, d: 0.32, x: 2.1, y: top + 1.0, z: -2.4 });
  cross.push({ w: 0.06, h: 0.32, d: 1.0, x: 2.1, y: top + 1.0, z: -2.4 });

  buildingParts = {
    trim: mergeBoxes(trim), glass: mergeBoxes(glass), metal: mergeBoxes(metal), cross: mergeBoxes(cross), roof: mergeBoxes(roof),
    trimMat: std(0xf3f1ec, 0.8),
    glassMat: (() => {
      const m = new THREE.MeshPhysicalMaterial({
        map: glassTexture(), color: 0xffffff, roughness: 0.06, metalness: 0.1,
        clearcoat: 0.6, clearcoatRoughness: 0.05, envMapIntensity: 1.3,
        emissive: 0x2c4a63, emissiveIntensity: 0.2
      });
      shared.add(m);
      return own(m);
    })(),
    roofMat: std(0x8f979f, 0.95),
    aoMat: (() => {
      const m = new THREE.MeshBasicMaterial({ map: aoTexture(), transparent: true, depthWrite: false, toneMapped: false });
      shared.add(m);
      return own(m);
    })(),
    metalMat: std(0x9aa3ad, 0.45, 0.6),
    crossMat: (() => {
      const m = new THREE.MeshStandardMaterial({ color: 0xd33a3a, roughness: 0.5, emissive: 0xd33a3a, emissiveIntensity: 0.25 });
      shared.add(m);
      return m;
    })(),
    roofTop: top
  };
  return buildingParts;
}

function buildDept(item) {
  const P = getBuildingParts();
  const group = new THREE.Group();
  const slot = overviewSlots.get(item.cln);
  const px = slot ? slot.x : (item.pos ? item.pos.x : 0);
  const pz = slot ? slot.z : (item.pos ? item.pos.y : 0);
  group.position.set(px * TILE - center.x, 0, pz * TILE - center.z);

  const status = new THREE.Color(densityColor(item.density?.value));
  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTexture(), color: WALL_BASE.clone().lerp(status, 0.16), roughness: 0.88, metalness: 0,
    envMapIntensity: ENV_INTENSITY, emissive: 0xffffff, emissiveIntensity: 0
  });
  const bandMat = new THREE.MeshStandardMaterial({ color: status, roughness: 0.6, envMapIntensity: ENV_INTENSITY });
  const beaconMat = new THREE.MeshStandardMaterial({ color: status, emissive: status, emissiveIntensity: 0.9, roughness: 0.4 });

  // ลานคอนกรีต + ฐานอาคาร
  box(group, BOX_W + 4.6, 0.1, BOX_W + 4.6, 0, 0.05, 0, std(0xd7dade, 0.95), false, true);
  box(group, BOX_W + 1.6, 0.35, BOX_W + 1.6, 0, 0.175, 0, std(0xbcc3ca, 0.9), false, true);

  // เงาอับแสงรอบฐาน (ไม่ถูกยิง ray เลือก เพราะ pickAt ตรวจเฉพาะตัวอาคาร)
  if (LOOK.aoStrength > 0) {
    const ao = new THREE.Mesh(sharedGeo('ao-plane', () => new THREE.PlaneGeometry(14.4, 14.4).rotateX(-Math.PI / 2)), P.aoMat);
    ao.position.y = 0.112;
    group.add(ao);
  }

  // ตัวอาคาร (ใช้ยิง ray เลือกคลินิก)
  const body = box(group, BOX_W, BOX_H, BOX_W, 0, BOX_H / 2, 0, wallMat, true, true);
  body.userData = { cln: item.cln };

  // แถบสีสถานะความหนาแน่นใต้บัวหลังคา
  box(group, BOX_W + 0.06, 0.6, BOX_W + 0.06, 0, BOX_H - 0.3, 0, bandMat, false, false);

  const addPart = (geo, material, cast) => {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = cast;
    m.receiveShadow = cast;
    group.add(m);
    return m;
  };
  addPart(P.trim, P.trimMat, true);
  addPart(P.glass, P.glassMat, false);
  addPart(P.metal, P.metalMat, true);
  addPart(P.cross, P.crossMat, false);
  addPart(P.roof, P.roofMat, false).receiveShadow = true;

  const beacon = new THREE.Mesh(sharedGeo('beacon', () => new THREE.SphereGeometry(0.28, 16, 12)), beaconMat);
  beacon.position.set(-3.6, P.roofTop + 0.4, -3.6);
  group.add(beacon);

  const label = makeLabel(item.name || item.cln, 18);
  label.position.y = BOX_H + 3.15;
  group.add(label);

  const serviceCount = makeServiceCount(clinicArrivalCount(item));
  serviceCount.position.set(0, BOX_H / 2 + 0.05, BOX_W / 2 + 0.06);
  group.add(serviceCount);

  scene.add(group);
  const entry = {
    group, box: body, label, serviceCount, avatars: [], walkPhase: [], yieldEvents: new Map(), yieldCooldown: new Map(),
    wallMat, bandMat, beaconMat, status, target: status.clone(),
    hover: 0, hoverTarget: 0, pulse: Math.random() * 6.28
  };
  deptMeshes.set(item.cln, entry);
  const visiblePatients = Math.max(Number(item.queue?.waiting_total) || 0, clinicArrivalCount(item) > 0 ? 1 : 0);
  syncAvatars(item.cln, entry, visiblePatients);
}

function removeDept(cln) {
  const e = deptMeshes.get(cln);
  if (!e) return;
  scene.remove(e.group);
  e.avatars.forEach(disposeTree);
  for (const s of [e.label]) { s.material.map?.dispose(); s.material.dispose(); }
  e.serviceCount.material.map.dispose();
  e.serviceCount.material.dispose();
  e.wallMat.dispose(); e.bandMat.dispose(); e.beaconMat.dispose();
  deptMeshes.delete(cln);
  if (hoverCln === cln) hoverCln = null;
}

/* ---------- ผู้รับบริการเดินในภาพรวม: ตารางเวลารายคน (ไม่เข้า/ออกพร้อมกัน) ----------
   แต่ละคนมี "แผน" ของตัวเองต่อรอบ สุ่มจาก seed (คลินิก, คู่, รอบที่) จึงเหมือนเดิมทุกเฟรมและไม่ต้องเก็บ state สะสม
     มาถึงทางเข้าคนละเวลา → เดินเร็ว/ช้าสลับกันตามช่วง → (บางคน) หยุดสำรวจป้าย/แผนที่
     → รอที่หน้าประตู → เดินเข้าอาคาร (หายไประหว่างตรวจ) → เดินออกคนละเวลา
     → (เป็นคู่) นัดมาหยุดคุยกันริมถนน / (เดี่ยว) หยุดพักมองรอบตัว
     → แสดง emoji 😊 / ❤️ → เดินกลับบ้านไปทางออก
   ---------------------------------------------------------------------------------- */

const OVERVIEW_AVATAR_SPECS = [
  { skin: 'light' }, { skin: 'tan' }, { skin: 'medium' },
  { skin: 'dark' }, { skin: 'light' }, { skin: 'tan' }
];
const OVERVIEW_APPEARANCE_PALETTES = {
  shirt: [0x3984e8, 0x19a998, 0xe25275, 0x55a85d, 0xe98a35, 0x8261c8, 0xd84a48, 0x35a9d0, 0xc2a12f, 0x405b88, 0x8d647c, 0x718b42],
  shoe: [0x292d36, 0xf0f2f5, 0x76513b, 0x354968, 0xb9484d, 0x437db6, 0x4e7a55, 0xb18a5a, 0x777e88, 0xc97839, 0x705891, 0x37877f],
  hair: [0x1f1c1d, 0x3b2418, 0x5b3b27, 0x7a4a29, 0xa66a3f, 0xc9a25f, 0xe9d8b4, 0xa3a5ab, 0xe9e9ee, 0x7a3b45, 0x384c5a, 0x694b7a],
  bag: [0x4b362b, 0x355b78, 0x8d4f46, 0xc08b39, 0x47755e, 0x765a8c, 0x303c50, 0xb85f84, 0x5793a6, 0x9b784f, 0x536b37, 0xd0aab3]
};
const OVERVIEW_AVATAR_CAP = 6;
const DOOR_WALK_SECONDS = 1.5; // เดินจากหน้าประตูเข้า/ออกตัวอาคาร
const CHAT_SIDE = 0.65;        // ระยะที่คู่สนทนายืนห่างจากกึ่งกลางถนน
const CHAT_TURN_SECONDS = 2.5; // แสดงคำพูดแต่ละฝั่งค้าง 2.5 วินาทีก่อนสลับกัน
const YIELD_DURATION = CHAT_TURN_SECONDS * 2;
const COLLISION_TRIGGER_DISTANCE = 1.8;
const YIELD_STEP_ASIDE = 1.0;

const CHAT_EXCHANGES = [
  ['ตรวจเสร็จเร็ว\nกว่าที่คิดนะ', 'ใช่ หมอใจดี\nมากเลย'],
  ['หายห่วงไป\nเยอะเลย', 'ดีใจด้วยนะ'],
  ['แวะกินข้าว\nก่อนไหม', 'ได้เลย\nหิวพอดี'],
  ['ขอบคุณที่มา\nเป็นเพื่อนนะ', 'ไม่เป็นไร\nไว้เจอกันนะ'],
  ['ยาเยอะไหม', 'ไม่เยอะ\nกินตามสั่งก็พอ'],
  ['หมอนัดอีกครั้ง\nสัปดาห์หน้านะ', 'ได้เลยค่ะ\nขอบคุณมากนะคะ'],
  ['พยาบาลใจดี\nมากเลยนะ', 'ใช่ค่ะ พูดเพราะ\nดูแลดีมาก'],
  ['หมอใจดีมาก\nเลยนะ', 'หมอหล่อมาก\nด้วยนะ'],
  ['พยาบาลสวย\nมากเลย', 'พยาบาลพูดเพราะ\nฟังแล้วสบายใจ'],
  ['อาการดีขึ้นไหม\nช่วงนี้', 'อาการดีขึ้นแล้ว\nค่ะ'],
  ['หมอบอกให้พักผ่อน\nเยอะ ๆ', 'จะพยายามนะ\nกลับไปนอนเร็วขึ้น'],
  ['คุณหมอบอกให้งด\nดื่มก่อน', 'รับทราบค่ะ จะงด\nตามที่แนะนำ'],
  ['ให้ลดอาหารหวาน\nด้วยใช่ไหม', 'ได้เลย จะค่อย ๆ\nลดลงนะ'],
  ['หมอบอกให้\nออกกำลังกาย', 'จะเริ่มเดินเบา ๆ\nทุกเย็นค่ะ'],
  ['บ้านอยู่ไกลไหม', 'บ้านอยู่วารินนี่แหละ\nเดินทางไม่ไกล'],
  ['ย้ายมาอยู่กับ\nลูกสาวหรือ', 'ใช่ค่ะ ย้ายมาอยู่\nด้วยกันแล้ว'],
  ['พาแม่มาหาหมอ\nเหรอ', 'ใช่ครับ วันนี้พาแม่\nมาตรวจ'],
  ['คิวเร็วอยู่นะ', 'จริงค่ะ รอไม่นาน\nอย่างที่คิด'],
  ['พกบัตรประชาชน\nมาด้วยรึเปล่า?', 'พกมาค่ะ อยู่ใน\nกระเป๋าเรียบร้อย'],
  ['อย่าลืมเอาบัตร\nประชาชนมาด้วยนะ', 'เตรียมไว้แล้วครับ\nขอบคุณที่เตือน'],
  ['ลงทะเบียนต้องใช้\nบัตรประชาชนนะ', 'ได้เลยค่ะ เดี๋ยว\nหยิบบัตรให้เจ้าหน้าที่'],
  ['วันนี้เดินทาง\nสะดวกไหม', 'สะดวกดีครับ รถไม่ติด\nเท่าไรเลย']
];
const WALK_MONOLOGUE_LINES = [
  'ไปทางไหนน้าาา\nดูในระบบดูคิวดีกว่า',
  'ดูในระบบดูคิวแล้ว\nคนมายังไม่เยอะเลย',
  'ดูในระบบดูคิวซิ\nคิวยังไม่เยอะนะ',
  'ใช้ระบบดูคิว\nหรือยังนะ?',
  'เปิดดูคิวก่อนดีกว่า\nจะได้กะเวลาถูก'
];
const EXPLORE_LINES = ['ที่นี่หรือเปล่านะ', 'ขอดูป้ายก่อน', 'ไปทางไหนดี', 'ตึกใหญ่จัง'];

const emojiMaterials = new Map();
function makeEmojiMaterial(char) {
  let material = emojiMaterials.get(char);
  if (material) return material;
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.font = '88px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(char, 64, 70);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  material = new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  emojiMaterials.set(char, material);
  return material;
}

function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function seededRng(...nums) {
  let h = 2166136261;
  for (const n of nums) { h = Math.imul(h ^ (Math.floor(n) | 0), 16777619); h ^= h >>> 13; }
  return mulberry32(h >>> 0);
}

const smooth01 = (x) => { const c = x < 0 ? 0 : x > 1 ? 1 : x; return c * c * (3 - 2 * c); };

function appearanceColor(cln, kind, index) {
  const palette = OVERVIEW_APPEARANCE_PALETTES[kind];
  const rng = seededRng(hashString(`${cln}:${kind}:appearance`));
  const offset = Math.floor(rng() * palette.length);
  const steps = [1, 5, 7, 11]; // ทุกค่าเป็น coprime กับ 12 ช่วยกระจายสีไม่ซ้ำในกลุ่ม
  const step = steps[Math.floor(rng() * steps.length)];
  return palette[(offset + index * step) % palette.length];
}

function attachCarryProp(actor, kind, color, side = 1, scale = 1) {
  if (!actor || !kind || kind === 'none') return;
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.86 });
  const trimMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.72), roughness: 0.9 });
  const mesh = (geometry, material, position) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(...position);
    part.castShadow = true;
    part.receiveShadow = true;
    group.add(part);
    return part;
  };
  const tube = (points, material, radius = 0.022) => {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    mesh(new THREE.TubeGeometry(curve, 14, radius, 6, false), material, [0, 0, 0]);
  };

  if (kind === 'backpack') {
    mesh(new THREE.BoxGeometry(0.36, 0.43, 0.17), bodyMat, [0, 0.98, -0.36]);
    mesh(new THREE.BoxGeometry(0.31, 0.09, 0.18), trimMat, [0, 1.22, -0.35]);
    for (const sx of [-1, 1]) tube([[sx * 0.15, 1.18, -0.27], [sx * 0.2, 0.93, -0.22], [sx * 0.2, 0.68, 0.12]], trimMat, 0.025);
  } else if (kind === 'handbag') {
    mesh(new THREE.BoxGeometry(0.24, 0.24, 0.12), bodyMat, [side * 0.43, 0.45, 0.12]);
    tube([[side * 0.34, 0.55, 0.13], [side * 0.34, 0.7, 0.15], [side * 0.52, 0.7, 0.15], [side * 0.52, 0.55, 0.13]], trimMat, 0.022);
    tube([[-side * 0.15, 1.18, 0.24], [0, 0.98, 0.31], [side * 0.24, 0.73, 0.25], [side * 0.43, 0.56, 0.18]], trimMat, 0.025);
  } else if (kind === 'shopping-bag') {
    mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.29, 12), bodyMat, [side * 0.44, 0.29, 0.12]);
    tube([[side * 0.38, 0.42, 0.13], [side * 0.38, 0.55, 0.14], [side * 0.5, 0.55, 0.14], [side * 0.5, 0.42, 0.13]], trimMat, 0.016);
  }
  group.scale.setScalar(scale);
  actor.add(group);
  actor.userData.overviewCarryType = kind;
  actor.userData.overviewCarryProp = group;
}

function overviewAvatar(i, cln) {
  const base = OVERVIEW_AVATAR_SPECS[i % OVERVIEW_AVATAR_SPECS.length];
  const rng = seededRng(hashString(`${cln}:persona:${i}`));
  const gender = rng() < 0.52 ? 'f' : 'm';
  const ageRoll = rng();
  const ageGroup = ageRoll < 0.14 ? 'child' : ageRoll < 0.4 ? 'elder' : 'adult';
  const wheelchair = ageGroup !== 'child' && rng() < 0.18;
  const pregnant = gender === 'f' && ageGroup === 'adult' && !wheelchair && rng() < 0.34;
  const stylePool = gender === 'f'
    ? ageGroup === 'child' ? ['pigtails', 'short', 'long'] : ageGroup === 'elder' ? ['bun', 'sides', 'short', 'long'] : ['long', 'ponytail', 'bun', 'short']
    : ageGroup === 'child' ? ['short', 'sides'] : ageGroup === 'elder' ? ['sides', 'short', 'bald', 'long'] : ['short', 'sides', 'long', 'bald'];
  const hairStyle = stylePool[Math.floor(rng() * stylePool.length)];
  const carryRoll = rng();
  const carryKind = carryRoll < 0.25 ? 'backpack' : carryRoll < 0.5 ? 'handbag' : carryRoll < 0.75 ? 'shopping-bag' : 'none';
  const carryColor = appearanceColor(cln, 'bag', i);
  const carrySide = rng() < 0.5 ? -1 : 1;
  const look = {
    ...base,
    gender,
    ageGroup,
    hairStyle,
    hair: appearanceColor(cln, 'hair', i),
    shirt: appearanceColor(cln, 'shirt', i),
    shoeColor: appearanceColor(cln, 'shoe', i)
  };
  let a;
  if (wheelchair) {
    a = new THREE.Group();
    a.add(buildAvatar({ ...look, device: 'wheelchair' }));
    const helperGender = rng() < 0.5 ? 'f' : 'm';
    const helperStylePool = helperGender === 'f' ? ['long', 'ponytail', 'bun', 'short'] : ['short', 'sides', 'long'];
    const helper = buildAvatar({
      ...base,
      gender: helperGender,
      ageGroup: 'adult',
      device: 'walk',
      pushing: true,
      hairStyle: helperStylePool[Math.floor(rng() * helperStylePool.length)],
      hair: appearanceColor(cln, 'hair', i + 6),
      shirt: appearanceColor(cln, 'shirt', i + 6),
      shoeColor: appearanceColor(cln, 'shoe', i + 6),
      skin: ['light', 'tan', 'medium', 'dark'][Math.floor(rng() * 4)]
    });
    helper.position.set(0, 0.36, -0.82);
    helper.scale.setScalar(0.9);
    attachCarryProp(helper, carryKind, carryColor, carrySide, 0.9);
    a.add(helper);
    a.userData.overviewPersona = 'wheelchair-with-helper';
  } else if (ageGroup === 'child') {
    a = new THREE.Group();
    const child = buildAvatar({ ...look, device: 'walk' });
    a.add(child);
    const guardianGender = rng() < 0.5 ? 'f' : 'm';
    const guardianStyles = guardianGender === 'f' ? ['long', 'ponytail', 'bun', 'short'] : ['short', 'sides', 'long'];
    const guardian = buildAvatar({
      ...base,
      gender: guardianGender,
      ageGroup: 'adult',
      device: 'walk',
      hairStyle: guardianStyles[Math.floor(rng() * guardianStyles.length)],
      hair: appearanceColor(cln, 'hair', i + 6),
      shirt: appearanceColor(cln, 'shirt', i + 6),
      shoeColor: appearanceColor(cln, 'shoe', i + 6),
      skin: ['light', 'tan', 'medium', 'dark'][Math.floor(rng() * 4)]
    });
    guardian.position.set(0.72, 0, -0.28);
    guardian.scale.setScalar(0.88);
    const childCarries = rng() < 0.48;
    attachCarryProp(childCarries ? child : guardian, carryKind, carryColor, carrySide, childCarries ? 0.72 : 0.88);
    a.add(guardian);
    a.userData.overviewPersona = 'child-with-guardian';
  } else {
    a = buildAvatar({ ...look, device: 'walk', pregnant });
    attachCarryProp(a, carryKind, carryColor, carrySide);
    a.userData.overviewPersona = pregnant ? 'pregnant' : ageGroup;
  }
  a.userData.overviewAgeGroup = ageGroup;
  a.userData.overviewGender = gender;
  a.userData.overviewHairStyle = hairStyle;
  a.userData.overviewPregnant = pregnant;
  a.userData.overviewCarryType = carryKind;
  a.scale.setScalar(1.5);
  a.userData.baseScaleY = 1.5;
  a.rotation.order = 'YXZ'; // หมุนซ้าย-ขวาก่อน แล้วค่อยโน้มตัวไปข้างหน้าตามทิศที่หัน
  enableShadows(a);
  a.userData.overviewRole = i === 1 ? 'nurse' : 'patient';
  return a;
}

function addEmojiFx(a) {
  const make = (char, height) => {
    const s = new THREE.Sprite(makeEmojiMaterial(char));
    s.visible = false;
    s.renderOrder = 22;
    s.position.set(0, height, 0);
    a.add(s);
    return s;
  };
  a.userData.emojiFx = { main: make('😊', 2.75), hearts: [make('❤️', 2.9), make('❤️', 2.9)] };
}

function showEmoji(a, char, tau, duration) {
  const fx = a.userData.emojiFx;
  if (!fx) return;
  if (!char) {
    if (fx.main.visible) { fx.main.visible = false; fx.hearts.forEach((h) => { h.visible = false; }); }
    return;
  }
  const mat = makeEmojiMaterial(char);
  if (fx.main.material !== mat) fx.main.material = mat;
  const x = Math.min(1, tau / 0.35) - 1;
  const pop = 1 + 2.70158 * x * x * x + 1.70158 * x * x;          // เด้งขึ้นแบบ easeOutBack
  const fade = THREE.MathUtils.clamp((duration - tau) / 0.45, 0, 1); // ย่อหายไปตอนท้าย
  const s = 0.85 * pop * fade;
  fx.main.visible = s > 0.01;
  fx.main.scale.set(s, s, 1);
  fx.main.position.y = 2.75 + Math.sin(tau * 3.2) * 0.06 + Math.min(tau, 1.2) * 0.12;
  const heart = char === '❤️';
  fx.hearts.forEach((h, k) => {
    const life = (tau * 0.55 + k * 0.5) % 1;
    const hs = heart && tau > 0.3 ? 0.36 * Math.sin(life * Math.PI) * fade : 0;
    h.visible = hs > 0.01;
    if (!h.visible) return;
    h.scale.set(hs, hs, 1);
    h.position.set((k ? 0.42 : -0.42) * (0.6 + life) + Math.sin(tau * 2 + k) * 0.08, 2.9 + life * 1.1, 0);
  });
}

function overviewMotionProfile(index, ageGroup = 'adult') {
  const age = ageGroup;
  return {
    // ค่าชุดเดิม (ยังใช้ใน fallback ที่เดินวนรอบอาคาร)
    travelSpeed: 0.029 + (index % 4) * 0.0025,
    walkSpeed: 0.19 + (index % 5) * 0.018,
    gait: 0.72 + (index % 4) * 0.07,
    conversationSpeed: 0.82 + (index % 3) * 0.08,
    conversationOffset: index * 2.35 + (index % 2) * 0.7,
    pauseStart: 7 + (index % 3) * 1.15,
    pauseDuration: 3.8 + (index % 2) * 0.9,
    // ค่าชุดใหม่: วัยต่างกัน เดินเร็วช้า/ก้าวสั้นยาว/ขี้สงสัยต่างกัน
    pace: age === 'elder' ? 0.78 : age === 'child' ? 0.92 : 1,
    stride: age === 'elder' ? 1.05 : age === 'child' ? 0.95 : 1.3,
    exploreChance: age === 'elder' ? 0.7 : age === 'child' ? 0.75 : 0.5
  };
}

/* ความเร็วไม่คงที่: เวลา→ระยะทางผ่านฟังก์ชัน warp เป็นลูกคลื่นเดียวกับที่ใช้คำนวณ ความเร็วเดินช้า-เร็วสลับกัน
   (ไม่ติดลบ จึงไม่ถอยหลัง) และผสม smoothstep 35% เพื่อออกตัว/เบรกนุ่ม ๆ ก่อนหยุดทุกครั้ง */
const _warp = { prog: 0, speed: 1 };
function makeWarp(rng, amount = 1) {
  return {
    k1: 2 + Math.floor(rng() * 2),
    a1: (0.28 + rng() * 0.14) * amount, f1: rng() * Math.PI * 2,
    a2: (0.06 + rng() * 0.06) * amount, f2: rng() * Math.PI * 2
  };
}
function warpSample(w, p) {
  const T = Math.PI * 2;
  const a = T * w.k1 * p + w.f1, b = T * 5 * p + w.f2;
  const prog = p + w.a1 * (Math.sin(a) - Math.sin(w.f1)) / (T * w.k1) + w.a2 * (Math.sin(b) - Math.sin(w.f2)) / (T * 5);
  const mult = 1 + w.a1 * Math.cos(a) + w.a2 * Math.cos(b);
  const q = prog < 0 ? 0 : prog > 1 ? 1 : prog;
  _warp.prog = q + 0.35 * (q * q * (3 - 2 * q) - q);
  _warp.speed = mult * (0.65 + 2.1 * q * (1 - q));
  return _warp;
}

/* สร้างแผนของ 1 รอบ ของ "คู่" ที่ pairIdx (สมาชิก 0..1) — สมาชิกทั้งสองเรียกฟังก์ชันนี้แล้วได้ผลเหมือนกัน
   ctx = ข้อมูลของคนแรกในคู่ (seed, ความยาวเส้นทาง, cycle) */
function buildOverviewPlans(ctx, pairIdx, loop, withPartner, avatars = null) {
  const rng = seededRng(ctx.seed, pairIdx + 1, loop + 11);
  const R = (a, b) => a + (b - a) * rng();
  const count = withPartner ? 2 : 1;
  const chatDist = THREE.MathUtils.clamp(R(24, 46), 14, ctx.lenOut * 0.5); // จุดหยุดคุยห่างจากหน้าประตูกี่หน่วย
  const uChat = chatDist / ctx.lenOut;
  const exchange = Math.floor(rng() * CHAT_EXCHANGES.length);
  const emojiFirst = rng() < 0.5 ? '😊' : '❤️';
  const emojis = [emojiFirst, rng() < 0.7 ? (emojiFirst === '😊' ? '❤️' : '😊') : emojiFirst];

  const people = [];
  for (let m = 0; m < count; m++) {
    const avatar = avatars?.[pairIdx * 2 + m];
    const prof = avatar?.userData.overviewMotion || overviewMotionProfile(pairIdx * 2 + m, avatar?.userData.overviewAgeGroup);
    const v = R(2.3, 3.6) * prof.pace;
    const p = {
      m, v,
      delay: m === 0 ? R(0, 9) : R(7, 22),                  // มาถึงทางเข้าไม่พร้อมกัน
      explore: rng() < prof.exploreChance,
      uExplore: THREE.MathUtils.clamp(1 - R(5, 15) / ctx.lenIn, 0.3, 0.97),
      exploreLine: EXPLORE_LINES[Math.floor(rng() * EXPLORE_LINES.length)],
      exploreTalk: rng() < 0.7,
      walkMonologue: rng() < 0.78,
      walkMonologueLine: WALK_MONOLOGUE_LINES[Math.floor(rng() * WALK_MONOLOGUE_LINES.length)],
      queue: R(1.5, 6),
      service: R(8, 20),
      vOut: v * R(0.9, 1.12),
      vHome: v * R(0.95, 1.15),                              // หายป่วยแล้วเดินกลับเร็วขึ้นนิด
      pause: R(1.4, 3.6),
      emojiDur: R(2.6, 3.5)
    };
    p.exploreDur = p.explore ? R(3.5, 7.5) : 0;
    p.walkIn = ctx.lenIn / p.v;
    p.walkOut = chatDist / p.vOut;
    p.walkHome = (ctx.lenOut - chatDist) / p.vHome;
    p.pre = p.delay + p.walkIn + p.exploreDur + p.queue + DOOR_WALK_SECONDS;
    p.post = DOOR_WALK_SECONDS + p.walkOut;
    people.push(p);
  }

  // คู่: คนที่ใช้เวลานานสุดกำหนดเวลานัดคุย ส่วนอีกคนเวลาตรวจสั้น/ยาวต่างกันไปตามที่เหลือ → ออกจากตึกคนละเวลา
  const chatLen = R(6.5, 11);
  const tChat = count === 2 ? Math.max(...people.map((p) => p.pre + 7 + p.post)) + R(0, 6) : 0;
  people.forEach((p) => {
    if (count === 2) {
      p.arrive = tChat + (p.m ? R(0.6, 2.6) : 0);
      p.service = p.arrive - p.post - p.pre;
      p.standDur = tChat + chatLen + (p.m ? R(0, 0.8) : 0) - p.arrive;
    } else {
      p.standDur = p.pause;
    }
  });

  return people.map((p) => {
    const lat = count === 2 ? (p.m === 0 ? CHAT_SIDE : -CHAT_SIDE) : 0;
    const segs = [];
    let t = 0;
    const add = (type, d, extra = {}) => { segs.push({ type, t0: t, d, ...extra }); t += d; };
    const walk = (leg, u0, u1, d, dist, extra = {}) => add('walk', d, { leg, u0, u1, warp: makeWarp(rng, THREE.MathUtils.clamp(dist / 30, 0.25, 1)), lat0: 0, lat1: 0, ...extra });

    add('away', p.delay);
    if (p.explore) {
      walk('in', 0, p.uExplore, p.uExplore * ctx.lenIn / p.v, p.uExplore * ctx.lenIn);
      add('explore', p.exploreDur, { u: p.uExplore });
      walk('in', p.uExplore, 1, (1 - p.uExplore) * ctx.lenIn / p.v, (1 - p.uExplore) * ctx.lenIn);
    } else {
      walk('in', 0, 1, p.walkIn, ctx.lenIn);
    }
    add('queue', p.queue);
    add('enter', DOOR_WALK_SECONDS);
    add('inside', p.service);
    add('leave', DOOR_WALK_SECONDS);
    walk('out', 0, 1, p.walkOut, chatDist, { lat1: lat });
    add(count === 2 ? 'chat' : 'pause', p.standDur);
    add('emoji', p.emojiDur);
    walk('home', 0, 1, p.walkHome, ctx.lenOut - chatDist, { lat0: lat });

    const limit = ctx.cycle - 1.5;
    const k = t > limit ? limit / t : 1; // กันกรณีรอบยาวเกิน cycle: บีบเวลาทั้งแผนเล็กน้อย
    if (k < 1) segs.forEach((s) => { s.t0 *= k; s.d *= k; });
    const inboundTalkSeg = p.walkMonologue
      ? segs.filter((s) => s.type === 'walk' && s.leg === 'in').sort((a, b) => b.d - a.d)[0]
      : null;
    const inboundTalkDuration = inboundTalkSeg ? Math.min(3, inboundTalkSeg.d - 0.25) : 0;
    const walkMonologue = inboundTalkDuration >= 2
      ? {
          t0: inboundTalkSeg.t0 + (inboundTalkSeg.d - inboundTalkDuration) / 2,
          t1: inboundTalkSeg.t0 + (inboundTalkSeg.d - inboundTalkDuration) / 2 + inboundTalkDuration,
          text: p.walkMonologueLine
        }
      : null;
    segs.push({ type: 'away', t0: t * k, d: ctx.cycle - t * k });
    return {
      segs, lat, chatDist, exchange, emoji: emojis[p.m], exploreLine: p.exploreLine, exploreTalk: p.exploreTalk,
      walkMonologue,
      chat: count === 2 ? { t0: (tChat + 1.0) * k, t1: (tChat + chatLen - 0.4) * k } : null
    };
  });
}

function findSeg(segs, u) {
  for (let k = segs.length - 1; k >= 0; k--) if (u >= segs[k].t0) return segs[k];
  return segs[0];
}

const _stand = { x: 0, z: 0, yaw: 0, sx: 0, sz: 0 };
function routeAtU(route, u, lat, out) {
  const c = u < 0 ? 0 : u > 1 ? 1 : u;
  const p = route.getPointAt(c, route.samplePoint);
  const t = route.getTangentAt(c, route.sampleTangent);
  out.sx = t.z; out.sz = -t.x;                // เวกเตอร์ด้านขวาของทิศเดิน
  out.x = p.x + out.sx * lat;
  out.z = p.z + out.sz * lat;
  out.yaw = Math.atan2(t.x, t.z);
  return out;
}

/* วางตัว avatar: ทิศหันหมุนนุ่ม, จังหวะก้าวผูกกับระยะทางที่เดินจริง (ช้าลง = ก้าวช้าลง),
   ตอนหยุดแอมพลิจูดค่อย ๆ จางเป็นท่ายืนหายใจ ไม่ตัดกะทันหัน */
function placeOverviewAvatar(a, ov, x, z, yaw, speed, time, dt, tilt = 0, lift = 0) {
  const targetAmp = THREE.MathUtils.clamp(speed / 3.2, 0, 1.35);
  if (ov.snap) { ov.yaw = yaw; ov.amp = targetAmp; ov.snap = false; }
  let diff = yaw - ov.yaw;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  ov.yaw += diff * (1 - Math.exp(-dt * 8));
  ov.amp += (targetAmp - ov.amp) * (1 - Math.exp(-dt * 6));
  ov.phase += (speed / ov.stride) * Math.PI * dt;
  const amp = ov.amp;
  const still = 1 - Math.min(1, amp);
  const step = Math.sin(ov.phase);
  const weight = Math.sin(ov.phase * 0.5);
  const bob = Math.abs(step) * 0.07 * amp;
  const breathe = Math.sin(time * 1.7 + ov.seed) * 0.012 * still;
  const lateral = weight * 0.035 * amp;
  a.position.set(x + Math.cos(ov.yaw) * lateral, 0.035 + bob + breathe + lift, z - Math.sin(ov.yaw) * lateral);
  a.rotation.set(0.02 + 0.05 * amp + tilt, ov.yaw, -weight * 0.04 * amp + Math.sin(time * 0.9 + ov.seed) * 0.014 * still);
  a.scale.y = a.userData.baseScaleY * (1 + Math.abs(step) * 0.014 * amp);
}

/* เส้นทางเดินตามถนน: ต่อจุดมุมถนนเป็นเส้นตรง แล้วมนมุมด้วยโค้งสั้น ๆ (ไม่ลัดตัดมุมเข้าไปในตึก)
   มี getPointAt/getTangentAt/getLength เหมือน curve ของ three จึงใช้กับ routeAtU ได้เลย */
function makeRoadRoute(points, radius = 2.2) {
  const raw = points.map((p) => new THREE.Vector2(p.x, p.z));
  const clean = raw.filter((p, k) => k === 0 || p.distanceTo(raw[k - 1]) > 1e-3);
  const pts = [clean[0].clone()];
  for (let k = 1; k < clean.length - 1; k++) {
    const P = clean[k];
    const rr = Math.min(radius, P.distanceTo(clean[k - 1]) / 2, clean[k + 1].distanceTo(P) / 2);
    const A = P.clone().add(clean[k - 1].clone().sub(P).normalize().multiplyScalar(rr));
    const B = P.clone().add(clean[k + 1].clone().sub(P).normalize().multiplyScalar(rr));
    for (let n = 0; n <= 10; n++) {
      const t = n / 10, m = 1 - t;
      pts.push(new THREE.Vector2(m * m * A.x + 2 * m * t * P.x + t * t * B.x, m * m * A.y + 2 * m * t * P.y + t * t * B.y));
    }
  }
  pts.push(clean[clean.length - 1].clone());
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + pts[k].distanceTo(pts[k - 1]));
  const total = cum[cum.length - 1];
  let idx = 0, frac = 0;
  const seek = (u) => {
    const d = (u < 0 ? 0 : u > 1 ? 1 : u) * total;
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
    idx = Math.min(lo, pts.length - 2);
    frac = Math.min(1, Math.max(0, (d - cum[idx]) / Math.max(1e-6, cum[idx + 1] - cum[idx])));
  };
  return {
    samplePoint: new THREE.Vector3(),
    sampleTangent: new THREE.Vector3(),
    getLength: () => total,
    getPointAt(u, target = this.samplePoint) {
      seek(u);
      const a = pts[idx], b = pts[idx + 1];
      return target.set(a.x + (b.x - a.x) * frac, 0, a.y + (b.y - a.y) * frac);
    },
    getTangentAt(u, target = this.sampleTangent) {
      seek(u);
      const a = pts[idx], b = pts[idx + 1];
      return target.set(b.x - a.x, 0, b.y - a.y).normalize();
    }
  };
}

function syncAvatars(cln, entry, count) {
  const target = Math.min(count, OVERVIEW_AVATAR_CAP);
  while (entry.avatars.length < target) {
    const i = entry.avatars.length;
    const a = overviewAvatar(i, cln);
    const prof = overviewMotionProfile(i, a.userData.overviewAgeGroup);
    a.userData.ov = {
      seed: Math.random() * Math.PI * 2, yaw: 0, amp: 0, phase: Math.random() * 6, pausedSeconds: 0,
      stride: prof.stride, snap: true, plan: null, loop: -2, withPartner: null
    };
    if (overviewNetwork) {
      const gx = entry.group.position.x;
      const gz = entry.group.position.z;
      const net = overviewNetwork;
      const W = (x, z) => ({ x: x - gx, z: z - gz }); // พิกัดโลก → พิกัดในกลุ่มของอาคาร
      // ประตูอยู่ด้านที่หันเข้าหาถนนแถวที่ใกล้ที่สุด (ตรงกับทางเดินสั้นที่วาดไว้ในพื้น)
      const rows = net.rowRoadZs?.length ? net.rowRoadZs : [net.mainZ];
      const rowZ = rows.reduce((best, z) => Math.abs(z - gz) < Math.abs(best - gz) ? z : best, rows[0]);
      const cols = net.colRoadXs || [];
      const colIn = [...cols].reverse().find((x) => x < gx - 1) ?? cols.find((x) => x > gx + 1);
      const colOut = cols.find((x) => x > gx + 1) ?? [...cols].reverse().find((x) => x < gx - 1);
      const clinic = { x: (i % 3 - 1) * 0.4, z: (Math.sign(rowZ - gz) || 1) * 6.4 };
      const doorW = W(gx + clinic.x, gz + clinic.z);
      const walkW = W(gx + clinic.x, rowZ);
      const entW = W(net.entrance.x, net.mainZ);
      const exit = W(net.exit.x, net.mainZ);
      let inPts, outPts;
      if (Math.abs(rowZ - net.mainZ) < 0.5 || colIn === undefined) {
        // อยู่ติดถนนหลัก (หรือไม่มีถนนแนวตั้งให้ลง): ไปตามถนนหลักแล้วเข้าทางเดินสั้น
        const onMain = W(gx + clinic.x, net.mainZ);
        inPts = [entW, onMain, doorW];
        outPts = [doorW, onMain, exit];
      } else {
        // ถนนหลัก → ถนนแนวตั้งข้างตึก → ถนนแถวของตึก → ทางเดินสั้นเข้าประตู (ขาออกใช้ถนนแนวตั้งฝั่งขวา)
        inPts = [entW, W(colIn, net.mainZ), W(colIn, rowZ), walkW, doorW];
        outPts = [doorW, walkW, W(colOut, rowZ), W(colOut, net.mainZ), exit];
      }
      const toClinic = makeRoadRoute(inPts);
      const toExit = makeRoadRoute(outPts);
      const lenIn = toClinic.getLength(), lenOut = toExit.getLength();
      const pairIdx = i >> 1;
      const seed = hashString(String(cln));
      const cycle = (lenIn + lenOut) / 2.4 + 70 + pairIdx * 9; // แต่ละคู่รอบไม่เท่ากัน จึงไม่กลับมาพร้อมกันอีก
      a.userData.overviewTravel = {
        seed, cycle, offset: seededRng(seed, pairIdx + 1, 5)() * cycle,
        toClinic, toExit, lenIn, lenOut, clinic,
        doorway: { x: clinic.x, z: Math.sign(clinic.z) * (BOX_W / 2 + 0.35) },
        exit
      };
      a.visible = false; // ให้ตารางเวลาเป็นตัวตัดสินว่าตอนนี้อยู่นอกฉาก/ในอาคาร/กำลังเดิน
    }
    a.userData.overviewMotion = prof;
    addEmojiFx(a);
    entry.group.add(a);
    entry.avatars.push(a);
    entry.walkPhase.push(Math.random() * Math.PI * 2);
    if (entry.avatars.length <= 2) addSpeechBubble(a, 2.85);
  }
  while (entry.avatars.length > target) {
    const a = entry.avatars.pop();
    entry.walkPhase.pop();
    entry.group.remove(a);
    disposeTree(a);
  }
}

function updateTravelAvatar(entry, a, i, time, dt) {
  const travel = a.userData.overviewTravel;
  const ov = a.userData.ov;
  const member = i & 1;
  const pairIdx = i >> 1;
  const partner = entry.avatars[member ? i - 1 : i + 1];
  const withPartner = Boolean(partner?.userData.overviewTravel);
  const lead = member ? partner.userData.overviewTravel : travel;

  const x = time + lead.offset;
  const loop = Math.floor(x / lead.cycle);
  if (ov.loop !== loop) ov.pausedSeconds = 0;
  const holdFloor = a.userData.yieldHoldLoop === loop ? (a.userData.yieldHoldFloor ?? 0) : 0;
  const u = Math.max(holdFloor, x - loop * lead.cycle - (ov.pausedSeconds || 0));
  if (!ov.plan || ov.loop !== loop || ov.withPartner !== withPartner) {
    ov.plan = buildOverviewPlans(lead, pairIdx, loop, withPartner, entry.avatars)[member];
    ov.loop = loop;
    ov.withPartner = withPartner;
  }
  const plan = ov.plan;
  const seg = findSeg(plan.segs, u);
  a.userData.currentTravelU = u;
  a.userData.currentTravelSeg = seg;
  const tau = u - seg.t0;

  if (seg.type === 'away' || seg.type === 'inside') {
    if (a.visible) {
      a.visible = false;
      setSpeech(a, 'ov-say', false);
      showEmoji(a, null);
    }
    ov.snap = true;
    return;
  }
  a.visible = true;

  let say = '';
  let emoji = null;
  const S = _stand;
  const clinic = travel.clinic, door = travel.doorway;
  const sign = Math.sign(clinic.z);

  switch (seg.type) {
    case 'walk': {
      a.userData.isMoving = true;
      const inbound = seg.leg === 'in';
      const route = inbound ? travel.toClinic : travel.toExit;
      const len = inbound ? travel.lenIn : travel.lenOut;
      const uc = THREE.MathUtils.clamp(plan.chatDist / len, 0.02, 0.9);
      const u0 = inbound ? seg.u0 : seg.leg === 'out' ? 0 : uc;
      const u1 = inbound ? seg.u1 : seg.leg === 'out' ? uc : 1;
      const p = THREE.MathUtils.clamp(tau / seg.d, 0, 1);
      const w = warpSample(seg.warp, p);
      const lat = seg.lat0 + (seg.lat1 - seg.lat0) * smooth01(p);
      routeAtU(route, u0 + (u1 - u0) * w.prog, lat, S);
      placeOverviewAvatar(a, ov, S.x, S.z, S.yaw, Math.abs(u1 - u0) * len / seg.d * w.speed, time, dt);
      if (inbound && plan.walkMonologue && u >= plan.walkMonologue.t0 && u < plan.walkMonologue.t1) {
        say = plan.walkMonologue.text;
        a.userData.isTalking = true;
      }
      break;
    }
    case 'explore': {
      // หยุดมองป้าย/ตึก: หันซ้าย-ขวาช้า ๆ เงยหน้าเล็กน้อย
      routeAtU(travel.toClinic, seg.u, 0, S);
      const ramp = THREE.MathUtils.clamp(tau / 0.9, 0, 1);
      const look = (Math.sin(tau * 1.25 + ov.seed) * 0.85 + Math.sin(tau * 0.5 + ov.seed * 2) * 0.45) * ramp;
      placeOverviewAvatar(a, ov, S.x, S.z, S.yaw + look, 0, time, dt, -0.04 * ramp);
      if (plan.exploreTalk && tau > 0.9 && tau < seg.d - 0.5) say = plan.exploreLine;
      break;
    }
    case 'queue': {
      placeOverviewAvatar(a, ov, clinic.x + Math.sin(time * 0.6 + ov.seed) * 0.1, clinic.z,
        Math.atan2(0, -sign) + Math.sin(time * 0.8 + ov.seed) * 0.15, 0, time, dt);
      if (tau > 0.8) say = 'รอเรียกตรวจ';
      break;
    }
    case 'enter':
    case 'leave': {
      a.userData.isMoving = true;
      const k = smooth01(tau / seg.d);
      const entering = seg.type === 'enter';
      const z = entering ? clinic.z + (door.z - clinic.z) * k : door.z + (clinic.z - door.z) * k;
      placeOverviewAvatar(a, ov, clinic.x, z, entering ? Math.atan2(0, -sign) : Math.atan2(0, sign),
        1.7 * (0.35 + 1.3 * Math.sin(Math.PI * Math.min(1, tau / seg.d))), time, dt);
      break;
    }
    default: { // chat | pause | emoji — ยืนที่จุดหยุดริมถนน
      routeAtU(travel.toExit, THREE.MathUtils.clamp(plan.chatDist / travel.lenOut, 0.02, 0.9), plan.lat, S);
      const paired = Boolean(plan.chat);
      const sgn = Math.sign(plan.lat) || 1;
      let yaw = paired ? Math.atan2(-S.sx * sgn, -S.sz * sgn) : S.yaw;
      let tilt = 0, lift = 0;
      if (seg.type === 'chat') {
        const partner = paired ? entry.avatars[member ? i - 1 : i + 1] : null;
        if (paired && partner) {
          const conversationKey = `${entry.cln}:pair-${pairIdx}`;
          a.userData.conversationActive = true;
          a.userData.conversationPartner = partner;
          a.userData.conversationKey = conversationKey;
          partner.userData.conversationActive = true;
          partner.userData.conversationPartner = a;
          partner.userData.conversationKey = conversationKey;
        }
        yaw += Math.sin(time * 0.7 + ov.seed) * 0.08;
        const c = plan.chat;
        let speaking = false;
        if (u >= c.t0 && u < c.t1) {
          const turn = Math.floor((u - c.t0) / CHAT_TURN_SECONDS);
          if (turn % 2 === (i & 1)) {
            speaking = true;
            say = CHAT_EXCHANGES[(plan.exchange + (turn >> 1)) % CHAT_EXCHANGES.length][i & 1];
          }
        }
        a.userData.isTalking = speaking;
        tilt = Math.sin(time * (speaking ? 6 : 1.4)) * (speaking ? 0.05 : 0.02); // พยักหน้าตอนพูด
      } else if (seg.type === 'pause') {
        yaw += Math.sin(tau * 0.9 + ov.seed) * 0.6;   // เดี่ยว: มองรอบตัวให้โล่งใจ
        tilt = -0.03;
      } else {
        const fade = THREE.MathUtils.clamp(1 - tau / seg.d * 0.5, 0, 1);
        lift = Math.abs(Math.sin(tau * 7)) * 0.09 * fade; // ดีใจตัวเด้ง
        tilt = Math.sin(tau * 5) * 0.04 * fade;
        emoji = plan.emoji;
      }
      placeOverviewAvatar(a, ov, S.x, S.z, yaw, 0, time, dt, tilt, lift);
    }
  }
  setSpeech(a, 'ov-say', Boolean(say), 2.85, say);
  showEmoji(a, emoji, tau, seg.d);
}

function updateWanderAvatar(entry, a, i, time) {
  // fallback: ไม่มีถนนให้เดินเข้า-ออก → เดินวนรอบอาคารเหมือนเดิม
  const motion = a.userData.overviewMotion || overviewMotionProfile(i, a.userData.overviewAgeGroup);
  const phase = entry.walkPhase[i] + time * motion.walkSpeed;
  const conversationPhase = ((time * motion.conversationSpeed + entry.pulse + motion.conversationOffset) % 20 + 20) % 20;
  const simulatingExam = entry.avatars.length > 1 && i < 2
    && conversationPhase >= motion.pauseStart
    && conversationPhase < motion.pauseStart + motion.pauseDuration;
  const partner = simulatingExam ? entry.avatars[i === 0 ? 1 : 0] : null;
  const conversationKey = simulatingExam ? `${entry.cln}:wander-pair` : '';
  a.userData.conversationActive = Boolean(simulatingExam && partner);
  a.userData.conversationPartner = partner || null;
  a.userData.conversationKey = conversationKey;
  if (partner) {
    partner.userData.conversationActive = true;
    partner.userData.conversationPartner = a;
    partner.userData.conversationKey = conversationKey;
  }
  if (simulatingExam) {
    const side = i === 0 ? -0.62 : 0.62;
    a.position.set(side, Math.abs(Math.sin(time * 2.2 + i)) * 0.035, 4.75);
    a.rotation.y = i === 0 ? -0.7 : 0.7;
    a.rotation.z = Math.sin(time * 1.7 + i) * 0.018;
  } else {
    const radius = 5.6 - (i % 3) * 0.78;
    a.position.set(
      Math.cos(phase + i) * radius,
      Math.abs(Math.sin(time * 3 + i)) * 0.05,
      Math.sin(phase + i) * radius
    );
    a.rotation.y = -phase + i;
    a.rotation.z = Math.sin(time * 1.35 + i) * 0.022;
  }
  if (i === 0) {
    const talking = simulatingExam && conversationPhase >= motion.pauseStart + motion.pauseDuration * 0.25
      && conversationPhase < motion.pauseStart + motion.pauseDuration * 0.62;
    a.userData.isTalking = talking;
    setSpeech(a, 'overview-dialogue', talking, 2.85, dialogueLine('patientNurse', time, entry.pulse, 20));
  } else if (i === 1) {
    const talking = simulatingExam && conversationPhase >= motion.pauseStart + motion.pauseDuration * 0.62
      && conversationPhase < motion.pauseStart + motion.pauseDuration * 0.95;
    a.userData.isTalking = talking;
    setSpeech(a, 'overview-dialogue', talking, 2.85, dialogueLine('nursePatient', time, entry.pulse + 1, 20));
  }
}

function yieldPriority(avatar) {
  if (avatar.userData.overviewPersona === 'wheelchair-with-helper' || avatar.userData.overviewPregnant) return 3;
  if (avatar.userData.overviewPersona === 'child-with-guardian' || avatar.userData.overviewAgeGroup === 'elder') return 2;
  return 0;
}

function resolveAvatarCollisions(entry, time, dt) {
  const busy = new Set();
  for (const [key, until] of entry.yieldCooldown) if (until <= time) entry.yieldCooldown.delete(key);

  for (const [key, event] of entry.yieldEvents) {
    const { yielder, passer } = event;
    const present = entry.avatars.includes(yielder) && entry.avatars.includes(passer);
    if (!present || !yielder.visible || !passer.visible || time >= event.endAt) {
      setSpeech(yielder, 'yield-dialogue', false);
      setSpeech(passer, 'yield-dialogue', false);
      if (yielder.userData.yieldHoldLoop === yielder.userData.ov?.loop) {
        yielder.userData.yieldHoldLoop = null;
        yielder.userData.yieldHoldFloor = null;
      }
      entry.yieldEvents.delete(key);
      continue;
    }

    busy.add(yielder); busy.add(passer);
    const progress = THREE.MathUtils.clamp((time - event.startAt) / 0.38, 0, 1);
    const eased = smooth01(progress);
    const x = event.startX + event.sideX * YIELD_STEP_ASIDE * eased;
    const z = event.startZ + event.sideZ * YIELD_STEP_ASIDE * eased;
    const faceYaw = Math.atan2(passer.position.x - x, passer.position.z - z);
    const ov = yielder.userData.ov;
    if (ov) ov.pausedSeconds = (ov.pausedSeconds || 0) + Math.max(0, Math.min(dt, 0.1));
    placeOverviewAvatar(yielder, ov, x, z, faceYaw, 0, time, dt);
    yielder.userData.isMoving = false;
    setSpeech(yielder, 'ov-say', false);
    setSpeech(passer, 'ov-say', false);

    const firstTurn = time < event.startAt + CHAT_TURN_SECONDS;
    const secondTurn = !firstTurn && time < event.endAt;
    setSpeech(yielder, 'yield-dialogue', firstTurn, 2.85, event.apology);
    setSpeech(passer, 'yield-dialogue', secondTurn, 2.85, event.response);
    yielder.userData.isTalking = firstTurn;
    passer.userData.isTalking = secondTurn;
    yielder.userData.conversationActive = true;
    yielder.userData.conversationPartner = passer;
    yielder.userData.conversationKey = event.conversationKey;
    passer.userData.conversationActive = true;
    passer.userData.conversationPartner = yielder;
    passer.userData.conversationKey = event.conversationKey;
  }

  for (let i = 0; i < entry.avatars.length; i++) {
    const a = entry.avatars[i];
    if (!a.visible || !a.userData.isMoving || !a.userData.overviewTravel || busy.has(a)) continue;
    for (let j = i + 1; j < entry.avatars.length; j++) {
      const b = entry.avatars[j];
      if (!b.visible || !b.userData.isMoving || !b.userData.overviewTravel || busy.has(b)) continue;
      const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
      if (dx * dx + dz * dz > COLLISION_TRIGGER_DISTANCE * COLLISION_TRIGGER_DISTANCE) continue;

      const priorityA = yieldPriority(a), priorityB = yieldPriority(b);
      const rng = seededRng(hashString(`${entry.group.id}:${i}:${j}:${Math.floor(time / 8)}`));
      const yielder = priorityA < priorityB ? a : priorityB < priorityA ? b : rng() < 0.5 ? a : b;
      const passer = yielder === a ? b : a;
      const yieldIndex = yielder === a ? i : j;
      const passIndex = yielder === a ? j : i;
      const pairKey = `${Math.min(i, j)}:${Math.max(i, j)}`;
      if (entry.yieldCooldown.has(pairKey)) continue;

      const yaw = yielder.rotation.y;
      const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
      const towardSide = (passer.position.x - yielder.position.x) * rightX
        + (passer.position.z - yielder.position.z) * rightZ;
      const side = towardSide > 0 ? -1 : 1;
      const female = yielder.userData.overviewGender === 'f';
      const passerFemale = passer.userData.overviewGender === 'f';
      const conversationKey = `${entry.group.id}:yield-${yieldIndex}-${passIndex}-${Math.floor(time / 8)}`;
      const event = {
        yielder, passer, startAt: time, endAt: time + YIELD_DURATION,
        startX: yielder.position.x, startZ: yielder.position.z,
        sideX: rightX * side, sideZ: rightZ * side,
        apology: female ? 'ขอโทษนะคะ' : 'ขอโทษนะครับ',
        response: passerFemale ? 'ไม่เป็นไรค่ะ\nเชิญก่อนเลย' : 'ไม่เป็นไรครับ\nเชิญก่อนเลย',
        conversationKey
      };
      yielder.userData.yieldHoldLoop = yielder.userData.ov.loop;
      yielder.userData.yieldHoldFloor = yielder.userData.currentTravelSeg?.t0 ?? yielder.userData.currentTravelU ?? 0;
      entry.yieldEvents.set(pairKey, event);
      entry.yieldCooldown.set(pairKey, time + YIELD_DURATION + 1.2);
      busy.add(yielder); busy.add(passer);
      break;
    }
  }
}

function updateAvatars(entry, time, dt = 0.016) {
  for (let i = 0; i < entry.avatars.length; i++) {
    const a = entry.avatars[i];
    a.userData.conversationActive = false;
    a.userData.conversationPartner = null;
    a.userData.conversationKey = '';
    a.userData.isTalking = false;
    a.userData.isMoving = false;
  }
  for (let i = 0; i < entry.avatars.length; i++) {
    const a = entry.avatars[i];
    if (a.userData.overviewTravel) updateTravelAvatar(entry, a, i, time, dt);
    else updateWanderAvatar(entry, a, i, time);
  }
  resolveAvatarCollisions(entry, time, dt);
}

function conversationPairs() {
  const pairs = [];
  const seen = new Set();
  for (const entry of deptMeshes.values()) {
    for (const avatar of entry.avatars) {
      const partner = avatar.userData.conversationPartner;
      const key = avatar.userData.conversationKey;
      if (!avatar.visible || !avatar.userData.conversationActive || !partner?.visible || !key || seen.has(key)) continue;
      seen.add(key);
      pairs.push({
        key,
        a: avatar,
        b: partner,
        speaker: avatar.userData.isTalking ? avatar : (partner.userData.isTalking ? partner : avatar)
      });
    }
  }
  return pairs;
}

function fallbackConversationTarget() {
  for (const entry of deptMeshes.values()) {
    const visible = entry.avatars.filter((avatar) => avatar.visible);
    if (visible.length >= 2) return { key: `${entry.cln}:fallback-pair`, a: visible[0], b: visible[1], speaker: visible[0] };
    if (visible.length === 1) return { key: `${entry.cln}:fallback-single`, a: visible[0], b: null, speaker: visible[0] };
  }
  return null;
}

function overviewCameraZoom() {
  const canvas = renderer?.domElement;
  const aspect = canvas ? canvas.clientWidth / Math.max(canvas.clientHeight, 1) : 1;
  return aspect < 0.8 ? 0.62 : 1;
}

function updateConversationCamera(pair) {
  if (!pair?.a?.visible) return false;
  pair.a.getWorldPosition(conversationFocus.aWorld);
  conversationFocus.target.copy(conversationFocus.aWorld);
  if (pair.b?.visible) {
    pair.b.getWorldPosition(conversationFocus.bWorld);
    conversationFocus.target.lerp(conversationFocus.bWorld, 0.5);
  }
  cam.tpx = conversationFocus.target.x;
  cam.tpz = conversationFocus.target.z;
  const canvas = renderer?.domElement;
  const aspect = canvas ? canvas.clientWidth / Math.max(canvas.clientHeight, 1) : 1;
  cam.tzoom = aspect < 0.8 ? 7.4 : 9.1;
  return true;
}

function updateConversationFocus(time) {
  if (!conversationFocus.active || zoomMode.cln) return;
  const pairs = conversationPairs();
  const current = conversationFocus.current;
  const currentStillVisible = current?.a?.visible && (!current.b || current.b.visible);
  if (!currentStillVisible || time >= conversationFocus.nextSwitchAt) {
    let next = null;
    if (pairs.length) {
      const currentIndex = current ? pairs.findIndex((pair) => pair.key === current.key) : -1;
      if (currentIndex >= 0 && pairs.length > 1) next = pairs[(currentIndex + 1) % pairs.length];
      else next = pairs[conversationFocus.rotation++ % pairs.length];
    } else {
      next = fallbackConversationTarget();
    }
    if (next) {
      conversationFocus.current = next;
      conversationFocus.currentKey = next.key;
      conversationFocus.nextSwitchAt = time + conversationFocus.switchEvery;
    }
  }
  updateConversationCamera(conversationFocus.current);
}

function applyStatus(e) {
  e.wallMat.color.copy(WALL_BASE).lerp(e.status, 0.16);
  e.bandMat.color.copy(e.status);
  e.beaconMat.color.copy(e.status);
  e.beaconMat.emissive.copy(e.status);
}

function animateEntry(e, t, dt) {
  // สีเปลี่ยนแบบนุ่ม ๆ เมื่อค่าความหนาแน่นอัปเดต
  if (!e.status.equals(e.target)) {
    e.status.lerp(e.target, 1 - Math.exp(-dt * 4));
    const dr = e.status.r - e.target.r, dg = e.status.g - e.target.g, db = e.status.b - e.target.b;
    if (dr * dr + dg * dg + db * db < 1e-6) e.status.copy(e.target);
    applyStatus(e);
  }
  if (e.hover !== e.hoverTarget) {
    e.hover += (e.hoverTarget - e.hover) * Math.min(1, dt * 12);
    if (Math.abs(e.hover - e.hoverTarget) < 0.01) e.hover = e.hoverTarget;
    e.wallMat.emissiveIntensity = e.hover * 0.12;
  }
  if (!prefersReducedMotion) e.beaconMat.emissiveIntensity = 0.75 + 0.25 * Math.sin(t * 2.2 + e.pulse);
  updateAvatars(e, t, dt);
}

function updateColorsAndCounts() {
  const seen = new Set();
  for (const item of latest) {
    seen.add(item.cln);
    const entry = deptMeshes.get(item.cln);
    if (!entry) { buildDept(item); continue; }
    entry.target.set(densityColor(item.density?.value));
    entry.serviceCount.userData.updateCount(clinicArrivalCount(item));
    const visiblePatients = Math.max(Number(item.queue?.waiting_total) || 0, clinicArrivalCount(item) > 0 ? 1 : 0);
    syncAvatars(item.cln, entry, visiblePatients);
  }
  for (const cln of [...deptMeshes.keys()]) {
    if (!seen.has(cln) && cln !== zoomMode.cln) removeDept(cln); // เก็บคลินิกที่ค้นหาไว้จนกว่าจะออกจากโหมดขยาย
  }
}

/* ---------- พื้นสนาม / ต้นไม้ / สภาพแวดล้อม ---------- */

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const ctx = c.getContext('2d');
  // ไล่เฉดเฉพาะส่วนบน แล้วนิ่งเป็นสีขอบฟ้า เพื่อให้ขอบสนามที่จางหายต่อกับพื้นหลังได้เนียน
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, LOOK.skyTop);
  g.addColorStop(0.38, LOOK.horizon);
  g.addColorStop(1, LOOK.horizon);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeGrassTexture() {
  const rnd = mulberry32(7);
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#9ab986';
  ctx.fillRect(0, 0, S, S);
  // ปื้นสีขนาดใหญ่ (วาดซ้อนข้ามขอบให้ต่อกันไร้รอย) ลดความรู้สึกว่าเป็นลายซ้ำ
  for (let i = 0; i < 46; i++) {
    const x = rnd() * S, y = rnd() * S, r = 50 + rnd() * 110;
    const col = rnd() > 0.5
      ? `hsla(${92 + rnd() * 18},34%,${58 + rnd() * 6}%,.20)`
      : `hsla(${96 + rnd() * 18},30%,${42 + rnd() * 6}%,.16)`;
    const clear = col.replace(/,[.\d]+\)$/, ',0)');
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      const gx = x + dx, gy = y + dy;
      if (gx + r < 0 || gx - r > S || gy + r < 0 || gy - r > S) continue;
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
      g.addColorStop(0, col);
      g.addColorStop(1, clear);
      ctx.fillStyle = g;
      ctx.fillRect(gx - r, gy - r, r * 2, r * 2);
    }
  }
  // เกล็ดใบหญ้าละเอียด
  for (let i = 0; i < 7000; i++) {
    ctx.fillStyle = `hsla(${88 + rnd() * 24},${28 + rnd() * 14}%,${40 + rnd() * 20}%,.22)`;
    ctx.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 2 + rnd() * 4);
  }
  return canvasTexture(c, { repeat: [1, 1] });
}

// ขอบสนามจางเป็นสีขอบฟ้า (alpha 1 ที่ขอบ → 0 เข้าด้านใน)
function edgeFadeTexture(half) {
  const S = 256, P = half * 2 + 0.5;
  const fz = Math.min(0.45, LOOK.edgeFade / P);
  const guard = 0.25 / P; // ขอบสนามจริงอยู่ลึกเข้ามาจากระนาบนี้ 0.25 หน่วย
  const n = parseInt(LOOK.horizon.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S, v = (y + 0.5) / S;
    // แยกแกน x/y แล้วคูณกัน → มุมสนามจางโค้งนุ่ม ไม่เป็นรอยต่อทแยง
    const f = (e) => { const t = Math.min(1, Math.max(0, (e - guard) / fz)); return t * t * (3 - 2 * t); };
    const sx = f(Math.min(u, 1 - u)), sy = f(Math.min(v, 1 - v));
    const i = (y * S + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b;
    img.data[i + 3] = Math.round((1 - sx * sy) * 255);
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(c);
}

// env map อย่างง่าย (ท้องฟ้า + แผงแสง) ให้พื้นผิวกระจก/โลหะมีการสะท้อนที่สมจริง ไม่ต้องโหลดไฟล์ HDR
function buildEnvironment() {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 32, 16);
  const colors = [];
  const p = geo.attributes.position;
  const top = new THREE.Color(0.55, 0.72, 0.95), mid = new THREE.Color(0.86, 0.89, 0.9), bot = new THREE.Color(0.34, 0.32, 0.28);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 50;
    if (y > 0) c.copy(mid).lerp(top, Math.pow(y, 0.7)); else c.copy(mid).lerp(bot, Math.min(1, -y * 2));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  envScene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(6), side: THREE.DoubleSide }));
  panel.position.set(30, 40, 20);
  panel.lookAt(0, 0, 0);
  envScene.add(panel);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  geo.dispose();
  return rt.texture;
}

function buildGround(half, deptPositions) {
  const g = new THREE.Group();

  const grass = makeGrassTexture();
  grass.repeat.set((half * 2) / 40, (half * 2) / 40);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2, half * 2).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: grass, roughness: 1, metalness: 0, envMapIntensity: 0.2 })
  );
  plane.receiveShadow = true;
  g.add(plane);

  const grid = new THREE.GridHelper(half * 2, Math.max(2, Math.round((half * 2) / TILE)), 0xffffff, 0xffffff);
  grid.material.transparent = true;
  grid.material.opacity = 0.08;
  grid.material.depthWrite = false;
  grid.position.y = 0.03;
  g.add(grid);

  // ขอบสนามจางหายเข้าท้องฟ้า (ต้นไม้ถูกจำกัดให้อยู่นอกแถบนี้ เพราะ overlay แตะได้เฉพาะของที่ต่ำกว่า 0.2)
  const fade = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2 + 0.5, half * 2 + 0.5).rotateX(-Math.PI / 2),
    own(new THREE.MeshBasicMaterial({ map: edgeFadeTexture(half), transparent: true, depthWrite: false, toneMapped: false }))
  );
  fade.position.y = 0.2;
  fade.renderOrder = -1;
  g.add(fade);

  // ถนน campus: วางในช่องว่างระหว่างอาคาร ไม่พาดผ่านตัวตึก
  const roadMat = std(0x46515c, 0.92);
  const curbMat = std(0xb8c3c8, 0.95);
  const laneMat = std(0xf4d35e, 0.7);
  const xs = [...new Set(deptPositions.map((p) => p.x))].sort((a, b) => a - b);
  const zs = [...new Set(deptPositions.map((p) => p.z))].sort((a, b) => a - b);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const rowRoadZs = zs.slice(0, -1).map((z, i) => (z + zs[i + 1]) / 2);
  const colRoadXs = xs.slice(0, -1).map((x, i) => (x + xs[i + 1]) / 2);
  const mainZ = rowRoadZs.length > 1 ? rowRoadZs[1] : (rowRoadZs[0] ?? (minZ + maxZ) / 2);
  const entranceX = minX - 18;
  const exitX = maxX + 18;
  overviewNetwork = { entrance: { x: entranceX, z: mainZ }, exit: { x: exitX, z: mainZ }, mainZ, rowRoadZs, colRoadXs };
  // แยกระดับผิวถนนทีละเล็กน้อย ป้องกันผิวกล่องที่ตัดกันอยู่ระนาบเดียวกันเกิด z-fighting
  // layer: main < row < column < walkway < marking — ต่างกันเพียงพอสำหรับ depth buffer แต่ไม่เห็นเป็นขั้นด้วยตา
  const road = (w, d, x, z, material = roadMat, layer = 0) => {
    const y = 0.04 + layer * 0.012;
    const mesh = box(g, w, 0.08, d, x, y, z, material, false, true);
    mesh.renderOrder = 10 + layer;
    return mesh;
  };
  const roadLength = exitX - entranceX;
  road(roadLength, 5.2, (entranceX + exitX) / 2, mainZ, roadMat, 0);
  road(5.2, 5.2, entranceX, mainZ, curbMat, 2);
  road(5.2, 5.2, exitX, mainZ, curbMat, 2);
  rowRoadZs.forEach((z) => road(roadLength - 4, 4.2, (entranceX + exitX) / 2, z, roadMat, 1));
  colRoadXs.forEach((x) => road(4.2, maxZ - minZ + 8, x, (minZ + maxZ) / 2, roadMat, 2));
  // ทางเดินสั้นจากประตูแต่ละอาคารไปยังถนนแถวที่ใกล้ที่สุด
  deptPositions.forEach((p) => {
    const nearest = rowRoadZs.reduce((best, z) => Math.abs(z - p.z) < Math.abs(best - p.z) ? z : best, rowRoadZs[0] ?? mainZ);
    road(1.35, Math.max(1.5, Math.abs(nearest - p.z)), p.x, (nearest + p.z) / 2, curbMat, 3);
  });
  for (let x = entranceX + 8; x < exitX - 4; x += 8) road(1.8, 0.12, x, mainZ, laneMat, 4);
  addLabel(g, 'ทางเข้า', entranceX, 0.7, mainZ - 2.5, 92);
  addLabel(g, 'ทางออก', exitX, 0.7, mainZ - 2.5, 92);

  // ต้นไม้ (InstancedMesh: 3 draw call ทั้งสนาม) — เว้นพื้นที่ลานอาคารและทางเดิน avatar
  const rnd = mulberry32(1234);
  const clear = BOX_W / 2 + 5;
  const spots = [];
  for (let n = 0; n < 700 && spots.length < 90; n++) {
    const treeLim = half - LOOK.edgeFade - 3; // ไม่ปลูกในแถบขอบสนามที่จางหาย
    const x = (rnd() * 2 - 1) * treeLim;
    const z = (rnd() * 2 - 1) * treeLim;
    if (deptPositions.some((p) => Math.abs(p.x - x) < clear && Math.abs(p.z - z) < clear)) continue;
    if (rowRoadZs.some((roadZ) => Math.abs(z - roadZ) < 3) || colRoadXs.some((roadX) => Math.abs(x - roadX) < 3)) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 5)) continue;
    spots.push({ x, z, s: 0.8 + rnd() * 0.7, r: rnd() * Math.PI * 2, h: 0.24 + rnd() * 0.1, l: 0.3 + rnd() * 0.1 });
  }
  if (spots.length) {
    const n = spots.length;
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.26, 1.6, 8), std(0x6b4f3a, 1), n);
    // พุ่มใบแบบเรียบนุ่ม (ไม่ใช้ flatShading) 3 ก้อนเหลื่อมกัน ให้ทรงต้นไม้ดูเป็นธรรมชาติ
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, envMapIntensity: 0.3 });
    const leaf1 = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.4, 2), leafMat, n);
    const leaf2 = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.0, 2), leafMat, n);
    const leaf3 = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.9, 2), leafMat, n);
    const d = new THREE.Object3D();
    const col = new THREE.Color();
    spots.forEach((s, i) => {
      const put = (mesh, y, k, ox = 0, oz = 0) => {
        d.position.set(s.x + ox * s.s, y * s.s, s.z + oz * s.s);
        d.rotation.set(0, s.r, 0);
        d.scale.set(s.s * k, s.s * k, s.s * k);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      };
      put(trunk, 0.8, 1);
      put(leaf1, 2.6, 1);
      put(leaf2, 3.8, 0.9);
      put(leaf3, 3.0, 0.75, 0.9, -0.6);
      col.setHSL(s.h, 0.36, s.l);
      leaf1.setColorAt(i, col);
      col.setHSL(s.h, 0.36, Math.min(0.5, s.l + 0.05));
      leaf2.setColorAt(i, col);
      col.setHSL(s.h + 0.01, 0.34, Math.max(0.2, s.l - 0.03));
      leaf3.setColorAt(i, col);
    });
    for (const m of [trunk, leaf1, leaf2, leaf3]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
  }
  return g;
}

function setShadowExtent(r) {
  const c = sun.shadow.camera;
  c.left = -r; c.right = r; c.top = r; c.bottom = -r;
  c.updateProjectionMatrix();
  sun.shadow.needsUpdate = true;
}

/* ---------- init ---------- */

export function init3D(canvas, overview) {
  latest = topClinicsByArrivals(clinicsWithService(overview), OVERVIEW_CLINIC_LIMIT);
  syncOverviewSlots(latest);
  if (inited) { updateColorsAndCounts(); return; }
  inited = true;
  ac = new AbortController();
  const sig = { signal: ac.signal };

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping; // คงเฉดสีจริงได้ดี ไม่ทำให้สีซีด
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);
  canvas.style.touchAction = 'none'; // ให้ลากแพนบนมือถือได้โดยหน้าไม่เลื่อน

  scene = new THREE.Scene();
  scene.background = makeSkyTexture();
  scene.environment = buildEnvironment();
  if ('environmentIntensity' in scene) scene.environmentIntensity = ENV_INTENSITY;

  const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
  const FRUSTUM = 55;
  camera = new THREE.OrthographicCamera(-FRUSTUM * aspect, FRUSTUM * aspect, FRUSTUM, -FRUSTUM, -200, 400);
  camera.position.set(R * Math.SQRT1_2, DIR_Y, R * Math.SQRT1_2);
  camera.zoom = cam.zoom;
  camera.updateProjectionMatrix();
  camera.lookAt(0, 0, 0);
  if (aspect < 0.8) cam.tzoom = 0.62; // จอแนวตั้ง (มือถือ) ซูมออกให้เห็นทั้งแผนผัง

  // แสง: ท้องฟ้า/พื้นสะท้อน + ดวงอาทิตย์โทนอุ่น + แสงเติมเย็นจากด้านตรงข้าม
  scene.add(new THREE.HemisphereLight(0xdcebff, 0x908a74, LOOK.hemi * LIGHT_K));
  sun = new THREE.DirectionalLight(0xfff0dc, LOOK.sun * LIGHT_K);
  sun.position.set(30, 60, 20).normalize().multiplyScalar(150);
  sun.castShadow = true;
  const shadowRes = Math.min(coarse ? 1024 : 2048, renderer.capabilities.maxTextureSize || 2048); // จำกัดเงาให้เริ่มฉากเร็วและลด VRAM
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0xbcd4ff, LOOK.fill * LIGHT_K);
  fill.position.set(-40, 30, -30);
  scene.add(fill);

  const xs = latest.map((d) => overviewSlots.get(d.cln)?.x ?? (d.pos ? d.pos.x : 0));
  const zs = latest.map((d) => overviewSlots.get(d.cln)?.z ?? (d.pos ? d.pos.y : 0));
  center = {
    x: ((Math.min(...xs) + Math.max(...xs)) / 2) * TILE,
    z: ((Math.min(...zs) + Math.max(...zs)) / 2) * TILE
  };
  const deptPositions = latest.map((d) => ({
    x: (overviewSlots.get(d.cln)?.x ?? (d.pos ? d.pos.x : 0)) * TILE - center.x,
    z: (overviewSlots.get(d.cln)?.z ?? (d.pos ? d.pos.y : 0)) * TILE - center.z
  }));
  const maxAbs = Math.max(0, ...deptPositions.map((p) => Math.max(Math.abs(p.x), Math.abs(p.z))));
  groundHalf = Math.max(TILE * 3, maxAbs + TILE * 1.6);
  panLimit = groundHalf * 0.8;
  setShadowExtent(groundHalf * 1.15);

  ground = buildGround(groundHalf, deptPositions);
  scene.add(ground);

  for (const item of latest) buildDept(item);

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();

  canvas.addEventListener('click', onClick, sig);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), sig); // กดจอค้างบน Android ไม่ต้องเปิดเมนู
  canvas.addEventListener('pointerleave', () => setHover(null, 0, 0), sig);
  canvas.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size >= 2) {
      const points = [...activePointers.values()];
      pinchDistance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      drag.on = false;
      drag.moved = true;
      drag.vx = 0; drag.vz = 0;
    } else {
      drag.on = true; drag.moved = false;
      drag.x = drag.sx = e.clientX; drag.y = drag.sy = e.clientY;
      drag.vx = 0; drag.vz = 0; drag.lastMoveAt = e.timeStamp;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ไม่เป็นไร */ }
  }, sig);
  const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchDistance = 0;
    if (activePointers.size === 1) {
      const point = activePointers.values().next().value;
      drag.on = true;
      drag.x = drag.sx = point.x; drag.y = drag.sy = point.y;
      drag.lastMoveAt = e.timeStamp;
      drag.vx = 0; drag.vz = 0;
    } else {
      drag.on = false;
    }
  };
  window.addEventListener('pointerup', endPointer, sig);
  window.addEventListener('pointercancel', endPointer, sig);
  canvas.addEventListener('pointermove', onPointerMove, sig);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.tzoom = Math.min(10, Math.max(0.12, cam.tzoom * (e.deltaY > 0 ? 0.9 : 1.1)));
  }, { passive: false, signal: ac.signal });

  const resize = () => {
    const w = canvas.clientWidth, h = Math.max(canvas.clientHeight, 1);
    const a = w / h;
    camera.left = -FRUSTUM * a; camera.right = FRUSTUM * a;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    ac.signal.addEventListener('abort', () => ro.disconnect());
  } else {
    window.addEventListener('resize', resize, sig);
  }
  resize();

  let lastT = 0;
  const loop = (now) => {
    const t = (now ?? performance.now()) / 1000;
    const dt = Math.min(0.1, Math.max(0, t - lastT)) || 0.016;
    lastT = t;
    const k = 1 - Math.exp(-dt * 9); // กล้องตอบสนองไวขึ้นโดยไม่ผูกกับ fps
    if (!drag.on && activePointers.size === 0) {
      cam.tpx += drag.vx * dt;
      cam.tpz += drag.vz * dt;
      const friction = Math.exp(-dt * 7.5);
      drag.vx *= friction; drag.vz *= friction;
      if (Math.abs(drag.vx) < 0.6) drag.vx = 0;
      if (Math.abs(drag.vz) < 0.6) drag.vz = 0;
    }
    // ใช้ขอบเขตเดียวกันทั้งภาพรวมและภายในคลินิก เพื่อให้ลากได้อิสระโดยไม่
    // สะดุดเมื่อเปลี่ยนโหมด แต่ยังกันไม่ให้กล้องหลุดออกไปไกลจนหาฉากไม่เจอ
    const lim = Math.max(panLimit, 240);
    cam.tpx = Math.max(-lim, Math.min(lim, cam.tpx));
    cam.tpz = Math.max(-lim, Math.min(lim, cam.tpz));
    cam.px += (cam.tpx - cam.px) * k;
    cam.pz += (cam.tpz - cam.pz) * k;
    const previousZoom = cam.zoom;
    cam.zoom += (cam.tzoom - cam.zoom) * k;
    if (cam.zoom !== previousZoom) {
      camera.zoom = cam.zoom;
      camera.updateProjectionMatrix();
    }
    camera.position.set(R * Math.SQRT1_2 + cam.px, DIR_Y, R * Math.SQRT1_2 + cam.pz);
    camera.lookAt(cam.px, 0, cam.pz);
    if (!zoomMode.cln) {
      for (const entry of deptMeshes.values()) animateEntry(entry, t, dt); // ซ่อนอยู่ไม่ต้องคำนวณ
      updateConversationFocus(t);
    }
    // Reduced-motion จะลดความแรงของ idle motion ภายใน แต่ไม่หยุด simulation
    // ที่ผู้ใช้เปิดเพื่อดูการตรวจและการเคลื่อนไหวของบุคลากร/ผู้รับบริการ
    if (interior.group) updateInteriorFigures(t);
    renderer.render(scene, camera);
  };
  animationLoop = loop;
  renderer.setAnimationLoop(sceneActive && !document.hidden ? animationLoop : null);
  // หยุด render เมื่อแท็บหรือ view ถูกซ่อน (ประหยัดแบตและ GPU)
  document.addEventListener('visibilitychange', () => {
    renderer.setAnimationLoop(sceneActive && !document.hidden ? animationLoop : null);
  }, sig);
}

export function setScene3DActive(active) {
  sceneActive = Boolean(active);
  if (renderer) renderer.setAnimationLoop(sceneActive && !document.hidden ? animationLoop : null);
}

// เรียกเมื่อออกจากหน้า (กรณี SPA) เพื่อคืนทรัพยากรทั้งหมด
export function destroy3D() {
  if (!inited) return;
  ac.abort();
  renderer.setAnimationLoop(null);
  animationLoop = null;
  sceneActive = false;
  for (const cln of [...deptMeshes.keys()]) removeDept(cln);
  if (interior.group) { scene.remove(interior.group); disposeTree(interior.group); }
  labelGen++; sweepLabels();
  scene.environment?.dispose();
  scene.background?.dispose();
  renderer.dispose();
  geoCache.forEach((g) => g.dispose());
  matCache.forEach((m) => m.dispose());
  geoCache.clear(); matCache.clear();
  buildingParts = null; floorMatCache = null; wallTexCache = null;
  if (ground) { disposeTree(ground); ground = null; }
  keepAlive.forEach((x) => x.dispose?.());
  keepAlive.length = 0;
  deptMeshes.clear();
  interior.group = null; interior.cln = null; interior.figures = []; interior.hallFigures = []; interior.roomDoctors = []; interior.sig = '';
  zoomMode.cln = null;
  conversationFocus.active = false;
  conversationFocus.current = null;
  conversationFocus.currentKey = '';
  speechMaterials.forEach((material) => {
    material.map?.dispose();
    material.dispose();
  });
  speechMaterials.clear();
  emojiMaterials.forEach((material) => {
    material.map?.dispose();
    material.dispose();
  });
  emojiMaterials.clear();
  inited = false;
}

export function update3D(payload) {
  latest = topClinicsByArrivals(clinicsWithService(payload.data), OVERVIEW_CLINIC_LIMIT);
  syncOverviewSlots(latest);
  updateColorsAndCounts();
}

/* ---------- การเลือก/โฮเวอร์ ---------- */

function pickAt(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects([...deptMeshes.values()].map((d) => d.box), false);
  return hits.length ? hits[0].object.userData.cln : null;
}

function onClick(e) {
  if (drag.moved) return; // เป็นการลากแพน ไม่ใช่การแตะ
  const cln = pickAt(e.clientX, e.clientY);
  if (cln && pickCb) { pickCb(cln); return; }
  if (!cln && zoomMode.cln && pickCb) pickCb(null); // คลิกพื้นหลังขณะขยาย = พับ sheet
}

const tooltip = () => document.getElementById('tooltip3d');

function setHover(cln, ox, oy) {
  const el = tooltip();
  if (hoverCln !== cln) {
    const prev = deptMeshes.get(hoverCln);
    if (prev) prev.hoverTarget = 0;
    const next = deptMeshes.get(cln);
    if (next) next.hoverTarget = 1;
    hoverCln = cln;
    renderer.domElement.style.cursor = cln ? 'pointer' : '';
  }
  if (!el) return;
  const item = cln && latest.find((x) => x.cln === cln);
  if (!item) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.style.left = `${ox + 14}px`;
  el.style.top = `${oy + 10}px`;
  el.textContent = `${item.name} · คิวรอ ${item.queue?.waiting_total ?? 0}`;
}

let hoverRaf = 0, hoverEvt = null;
function onPointerMove(e) {
  if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activePointers.size >= 2) {
    const points = [...activePointers.values()];
    const nextDistance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    if (pinchDistance > 0 && nextDistance > 0) {
      cam.tzoom = Math.min(10, Math.max(0.12, cam.tzoom * (nextDistance / pinchDistance)));
    }
    pinchDistance = nextDistance;
    drag.moved = true;
    return;
  }
  if (drag.on) {
    if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) drag.moved = true;
    const panX = -(e.clientX - drag.x) * 0.09 / camera.zoom;
    const panZ = -(e.clientY - drag.y) * 0.09 / camera.zoom;
    cam.tpx += panX;
    cam.tpz += panZ;
    const elapsed = Math.max(1, Math.min(80, e.timeStamp - drag.lastMoveAt || 16));
    const velocityBlend = 1 - Math.exp(-elapsed / 32);
    drag.vx = THREE.MathUtils.clamp(drag.vx + (panX * 1000 / elapsed - drag.vx) * velocityBlend, -160, 160);
    drag.vz = THREE.MathUtils.clamp(drag.vz + (panZ * 1000 / elapsed - drag.vz) * velocityBlend, -160, 160);
    drag.lastMoveAt = e.timeStamp;
    drag.x = e.clientX; drag.y = e.clientY;
    return;
  }
  if (zoomMode.cln || e.pointerType === 'touch') return;
  hoverEvt = { x: e.clientX, y: e.clientY, ox: e.offsetX, oy: e.offsetY };
  if (hoverRaf) return;
  hoverRaf = requestAnimationFrame(() => { // raycast อย่างมากเฟรมละครั้ง
    hoverRaf = 0;
    if (hoverEvt && inited) setHover(pickAt(hoverEvt.x, hoverEvt.y), hoverEvt.ox, hoverEvt.oy);
  });
}

export function setPickHandler(cb) { pickCb = cb; }

export function startConversationFocus() {
  if (!inited || zoomMode.cln) return false;
  conversationFocus.active = true;
  conversationFocus.current = null;
  conversationFocus.currentKey = '';
  conversationFocus.nextSwitchAt = 0;
  conversationFocus.rotation = 0;
  updateConversationFocus(performance.now() / 1000);
  return true;
}

export function stopConversationFocus() {
  const wasActive = conversationFocus.active;
  conversationFocus.active = false;
  conversationFocus.current = null;
  conversationFocus.currentKey = '';
  conversationFocus.nextSwitchAt = 0;
  if (inited && !zoomMode.cln) {
    cam.tpx = 0;
    cam.tpz = 0;
    cam.tzoom = overviewCameraZoom();
  }
  return wasActive;
}

/*=======================================
  โหมดภาพในคลินิก (แสดงทีละ 1 คลินิก) — เลย์เอาต์กะทัดรัด มุมมองมือถือ
  ทั้งฉากกว้างราว 14 หน่วย โมเดลใหญ่เต็มจอแบบเกมจำลอง
=======================================*/

export function focusDept(cln, item = null) {
  if (!inited) return false;
  if (!deptMeshes.has(cln)) {
    if (!item) return false;
    buildDept(item);
  }
  stopConversationFocus();
  zoomMode.cln = cln;
  setHover(null, 0, 0);
  deptMeshes.forEach((e) => { e.group.visible = false; });
  if (ground) ground.visible = false;
  setShadowExtent(15); // เงาในห้องคมขึ้น
  const canvas = renderer.domElement;
  const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
  cam.tpx = 0; cam.tpz = -0.5;
  cam.tzoom = aspect < 0.8 ? 3.6 : 4.6;
  return true;
}

export function exitZoom() {
  zoomMode.cln = null;
  deptMeshes.forEach((e) => { e.group.visible = true; });
  if (ground) ground.visible = true;
  setShadowExtent(groundHalf * 1.15);
  cam.tpx = 0; cam.tpz = 0; cam.tzoom = 1;
  if (interior.group) {
    scene.remove(interior.group);
    disposeTree(interior.group);
    interior.group = null; interior.cln = null; interior.figures = []; interior.hallFigures = []; interior.roomDoctors = []; interior.sig = '';
  }
  const visible = new Set(latest.map((item) => item.cln));
  for (const cln of [...deptMeshes.keys()]) if (!visible.has(cln)) removeDept(cln);
  labelGen++; sweepLabels();
}

function addLabel(group, text, x, y, z, scaleDiv = 30, theme = 'default') {
  const lb = cachedLabel(text, scaleDiv, theme);
  lb.position.set(x, y, z);
  group.add(lb);
  return lb;
}

function makeStatusLabel(text, background, foreground = '#ffffff') {
  const canvas = document.createElement('canvas');
  canvas.width = 420;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 32);
  ctx.fill();
  ctx.fillStyle = foreground;
  ctx.font = '800 32px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, toneMapped: false }));
  sprite.scale.set(2.55, 0.68, 1);
  sprite.renderOrder = 21;
  sprite.userData.ownTexture = true;
  return sprite;
}

function addStatusLabel(group, text, color, x, y, z) {
  const badge = makeStatusLabel(text, color);
  badge.position.set(x, y, z);
  group.add(badge);
  return badge;
}

const speechMaterials = new Map();
function makeSpeechMaterial(text) {
  const label = String(text || '…');
  if (speechMaterials.has(label)) return speechMaterials.get(label);
  const canvas = document.createElement('canvas');
  canvas.width = 304; canvas.height = 130;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,.98)';
  ctx.strokeStyle = '#74a6d6'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(5, 5, 294, 96, 20); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(40, 99); ctx.lineTo(51, 124); ctx.lineTo(68, 99); ctx.closePath(); ctx.fill(); ctx.stroke();
  const lines = label.split('\n').slice(0, 2);
  ctx.fillStyle = '#24476f';
  ctx.font = '600 33px "Segoe UI", "Noto Sans Thai", Tahoma, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, 152, lines.length === 1 ? 53 : 34 + i * 34, 270));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  speechMaterials.set(label, material);
  return material;
}

function addSpeechBubble(actor, height = 2.05) {
  if (!actor || actor.userData.speechBubble) return actor?.userData.speechBubble;
  const bubble = new THREE.Sprite(makeSpeechMaterial('…'));
  bubble.scale.set(1.9, 0.9, 1);
  bubble.position.set(0, height, 0);
  bubble.renderOrder = 20;
  bubble.visible = false;
  actor.add(bubble);
  actor.userData.speechBubble = bubble;
  actor.userData.speechSources = new Map();
  return bubble;
}

function setSpeech(actor, source, visible, height = 2.05, text = '…') {
  if (!actor) return;
  const bubble = addSpeechBubble(actor, height);
  const sources = actor.userData.speechSources;
  if (visible) sources.set(source, text); else sources.delete(source);
  bubble.visible = sources.size > 0;
  if (bubble.visible) {
    const activeText = [...sources.values()].at(-1) || '…';
    if (bubble.userData.text !== activeText) {
      bubble.material = makeSpeechMaterial(activeText);
      bubble.userData.text = activeText;
    }
  }
}

function makeRoute(points) {
  const route = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
    false, 'centripetal', 0.18
  );
  route.samplePoint = new THREE.Vector3();
  route.sampleTangent = new THREE.Vector3();
  return route;
}

function travelOnRoute(actor, route, progress, time, phase = 0, gait = 1) {
  const u = THREE.MathUtils.clamp(progress, 0, 1);
  const p = route.getPointAt(u, route.samplePoint);
  const tangent = route.getTangentAt(u, route.sampleTangent);
  const stride = Math.sin(time * 8.5 * gait + phase);
  const weight = Math.sin(time * 4.25 * gait + phase);
  const sideX = tangent.z, sideZ = -tangent.x;
  const baseScaleY = actor.userData.baseScaleY ?? (actor.userData.baseScaleY = actor.scale.y);
  // offset เล็กน้อยตามแนวขวาง = การแกว่งตัวตามจังหวะก้าว ไม่ใช่การลอยออกจากถนน
  const sideStep = weight * 0.035;
  actor.position.set(p.x + sideX * sideStep, 0.035 + Math.abs(stride) * 0.075, p.z + sideZ * sideStep);
  actor.rotation.y = Math.atan2(tangent.x, tangent.z);
  actor.rotation.z = -weight * 0.035;
  actor.rotation.x = Math.cos(time * 8.5 * gait + phase) * 0.018;
  actor.scale.y = baseScaleY * (1 + Math.abs(stride) * 0.018);
}

function addNurseWorker(group, index, home, target, seat, partner = null, routePoints = null, handoff = null) {
  const nurse = buildAvatar({ device: 'nurse', gender: 'f', ageGroup: 'adult', hair: 'black', shirt: 'teal', skin: 'light' });
  nurse.position.set(home.x, 0, home.z);
  group.add(nurse);
  const targetPoint = { x: target.x, z: target.z };
  const laneZ = target.laneZ ?? -0.65;
  const outPoints = routePoints || [home, { x: home.x, z: laneZ }, { x: targetPoint.x, z: laneZ }, targetPoint];
  const motion = {
    type: 'nurse-round', home, target: targetPoint, seat, partner, handoff,
    cycle: handoff ? 42 : 34, offset: index * (handoff ? 14 : 11.35), seatEnd: 7,
    outEnd: 14, talkEnd: 20, handoffEnd: handoff ? 27 : 20,
    colleagueTalkEnd: handoff ? 32 : 20, backEnd: handoff ? 40 : 27,
    id: `nurse-round-${index}`,
    outRoute: makeRoute(outPoints),
    backRoute: makeRoute(handoff
      ? [handoff.target, { x: -0.8, z: -3.2 }, { x: -0.8, z: laneZ }, { x: -0.8, z: home.z }, home]
      : [...outPoints].reverse())
  };
  if (handoff) {
    motion.handoffRoute = makeRoute([
      targetPoint, { x: targetPoint.x, z: laneZ }, { x: -0.8, z: laneZ },
      { x: -0.8, z: -3.2 }, handoff.target
    ]);
  }
  nurse.userData.motion = motion;
  addSpeechBubble(nurse, 2.0);
  if (seat) addSpeechBubble(seat, 2.0);
  if (partner) addSpeechBubble(partner, partner.userData.speechHeight || 2.15);
  interior.figures.push(nurse);
  return nurse;
}

const DIALOGUE_LINES = {
  nursePatient: ['ขอวัดความดัน\nสักครู่นะคะ', 'เจ็บตรงไหน\nบอกได้เลยค่ะ', 'อาการเป็นอย่างไร\nบ้างคะ', 'ถ้ามีนัด หมอจะนัด\nอีกครั้งสัปดาห์หน้านะคะ'],
  patientNurse: ['ปวดตรงนี้ครับ', 'มีไข้นิดหน่อยค่ะ', 'ค่ะ ขอบคุณค่ะ', 'พยาบาลใจดีมากเลยค่ะ', 'อาการดีขึ้นแล้วค่ะ'],
  doctorPatient: ['วันนี้มีอาการ\nอย่างไรบ้างครับ', 'ขอตรวจอาการ\nสักครู่นะครับ', 'อาการดีขึ้นไหม\nครับ', 'พักผ่อนให้มาก ๆ\nนะครับ', 'งดดื่มและลดหวาน\nก่อนนะครับ', 'ลองออกกำลัง\nเบา ๆ นะครับ'],
  patientDoctor: ['ดีขึ้นแล้วค่ะ', 'เวียนหัวเล็กน้อย\nค่ะ', 'ขอบคุณค่ะ', 'จะพักผ่อนเยอะ ๆ\nตามที่บอกครับ', 'รับทราบครับ\nจะงดดื่มครับ'],
  nurseDoctor: ['วัดสัญญาณชีพ\nแล้วค่ะ', 'ขอส่งต่ออาการ\nผู้ป่วยค่ะ', 'รับทราบค่ะ', 'คนไข้บอกว่า\nอาการดีขึ้นแล้วค่ะ'],
  doctorNurse: ['ขอบคุณครับ', 'รับทราบครับ', 'ช่วยติดตามอาการ\nด้วยครับ', 'ช่วยย้ำเรื่อง\nพักผ่อนด้วยนะครับ']
};

function dialogueLine(role, time, offset, cycle) {
  const lines = DIALOGUE_LINES[role] || ['…'];
  const index = Math.floor((time + offset) / Math.max(cycle, 1));
  return lines[((index % lines.length) + lines.length) % lines.length];
}

function updateNurseRound(actor, motion, time) {
  const phase = ((time + motion.offset) % motion.cycle + motion.cycle) % motion.cycle;
  const sitting = phase < motion.seatEnd;
  if (motion.seat) {
    motion.seat.visible = sitting;
    const sy = motion.seat.userData.baseY ?? motion.seat.position.y;
    motion.seat.userData.baseY = sy;
    motion.seat.position.y = sy + Math.sin(time * 1.8 + motion.offset) * 0.012;
    motion.seat.rotation.y = (motion.seat.userData.baseRotationY ?? motion.seat.rotation.y) + Math.sin(time * 0.8 + motion.offset) * 0.015;
    motion.seat.userData.baseRotationY ??= motion.seat.rotation.y;
  }
  actor.visible = !sitting;
  const patientTalk = phase >= motion.talkEnd - 4.2 && phase < motion.talkEnd && Boolean(motion.partner);
  const colleagueTalk = motion.handoff && phase >= motion.handoffEnd + 0.4 && phase < motion.colleagueTalkEnd - 0.4;
  setSpeech(actor, motion.id, patientTalk, 2.0, dialogueLine('nursePatient', time, motion.offset, motion.cycle));
  setSpeech(motion.partner, motion.id, patientTalk, motion.partner?.userData.speechHeight || 2.15, dialogueLine('patientNurse', time, motion.offset, motion.cycle));
  const nurseReport = dialogueLine('nurseDoctor', time, motion.offset, motion.cycle);
  const doctorReply = dialogueLine('doctorNurse', time, motion.offset, motion.cycle);
  setSpeech(actor, `${motion.id}-handoff`, colleagueTalk, 2.0, nurseReport);
  setSpeech(motion.handoff?.colleague, `${motion.id}-handoff`, colleagueTalk, 2.15, doctorReply);
  setSpeech(motion.handoff?.colleague?.userData.motion?.walker, `${motion.id}-handoff`, colleagueTalk, 2.15, doctorReply);

  if (phase >= motion.seatEnd && phase < motion.outEnd) {
    travelOnRoute(actor, motion.outRoute, (phase - motion.seatEnd) / (motion.outEnd - motion.seatEnd), time, motion.offset);
  } else if (phase < motion.talkEnd && phase >= motion.outEnd) {
    actor.position.set(motion.target.x, Math.sin(time * 2 + motion.offset) * 0.018, motion.target.z);
    if (motion.partner) actor.rotation.y = Math.atan2(motion.partner.position.x - actor.position.x, motion.partner.position.z - actor.position.z);
    actor.rotation.z = 0;
  } else if (motion.handoff && phase >= motion.talkEnd && phase < motion.handoffEnd) {
    travelOnRoute(actor, motion.handoffRoute, (phase - motion.talkEnd) / (motion.handoffEnd - motion.talkEnd), time, motion.offset);
  } else if (colleagueTalk) {
    actor.position.set(motion.handoff.target.x, Math.sin(time * 2 + motion.offset) * 0.016, motion.handoff.target.z);
    actor.rotation.y = Math.atan2(motion.handoff.colleague.position.x - actor.position.x, motion.handoff.colleague.position.z - actor.position.z);
    actor.rotation.z = 0;
  } else if (phase >= motion.colleagueTalkEnd && phase < motion.backEnd) {
    travelOnRoute(actor, motion.backRoute, (phase - motion.colleagueTalkEnd) / (motion.backEnd - motion.colleagueTalkEnd), time, motion.offset);
  } else if (phase >= motion.backEnd) {
    actor.position.set(motion.home.x, Math.sin(time * 1.7 + motion.offset) * 0.018, motion.home.z);
    actor.rotation.z = 0;
  }
}

function updateExamDoctor(actor, motion, time) {
  const phase = ((time + motion.offset) % motion.cycle + motion.cycle) % motion.cycle;
  const sitting = phase < 8 || phase >= 27;
  actor.visible = sitting;
  motion.walker.visible = !sitting;
  const talking = phase >= 15 && phase < 20;
  const doctorLine = motion.speechRole === 'specialist' ? 'เชิญรับบริการค่ะ' : dialogueLine('doctorPatient', time, motion.offset, motion.cycle);
  const patientLine = motion.speechRole === 'specialist' ? 'ได้เลยค่ะ' : dialogueLine('patientDoctor', time, motion.offset, motion.cycle);
  setSpeech(actor, motion.id, talking, 2.05, doctorLine);
  setSpeech(motion.walker, motion.id, talking, 2.05, doctorLine);
  setSpeech(motion.patient, motion.id, talking, 1.95, patientLine);

  if (phase >= 8 && phase < 14) {
    travelOnRoute(motion.walker, motion.outRoute, (phase - 8) / 6, time, motion.offset);
  } else if (talking) {
    motion.walker.position.set(motion.target.x, Math.sin(time * 2.3 + motion.offset) * 0.018, motion.target.z);
    motion.walker.rotation.y = Math.atan2(motion.patient.position.x - motion.walker.position.x, motion.patient.position.z - motion.walker.position.z);
    motion.walker.rotation.x = Math.sin(time * 2.5 + motion.offset) * 0.018;
  } else if (phase >= 21 && phase < 27) {
    travelOnRoute(motion.walker, motion.backRoute, (phase - 21) / 6, time, motion.offset);
  }
  actor.position.y = sitting ? Math.sin(time * 1.6 + motion.offset) * 0.01 : 0;
  actor.rotation.y = motion.homeRotation + (sitting ? Math.sin(time * 0.8 + motion.offset) * 0.025 : 0);
}

function updateBedDoctor(actor, motion, time) {
  const phase = ((time + motion.offset) % motion.cycle + motion.cycle) % motion.cycle;
  const talking = phase >= 6 && phase < 12;
  setSpeech(actor, motion.id, talking, 2.05, dialogueLine('doctorPatient', time, motion.offset, motion.cycle));
  setSpeech(motion.patient, motion.id, talking, 2.15, dialogueLine('patientDoctor', time, motion.offset, motion.cycle));
  actor.position.y = Math.sin(time * 1.7 + motion.offset) * 0.018;
  actor.rotation.y = motion.baseRotation + Math.sin(time * 0.9 + motion.offset) * (talking ? 0.075 : 0.025);
  actor.rotation.x = talking ? Math.sin(time * 2.4 + motion.offset) * 0.018 : 0;
}

function updateComputerStation(station, motion, time) {
  const sitter = motion.sitter;
  if (!sitter) return;
  const baseY = motion.baseY ?? sitter.position.y;
  motion.baseY = baseY;
  sitter.position.y = baseY + Math.sin(time * 1.5 + motion.phase) * 0.01;
  sitter.rotation.y = Math.PI + Math.sin(time * 0.7 + motion.phase) * 0.018;
  station.position.y = 0;
}

function addWall(group, w, h, d, x, y, z) {
  box(group, w, h, d, x, y, z, std(0xeceff3, 0.9), true, true);
  box(group, w + 0.04, 0.16, d + 0.04, x, 0.08, z, std(0xaeb8c4, 0.8));          // บัวผนัง
  box(group, w + 0.03, 0.1, d + 0.03, x, 0.7, z, std(0x3ea7a1, 0.7));              // แถบสีผนังโรงพยาบาล
  box(group, w + 0.06, 0.06, d + 0.06, x, y + h / 2 + 0.03, z, std(0xffffff, 0.7)); // ขอบบน
}

// พื้นกระเบื้อง (สร้างครั้งเดียว)
let floorMatCache = null;
function floorMaterial() {
  if (floorMatCache) return floorMatCache;
  const S = 512, H = S / 2, rnd = mulberry32(5);
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    ctx.fillStyle = (i + j) % 2 ? '#e3e8ed' : '#edf0f3';
    ctx.fillRect(i * H, j * H, H, H);
  }
  // เกล็ดหินขัดเล็ก ๆ ให้พื้นดูเป็นวัสดุจริง ไม่เรียบเป็นพลาสติก
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(${rnd() > 0.5 ? '255,255,255' : '120,135,150'},${0.04 + rnd() * 0.05})`;
    ctx.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  ctx.strokeStyle = '#c9d0d8';
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, S, S);
  ctx.beginPath();
  ctx.moveTo(H, 0); ctx.lineTo(H, S);
  ctx.moveTo(0, H); ctx.lineTo(S, H);
  ctx.stroke();
  const tex = canvasTexture(c, { repeat: [8, 7] });
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0, envMapIntensity: 0.7 });
  shared.add(m);
  own(m);
  floorMatCache = m;
  return m;
}

// ต้นไม้ประดับในห้อง
function addPlant(group, x, z, s = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(s);
  const pot = new THREE.Mesh(sharedGeo('pot', () => new THREE.CylinderGeometry(0.34, 0.26, 0.55, 14)), std(0xf1efe9, 0.6));
  pot.position.y = 0.275;
  const leafA = std(0x4a9a55, 0.8), leafB = std(0x5eab65, 0.8);
  const geo = sharedGeo('leaf', () => new THREE.IcosahedronGeometry(0.42, 2));
  [[0, 0.95, 0, 1], [0.22, 1.3, 0.1, 0.8], [-0.2, 1.25, -0.12, 0.75], [0.12, 1.05, -0.25, 0.65], [-0.18, 0.98, 0.2, 0.6]].forEach(([px, py, pz, k], li) => {
    const l = new THREE.Mesh(geo, li % 2 ? leafB : leafA);
    l.position.set(px, py, pz);
    l.scale.setScalar(k);
    l.castShadow = true;
    g.add(l);
  });
  pot.castShadow = true;
  g.add(pot);
  group.add(g);
}

/* ---------- OPD ---------- */

function addRoom(group, spec, i, count) {
  // สร้างทุกชิ้นรอบจุดกึ่งกลางห้อง (0,0) แล้ววาง/หมุนทั้งกลุ่มตาม spec.placement
  // (ผังทันตกรรมแบบตัว U หมุนห้องแนวข้างเข้าหาโถงกลาง; OPD วางแถวเดิม)
  const room = new THREE.Group();
  const x0 = 0;

  addWall(room, 0.2, 1.6, 3.4, x0 - 2, 0.8, -4);
  if (i === count - 1) addWall(room, 0.2, 1.6, 3.4, x0 + 2, 0.8, -4);
  flat(room, 3.8, 3.2, x0, -4.9, std(0xcfe0ee, 1)); // พรมห้องตรวจ
  const isDentalRoom = spec.room_type === 'dental';
  const desk = buildProp('desk');
  desk.scale.setScalar(0.62);
  desk.position.set(isDentalRoom ? x0 - 1.25 : x0, 0, -5.6);
  room.add(desk);

  let dentalChair = null;
  let dentalPatient = null;
  let dentalAssistant = null;
  if (isDentalRoom) {
    // เก้าอี้รักษาทันตกรรมคงอยู่ในห้องเสมอ; ผู้ป่วยท่านอนจะแสดงเมื่อเริ่มรักษา
    dentalChair = buildProp('dental-chair');
    dentalChair.position.set(x0 + 0.15, 0, -4.85);
    room.add(dentalChair);
    dentalPatient = buildAvatar({ ...(spec.patient?.avatar || { gender: 'f', ageGroup: 'adult', shirt: 'rose' }), device: 'dental' });
    dentalPatient.position.set(x0 + 0.15, 0, -4.85);
    dentalPatient.visible = false;
    room.add(dentalPatient);
    addSpeechBubble(dentalPatient, 2.15);
    addEmojiFx(dentalPatient);

    // ผู้ช่วยทันตแพทย์: กาวน์ม่วง หน้ากาก และหมวกคลุมผมสีเขียว
    dentalAssistant = buildAvatar({
      device: 'walk', role: 'doctor', gender: 'f', ageGroup: 'adult', hair: 'black', hairStyle: 'bun',
      shirt: 'purple', gownColor: 'purple', medicalCapColor: 'green', surgicalMask: true, skin: 'light'
    });
    dentalAssistant.position.set(x0 + 1.45, 0, -4.8);
    dentalAssistant.rotation.y = -Math.PI / 2;
    room.add(dentalAssistant);
    addSpeechBubble(dentalAssistant, 2.25);
    addEmojiFx(dentalAssistant);

    const metal = std(0x9aa8b6, 0.42, 0.35);
    const lampPost = new THREE.Mesh(
      sharedGeo('dental-lamp-post', () => new THREE.CylinderGeometry(0.035, 0.05, 1.25, 8)),
      metal
    );
    lampPost.position.set(x0 + 0.95, 1.65, -5.35);
    room.add(lampPost);
    const lampArm = new THREE.Mesh(
      sharedGeo('dental-lamp-arm', () => new THREE.CylinderGeometry(0.025, 0.025, 0.75, 8)),
      metal
    );
    lampArm.rotation.z = Math.PI / 2;
    lampArm.position.set(x0 + 0.65, 2.3, -5.35);
    room.add(lampArm);
    const lampHead = new THREE.Mesh(
      sharedGeo('dental-lamp-head', () => new THREE.SphereGeometry(0.2, 12, 8)),
      std(0xfff3c4, 0.45, 0.05)
    );
    lampHead.position.set(x0 + 0.35, 2.3, -5.35);
    lampHead.userData.dentalTreatment = { phase: i * 0.8 };
    room.add(lampHead);
  }

  const isSpecialist = spec.staff_kind === 'specialist';
  const staffShirt = spec.staff_shirt || 'gray';
  const doctor = isSpecialist
    ? buildAvatar({ ...spec.avatar, device: 'seated', role: 'staff', shirt: staffShirt })
    : buildAvatar({ ...spec.avatar, device: 'seated', role: 'doctor', shirt: 'blue' });
  doctor.position.set(isDentalRoom ? x0 - 1.2 : x0, 0, isDentalRoom ? -4.35 : -4.45);
  doctor.rotation.y = isDentalRoom ? Math.atan2(1.35, -0.5) : Math.PI;
  room.add(doctor);
  interior.figures.push(doctor);
  interior.roomDoctors.push(doctor);

  if (isDentalRoom) {
    doctor.userData.motion = { type: 'dental-treatment', phase: i * 0.8, baseY: doctor.position.y, baseRotationY: doctor.rotation.y };
    addStatusLabel(room, '● กำลังรักษา', '#198754', x0, 2.55, -4.05);
    addEmojiFx(doctor); // หัวใจตอนคุยกับคนไข้ระหว่างรักษา
    addSpeechBubble(doctor, 2.1);
    interior.dentalRooms[i] = {
      patient: dentalPatient, chair: dentalChair,
      assistant: dentalAssistant, doctor, visits: [], phase: i * 4.7,
      bedside: { x: x0 + 1.45, z: -4.8 },
      doctorSide: { x: x0 - 0.2, z: -4.25 },
      toDoctor: makeRoute([
        { x: x0 + 1.45, z: -4.8 }, { x: x0 + 1.4, z: -3.55 },
        { x: x0 - 0.2, z: -3.55 }, { x: x0 - 0.2, z: -4.25 }
      ]),
      toBed: makeRoute([
        { x: x0 - 0.2, z: -4.25 }, { x: x0 - 0.2, z: -3.55 },
        { x: x0 + 1.4, z: -3.55 }, { x: x0 + 1.45, z: -4.8 }
      ])
    };
  }

  if (spec.patient) {
    const pt = buildAvatar({ ...spec.patient.avatar, device: 'seated' });
    pt.position.set(x0 + 0.75, 0, -4.9);
    pt.rotation.y = -0.85;
    room.add(pt);
    interior.figures.push(pt);
    const isSpecialist = spec.staff_kind === 'specialist';
    const staffShirt = spec.staff_shirt || 'gray';
    const walker = isSpecialist
      ? buildAvatar({ ...spec.avatar, device: 'staff', role: 'staff', shirt: staffShirt })
      : buildAvatar({ ...spec.avatar, device: 'doctor', role: 'doctor', shirt: 'blue' });
    walker.position.copy(doctor.position);
    walker.rotation.y = doctor.rotation.y;
    walker.visible = false;
    room.add(walker);
    const home = { x: doctor.position.x, z: doctor.position.z };
    const target = { x: x0 - 0.15, z: -3.8 };
    doctor.userData.motion = {
      type: 'exam-doctor', walker, patient: pt, speechRole: isSpecialist ? 'specialist' : 'doctor', home, homeRotation: doctor.rotation.y, target,
      cycle: 34, offset: i * 8.5, id: `exam-${i}`,
      outRoute: makeRoute([home, { x: home.x, z: -4.05 }, { x: target.x, z: -4.05 }, target]),
      backRoute: makeRoute([target, { x: target.x, z: -4.05 }, { x: home.x, z: -4.05 }, home])
    };
    addSpeechBubble(doctor);
    addSpeechBubble(walker);
    pt.userData.speechHeight = 1.95;
    addSpeechBubble(pt, pt.userData.speechHeight);
  }

  const roomLabel = spec.room_label || (isSpecialist ? `${spec.staff_label || 'เจ้าหน้าที่'} ${i + 1}` : `ห้องตรวจ ${i + 1}`);
  const roomLabelWithLcno = !isSpecialist && spec.room_type !== 'dental' && spec.code
    ? `${roomLabel}\n🏷️ [${String(spec.code).trim()}]`
    : roomLabel;
  addLabel(room, roomLabelWithLcno, x0, 5.35, -4, 80, 'pastelBlue');
  if (!isSpecialist) {
    const hasExaminedCount = spec.completed_visits !== null && spec.completed_visits !== undefined
      && Number.isFinite(Number(spec.completed_visits));
    const examinedLabel = hasExaminedCount
      ? `ตรวจแล้ว ${Math.max(0, Number(spec.completed_visits)).toLocaleString('th-TH')} คน`
      : 'ตรวจแล้ว — คน';
    addLabel(room, examinedLabel, x0, 3.9, -4, 72, 'pastelGreen');
  }

  const place = spec.placement || { x: Number.isFinite(spec.room_x) ? spec.room_x : -5.4 + i * 4.4, z: 0, rotationY: 0 };
  room.position.set(place.x, 0, place.z);
  room.rotation.y = place.rotationY || 0;
  group.add(room);
}

function addHall(group, data) {
  const chairsX = [-3.6, -2.2, -0.8, 0.6];
  // แยกโซนผู้ป่วยไปด้านหลัง ให้พ้นจากแนวโต๊ะทำงาน/ห้องตรวจที่อยู่ z ติดลบ
  const rowsZ = [2.2, 4.0, 5.8];
  const hall = (data.hall || []).slice(0, 12);
  flat(group, 6.6, 6.2, -1.5, 4.0, std(0xd9e6e1, 1), 0.015); // พรมโซนผู้ป่วย
  let seat = 0;
  for (const rz of rowsZ) {
    for (const cx of chairsX) {
      const p = hall[seat];
      const fig = p
        ? buildAvatar({ ...p.avatar, device: 'seated' })
        : buildAvatar({ device: 'chair' });
      if (p) {
        interior.figures.push(fig);
        interior.hallFigures.push(fig);
      }
      fig.position.set(cx, 0, rz);
      group.add(fig);
      seat++;
    }
  }
  // Historical simulation carries only synthetic avatars for the visible seats;
  // hall_total preserves the actual aggregate count for the label.
  const waiting = Number.isFinite(data.hall_total) ? data.hall_total : (data.hall || []).length;
  addLabel(group, waiting > 12 ? `โซนผู้ป่วย · 12 จาก ${waiting} คน` : `โซนผู้ป่วย · ${waiting} คน`, -1.5, 2.6, 6.8, 80);
}

function addDentalHall(group, data, layout) {
  const patients = Array.isArray(data.hall) ? data.hall : [];
  const corridorZ = -0.9; // ทางเดินกลางระหว่างโถงรอกับแถวหลัง
  // เก้าอี้รอถาวร 4 คอลัมน์ × 2 แถว (8 ที่นั่ง) ตั้งรอไว้เสมอ — ที่นั่งที่มีคนใช้เก้าอี้ในตัว avatar
  const HALL_COLS = 4, HALL_ROWS = 2, HALL_SEATS = HALL_COLS * HALL_ROWS;
  const seatPos = (i) => ({
    x: (i % HALL_COLS - (HALL_COLS - 1) / 2) * layout.hallColumnSpacing,
    z: layout.hallStartZ + Math.floor(i / HALL_COLS) * layout.hallRowSpacing
  });
  for (let i = 0; i < HALL_SEATS; i++) {
    if (i < patients.length) continue; // ที่นั่งที่มีคนนั่ง: avatar 'seated' มีเก้าอี้ในตัวอยู่แล้ว
    const chair = buildProp('chair');
    const p = seatPos(i);
    chair.position.set(p.x, 0, p.z);
    chair.rotation.y = Math.PI; // พนังด้านหลัง หันหน้าเข้าหาแนวห้องตรวจ
    group.add(chair);
  }

  patients.forEach((patient, index) => {
    const seatP = index < HALL_SEATS
      ? seatPos(index)
      : { x: ((index - HALL_SEATS) % HALL_COLS - (HALL_COLS - 1) / 2) * layout.hallColumnSpacing, z: layout.hallStartZ + HALL_ROWS * layout.hallRowSpacing + 0.8 };

    // เกินจำนวนเก้าอี้: ยืนรอแถวหลัง (idle ธรรมดา ไม่เข้าห้องจำลอง)
    if (index >= HALL_SEATS) {
      const standing = buildAvatar({ ...(patient?.avatar || {}), device: 'walk' });
      standing.position.set(seatP.x, 0, seatP.z);
      standing.rotation.y = Math.PI;
      group.add(standing);
      interior.figures.push(standing);
      return;
    }

    // นั่งเก้าอี้รอในโถง (avatar 'seated' มีเก้าอี้ในตัว) + ตัวเดินแยกไว้สำหรับเข้าห้องตรวจ
    const seated = buildAvatar({ ...(patient?.avatar || {}), device: 'seated' });
    seated.position.set(seatP.x, 0, seatP.z);
    seated.rotation.y = Math.PI; // หันหน้าเข้าหาแนวห้องตรวจ
    group.add(seated);
    interior.figures.push(seated);
    interior.hallFigures.push(seated);

    const walker = buildAvatar({ ...(patient?.avatar || {}), device: 'walk' });
    walker.position.set(seatP.x, 0, seatP.z);
    walker.visible = false;
    group.add(walker);

    addEmojiFx(seated);
    addEmojiFx(walker);

    const roomIndex = layout.dentistCount ? index % layout.dentistCount : -1;
    const room = roomIndex >= 0 ? layout.rooms[roomIndex] : null;
    const fallbackX = layout.roomStartX + Math.max(roomIndex, 0) * layout.roomSpacing;
    const entrance = room ? room.entrance : { x: fallbackX, z: -3.2 };
    const seat = room ? (room.bedside || room.seat) : { x: fallbackX + 1.15, z: -4.85 };

    seated.userData.motion = {
      type: 'dental-visit',
      index,
      total: patients.length,
      home: seatP,
      baseY: 0,
      seatRotation: Math.PI,
      seated,
      walker,
      doctor: roomIndex >= 0 ? (interior.roomDoctors[roomIndex] || null) : null,
      // กระจายเวลาเข้า-ออกห้อง ไม่ให้ทุกคนขยับพร้อมกัน — cycle ยาว 60-105 วิ
      // เพื่อให้ส่วนใหญ่ของเวลาคือ "นั่งรอที่เก้าอี้" ตามธรรมชาติ
      phase: (index * 7.7) % (60 + (index % 4) * 15),
      cycle: 60 + (index % 4) * 15,
      walkStart: 7,
      treatmentStart: 14,
      treatmentEnd: 27,
      returnEnd: 34,
      queue: {
        target: seat,
        faceAngle: room ? room.rotationY + Math.PI : Math.PI,
        route: makeRoute([
          seatP,
          { x: seatP.x, z: corridorZ },
          { x: entrance.x, z: corridorZ },
          { x: entrance.x, z: entrance.z },
          seat
        ]),
        // เส้นทางกลับแยกต่างหาก (tangent ชี้ตามทิศเดิน) — กันเดินถอยหลัง
        returnRoute: makeRoute([
          seat,
          { x: entrance.x, z: entrance.z },
          { x: entrance.x, z: corridorZ },
          { x: seatP.x, z: corridorZ },
          seatP
        ]),
        roomIndex
      }
    };
    const dentalRoom = roomIndex >= 0 ? interior.dentalRooms[roomIndex] : null;
    if (dentalRoom) {
      seated.userData.motion.dentalRoom = dentalRoom;
      dentalRoom.visits.push(seated.userData.motion);
    }
  });

  const waiting = Number.isFinite(data.hall_total) ? data.hall_total : patients.length;
  addLabel(group, `โถงรอ · ${waiting} คน`, 0, 2.6, layout.hallStartZ - 0.4, 80);
  if (patients.length) addStatusLabel(group, '● รอตรวจ', '#d97706', 0, 2.2, layout.hallStartZ + 0.35);
}

function addNurseStation(group, data) {
  const counter = buildProp('counter');
  counter.scale.setScalar(0.55);
  counter.position.set(-4.5, 0, -1.8);
  group.add(counter);
  const n = Math.min(Number(data.nurses) || 0, 3);
  const seat = buildAvatar({ device: 'seated', role: 'nurse', gender: 'f', ageGroup: 'adult', hair: 'black', shirt: 'teal', skin: 'light' });
  seat.position.set(-5.35, 0, -2.75);
  seat.rotation.y = 0;
  seat.visible = false;
  group.add(seat);
  for (let i = 0; i < n; i++) {
    const frontRowCount = Math.min(interior.hallFigures.length, 4);
    const patient = frontRowCount ? interior.hallFigures[i % frontRowCount] : null;
    const colleague = interior.roomDoctors.length ? interior.roomDoctors[i % interior.roomDoctors.length] : null;
    const home = { x: -6 + i * 1.3, z: -2.9 };
    const target = patient
      ? { x: patient.position.x, z: patient.position.z - 0.8, laneZ: -0.65 }
      : { x: 0.6, z: 0.35, laneZ: -0.65 };
    const route = [home, { x: -0.8, z: home.z }, { x: -0.8, z: target.laneZ }, { x: target.x, z: target.laneZ }, { x: target.x, z: target.z }];
    const handoff = colleague ? { colleague, target: { x: colleague.position.x, z: -3.2 } } : null;
    addNurseWorker(group, i, home, target, seat, patient, route, handoff);
  }
  addLabel(group, n > 0 ? `พยาบาล ${n} คน` : 'พยาบาล', -4.5, 2.8, -1.8, 80);
}

/* ---------- ER ---------- */

function addERInterior(group, data) {
  const beds = (data.hall || []).slice(0, 8).map((p) => ({ patient: p, doctor: null }));
  const doctors = (data.doctors || []).slice(0, 4);
  doctors.forEach((d) => {
    if (d.patient) beds.push({ patient: { vn: d.patient.vn, ...d.patient }, doctor: d });
  });
  const shown = beds.slice(0, 9);
  const extra = beds.length - shown.length;
  const bedActors = [];
  const bedColumns = 3;
  const bedRows = Math.max(1, Math.ceil(shown.length / bedColumns));

  shown.forEach((b, i) => {
    const col = i % bedColumns, row = Math.floor(i / bedColumns);
    const bedsInRow = Math.min(bedColumns, shown.length - row * bedColumns);
    // จัดเตียงเป็นโซนกลางห้องและจัดกึ่งกลางแถวสุดท้ายที่มีจำนวนไม่เต็มแถว
    const x = (col - (bedsInRow - 1) / 2) * 3.4;
    const z = (row - (bedRows - 1) / 2) * 3.1;
    const bed = buildAvatar({ ...(b.patient?.avatar || {}), device: 'bed' });
    bed.position.set(x, 0, z);
    bed.rotation.y = Math.PI / 2; // หันเตียงตามยาวซ้าย-ขวา
    group.add(bed);
    bed.userData.speechHeight = 2.15;
    bedActors.push({ actor: bed, x, z });
    if (b.doctor) {
      const doc = buildAvatar({ device: 'doctor', gender: 'm', ageGroup: 'adult', hair: 'black', shirt: 'blue', skin: 'light' });
      doc.position.set(x + 1.5, 0, z + 0.4);
      doc.rotation.y = -Math.PI / 3;
      group.add(doc);
      doc.userData.motion = { type: 'bed-doctor', patient: bed, cycle: 24, offset: i * 5.5, id: `bed-exam-${i}`, baseRotation: doc.rotation.y };
      addSpeechBubble(doc);
      addSpeechBubble(bed, bed.userData.speechHeight);
      interior.figures.push(doc);
    }
  });
  if (extra > 0) addLabel(group, `+ อีก ${extra} เตียง`, 4, 2.6, 4, 92);
  addLabel(group, `โซนเตียง · ${beds.length} เตียง`, -3, 2.8, -6, 92);

  // ห้อง ER มีโต๊ะคอมพิวเตอร์เปล่าประจำ 4 เครื่องเสมอ ไม่สร้างแพทย์ซ้ำกับเตียงตรวจ
  const computerStationCount = 4;
  for (let i = 0; i < computerStationCount; i++) {
    const desk = buildProp('desk');
    desk.scale.setScalar(0.86);
    desk.position.set(-3.15 + i * 2.1, 0, -5.6);
    group.add(desk);
  }
  addLabel(group, `สถานีคอมพิวเตอร์ · ${computerStationCount} เครื่อง`, -0.2, 2.8, -4.4, 92);

  // พยาบาลมีจุดประจำคอมพิวเตอร์และเดิน round ไปตรวจเตียงตามเส้นทางเลียบทางเดิน
  // ER มีพยาบาลประจำเวร แม้ HIS จะไม่มีรหัสพยาบาล active ในแถวคิวปัจจุบัน
  const n = Math.min(Math.max(Number(data.nurses) || 0, beds.length ? 1 : 0), 3);
  const nurseStation = buildAvatar({ device: 'computer', role: 'nurse', gender: 'f', ageGroup: 'adult', hair: 'black', shirt: 'teal', skin: 'light' });
  nurseStation.position.set(-6.0, 0, -5.4);
  nurseStation.scale.setScalar(0.82);
  const nurseSeat = nurseStation.children[1];
  if (nurseSeat) nurseSeat.visible = false;
  nurseStation.userData.motion = { type: 'computer-station', sitter: nurseSeat, phase: 4.2 };
  if (nurseSeat) addSpeechBubble(nurseSeat, 1.95);
  group.add(nurseStation);
  interior.figures.push(nurseStation);
  for (let i = 0; i < n; i++) {
    const home = { x: -6.2 + i * 1.1, z: -1.2 };
    const bedIndex = beds.length ? i % shown.length : -1;
    const bedTarget = bedIndex >= 0 ? bedActors[bedIndex] : null;
    const target = bedTarget
      ? { x: bedTarget.x - 1.45, z: bedTarget.z + 1.1, laneZ: bedTarget.z + 1.45 }
      : { x: -1.2, z: 3.6, laneZ: 2.6 };
    addNurseWorker(group, i, home, target, nurseSeat, bedTarget?.actor || null);
  }
  if (n) addLabel(group, beds.length === 0 ? `สถานีคอมพิวเตอร์ · พยาบาล ${n} คน` : `พยาบาล ${n} คน`, beds.length === 0 ? -4.2 : -5.5 + (n - 1) * 0.65, 2.8, beds.length === 0 ? -4.4 : -1.2, 92);
}

/* ---------- ร่วม ---------- */

function addTransportSpot(group, data) {
  const list = (data.transports || []).slice(0, 3);
  list.forEach((tr, i) => {
    const fig = buildAvatar(tr.avatar);
    fig.position.set(5.6, 0, 1.4 + i * 2.2);
    fig.rotation.y = -Math.PI / 2;
    group.add(fig);
    interior.figures.push(fig);
    const arrow = tr.direction === 'out' ? '→' : '←';
    const place = (tr.direction === 'out' ? tr.destination.name : tr.origin.name) || '-';
    addLabel(group, `${arrow} ${place.slice(0, 14)} · ${DEVICE_LABEL[tr.device_kind]}`, 5.6, 2.4, 1.4 + i * 2.2, 104);
  });
  if (list.length) addLabel(group, 'จุดเคลื่อนย้าย', 5.6, 1.9, -0.4, 96);
  flat(group, 2.6, 6.8, 5.6, 3.0, std(0xe6dccb, 1), 0.012); // พื้นโซนเคลื่อนย้าย
  const sign = buildProp('sign');
  sign.scale.setScalar(0.6);
  sign.position.set(7, 0, -1.4);
  group.add(sign);
}

export function setInterior(cln, data) {
  if (zoomMode.cln !== cln || !inited) return;

  // ข้อมูลไม่เปลี่ยน = ไม่ต้องสร้างห้องใหม่ (กันกระตุก/กัน GPU leak จาก polling)
  const sig = `${cln}|${JSON.stringify(data)}`;
  if (interior.group && interior.sig === sig) return;
  interior.sig = sig;
  const enteringRoom = interior.cln !== cln; // เข้าคลินิกนี้ครั้งแรก — ตั้งซูมให้เห็นห้องพอดีจอ

  if (interior.group) { scene.remove(interior.group); disposeTree(interior.group); }
  labelGen++;
  interior.group = new THREE.Group();
  interior.cln = cln;
  interior.figures = [];
  interior.hallFigures = [];
  interior.roomDoctors = [];
  interior.dentalRooms = [];
  const g = interior.group;

  const isDental = data.interior_type === 'dental' || data.staff_kind === 'dentist';
  const sourceDoctors = Array.isArray(data.doctors) ? data.doctors : [];
  const sourceHall = Array.isArray(data.hall) ? data.hall : [];
  const dentalLayout = isDental ? dentalSceneLayout(sourceDoctors.length, sourceHall.length) : null;
  const floorWidth = dentalLayout ? Math.max(16.7, dentalLayout.width) : 16.7;
  const floorDepth = dentalLayout ? Math.max(14.7, dentalLayout.depth) : 14.7;
  const floorCenterZ = dentalLayout ? dentalLayout.centerZ : 0;

  // ซูมเริ่มต้นให้ทั้งห้องพอดีจอ (FRUSTUM 55, ไดโอรามาสเกล 1.6) — ครั้งแรกที่เข้าเท่านั้น
  // หลังจากนี้ผู้ใช้ซูมเองได้ และการ rebuild จาก data poll จะไม่รีเซ็ตซูมของผู้ใช้
  if (enteringRoom && data.interior_type !== 'er') {
    const aspect = renderer.domElement.clientWidth / Math.max(renderer.domElement.clientHeight, 1);
    const fitZoom = Math.min((110 * aspect) / (floorWidth * 1.6), 110 / (floorDepth * 1.6));
    cam.tzoom = Math.max(1.1, Math.min(cam.tzoom, fitZoom));
  }

  // พื้นกระเบื้องขยายตามผังจริง: เพิ่มพื้นที่ตามห้องทันตแพทย์และแถวผู้รับบริการ
  box(g, floorWidth, 0.3, floorDepth, 0, -0.35, floorCenterZ, std(0xc3cad2, 0.9), false, true);
  const floor = box(g, floorWidth - 0.7, 0.2, floorDepth - 0.7, 0, -0.1, floorCenterZ, floorMaterial(), false, true);
  floor.castShadow = false;
  if (dentalLayout) {
    addWall(g, floorWidth, 1.6, 0.3, 0, 0.8, floorCenterZ - floorDepth / 2 + 0.3);
    addWall(g, 0.3, 1.6, floorDepth, -floorWidth / 2 + 0.3, 0.8, floorCenterZ);
  } else {
    addWall(g, 16.5, 1.6, 0.3, 0, 0.8, -7);
    addWall(g, 0.3, 1.6, 14, -8, 0.8, 0);
  }

  if (data.interior_type === 'er') {
    addERInterior(g, data);
  } else {
    const doctors = (isDental ? sourceDoctors : sourceDoctors.slice(0, 4)).map((doctor, i) => {
      if (isDental) {
        // ผังตัว U: แต่ละห้องมีตำแหน่ง/การหมุนจาก layout.rooms (แถวหลัง + แนวซ้าย/ขวา ล้อมโถงกลาง)
        const room = dentalLayout.rooms[i] || { x: dentalLayout.roomStartX + i * dentalLayout.roomSpacing, z: 0, rotationY: 0 };
        return {
          ...doctor, patient: null, room_type: 'dental', staff_kind: 'dentist',
          room_label: `ห้องทันตกรรม ${i + 1}\n${doctor.name || `ทันตแพทย์ ${doctor.code || ''}`}`,
          placement: { x: room.x, z: room.z, rotationY: room.rotationY },
          avatar: { ...(doctor.avatar || {}), shirt: 'blue' }
        };
      }
      return data.staff_kind === 'specialist'
        ? { ...doctor, staff_kind: 'specialist', staff_label: data.staff_label, staff_shirt: data.staff_shirt }
        : doctor;
    });
    if (doctors.length) {
      doctors.forEach((d, i) => addRoom(g, d, i, doctors.length));
    } else {
      addLabel(g, isDental ? 'ไม่พบรหัสทันตแพทย์ใน 3 ชม. ล่าสุด' : 'ยังไม่มีแพทย์ลงตรวจช่วงนี้', 0, 2.8, dentalLayout ? floorCenterZ - 4 : -4, 88);
    }
    if (isDental) {
      addDentalHall(g, data, dentalLayout);
    } else {
      addHall(g, data);
      addNurseStation(g, data);
      // เส้นนำทางบนพื้น (แบบโรงพยาบาลจริง)
      flat(g, 12, 0.26, -1.2, -0.1, std(0x3b8fd4, 0.7), 0.025);
      flat(g, 12, 0.26, -1.2, 0.3, std(0x43b581, 0.7), 0.025);
    }
  }

  if (!isDental) addTransportSpot(g, data);
  if (!isDental) {
    const iv = buildProp('ivstand');
    iv.scale.setScalar(0.8);
    iv.position.set(-7.2, 0, 5);
    g.add(iv);
    addPlant(g, -7.3, 2.4, 1);
    addPlant(g, 7.3, 6.3, 0.9);
  }
  if (data.interior_type !== 'er') addLabel(g, data.name || cln, 0, 4, dentalLayout ? floorCenterZ : 0, 90);
  if (data.historical_simulation) {
    addLabel(g, `จำลองเหตุการณ์ ณ ${data.simulation_at || '--:--'} น.`, 0, 3.1, dentalLayout ? floorCenterZ + 2.1 : 2.1, 90);
  }

  if (dentalLayout) {
    g.position.z = -floorCenterZ;
  }

  enableShadows(g); // avatar/prop ทุกชิ้นทอดเงา

  // ขยายทั้งไดโอรามาให้โมเดลใหญ่แบบเกมจำลอง
  g.scale.setScalar(1.6);

  scene.add(g);
  // ไม่ลดซูมกลับตามขนาดห้อง: ผู้ใช้ควบคุมระดับซูมเองได้ทั้ง OPD และทันตกรรม
  sweepLabels(); // ล้างป้ายรุ่นก่อนที่ไม่ได้ใช้แล้ว
}

// เข้ากันได้กับโค้ดเดิม
export const setZoomPeople = setInterior;

function updateInteriorFigures(time) {
  interior.figures.forEach((f, i) => {
    const motion = f.userData.motion;
    if (motion?.type === 'nurse-round') { updateNurseRound(f, motion, time); return; }
    if (motion?.type === 'exam-doctor') { updateExamDoctor(f, motion, time); return; }
    if (motion?.type === 'bed-doctor') { updateBedDoctor(f, motion, time); return; }
    if (motion?.type === 'computer-station') { updateComputerStation(f, motion, time); return; }
    if (motion?.type === 'dental-treatment') {
      const phase = time * 1.7 + motion.phase;
      f.position.y = motion.baseY + Math.sin(phase) * 0.018;
      f.rotation.y = motion.baseRotationY + Math.sin(phase * 0.65) * 0.025;
      return;
    }
    if (motion?.type === 'dental-visit') {
      updateDentalVisit(f, motion, time);
      return;
    }
    // Keep base transforms so the idle loop never drifts; use low-amplitude
    // breathing/sway only, avoiding visual noise in a clinical dashboard.
    const idle = f.userData.idle || (f.userData.idle = {
      x: f.position.x, y: f.position.y, z: f.position.z, rotationY: f.rotation.y,
      phase: i * 1.731
    });
    const motionScale = prefersReducedMotion ? 0.72 : 1;
    const phase = time * 1.55 * motionScale + idle.phase;
    const standing = i % 3 !== 1;
    f.position.y = idle.y + Math.sin(phase) * (standing ? 0.08 : 0.035);
    f.rotation.y = idle.rotationY + Math.sin(phase * 0.7) * (standing ? 0.07 : 0.04);
    // A small lateral weight shift on selected standing figures makes the
    // scene feel occupied without implying that a patient has left their queue.
    f.position.x = idle.x + (standing && i % 4 === 0 ? Math.sin(phase * 0.5) * 0.11 : 0);
    if (!f.userData.motion && i < 3) {
      const talking = Math.floor((time + idle.phase) / 6) % 3 === i % 3;
      setSpeech(f, 'interior-idle-dialogue', talking, 2.15, i % 2 ? 'กำลังเตรียมตรวจ' : 'รอเรียกตรวจ');
    }
  });

  updateDentalRoomActors(time);

  // โคมทำฟันเต้นเบา ๆ เป็นสัญญาณภาพว่าห้องกำลังรักษา โดยไม่เปลี่ยนวัสดุร่วม
  interior.group?.traverse((object) => {
    const treatment = object.userData?.dentalTreatment;
    if (!treatment) return;
    const pulse = 1 + (Math.sin(time * 2.1 + treatment.phase) + 1) * 0.035;
    object.scale.setScalar(pulse);
  });
}

const DENTAL_CHAT_LINES = [
  'วันนี้คนเยอะจัง', 'ที่นี่บริการดีจัง', 'คุณหมอใจดีมาก',
  'รอบนี้เร็วกว่าที่คิด', 'นั่งรอสบายดี', 'ได้ยินว่าคิวเดินเร็ว',
  'คิวเร็วอยู่นะ', 'พยาบาลพูดเพราะมาก', 'หมอหล่อมากเลย',
  'อาการดีขึ้นแล้ว', 'กลับบ้านอย่าลืมพักผ่อนนะ', 'ลดของหวานกันเถอะ'
];

function dentalVisitPhase(motion, time) {
  return ((time + motion.phase) % motion.cycle + motion.cycle) % motion.cycle;
}

function setDentalAssistantPose(actor, point, facing, time, phase) {
  const baseScaleY = actor.userData.baseScaleY ?? (actor.userData.baseScaleY = actor.scale.y);
  const sway = Math.sin(time * 1.5 + phase);
  actor.position.set(point.x, Math.sin(time * 1.8 + phase) * 0.012, point.z);
  actor.rotation.set(sway * 0.012, facing + sway * 0.035, sway * 0.012);
  actor.scale.y = baseScaleY;
}

function updateDentalRoomActors(time) {
  for (const room of interior.dentalRooms) {
    if (!room?.patient || !room.chair || !room.assistant) continue;
    const activeVisit = room.visits.find((visit) => {
      const phase = dentalVisitPhase(visit, time);
      return phase >= visit.treatmentStart && phase < visit.treatmentEnd;
    });
    const assistant = room.assistant;
    const patient = room.patient;
    const doctor = room.doctor;
    patient.visible = Boolean(activeVisit);
    setSpeech(assistant, 'dental-patient', false);
    setSpeech(patient, 'dental-assistant', false);
    if (doctor) setSpeech(doctor, 'dental-assistant', false);
    showEmoji(assistant, null);
    showEmoji(patient, null);
    if (doctor) showEmoji(doctor, null);

    if (activeVisit) {
      const visitPhase = dentalVisitPhase(activeVisit, time);
      const elapsed = visitPhase - activeVisit.treatmentStart;
      const treatmentDuration = activeVisit.treatmentEnd - activeVisit.treatmentStart;
      if (elapsed < 2.5) {
        setDentalAssistantPose(assistant, room.bedside, -Math.PI / 2, time, room.phase);
        setSpeech(assistant, 'dental-patient', true, 2.25, 'เจ็บตรงไหนคะ?');
        setSpeech(patient, 'dental-assistant', true, 2.15, 'ปวดฟันนิดหน่อยค่ะ');
        showEmoji(assistant, '😊', elapsed, 2.5);
      } else if (elapsed < 5.5) {
        travelOnRoute(assistant, room.toDoctor, (elapsed - 2.5) / 3, time, room.phase + 1);
      } else if (elapsed < 8.5) {
        setDentalAssistantPose(assistant, room.doctorSide, -Math.PI / 2, time, room.phase + 2);
        setSpeech(assistant, 'dental-patient', true, 2.25, 'เตรียมอุปกรณ์แล้วค่ะ');
        if (doctor) setSpeech(doctor, 'dental-assistant', true, 2.1, 'ขอบคุณครับ');
        showEmoji(assistant, '😊', elapsed - 5.5, 3);
      } else {
        const returnDuration = Math.max(0.1, treatmentDuration - 8.5);
        travelOnRoute(assistant, room.toBed, (elapsed - 8.5) / returnDuration, time, room.phase + 3);
      }
      if (doctor) showEmoji(doctor, '❤️', elapsed, treatmentDuration);
      continue;
    }

    // รอบเตรียมห้องระหว่างคนไข้: เดินไปคุยกับทันตแพทย์แล้วกลับมาข้างเตียง
    const round = ((time + room.phase) % 26 + 26) % 26;
    if (round < 8) {
      travelOnRoute(assistant, room.toDoctor, round / 8, time, room.phase);
    } else if (round < 14) {
      setDentalAssistantPose(assistant, room.doctorSide, -Math.PI / 2, time, room.phase);
      if (round >= 10 && round < 13) {
        setSpeech(assistant, 'dental-patient', true, 2.25, 'เตรียมเครื่องมือเรียบร้อยค่ะ');
        if (doctor) setSpeech(doctor, 'dental-assistant', true, 2.1, 'รับทราบครับ');
      }
    } else if (round < 22) {
      travelOnRoute(assistant, room.toBed, (round - 14) / 8, time, room.phase + 1);
    } else {
      setDentalAssistantPose(assistant, room.bedside, -Math.PI / 2, time, room.phase);
    }
  }
}

function updateDentalVisit(actor, motion, time) {
  const phase = dentalVisitPhase(motion, time);
  const walking = phase >= motion.walkStart && phase < motion.treatmentStart;
  const treating = phase >= motion.treatmentStart && phase < motion.treatmentEnd;
  const returning = phase >= motion.treatmentEnd && phase < motion.returnEnd;
  // นั่งรอที่เก้าอี้ = แสดงตัวนั่ง / ช่วงเข้าห้อง-กลับ = แสดงตัวเดิน (สลับแบบแพทย์เดินตรวจ)
  const seatedVisible = !walking && !treating && !returning;
  motion.seated.visible = seatedVisible;
  motion.walker.visible = walking || returning || (treating && !motion.dentalRoom);

  if (walking) {
    travelOnRoute(motion.walker, motion.queue.route, (phase - motion.walkStart) / (motion.treatmentStart - motion.walkStart), time, motion.phase);
    setSpeech(motion.walker, 'dq', false);
    showEmoji(motion.walker, null);
  } else if (treating) {
    const w = motion.walker;
    if (motion.dentalRoom) {
      setSpeech(w, 'dq', false);
      showEmoji(w, null);
    } else {
      w.position.set(motion.queue.target.x, Math.sin(time * 1.8 + motion.phase) * 0.018, motion.queue.target.z);
      w.rotation.y = motion.queue.faceAngle;
      setSpeech(w, 'dq', true, 2.05, 'กำลังรักษา');
      const tau = phase - motion.treatmentStart;
      const treatDuration = motion.treatmentEnd - motion.treatmentStart;
      showEmoji(w, '❤️', tau, treatDuration);
      if (motion.doctor) showEmoji(motion.doctor, '❤️', tau + 0.4, treatDuration);
    }
  } else if (returning) {
    // ใช้เส้นทางกลับแยกต่างหาก (tangent ชี้ตามทิศเดิน) — ไม่เดินถอยหลัง
    travelOnRoute(motion.walker, motion.queue.returnRoute, (phase - motion.treatmentEnd) / (motion.returnEnd - motion.treatmentEnd), time, motion.phase + 1);
    setSpeech(motion.walker, 'dq', false);
    showEmoji(motion.walker, null);
  } else {
    const s = motion.seated;
    s.position.set(motion.home.x, motion.baseY + Math.sin(time * 1.15 + motion.phase) * 0.01, motion.home.z);
    s.rotation.y = motion.seatRotation + Math.sin(time * 0.8 + motion.phase) * 0.03;
    setSpeech(s, 'dq', false);
    showEmoji(s, null);
    // เดินออกจากห้องมานั่งที่เก้าอี้ใหม่ ๆ → หน้ายิ้ม
    const backTau = phase - motion.returnEnd;
    if (backTau >= 0 && backTau < 2.4) showEmoji(s, '😊', backTau, 2.4);
    // คนรอในโถงคุยกันเองเป็นคู่ ๆ เป็นระยะ
    const chatSlot = Math.floor(time / 13);
    const first = (chatSlot * 3) % motion.total;
    const partner = (first + 1) % motion.total;
    if (motion.index === first || motion.index === partner) {
      setSpeech(s, 'chat', true, 2.05, DENTAL_CHAT_LINES[(chatSlot + motion.index) % DENTAL_CHAT_LINES.length]);
    } else {
      setSpeech(s, 'chat', false);
    }
  }
}
