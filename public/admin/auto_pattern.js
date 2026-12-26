/* ============================================================================
 * Auto-Insert Visit Pattern Manager (Admin UI Module)
 * ผูกแพทเทิร์นลงข้อมูลอัตโนมัติ (DX, CC, PI, PE, Advice, Lab, incoth, ovstost) กับคลินิก
 * ============================================================================ */
(function () {
  'use strict';

  const AP = {
    patterns: [],
    selectedPatternId: null,
    selectedPatternData: null,
    clnCache: null,
    pttypeCache: null,

    async ensure() {
      await this.loadPatterns();
      this.bindEventsOnce();
    },

    _bound: false,
    bindEventsOnce() {
      if (this._bound) return;
      this._bound = true;

      $('#ap-btn-add-pattern').on('click', () => this.openPatternModal(null));
      $('#ap-btn-seed-z6100').on('click', () => this.seedZ6100());
      $('#ap-btn-logs').on('click', () => this.openLogsModal());
      $('#ap-pattern-save').on('click', () => this.savePattern());
      $('#ap-cln-picker').on('change', function () {
        const val = $(this).val();
        if (val) {
          $('#ap-cln').val(val);
          const text = $(this).find('option:selected').data('name') || '';
          if (!$('#ap-pattern-name').val().trim()) {
            $('#ap-pattern-name').val(`แพทเทิร์นอัตโนมัติ ${text} (${val})`);
          }
          if (!$('#ap-lab-reqby').val().trim()) {
            $('#ap-lab-reqby').val(`AUTO/${val}`);
          }
        }
      });

      $('#ap-btn-add-rule').on('click', () => this.openRuleModal(null));
      $('#ap-rule-save').on('click', () => this.saveRule());
      $('#ap-add-dx-row').on('click', () => this.appendDxRow({ icd10: '', is_primary: 0, gender: 'ALL' }));
      $('#ap-add-lab-row').on('click', () => this.appendLabRow({ labcode: '', gender: 'ALL', cooldown_type: 'NONE', cooldown_value: 0 }));
      $('#ap-add-oprt-row').on('click', () => this.appendOprtRow({ icd9cm: '', icd9name: '', qty: 1, charge_override: '', income_code: '04', gender: 'ALL' }));

      $('#ap-sim-run').on('click', () => this.runSimulation());
    },

    fmtMonths(minM, maxM) {
      const fmt = (m) => {
        if (m === null || m === undefined || m === '') return 'ไม่จำกัด';
        const n = Number(m);
        if (n < 12) return `${n} เดือน`;
        const y = Math.floor(n / 12);
        const rem = n % 12;
        return rem ? `${y} ปี ${rem} ด.` : `${y} ปี`;
      };
      return `${fmt(minM)} – ${fmt(maxM)}`;
    },

    fmtGender(g) {
      if (g === '1') return '<span class="badge badge-info">ชาย</span>';
      if (g === '2') return '<span class="badge badge-pink" style="background:#ec4899;color:#fff;">หญิง</span>';
      return '<span class="badge badge-secondary">ทุกเพศ</span>';
    },

    async loadMasterPickers() {
      if (!this.clnCache) {
        try {
          const d = await api({ url: '/admin/api/auto_patterns/lookup?type=cln', method: 'GET' });
          this.clnCache = d.rows || [];
        } catch (_) { this.clnCache = []; }
      }
      const $sel = $('#ap-cln-picker');
      $sel.html('<option value="">-- เลือกคลินิกจาก HIS (หรือพิมพ์รหัสเองด้านล่าง) --</option>' +
        this.clnCache.map(c => `<option value="${esc(c.code)}" data-name="${esc(c.name)}">${esc(c.code)} — ${esc(c.name)}</option>`).join(''));
    },

    async loadPatterns() {
      try {
        const d = await api({ url: '/admin/api/auto_patterns', method: 'GET' });
        if (!d.tables_ready) {
          $('#ap-not-ready').show().html(
            `<i class="fas fa-database mr-1"></i> <b>ยังไม่พบตารางระบบ Auto-Insert Pattern</b> — ให้ DBA รันสคริปต์ <code>sql/init_auto_visit_pattern.sql</code> บนฐานข้อมูล <code>hi</code> ก่อนเริ่มใช้งาน`
          );
          $('#ap-patterns-tbody').html('<tr><td colspan="8" class="text-center text-muted py-4">รอการสร้างตารางในฐานข้อมูล</td></tr>');
          return;
        }
        $('#ap-not-ready').hide();
        this.patterns = d.rows || [];
        this.renderPatternsTable();
        if (this.selectedPatternId) {
          const stillExists = this.patterns.find(p => p.id === this.selectedPatternId);
          if (stillExists) await this.selectPattern(this.selectedPatternId);
          else {
            this.selectedPatternId = null;
            $('#ap-rules-card').hide();
          }
        } else if (this.patterns.length > 0) {
          await this.selectPattern(this.patterns[0].id);
        }
      } catch (e) {
        toastErr(e.responseJSON?.error || 'โหลดข้อมูลแพทเทิร์นไม่สำเร็จ');
      }
    },

    renderPatternsTable() {
      const $tb = $('#ap-patterns-tbody');
      if (!this.patterns.length) {
        $tb.html('<tr><td colspan="8" class="text-center text-muted py-4">ยังไม่มีแพทเทิร์น — กด <b>"โหลดแพทเทิร์นตั้งต้น Z6100"</b> หรือ <b>"+ สร้างแพทเทิร์นใหม่"</b></td></tr>');
        return;
      }
      $tb.html(this.patterns.map(p => {
        const isSel = p.id === this.selectedPatternId;
        const activeBadge = Number(p.active) === 1
          ? '<span class="badge badge-success">เปิดใช้งาน</span>'
          : '<span class="badge badge-secondary">ปิด</span>';
        const ostText = (p.auto_ovstost !== null && p.auto_ovstost !== '') ? `ovstost=${esc(p.auto_ovstost)}` : '-';
        const ptText = p.override_pttype ? `<span class="badge badge-primary">${esc(p.override_pttype)}</span>` : '<span class="text-muted">ตามสิทธิ์เดิม</span>';
        return `<tr class="${isSel ? 'table-primary' : ''}">
          <td><b>${esc(p.cln)}</b><div class="small text-muted">${esc(p.cln_name || '')}</div></td>
          <td><b>${esc(p.pattern_name)}</b><div class="small text-muted">${esc(p.pattern_code)}</div></td>
          <td>${ptText}</td>
          <td><span class="badge badge-light border">${ostText}</span></td>
          <td class="text-center"><span class="badge badge-info">${p.rule_count || 0} กฎ</span></td>
          <td class="text-center">${p.today_count || 0}</td>
          <td class="text-center">
            <a href="#" class="ap-toggle-active" data-id="${p.id}" data-active="${p.active}">${activeBadge}</a>
          </td>
          <td class="text-right text-nowrap">
            <button class="btn btn-xs btn-primary ap-select-pat" data-id="${p.id}" title="จัดการกฎตามกลุ่มวัย"><i class="fas fa-list-ul mr-1"></i>กฎ</button>
            <button class="btn btn-xs btn-info ap-sim-pat" data-id="${p.id}" title="ทดสอบจำลอง (Dry-Run)"><i class="fas fa-flask"></i></button>
            <button class="btn btn-xs btn-outline-secondary ap-edit-pat" data-id="${p.id}" title="แก้ไข"><i class="fas fa-edit"></i></button>
            <button class="btn btn-xs btn-outline-danger ap-del-pat" data-id="${p.id}" data-name="${esc(p.pattern_name)}" title="ลบ"><i class="fas fa-trash"></i></button>
          </td>
        </tr>`;
      }).join(''));

      $tb.find('.ap-select-pat').on('click', (e) => this.selectPattern(Number($(e.currentTarget).data('id'))));
      $tb.find('.ap-sim-pat').on('click', (e) => this.openSimModal(Number($(e.currentTarget).data('id'))));
      $tb.find('.ap-edit-pat').on('click', (e) => {
        const id = Number($(e.currentTarget).data('id'));
        const pat = this.patterns.find(x => x.id === id);
        this.openPatternModal(pat);
      });
      $tb.find('.ap-del-pat').on('click', (e) => this.deletePattern(Number($(e.currentTarget).data('id')), $(e.currentTarget).data('name')));
      $tb.find('.ap-toggle-active').on('click', async (e) => {
        e.preventDefault();
        const id = Number($(e.currentTarget).data('id'));
        const next = Number($(e.currentTarget).data('active')) === 1 ? 0 : 1;
        await api({ url: `/admin/api/auto_patterns/${id}`, method: 'PUT', data: JSON.stringify({ active: next }) });
        toastOk(next ? 'เปิดใช้งานแพทเทิร์นแล้ว' : 'ปิดใช้งานแพทเทิร์นแล้ว');
        this.loadPatterns();
      });
    },

    async selectPattern(id) {
      this.selectedPatternId = id;
      this.renderPatternsTable();
      try {
        const data = await api({ url: `/admin/api/auto_patterns/${id}`, method: 'GET' });
        this.selectedPatternData = data;
        $('#ap-rules-card').show();
        $('#ap-selected-title').html(`<i class="fas fa-sliders-h mr-1"></i> กฎตามกลุ่มวัยของ: <b>${esc(data.pattern.cln)} — ${esc(data.pattern.pattern_name)}</b>`);
        this.renderRulesTable(data.rules || []);
      } catch (e) {
        toastErr(e.responseJSON?.error || 'โหลดรายละเอียดกฎไม่สำเร็จ');
      }
    },

    renderRulesTable(rules) {
      const $tb = $('#ap-rules-tbody');
      if (!rules.length) {
        $tb.html('<tr><td colspan="6" class="text-center text-muted py-4">ยังไม่มีกฎกลุ่มวัยในแพทเทิร์นนี้ — กด <b>"+ เพิ่มกลุ่มวัย / Rule"</b></td></tr>');
        return;
      }
      $tb.html(rules.map(r => {
        const dxBadges = (r.dx || []).map(d =>
          `<span class="badge ${d.is_primary ? 'badge-primary' : 'badge-light border'} mr-1">${esc(d.icd10)}${d.gender === '2' ? '(ญ)' : (d.gender === '1' ? '(ช)' : '')}</span>`
        ).join('');
        const labBadges = (r.labs || []).length
          ? r.labs.map(l => {
              let meta = '';
              if (l.gender === '2') meta += ' ญ';
              if (l.cooldown_type === 'LIFETIME') meta += ' 1ครั้ง/ชีวิต';
              else if (l.cooldown_type === 'CALENDAR_YEARS' || l.cooldown_type === 'YEARS') meta += ` ทุก${l.cooldown_value}ปี`;
              else if (l.cooldown_type === 'DAYS') meta += ` ทุก${l.cooldown_value}วัน`;
              return `<span class="badge badge-success mr-1 mb-1">${esc(l.labcode)}${meta ? `<small>(${meta.trim()})</small>` : ''}</span>`;
            }).join('')
          : '<span class="text-muted small">ไม่มีแล็บ</span>';

        return `<tr>
          <td><b>${esc(r.rule_name)}</b><div class="small text-muted">C.C.: ${esc(r.cc_text || '-')}</div></td>
          <td class="text-nowrap">${this.fmtMonths(r.age_min_months, r.age_max_months)}<div class="small text-muted">(${r.age_min_months}–${r.age_max_months ?? '∞'} ด.)</div></td>
          <td>${this.fmtGender(r.gender)}</td>
          <td>${dxBadges || '-'}</td>
          <td>${labBadges}</td>
          <td class="text-right text-nowrap">
            <button class="btn btn-xs btn-outline-primary ap-edit-rule" data-id="${r.id}"><i class="fas fa-edit"></i> แก้ไข</button>
            <button class="btn btn-xs btn-outline-danger ap-del-rule" data-id="${r.id}" data-name="${esc(r.rule_name)}"><i class="fas fa-trash"></i></button>
          </td>
        </tr>`;
      }).join(''));

      $tb.find('.ap-edit-rule').on('click', (e) => {
        const rid = Number($(e.currentTarget).data('id'));
        const rule = (this.selectedPatternData?.rules || []).find(x => x.id === rid);
        this.openRuleModal(rule);
      });
      $tb.find('.ap-del-rule').on('click', async (e) => {
        const rid = Number($(e.currentTarget).data('id'));
        const rname = $(e.currentTarget).data('name');
        if (!confirm(`ยืนยันลบกฎ "${rname}"?`)) return;
        await api({ url: `/admin/api/auto_patterns/rules/${rid}`, method: 'DELETE' });
        toastOk('ลบกฎเรียบร้อย');
        this.selectPattern(this.selectedPatternId);
        this.loadPatterns();
      });
    },

    async openPatternModal(pat) {
      await this.loadMasterPickers();
      $('#ap-pat-id').val(pat ? pat.id : '');
      $('#ap-pattern-modal-title').text(pat ? 'แก้ไขแพทเทิร์นผูกคลินิก' : 'สร้างแพทเทิร์นใหม่ (ผูกกับคลินิก)');
      $('#ap-cln-picker').val(pat ? pat.cln : '');
      $('#ap-cln').val(pat ? pat.cln : '');
      $('#ap-pattern-code').val(pat ? pat.pattern_code : '').prop('disabled', !!pat);
      $('#ap-pattern-name').val(pat ? pat.pattern_name : '');
      $('#ap-override-pttype').val(pat ? (pat.override_pttype || '') : '');
      $('#ap-auto-ovstost').val(pat ? (pat.auto_ovstost ?? '') : '1');
      $('#ap-default-dct').val(pat ? (pat.default_dct || '') : '');
      $('#ap-service-type').val(pat ? (pat.service_type || '1') : '1');
      $('#ap-lab-reqby').val(pat ? (pat.lab_request_by || '') : '');
      $('#ap-lab-price-mode').val(pat ? (pat.lab_price_mode || 'auto_ptright') : 'auto_ptright');
      $('#ap-service-fee-enabled').prop('checked', pat ? Number(pat.service_fee_enabled) === 1 : false);
      $('#ap-service-fee-amount').val(pat ? (pat.service_fee_amount ?? 50) : 50);
      $('#ap-service-fee-cgd').val(pat ? (pat.service_fee_cgd || '55020') : '55020');
      $('#ap-active').prop('checked', pat ? Number(pat.active) === 1 : true);
      $('#apPatternModal').modal('show');
    },

    async savePattern() {
      const id = $('#ap-pat-id').val();
      const body = {
        cln: $('#ap-cln').val().trim(),
        pattern_code: $('#ap-pattern-code').val().trim() || undefined,
        pattern_name: $('#ap-pattern-name').val().trim(),
        override_pttype: $('#ap-override-pttype').val().trim() || null,
        auto_ovstost: $('#ap-auto-ovstost').val() === '' ? null : Number($('#ap-auto-ovstost').val()),
        default_dct: $('#ap-default-dct').val().trim(),
        service_type: $('#ap-service-type').val().trim() || '1',
        lab_request_by: $('#ap-lab-reqby').val().trim(),
        lab_price_mode: $('#ap-lab-price-mode').val(),
        service_fee_enabled: $('#ap-service-fee-enabled').is(':checked') ? 1 : 0,
        service_fee_amount: Number($('#ap-service-fee-amount').val() || 0),
        service_fee_cgd: $('#ap-service-fee-cgd').val().trim() || '55020',
        active: $('#ap-active').is(':checked') ? 1 : 0,
      };
      try {
        if (id) {
          await api({ url: `/admin/api/auto_patterns/${id}`, method: 'PUT', data: JSON.stringify(body) });
          toastOk('บันทึกการแก้ไขแพทเทิร์นแล้ว');
        } else {
          const r = await api({ url: '/admin/api/auto_patterns', method: 'POST', data: JSON.stringify(body) });
          this.selectedPatternId = r.id;
          toastOk('สร้างแพทเทิร์นใหม่แล้ว');
        }
        $('#apPatternModal').modal('hide');
        await this.loadPatterns();
      } catch (e) {
        toastErr(e.responseJSON?.error || 'บันทึกไม่สำเร็จ');
      }
    },

    async deletePattern(id, name) {
      const hcode = await confirmHcodeModal(`ต้องการลบแพทเทิร์น <b>${esc(name)}</b> ใช่หรือไม่?`);
      if (!hcode) return;
      try {
        await api({ url: `/admin/api/auto_patterns/${id}`, method: 'DELETE', data: JSON.stringify({ confirm_hcode: hcode }) });
        toastOk('ลบแพทเทิร์นเรียบร้อย');
        if (this.selectedPatternId === id) this.selectedPatternId = null;
        await this.loadPatterns();
      } catch (e) {
        toastErr(e.responseJSON?.error || 'ลบไม่สำเร็จ');
      }
    },

    async seedZ6100() {
      const force = this.patterns.some(p => p.pattern_code === 'PP_CHECKUP_Z6100')
        ? confirm('พบแพทเทิร์น Z6100 อยู่แล้ว ต้องการรีเซ็ตกฎทั้ง 10 กลุ่มวัยกลับเป็นค่าตั้งต้นจาก PDF หรือไม่?')
        : false;
      try {
        const res = await api({ url: '/admin/api/auto_patterns/seed-z6100', method: 'POST', data: JSON.stringify({ force }) });
        this.selectedPatternId = res.pattern_id;
        toastOk(`โหลดแพทเทิร์น Z6100 เรียบร้อย (${res.rule_count} กลุ่มวัย)`);
        await this.loadPatterns();
      } catch (e) {
        toastErr(e.responseJSON?.error || 'โหลดค่าตั้งต้นไม่สำเร็จ');
      }
    },

    /* ---------------- Rule Modal ---------------- */
    openRuleModal(rule) {
      if (!this.selectedPatternId) return toastErr('กรุณาเลือกแพทเทิร์นก่อน');
      $('#ap-rule-id').val(rule ? rule.id : '');
      $('#ap-rule-modal-title').text(rule ? `แก้ไขกฎ: ${rule.rule_name}` : 'เพิ่มกฎกลุ่มวัย / เงื่อนไขใหม่');
      $('#ap-rule-name').val(rule ? rule.rule_name : '');
      $('#ap-rule-priority').val(rule ? rule.priority : 10);
      $('#ap-rule-age-min').val(rule ? rule.age_min_months : 0);
      $('#ap-rule-age-max').val(rule && rule.age_max_months !== null ? rule.age_max_months : '');
      $('#ap-rule-gender').val(rule ? rule.gender : 'ALL');
      $('#ap-rule-cc').val(rule ? (rule.cc_text || '') : '');
      $('#ap-rule-pi').val(rule ? (rule.pi_text || '') : '');
      $('#ap-rule-pe').val(rule ? (rule.pe_text || '') : '');
      $('#ap-rule-advice').val(rule ? (rule.advice_text || '') : '');

      $('#ap-dx-rows').empty();
      (rule?.dx || []).forEach(d => this.appendDxRow(d));
      $('#ap-lab-rows').empty();
      (rule?.labs || []).forEach(l => this.appendLabRow(l));
      $('#ap-oprt-rows').empty();
      (rule?.oprt || []).forEach(o => this.appendOprtRow(o));

      $('#apRuleModal').modal('show');
    },

    appendDxRow(d) {
      const $tr = $(`<tr>
        <td><input type="text" class="form-control form-control-sm dx-code" value="${esc(d.icd10 || '')}" placeholder="เช่น Z000"></td>
        <td><select class="form-control form-control-sm dx-pri">
          <option value="1" ${Number(d.is_primary) === 1 ? 'selected' : ''}>Principal (cnt=1)</option>
          <option value="0" ${Number(d.is_primary) !== 1 ? 'selected' : ''}>Secondary (cnt=0)</option>
        </select></td>
        <td><select class="form-control form-control-sm dx-gen">
          <option value="ALL" ${d.gender === 'ALL' ? 'selected' : ''}>ทุกเพศ</option>
          <option value="1" ${d.gender === '1' ? 'selected' : ''}>ชาย</option>
          <option value="2" ${d.gender === '2' ? 'selected' : ''}>หญิง</option>
        </select></td>
        <td class="text-center"><button type="button" class="btn btn-xs btn-outline-danger btn-rm-row"><i class="fas fa-times"></i></button></td>
      </tr>`);
      $tr.find('.btn-rm-row').on('click', () => $tr.remove());
      $('#ap-dx-rows').append($tr);
    },

    appendLabRow(l) {
      const $tr = $(`<tr>
        <td><input type="text" class="form-control form-control-sm lb-code" value="${esc(l.labcode || '')}" placeholder="เช่น 001"></td>
        <td><select class="form-control form-control-sm lb-gen">
          <option value="ALL" ${l.gender === 'ALL' ? 'selected' : ''}>ทุกเพศ</option>
          <option value="1" ${l.gender === '1' ? 'selected' : ''}>ชาย</option>
          <option value="2" ${l.gender === '2' ? 'selected' : ''}>หญิง</option>
        </select></td>
        <td><input type="number" class="form-control form-control-sm lb-min" value="${l.age_min_months ?? ''}" placeholder="เดือน"></td>
        <td><input type="number" class="form-control form-control-sm lb-max" value="${l.age_max_months ?? ''}" placeholder="เดือน"></td>
        <td><select class="form-control form-control-sm lb-cd-type">
          <option value="NONE" ${l.cooldown_type === 'NONE' ? 'selected' : ''}>ไม่จำกัด</option>
          <option value="CALENDAR_YEARS" ${l.cooldown_type === 'CALENDAR_YEARS' ? 'selected' : ''}>ทุก N ปีปฏิทิน</option>
          <option value="YEARS" ${l.cooldown_type === 'YEARS' ? 'selected' : ''}>ทุก N ปี (วันชนวัน)</option>
          <option value="DAYS" ${l.cooldown_type === 'DAYS' ? 'selected' : ''}>ทุก N วัน</option>
          <option value="LIFETIME" ${l.cooldown_type === 'LIFETIME' ? 'selected' : ''}>1 ครั้งตลอดชีวิต</option>
        </select></td>
        <td><input type="number" class="form-control form-control-sm lb-cd-val" value="${l.cooldown_value || 0}" style="width:65px;"></td>
        <td><input type="text" class="form-control form-control-sm lb-hist" value="${esc(l.history_labcodes || '')}" placeholder="เช่น 035,E01"></td>
        <td class="text-center"><button type="button" class="btn btn-xs btn-outline-danger btn-rm-row"><i class="fas fa-times"></i></button></td>
      </tr>`);
      $tr.find('.btn-rm-row').on('click', () => $tr.remove());
      $('#ap-lab-rows').append($tr);
    },

    appendOprtRow(o) {
      const $tr = $(`<tr>
        <td><input type="text" class="form-control form-control-sm op-code" value="${esc(o.icd9cm || '')}" placeholder="ICD-9-CM"></td>
        <td><input type="text" class="form-control form-control-sm op-name" value="${esc(o.icd9name || '')}" placeholder="ชื่อหัตถการ"></td>
        <td><input type="number" class="form-control form-control-sm op-qty" value="${o.qty || 1}" style="width:65px;"></td>
        <td><input type="number" class="form-control form-control-sm op-chg" value="${o.charge_override ?? ''}" placeholder="ราคา"></td>
        <td><select class="form-control form-control-sm op-gen">
          <option value="ALL" ${o.gender === 'ALL' ? 'selected' : ''}>ทุกเพศ</option>
          <option value="1" ${o.gender === '1' ? 'selected' : ''}>ชาย</option>
          <option value="2" ${o.gender === '2' ? 'selected' : ''}>หญิง</option>
        </select></td>
        <td class="text-center"><button type="button" class="btn btn-xs btn-outline-danger btn-rm-row"><i class="fas fa-times"></i></button></td>
      </tr>`);
      $tr.find('.btn-rm-row').on('click', () => $tr.remove());
      $('#ap-oprt-rows').append($tr);
    },

    async saveRule() {
      const ruleId = $('#ap-rule-id').val();
      const dx = [];
      $('#ap-dx-rows tr').each(function () {
        const icd10 = $(this).find('.dx-code').val().trim();
        if (icd10) dx.push({ icd10, is_primary: Number($(this).find('.dx-pri').val()), gender: $(this).find('.dx-gen').val() });
      });
      const labs = [];
      $('#ap-lab-rows tr').each(function () {
        const labcode = $(this).find('.lb-code').val().trim();
        if (labcode) labs.push({
          labcode,
          gender: $(this).find('.lb-gen').val(),
          age_min_months: $(this).find('.lb-min').val() === '' ? null : Number($(this).find('.lb-min').val()),
          age_max_months: $(this).find('.lb-max').val() === '' ? null : Number($(this).find('.lb-max').val()),
          cooldown_type: $(this).find('.lb-cd-type').val(),
          cooldown_value: Number($(this).find('.lb-cd-val').val() || 0),
          history_labcodes: $(this).find('.lb-hist').val().trim() || null,
        });
      });
      const oprt = [];
      $('#ap-oprt-rows tr').each(function () {
        const icd9cm = $(this).find('.op-code').val().trim();
        if (icd9cm) oprt.push({
          icd9cm,
          icd9name: $(this).find('.op-name').val().trim(),
          qty: Number($(this).find('.op-qty').val() || 1),
          charge_override: $(this).find('.op-chg').val() === '' ? null : Number($(this).find('.op-chg').val()),
          gender: $(this).find('.op-gen').val(),
        });
      });

      const body = {
        rule_name: $('#ap-rule-name').val().trim(),
        priority: Number($('#ap-rule-priority').val() || 10),
        age_min_months: Number($('#ap-rule-age-min').val() || 0),
        age_max_months: $('#ap-rule-age-max').val() === '' ? null : Number($('#ap-rule-age-max').val()),
        gender: $('#ap-rule-gender').val(),
        cc_text: $('#ap-rule-cc').val(),
        pi_text: $('#ap-rule-pi').val(),
        pe_text: $('#ap-rule-pe').val(),
        advice_text: $('#ap-rule-advice').val().trim(),
        dx,
        labs,
        oprt,
      };

      try {
        if (ruleId) {
          await api({ url: `/admin/api/auto_patterns/rules/${ruleId}`, method: 'PUT', data: JSON.stringify(body) });
          toastOk('อัปเดตกฎเรียบร้อย');
        } else {
          await api({ url: `/admin/api/auto_patterns/${this.selectedPatternId}/rules`, method: 'POST', data: JSON.stringify(body) });
          toastOk('เพิ่มกฎใหม่เรียบร้อย');
        }
        $('#apRuleModal').modal('hide');
        await this.selectPattern(this.selectedPatternId);
        await this.loadPatterns();
      } catch (e) {
        toastErr(e.responseJSON?.error || 'บันทึกกฎไม่สำเร็จ');
      }
    },

    /* ---------------- Dry-Run Simulator ---------------- */
    openSimModal(patternId) {
      $('#ap-sim-pattern-id').val(patternId);
      $('#ap-sim-result').html('<div class="text-muted text-center py-3">กรอก HN จริง หรือ อายุ + เพศ แล้วกด <b>"ทดสอบจำลอง"</b> (ไม่มีการบันทึกลงฐานข้อมูล)</div>');
      $('#apSimModal').modal('show');
    },

    async runSimulation() {
      const patternId = Number($('#ap-sim-pattern-id').val());
      const hn = $('#ap-sim-hn').val().trim();
      const body = hn
        ? { hn }
        : {
            age_years: $('#ap-sim-age-y').val() !== '' ? Number($('#ap-sim-age-y').val()) : undefined,
            age_months: $('#ap-sim-age-m').val() !== '' ? Number($('#ap-sim-age-m').val()) : undefined,
            gender: $('#ap-sim-gender').val(),
          };
      try {
        const res = await api({ url: `/admin/api/auto_patterns/${patternId}/simulate`, method: 'POST', data: JSON.stringify(body) });
        const ev = res.evaluation;
        if (!ev.matched) {
          $('#ap-sim-result').html(`<div class="alert alert-warning mb-0">ไม่พบกฎที่ตรงกับอายุ ${ev.ageMonths} เดือน / เพศ ${ev.gender === '2' ? 'หญิง' : 'ชาย'}</div>`);
          return;
        }
        const labsOk = ev.labsToInsert.length
          ? ev.labsToInsert.map(l => `<li><b>${esc(l.labcode)}</b> ${esc(l.labname)} — <span class="text-success">${Number(l.price).toFixed(2)} บ.</span></li>`).join('')
          : '<li class="text-muted">ไม่มี Lab ที่ต้องส่ง</li>';
        const labsSkip = ev.labsSkipped.length
          ? ev.labsSkipped.map(l => `<li class="text-danger"><b>${esc(l.labcode)}</b> ${esc(l.labname)} — ${esc(l.reason)}</li>`).join('')
          : '<li class="text-muted">ไม่มีรายการที่ถูกข้าม</li>';

        $('#ap-sim-result').html(`
          <div class="alert alert-success py-2 mb-2">
            <b>จับคู่ได้:</b> ${esc(ev.matchedRule.rule_name)} | สิทธิ์: <b>${esc(ev.effectivePttype)}</b> | ovstost: <b>${esc(res.pattern.auto_ovstost)}</b> | ยอดรวม incoth: <b>${Number(ev.totalIncoth).toFixed(2)} บาท</b>
          </div>
          <div class="row small">
            <div class="col-md-6">
              <b>ICD-10 (${ev.dxList.length}):</b><br>
              ${ev.dxList.map(d => `<span class="badge ${d.cnt ? 'badge-primary' : 'badge-light border'} mr-1">${esc(d.icd10)}</span> ${esc(d.icd10name)}`).join('<br>')}
              <hr class="my-2">
              <b>C.C. (symptm):</b><br>${ev.ccLines.map(x => `<code>${esc(x)}</code>`).join('<br>')}
              <br><b>P.I. (pillness):</b><br>${ev.piLines.map(x => `• ${esc(x)}`).join('<br>')}
              <br><b>P.E. (sign):</b><br>${ev.peLines.map(x => `• ${esc(x)}`).join('<br>')}
            </div>
            <div class="col-md-6">
              <b>Lab ที่จะสั่ง (lbbk + incoth):</b><ul class="pl-3 mb-2">${labsOk}</ul>
              <b>Lab ที่ถูกข้าม (เงื่อนไขเพศ/อายุ/ประวัติ):</b><ul class="pl-3 mb-0">${labsSkip}</ul>
            </div>
          </div>
        `);
      } catch (e) {
        toastErr(e.responseJSON?.error || 'ทดสอบไม่สำเร็จ');
      }
    },

    /* ---------------- Logs Modal ---------------- */
    async openLogsModal() {
      try {
        const d = await api({ url: '/admin/api/auto_patterns/logs?limit=50', method: 'GET' });
        const rows = d.rows || [];
        $('#ap-logs-tbody').html(!rows.length
          ? '<tr><td colspan="7" class="text-center text-muted py-3">ยังไม่มีประวัติการรันอัตโนมัติ</td></tr>'
          : rows.map(r => {
              let labs = [];
              let skipped = [];
              try { labs = JSON.parse(r.inserted_labs_json || '[]'); } catch (_) {}
              try { skipped = JSON.parse(r.skipped_labs_json || '[]'); } catch (_) {}
              const badge = r.status === 'SUCCESS' ? 'badge-success' : (r.status === 'SKIPPED' ? 'badge-warning' : 'badge-danger');
              return `<tr>
                <td class="small text-nowrap">${esc(fmtDT(r.created_at))}</td>
                <td><b>${esc(r.vn)}</b><div class="small text-muted">HN: ${esc(r.hn)}</div></td>
                <td>${esc(r.cln)} / ${esc(r.pttype || '-')}</td>
                <td class="small">${esc(r.rule_name || '-')}</td>
                <td class="small">${labs.map(l => esc(l.labcode)).join(', ') || '-'}${skipped.length ? `<div class="text-danger">ข้าม: ${skipped.length}</div>` : ''}</td>
                <td class="text-right">${Number(r.total_incoth || 0).toFixed(2)}</td>
                <td><span class="badge ${badge}">${esc(r.status)}</span></td>
              </tr>`;
            }).join(''));
        $('#apLogsModal').modal('show');
      } catch (e) {
        toastErr(e.responseJSON?.error || 'โหลดประวัติไม่สำเร็จ');
      }
    },
  };

  window.AUTO_PATTERN = AP;
})();
