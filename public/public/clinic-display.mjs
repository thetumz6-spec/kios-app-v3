const SPECIALTIES = [
  {
    category: 'emergency-room',
    pattern: /\bemergency(?:\s+room)?\b|\bER\b|ห้องฉุกเฉิน/iu,
    displayName: 'ห้องฉุกเฉิน (ER)',
    roleLabel: 'แพทย์',
    sceneType: 'doctor',
    shirt: 'blue'
  },
  {
    category: 'pathology',
    pattern: /ชันสูตร|พยาธิวิทยา|pathology/iu,
    displayName: 'ห้องแลป',
    roleLabel: 'ห้องแลป',
    sceneType: 'specialist',
    shirt: 'gray'
  },
  {
    category: 'physiotherapy',
    pattern: /กายภาพ|physical\s*therapy|physiotherapy/iu,
    displayName: 'คลินิกกายภาพ',
    roleLabel: 'คลินิกกายภาพ',
    sceneType: 'specialist',
    shirt: 'green'
  },
  {
    category: 'radiology',
    pattern: /x[\s-]?ray|เอ็กซเรย์|เอ็กซ์เรย์|รังสี|radiology/iu,
    displayName: 'แผนกรังสี',
    roleLabel: 'จนท.รังสี',
    sceneType: 'specialist',
    shirt: 'purple'
  },
  {
    category: 'thai-medicine',
    pattern: /แผนไทย|traditional\s+thai/iu,
    displayName: 'คลินิกแผนไทย',
    roleLabel: 'จนท.แผนไทย',
    sceneType: 'specialist',
    shirt: 'orange'
  },
  {
    category: 'general-medicine',
    pattern: /เวชปฏิบัติทั่วไป|ตรวจโรคทั่วไป|general\s*(practice|medicine)|general\s*opd/iu,
    displayName: 'ตรวจโรคทั่วไป',
    roleLabel: 'แพทย์',
    sceneType: 'doctor',
    shirt: 'blue'
  },
  {
    category: 'dental',
    pattern: /ทันต|dental/iu,
    displayName: 'คลินิกทันตกรรม',
    roleLabel: 'ทันตแพทย์',
    sceneType: 'dentist',
    shirt: 'blue'
  }
];

function clinicText(clinic) {
  return `${String(clinic?.name || '')} ${String(clinic?.cln || '')}`.trim();
}

export function clinicProfile(clinic = {}) {
  const name = String(clinic.name || clinic.cln || '');
  const searchable = clinicText(clinic);
  const specialty = SPECIALTIES.find((item) => item.pattern.test(searchable));
  if (specialty) {
    return {
      category: specialty.category,
      displayName: specialty.displayName || name,
      roleLabel: specialty.roleLabel,
      sceneType: specialty.sceneType,
      shirt: specialty.shirt,
      searchAliases: specialty.category === 'dental' ? ['ทำฟัน'] : []
    };
  }
  return { category: 'clinic', displayName: name, roleLabel: 'แพทย์', sceneType: 'doctor', shirt: 'blue', searchAliases: [] };
}

