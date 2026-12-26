'use strict';

const { db_ } = require('./db_config');
const {
  isTableMissingError,
  loadPatternFull,
  simulatePattern,
  seedZ6100Pattern,
} = require('./auto_visit_engine');

function registerAutoVisitAdminRoutes(app, { authMiddleware, requireAdmin, requireHcodeConfirm }) {
  const pool = db_.promise();

  // ---------------- Lookup master data (cln, pttype, lab, icd10) ----------------
  app.get('/admin/api/auto_patterns/lookup', { preHandler: authMiddleware }, async (req, reply) => {
    const type = String((req.query && req.query.type) || '').trim().toLowerCase();
    const q = String((req.query && req.query.q) || '').trim();
    const like = `%${q}%`;

    try {
      if (type === 'cln') {
        const [rows] = await pool.query(
          `SELECT cln AS code, namecln AS name, dspname FROM hi.cln
           WHERE (? = '' OR cln LIKE ? OR namecln LIKE ? OR dspname LIKE ?)
           ORDER BY cln ASC LIMIT 200`,
          [q, like, like, like]
        );
        return { rows };
      }
      if (type === 'pttype') {
        const [rows] = await pool.query(
          `SELECT pttype AS code, namepttype AS name, stdcode, inscl FROM hi.pttype
           WHERE (? = '' OR pttype LIKE ? OR namepttype LIKE ?)
           ORDER BY pttype ASC LIMIT 200`,
          [q, like, like]
        );
        return { rows };
      }
      if (type === 'lab') {
        const [rows] = await pool.query(
          `SELECT labcode AS code, labname AS name, pricelab, pricelabcgd, labgroup, cgd
           FROM hi.lab
           WHERE (? = '' OR labcode LIKE ? OR labname LIKE ?)
           ORDER BY labcode ASC LIMIT 100`,
          [q, like, like]
        );
        return { rows };
      }
      if (type === 'icd10') {
        const [rows] = await pool.query(
          `SELECT icd10 AS code, icd10name AS name
           FROM hi.icd101
           WHERE (? = '' OR icd10 LIKE ? OR icd10name LIKE ?)
           ORDER BY icd10 ASC LIMIT 60`,
          [q, like, like]
        );
        return { rows };
      }
      return reply.status(400).send({ error: 'type ต้องเป็น cln, pttype, lab หรือ icd10' });
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // ---------------- List all patterns ----------------
  app.get('/admin/api/auto_patterns', { preHandler: authMiddleware }, async (req, reply) => {
    try {
      const [rows] = await pool.query(`
        SELECT p.*,
               c.namecln AS cln_name,
               pt.namepttype AS override_pttype_name,
               (SELECT COUNT(*) FROM kios_auto_visit_rules r WHERE r.pattern_id = p.id AND r.active >= 0) AS rule_count,
               (SELECT COUNT(*) FROM kios_auto_visit_logs l WHERE l.pattern_id = p.id AND DATE(l.created_at) = CURDATE()) AS today_count
        FROM kios_auto_visit_patterns p
        LEFT JOIN hi.cln c ON c.cln = p.cln
        LEFT JOIN hi.pttype pt ON pt.pttype = p.override_pttype
        WHERE p.active >= 0
        ORDER BY p.cln ASC, p.id ASC
      `);
      return { tables_ready: true, rows };
    } catch (err) {
      if (isTableMissingError(err)) {
        return {
          tables_ready: false,
          rows: [],
          message: 'ยังไม่ได้สร้างตารางระบบ Auto-Insert Pattern — ให้ DBA รันไฟล์ sql/init_auto_visit_pattern.sql ก่อน',
        };
      }
      return reply.status(500).send({ error: err.message });
    }
  });

  // ---------------- Seed default Z6100 pattern ----------------
  app.post('/admin/api/auto_patterns/seed-z6100', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    try {
      const force = Boolean(req.body && req.body.force);
      const res = await seedZ6100Pattern(force);
      return res;
    } catch (err) {
      if (isTableMissingError(err)) {
        return reply.status(503).send({ error: 'ยังไม่ได้สร้างตารางระบบ Auto-Insert Pattern — ให้ DBA รัน sql/init_auto_visit_pattern.sql ก่อน' });
      }
      return reply.status(500).send({ error: err.message });
    }
  });

  // ---------------- Logs ----------------
  app.get('/admin/api/auto_patterns/logs', { preHandler: authMiddleware }, async (req, reply) => {
    const cln = String((req.query && req.query.cln) || '').trim();
    const limit = Math.min(200, Math.max(10, parseInt((req.query && req.query.limit) || '50', 10) || 50));
    try {
      const where = cln ? 'WHERE cln = ?' : '';
      const params = cln ? [cln, limit] : [limit];
      const [rows] = await pool.query(
        `SELECT * FROM kios_auto_visit_logs ${where} ORDER BY id DESC LIMIT ?`,
        params
      );
      return { tables_ready: true, rows };
    } catch (err) {
      if (isTableMissingError(err)) return { tables_ready: false, rows: [] };
      return reply.status(500).send({ error: err.message });
    }
  });

  // ---------------- Get full pattern + rules ----------------
  app.get('/admin/api/auto_patterns/:id', { preHandler: authMiddleware }, async (req, reply) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return reply.status(400).send({ error: 'id ไม่ถูกต้อง' });
    try {
      const data = await loadPatternFull(id);
      if (!data) return reply.status(404).send({ error: 'ไม่พบ Pattern' });
      return data;
    } catch (err) {
      if (isTableMissingError(err)) return reply.status(503).send({ error: 'ตารางยังไม่พร้อม' });
      return reply.status(500).send({ error: err.message });
    }
  });

  // ---------------- Create pattern ----------------
  app.post('/admin/api/auto_patterns', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    const b = req.body || {};
    const cln = String(b.cln || '').trim();
    const pattern_name = String(b.pattern_name || '').trim();
    const pattern_code = String(b.pattern_code || `PAT_${cln}_${Date.now()}`).trim().slice(0, 50);

    if (!cln || !pattern_name) {
      return reply.status(400).send({ error: 'กรุณาระบุรหัสคลินิก (cln) และชื่อแพทเทิร์น' });
    }

    const override_pttype = b.override_pttype ? String(b.override_pttype).trim().slice(0, 2) : null;
    const auto_ovstost = (b.auto_ovstost === '' || b.auto_ovstost === null || b.auto_ovstost === undefined) ? null : Number(b.auto_ovstost);
    const default_dct = b.default_dct ? String(b.default_dct).trim().slice(0, 10) : '';
    const service_type = String(b.service_type || '1').trim().slice(0, 5) || '1';
    const lab_request_by = String(b.lab_request_by || `AUTO/${cln}`).trim().slice(0, 100);
    const lab_auto_finish = b.lab_auto_finish ? 1 : 0;
    const lab_price_mode = ['auto_ptright', 'pricelabcgd', 'pricelab'].includes(b.lab_price_mode) ? b.lab_price_mode : 'auto_ptright';
    const service_fee_enabled = b.service_fee_enabled ? 1 : 0;
    const service_fee_income = String(b.service_fee_income || '05').trim().slice(0, 2) || '05';
    const service_fee_cgd = String(b.service_fee_cgd || '55020').trim().slice(0, 10);
    const service_fee_amount = Number(b.service_fee_amount ?? 50) || 0;
    const active = b.active === 0 || b.active === false || b.active === '0' ? 0 : 1;

    try {
      const [r] = await pool.query(
        `INSERT INTO kios_auto_visit_patterns
          (pattern_code, pattern_name, cln, override_pttype, auto_ovstost, default_dct, service_type,
           lab_request_by, lab_auto_finish, lab_price_mode, service_fee_enabled, service_fee_income,
           service_fee_cgd, service_fee_amount, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          pattern_code, pattern_name, cln, override_pttype, auto_ovstost, default_dct, service_type,
          lab_request_by, lab_auto_finish, lab_price_mode, service_fee_enabled, service_fee_income,
          service_fee_cgd, service_fee_amount, active,
        ]
      );
      return { ok: true, id: r.insertId };
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') return reply.status(409).send({ error: `รหัสแพทเทิร์น ${pattern_code} ซ้ำในระบบ` });
      return reply.status(500).send({ error: err.message });
    }
  });

  // ---------------- Update pattern ----------------
  app.put('/admin/api/auto_patterns/:id', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return reply.status(400).send({ error: 'id ไม่ถูกต้อง' });
    const b = req.body || {};

    // Quick toggle active
    if (Object.keys(b).length === 1 && Object.prototype.hasOwnProperty.call(b, 'active')) {
      await pool.query(`UPDATE kios_auto_visit_patterns SET active = ? WHERE id = ?`, [b.active ? 1 : 0, id]);
      return { ok: true };
    }

    const cln = String(b.cln || '').trim();
    const pattern_name = String(b.pattern_name || '').trim();
    if (!cln || !pattern_name) {
      return reply.status(400).send({ error: 'กรุณาระบุรหัสคลินิก (cln) และชื่อแพทเทิร์น' });
    }

    const override_pttype = b.override_pttype ? String(b.override_pttype).trim().slice(0, 2) : null;
    const auto_ovstost = (b.auto_ovstost === '' || b.auto_ovstost === null || b.auto_ovstost === undefined) ? null : Number(b.auto_ovstost);
    const default_dct = b.default_dct ? String(b.default_dct).trim().slice(0, 10) : '';
    const service_type = String(b.service_type || '1').trim().slice(0, 5) || '1';
    const lab_request_by = String(b.lab_request_by || `AUTO/${cln}`).trim().slice(0, 100);
    const lab_auto_finish = b.lab_auto_finish ? 1 : 0;
    const lab_price_mode = ['auto_ptright', 'pricelabcgd', 'pricelab'].includes(b.lab_price_mode) ? b.lab_price_mode : 'auto_ptright';
    const service_fee_enabled = b.service_fee_enabled ? 1 : 0;
    const service_fee_income = String(b.service_fee_income || '05').trim().slice(0, 2) || '05';
    const service_fee_cgd = String(b.service_fee_cgd || '55020').trim().slice(0, 10);
    const service_fee_amount = Number(b.service_fee_amount ?? 50) || 0;
    const active = b.active === 0 || b.active === false || b.active === '0' ? 0 : 1;

    await pool.query(
      `UPDATE kios_auto_visit_patterns
       SET pattern_name = ?, cln = ?, override_pttype = ?, auto_ovstost = ?, default_dct = ?,
           service_type = ?, lab_request_by = ?, lab_auto_finish = ?, lab_price_mode = ?,
           service_fee_enabled = ?, service_fee_income = ?, service_fee_cgd = ?, service_fee_amount = ?, active = ?
       WHERE id = ?`,
      [
        pattern_name, cln, override_pttype, auto_ovstost, default_dct,
        service_type, lab_request_by, lab_auto_finish, lab_price_mode,
        service_fee_enabled, service_fee_income, service_fee_cgd, service_fee_amount, active, id,
      ]
    );
    return { ok: true };
  });

  // ---------------- Delete pattern ----------------
  app.delete('/admin/api/auto_patterns/:id', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    if (!(await requireHcodeConfirm(req, reply))) return;
    const id = parseInt(req.params.id, 10);
    if (!id) return reply.status(400).send({ error: 'id ไม่ถูกต้อง' });
    await pool.query(`UPDATE kios_auto_visit_patterns SET active = -1 WHERE id = ?`, [id]);
    return { ok: true, soft_deleted: true };
  });

  // ---------------- Helper: insert rule children (dx, labs, oprt) ----------------
  async function insertRuleChildren(conn, ruleId, { dx = [], labs = [], oprt = [] }) {
    for (let i = 0; i < dx.length; i++) {
      const d = dx[i];
      const code = String(d.icd10 || '').trim().toUpperCase().slice(0, 7);
      if (!code) continue;
      await conn.execute(
        `INSERT INTO kios_auto_visit_rule_dx (rule_id, icd10, is_primary, gender, sort_order) VALUES (?, ?, ?, ?, ?)`,
        [ruleId, code, d.is_primary ? 1 : 0, ['ALL', '1', '2'].includes(d.gender) ? d.gender : 'ALL', i + 1]
      );
    }

    for (let i = 0; i < labs.length; i++) {
      const l = labs[i];
      const labcode = String(l.labcode || '').trim().slice(0, 3);
      if (!labcode) continue;
      const cdType = ['NONE', 'DAYS', 'YEARS', 'CALENDAR_YEARS', 'LIFETIME'].includes(l.cooldown_type)
        ? l.cooldown_type
        : 'NONE';
      const minM = (l.age_min_months === '' || l.age_min_months === null || l.age_min_months === undefined) ? null : Number(l.age_min_months);
      const maxM = (l.age_max_months === '' || l.age_max_months === null || l.age_max_months === undefined) ? null : Number(l.age_max_months);
      const priceOv = (l.price_override === '' || l.price_override === null || l.price_override === undefined) ? null : Number(l.price_override);

      await conn.execute(
        `INSERT INTO kios_auto_visit_rule_labs
          (rule_id, labcode, gender, age_min_months, age_max_months, cooldown_type, cooldown_value, history_labcodes, price_override, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ruleId,
          labcode,
          ['ALL', '1', '2'].includes(l.gender) ? l.gender : 'ALL',
          minM,
          maxM,
          cdType,
          Number(l.cooldown_value || 0),
          l.history_labcodes ? String(l.history_labcodes).trim().slice(0, 100) : null,
          priceOv,
          i + 1,
        ]
      );
    }

    for (let i = 0; i < oprt.length; i++) {
      const o = oprt[i];
      const icd9cm = String(o.icd9cm || '').trim().slice(0, 32);
      if (!icd9cm) continue;
      await conn.execute(
        `INSERT INTO kios_auto_visit_rule_oprt
          (rule_id, icd9cm, codeicd9id, icd9name, qty, charge_override, income_code, gender, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ruleId,
          icd9cm,
          String(o.codeicd9id || '').trim().slice(0, 7),
          String(o.icd9name || '').trim().slice(0, 90),
          Math.max(1, Number(o.qty || 1)),
          (o.charge_override === '' || o.charge_override === null || o.charge_override === undefined) ? null : Number(o.charge_override),
          String(o.income_code || '04').trim().slice(0, 2) || '04',
          ['ALL', '1', '2'].includes(o.gender) ? o.gender : 'ALL',
          i + 1,
        ]
      );
    }
  }

  // ---------------- Create rule ----------------
  app.post('/admin/api/auto_patterns/:id/rules', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    const patternId = parseInt(req.params.id, 10);
    if (!patternId) return reply.status(400).send({ error: 'pattern_id ไม่ถูกต้อง' });
    const b = req.body || {};
    const rule_name = String(b.rule_name || '').trim();
    if (!rule_name) return reply.status(400).send({ error: 'กรุณาระบุชื่อกลุ่มวัย / Rule' });

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [ins] = await conn.execute(
        `INSERT INTO kios_auto_visit_rules
          (pattern_id, rule_name, priority, age_min_months, age_max_months, gender, cc_text, pi_text, pe_text, advice_text, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          patternId,
          rule_name,
          Number(b.priority ?? 10),
          Math.max(0, Number(b.age_min_months ?? 0)),
          (b.age_max_months === '' || b.age_max_months === null || b.age_max_months === undefined) ? null : Number(b.age_max_months),
          ['ALL', '1', '2'].includes(b.gender) ? b.gender : 'ALL',
          b.cc_text || '',
          b.pi_text || '',
          b.pe_text || '',
          b.advice_text ? String(b.advice_text).trim().slice(0, 200) : null,
          b.active === 0 || b.active === false ? 0 : 1,
        ]
      );
      const ruleId = ins.insertId;
      await insertRuleChildren(conn, ruleId, { dx: b.dx || [], labs: b.labs || [], oprt: b.oprt || [] });
      await conn.commit();
      return { ok: true, id: ruleId };
    } catch (err) {
      await conn.rollback();
      return reply.status(500).send({ error: err.message });
    } finally {
      conn.release();
    }
  });

  // ---------------- Update rule ----------------
  app.put('/admin/api/auto_patterns/rules/:ruleId', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    const ruleId = parseInt(req.params.ruleId, 10);
    if (!ruleId) return reply.status(400).send({ error: 'ruleId ไม่ถูกต้อง' });
    const b = req.body || {};
    const rule_name = String(b.rule_name || '').trim();
    if (!rule_name) return reply.status(400).send({ error: 'กรุณาระบุชื่อกลุ่มวัย / Rule' });

    const priority = Number(b.priority ?? 10);
    const ageMin = Math.max(0, Number(b.age_min_months ?? 0));
    const ageMax = (b.age_max_months === '' || b.age_max_months === null || b.age_max_months === undefined) ? null : Number(b.age_max_months);
    const gender = ['ALL', '1', '2'].includes(b.gender) ? b.gender : 'ALL';
    const ccText = b.cc_text || '';
    const piText = b.pi_text || '';
    const peText = b.pe_text || '';
    const adviceText = b.advice_text ? String(b.advice_text).trim().slice(0, 200) : null;
    const activeVal = b.active === 0 || b.active === false ? 0 : 1;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      try {
        await conn.execute(
          `UPDATE kios_auto_visit_rules
           SET rule_name = ?, priority = ?, age_min_months = ?, age_max_months = ?, gender = ?,
               cc_text = ?, pi_text = ?, pe_text = ?, advice_text = ?, active = ?
           WHERE id = ?`,
          [rule_name, priority, ageMin, ageMax, gender, ccText, piText, peText, adviceText, activeVal, ruleId]
        );
        await conn.execute(`DELETE FROM kios_auto_visit_rule_dx WHERE rule_id = ?`, [ruleId]);
        await conn.execute(`DELETE FROM kios_auto_visit_rule_labs WHERE rule_id = ?`, [ruleId]);
        await conn.execute(`DELETE FROM kios_auto_visit_rule_oprt WHERE rule_id = ?`, [ruleId]);
        await insertRuleChildren(conn, ruleId, { dx: b.dx || [], labs: b.labs || [], oprt: b.oprt || [] });
        await conn.commit();
        return { ok: true, id: ruleId };
      } catch (innerErr) {
        if (innerErr && (innerErr.code === 'ER_TABLEACCESS_DENIED_ERROR' || innerErr.errno === 1142)) {
          // kios_user ไม่มีสิทธิ์ DELETE -> ใช้ soft-delete กฎเดิม (active=-1) แล้ว INSERT กฎเวอร์ชันใหม่แทน
          const [oldRows] = await conn.execute(`SELECT pattern_id FROM kios_auto_visit_rules WHERE id = ? LIMIT 1`, [ruleId]);
          if (!oldRows.length) throw new Error('ไม่พบ Rule เดิม');
          const patternId = oldRows[0].pattern_id;
          await conn.execute(`UPDATE kios_auto_visit_rules SET active = -1 WHERE id = ?`, [ruleId]);
          const [ins] = await conn.execute(
            `INSERT INTO kios_auto_visit_rules
              (pattern_id, rule_name, priority, age_min_months, age_max_months, gender, cc_text, pi_text, pe_text, advice_text, active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [patternId, rule_name, priority, ageMin, ageMax, gender, ccText, piText, peText, adviceText, activeVal]
          );
          const newRuleId = ins.insertId;
          await insertRuleChildren(conn, newRuleId, { dx: b.dx || [], labs: b.labs || [], oprt: b.oprt || [] });
          await conn.commit();
          return { ok: true, id: newRuleId, replaced_rule_id: ruleId };
        }
        throw innerErr;
      }
    } catch (err) {
      await conn.rollback();
      return reply.status(500).send({ error: err.message });
    } finally {
      conn.release();
    }
  });

  // ---------------- Delete rule ----------------
  app.delete('/admin/api/auto_patterns/rules/:ruleId', { preHandler: [authMiddleware, requireAdmin] }, async (req, reply) => {
    const ruleId = parseInt(req.params.ruleId, 10);
    if (!ruleId) return reply.status(400).send({ error: 'ruleId ไม่ถูกต้อง' });
    await pool.query(`UPDATE kios_auto_visit_rules SET active = -1 WHERE id = ?`, [ruleId]);
    return { ok: true, soft_deleted: true };
  });

  // ---------------- Dry-run Simulator ----------------
  app.post('/admin/api/auto_patterns/:id/simulate', { preHandler: authMiddleware }, async (req, reply) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return reply.status(400).send({ error: 'id ไม่ถูกต้อง' });
    try {
      const result = await simulatePattern(id, req.body || {});
      return result;
    } catch (err) {
      return reply.status(400).send({ error: err.message });
    }
  });
}

module.exports = { registerAutoVisitAdminRoutes };
