import * as THREE from './vendor/three.module.js';

/*=======================================
  โมเดลตัวละครสไตล์ chibi (เวอร์ชันปรับปรุง: สีสมจริง + รายละเอียดเพิ่ม + เบาเครื่อง)

  จุดที่ปรับ
  - สี: โทนผิว/ผม/เสื้อผ้าแบบธรรมชาติ แทนพาสเทลจาง, ใช้ MeshStandardMaterial (roughness ต่างกันตามวัสดุ)
  - ใบหน้า: ตา+ไฮไลต์, คิ้ว, จมูก, ปาก, หู, แก้ม, แว่น (ผู้สูงอายุ), ทรงผม 7 แบบ
  - เครื่องแต่งกาย: เสื้อกาวน์แพทย์ (ปกเสื้อ กระเป๋า ปากกา ป้ายชื่อ หูฟังแพทย์), ยูนิฟอร์มพยาบาล,
    เสื้อโปโลเจ้าหน้าที่ + สายคล้องบัตร, ไม้เท้า, ไม้ดาม+เฝือก
  - อุปกรณ์: รถเข็น (ซี่ล้อ ที่วางแขน ที่พักเท้า), เตียง (หมอน ผ้าห่ม ราว หัว/ท้ายเตียง), เสาน้ำเกลือพร้อมสาย
  - ประสิทธิภาพ: รวมชิ้นส่วนทั้งตัวเป็น mesh ตาม "วัสดุ" (vertex color) เหลือ ~3-6 draw call/ตัว
    (เดิม ~40-60), แชร์ geometry/material ทั้งโมดูล, แคช template ตามสเปก แล้ว clone() (ไม่สร้าง geometry ซ้ำ)
  - API เดิมครบ: buildAvatar(spec), buildProp(name)
=======================================*/

const TAU = Math.PI * 2;
const HALF_PI = Math.PI / 2;

// ตั้งค่าได้ (ควรตั้งก่อนสร้าง avatar ตัวแรก)
export const AvatarConfig = {
  quality: 1,        // 0.5 = เบาเครื่อง (มือถือเก่า) · 1 = ปกติ · 1.5 = ละเอียดมาก
  blobShadow: true,  // เงาวงกลมนุ่ม ๆ ใต้ตัว (ใช้ได้แม้ไม่ได้เปิด shadow map)
  groundAO: true     // ไล่เฉดมืดเล็กน้อยบริเวณใกล้พื้น (จำลอง ambient occlusion)
};

/*---------- พาเลตต์สี (โทนธรรมชาติ) ----------*/
const SKIN = { light: 0xf2cfb3, tan: 0xd9a97f, medium: 0xb67f58, dark: 0x7d4f35 };
const HAIR = { black: 0x1f1c1d, brown: 0x5b3b27, darkbrown: 0x382318, gray: 0xa3a5ab, white: 0xe9e9ee, blonde: 0xc9a25f, auburn: 0x7a3b22 };
const SHIRT = { blue: 0x4f86c6, teal: 0x2fa89c, rose: 0xd9788f, green: 0x5fa86a, orange: 0xe59a4b, purple: 0x8a6cc0, white: 0xf3f4f6, gray: 0x8d96a3, red: 0xd95656, cyan: 0x48b8d0, mustard: 0xd0a33d, navy: 0x405c88 };
const PANTS = { navy: 0x3f4b66, jeans: 0x4b6ea3, gray: 0x6d7482, khaki: 0xb39b78, black: 0x2b2e36 };
const SHOE = { black: 0x2b303d, white: 0xf1f3f6, brown: 0x76513b, navy: 0x354968, red: 0xb9484d, blue: 0x437db6, green: 0x4e7a55, tan: 0xb18a5a, gray: 0x777e88, orange: 0xc97839, purple: 0x705891, teal: 0x37877f };
const C = {
  white: 0xf6f8fb, coat: 0xf7f8fa, blue: 0x6aa0dc, red: 0xd9434f, shoe: 0x2b303d, sole: 0xe8ebef,
  metal: 0xc3ccd6, dark: 0x2f3542, wood: 0xcaa47c, woodDark: 0xa7805a, screen: 0xe8f3ff,
  blanket: 0x7fb0e3, mattress: 0x8fb7e2, sheet: 0xeaf1f8, bag: 0xcfe9fb, rubber: 0x22252c
};

/*---------- ตัวช่วยเรื่องสี ----------*/
const toColor = (c) => (c && c.isColor ? c.clone() : new THREE.Color(c));
const tone = (c, k) => toColor(c).multiplyScalar(k);          // เข้มลง (<1) / สว่างขึ้น (>1)
const mix = (a, b, t) => toColor(a).lerp(toColor(b), t);
function pick(table, key, fallback) {
  if (typeof key === 'number') return key;                      // รับเลข hex ตรง ๆ
  if (typeof key === 'string' && key[0] === '#') return parseInt(key.slice(1), 16);
  return table[key] ?? table[fallback];
}

/*---------- วัสดุ (แชร์ทั้งโมดูล, สีมาจาก vertex color) ----------*/
const MAT = {
  cloth: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
  skin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0 }),
  hair: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05 }),
  gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05 }),
  // metalness ปานกลาง: ฉากนี้ไม่มี environment map ถ้าสูงเกินโลหะจะดำ
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.4 }),
  screen: new THREE.MeshBasicMaterial({ vertexColors: true })
};