export function clinicArrivalCount(clinic = {}) {
  const count = Number(clinic?.queue?.arrivals_today);
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

export function serviceProgressLabel(finished, total) {
  if (finished === null || finished === undefined || total === null || total === undefined) return '–';
  const finishedCount = Number(finished);
  const totalCount = Number(total);
  if (!Number.isFinite(finishedCount) || !Number.isFinite(totalCount)) return '–';
  return `${Math.max(0, Math.floor(finishedCount))} / ${Math.max(0, Math.floor(totalCount))}`;
}

export function sortClinics(items = []) {
  return [...items].sort((a, b) => {
    const aPathology = clinicProfile(a).category === 'pathology';
    const bPathology = clinicProfile(b).category === 'pathology';
    if (aPathology !== bPathology) return aPathology ? 1 : -1;
    const byArrival = clinicArrivalCount(b) - clinicArrivalCount(a);
    if (byArrival) return byArrival;
    return String(a.name || a.cln).localeCompare(String(b.name || b.cln), 'th');
  });
}

export function topClinicsByArrivals(items = [], limit = 10) {
  const parsedLimit = Number(limit);
  const max = Number.isFinite(parsedLimit) ? Math.max(0, Math.floor(parsedLimit)) : 10;
  return [...items]
    .sort((a, b) => {
      const byArrivals = clinicArrivalCount(b) - clinicArrivalCount(a);
      if (byArrivals) return byArrivals;
      const byWaiting = (Number(b.queue?.waiting_total) || 0) - (Number(a.queue?.waiting_total) || 0);
      if (byWaiting) return byWaiting;
      return String(a.name || a.cln).localeCompare(String(b.name || b.cln), 'th');
    })
    .slice(0, max);
}

export function queueWaitingCount(queue) {
  const count = Number(queue?.waiting_total);
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

export function zeroQueueCardTone(isOpen, waitingTotal) {
  const count = Number(waitingTotal);
  if (!isOpen || !Number.isFinite(count) || count !== 0) return null;
  return { accent: '#16a34a', deep: '#15803d', surface: '#ecfdf5' };
}

const DENTAL_ROOM_SPACING = 4.9;
const DENTAL_HALL_SPACING = 1.75;
const DENTAL_ROOM_HALF_W = 2;      // ครึ่งความกว้างห้อง (ผนังข้าง)
const DENTAL_ROOM_MIN_Z = -6.4;    // ขอบหลังห้อง (แนว local ก่อนหมุน)

function dentalRoomWorldPoint(room, localX, localZ) {
  const c = Math.cos(room.rotationY), s = Math.sin(room.rotationY);
  return {
    x: room.x + localX * c + localZ * s,
    z: room.z - localX * s + localZ * c
  };
}

// ผังภายในทันตกรรม: >3 ห้อง = รูปตัว U (แถวหลัง + แนวซ้าย/ขวาหันเข้าหากลาง)
// ล้อม "โถงรอ" ผู้รับบริการไว้กลางห้อง — แทนแถวเรียงยาวเดิมที่ล้นจอ
// rooms[] ระบุตำแหน่ง/การหมุนของแต่ละห้อง พร้อมจุด entrance/seat สำหรับเส้นทางเดินจำลอง
export function dentalSceneLayout(dentistCount = 0, patientCount = 0) {
  const countOf = (value) => {
    const count = Number(value);
    return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  };
  const dentists = countOf(dentistCount);
  const patients = countOf(patientCount);

  const useUShape = dentists > 3;
  const backCount = useUShape ? Math.ceil(dentists / 2) : dentists;
  const leftCount = useUShape ? Math.ceil((dentists - backCount) / 2) : 0;
  const rightCount = useUShape ? dentists - backCount - leftCount : 0;

  // แถวหลัง: โหมด U ถ้าห้องน้อยให้กระจายขั้นต่ำ 10.6 หน่วย เพื่อให้โถงกลางกว้างพอสำหรับ 4 แถวคนรอ
  // (คลินิกเล็ก ≤3 ห้อง คงแถวกระชับแบบเดิม)
  const backSpan = backCount > 1
    ? Math.max((backCount - 1) * DENTAL_ROOM_SPACING, useUShape ? 10.6 : 0)
    : 0;
  const backHalf = backSpan / 2 + DENTAL_ROOM_HALF_W; // ขอบนอกแถวหลังจากกึ่งกลาง

  const rooms = [];
  let index = 0;
  for (let i = 0; i < backCount; i++, index++) {
    const x = backCount > 1 ? -backSpan / 2 + (i * backSpan) / (backCount - 1) : 0;
    const room = { side: 'back', x, z: 0, rotationY: 0, entrance: { x, z: -3.2 } };
    room.bedside = dentalRoomWorldPoint(room, 1.15, -4.85);
    room.seat = room.bedside;
    rooms.push(room);
  }
  // ห้องแนวข้าง: วางต่อจากขอบแถวหลัง หันหน้าเข้าโถงกลาง (หมุน ±90°)
  const sideZ = (j) => -0.6 + j * DENTAL_ROOM_SPACING;
  const leftX = 5.9 - backHalf;   // ให้ผนังหลังห้องชิดขอบซ้ายของพื้น
  const rightX = backHalf - 5.9;
  for (let j = 0; j < leftCount; j++, index++) {
    const z = sideZ(j);
    const room = { side: 'left', x: leftX, z, rotationY: Math.PI / 2, entrance: { x: 3.2 - backHalf, z } };
    room.bedside = dentalRoomWorldPoint(room, 1.15, -4.85);
    room.seat = room.bedside;
    rooms.push(room);
  }
  for (let j = 0; j < rightCount; j++, index++) {
    const z = sideZ(j);
    const room = { side: 'right', x: rightX, z, rotationY: -Math.PI / 2, entrance: { x: backHalf - 3.2, z } };
    room.bedside = dentalRoomWorldPoint(room, 1.15, -4.85);
    room.seat = room.bedside;
    rooms.push(room);
  }

  const sideCount = Math.max(leftCount, rightCount);
  const sideMaxZ = sideCount ? -0.6 + (sideCount - 1) * DENTAL_ROOM_SPACING + 2 : 4;
  // โถงกลาง: กว้างตามช่องว่างระหว่างห้องแนวข้าง (ไม่มีห้องข้าง = จำกัดด้วยความกว้างพื้น)
  const floorHalf = Math.max(16.7, backHalf * 2 + 2) / 2;
  const freeHalfSpan = sideCount ? Math.max(backHalf - 3.2, 3.6) : floorHalf - 1;
  const hallColumns = Math.max(4, Math.min(12, Math.floor((freeHalfSpan * 2 - 1.4) / DENTAL_HALL_SPACING)));
  const hallRows = Math.ceil(patients / hallColumns) || 0;
  const hallStartZ = 1.6;
  const hallMaxZ = patients ? hallStartZ + (hallRows - 1) * DENTAL_HALL_SPACING + 1 : 4;
  const maxZ = Math.max(sideMaxZ, hallMaxZ);

  return {
    dentistCount: dentists,
    patientCount: patients,
    rooms,
    roomStartX: -(backSpan / 2), // เข้ากันได้กับโค้ดเดิม (แถวหลัง)
    roomSpacing: DENTAL_ROOM_SPACING,
    width: floorHalf * 2,
    depth: Math.max(14.7, maxZ - DENTAL_ROOM_MIN_Z + 1.2),
    centerZ: (DENTAL_ROOM_MIN_Z + maxZ) / 2,
    hallColumns,
    hallColumnSpacing: DENTAL_HALL_SPACING,
    hallRows,
    hallStartZ,
    hallRowSpacing: DENTAL_HALL_SPACING
  };
}

export function filterClinics(items = [], query = '') {
  const needle = String(query || '').trim().toLocaleLowerCase('th');
  if (!needle) return [...items];
  return items.filter((clinic) => {
    const profile = clinicProfile(clinic);
    const aliases = (profile.searchAliases || []).join(' ');
    return `${clinicText(clinic)} ${profile.displayName} ${aliases}`.toLocaleLowerCase('th').includes(needle);
  });
}
