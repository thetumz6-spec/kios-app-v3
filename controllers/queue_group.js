/**
 * queue_group.js — ระบบคิวรวมคลินิก (Shared Queue Group)
 *
 * รองรับ 2 โหมดต่อกลุ่ม (ตั้งค่าได้ในตาราง kios_queue_group ผ่านหน้า /admin):
 *   1. queue_mode = 'q4u'   : ส่ง group_code (เช่น O7) แทน cln ตอนเรียก Q4U /queue/register
 *                             เพื่อให้ Q4U รันคิวร่วมกัน ส่วน ovst และบัตรคิวยังใช้ cln/clnname จริง
 *   2. queue_mode = 'local' : รันเลขคิวรายวันเองแบบ atomic (FOR UPDATE) ใน kios_queue_running
 *                             รูปแบบ {queue_prefix}{running เติม 0 ตาม pad_length} เช่น A001, A002
 *                             แล้วบันทึกลง hi.visitqueueid และ hi.visitpriorities
 *
 * Safe fallback: หากยังไม่ได้รัน sql/kios_queue_group.sql ระบบจะคืนค่าว่าง ({}) ไม่กระทบการทำงานเดิม
 */
const { db_ } = require('./db_config');

async function getActiveQueueGroupMap() {
  try {
    const [rows] = await db_.promise().query(
      `SELECT cln, cln_name, group_code, group_name, queue_mode, queue_prefix, pad_length
       FROM kios_queue_group
       WHERE active = 1`
    );
    const map = {};
    for (const r of rows) {
      const key = String(r.cln || '').trim();
      if (!key) continue;
      map[key] = {
        cln: key,
        cln_name: r.cln_name || '',
        group_code: String(r.group_code || '').trim(),
        group_name: r.group_name || '',
        queue_mode: String(r.queue_mode || 'q4u').trim().toLowerCase(),
        queue_prefix: String(r.queue_prefix || 'A').trim(),
        pad_length: Math.max(1, Number(r.pad_length) || 3),
      };
    }
    return map;
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) {
      return {};
    }
    console.error('getActiveQueueGroupMap error:', err.message);
    return {};
  }
}

async function createSharedQueue(body = {}) {
  const vn = String(body.vn || '').trim();
  const cln = String(body.cln || body.clinicCode || '').trim();
  const priority = String(body.priorityId || '1').trim();

  if (!vn || !cln) {
    return { ok: 0, error: 'ข้อมูลไม่ครบ (vn / cln)' };
  }

  const conn = await db_.promise().getConnection();
  try {
    // 1. ตรวจสอบกลุ่มคิวรวมของคลินิกนี้
    const [grpRows] = await conn.query(
      `SELECT group_code, group_name, queue_mode, queue_prefix, pad_length
       FROM kios_queue_group
       WHERE cln = ? AND active = 1
       LIMIT 1`,
      [cln]
    );
    if (grpRows.length === 0) {
      return { ok: 0, error: `ไม่พบกลุ่มคิวรวมที่เปิดใช้งานสำหรับคลินิก ${cln}` };
    }

    const grp = grpRows[0];
    const groupCode = String(grp.group_code || '').trim();
    const prefix = String(grp.queue_prefix || 'A').trim();
    const padLength = Math.max(1, Number(grp.pad_length) || 3);

    // 2. กันการออกคิวซ้ำสำหรับ VN เดิม (idempotent)
    const [existingRows] = await conn.query(
      `SELECT queue_id, queue_number
       FROM hi.visitqueueid
       WHERE vn = ?
       LIMIT 1`,
      [vn]
    );
    if (existingRows.length > 0 && existingRows[0].queue_number) {
      return {
        ok: 1,
        reused: true,
        vn,
        queueId: existingRows[0].queue_id,
        strQueueNumber: String(existingRows[0].queue_number),
        group_code: groupCode,
        group_name: grp.group_name || '',
      };
    }

    // 3. รันเลขคิวรายวันแบบ atomic (FOR UPDATE กันหลายตู้กดพร้อมกัน)
    await conn.beginTransaction();
    let running = 1;
    let strQueueNumber = '';
    try {
      const [runRows] = await conn.query(
        `SELECT last_no
         FROM kios_queue_running
         WHERE queue_date = CURDATE() AND group_code = ?
         FOR UPDATE`,
        [groupCode]
      );
      if (runRows.length === 0) {
        running = 1;
        await conn.query(
          `INSERT INTO kios_queue_running (queue_date, group_code, last_no)
           VALUES (CURDATE(), ?, 1)`,
          [groupCode]
        );
      } else {
        running = Number(runRows[0].last_no) + 1;
        await conn.query(
          `UPDATE kios_queue_running
           SET last_no = ?
           WHERE queue_date = CURDATE() AND group_code = ?`,
          [running, groupCode]
        );
      }

      strQueueNumber = `${prefix}${String(running).padStart(padLength, '0')}`;

      // 4. บันทึกลง hi.visitqueueid และ hi.visitpriorities (โครงสร้างเดียวกับ q4u_save.js)
      await conn.query(
        `INSERT INTO hi.visitqueueid (vn, queue_id, queue_number) VALUES (?, ?, ?)`,
        [vn, running, strQueueNumber]
      );
      try {
        await conn.query(
          `INSERT INTO hi.visitpriorities (vn, priority) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE priority = VALUES(priority)`,
          [vn, priority]
        );
      } catch (priErr) {
        // เหมือน q4u_save.js: ไม่ให้การ insert visitpriorities ที่ซ้ำทำให้การออกคิวล้มเหลว
        console.warn('shared_queue visitpriorities warning:', priErr.message);
      }

      await conn.commit();
    } catch (txErr) {
      await conn.rollback();
      throw txErr;
    }

    return {
      ok: 1,
      vn,
      queueId: running,
      strQueueNumber,
      queueRunning: running,
      group_code: groupCode,
      group_name: grp.group_name || '',
    };
  } catch (err) {
    console.error('createSharedQueue error:', err.message);
    return { ok: 0, error: err.message };
  } finally {
    conn.release();
  }
}

module.exports = {
  getActiveQueueGroupMap,
  createSharedQueue,
};
