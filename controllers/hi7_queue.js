/**
 * hi7_queue.js — สร้างคิวโหมด hi7 (สลับกับ Q4U ได้จาก setting queue_system_mode)
 *
 * Logic อ้างอิงจากระบบหลัก (Create_Hi7Q):
 *   hi7_queue_service (หา service จาก clinic_codes)
 *   → q4u_priorities (priority_prefix ของประเภทคิว)
 *   → hi7_queue_running (รันเลขคิวรายวัน, UNIQUE queue_date+queue_type_id+service_id)
 *   → hi7_queue (บันทึกคิว)
 *   → visitqueueid / visitpriorities (เหมือน q4u_save เพื่อให้ระบบอื่นดึงคิวต่อ VN ได้)
 *
 * queue_no ตามรูปแบบระบบหลัก: {service_prefix}-{priority_prefix}-{running}
 */
const { db_ } = require('./db_config');
const settings = require('./settings');

async function hi7QueueCreate(body) {
  const vn = body.vn;
  const hn = body.hn || null;
  const cln = body.cln || body.clinicCode;
  const queueType = Number(settings.get('hi7_queue_type_default')) || 1;

  if (!vn || !cln) {
    return { ok: 0, error: 'ข้อมูลไม่ครบ (vn / cln)' };
  }

  const conn = await db_.promise().getConnection();
  try {
    // 1. หา service จาก hi7_queue_service (clinic_codes เก็บเป็น comma-separated)
    const [svcRows] = await conn.query(
      `SELECT service_id, service_prefix
       FROM hi7_queue_service
       WHERE active = 'Y' AND FIND_IN_SET(?, clinic_codes) > 0
       LIMIT 1`,
      [cln]
    );
    if (svcRows.length === 0) {
      return { ok: 0, error: `ไม่พบ service ของคลินิก ${cln} ใน hi7_queue_service` };
    }
    const serviceId = svcRows[0].service_id;
    const servicePrefix = svcRows[0].service_prefix;

    // 2. prefix ของประเภทคิวจาก q4u_priorities (เหมือนระบบหลัก)
    const [priRows] = await conn.query(
      `SELECT priority_prefix FROM q4u_priorities WHERE priority_id = ?`,
      [queueType]
    );
    if (priRows.length === 0) {
      return { ok: 0, error: `ไม่พบ priority_prefix ของ priority_id ${queueType}` };
    }
    const typePrefix = priRows[0].priority_prefix;

    // 3. รันเลขคิวรายวัน (transaction + FOR UPDATE กันหลายตู้กดพร้อมกัน)
    await conn.beginTransaction();
    let running;
    try {
      const [runRows] = await conn.query(
        `SELECT last_no FROM hi7_queue_running
         WHERE queue_date = CURDATE() AND queue_type_id = ? AND service_id = ?
         FOR UPDATE`,
        [queueType, serviceId]
      );
      if (runRows.length === 0) {
        running = 1;
        await conn.query(
          `INSERT INTO hi7_queue_running (queue_date, queue_type_id, last_no, service_id)
           VALUES (CURDATE(), ?, 1, ?)`,
          [queueType, serviceId]
        );
      } else {
        running = Number(runRows[0].last_no) + 1;
        await conn.query(
          `UPDATE hi7_queue_running SET last_no = ?
           WHERE queue_date = CURDATE() AND queue_type_id = ? AND service_id = ?`,
          [running, queueType, serviceId]
        );
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }

    // 4. เลขคิวรูปแบบระบบหลัก
    const queueNo = `${servicePrefix}-${typePrefix}-${running}`;

    // 5. บันทึกคิว (queue_status_id 1 = รอเรียกซักประวัติ)
    const [insResult] = await conn.query(
      `INSERT INTO hi7_queue
        (vn, hn, queue_no, queue_number, queue_type_id, queue_status_id, queue_date, create_datetime, service_id)
       VALUES (?, ?, ?, ?, ?, 1, CURDATE(), NOW(), ?)`,
      [vn, hn, queueNo, running, queueType, serviceId]
    );

    // 6. บันทึกลง visit เหมือน q4u_save (queue_id ใช้ queue_id ของ hi7_queue)
    await conn.query(
      `INSERT INTO visitqueueid (vn, queue_id, queue_number) VALUES (?, ?, ?)`,
      [vn, insResult.insertId, queueNo]
    );
    await conn.query(
      `INSERT INTO visitpriorities (vn, priority) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE priority = VALUES(priority)`,
      [vn, String(queueType)]
    );

    return {
      ok: 1,
      queue_no: queueNo,
      queue_number: running,
      queue_type_id: queueType,
      service_id: serviceId,
      service_prefix: servicePrefix,
      hi7_queue_id: insResult.insertId,
    };
  } catch (error) {
    console.error('hi7_queue_create error:', error.message);
    return { ok: 0, error: error.message };
  } finally {
    conn.release();
  }
}

module.exports = { hi7QueueCreate };