/*---------- geometry กลาง (แคช + ปรับความละเอียดด้วย quality) ----------*/
const geoCache = new Map();
const gq = (n) => Math.max(5, Math.round(n * AvatarConfig.quality));
const geoOf = (key, make) => {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
};
const r3 = (n) => Math.round(n * 1000) / 1000;
const G = {
  sphere: (r, w = 20, h = 14, ps = 0, pl = TAU, ts = 0, tl = Math.PI) => {
    const W = gq(w), H = gq(h);
    return geoOf(`sp|${r}|${W}|${H}|${ps}|${pl}|${ts}|${tl}`, () => new THREE.SphereGeometry(r, W, H, ps, pl, ts, tl));
  },
  box: (w, h, d) => geoOf(`bx|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d)),
  cyl: (rt, rb, h, seg = 12) => {
    const S = gq(seg);
    return geoOf(`cy|${rt}|${rb}|${h}|${S}`, () => new THREE.CylinderGeometry(rt, rb, h, S));
  },
  caps: (r, len) => geoOf(`cp|${r}|${len}|${gq(5)}|${gq(10)}`, () => new THREE.CapsuleGeometry(r, len, gq(5), gq(10))),
  torus: (r, t, rs = 8, ts = 20, arc = TAU) => {
    const RS = gq(rs), TS = gq(ts);
    return geoOf(`to|${r}|${t}|${RS}|${TS}|${arc}`, () => new THREE.TorusGeometry(r, t, RS, TS, arc));
  },
  cone: (r, h, seg = 12) => {
    const S = gq(seg);
    return geoOf(`cn|${r}|${h}|${S}`, () => new THREE.ConeGeometry(r, h, S));
  }
};

/*---------- ตัวสะสมชิ้นส่วน: รวมเป็น mesh เดียวต่อวัสดุ ----------*/
const _m = new THREE.Matrix4(), _n = new THREE.Matrix3(), _v = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3();
const _p = new THREE.Vector3(), _c = new THREE.Color(), _d = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const ZERO = [0, 0, 0];

const mt = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(s, s, s)
  );
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const toward = (from, to, d) => {                               // จุดที่ห่างจาก from ไปทาง to เป็นระยะ d
  const l = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) || 1;
  return lerp3(from, to, d / l);
};

let blobGeo = null, blobMat = null;
function makeBlob(w, d, x, z) {
  if (!blobGeo) { blobGeo = new THREE.PlaneGeometry(1, 1); blobGeo.rotateX(-HALF_PI); }
  if (!blobMat) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, 'rgba(20,30,50,0.55)');
    grd.addColorStop(0.55, 'rgba(20,30,50,0.25)');
    grd.addColorStop(1, 'rgba(20,30,50,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    blobMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const m = new THREE.Mesh(blobGeo, blobMat);
  m.position.set(x, 0.02, z);
  m.scale.set(w, 1, d);
  m.renderOrder = -1;
  return m;
}

class Parts {
  constructor() {
    this.buckets = {};
    this.base = new THREE.Matrix4();
    this.stack = [];
    this.blobs = [];
    this.ao = AvatarConfig.groundAO;
  }
  push(m) { this.stack.push(this.base.clone()); this.base.multiply(m); return this; }
  pop() { this.base.copy(this.stack.pop()); return this; }

  // geo, วัสดุ, สี, {p:[x,y,z], r:[rx,ry,rz], q:Quaternion, s:number|[sx,sy,sz]}
  add(geo, mat, color, o = {}) {
    const b = this.buckets[mat] || (this.buckets[mat] = { pos: [], nor: [], col: [], idx: [], n: 0 });
    if (o.q) _q.copy(o.q);
    else if (o.r) _q.setFromEuler(_e.set(o.r[0], o.r[1], o.r[2]));
    else _q.identity();
    const p = o.p || ZERO;
    if (typeof o.s === 'number') _s.set(o.s, o.s, o.s);
    else if (o.s) _s.set(o.s[0], o.s[1], o.s[2]);
    else _s.set(1, 1, 1);
    _m.compose(_p.set(p[0], p[1], p[2]), _q, _s).premultiply(this.base);
    _n.getNormalMatrix(_m);
    const c = color && color.isColor ? color : _c.set(color);
    const pa = geo.attributes.position, na = geo.attributes.normal;
    for (let i = 0; i < pa.count; i++) {
      _v.fromBufferAttribute(pa, i).applyMatrix4(_m);
      b.pos.push(_v.x, _v.y, _v.z);
      const k = this.ao ? 1 - 0.3 * Math.max(0, 1 - _v.y / 0.5) : 1;
      b.col.push(c.r * k, c.g * k, c.b * k);
      _v.fromBufferAttribute(na, i).applyMatrix3(_n).normalize();
      b.nor.push(_v.x, _v.y, _v.z);
    }
    const ix = geo.index.array;
    for (let i = 0; i < ix.length; i++) b.idx.push(ix[i] + b.n);
    b.n += pa.count;
    return this;
  }

  // แคปซูลเชื่อมจุด a→b (แขน/ขา)
  limb(a, b, r, mat, color, o = {}) {
    _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _d.length();
    if (len < 1e-4) return this;
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, _d.normalize());
    return this.add(G.caps(r, Math.max(r3(len - 2 * r), 0.001)), mat, color, { p: lerp3(a, b, 0.5), q, s: o.s });
  }

  // แท่งทรงกระบอกเชื่อมจุด a→b (เสา ราว ท่อ) ปลายตัด
  rod(a, b, r, mat, color, seg = 8, r2 = r) {
    _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _d.length();
    if (len < 1e-4) return this;
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, _d.normalize());
    return this.add(G.cyl(r, r2, r3(len), seg), mat, color, { p: lerp3(a, b, 0.5), q });
  }

  blob(w, d, x = 0, z = 0) { this.blobs.push([w, d, x, z]); return this; }

  build() {
    const g = new THREE.Group();
    for (const [key, b] of Object.entries(this.buckets)) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      geom.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      geom.setIndex(b.idx);
      geom.computeBoundingSphere();
      const mesh = new THREE.Mesh(geom, MAT[key]);
      mesh.castShadow = key !== 'screen';
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    if (AvatarConfig.blobShadow) for (const [w, d, x, z] of this.blobs) g.add(makeBlob(w, d, x, z));
    return g;
  }
}

/*---------- แคช template แล้ว clone (แชร์ geometry/material) ----------*/
const cache = new Map();
function cached(key, make) {
  let t = cache.get(key);
  if (!t) { t = make(); cache.set(key, t); }
  return t.clone();
}
// ล้างแคช (เช่น เปลี่ยน AvatarConfig.quality แล้วอยากสร้างใหม่) — เรียกตอนไม่มี avatar เดิมค้างในฉาก
export function clearAvatarCache() {
  for (const t of cache.values()) t.traverse((o) => { if (o.isMesh && o.geometry !== blobGeo) o.geometry.dispose(); });
  cache.clear();
  for (const g of geoCache.values()) g.dispose();
  geoCache.clear();
}

/*=======================================
  พาเลตต์ตามชุด + ตัวช่วยพื้นผิว
=======================================*/

function palette(spec) {
  const out = spec.outfit || 'casual';
  const shirt = pick(SHIRT, spec.shirt, 'blue');
  const top = out === 'coat' ? (spec.gownColor ? shirt : 0x3d7bbd) : out === 'scrubs' ? 0x2fa59a : shirt;
  const coat = spec.gownColor ? pick(SHIRT, spec.gownColor, 'white') : C.coat;
  return {
    skin: pick(SKIN, spec.skin, 'light'),
    hair: pick(HAIR, spec.hair, 'black'),
    top,
    coat,
    sleeve: out === 'coat' ? coat : top,
    longSleeve: out === 'coat',
    pants: out === 'scrubs' ? 0x2b8c84 : out === 'coat' ? 0x34405a : pick(PANTS, spec.pants, 'navy'),
    shoe: spec.shoeColor != null ? pick(SHOE, spec.shoeColor, 'black') : out === 'scrubs' ? 0xf1f3f6 : C.shoe
  };
}

// ผิว ellipsoid: คืนตำแหน่ง/มุมหมุนของชิ้นที่แปะบนผิว (x, dy สัมพันธ์กับจุดศูนย์กลาง)
const surf = (rx, ry, rz, y0 = 0) => (x, dy, off = 0.004) => ({
  p: [x, dy, rz * Math.sqrt(Math.max(1 - (x / rx) ** 2 - ((dy - y0) / ry) ** 2, 0.02)) + off],
  r: [0, Math.asin(Math.min(0.85, x / rx)), 0]
});
const HEAD_RX = 0.46, HEAD_RY = 0.437;
const faceZ = (x, dy) => HEAD_RY * Math.sqrt(Math.max(1 - (x / HEAD_RX) ** 2 - (dy / HEAD_RY) ** 2, 0.02));

/*=======================================
  หัว: ใบหน้า + ทรงผม + แว่น + หมวกพยาบาล  (m = เมทริกซ์วางหัว, ศูนย์กลางหัวอยู่ที่ origin)
=======================================*/

function hairStyleOf(spec) {
  if (spec.hairStyle) return spec.hairStyle;
  if (spec.outfit === 'scrubs') return 'bun';
  if (spec.gender === 'f') {
    if (spec.ageGroup === 'child') return 'pigtails';
    if (spec.ageGroup === 'elder') return 'bun';
    return spec.outfit === 'coat' ? 'ponytail' : 'long';
  }
  return spec.ageGroup === 'elder' ? 'sides' : 'short';
}

function addHair(P, spec, hc) {
  const style = hairStyleOf(spec);
  if (style === 'bald') return;
  const H = (geo, o) => P.add(geo, 'hair', hc, o);
  const cap = (t) => H(G.sphere(0.485, 28, 18, 0, TAU, 0, t), { p: [0, 0.02, 0] });
  const fringe = (t) => H(G.sphere(0.492, 24, 14, 0.55, 2.05, 0, t), { p: [0, 0.02, 0] });
  // phi: 0=-x, π/2=หน้า(+z), π=+x, 3π/2=หลัง  → ช่วง 0.9π..2.1π = ด้านหลัง+ข้างหู
  const nape = (t0, t1, r = 0.475) => H(G.sphere(r, 24, 12, Math.PI * 0.9, Math.PI * 1.2, t0, t1 - t0), {});

  switch (style) {
    case 'long':
      cap(1.2); fringe(1.36);
      H(G.sphere(0.5, 24, 16, Math.PI * 0.9, Math.PI * 1.2, 0.7, 1.78), { p: [0, -0.04, -0.03], s: [1, 1.15, 1] });
      for (const sx of [-1, 1]) P.limb([sx * 0.44, 0.05, 0.06], [sx * 0.46, -0.3, 0], 0.065, 'hair', hc);
      break;
    case 'bun':
      cap(1.2); fringe(1.36); nape(1.0, 1.65);
      H(G.sphere(0.17, 14, 10), { p: [0, 0.5, -0.2] });
      P.add(G.torus(0.13, 0.018, 6, 16), 'cloth', 0xd9788f, { p: [0, 0.46, -0.19], r: [HALF_PI * 0.85, 0, 0] });
      break;
    case 'ponytail':
      cap(1.2); fringe(1.36); nape(1.0, 1.65);
      P.limb([0, 0.18, -0.45], [0, -0.3, -0.5], 0.085, 'hair', hc);
      P.add(G.sphere(0.05, 8, 6), 'cloth', 0xd9788f, { p: [0, 0.17, -0.455] });
      break;
    case 'pigtails':
      cap(1.2); fringe(1.36); nape(1.0, 1.65);
      for (const sx of [-1, 1]) {
        H(G.sphere(0.13, 12, 10), { p: [sx * 0.4, 0.24, -0.1] });
        P.limb([sx * 0.42, 0.2, -0.1], [sx * 0.5, -0.15, -0.06], 0.075, 'hair', hc);
        P.add(G.sphere(0.045, 8, 6), 'cloth', 0xd9788f, { p: [sx * 0.42, 0.17, -0.1] });
      }
      break;
    case 'sides': // ผู้สูงอายุชาย: ผมบางด้านบน เหลือรอบหู/ท้ายทอย
      nape(1.0, 1.9, 0.468);
      for (const sx of [-1, 1]) H(G.sphere(0.07, 10, 8), { p: [sx * 0.43, 0.03, 0.08], s: [0.45, 1.2, 0.7] });
      break;
    default: // short
      cap(1.2); fringe(1.33); nape(1.0, 1.85);
      for (const sx of [-1, 1]) H(G.sphere(0.07, 10, 8), { p: [sx * 0.43, 0.03, 0.08], s: [0.4, 1.2, 0.7] });
  }
}

function addNurseCap(P) {
  P.push(mt(0, 0.43, 0.16, -0.3));
  P.add(G.box(0.34, 0.1, 0.2), 'cloth', C.white, {});
  P.add(G.box(0.36, 0.03, 0.22), 'cloth', tone(C.white, 0.94), { p: [0, -0.05, 0] });
  P.add(G.box(0.1, 0.034, 0.02), 'gloss', C.red, { p: [0, 0, 0.105] });
  P.add(G.box(0.034, 0.1, 0.02), 'gloss', C.red, { p: [0, 0, 0.105] });
  P.pop();
}

function addSurgicalCap(P, color) {
  const capColor = pick(SHIRT, color, 'green');
  P.push(mt(0, 0.43, 0.16, -0.3));
  P.add(G.sphere(0.47, 20, 12, 0, TAU, 0, Math.PI / 2), 'cloth', capColor, { p: [0, 0.02, 0], s: [1.02, 0.78, 0.9] });
  P.add(G.box(0.38, 0.035, 0.23), 'cloth', tone(capColor, 0.9), { p: [0, -0.025, 0] });
  P.pop();
}

function addSurgicalMask(P, color = 0x83cfc5) {
  const maskColor = typeof color === 'number' ? color : pick(SHIRT, color, 'teal');
  const z = faceZ(0, -0.14) + 0.04;
  P.add(G.box(0.34, 0.16, 0.045), 'cloth', maskColor, { p: [0, -0.14, z] });
  for (const sx of [-1, 1]) {
    P.limb([sx * 0.16, -0.12, z - 0.01], [sx * 0.42, -0.1, 0.04], 0.008, 'gloss', maskColor);
  }
}

function addGlasses(P) {
  const fc = 0x2b2d36;
  for (const sx of [-1, 1]) {
    const x = sx * 0.155;
    const z = faceZ(x, -0.035) + 0.045;
    P.add(G.torus(0.088, 0.011, 8, 24), 'gloss', fc, { p: [x, -0.035, z], r: [0, sx * 0.3, 0] });
    P.limb([sx * 0.24, -0.035, z - 0.01], [sx * 0.4, -0.03, 0.25], 0.009, 'gloss', fc);
    P.limb([sx * 0.4, -0.03, 0.25], [sx * 0.455, -0.02, 0], 0.009, 'gloss', fc);
  }
  P.limb([-0.067, -0.025, faceZ(0, -0.025) + 0.025], [0.067, -0.025, faceZ(0, -0.025) + 0.025], 0.009, 'gloss', fc);
}

function addHead(P, spec, pal, m) {
  P.push(m);
  const skin = pal.skin;
  const female = spec.gender === 'f';

  // กะโหลก + หู
  P.add(G.sphere(0.46, 28, 20), 'skin', skin, { s: [1, 0.95, 0.95] });
  for (const sx of [-1, 1]) {
    P.add(G.sphere(0.07, 10, 8), 'skin', tone(skin, 0.95), { p: [sx * 0.45, -0.02, -0.01], s: [0.55, 1, 0.8] });
  }

  // แก้มชมพู
  const blush = mix(skin, 0xee7f86, 0.42);
  for (const sx of [-1, 1]) {
    const x = sx * 0.24, dy = -0.1;
    P.add(G.sphere(0.065, 10, 8), 'skin', blush, { p: [x, dy, faceZ(x, dy) - 0.012], r: [0, sx * 0.5, 0], s: [1, 0.7, 0.35] });
  }

  // ตา + ไฮไลต์ + คิ้ว
  const eyeY = -0.035;
  const browC = pal.hair === HAIR.white || pal.hair === HAIR.gray ? tone(pal.hair, 0.75) : tone(pal.hair, 0.9);
  for (const sx of [-1, 1]) {
    const x = sx * 0.155, z = faceZ(x, eyeY);
    P.add(G.sphere(0.056, 14, 10), 'gloss', 0x1d1416, { p: [x, eyeY, z - 0.012], r: [0, sx * 0.25, 0], s: [1, 1.25, 0.55] });
    P.add(G.sphere(0.018, 8, 6), 'gloss', 0xffffff, { p: [x + 0.014, eyeY + 0.026, z + 0.012], s: [1, 1, 0.6] });
    P.add(G.sphere(0.009, 6, 5), 'gloss', 0xffffff, { p: [x - 0.014, eyeY - 0.022, z + 0.008] });
    if (female) P.limb([x + sx * 0.05, eyeY + 0.045, z - 0.005], [x + sx * 0.072, eyeY + 0.07, z - 0.012], 0.008, 'gloss', 0x1d1416);
    const by = 0.064, bz = faceZ(x, by);
    P.add(G.caps(0.014, 0.065), 'hair', browC, { p: [x, by, bz - 0.002], r: [0, sx * 0.25, HALF_PI - 0.15 * sx] });
  }

  // จมูก + ปาก
  P.add(G.sphere(0.036, 10, 8), 'skin', mix(skin, 0xe58e86, 0.18), { p: [0, -0.075, faceZ(0, -0.075) + 0.006], s: [1, 0.8, 0.8] });
  P.add(G.torus(0.05, 0.009, 6, 12, Math.PI), 'gloss', 0xb5535a, { p: [0, -0.165, faceZ(0, -0.165) + 0.004], r: [0, 0, Math.PI] });

  addHair(P, spec, pal.hair);
  const glasses = spec.glasses ?? (spec.ageGroup === 'elder' && spec.outfit === 'casual');
  if (glasses) addGlasses(P);
  if (spec.outfit === 'scrubs') addNurseCap(P);
  if (spec.medicalCapColor) addSurgicalCap(P, spec.medicalCapColor);
  if (spec.surgicalMask) addSurgicalMask(P, spec.maskColor);
  P.pop();
}

/*=======================================
  ลำตัว + ชุด (พิกัดอ้างอิงจากศูนย์กลางลำตัว, k = สเกล)
=======================================*/

function dressTorso(P, spec, pal, cy, k, hem = true) {
  const out = spec.outfit;
  P.push(mt(0, cy, 0, 0, 0, 0, k));
  P.add(G.sphere(0.34, 28, 20), 'cloth', pal.top, { s: [1, 1.05, 0.85] });
  if (spec.pregnant) P.add(G.sphere(0.235, 18, 14), 'cloth', pal.top, { p: [0, -0.19, 0.2], s: [1.08, 0.82, 1.12] });
  const B = surf(0.34, 0.357, 0.289);

  if (out === 'coat') {
    const K = surf(0.38, 0.4015, 0.336, 0.02);
    P.add(G.sphere(0.365, 28, 20), 'cloth', pal.coat, { p: [0, 0.02, 0], s: [1.04, 1.1, 0.92] });
    if (hem) P.add(G.cyl(0.31, 0.385, 0.22, 20), 'cloth', pal.coat, { p: [0, -0.32, 0], s: [1, 1, 0.92] });
    // ชุดสครับด้านในโผล่เป็นรูปตัว V + ปกเสื้อ
    P.add(G.cone(0.13, 0.3, 3), 'cloth', pal.top, { p: [0, 0.07, K(0, 0.07, -0.004).p[2]], r: [-0.14, 0, Math.PI], s: [1, 1, 0.14] });
    for (const sx of [-1, 1]) {
      P.add(G.sphere(0.1, 12, 10), 'cloth', tone(pal.coat, 0.93), { p: [sx * 0.095, 0.13, K(sx * 0.095, 0.13, 0.0).p[2]], r: [-0.15, sx * 0.2, -0.28 * sx], s: [0.32, 1.5, 0.13] });
    }
    // กระดุม
    for (const dy of [-0.06, -0.19]) P.add(G.sphere(0.018, 8, 6), 'gloss', tone(pal.coat, 0.8), { p: [0.0, dy, K(0, dy, 0.004).p[2]] });
    // กระเป๋าอก + ปากกา
    P.add(G.box(0.1, 0.09, 0.014), 'cloth', tone(C.coat, 0.95), K(0.18, -0.02));
    P.add(G.box(0.1, 0.012, 0.016), 'cloth', tone(C.coat, 0.82), K(0.18, 0.025, 0.006));
    P.add(G.caps(0.009, 0.05), 'gloss', 0xd9434f, { ...K(0.155, 0.03, 0.008) });
    P.add(G.caps(0.009, 0.05), 'gloss', 0x2f6fb5, { ...K(0.195, 0.03, 0.008) });
    // กระเป๋าล่าง
    for (const sx of [-1, 1]) P.add(G.box(0.13, 0.1, 0.014), 'cloth', tone(pal.coat, 0.95), K(sx * 0.2, -0.22));
    // ป้ายชื่อ
    P.add(G.box(0.095, 0.055, 0.012), 'gloss', 0xffffff, K(-0.16, 0.0, 0.004));
    P.add(G.box(0.095, 0.014, 0.014), 'gloss', 0x2f6fb5, K(-0.16, 0.024, 0.005));
    // หูฟังแพทย์
    for (const sx of [-1, 1]) P.limb([sx * 0.17, 0.15, 0.25], [0, -0.1, K(0, -0.1, 0.012).p[2]], 0.014, 'gloss', 0x2b2f38);
    P.add(G.cyl(0.04, 0.04, 0.022, 14), 'metal', C.metal, { p: [0, -0.12, K(0, -0.12, 0.012).p[2]], r: [HALF_PI, 0, 0] });
  } else if (out === 'scrubs') {
    P.add(G.box(0.1, 0.09, 0.014), 'cloth', tone(pal.top, 0.9), B(0.15, -0.03));
    P.add(G.caps(0.009, 0.05), 'gloss', 0xd9434f, B(0.13, 0.015, 0.008));
    P.add(G.box(0.095, 0.055, 0.012), 'gloss', 0xffffff, B(-0.14, 0.0, 0.004));
    P.add(G.box(0.095, 0.014, 0.014), 'gloss', C.red, B(-0.14, 0.024, 0.005));
  } else if (out === 'staff') {
    P.add(G.box(0.034, 0.2, 0.014), 'cloth', tone(pal.top, 0.82), B(0, 0.0));
    for (const dy of [0.05, -0.03]) P.add(G.sphere(0.016, 8, 6), 'gloss', 0xf3f4f6, B(0, dy, 0.012));
    for (const sx of [-1, 1]) P.limb([sx * 0.12, 0.12, 0.26], [0, -0.13, B(0, -0.13, 0.012).p[2]], 0.011, 'cloth', 0x2f6fb5);
    P.add(G.box(0.09, 0.12, 0.012), 'gloss', 0xffffff, B(0, -0.18, 0.006));
    P.add(G.box(0.09, 0.03, 0.014), 'gloss', 0x2f6fb5, B(0, -0.14, 0.008));
    P.add(G.box(0.04, 0.04, 0.014), 'skin', pal.skin, B(0, -0.2, 0.008));
  } else {
    // เสื้อยืด/ลำลอง: กระเป๋าเล็กที่อก
    P.add(G.box(0.085, 0.075, 0.012), 'cloth', tone(pal.top, 0.9), B(0.14, -0.02));
  }
  P.pop();
}

function addArm(P, pal, shoulder, hand) {
  const el = lerp3(shoulder, hand, 0.5);
  const wrist = toward(hand, el, 0.05);
  P.add(G.sphere(0.088, 12, 10), 'cloth', pal.sleeve, { p: shoulder });
  if (pal.longSleeve) {
    P.rod(shoulder, wrist, 0.085, 'cloth', pal.sleeve, 12, 0.076);
    P.rod(toward(wrist, el, 0.045), wrist, 0.082, 'cloth', tone(pal.sleeve, 0.9), 12);
  } else {
    P.rod(shoulder, el, 0.088, 'cloth', pal.sleeve, 12, 0.084);
    P.rod(toward(el, shoulder, 0.035), el, 0.09, 'cloth', tone(pal.sleeve, 0.86), 12);
    P.limb(el, wrist, 0.066, 'skin', pal.skin);
  }
  P.add(G.sphere(0.076, 12, 10), 'skin', pal.skin, { p: hand });
}

function addShoe(P, x, z, pal, y = 0) {
  P.add(G.sphere(0.105, 14, 10), 'gloss', pal.shoe, { p: [x, y + 0.045, z], s: [1, 0.62, 1.45] });
  P.add(G.sphere(0.108, 14, 8), 'cloth', C.sole, { p: [x, y + 0.01, z], s: [1, 0.2, 1.47] });
}

function addStandingLegs(P, spec, pal) {
  P.add(G.sphere(0.22, 16, 12), 'cloth', pal.pants, { p: [0, 0.31, 0], s: [1.05, 0.78, 0.88] });
  for (const sx of [-1, 1]) {
    const x = sx * 0.125;
    P.limb([x, 0.3, 0], [sx * 0.13, 0.1, 0], 0.095, 'cloth', pal.pants);
    if (spec.device === 'crutch' && sx === -1) P.limb([x, 0.27, 0.0], [x, 0.1, 0.01], 0.116, 'cloth', C.coat); // เฝือก
    addShoe(P, sx * 0.13, 0.045, pal);
  }
}

/*=======================================
  คนยืน / นั่งเก้าอี้ / รถเข็น / นอนเตียง
=======================================*/

const SCALE_OF = { child: 0.66, adult: 1, elder: 0.94 };

function makePerson(spec) {
  const pal = palette(spec);
  const P = new Parts();
  const sc = SCALE_OF[spec.ageGroup] || 1;
  P.push(mt(0, 0, 0, 0, 0, 0, sc));

  const crutch = spec.device === 'crutch';
  const cane = !crutch && spec.ageGroup === 'elder' && spec.outfit === 'casual';
  let hR = [0.4, 0.41, 0.04], hL = [-0.4, 0.41, 0.04];
  if (spec.pushing) { hR = [0.34, 0.72, 0.43]; hL = [-0.34, 0.72, 0.43]; }
  if (cane) hR = [0.43, 0.43, 0.07];
  if (crutch) { hR = [0.465, 0.42, 0.05]; hL = [-0.465, 0.42, 0.05]; }

  addStandingLegs(P, spec, pal);
  dressTorso(P, spec, pal, 0.62, 1);
  addArm(P, pal, [0.29, 0.73, 0], hR);
  addArm(P, pal, [-0.29, 0.73, 0], hL);
  addHead(P, spec, pal, mt(0, 1.12, 0));

  if (cane) {
    P.rod([0.43, 0.02, 0.07], [0.43, 0.76, 0.07], 0.022, 'cloth', 0x8a6a4a, 8);
    P.add(G.torus(0.06, 0.022, 6, 12, Math.PI), 'cloth', 0x8a6a4a, { p: [0.37, 0.76, 0.07] });
    P.add(G.cyl(0.03, 0.03, 0.04, 8), 'cloth', C.rubber, { p: [0.43, 0.02, 0.07] });
  }
  if (crutch) {
    for (const sx of [-1, 1]) {
      P.rod([sx * 0.43, 0.66, 0], [sx * 0.53, 0.03, 0.13], 0.022, 'metal', C.metal, 8);
      P.add(G.sphere(0.06, 10, 8), 'cloth', 0x30343e, { p: [sx * 0.43, 0.67, 0], s: [1.6, 0.6, 1] });
      P.rod([sx * 0.467, 0.42, -0.02], [sx * 0.467, 0.42, 0.12], 0.022, 'cloth', 0x30343e, 8);
      P.add(G.cyl(0.032, 0.032, 0.04, 8), 'cloth', C.rubber, { p: [sx * 0.53, 0.025, 0.13] });
    }
  }
  P.pop();
  P.blob(0.42 * sc * 2.2, 0.42 * sc * 2.2);
  return P.build();
}

function addChair(P) {
  P.add(G.box(0.52, 0.09, 0.5), 'gloss', C.blue, { p: [0, 0.34, 0] });
  P.add(G.box(0.46, 0.03, 0.44), 'cloth', tone(C.blue, 1.12), { p: [0, 0.395, 0.01] });
  P.add(G.box(0.52, 0.5, 0.08), 'gloss', C.blue, { p: [0, 0.62, -0.21] });
  P.add(G.box(0.44, 0.38, 0.02), 'cloth', tone(C.blue, 1.12), { p: [0, 0.62, -0.16] });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      P.rod([sx * 0.2, 0.0, sz * 0.18], [sx * 0.2, 0.3, sz * 0.18], 0.028, 'metal', C.metal, 8);
      P.add(G.cyl(0.036, 0.036, 0.02, 8), 'cloth', C.rubber, { p: [sx * 0.2, 0.01, sz * 0.18] });
    }
    P.rod([sx * 0.2, 0.14, -0.18], [sx * 0.2, 0.14, 0.18], 0.014, 'metal', C.metal, 6);
  }
  P.rod([-0.2, 0.14, 0.18], [0.2, 0.14, 0.18], 0.014, 'metal', C.metal, 6);
  P.rod([-0.2, 0.14, -0.18], [0.2, 0.14, -0.18], 0.014, 'metal', C.metal, 6);
}

function makeChairOnly() {
  const P = new Parts();
  addChair(P);
  P.blob(0.95, 0.95);
  return P.build();
}

function makeSeated(spec) {
  const pal = palette(spec);
  const P = new Parts();
  addChair(P);
  const coat = spec.outfit === 'coat';
  P.push(mt(0, 0, 0, 0, 0, 0, spec.ageGroup === 'child' ? 0.68 : 1));
  P.add(G.sphere(0.21, 16, 12), 'cloth', pal.pants, { p: [0, 0.45, 0.02], s: [1.05, 0.7, 1] });
  for (const sx of [-1, 1]) {
    const x = sx * 0.125;
    P.limb([x, 0.46, 0.02], [x, 0.46, 0.3], 0.085, 'cloth', pal.pants);
    if (coat) P.limb([x, 0.47, 0.02], [x, 0.47, 0.28], 0.093, 'cloth', C.coat);
    P.limb([x, 0.46, 0.3], [sx * 0.13, 0.12, 0.33], 0.078, 'cloth', pal.pants);
    addShoe(P, sx * 0.13, 0.4, pal);
  }
  dressTorso(P, spec, pal, 0.6, 0.94, false);
  addArm(P, pal, [0.29, 0.7, 0], [0.17, 0.6, 0.27]);
  addArm(P, pal, [-0.29, 0.7, 0], [-0.17, 0.6, 0.27]);
  addHead(P, spec, pal, mt(0, 1.06, 0));
  P.pop();
  P.blob(0.95, 0.95);
  return P.build();
}

function makeWheelchair(spec) {
  const pal = palette(spec);
  const P = new Parts();
  P.push(mt(0, 0, 0, 0, 0, 0, spec.ageGroup === 'child' ? 0.7 : 1));
  P.add(G.sphere(0.2, 16, 12), 'cloth', pal.pants, { p: [0, 0.55, 0.03], s: [1.05, 0.7, 1] });
  for (const sx of [-1, 1]) {
    const x = sx * 0.12;
    P.limb([x, 0.54, 0.03], [x, 0.54, 0.32], 0.08, 'cloth', pal.pants);
    P.limb([x, 0.54, 0.32], [sx * 0.13, 0.22, 0.36], 0.075, 'cloth', pal.pants);
    addShoe(P, sx * 0.13, 0.43, pal, 0.12);
  }
  dressTorso(P, spec, pal, 0.72, 0.91, false);
  addArm(P, pal, [0.28, 0.8, 0], [0.29, 0.7, 0.19]);
  addArm(P, pal, [-0.28, 0.8, 0], [-0.29, 0.7, 0.19]);
  addHead(P, spec, pal, mt(0, 1.14, 0));
  P.pop();

  // รถเข็น
  const up = C.dark;
  P.add(G.box(0.5, 0.07, 0.5), 'cloth', up, { p: [0, 0.42, 0] });
  P.add(G.box(0.5, 0.55, 0.06), 'cloth', up, { p: [0, 0.74, -0.23] });
  for (const sx of [-1, 1]) {
    P.rod([sx * 0.25, 0.45, -0.24], [sx * 0.25, 1.05, -0.3], 0.017, 'metal', C.metal, 8);
    P.rod([sx * 0.25, 1.05, -0.3], [sx * 0.25, 1.05, -0.43], 0.024, 'cloth', C.rubber, 8);
    P.add(G.box(0.05, 0.04, 0.4), 'cloth', up, { p: [sx * 0.275, 0.66, 0.05] });
    P.rod([sx * 0.275, 0.45, 0.22], [sx * 0.275, 0.64, 0.22], 0.014, 'metal', C.metal, 6);
    P.rod([sx * 0.275, 0.45, -0.15], [sx * 0.275, 0.64, -0.15], 0.014, 'metal', C.metal, 6);
    // ล้อใหญ่
    const wx = sx * 0.34;
    P.add(G.torus(0.3, 0.045, 8, 28), 'cloth', C.rubber, { p: [wx, 0.3, -0.02], r: [0, HALF_PI, 0] });
    P.add(G.torus(0.25, 0.012, 6, 28), 'metal', C.metal, { p: [wx, 0.3, -0.02], r: [0, HALF_PI, 0] });
    P.add(G.torus(0.22, 0.011, 6, 24), 'metal', C.metal, { p: [wx + sx * 0.05, 0.3, -0.02], r: [0, HALF_PI, 0] });
    P.add(G.cyl(0.045, 0.045, 0.08, 10), 'metal', C.metal, { p: [wx, 0.3, -0.02], r: [0, 0, HALF_PI] });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      P.rod([wx, 0.3, -0.02], [wx, 0.3 + Math.sin(a) * 0.25, -0.02 + Math.cos(a) * 0.25], 0.006, 'metal', C.metal, 4);
    }
    // ล้อหน้า + ที่พักเท้า
    P.rod([sx * 0.22, 0.43, 0.27], [sx * 0.2, 0.17, 0.44], 0.014, 'metal', C.metal, 6);
    P.add(G.cyl(0.07, 0.07, 0.045, 12), 'cloth', C.rubber, { p: [sx * 0.2, 0.07, 0.47], r: [0, 0, HALF_PI] });
    P.rod([sx * 0.2, 0.17, 0.44], [sx * 0.2, 0.09, 0.47], 0.012, 'metal', C.metal, 6);
    P.add(G.box(0.17, 0.025, 0.2), 'cloth', C.dark, { p: [sx * 0.13, 0.115, 0.46] });
  }
  P.rod([-0.34, 0.3, -0.02], [0.34, 0.3, -0.02], 0.015, 'metal', C.metal, 6);
  P.rod([-0.27, 0.4, -0.2], [-0.27, 0.4, 0.28], 0.016, 'metal', C.metal, 6);
  P.rod([0.27, 0.4, -0.2], [0.27, 0.4, 0.28], 0.016, 'metal', C.metal, 6);
  P.blob(1.15, 1.35, 0, 0.1);
  return P.build();
}

function addBed(P, { pole = false, boards = true, straps = false } = {}) {
  // ที่นอน + ผ้าปู
  P.add(G.box(0.92, 0.07, 1.96), 'metal', C.metal, { p: [0, 0.61, 0] });
  P.add(G.box(0.9, 0.14, 1.94), 'cloth', C.mattress, { p: [0, 0.72, 0] });
  P.add(G.box(0.88, 0.02, 1.92), 'cloth', C.sheet, { p: [0, 0.797, 0] });
  // หัว/ท้ายเตียง
  if (boards) {
    P.add(G.box(0.94, 0.55, 0.07), 'gloss', C.white, { p: [0, 0.98, -0.97] });
    P.add(G.box(0.8, 0.4, 0.02), 'cloth', tone(C.white, 0.93), { p: [0, 0.98, -1.01] });
    P.rod([-0.47, 1.26, -0.97], [0.47, 1.26, -0.97], 0.04, 'metal', C.metal, 10);
    P.add(G.box(0.94, 0.3, 0.07), 'gloss', C.white, { p: [0, 0.86, 0.97] });
  }
  // ราวข้าง + ขา + ล้อ
  for (const sx of [-1, 1]) {
    P.rod([sx * 0.48, 1.0, -0.55], [sx * 0.48, 1.0, 0.55], 0.018, 'metal', C.metal, 8);
    P.rod([sx * 0.48, 0.9, -0.55], [sx * 0.48, 0.9, 0.55], 0.018, 'metal', C.metal, 8);
    for (const sz of [-1, 1]) P.rod([sx * 0.48, 0.78, sz * 0.55], [sx * 0.48, 1.0, sz * 0.55], 0.018, 'metal', C.metal, 8);
    for (const sz2 of [-0.75, 0.75]) {
      P.rod([sx * 0.38, 0.1, sz2], [sx * 0.38, 0.6, sz2], 0.035, 'gloss', C.white, 8);
      P.add(G.cyl(0.08, 0.08, 0.05, 12), 'cloth', C.dark, { p: [sx * 0.38, 0.08, sz2], r: [0, 0, HALF_PI] });
      P.add(G.cyl(0.035, 0.035, 0.06, 8), 'metal', C.metal, { p: [sx * 0.38, 0.08, sz2], r: [0, 0, HALF_PI] });
    }
  }
  if (straps) for (const z of [0.3, 0.75]) P.add(G.box(0.8, 0.02, 0.06), 'cloth', 0x59616f, { p: [0, 1.04, z] });
  if (pole) {
    P.add(G.box(0.07, 0.08, 0.07), 'metal', C.metal, { p: [-0.5, 0.7, -0.4] });
    P.rod([-0.55, 0.65, -0.4], [-0.55, 1.85, -0.4], 0.022, 'metal', C.metal, 8);
    P.rod([-0.66, 1.85, -0.4], [-0.44, 1.85, -0.4], 0.016, 'metal', C.metal, 6);
    P.add(G.sphere(1, 12, 10), 'gloss', C.bag, { p: [-0.55, 1.7, -0.4], s: [0.09, 0.13, 0.04] });
    P.add(G.cyl(0.025, 0.025, 0.08, 8), 'gloss', 0xe8f6ff, { p: [-0.55, 1.52, -0.4] });
    P.limb([-0.55, 1.48, -0.4], [-0.52, 1.06, -0.3], 0.007, 'gloss', 0xe8f6ff);
    P.limb([-0.52, 1.06, -0.3], [-0.2, 1.0, 0.25], 0.007, 'gloss', 0xe8f6ff);
  }
}

function addDentalChair(P) {
  const metal = 0x9aa8b6;
  const upholstery = 0x4f9b91;
  P.add(G.cyl(0.4, 0.34, 0.13, 18), 'metal', metal, { p: [0, 0.12, 0] });
  P.add(G.cyl(0.14, 0.18, 0.58, 14), 'metal', metal, { p: [0, 0.47, 0] });
  P.add(G.box(0.7, 0.12, 0.72), 'metal', 0xb2bbc5, { p: [0, 0.78, 0.02] });
  P.add(G.box(0.86, 0.2, 0.78), 'cloth', upholstery, { p: [0, 0.96, 0.12], r: [0.04, 0, 0] });
  P.add(G.box(0.82, 1.0, 0.2), 'cloth', upholstery, { p: [0, 1.43, -0.34], r: [-0.25, 0, 0] });
  P.add(G.box(0.52, 0.3, 0.18), 'cloth', 0x5aa99f, { p: [0, 1.63, -0.72], r: [-0.25, 0, 0] });
  P.add(G.box(0.76, 0.15, 0.58), 'cloth', upholstery, { p: [0, 0.84, 0.94], r: [0.1, 0, 0] });
  for (const sx of [-1, 1]) {
    P.rod([sx * 0.43, 0.82, 0.05], [sx * 0.43, 1.0, 0.05], 0.035, 'metal', metal, 8);
    P.add(G.box(0.1, 0.08, 0.76), 'cloth', 0x3f827b, { p: [sx * 0.53, 1.05, 0.02] });
    P.rod([sx * 0.28, 0.82, 0.48], [sx * 0.28, 0.62, 0.94], 0.035, 'metal', metal, 8);
  }
  P.rod([-0.32, 0.8, -0.12], [0.32, 0.8, -0.12], 0.04, 'metal', metal, 8);
  P.add(G.box(0.16, 0.08, 0.38), 'metal', 0xb2bbc5, { p: [0.62, 0.09, 0.34] });
}

function buildDentalChair() {
  const P = new Parts();
  addDentalChair(P);
  P.blob(1.15, 1.75, 0, 0.08);
  return P.build();
}

function makeDentalPatient(spec) {
  const pal = palette(spec);
  const P = new Parts();
  const scale = SCALE_OF[spec.ageGroup] || 1;
  // ท่านอนเอนตามพนักเก้าอี้; ศีรษะอยู่ด้านหัวเก้าอี้และเท้าพาดที่พักขา
  P.push(mt(0, 0.15, 0.02, 0.12, 0, 0, scale));
  P.add(G.sphere(0.27, 18, 12), 'cloth', pal.top, { p: [0, 0.94, 0.08], s: [1, 0.76, 1.65] });
  P.add(G.sphere(0.23, 16, 12), 'cloth', pal.pants, { p: [0, 0.88, 0.62], s: [1.08, 0.76, 1.05] });
  for (const sx of [-1, 1]) {
    P.limb([sx * 0.14, 0.88, 0.72], [sx * 0.15, 0.8, 1.27], 0.09, 'cloth', pal.pants);
    P.add(G.box(0.19, 0.11, 0.27), 'cloth', pal.shoe, { p: [sx * 0.15, 0.78, 1.34] });
    P.limb([sx * 0.25, 1.01, -0.08], [sx * 0.39, 0.94, 0.38], 0.075, 'cloth', pal.sleeve);
    P.limb([sx * 0.39, 0.94, 0.38], [sx * 0.34, 0.9, 0.55], 0.055, 'skin', pal.skin);
  }
  addHead(P, spec, pal, mt(0, 1.04, -0.5, -HALF_PI + 0.12, 0, 0, 0.74));
  P.pop();
  P.blob(0.72 * scale, 1.55 * scale, 0, 0.08);
  return P.build();
}

function addLyingFigure(P, spec) {
  const pal = palette(spec);
  const s = spec.ageGroup === 'child' ? 0.7 : 1;
  P.push(mt(0, 0.8 * (1 - s), 0, 0, 0, 0, s));
  // หมอน + ตัว (ชุดผู้ป่วย) + แขนวางบนผ้าห่ม
  P.add(G.sphere(1, 16, 12), 'cloth', C.white, { p: [0, 0.85, -0.52], s: [0.34, 0.085, 0.24] });
  P.add(G.sphere(0.28, 20, 14), 'cloth', pal.top, { p: [0, 0.87, 0.12], s: [1, 0.7, 1.4] });
  for (const sx of [-1, 1]) {
    P.add(G.sphere(0.088, 12, 10), 'cloth', pal.sleeve, { p: [sx * 0.27, 0.91, -0.1] });
    P.limb([sx * 0.27, 0.91, -0.1], [sx * 0.19, 0.99, 0.22], 0.07, 'cloth', pal.sleeve);
    P.add(G.sphere(0.07, 10, 8), 'skin', pal.skin, { p: [sx * 0.18, 0.99, 0.27] });
  }
  addHead(P, spec, pal, mt(0, 1.0, -0.46, -HALF_PI, 0, 0, 0.74));
  // ผ้าห่ม: โคลนนูน + ขอบพับสีอ่อน + ปลายเท้า
  P.add(G.sphere(1, 24, 16), 'cloth', C.blanket, { p: [0, 0.82, 0.57], s: [0.42, 0.23, 0.56] });
  P.add(G.sphere(1, 20, 10), 'cloth', 0xeaf3fc, { p: [0, 0.99, 0.045], s: [0.37, 0.07, 0.05] });
  for (const sx of [-1, 1]) P.add(G.sphere(1, 12, 10), 'cloth', C.blanket, { p: [sx * 0.14, 0.9, 1.0], s: [0.11, 0.1, 0.16] });
  P.pop();
}

function makeBedLike(spec, stretcher) {
  const P = new Parts();
  addLyingFigure(P, spec);
  addBed(P, stretcher ? { pole: true, straps: true } : { pole: false });
  P.blob(1.25, 2.4);
  return P.build();
}

/*=======================================
  ของประกอบฉาก
=======================================*/

function addMonitor(P, x, y, z, w = 0.62) {
  const h = w * 0.64;
  P.add(G.box(w, h, 0.05), 'gloss', C.dark, { p: [x, y + h / 2, z] });
  const sz = z + 0.027;
  P.add(G.box(w - 0.08, h - 0.08, 0.01), 'screen', C.screen, { p: [x, y + h / 2, sz] });
  P.add(G.box(w - 0.08, 0.05, 0.012), 'screen', 0x4f86c6, { p: [x, y + h - 0.065, sz + 0.003] });
  for (let i = 0; i < 3; i++) P.add(G.box((w - 0.18) * (1 - i * 0.18), 0.018, 0.012), 'screen', 0x9db8d6, { p: [x - (i * 0.18 * (w - 0.18)) / 2, y + h * 0.55 - i * 0.055, sz + 0.003] });
  P.add(G.box(0.05, 0.05, 0.014), 'screen', C.red, { p: [x + w / 2 - 0.1, y + h - 0.065, sz + 0.006] });
  P.rod([x, y - 0.14, z], [x, y + 0.02, z], 0.025, 'metal', C.metal, 8);
  P.add(G.cyl(0.12, 0.13, 0.02, 14), 'metal', C.metal, { p: [x, y - 0.14, z] });
}

function buildCounter() {
  const P = new Parts();
  P.add(G.box(6, 1.05, 1.1), 'cloth', C.white, { p: [0, 0.52, 0] });
  P.add(G.box(5.9, 0.12, 1.0), 'cloth', C.dark, { p: [0, 0.06, 0.02] });
  P.add(G.box(5.6, 0.62, 0.03), 'cloth', 0xdbe9f8, { p: [0, 0.58, 0.55] });
  P.add(G.box(6.3, 0.16, 1.3), 'gloss', C.blue, { p: [0, 1.1, 0] });
  P.add(G.box(6.3, 0.03, 1.3), 'gloss', tone(C.blue, 1.15), { p: [0, 1.19, 0] });
  // กากบาทแดงบนวงกลมขาว
  P.add(G.cyl(0.38, 0.38, 0.02, 24), 'gloss', C.white, { p: [0, 0.62, 0.575], r: [HALF_PI, 0, 0] });
  P.add(G.box(0.416, 0.16, 0.02), 'gloss', C.red, { p: [0, 0.62, 0.59] });
  P.add(G.box(0.16, 0.416, 0.02), 'gloss', C.red, { p: [0, 0.62, 0.59] });
  // ของบนเคาน์เตอร์
  addMonitor(P, -1.6, 1.34, -0.2, 0.7);
  addMonitor(P, 1.6, 1.34, -0.2, 0.7);
  P.add(G.box(0.5, 0.02, 0.17), 'gloss', C.dark, { p: [-1.6, 1.215, 0.2] });
  P.add(G.box(0.5, 0.02, 0.17), 'gloss', C.dark, { p: [1.6, 1.215, 0.2] });
  for (let i = 0; i < 4; i++) P.add(G.box(0.34, 0.012, 0.24), 'cloth', i % 2 ? 0xffffff : 0xf0f3f8, { p: [0.2 + i * 0.01, 1.215 + i * 0.012, 0.15] });
  P.add(G.cyl(0.07, 0.06, 0.14, 12), 'gloss', 0x4f86c6, { p: [-0.6, 1.275, 0.2] });
  P.add(G.cyl(0.14, 0.16, 0.05, 16), 'metal', C.metal, { p: [-0.1, 1.22, 0.3] });
  P.add(G.sphere(0.1, 14, 8, 0, TAU, 0, HALF_PI), 'metal', C.metal, { p: [-0.1, 1.245, 0.3] });
  return P.build();
}

function buildDesk() {
  const P = new Parts();
  P.add(G.box(2.1, 0.1, 1), 'cloth', C.wood, { p: [0, 0.82, 0] });
  P.add(G.box(2.14, 0.02, 1.04), 'cloth', tone(C.wood, 0.88), { p: [0, 0.76, 0] });
  P.add(G.box(0.1, 0.8, 0.9), 'cloth', C.woodDark, { p: [-0.9, 0.4, 0] });
  P.add(G.box(1.8, 0.4, 0.04), 'cloth', C.woodDark, { p: [0, 0.55, -0.42] });
  // ตู้ลิ้นชัก
  P.add(G.box(0.55, 0.66, 0.86), 'cloth', C.wood, { p: [0.62, 0.43, 0] });
  for (const y of [0.22, 0.43, 0.64]) {
    P.add(G.box(0.5, 0.17, 0.014), 'cloth', tone(C.wood, 0.9), { p: [0.62, y, 0.44] });
    P.add(G.box(0.14, 0.02, 0.02), 'metal', C.metal, { p: [0.62, y + 0.04, 0.455] });
  }
  addMonitor(P, 0, 1.0, -0.28, 0.62);
  // คีย์บอร์ด + เมาส์ + แก้ว + เอกสาร
  P.add(G.box(0.42, 0.02, 0.14), 'gloss', 0x3a404c, { p: [0, 0.88, 0.08] });
  for (let i = 0; i < 3; i++) P.add(G.box(0.38, 0.006, 0.026), 'gloss', 0x5b6372, { p: [0, 0.893, 0.04 + i * 0.04] });
  P.add(G.sphere(1, 10, 8), 'gloss', 0x3a404c, { p: [0.34, 0.885, 0.1], s: [0.03, 0.015, 0.045] });
  P.add(G.cyl(0.05, 0.045, 0.1, 12), 'gloss', C.white, { p: [-0.75, 0.92, 0.1] });
  for (let i = 0; i < 3; i++) P.add(G.box(0.26, 0.012, 0.34), 'cloth', i % 2 ? 0xffffff : 0xf0f3f8, { p: [-0.55 + i * 0.012, 0.876 + i * 0.012, -0.05] });
  return P.build();
}

function buildSign() {
  const P = new Parts();
  P.add(G.cyl(0.22, 0.24, 0.05, 20), 'metal', C.metal, { p: [0, 0.025, 0] });
  P.rod([0, 0.04, 0], [0, 2.1, 0], 0.04, 'metal', C.metal, 10);
  P.add(G.box(1.58, 0.63, 0.06), 'gloss', C.white, { p: [0, 2.1, -0.01] });
  P.add(G.box(1.5, 0.55, 0.08), 'gloss', C.blue, { p: [0, 2.1, 0] });
  // ลูกศร + บรรทัดข้อความ
  P.add(G.box(0.34, 0.1, 0.025), 'gloss', C.white, { p: [-0.5, 2.1, 0.05] });
  P.add(G.cone(0.14, 0.22, 3), 'gloss', C.white, { p: [-0.26, 2.1, 0.05], r: [0, 0, -HALF_PI], s: [1, 1, 0.18] });
  for (let i = 0; i < 3; i++) P.add(G.box(0.55 - i * 0.07, 0.05, 0.025), 'gloss', C.white, { p: [0.2 - i * 0.035, 2.2 - i * 0.1, 0.05] });
  P.blob(0.9, 0.9);
  return P.build();
}

function buildIvStand() {
  const P = new Parts();
  P.add(G.cyl(0.05, 0.06, 0.06, 10), 'metal', C.metal, { p: [0, 0.1, 0] });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU, x = Math.sin(a) * 0.26, z = Math.cos(a) * 0.26;
    P.rod([0, 0.1, 0], [x, 0.06, z], 0.018, 'metal', C.metal, 6);
    P.add(G.cyl(0.04, 0.04, 0.04, 8), 'cloth', C.rubber, { p: [x, 0.04, z], r: [HALF_PI, 0, -a] });
  }
  P.rod([0, 0.1, 0], [0, 1.55, 0], 0.025, 'metal', C.metal, 8);
  P.rod([-0.14, 1.55, 0], [0.14, 1.55, 0], 0.016, 'metal', C.metal, 6);
  P.add(G.sphere(1, 12, 10), 'gloss', C.bag, { p: [0, 1.4, 0], s: [0.085, 0.13, 0.04] });
  P.add(G.cyl(0.025, 0.025, 0.08, 8), 'gloss', 0xe8f6ff, { p: [0, 1.22, 0] });
  P.limb([0, 1.18, 0], [0.18, 0.9, 0.06], 0.007, 'gloss', 0xe8f6ff);
  P.blob(0.8, 0.8);
  return P.build();
}

export function buildProp(name) {
  const make = { counter: buildCounter, desk: buildDesk, sign: buildSign, ivstand: buildIvStand, 'dental-chair': buildDentalChair }[name];
  return make ? cached(`prop|${name}`, make) : new THREE.Group();
}

/*=======================================
  ตัวสร้าง avatar ตามสเปกจาก backend
  { gender, ageGroup, device, hair, shirt, skin }  (+ ตัวเลือกเสริม: pants, hairStyle, glasses)
  hairStyle: short | long | bun | ponytail | pigtails | sides | bald
=======================================*/

const DEVICES = ['walk', 'wheelchair', 'stretcher', 'bed', 'dental', 'crutch', 'staff', 'seated', 'doctor', 'nurse', 'computer'];
const OUTFIT = { doctor: 'coat', computer: 'coat', nurse: 'scrubs', staff: 'staff' };

export function buildAvatar(spec) {
  const s = spec || {};
  if (s.device === 'chair') return cached('chair', makeChairOnly);

  const norm = {
    gender: s.gender === 'm' || s.gender === 'f' ? s.gender : 'f',
    ageGroup: ['child', 'adult', 'elder'].includes(s.ageGroup) ? s.ageGroup : 'adult',
    device: DEVICES.includes(s.device) ? s.device : 'walk',
    hair: s.hair || 'black',
    shirt: s.shirt || 'blue',
    skin: s.skin || 'light',
    pants: s.pants,
    shoeColor: s.shoeColor,
    hairStyle: s.hairStyle,
    glasses: s.glasses,
    gownColor: s.gownColor,
    pregnant: s.pregnant === true,
    pushing: s.pushing === true,
    medicalCapColor: s.medicalCapColor,
    surgicalMask: s.surgicalMask === true,
    maskColor: s.maskColor
  };
  if (norm.device === 'nurse') { norm.gender = 'f'; norm.shirt = 'teal'; }
  if (norm.device === 'doctor') norm.shirt = 'blue';
  norm.outfit = s.role === 'nurse' ? 'scrubs' : (s.role === 'doctor' ? 'coat' : (s.role === 'staff' ? 'staff' : (OUTFIT[norm.device] || 'casual')));

  return cached(JSON.stringify(norm), () => {
    switch (norm.device) {
      case 'wheelchair': return makeWheelchair(norm);
      case 'stretcher': return makeBedLike(norm, true);
      case 'bed': return makeBedLike(norm, false);
      case 'dental': return makeDentalPatient(norm);
      case 'seated': return makeSeated(norm);
      case 'computer': return makeComputerStation(norm);
      default: return makePerson(norm); // walk / crutch / staff / doctor / nurse
    }
  });
}

function makeComputerStation(spec) {
  // โต๊ะคอม + แพทย์นั่งหันเข้าจอ
  const g = new THREE.Group();
  g.add(buildDesk());
  const sitter = makeSeated(spec);
  sitter.position.set(0, 0, 1.0);
  sitter.rotation.y = Math.PI;
  g.add(sitter);
  return g;
}
