/* ============================================================
   KIOS Admin — รายงานการรับบริการ & วิเคราะห์ภาระงานหน้างาน
   - Multi-Horizon Averages: 1 เดือน / 3 เดือน / 6 เดือน
   - Hourly Breakdown + Operational Load Heatmap (Day x Hour)
   - Per-Kiosk Utilization & Clinic Pareto 80/20
   - Dedicated Separate Report: การลงทะเบียนโดยเจ้าหน้าที่
============================================================ */
window.SERVICE_REPORT = (function () {
  const THAI_MONTHS_SHORT = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
  ];

  let mounted = false;
  const state = {
    tab: 'overview', // 'overview' | 'time' | 'kiosk_clinic' | 'staff' | 'services' | 'ins_group'
    range: '1m', // '1m' | '3m' | '6m' | 'custom'
    startDate: '',
    endDate: '',
    cln: 'ALL',
    kiosk: 'ALL',
    insGroup: 'ALL',
    channel: 'all', // 'all' | 'kiosk' | 'staff'
    excludeHolidays: true,
    hourStackMode: 'type', // 'type' | 'channel'
    kioskHeatmapMode: 'matrix', // 'matrix' | 'by_kiosk'
    kioskHeatScale: 'relative', // 'relative' | 'capacity'
    heatmapApptFilter: 'all', // 'all' | 'slot' | 'normalAppt' | 'walkin'
    heatmapStatMode: 'avg', // 'avg' | 'p90' | 'max'
    svcSource: 'actual', // 'actual' | 'scheduled'
    svcMetric: 'avg', // 'avg' | 'total'
    staffSearch: '',
    data: null,
    loading: false,
  };

  function escHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('th-TH');
  }

  function fmtDec(n) {
    return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function fmtThaiDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return ymd || '-';
    const [y, m, d] = String(ymd).split('-').map(Number);
    return `${d} ${THAI_MONTHS_SHORT[m - 1] || m} ${y + 543}`;
  }

  function niceMax(val) {
    if (!val || val <= 0) return 10;
    const exp = Math.pow(10, Math.floor(Math.log10(val)));
    const frac = val / exp;
    let nice = 1;
    if (frac <= 1) nice = 1;
    else if (frac <= 2) nice = 2;
    else if (frac <= 2.5) nice = 2.5;
    else if (frac <= 5) nice = 5;
    else nice = 10;
    return Math.ceil(nice * exp);
  }

  function renderTrendBadge(val, titleText) {
    if (val === null || val === undefined) return '<span class="sr-trend sr-trend-flat">-</span>';
    const sign = val > 0 ? '+' : '';
    const cls = val > 2 ? 'sr-trend-up' : (val < -2 ? 'sr-trend-down' : 'sr-trend-flat');
    const arrow = val > 2 ? '▲' : (val < -2 ? '▼' : '•');
    return `<span class="sr-trend ${cls}" title="${escHtml(titleText || '')}">${arrow} ${sign}${val}%</span>`;
  }

  function buildDonutSvg(segments, centerLabel, centerValue) {
    const size = 168;
    const cx = size / 2;
    const cy = size / 2;
    const r = 58;
    const strokeW = 22;
    const circ = 2 * Math.PI * r;
    const total = segments.reduce((s, x) => s + Number(x.value || 0), 0);

    let offset = 0;
    const arcs = total > 0
      ? segments.map((seg) => {
          const val = Number(seg.value || 0);
          if (val <= 0) return '';
          const frac = val / total;
          const dash = frac * circ;
          const gap = Math.max(0, circ - dash);
          const rot = (offset / total) * 360 - 90;
          offset += val;
          return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${seg.color}" stroke-width="${strokeW}"
            stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}"
            transform="rotate(${rot.toFixed(2)} ${cx} ${cy})"
            class="sr-donut-seg"
            data-tip="${escHtml(`${seg.label}: ${fmtNum(val)} ราย (${((val / total) * 100).toFixed(1)}%)`)}"/>`;
        }).join('')
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="${strokeW}"/>`;

    return `
      <svg viewBox="0 0 ${size} ${size}" class="sr-donut-svg">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#f1f5f9" stroke-width="${strokeW}"/>
        ${arcs}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="16" font-weight="700" fill="var(--text, #0f172a)">${escHtml(centerValue)}</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="10.5" fill="var(--muted, #64748b)">${escHtml(centerLabel)}</text>
      </svg>
    `;
  }

  function buildHourlyStackedSvg(byHour, stackMode, workdays) {
    const W = 960;
    const H = 300;
    const padL = 56;
    const padR = 54;
    const padT = 28;
    const padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxTotal = niceMax(Math.max(...byHour.map(h => h.total), 0));
    const maxAvg = niceMax(Math.max(...byHour.map(h => h.avgPerWorkday), 0));
    const ticks = 4;

    const gridLines = [];
    for (let i = 0; i <= ticks; i++) {
      const val = (maxTotal / ticks) * i;
      const avgVal = (maxAvg / ticks) * i;
      const y = padT + plotH - (val / maxTotal) * plotH;
      gridLines.push(`
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${fmtNum(Math.round(val))}</text>
        <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#d97706">${fmtDec(avgVal)}</text>
      `);
    }

    const n = byHour.length || 1;
    const step = plotW / n;
    const barW = Math.max(18, Math.min(44, step * 0.62));
    const peakVal = Math.max(...byHour.map(h => h.total), 0);

    const avgPoints = [];
    const bars = byHour.map((h, idx) => {
      const cx = padL + idx * step + step / 2;
      const bx = cx - barW / 2;
      const isPeak = peakVal > 0 && h.total === peakVal;

      const segs = stackMode === 'channel'
        ? [
            { val: h.kiosk, color: '#0ea5e9' },
            { val: h.staff, color: '#8b5cf6' },
          ]
        : [
            { val: h.slot, color: '#10b981' },
            { val: h.normalAppt, color: '#3b82f6' },
            { val: h.walkin, color: '#f59e0b' },
          ];

      let curY = padT + plotH;
      const rects = segs.map((s) => {
        if (!s.val) return '';
        const sh = (s.val / maxTotal) * plotH;
        curY -= sh;
        return `<rect x="${bx}" y="${curY}" width="${barW}" height="${Math.max(1.5, sh)}" fill="${s.color}" rx="1.5"/>`;
      }).join('');

      const avgY = padT + plotH - (h.avgPerWorkday / maxAvg) * plotH;
      avgPoints.push({ cx, y: avgY });

      const tipText = [
        `<b>${escHtml(h.rangeLabel)}</b> (${h.sharePct}% ของยอดรวม)`,
        `รวมทั้งหมด: <b>${fmtNum(h.total)}</b> ราย • เฉลี่ย <b>${fmtDec(h.avgPerWorkday)}</b> ราย/วันทำการ`,
        `• นัด Slot Time: ${fmtNum(h.slot)} | นัดปกติ: ${fmtNum(h.normalAppt)} | Walk-in: ${fmtNum(h.walkin)}`,
        `• ตู้ Kiosk: ${fmtNum(h.kiosk)} | เจ้าหน้าที่: ${fmtNum(h.staff)}`,
      ].join('<br>');

      return `
        <g class="sr-chart-hit" data-tip-html="${escHtml(tipText)}">
          ${isPeak ? `<rect x="${padL + idx * step + 2}" y="${padT}" width="${step - 4}" height="${plotH}" fill="rgba(239,68,68,0.07)" rx="4"/>` : ''}
          <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 26}" fill="transparent"/>
          ${rects}
          ${h.total > 0 ? `<text x="${cx}" y="${Math.max(padT - 5, curY - 5)}" text-anchor="middle" font-size="10" font-weight="700" fill="${isPeak ? '#dc2626' : '#334155'}">${h.total >= 1000 ? `${(h.total / 1000).toFixed(1)}k` : fmtNum(h.total)}</text>` : ''}
          <text x="${cx}" y="${padT + plotH + 17}" text-anchor="middle" font-size="10.5" font-weight="${isPeak ? '700' : '600'}" fill="${isPeak ? '#dc2626' : '#334155'}">${escHtml(h.label)}</text>
          ${isPeak ? `<text x="${cx}" y="${padT + plotH + 31}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#dc2626">PEAK</text>` : ''}
        </g>
      `;
    }).join('');

    const linePath = avgPoints.length > 1
      ? avgPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : '';
    const dots = avgPoints.map(p =>
      `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="#fff" stroke="#d97706" stroke-width="2" pointer-events="none"/>`
    ).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
        ${gridLines.join('')}
        ${bars}
        ${linePath ? `<path d="${linePath}" fill="none" stroke="#d97706" stroke-width="2" stroke-dasharray="4,2" pointer-events="none"/>` : ''}
        ${dots}
        <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">ยอดรวม (ราย)</text>
        <text x="${W - padR}" y="14" text-anchor="end" font-size="10.5" font-weight="700" fill="#d97706">เฉลี่ย/วันทำการ (${workdays} วัน)</text>
      </svg>
    `;
  }

  function buildMonthlyTrendSvg(monthlyTrend) {
    const W = 940;
    const H = 265;
    const padL = 56;
    const padR = 54;
    const padT = 26;
    const padB = 38;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxTotal = niceMax(Math.max(...monthlyTrend.map(m => m.total), 0));
    const maxAvg = niceMax(Math.max(...monthlyTrend.map(m => m.avgPerActiveDay), 0));
    const ticks = 4;

    const gridLines = [];
    for (let i = 0; i <= ticks; i++) {
      const val = (maxTotal / ticks) * i;
      const avgVal = (maxAvg / ticks) * i;
      const y = padT + plotH - (val / maxTotal) * plotH;
      gridLines.push(`
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${fmtNum(Math.round(val))}</text>
        <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#0f766e">${fmtDec(avgVal)}</text>
      `);
    }

    const n = monthlyTrend.length || 1;
    const step = plotW / n;
    const barW = Math.max(24, Math.min(54, step * 0.52));
    const pts = [];

    const bars = monthlyTrend.map((m, idx) => {
      const cx = padL + idx * step + step / 2;
      const bx = cx - barW / 2;

      const kH = maxTotal > 0 ? (m.kiosk / maxTotal) * plotH : 0;
      const sH = maxTotal > 0 ? (m.staff / maxTotal) * plotH : 0;
      const kY = padT + plotH - kH;
      const sY = kY - sH;

      const avgY = padT + plotH - (m.avgPerActiveDay / maxAvg) * plotH;
      pts.push({ cx, y: avgY });

      const tipHtml = [
        `<b>${escHtml(m.fullLabel)}</b> (${m.activeDays} วันที่มีข้อมูล)`,
        `ยอดรวม: <b>${fmtNum(m.total)}</b> ราย • เฉลี่ย <b>${fmtDec(m.avgPerActiveDay)}</b> ราย/วัน`,
        `• ตู้ Kiosk: ${fmtNum(m.kiosk)} (${m.kioskPct}%) | เจ้าหน้าที่: ${fmtNum(m.staff)}`,
        `• นัด Slot: ${fmtNum(m.slot)} (${m.slotPct}%) | นัดปกติ: ${fmtNum(m.normalAppt)} | Walk-in: ${fmtNum(m.walkin)}`,
      ].join('<br>');

      return `
        <g class="sr-chart-hit" data-tip-html="${escHtml(tipHtml)}">
          <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 22}" fill="transparent"/>
          ${sH > 0 ? `<rect x="${bx}" y="${sY}" width="${barW}" height="${Math.max(1.5, sH)}" fill="#8b5cf6" rx="2"/>` : ''}
          ${kH > 0 ? `<rect x="${bx}" y="${kY}" width="${barW}" height="${Math.max(1.5, kH)}" fill="#0ea5e9" rx="2"/>` : ''}
          <text x="${cx}" y="${Math.max(padT - 5, sY - 6)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#334155">${fmtNum(m.total)}</text>
          <text x="${cx}" y="${padT + plotH + 18}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${escHtml(m.label)}</text>
        </g>
      `;
    }).join('');

    const linePath = pts.length > 1
      ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : '';
    const dots = pts.map(p =>
      `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="#fff" stroke="#0f766e" stroke-width="2.2" pointer-events="none"/>`
    ).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
        ${gridLines.join('')}
        ${bars}
        ${linePath ? `<path d="${linePath}" fill="none" stroke="#0f766e" stroke-width="2.2" pointer-events="none"/>` : ''}
        ${dots}
        <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">ยอดรับบริการรายเดือน (ราย)</text>
        <text x="${W - padR}" y="14" text-anchor="end" font-size="10.5" font-weight="700" fill="#0f766e">เฉลี่ย/วัน (เส้น)</text>
      </svg>
    `;
  }

  function buildParetoSvg(byClinic) {
    const top = byClinic.slice(0, 12);
    if (!top.length) return '<div class="text-muted text-center py-4">ไม่มีข้อมูลคลินิกในช่วงเวลานี้</div>';

    const W = 940;
    const H = 295;
    const padL = 56;
    const padR = 50;
    const padT = 26;
    const padB = 68;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxTotal = niceMax(Math.max(...top.map(c => c.total), 0));
    const ticks = 4;
    const gridLines = [];
    for (let i = 0; i <= ticks; i++) {
      const val = (maxTotal / ticks) * i;
      const pctVal = (100 / ticks) * i;
      const y = padT + plotH - (val / maxTotal) * plotH;
      gridLines.push(`
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b">${fmtNum(Math.round(val))}</text>
        <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#e11d48">${Math.round(pctVal)}%</text>
      `);
    }

    const y80 = padT + plotH - 0.8 * plotH;
    const n = top.length;
    const step = plotW / n;
    const barW = Math.max(20, Math.min(44, step * 0.6));
    const pts = [];

    const bars = top.map((c, idx) => {
      const cx = padL + idx * step + step / 2;
      const bx = cx - barW / 2;

      const kH = maxTotal > 0 ? (c.kiosk / maxTotal) * plotH : 0;
      const sH = maxTotal > 0 ? (c.staff / maxTotal) * plotH : 0;
      const kY = padT + plotH - kH;
      const sY = kY - sH;

      const py = padT + plotH - (Math.min(100, c.cumPct) / 100) * plotH;
      pts.push({ cx, y: py });

      const shortName = c.clinicName.length > 13 ? `${c.clinicName.slice(0, 12)}…` : c.clinicName;
      const tipHtml = [
        `<b>${escHtml(c.clinicName)}</b> (${escHtml(c.cln)})`,
        `ยอดรวม: <b>${fmtNum(c.total)}</b> ราย (${c.sharePct}% • สะสม ${c.cumPct}%)`,
        `• ตู้ Kiosk: ${fmtNum(c.kiosk)} (${c.kioskPct}%) | เจ้าหน้าที่: ${fmtNum(c.staff)} (${c.staffPct}%)`,
        `• นัด Slot: ${fmtNum(c.slot)} | นัดปกติ: ${fmtNum(c.normalAppt)} | Walk-in: ${fmtNum(c.walkin)}`,
        `• เฉลี่ย/วันทำการ: 1ด.=${fmtDec(c.avg1m)} | 3ด.=${fmtDec(c.avg3m)} | 6ด.=${fmtDec(c.avg6m)}`,
      ].join('<br>');

      return `
        <g class="sr-chart-hit" data-tip-html="${escHtml(tipHtml)}">
          <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 46}" fill="transparent"/>
          ${sH > 0 ? `<rect x="${bx}" y="${sY}" width="${barW}" height="${Math.max(1.5, sH)}" fill="#8b5cf6" rx="2"/>` : ''}
          ${kH > 0 ? `<rect x="${bx}" y="${kY}" width="${barW}" height="${Math.max(1.5, kH)}" fill="#0ea5e9" rx="2"/>` : ''}
          <text x="${cx}" y="${Math.max(padT - 4, sY - 5)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#334155">${c.total >= 1000 ? `${(c.total / 1000).toFixed(1)}k` : fmtNum(c.total)}</text>
          <text x="${cx}" y="${padT + plotH + 14}" text-anchor="end" font-size="10" font-weight="600" fill="#334155" transform="rotate(-24 ${cx} ${padT + plotH + 14})">${escHtml(shortName)}</text>
        </g>
      `;
    }).join('');

    const linePath = pts.length > 1
      ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : '';
    const dots = pts.map(p =>
      `<circle cx="${p.cx.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="#fff" stroke="#e11d48" stroke-width="2" pointer-events="none"/>`
    ).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
        ${gridLines.join('')}
        <line x1="${padL}" y1="${y80}" x2="${W - padR}" y2="${y80}" stroke="#e11d48" stroke-width="1.2" stroke-dasharray="5,4" opacity="0.65"/>
        <text x="${W - padR - 4}" y="${y80 - 4}" text-anchor="end" font-size="9.5" font-weight="700" fill="#e11d48">เส้น Pareto 80%</text>
        ${bars}
        ${linePath ? `<path d="${linePath}" fill="none" stroke="#e11d48" stroke-width="2.2" pointer-events="none"/>` : ''}
        ${dots}
        <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">จำนวนรับบริการ (Kiosk + เจ้าหน้าที่)</text>
        <text x="${W - padR}" y="14" text-anchor="end" font-size="10.5" font-weight="700" fill="#e11d48">สัดส่วนสะสม (%)</text>
      </svg>
    `;
  }

  function heatCellBg(val, maxVal) {
    if (!val || !maxVal) return '#f8fafc';
    const ratio = Math.min(1, val / maxVal);
    if (ratio >= 0.8) return '#dc2626';
    if (ratio >= 0.6) return '#f97316';
    if (ratio >= 0.4) return '#facc15';
    if (ratio >= 0.2) return '#86efac';
    return '#dcfce7';
  }

  function heatCellColor(val, maxVal) {
    if (!val || !maxVal) return '#94a3b8';
    return (val / maxVal) >= 0.6 ? '#ffffff' : '#0f172a';
  }

  function kioskCapacityBg(val) {
    if (!val || val <= 0) return '#f8fafc';
    if (val > 40) return '#dc2626';
    if (val > 30) return '#f97316';
    if (val > 20) return '#facc15';
    if (val > 10) return '#86efac';
    return '#dcfce7';
  }

  function kioskCapacityColor(val) {
    if (!val || val <= 0) return '#94a3b8';
    return val > 30 ? '#ffffff' : '#0f172a';
  }

  function formatPace(perHour) {
    if (!perHour || perHour <= 0) return '-';
    const mins = 60 / perHour;
    if (mins < 1) return `~${Math.round(mins * 60)} วินาที/ราย`;
    return `~${mins.toFixed(1)} นาที/ราย`;
  }

  function getHeatVal(cell, denomDays, allowPeakStats = true) {
    if (!cell) return 0;
    if (state.heatmapApptFilter !== 'all') {
      const cnt = Number(cell[state.heatmapApptFilter] || 0);
      return denomDays > 0 ? Number((cnt / denomDays).toFixed(1)) : 0;
    }
    if (allowPeakStats && state.heatmapStatMode === 'p90') return Number(cell.p90 || 0);
    if (allowPeakStats && state.heatmapStatMode === 'max') return Number(cell.max || 0);
    return Number(cell.avg || 0);
  }

  function getHeatStatLabel(allowPeakStats = true) {
    const apptLabels = { all: 'ทุกประเภทนัด', slot: 'เฉพาะนัด Slot', normalAppt: 'เฉพาะนัดปกติ', walkin: 'เฉพาะ Walk-in' };
    const apptTxt = apptLabels[state.heatmapApptFilter] || 'ทุกประเภทนัด';
    if (state.heatmapApptFilter !== 'all' || !allowPeakStats || state.heatmapStatMode === 'avg') {
      return `ค่าเฉลี่ย/วัน (${apptTxt})`;
    }
    return state.heatmapStatMode === 'p90' ? 'วันพีค P90 (ราย/ชม.)' : 'สูงสุด Max (ราย/ชม.)';
  }

  function renderHeatControlsHtml(allowPeakStats = true) {
    return `
      <div class="d-flex align-items-center flex-wrap" style="gap:6px;">
        <div class="sr-seg-group sr-hm-appt-seg">
          <button type="button" class="sr-seg-btn ${state.heatmapApptFilter === 'all' ? 'active' : ''}" data-hmappt="all">ทั้งหมด</button>
          <button type="button" class="sr-seg-btn ${state.heatmapApptFilter === 'slot' ? 'active' : ''}" data-hmappt="slot">นัด Slot</button>
          <button type="button" class="sr-seg-btn ${state.heatmapApptFilter === 'normalAppt' ? 'active' : ''}" data-hmappt="normalAppt">นัดปกติ</button>
          <button type="button" class="sr-seg-btn ${state.heatmapApptFilter === 'walkin' ? 'active' : ''}" data-hmappt="walkin">Walk-in</button>
        </div>
        ${allowPeakStats && state.heatmapApptFilter === 'all' ? `
          <div class="sr-seg-group sr-hm-stat-seg">
            <button type="button" class="sr-seg-btn ${state.heatmapStatMode === 'avg' ? 'active' : ''}" data-hmstat="avg">เฉลี่ย/วัน</button>
            <button type="button" class="sr-seg-btn ${state.heatmapStatMode === 'p90' ? 'active' : ''}" data-hmstat="p90" title="90th Percentile — ความหนาแน่นในวันพีค (9 ใน 10 วันไม่เกินค่านี้)">พีค P90</button>
            <button type="button" class="sr-seg-btn ${state.heatmapStatMode === 'max' ? 'active' : ''}" data-hmstat="max" title="ยอดสูงสุดที่เคยเกิดขึ้นใน 1 วัน">สูงสุด Max</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderOverviewTab(d) {
    const b1 = d.benchmarks['1m'];
    const b3 = d.benchmarks['3m'];
    const b6 = d.benchmarks['6m'];
    const cur = d.benchmarks[d.range];
    const hl = d.highlights;

    const typeDonut = buildDonutSvg([
      { label: 'นัด Slot Time', value: cur.slot, color: '#10b981' },
      { label: 'นัดปกติ (HI เดิม)', value: cur.normalAppt, color: '#3b82f6' },
      { label: 'Walk-in / ไม่พบนัด', value: cur.walkin, color: '#f59e0b' },
    ], 'รับบริการรวม', fmtNum(cur.total));

    const chDonut = buildDonutSvg([
      { label: 'ตู้ Kiosk อัตโนมัติ', value: cur.kiosk, color: '#0ea5e9' },
      { label: 'เจ้าหน้าที่ลงทะเบียน', value: cur.staff, color: '#8b5cf6' },
    ], 'สัดส่วน Kiosk', `${cur.kioskPct}%`);

    return `
      <div class="row">
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#0ea5e9;">
            <div class="sr-kpi-label">ยอดรับบริการรวม (${escHtml(cur.label)})</div>
            <div class="sr-kpi-val">${fmtNum(cur.total)}</div>
            <div class="sr-kpi-sub">เฉลี่ย <b>${fmtDec(cur.avgPerWorkday)}</b> ราย/วันทำการ ${renderTrendBadge(d.trends.avg1mVs6m, 'เทียบค่าเฉลี่ย 1 เดือน กับ 6 เดือน')}</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#10b981;">
            <div class="sr-kpi-label">สัดส่วนตามประเภทนัด</div>
            <div class="d-flex align-items-baseline" style="gap:8px; flex-wrap:wrap;">
              <div class="sr-kpi-val" style="color:#059669;">${cur.slotPct}%</div>
              <span class="small text-muted">นัด Slot (${fmtNum(cur.slot)})</span>
            </div>
            <div class="sr-kpi-sub">นัดปกติ ${cur.normalApptPct}% • Walk-in ${cur.walkinPct}%</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#3b82f6;">
            <div class="sr-kpi-label">ช่องทางลงทะเบียน (Kiosk vs จนท.)</div>
            <div class="d-flex align-items-baseline" style="gap:8px; flex-wrap:wrap;">
              <div class="sr-kpi-val" style="color:#0284c7;">${cur.kioskPct}%</div>
              <span class="small text-muted">ตู้ Kiosk</span>
            </div>
            <div class="sr-kpi-sub">เจ้าหน้าที่ลงทะเบียน ${cur.staffPct}% (${fmtNum(cur.staff)} ราย)</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#ef4444;">
            <div class="sr-kpi-label">ช่วงเวลาหนาแน่นสูงสุด (Peak Hour)</div>
            <div class="d-flex align-items-baseline" style="gap:8px;">
              <div class="sr-kpi-val" style="color:#dc2626;">${hl.peakHour ? escHtml(hl.peakHour.label) : '-'}</div>
              <span class="badge badge-danger">${hl.peakHour ? `${hl.peakHour.sharePct}%` : '0%'}</span>
            </div>
            <div class="sr-kpi-sub">${hl.peakHour ? `เฉลี่ย ${fmtDec(hl.peakHour.avgPerWorkday)} ราย/วัน • คลินิกสูงสุด: ${escHtml(hl.topClinic?.clinicName || '-')}` : '-'}</div>
          </div>
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-balance-scale mr-1 text-primary"></i>
            <b>ตารางเปรียบเทียบค่าเฉลี่ยย้อนหลัง 1 เดือน / 3 เดือน / 6 เดือน (Multi-Horizon Benchmark)</b>
            <div class="small text-muted font-weight-normal">คำนวณค่าเฉลี่ยต่อวันทำการ (ตัดเสาร์-อาทิตย์ และวันหยุดในตาราง hi.holiday) เพื่อสะท้อนปริมาณงานหน้างานจริง</div>
          </div>
          <span class="badge badge-info px-2 py-1">1M vs 3M: ${d.trends.avg1mVs3m !== null ? `${d.trends.avg1mVs3m > 0 ? '+' : ''}${d.trends.avg1mVs3m}%` : '-'}</span>
        </div>
        <div class="card-body p-0 table-responsive">
          <table class="sr-table">
            <thead>
              <tr>
                <th>ช่วงเวลาวิเคราะห์</th>
                <th class="num">วันทำการ</th>
                <th class="num">ยอดรวม (ราย)</th>
                <th class="num">เฉลี่ย / วันทำการ</th>
                <th class="num">นัด Slot / วัน</th>
                <th class="num">นัดปกติ / วัน</th>
                <th class="num">Walk-in / วัน</th>
                <th class="num">ตู้ Kiosk / วัน</th>
                <th class="num">เจ้าหน้าที่ / วัน</th>
                <th class="num">สัดส่วน Kiosk</th>
              </tr>
            </thead>
            <tbody>
              ${[
                { key: '1m', b: b1 },
                { key: '3m', b: b3 },
                { key: '6m', b: b6 },
              ].map(({ key, b }) => `
                <tr class="${key === d.range ? 'sr-row-active' : ''}">
                  <td>
                    <b>${escHtml(b.label)}</b>
                    <div class="text-muted" style="font-size:0.75rem;">${fmtThaiDate(b.startDate)} – ${fmtThaiDate(b.endDate)}</div>
                  </td>
                  <td class="num sr-mono">${b.workdays} วัน</td>
                  <td class="num sr-mono"><b>${fmtNum(b.total)}</b></td>
                  <td class="num sr-mono"><b style="color:var(--primary);">${fmtDec(b.avgPerWorkday)}</b></td>
                  <td class="num sr-mono" style="color:#059669;">${fmtDec(b.avgSlotPerWorkday)} <span class="text-muted" style="font-size:0.74rem;">(${b.slotPct}%)</span></td>
                  <td class="num sr-mono" style="color:#2563eb;">${fmtDec(b.avgNormalApptPerWorkday)} <span class="text-muted" style="font-size:0.74rem;">(${b.normalApptPct}%)</span></td>
                  <td class="num sr-mono" style="color:#d97706;">${fmtDec(b.avgWalkinPerWorkday)} <span class="text-muted" style="font-size:0.74rem;">(${b.walkinPct}%)</span></td>
                  <td class="num sr-mono" style="color:#0284c7;">${fmtDec(b.avgKioskPerWorkday)}</td>
                  <td class="num sr-mono" style="color:#7c3aed;">${fmtDec(b.avgStaffPerWorkday)}</td>
                  <td class="num"><span class="badge ${b.kioskPct >= 50 ? 'badge-success' : 'badge-primary'}">${b.kioskPct}%</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="row">
        <div class="col-lg-6 mb-3">
          <div class="card h-100 mb-0">
            <div class="card-header"><i class="fas fa-chart-pie mr-1 text-success"></i> สัดส่วนแยกตามประเภทการรับบริการ (${escHtml(cur.label)})</div>
            <div class="card-body sr-donut-layout">
              ${typeDonut}
              <div class="sr-donut-legend">
                <div class="sr-legend-row">
                  <span class="sr-dot" style="background:#10b981;"></span>
                  <div class="sr-legend-info"><b>นัด Slot Time</b><small class="text-muted">นัดระบุช่วงเวลาในระบบ HiSlot</small></div>
                  <div class="sr-legend-val"><b>${fmtNum(cur.slot)}</b><span>${cur.slotPct}%</span></div>
                </div>
                <div class="sr-legend-row">
                  <span class="sr-dot" style="background:#3b82f6;"></span>
                  <div class="sr-legend-info"><b>นัดปกติ (HI เดิม)</b><small class="text-muted">มีใบนัดใน oapp แต่ไม่ผูก Slot</small></div>
                  <div class="sr-legend-val"><b>${fmtNum(cur.normalAppt)}</b><span>${cur.normalApptPct}%</span></div>
                </div>
                <div class="sr-legend-row">
                  <span class="sr-dot" style="background:#f59e0b;"></span>
                  <div class="sr-legend-info"><b>Walk-in / ไม่พบนัด</b><small class="text-muted">ผู้ป่วยมารับบริการทั่วไปในวัน</small></div>
                  <div class="sr-legend-val"><b>${fmtNum(cur.walkin)}</b><span>${cur.walkinPct}%</span></div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="col-lg-6 mb-3">
          <div class="card h-100 mb-0">
            <div class="card-header"><i class="fas fa-desktop mr-1 text-info"></i> สัดส่วนช่องทางการลงทะเบียน (ตู้ Kiosk vs เจ้าหน้าที่)</div>
            <div class="card-body sr-donut-layout">
              ${chDonut}
              <div class="sr-donut-legend">
                <div class="sr-legend-row">
                  <span class="sr-dot" style="background:#0ea5e9;"></span>
                  <div class="sr-legend-info"><b>ตู้ Kiosk อัตโนมัติ</b><small class="text-muted">เฉลี่ย ${fmtDec(cur.avgKioskPerWorkday)} ราย/วันทำการ</small></div>
                  <div class="sr-legend-val"><b>${fmtNum(cur.kiosk)}</b><span>${cur.kioskPct}%</span></div>
                </div>
                <div class="sr-legend-row">
                  <span class="sr-dot" style="background:#8b5cf6;"></span>
                  <div class="sr-legend-info"><b>เจ้าหน้าที่ลงทะเบียน</b><small class="text-muted">เฉลี่ย ${fmtDec(cur.avgStaffPerWorkday)} ราย/วันทำการ</small></div>
                  <div class="sr-legend-val"><b>${fmtNum(cur.staff)}</b><span>${cur.staffPct}%</span></div>
                </div>
                <button type="button" class="btn btn-sm btn-outline-primary mt-1" id="sr-jump-staff-tab">
                  <i class="fas fa-user-nurse mr-1"></i> เปิดรายงานการลงทะเบียนโดยเจ้าหน้าที่ (รายงานแยก) &rarr;
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-chart-line mr-1 text-primary"></i>
            <b>แนวโน้มการรับบริการรายเดือน ย้อนหลัง 6 เดือน (ตู้ Kiosk vs เจ้าหน้าที่ + ค่าเฉลี่ย/วัน)</b>
          </div>
          <div class="d-flex align-items-center small" style="gap:12px;">
            <span><i class="sr-dot d-inline-block mr-1" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#8b5cf6;"></i>เจ้าหน้าที่</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#0f766e;"></i>เฉลี่ย/วัน</span>
          </div>
        </div>
        <div class="card-body">
          ${buildMonthlyTrendSvg(d.monthlyTrend)}
        </div>
      </div>
    `;
  }

  function renderTimeTab(d) {
    const cur = d.benchmarks[d.range];
    const hours = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

    return `
      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-clock mr-1 text-primary"></i>
            <b>กราฟจำนวนผู้รับบริการตามช่วงเวลา (06:00 – 18:00+) — ${escHtml(cur.label)}</b>
            <div class="small text-muted font-weight-normal">ดูได้ชัดเจนว่าช่วงเวลาใดมีนัดประเภทไหนมากที่สุด พร้อมเส้นค่าเฉลี่ยต่อวันทำการ</div>
          </div>
          <div class="sr-seg-group" id="sr-hour-mode-seg">
            <button type="button" class="sr-seg-btn ${state.hourStackMode === 'type' ? 'active' : ''}" data-hmode="type">แยกประเภทนัด (Slot/ปกติ/Walk-in)</button>
            <button type="button" class="sr-seg-btn ${state.hourStackMode === 'channel' ? 'active' : ''}" data-hmode="channel">แยกช่องทาง (Kiosk/เจ้าหน้าที่)</button>
          </div>
        </div>
        <div class="card-body">
          <div class="d-flex align-items-center flex-wrap small mb-2" style="gap:14px;">
            ${state.hourStackMode === 'type' ? `
              <span><i class="sr-dot d-inline-block mr-1" style="background:#10b981;"></i>นัด Slot Time</span>
              <span><i class="sr-dot d-inline-block mr-1" style="background:#3b82f6;"></i>นัดปกติ (HI เดิม)</span>
              <span><i class="sr-dot d-inline-block mr-1" style="background:#f59e0b;"></i>Walk-in / ไม่พบนัด</span>
            ` : `
              <span><i class="sr-dot d-inline-block mr-1" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
              <span><i class="sr-dot d-inline-block mr-1" style="background:#8b5cf6;"></i>เจ้าหน้าที่ลงทะเบียน</span>
            `}
            <span><i class="sr-dot d-inline-block mr-1" style="background:#d97706;"></i>เส้นประ: ค่าเฉลี่ย/วันทำการ</span>
          </div>
          ${buildHourlyStackedSvg(d.byHour, state.hourStackMode, cur.workdays)}
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-th mr-1 text-danger"></i>
            <b>ตารางความหนาแน่นหน้างาน (Operational Load Heatmap: วันในสัปดาห์ × ช่วงเวลา)</b>
            <div class="small text-muted font-weight-normal">แสดง: <b>${escHtml(getHeatStatLabel(true))}</b> • สีแดง/ส้มคือช่วงคอขวดหน้างานที่ควรเสริมกำลังคนหรือเปิดตู้ Kiosk เพิ่ม</div>
          </div>
          <div class="d-flex align-items-center flex-wrap" style="gap:10px;">
            ${renderHeatControlsHtml(true)}
            <div class="d-flex align-items-center small" style="gap:6px;">
              <span><span class="sr-heat-swatch" style="background:#dcfce7;"></span> น้อย</span>
              <span><span class="sr-heat-swatch" style="background:#86efac;"></span> ปานกลาง</span>
              <span><span class="sr-heat-swatch" style="background:#facc15;"></span> หนาแน่น</span>
              <span><span class="sr-heat-swatch" style="background:#f97316;"></span> มาก</span>
              <span><span class="sr-heat-swatch" style="background:#dc2626;"></span> Peak</span>
            </div>
          </div>
        </div>
        <div class="card-body table-responsive">
          ${(() => {
            const hmVals = d.heatmap.flatMap(r => r.cells.map(c => getHeatVal(c, r.dCount || 1, true)));
            const hmMax = Math.max(...hmVals, 0);
            const isInt = state.heatmapApptFilter === 'all' && state.heatmapStatMode === 'max';
            return `
              <table class="sr-heatmap-table">
                <thead>
                  <tr>
                    <th style="width:68px;">วัน \\ เวลา</th>
                    ${hours.map(h => `<th>${String(h).padStart(2, '0')}:00</th>`).join('')}
                  </tr>
                </thead>
                <tbody>
                  ${d.heatmap.map(row => `
                    <tr>
                      <td class="sr-hm-day"><b>${escHtml(row.dayLabel)}</b></td>
                      ${row.cells.map(cell => {
                        const val = getHeatVal(cell, row.dCount || 1, true);
                        const bg = heatCellBg(val, hmMax);
                        const fg = heatCellColor(val, hmMax);
                        const tipHtml = [
                          `<b>วัน${escHtml(row.dayLabel)} เวลา ${String(cell.hour).padStart(2, '0')}:00 – ${String(cell.hour).padStart(2, '0')}:59</b>`,
                          `เฉลี่ย: <b>${fmtDec(cell.avg)}</b> | พีค P90: <b>${fmtDec(cell.p90 || 0)}</b> | สูงสุด: <b>${fmtNum(cell.max || 0)}</b> ราย/ชม.`,
                          `รวมสะสม: ${fmtNum(cell.total)} ราย (${row.dCount || '-'} วัน)`,
                          `• นัด Slot: ${fmtNum(cell.slot)} | นัดปกติ: ${fmtNum(cell.normalAppt)} | Walk-in: ${fmtNum(cell.walkin)}`,
                          `• Kiosk: ${fmtNum(cell.kiosk)} | เจ้าหน้าที่: ${fmtNum(cell.staff)}`,
                        ].join('<br>');
                        return `<td class="sr-hm-cell" style="background:${bg}; color:${fg};" data-tip-html="${escHtml(tipHtml)}">${val > 0 ? (isInt ? fmtNum(val) : fmtDec(val)) : '-'}</td>`;
                      }).join('')}
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            `;
          })()}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><i class="fas fa-table mr-1 text-secondary"></i> ตารางสรุปปริมาณผู้รับบริการรายชั่วโมง (${escHtml(cur.label)})</div>
        <div class="card-body p-0 table-responsive">
          <table class="sr-table">
            <thead>
              <tr>
                <th>ช่วงเวลา</th>
                <th class="num">ยอดรวม</th>
                <th class="num">สัดส่วน</th>
                <th class="num">เฉลี่ย/${escHtml(d.excludeHolidays ? 'วันทำการ' : 'วัน')}</th>
                <th class="num">พีค P90</th>
                <th class="num">สูงสุด Max</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th class="num">ตู้ Kiosk</th>
                <th class="num">เจ้าหน้าที่</th>
              </tr>
            </thead>
            <tbody>
              ${d.byHour.map(h => `
                <tr>
                  <td><b>${escHtml(h.rangeLabel)}</b></td>
                  <td class="num sr-mono"><b>${fmtNum(h.total)}</b></td>
                  <td class="num sr-mono">${h.sharePct}%</td>
                  <td class="num sr-mono" style="color:var(--primary); font-weight:700;">${fmtDec(h.avgPerWorkday)}</td>
                  <td class="num sr-mono" style="color:#ea580c; font-weight:600;">${fmtDec(h.p90 || 0)}</td>
                  <td class="num sr-mono" style="color:#dc2626; font-weight:600;">${fmtNum(h.max || 0)}</td>
                  <td class="num sr-mono" style="color:#059669;">${fmtNum(h.slot)}</td>
                  <td class="num sr-mono" style="color:#2563eb;">${fmtNum(h.normalAppt)}</td>
                  <td class="num sr-mono" style="color:#d97706;">${fmtNum(h.walkin)}</td>
                  <td class="num sr-mono" style="color:#0284c7;">${fmtNum(h.kiosk)}</td>
                  <td class="num sr-mono" style="color:#7c3aed;">${fmtNum(h.staff)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderKioskHeatmapCard(d) {
    const cur = d.benchmarks[d.range];
    const denom = cur.denomDays || cur.workdays || 1;
    const hours = Array.from({ length: 12 }, (_, i) => i + 6);
    const activeKiosks = (d.byKiosk || []).filter(k => k.total > 0 && Array.isArray(k.hourlyHeatmap));
    const displayKiosks = state.kiosk !== 'ALL'
      ? activeKiosks.filter(k => k.kioskName === state.kiosk)
      : activeKiosks;
    const isCapacity = state.kioskHeatScale === 'capacity';
    const isInt = state.kioskHeatmapMode === 'matrix' && state.heatmapApptFilter === 'all' && state.heatmapStatMode === 'max';

    let bodyHtml = '';
    if (!displayKiosks.length) {
      bodyHtml = '<div class="text-muted text-center py-4">ไม่พบข้อมูลความหนาแน่นรายจุด Kiosk ในช่วงเวลาที่เลือก</div>';
    } else if (state.kioskHeatmapMode === 'by_kiosk') {
      bodyHtml = `
        <div class="row">
          ${displayKiosks.map(k => {
            const kVals = (k.dayHeatmap || []).flatMap(r => r.cells.map(c => getHeatVal(c, r.dCount || 1, false)));
            const kMax = Math.max(...kVals, 0);
            return `
            <div class="${displayKiosks.length === 1 ? 'col-12' : 'col-xl-6'} mb-3">
              <div class="sr-kiosk-hm-box">
                <div class="sr-kiosk-hm-head">
                  <div class="sr-kiosk-hm-title">
                    <i class="fas fa-map-marker-alt text-danger mr-1"></i>
                    <b>${escHtml(k.kioskName)}</b>
                  </div>
                  <div class="d-flex align-items-center small" style="gap:8px; flex-wrap:wrap;">
                    <span class="text-muted">เฉลี่ย <b>${fmtDec(k.avgActive ?? k.avg1m)}</b> ราย/วัน</span>
                    <span class="badge badge-warning">Peak ${escHtml(k.peakHourLabel)}</span>
                  </div>
                </div>
                <div class="table-responsive">
                  <table class="sr-heatmap-table sr-heatmap-mini">
                    <thead>
                      <tr>
                        <th style="width:46px;">วัน</th>
                        ${hours.map(h => `<th>${String(h).padStart(2, '0')}</th>`).join('')}
                      </tr>
                    </thead>
                    <tbody>
                      ${(k.dayHeatmap || []).map(row => `
                        <tr>
                          <td class="sr-hm-day"><b>${escHtml(row.dayLabel)}</b></td>
                          ${row.cells.map(cell => {
                            const val = getHeatVal(cell, row.dCount || 1, false);
                            const bg = isCapacity ? kioskCapacityBg(val) : heatCellBg(val, kMax);
                            const fg = isCapacity ? kioskCapacityColor(val) : heatCellColor(val, kMax);
                            const tipHtml = [
                              `<b>${escHtml(k.kioskName)}</b>`,
                              `วัน${escHtml(row.dayLabel)} เวลา ${String(cell.hour).padStart(2, '0')}:00 – ${String(cell.hour).padStart(2, '0')}:59`,
                              `เฉลี่ย: <b>${fmtDec(val)}</b> ราย/ชม. (${formatPace(val)})`,
                              `รวมสะสม: ${fmtNum(cell.total)} ราย • Slot: ${fmtNum(cell.slot)} | นัดปกติ: ${fmtNum(cell.normalAppt)} | Walk-in: ${fmtNum(cell.walkin)}`,
                            ].join('<br>');
                            return `<td class="sr-hm-cell" style="background:${bg}; color:${fg};" data-tip-html="${escHtml(tipHtml)}">${val > 0 ? fmtDec(val) : '-'}</td>`;
                          }).join('')}
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          `;
          }).join('')}
        </div>
      `;
    } else {
      const matVals = displayKiosks.flatMap(k => k.hourlyHeatmap.map(c => getHeatVal(c, denom, true)));
      const matMax = Math.max(...matVals, 0);
      bodyHtml = `
        <div class="table-responsive">
          <table class="sr-heatmap-table">
            <thead>
              <tr>
                <th class="text-left" style="min-width:190px; padding-left:8px;">จุดตู้ Kiosk</th>
                ${hours.map(h => `<th>${String(h).padStart(2, '0')}:00</th>`).join('')}
                <th style="width:74px;">เฉลี่ย/วัน</th>
              </tr>
            </thead>
            <tbody>
              ${displayKiosks.map(k => {
                const isSelected = state.kiosk === k.kioskName;
                return `
                  <tr class="${isSelected ? 'sr-row-active' : ''}">
                    <td class="sr-hm-kiosk-name sr-clickable-row" data-pick-kiosk="${escHtml(k.kioskName)}" title="คลิกเพื่อกรองเฉพาะจุดนี้">
                      <b>${escHtml(k.kioskName)}</b>
                    </td>
                    ${k.hourlyHeatmap.map(cell => {
                      const val = getHeatVal(cell, denom, true);
                      const bg = isCapacity ? kioskCapacityBg(val) : heatCellBg(val, matMax);
                      const fg = isCapacity ? kioskCapacityColor(val) : heatCellColor(val, matMax);
                      const tipHtml = [
                        `<b>${escHtml(k.kioskName)}</b>`,
                        `เวลา ${String(cell.hour).padStart(2, '0')}:00 – ${String(cell.hour).padStart(2, '0')}:59`,
                        `เฉลี่ย: <b>${fmtDec(cell.avg)}</b> | พีค P90: <b>${fmtDec(cell.p90 || 0)}</b> | สูงสุด: <b>${fmtNum(cell.max || 0)}</b> ราย/ชม.`,
                        `ความเร็วเฉลี่ยที่ต้องรับมือ: <b>${formatPace(val)}</b>`,
                        `• นัด Slot: ${fmtNum(cell.slot)} | นัดปกติ: ${fmtNum(cell.normalAppt)} | Walk-in: ${fmtNum(cell.walkin)}`,
                      ].join('<br>');
                      return `<td class="sr-hm-cell" style="background:${bg}; color:${fg};" data-tip-html="${escHtml(tipHtml)}">${val > 0 ? (isInt ? fmtNum(val) : fmtDec(val)) : '-'}</td>`;
                    }).join('')}
                    <td class="sr-hm-day sr-mono" style="color:var(--primary);"><b>${fmtDec(k.avgActive ?? k.avg1m)}</b></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    return `
      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-fire mr-1 text-danger"></i>
            <b>Heatmap ความหนาแน่นแต่ละจุด Kiosk — ${escHtml(cur.label)}</b>
            <div class="small text-muted font-weight-normal">แสดง: <b>${escHtml(getHeatStatLabel(state.kioskHeatmapMode === 'matrix'))}</b> • ${isCapacity ? 'เกณฑ์สีตามขีดความสามารถตู้ (>40 ราย/ชม. = คิวล้น)' : 'เกณฑ์สีเปรียบเทียบระหว่างจุดตู้'}</div>
          </div>
          <div class="d-flex align-items-center flex-wrap" style="gap:8px;">
            <div class="sr-seg-group" id="sr-khm-mode-seg">
              <button type="button" class="sr-seg-btn ${state.kioskHeatmapMode === 'matrix' ? 'active' : ''}" data-khmmode="matrix">ภาพรวมทุกจุด (จุดตู้ × เวลา)</button>
              <button type="button" class="sr-seg-btn ${state.kioskHeatmapMode === 'by_kiosk' ? 'active' : ''}" data-khmmode="by_kiosk">แยกทีละจุด (วัน × เวลา)</button>
            </div>
            <div class="sr-seg-group" id="sr-khm-scale-seg">
              <button type="button" class="sr-seg-btn ${!isCapacity ? 'active' : ''}" data-khmscale="relative" title="สีเทียบสัดส่วนระหว่างตู้">สีเทียบตู้</button>
              <button type="button" class="sr-seg-btn ${isCapacity ? 'active' : ''}" data-khmscale="capacity" title="เกณฑ์ภาระตู้จริง: ≤10 / 11-20 / 21-30 / 31-40 / >40 ราย/ชม.">เกณฑ์ภาระตู้</button>
            </div>
          </div>
        </div>
        <div class="card-body">
          <div class="d-flex justify-content-between align-items-center flex-wrap mb-2" style="gap:8px;">
            ${renderHeatControlsHtml(state.kioskHeatmapMode === 'matrix')}
            <div class="d-flex align-items-center small" style="gap:6px;">
              ${isCapacity ? `
                <span><span class="sr-heat-swatch" style="background:#dcfce7;"></span> ≤10</span>
                <span><span class="sr-heat-swatch" style="background:#86efac;"></span> 11–20</span>
                <span><span class="sr-heat-swatch" style="background:#facc15;"></span> 21–30</span>
                <span><span class="sr-heat-swatch" style="background:#f97316;"></span> 31–40</span>
                <span><span class="sr-heat-swatch" style="background:#dc2626;"></span> &gt;40 ราย/ชม.</span>
              ` : `
                <span><span class="sr-heat-swatch" style="background:#dcfce7;"></span> น้อย</span>
                <span><span class="sr-heat-swatch" style="background:#86efac;"></span> ปานกลาง</span>
                <span><span class="sr-heat-swatch" style="background:#facc15;"></span> หนาแน่น</span>
                <span><span class="sr-heat-swatch" style="background:#f97316;"></span> มาก</span>
                <span><span class="sr-heat-swatch" style="background:#dc2626;"></span> Peak</span>
              `}
            </div>
          </div>
          ${bodyHtml}
        </div>
      </div>
    `;
  }

  function renderClinicHeatmapCard(d) {
    const cur = d.benchmarks[d.range];
    const denom = cur.denomDays || cur.workdays || 1;
    const hours = Array.from({ length: 12 }, (_, i) => i + 6);
    const clinics = (d.byClinic || []).filter(c => Array.isArray(c.hourlyHeatmap));
    if (!clinics.length) return '';

    const vals = clinics.flatMap(c => c.hourlyHeatmap.map(cell => getHeatVal(cell, denom, true)));
    const maxVal = Math.max(...vals, 0);
    const isInt = state.heatmapApptFilter === 'all' && state.heatmapStatMode === 'max';

    return `
      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-hospital-alt mr-1 text-primary"></i>
            <b>Heatmap ความหนาแน่นรายคลินิก / จุดบริการ (Top ${clinics.length} × ช่วงเวลา 06:00–17:00)</b>
            <div class="small text-muted font-weight-normal">แสดง: <b>${escHtml(getHeatStatLabel(true))}</b> • ใช้จัดตารางแพทย์/พยาบาล และวางแผน Slot Time รายคลินิก (คลิกชื่อคลินิกเพื่อกรอง)</div>
          </div>
          ${renderHeatControlsHtml(true)}
        </div>
        <div class="card-body table-responsive">
          <table class="sr-heatmap-table">
            <thead>
              <tr>
                <th class="text-left" style="min-width:200px; padding-left:8px;">คลินิก / จุดบริการ</th>
                ${hours.map(h => `<th>${String(h).padStart(2, '0')}:00</th>`).join('')}
                <th style="width:74px;">เฉลี่ย/วัน</th>
              </tr>
            </thead>
            <tbody>
              ${clinics.map(c => `
                <tr class="${state.cln === c.cln ? 'sr-row-active' : ''}">
                  <td class="sr-hm-kiosk-name sr-clickable-row" data-pick-cln="${escHtml(c.cln)}" title="คลิกเพื่อกรองเฉพาะคลินิกนี้">
                    <b>${escHtml(c.clinicName)}</b> <span class="text-muted sr-mono" style="font-size:0.72rem;">(${escHtml(c.cln)})</span>
                  </td>
                  ${c.hourlyHeatmap.map(cell => {
                    const val = getHeatVal(cell, denom, true);
                    const bg = heatCellBg(val, maxVal);
                    const fg = heatCellColor(val, maxVal);
                    const tipHtml = [
                      `<b>${escHtml(c.clinicName)} (${escHtml(c.cln)})</b>`,
                      `เวลา ${String(cell.hour).padStart(2, '0')}:00 – ${String(cell.hour).padStart(2, '0')}:59`,
                      `เฉลี่ย: <b>${fmtDec(cell.avg)}</b> | พีค P90: <b>${fmtDec(cell.p90 || 0)}</b> | สูงสุด: <b>${fmtNum(cell.max || 0)}</b> ราย/ชม.`,
                      `• Kiosk: ${fmtNum(cell.kiosk)} | เจ้าหน้าที่: ${fmtNum(cell.staff)}`,
                      `• นัด Slot: ${fmtNum(cell.slot)} | นัดปกติ: ${fmtNum(cell.normalAppt)} | Walk-in: ${fmtNum(cell.walkin)}`,
                    ].join('<br>');
                    return `<td class="sr-hm-cell" style="background:${bg}; color:${fg};" data-tip-html="${escHtml(tipHtml)}">${val > 0 ? (isInt ? fmtNum(val) : fmtDec(val)) : '-'}</td>`;
                  }).join('')}
                  <td class="sr-hm-day sr-mono" style="color:var(--primary);"><b>${fmtDec(c.avgActive ?? c.avg1m)}</b></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderKioskClinicTab(d) {
    const cur = d.benchmarks[d.range];
    const maxKiosk = Math.max(...d.byKiosk.map(k => k.total), 1);

    return `
      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-desktop mr-1 text-info"></i>
            <b>รายงานแยกตามตู้ Kiosk &amp; สัดส่วนการใช้งาน — ${escHtml(cur.label)}</b>
            <div class="small text-muted font-weight-normal">แสดงสัดส่วนแต่ละตู้, ค่าเฉลี่ย/วันทำการ ย้อนหลัง 1 / 3 / 6 เดือน, และ Peak Hour ของแต่ละตู้ (คลิกแถวตู้เพื่อกรอง)</div>
          </div>
          ${state.kiosk !== 'ALL' ? `<button type="button" class="btn btn-sm btn-outline-secondary" id="sr-clear-kiosk">ล้างตัวกรองตู้ (${escHtml(state.kiosk)})</button>` : ''}
        </div>
        <div class="card-body p-0 table-responsive">
          <table class="sr-table">
            <thead>
              <tr>
                <th style="min-width:210px;">ชื่อตู้ Kiosk (จุดติดตั้ง)</th>
                <th style="min-width:170px;">สัดส่วนการใช้งาน</th>
                <th class="num">ยอดรวม</th>
                <th class="num">เฉลี่ย 1ด.</th>
                <th class="num">เฉลี่ย 3ด.</th>
                <th class="num">เฉลี่ย 6ด.</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
                <th>คลินิกหลัก</th>
              </tr>
            </thead>
            <tbody>
              ${d.byKiosk.length ? d.byKiosk.map(k => {
                const barW = Math.max(2, (k.total / maxKiosk) * 100);
                const isSelected = state.kiosk === k.kioskName;
                return `
                  <tr class="sr-clickable-row ${isSelected ? 'sr-row-active' : ''}" data-pick-kiosk="${escHtml(k.kioskName)}" title="คลิกเพื่อกรองเฉพาะตู้นี้">
                    <td><b>${escHtml(k.kioskName)}</b></td>
                    <td>
                      <div class="sr-inline-bar-wrap">
                        <div class="sr-inline-bar-track"><div class="sr-inline-bar-fill" style="width:${barW}%; background:#0ea5e9;"></div></div>
                        <span class="sr-mono small" style="min-width:44px; text-align:right;"><b>${k.sharePct}%</b></span>
                      </div>
                    </td>
                    <td class="num sr-mono"><b>${fmtNum(k.total)}</b></td>
                    <td class="num sr-mono" style="color:var(--primary); font-weight:700;">${fmtDec(k.avg1m)}</td>
                    <td class="num sr-mono">${fmtDec(k.avg3m)}</td>
                    <td class="num sr-mono text-muted">${fmtDec(k.avg6m)}</td>
                    <td class="num sr-mono" style="color:#059669;">${fmtNum(k.slot)}</td>
                    <td class="num sr-mono" style="color:#2563eb;">${fmtNum(k.normalAppt)}</td>
                    <td class="num sr-mono" style="color:#d97706;">${fmtNum(k.walkin)}</td>
                    <td><span class="badge badge-warning">${escHtml(k.peakHourLabel)}</span></td>
                    <td class="small">${escHtml(k.topClinicName)}</td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="11" class="text-muted text-center py-4">ไม่พบข้อมูลตู้ Kiosk ในช่วงเวลาที่เลือก</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      ${renderKioskHeatmapCard(d)}

      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-chart-bar mr-1 text-danger"></i>
            <b>Pareto 80/20 — สัดส่วนจุดบริการ / คลินิกที่ใช้งานมากที่สุด (Top 12)</b>
            <div class="small text-muted font-weight-normal">จุดบริการหลัก <b>${d.highlights.pareto80Count} คลินิกแรก</b> (จากทั้งหมด ${d.highlights.totalClinicsActive} คลินิก) ครองปริมาณผู้รับบริการสูงถึง 80% ของโรงพยาบาล</div>
          </div>
          <div class="d-flex align-items-center small" style="gap:12px;">
            <span><i class="sr-dot d-inline-block mr-1" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#8b5cf6;"></i>เจ้าหน้าที่</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#e11d48;"></i>% สะสม (Pareto)</span>
          </div>
        </div>
        <div class="card-body">
          ${buildParetoSvg(d.byClinic)}
        </div>
      </div>

      ${renderClinicHeatmapCard(d)}

      <div class="card">
        <div class="card-header"><i class="fas fa-clinic-medical mr-1 text-primary"></i> ตารางรายละเอียดจุดบริการ / คลินิกทั้งหมด (${d.byClinic.length} จุดบริการ)</div>
        <div class="card-body p-0 table-responsive" style="max-height:440px;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>อันดับ</th>
                <th>จุดบริการ / คลินิก</th>
                <th class="num">ยอดรวม</th>
                <th class="num">สัดส่วน</th>
                <th class="num">สะสม %</th>
                <th class="num">เฉลี่ย 1ด.</th>
                <th class="num">เฉลี่ย 3ด.</th>
                <th class="num">เฉลี่ย 6ด.</th>
                <th class="num">Kiosk %</th>
                <th class="num">จนท. %</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
              </tr>
            </thead>
            <tbody>
              ${d.byClinic.map((c, i) => `
                <tr class="sr-clickable-row ${state.cln === c.cln ? 'sr-row-active' : ''}" data-pick-cln="${escHtml(c.cln)}" title="คลิกเพื่อกรองเฉพาะคลินิกนี้">
                  <td class="sr-mono text-muted">#${i + 1}</td>
                  <td><b>${escHtml(c.clinicName)}</b> <span class="text-muted sr-mono" style="font-size:0.75rem;">(${escHtml(c.cln)})</span></td>
                  <td class="num sr-mono"><b>${fmtNum(c.total)}</b></td>
                  <td class="num sr-mono">${c.sharePct}%</td>
                  <td class="num sr-mono" style="color:${c.cumPct <= 80 ? '#e11d48' : '#64748b'}; font-weight:${c.cumPct <= 80 ? '700' : '400'};">${c.cumPct}%</td>
                  <td class="num sr-mono" style="color:var(--primary); font-weight:700;">${fmtDec(c.avg1m)}</td>
                  <td class="num sr-mono">${fmtDec(c.avg3m)}</td>
                  <td class="num sr-mono text-muted">${fmtDec(c.avg6m)}</td>
                  <td class="num sr-mono" style="color:#0284c7;">${c.kioskPct}%</td>
                  <td class="num sr-mono" style="color:#7c3aed;">${c.staffPct}%</td>
                  <td class="num sr-mono" style="color:#059669;">${fmtNum(c.slot)}</td>
                  <td class="num sr-mono" style="color:#2563eb;">${fmtNum(c.normalAppt)}</td>
                  <td class="num sr-mono" style="color:#d97706;">${fmtNum(c.walkin)}</td>
                  <td><span class="badge badge-secondary">${escHtml(c.peakHourLabel)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderStaffTab(d) {
    const sr = d.staffReport;
    const sb1 = sr.benchmarks['1m'];
    const sb3 = sr.benchmarks['3m'];
    const sb6 = sr.benchmarks['6m'];
    const cur = sr.benchmarks[d.range];

    const q = state.staffSearch.trim().toLowerCase();
    const filteredMembers = q
      ? sr.byMember.filter(m =>
          m.name.toLowerCase().includes(q) ||
          m.code.toLowerCase().includes(q) ||
          m.position.toLowerCase().includes(q) ||
          m.topClinicName.toLowerCase().includes(q)
        )
      : sr.byMember;

    const maxMember = Math.max(...sr.byMember.map(m => m.total), 1);

    return `
      <div class="alert alert-info mb-3" style="font-size:0.86rem;">
        <i class="fas fa-user-nurse mr-1"></i>
        <b>รายงานแยก: การลงทะเบียนโดยเจ้าหน้าที่ (Staff Counter Registration)</b> —
        วิเคราะห์เฉพาะรายการลงทะเบียนที่ดำเนินการโดยเจ้าหน้าที่ห้องบัตร/จุดบริการ (<code>ovst.register</code> ไม่ใช่ตู้ Kiosk)
        พร้อมค่าเฉลี่ย 1 / 3 / 6 เดือน และจำแนกผู้ป่วยที่มีนัดแต่ยังมาลงทะเบียนกับเจ้าหน้าที่ เพื่อวางแผนบริหารคิวหน้างาน
      </div>

      <div class="row">
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#8b5cf6;">
            <div class="sr-kpi-label">ยอดลงทะเบียนโดยเจ้าหน้าที่ (${escHtml(cur.label)})</div>
            <div class="sr-kpi-val" style="color:#7c3aed;">${fmtNum(cur.total)}</div>
            <div class="sr-kpi-sub">คิดเป็น <b>${sr.hospitalSharePct}%</b> ของยอดรับบริการทั้งหมด</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#0ea5e9;">
            <div class="sr-kpi-label">ค่าเฉลี่ย / วันทำการ (1ด. / 3ด. / 6ด.)</div>
            <div class="sr-kpi-val" style="color:#0284c7;">${fmtDec(sb1.avgPerWorkday)}</div>
            <div class="sr-kpi-sub">3 เดือน: <b>${fmtDec(sb3.avgPerWorkday)}</b> • 6 เดือน: <b>${fmtDec(sb6.avgPerWorkday)}</b> ราย/วัน</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#f59e0b;">
            <div class="sr-kpi-label">ผู้ป่วยมีนัดที่มาลงทะเบียนกับเจ้าหน้าที่</div>
            <div class="d-flex align-items-baseline" style="gap:8px;">
              <div class="sr-kpi-val" style="color:#d97706;">${fmtNum(sr.appointedByStaffCount)}</div>
              <span class="badge badge-warning">${sr.appointedByStaffPct}%</span>
            </div>
            <div class="sr-kpi-sub">โอกาสส่งเสริมให้ใช้ตู้ Kiosk เพื่อลดคิวห้องบัตร</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#10b981;">
            <div class="sr-kpi-label">เจ้าหน้าที่ปฏิบัติงาน / ช่วง Peak</div>
            <div class="d-flex align-items-baseline" style="gap:8px;">
              <div class="sr-kpi-val" style="color:#059669;">${sr.activeStaffCount} คน</div>
              <span class="badge badge-danger">Peak ${sr.peakHour ? escHtml(sr.peakHour.label) : '-'}</span>
            </div>
            <div class="sr-kpi-sub">สูงสุด: ${escHtml(sr.topStaff?.name || '-')} (${fmtNum(sr.topStaff?.total || 0)} ราย)</div>
          </div>
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-clock mr-1" style="color:#7c3aed !important;"></i>
            <b>กราฟการลงทะเบียนโดยเจ้าหน้าที่ตามช่วงเวลา (แยกประเภทนัด: Slot / นัดปกติ / Walk-in)</b>
          </div>
          <div class="d-flex align-items-center small" style="gap:12px;">
            <span><i class="sr-dot d-inline-block mr-1" style="background:#10b981;"></i>นัด Slot Time</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#3b82f6;"></i>นัดปกติ</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#f59e0b;"></i>Walk-in</span>
          </div>
        </div>
        <div class="card-body">
          ${buildHourlyStackedSvg(sr.byHour, 'type', cur.workdays)}
        </div>
      </div>

      <div class="row">
        <div class="col-lg-6 mb-3">
          <div class="card h-100 mb-0">
            <div class="card-header"><i class="fas fa-hospital-alt mr-1 text-primary"></i> จุดบริการ/คลินิกที่เจ้าหน้าที่ลงทะเบียนมากที่สุด (Top 15)</div>
            <div class="card-body p-0 table-responsive" style="max-height:370px;">
              <table class="sr-table">
                <thead>
                  <tr>
                    <th>คลินิก / จุดบริการ</th>
                    <th class="num">ยอด จนท.</th>
                    <th class="num">เฉลี่ย/วัน</th>
                    <th class="num">% ในคลินิก</th>
                    <th class="num">มีนัด</th>
                    <th class="num">Walk-in</th>
                  </tr>
                </thead>
                <tbody>
                  ${sr.byClinic.slice(0, 15).map(c => `
                    <tr>
                      <td><b>${escHtml(c.clinicName)}</b></td>
                      <td class="num sr-mono"><b>${fmtNum(c.total)}</b></td>
                      <td class="num sr-mono" style="color:var(--primary);">${fmtDec(c.avgPerWorkday)}</td>
                      <td class="num sr-mono"><span class="badge ${c.staffRatioInClinicPct >= 70 ? 'badge-warning' : 'badge-secondary'}">${c.staffRatioInClinicPct}%</span></td>
                      <td class="num sr-mono" style="color:#2563eb;">${fmtNum(c.slot + c.normalAppt)}</td>
                      <td class="num sr-mono" style="color:#d97706;">${fmtNum(c.walkin)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div class="col-lg-6 mb-3">
          <div class="card h-100 mb-0">
            <div class="card-header"><i class="fas fa-balance-scale mr-1" style="color:#7c3aed !important;"></i> เปรียบเทียบค่าเฉลี่ยการลงทะเบียนโดยเจ้าหน้าที่ (1ด. / 3ด. / 6ด.)</div>
            <div class="card-body p-0 table-responsive">
              <table class="sr-table">
                <thead>
                  <tr>
                    <th>ช่วงเวลา</th>
                    <th class="num">ยอดรวม</th>
                    <th class="num">เฉลี่ย/วัน</th>
                    <th class="num">นัด Slot/วัน</th>
                    <th class="num">นัดปกติ/วัน</th>
                    <th class="num">Walk-in/วัน</th>
                  </tr>
                </thead>
                <tbody>
                  ${[
                    { k: '1m', b: sb1 },
                    { k: '3m', b: sb3 },
                    { k: '6m', b: sb6 },
                  ].map(({ k, b }) => `
                    <tr class="${k === d.range ? 'sr-row-active' : ''}">
                      <td><b>${escHtml(b.label)}</b></td>
                      <td class="num sr-mono"><b>${fmtNum(b.total)}</b></td>
                      <td class="num sr-mono" style="color:#7c3aed; font-weight:700;">${fmtDec(b.avgPerWorkday)}</td>
                      <td class="num sr-mono" style="color:#059669;">${fmtDec(b.avgSlotPerWorkday)}</td>
                      <td class="num sr-mono" style="color:#2563eb;">${fmtDec(b.avgNormalApptPerWorkday)}</td>
                      <td class="num sr-mono" style="color:#d97706;">${fmtDec(b.avgWalkinPerWorkday)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-users mr-1" style="color:#7c3aed !important;"></i>
            <b>รายละเอียดรายเจ้าหน้าที่ผู้ลงทะเบียน (${filteredMembers.length} คน)</b>
            <div class="small text-muted font-weight-normal">เปรียบเทียบปริมาณงานจริงและค่าเฉลี่ย/วันทำการ ย้อนหลัง 1 เดือน / 3 เดือน / 6 เดือน</div>
          </div>
          <input id="sr-staff-search" class="form-control form-control-sm" style="width:270px;" placeholder="ค้นหารหัส, ชื่อเจ้าหน้าที่, ตำแหน่ง, คลินิก..." value="${escHtml(state.staffSearch)}">
        </div>
        <div class="card-body p-0 table-responsive" style="max-height:460px;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>อันดับ</th>
                <th>เจ้าหน้าที่ (รหัส)</th>
                <th>ตำแหน่ง</th>
                <th style="min-width:140px;">สัดส่วนงาน</th>
                <th class="num">ยอดรวม</th>
                <th class="num">เฉลี่ย 1ด.</th>
                <th class="num">เฉลี่ย 3ด.</th>
                <th class="num">เฉลี่ย 6ด.</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
                <th>คลินิกหลัก</th>
              </tr>
            </thead>
            <tbody>
              ${filteredMembers.length ? filteredMembers.map((m, idx) => {
                const barW = Math.max(2, (m.total / maxMember) * 100);
                return `
                  <tr>
                    <td class="sr-mono text-muted">#${idx + 1}</td>
                    <td><b>${escHtml(m.name)}</b> <span class="text-muted sr-mono" style="font-size:0.75rem;">[${escHtml(m.code)}]</span></td>
                    <td class="small text-muted">${escHtml(m.position)}</td>
                    <td>
                      <div class="sr-inline-bar-wrap">
                        <div class="sr-inline-bar-track"><div class="sr-inline-bar-fill" style="width:${barW}%; background:#8b5cf6;"></div></div>
                        <span class="sr-mono small" style="min-width:40px; text-align:right;">${m.sharePct}%</span>
                      </div>
                    </td>
                    <td class="num sr-mono"><b>${fmtNum(m.total)}</b></td>
                    <td class="num sr-mono" style="color:#7c3aed; font-weight:700;">${fmtDec(m.avg1m)}</td>
                    <td class="num sr-mono">${fmtDec(m.avg3m)}</td>
                    <td class="num sr-mono text-muted">${fmtDec(m.avg6m)}</td>
                    <td class="num sr-mono" style="color:#059669;">${fmtNum(m.slot)}</td>
                    <td class="num sr-mono" style="color:#2563eb;">${fmtNum(m.normalAppt)}</td>
                    <td class="num sr-mono" style="color:#d97706;">${fmtNum(m.walkin)}</td>
                    <td><span class="badge badge-secondary">${escHtml(m.peakHourLabel)}</span></td>
                    <td class="small">${escHtml(m.topClinicName)}</td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="13" class="text-muted text-center py-4">ไม่พบรายชื่อเจ้าหน้าที่ที่ค้นหา</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function buildServiceHourlySvg(rows, metricMode, sourceMode) {
    const W = 960;
    const H = 310;
    const padL = 56;
    const padR = 24;
    const padT = 28;
    const padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const isAvg = metricMode === 'avg';
    const getVal = (r, key) => {
      if (isAvg) {
        if (key === 'clinic') return Number(r.avgClinic || 0);
        if (key === 'lab') return Number(r.avgLab || 0);
        return Number(r.avgXray || 0);
      }
      return Number(r[key] || 0);
    };

    const maxVal = niceMax(Math.max(...rows.flatMap(r => [getVal(r, 'clinic'), getVal(r, 'lab'), getVal(r, 'xray')]), 0));
    const ticks = 4;
    const gridLines = [];
    for (let i = 0; i <= ticks; i++) {
      const val = (maxVal / ticks) * i;
      const y = padT + plotH - (val / maxVal) * plotH;
      gridLines.push(`
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${i === 0 ? '#94a3b8' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.2 : 1}" ${i > 0 ? 'stroke-dasharray="3,3"' : ''}/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${isAvg ? fmtDec(val) : fmtNum(Math.round(val))}</text>
      `);
    }

    const n = rows.length || 1;
    const step = plotW / n;
    const groupW = Math.min(48, step * 0.76);
    const singleW = Math.max(5, (groupW - 4) / 3);

    const clinicPts = [];
    const labPts = [];
    const xrayPts = [];

    const groups = rows.map((r, idx) => {
      const cx = padL + idx * step + step / 2;
      const gx = cx - groupW / 2;

      const cVal = getVal(r, 'clinic');
      const lVal = getVal(r, 'lab');
      const xVal = getVal(r, 'xray');

      const cH = maxVal > 0 ? (cVal / maxVal) * plotH : 0;
      const lH = maxVal > 0 ? (lVal / maxVal) * plotH : 0;
      const xH = maxVal > 0 ? (xVal / maxVal) * plotH : 0;

      const cY = padT + plotH - cH;
      const lY = padT + plotH - lH;
      const xY = padT + plotH - xH;

      clinicPts.push({ cx: gx + singleW / 2, y: cY });
      labPts.push({ cx: gx + singleW + 2 + singleW / 2, y: lY });
      xrayPts.push({ cx: gx + (singleW + 2) * 2 + singleW / 2, y: xY });

      const tipLines = [
        `<b>${escHtml(r.rangeLabel)}</b> (${sourceMode === 'actual' ? 'บริการจริงหน้างาน' : 'ตามแผนใบนัด oapp'})`,
        `• <b>Clinic (ตรวจโรค):</b> ${fmtNum(r.clinic)} ราย (เฉลี่ย ${fmtDec(r.avgClinic)}/วัน)`,
        `• <b>LAB (ห้องปฏิบัติการ):</b> ${fmtNum(r.lab)} ราย${r.labOrders ? ` / ${fmtNum(r.labOrders)} ใบสั่ง` : ''} (เฉลี่ย ${fmtDec(r.avgLab)}/วัน)`,
        `• <b>X-RAY (รังสีวิทยา):</b> ${fmtNum(r.xray)} ราย${r.xrayOrders ? ` / ${fmtNum(r.xrayOrders)} ใบสั่ง` : ''} (เฉลี่ย ${fmtDec(r.avgXray)}/วัน)`,
      ];

      return `
        <g class="sr-chart-hit" data-tip-html="${escHtml(tipLines.join('<br>'))}">
          <rect x="${padL + idx * step}" y="${padT}" width="${step}" height="${plotH + 26}" fill="transparent"/>
          ${cH > 0 ? `<rect x="${gx}" y="${cY}" width="${singleW}" height="${Math.max(1.5, cH)}" fill="#3b82f6" rx="1.5"/>` : ''}
          ${lH > 0 ? `<rect x="${gx + singleW + 2}" y="${lY}" width="${singleW}" height="${Math.max(1.5, lH)}" fill="#10b981" rx="1.5"/>` : ''}
          ${xH > 0 ? `<rect x="${gx + (singleW + 2) * 2}" y="${xY}" width="${singleW}" height="${Math.max(1.5, xH)}" fill="#f59e0b" rx="1.5"/>` : ''}
          <text x="${cx}" y="${padT + plotH + 17}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155">${escHtml(r.label)}</text>
        </g>
      `;
    }).join('');

    const mkPath = (pts) => pts.length > 1 ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') : '';

    return `
      <svg viewBox="0 0 ${W} ${H}" class="sr-svg-chart" preserveAspectRatio="xMidYMid meet">
        ${gridLines.join('')}
        ${groups}
        <path d="${mkPath(labPts)}" fill="none" stroke="#059669" stroke-width="1.8" opacity="0.65" pointer-events="none"/>
        <path d="${mkPath(xrayPts)}" fill="none" stroke="#d97706" stroke-width="1.8" opacity="0.65" pointer-events="none"/>
        <text x="${padL}" y="14" font-size="10.5" font-weight="700" fill="#64748b">${isAvg ? 'ค่าเฉลี่ย / วันทำการ (ราย)' : 'จำนวนผู้รับบริการรวม (ราย)'}</text>
      </svg>
    `;
  }

  function renderServicesTab(d) {
    const sb = d.serviceBreakdown;
    if (!sb) return '<div class="alert alert-warning">ไม่พบข้อมูลแยกตาม Service</div>';
    const b1 = sb.benchmarks['1m'];
    const b3 = sb.benchmarks['3m'];
    const b6 = sb.benchmarks['6m'];
    const cur = sb.benchmarks[d.range];
    const isActual = state.svcSource === 'actual';
    const rows = isActual ? sb.actualByHour : sb.scheduledByHour;
    const pkClinic = isActual ? sb.peaks.clinic : sb.peaks.schedClinic;
    const pkLab = isActual ? sb.peaks.lab : sb.peaks.schedLab;
    const pkXray = isActual ? sb.peaks.xray : sb.peaks.schedXray;
    const hasSubFilter = state.cln !== 'ALL' || state.kiosk !== 'ALL' || state.channel !== 'all' || state.insGroup !== 'ALL';

    return `
      ${hasSubFilter ? `
        <div class="alert alert-light border mb-3 py-2 px-3 small text-muted">
          <i class="fas fa-info-circle text-primary mr-1"></i>
          <b>หมายเหตุขอบเขตข้อมูล:</b> แท็บนี้แสดงยอดรวม <b>ทั้งโรงพยาบาล</b> ของ Clinic (<code>ovst</code>), LAB (<code>lbbk</code>) และ X-RAY (<code>xryrqt</code>) โดยปรับตามช่วงเวลาและตัวกรองวันหยุด (ไม่กรองตามคลินิก/ตู้/สิทธิ์ย่อย)
        </div>
      ` : ''}
      <div class="row">
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#3b82f6;">
            <div class="sr-kpi-label">Clinic (ตรวจโรค / คลินิก)</div>
            <div class="d-flex align-items-baseline" style="gap:8px; flex-wrap:wrap;">
              <div class="sr-kpi-val" style="color:#2563eb;">${fmtNum(isActual ? cur.clinic : cur.schedClinic)}</div>
              <span class="badge badge-primary">Peak ${pkClinic ? escHtml(pkClinic.label) : '-'}</span>
            </div>
            <div class="sr-kpi-sub">เฉลี่ย <b>${fmtDec(isActual ? cur.avgClinic : cur.avgSchedClinic)}</b> ราย/วันทำการ (3ด.: ${fmtDec(isActual ? b3.avgClinic : b3.avgSchedClinic)})</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#10b981;">
            <div class="sr-kpi-label">LAB (ห้องปฏิบัติการ / เจาะเลือด)</div>
            <div class="d-flex align-items-baseline" style="gap:8px; flex-wrap:wrap;">
              <div class="sr-kpi-val" style="color:#059669;">${fmtNum(isActual ? cur.lab : cur.schedLab)}</div>
              <span class="badge badge-success">Peak ${pkLab ? escHtml(pkLab.label) : '-'}</span>
            </div>
            <div class="sr-kpi-sub">เฉลี่ย <b>${fmtDec(isActual ? cur.avgLab : cur.avgSchedLab)}</b> ราย/วัน${isActual ? ` (${fmtNum(cur.labOrders)} ใบสั่ง)` : ''}</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#f59e0b;">
            <div class="sr-kpi-label">X-RAY (รังสีวิทยา / เอกซเรย์)</div>
            <div class="d-flex align-items-baseline" style="gap:8px; flex-wrap:wrap;">
              <div class="sr-kpi-val" style="color:#d97706;">${fmtNum(isActual ? cur.xray : cur.schedXray)}</div>
              <span class="badge badge-warning">Peak ${pkXray ? escHtml(pkXray.label) : '-'}</span>
            </div>
            <div class="sr-kpi-sub">เฉลี่ย <b>${fmtDec(isActual ? cur.avgXray : cur.avgSchedXray)}</b> ราย/วัน${isActual ? ` (${fmtNum(cur.xrayOrders)} ใบสั่ง)` : ''}</div>
          </div>
        </div>
        <div class="col-xl-3 col-md-6 mb-3">
          <div class="sr-kpi-card" style="border-top-color:#0f766e;">
            <div class="sr-kpi-label">ลำดับคลื่นความหนาแน่นหน้างาน (Peak Wave)</div>
            <div class="sr-kpi-val" style="font-size:1.1rem; color:#0f766e; padding-top:4px;">
              LAB ${pkLab ? escHtml(pkLab.label) : '-'} &rarr; X-RAY ${pkXray ? escHtml(pkXray.label) : '-'} &rarr; Clinic ${pkClinic ? escHtml(pkClinic.label) : '-'}
            </div>
            <div class="sr-kpi-sub">สะท้อนช่วงเวลาที่ผู้ป่วยไหลผ่านแต่ละจุดบริการจริง</div>
          </div>
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-vials mr-1 text-success"></i>
            <b>กราฟแยกบริการตามช่วงเวลา (Clinic / LAB / X-RAY) — ${escHtml(cur.label)}</b>
            <div class="small text-muted font-weight-normal">${isActual ? 'ข้อมูลรับบริการจริงจาก ovst (Clinic), lbbk (LAB), xryrqt (X-RAY)' : 'ข้อมูลนัดหมายตามแผนจาก oapp (Clinic, 7xxx=LAB, 8xxx=X-RAY)'}</div>
          </div>
          <div class="d-flex align-items-center flex-wrap" style="gap:6px;">
            <div class="sr-seg-group" id="sr-svc-source-seg">
              <button type="button" class="sr-seg-btn ${state.svcSource === 'actual' ? 'active' : ''}" data-svcsource="actual">บริการจริง (ovst/lbbk/xryrqt)</button>
              <button type="button" class="sr-seg-btn ${state.svcSource === 'scheduled' ? 'active' : ''}" data-svcsource="scheduled">แผนใบนัด (oapp)</button>
            </div>
            <div class="sr-seg-group" id="sr-svc-metric-seg">
              <button type="button" class="sr-seg-btn ${state.svcMetric === 'avg' ? 'active' : ''}" data-svcmetric="avg">เฉลี่ย/วันทำการ</button>
              <button type="button" class="sr-seg-btn ${state.svcMetric === 'total' ? 'active' : ''}" data-svcmetric="total">ยอดรวม</button>
            </div>
          </div>
        </div>
        <div class="card-body">
          <div class="d-flex align-items-center flex-wrap small mb-2" style="gap:14px;">
            <span><i class="sr-dot d-inline-block mr-1" style="background:#3b82f6;"></i>Clinic (ตรวจโรค)</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#10b981;"></i>LAB (ห้องปฏิบัติการ)</span>
            <span><i class="sr-dot d-inline-block mr-1" style="background:#f59e0b;"></i>X-RAY (รังสีวิทยา)</span>
          </div>
          ${buildServiceHourlySvg(rows, state.svcMetric, state.svcSource)}
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header">
          <i class="fas fa-balance-scale mr-1 text-primary"></i>
          <b>ตารางเปรียบเทียบค่าเฉลี่ย 1 เดือน / 3 เดือน / 6 เดือน แยกตาม Service (Clinic / LAB / X-RAY)</b>
        </div>
        <div class="card-body p-0 table-responsive">
          <table class="sr-table">
            <thead>
              <tr>
                <th>ช่วงเวลา</th>
                <th class="num">วันทำการ</th>
                <th class="num">Clinic (เฉลี่ย/วัน)</th>
                <th class="num">LAB ผู้ป่วย (เฉลี่ย/วัน)</th>
                <th class="num">LAB ใบสั่ง (เฉลี่ย/วัน)</th>
                <th class="num">X-RAY ผู้ป่วย (เฉลี่ย/วัน)</th>
                <th class="num">X-RAY ใบสั่ง (เฉลี่ย/วัน)</th>
              </tr>
            </thead>
            <tbody>
              ${[
                { k: '1m', b: b1 },
                { k: '3m', b: b3 },
                { k: '6m', b: b6 },
              ].map(({ k, b }) => `
                <tr class="${k === d.range ? 'sr-row-active' : ''}">
                  <td><b>${escHtml(b.label)}</b></td>
                  <td class="num sr-mono">${b.workdays} วัน</td>
                  <td class="num sr-mono" style="color:#2563eb; font-weight:700;">${fmtDec(b.avgClinic)} <span class="text-muted small">(${fmtNum(b.clinic)})</span></td>
                  <td class="num sr-mono" style="color:#059669; font-weight:700;">${fmtDec(b.avgLab)} <span class="text-muted small">(${fmtNum(b.lab)})</span></td>
                  <td class="num sr-mono" style="color:#047857;">${fmtDec(b.avgLabOrders)}</td>
                  <td class="num sr-mono" style="color:#d97706; font-weight:700;">${fmtDec(b.avgXray)} <span class="text-muted small">(${fmtNum(b.xray)})</span></td>
                  <td class="num sr-mono" style="color:#b45309;">${fmtDec(b.avgXrayOrders)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <i class="fas fa-table mr-1 text-secondary"></i>
          <b>ตารางสรุปปริมาณผู้รับบริการรายชั่วโมง แยก Clinic / LAB / X-RAY (${escHtml(cur.label)})</b>
        </div>
        <div class="card-body p-0 table-responsive">
          <table class="sr-table">
            <thead>
              <tr>
                <th>ช่วงเวลา</th>
                <th class="num">Clinic (ราย)</th>
                <th class="num">Clinic เฉลี่ย/วัน</th>
                <th class="num">LAB (ราย)</th>
                ${isActual ? '<th class="num">LAB ใบสั่ง</th>' : ''}
                <th class="num">LAB เฉลี่ย/วัน</th>
                <th class="num">X-RAY (ราย)</th>
                ${isActual ? '<th class="num">X-RAY ใบสั่ง</th>' : ''}
                <th class="num">X-RAY เฉลี่ย/วัน</th>
                <th class="num">รวม 3 บริการ/วัน</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => `
                <tr>
                  <td><b>${escHtml(r.rangeLabel)}</b></td>
                  <td class="num sr-mono" style="color:#2563eb;"><b>${fmtNum(r.clinic)}</b></td>
                  <td class="num sr-mono">${fmtDec(r.avgClinic)}</td>
                  <td class="num sr-mono" style="color:#059669;"><b>${fmtNum(r.lab)}</b></td>
                  ${isActual ? `<td class="num sr-mono text-muted">${fmtNum(r.labOrders)}</td>` : ''}
                  <td class="num sr-mono">${fmtDec(r.avgLab)}</td>
                  <td class="num sr-mono" style="color:#d97706;"><b>${fmtNum(r.xray)}</b></td>
                  ${isActual ? `<td class="num sr-mono text-muted">${fmtNum(r.xrayOrders)}</td>` : ''}
                  <td class="num sr-mono">${fmtDec(r.avgXray)}</td>
                  <td class="num sr-mono"><b>${fmtDec(r.avgTotal)}</b></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderInsGroupTab(d) {
    const cur = d.benchmarks[d.range];
    const groups = d.byInsGroup || [];
    const topPt = d.byPttypeTop || [];
    const hours = Array.from({ length: 12 }, (_, i) => i + 6);
    const totalAll = groups.reduce((s, g) => s + (g.total || 0), 0);
    const hmMax = d.insGroupHeatmapMaxAvg || 0;

    const insDonut = buildDonutSvg(
      groups.map(g => ({ label: g.label, value: g.total, color: g.color })),
      fmtNum(totalAll),
      'รวมทุกสิทธิ์'
    );

    return `
      <div class="row">
        <div class="col-lg-6 mb-3">
          <div class="card h-100 mb-0">
            <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
              <div><i class="fas fa-id-card mr-1 text-primary"></i> สัดส่วนผู้รับบริการแยกตามกลุ่มสิทธิ์การรักษา (${escHtml(cur.label)})</div>
              ${state.insGroup !== 'ALL' ? `<button type="button" class="btn btn-xs btn-outline-secondary" id="sr-clear-ins">ล้างตัวกรองสิทธิ์</button>` : ''}
            </div>
            <div class="card-body sr-donut-layout">
              ${insDonut}
              <div class="sr-donut-legend">
                ${groups.map(g => `
                  <div class="sr-legend-row sr-clickable-row ${state.insGroup === g.code ? 'sr-row-active' : ''}" data-pick-ins="${escHtml(g.code)}" style="padding:3px 6px; border-radius:6px;" title="คลิกเพื่อกรองเฉพาะกลุ่มสิทธิ์นี้">
                    <span class="sr-dot" style="background:${g.color};"></span>
                    <div class="sr-legend-info">
                      <b>${escHtml(g.label)}</b>
                      <small class="text-muted">เฉลี่ย ${fmtDec(g.avgActive)} ราย/วัน • Peak ${escHtml(g.peakHourLabel)}</small>
                    </div>
                    <div class="sr-legend-val">
                      <b>${fmtNum(g.total)}</b>
                      <span>${g.sharePct}%</span>
                    </div>
                  </div>
                `).join('') || '<div class="text-muted small">ไม่พบข้อมูลกลุ่มสิทธิ์</div>'}
              </div>
            </div>
          </div>
        </div>

        <div class="col-lg-6 mb-3">
          <div class="card h-100 mb-0">
            <div class="card-header">
              <i class="fas fa-exchange-alt mr-1 text-info"></i> อัตราการใช้ตู้ Kiosk vs เจ้าหน้าที่ แยกตามกลุ่มสิทธิ์
            </div>
            <div class="card-body">
              <div class="d-flex align-items-center small mb-3" style="gap:14px;">
                <span><i class="sr-dot d-inline-block mr-1" style="background:#0ea5e9;"></i>ตู้ Kiosk</span>
                <span><i class="sr-dot d-inline-block mr-1" style="background:#8b5cf6;"></i>เจ้าหน้าที่ลงทะเบียน</span>
              </div>
              ${groups.length ? groups.map(g => `
                <div class="mb-3">
                  <div class="d-flex justify-content-between align-items-baseline small mb-1">
                    <span><span class="sr-dot d-inline-block mr-1" style="background:${g.color};"></span><b>${escHtml(g.label)}</b></span>
                    <span class="sr-mono">
                      <span style="color:#0284c7; font-weight:700;">Kiosk ${g.kioskPct}%</span>
                      <span class="text-muted mx-1">/</span>
                      <span style="color:#7c3aed; font-weight:700;">จนท. ${g.staffPct}%</span>
                    </span>
                  </div>
                  <div style="display:flex; height:11px; border-radius:999px; overflow:hidden; background:#e2e8f0;">
                    <div style="width:${g.kioskPct}%; background:#0ea5e9;" title="Kiosk: ${fmtNum(g.kiosk)} ราย (${g.kioskPct}%)"></div>
                    <div style="width:${g.staffPct}%; background:#8b5cf6;" title="เจ้าหน้าที่: ${fmtNum(g.staff)} ราย (${g.staffPct}%)"></div>
                  </div>
                </div>
              `).join('') : '<div class="text-muted text-center py-4">ไม่พบข้อมูล</div>'}
            </div>
          </div>
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap" style="gap:8px;">
          <div>
            <i class="fas fa-fire mr-1 text-danger"></i>
            <b>Heatmap ความหนาแน่นตามกลุ่มสิทธิ์ × ช่วงเวลา (06:00–17:00)</b>
            <div class="small text-muted font-weight-normal">แสดงค่าเฉลี่ยผู้รับบริการต่อวันทำการของแต่ละกลุ่มสิทธิ์ เพื่อวางแผนจุดยืนยันตัวตน (Authen) และช่องบริการหน้างาน</div>
          </div>
          <div class="d-flex align-items-center small" style="gap:6px;">
            <span><span class="sr-heat-swatch" style="background:#dcfce7;"></span> น้อย</span>
            <span><span class="sr-heat-swatch" style="background:#86efac;"></span> ปานกลาง</span>
            <span><span class="sr-heat-swatch" style="background:#facc15;"></span> หนาแน่น</span>
            <span><span class="sr-heat-swatch" style="background:#f97316;"></span> มาก</span>
            <span><span class="sr-heat-swatch" style="background:#dc2626;"></span> Peak</span>
          </div>
        </div>
        <div class="card-body table-responsive">
          <table class="sr-heatmap-table">
            <thead>
              <tr>
                <th class="text-left" style="min-width:190px; padding-left:8px;">กลุ่มสิทธิ์การรักษา</th>
                ${hours.map(h => `<th>${String(h).padStart(2, '0')}:00</th>`).join('')}
                <th style="width:74px;">เฉลี่ย/วัน</th>
              </tr>
            </thead>
            <tbody>
              ${groups.length ? groups.map(g => `
                <tr class="${state.insGroup === g.code ? 'sr-row-active' : ''}">
                  <td class="sr-hm-kiosk-name sr-clickable-row" data-pick-ins="${escHtml(g.code)}" title="คลิกเพื่อกรองเฉพาะกลุ่มสิทธิ์นี้">
                    <span class="sr-dot d-inline-block mr-1" style="background:${g.color};"></span><b>${escHtml(g.label)}</b>
                  </td>
                  ${(g.hourlyHeatmap || []).map(cell => {
                    const bg = heatCellBg(cell.avg, hmMax);
                    const fg = heatCellColor(cell.avg, hmMax);
                    const tipHtml = [
                      `<b>${escHtml(g.label)}</b>`,
                      `เวลา ${String(cell.hour).padStart(2, '0')}:00 – ${String(cell.hour).padStart(2, '0')}:59`,
                      `เฉลี่ย: <b>${fmtDec(cell.avg)}</b> ราย/วัน (รวมสะสม ${fmtNum(cell.total)} ราย)`,
                      `• Kiosk: ${fmtNum(cell.kiosk)} | เจ้าหน้าที่: ${fmtNum(cell.staff)}`,
                      `• นัด Slot: ${fmtNum(cell.slot)} | นัดปกติ: ${fmtNum(cell.normalAppt)} | Walk-in: ${fmtNum(cell.walkin)}`,
                    ].join('<br>');
                    return `<td class="sr-hm-cell" style="background:${bg}; color:${fg};" data-tip-html="${escHtml(tipHtml)}">${cell.avg > 0 ? fmtDec(cell.avg) : '-'}</td>`;
                  }).join('')}
                  <td class="sr-hm-day sr-mono" style="color:var(--primary);"><b>${fmtDec(g.avgActive)}</b></td>
                </tr>
              `).join('') : '<tr><td colspan="14" class="text-muted text-center py-4">ไม่พบข้อมูล</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card mb-3">
        <div class="card-header">
          <i class="fas fa-balance-scale mr-1 text-primary"></i>
          <b>ตารางเปรียบเทียบกลุ่มสิทธิ์การรักษา (1 เดือน / 3 เดือน / 6 เดือน)</b>
        </div>
        <div class="card-body p-0 table-responsive">
          <table class="sr-table">
            <thead>
              <tr>
                <th>กลุ่มสิทธิ์การรักษา</th>
                <th class="num">ยอดรวม</th>
                <th class="num">สัดส่วน</th>
                <th class="num">เฉลี่ย 1ด.</th>
                <th class="num">เฉลี่ย 3ด.</th>
                <th class="num">เฉลี่ย 6ด.</th>
                <th class="num">Kiosk %</th>
                <th class="num">จนท. %</th>
                <th class="num">นัด Slot</th>
                <th class="num">นัดปกติ</th>
                <th class="num">Walk-in</th>
                <th>Peak</th>
                <th>คลินิกหลัก</th>
              </tr>
            </thead>
            <tbody>
              ${groups.map(g => `
                <tr class="sr-clickable-row ${state.insGroup === g.code ? 'sr-row-active' : ''}" data-pick-ins="${escHtml(g.code)}" title="คลิกเพื่อกรองเฉพาะกลุ่มสิทธิ์นี้">
                  <td><span class="sr-dot d-inline-block mr-1" style="background:${g.color};"></span><b>${escHtml(g.label)}</b></td>
                  <td class="num sr-mono"><b>${fmtNum(g.total)}</b></td>
                  <td class="num sr-mono">${g.sharePct}%</td>
                  <td class="num sr-mono" style="color:var(--primary); font-weight:700;">${fmtDec(g.avg1m)}</td>
                  <td class="num sr-mono">${fmtDec(g.avg3m)}</td>
                  <td class="num sr-mono text-muted">${fmtDec(g.avg6m)}</td>
                  <td class="num sr-mono" style="color:#0284c7;">${g.kioskPct}%</td>
                  <td class="num sr-mono" style="color:#7c3aed;">${g.staffPct}%</td>
                  <td class="num sr-mono" style="color:#059669;">${fmtNum(g.slot)}</td>
                  <td class="num sr-mono" style="color:#2563eb;">${fmtNum(g.normalAppt)}</td>
                  <td class="num sr-mono" style="color:#d97706;">${fmtNum(g.walkin)}</td>
                  <td><span class="badge badge-warning">${escHtml(g.peakHourLabel)}</span></td>
                  <td class="small">${escHtml(g.topClinicName)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <i class="fas fa-list-ol mr-1 text-secondary"></i>
          <b>รายละเอียดรหัสสิทธิ์ย่อย (Top 15 pttype) — ${escHtml(cur.label)}</b>
        </div>
        <div class="card-body p-0 table-responsive" style="max-height:420px;">
          <table class="sr-table">
            <thead>
              <tr>
                <th>อันดับ</th>
                <th>รหัส</th>
                <th>ชื่อสิทธิ์การรักษา</th>
                <th>กลุ่มสิทธิ์</th>
                <th class="num">ยอดรวม</th>
                <th class="num">สัดส่วน</th>
                <th class="num">เฉลี่ย/วัน</th>
                <th class="num">Kiosk %</th>
                <th class="num">จนท. %</th>
                <th class="num">นัด Slot</th>
                <th class="num">Walk-in</th>
              </tr>
            </thead>
            <tbody>
              ${topPt.length ? topPt.map((p, idx) => `
                <tr>
                  <td class="sr-mono text-muted">#${idx + 1}</td>
                  <td class="sr-mono"><b>${escHtml(p.pttype)}</b></td>
                  <td>${escHtml(p.name)}</td>
                  <td><span class="badge" style="background:${p.insGroupColor}20; color:${p.insGroupColor};">${escHtml(p.insGroupLabel)}</span></td>
                  <td class="num sr-mono"><b>${fmtNum(p.total)}</b></td>
                  <td class="num sr-mono">${p.sharePct}%</td>
                  <td class="num sr-mono" style="color:var(--primary); font-weight:700;">${fmtDec(p.avgPerWorkday)}</td>
                  <td class="num sr-mono" style="color:#0284c7;">${p.kioskPct}%</td>
                  <td class="num sr-mono" style="color:#7c3aed;">${p.staffPct}%</td>
                  <td class="num sr-mono" style="color:#059669;">${fmtNum(p.slot)}</td>
                  <td class="num sr-mono" style="color:#d97706;">${fmtNum(p.walkin)}</td>
                </tr>
              `).join('') : '<tr><td colspan="11" class="text-muted text-center py-4">ไม่พบข้อมูลรหัสสิทธิ์ย่อย</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function exportCsv() {
    const d = state.data;
    if (!d) return;
    const filename = `kios-service-report-${state.tab}-${d.range}.csv`;
    const lines = [];

    if (state.tab === 'ins_group' && d.byInsGroup) {
      lines.push(['กลุ่มสิทธิ์', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วัน(1ด.)', 'เฉลี่ย/วัน(3ด.)', 'เฉลี่ย/วัน(6ด.)', 'Kiosk(%)', 'เจ้าหน้าที่(%)', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'Peak Hour', 'คลินิกหลัก'].join(','));
      d.byInsGroup.forEach((g) => {
        lines.push([`"${g.label}"`, g.total, g.sharePct, g.avg1m, g.avg3m, g.avg6m, g.kioskPct, g.staffPct, g.slot, g.normalAppt, g.walkin, `"${g.peakHourLabel}"`, `"${g.topClinicName}"`].join(','));
      });
    } else if (state.tab === 'services' && d.serviceBreakdown) {
      const isActual = state.svcSource === 'actual';
      const rows = isActual ? d.serviceBreakdown.actualByHour : d.serviceBreakdown.scheduledByHour;
      lines.push(['ช่วงเวลา', 'Clinic(ราย)', 'Clinicเฉลี่ย/วัน', 'LAB(ราย)', 'LABใบสั่ง', 'LABเฉลี่ย/วัน', 'X-RAY(ราย)', 'X-RAYใบสั่ง', 'X-RAYเฉลี่ย/วัน', 'รวมเฉลี่ย/วัน'].join(','));
      rows.forEach((r) => {
        lines.push([`"${r.rangeLabel}"`, r.clinic, r.avgClinic, r.lab, r.labOrders || 0, r.avgLab, r.xray, r.xrayOrders || 0, r.avgXray, r.avgTotal].join(','));
      });
    } else if (state.tab === 'staff') {
      lines.push(['อันดับ', 'รหัสเจ้าหน้าที่', 'ชื่อ-สกุล', 'ตำแหน่ง', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วัน(1ด.)', 'เฉลี่ย/วัน(3ด.)', 'เฉลี่ย/วัน(6ด.)', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'Peak Hour', 'คลินิกหลัก'].join(','));
      d.staffReport.byMember.forEach((m, i) => {
        lines.push([i + 1, `"${m.code}"`, `"${m.name}"`, `"${m.position}"`, m.total, m.sharePct, m.avg1m, m.avg3m, m.avg6m, m.slot, m.normalAppt, m.walkin, `"${m.peakHourLabel}"`, `"${m.topClinicName}"`].join(','));
      });
    } else if (state.tab === 'kiosk_clinic') {
      lines.push(['ประเภท', 'ชื่อตู้/คลินิก', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วัน(1ด.)', 'เฉลี่ย/วัน(3ด.)', 'เฉลี่ย/วัน(6ด.)', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'Peak Hour'].join(','));
      d.byKiosk.forEach((k) => {
        lines.push(['KIOSK', `"${k.kioskName}"`, k.total, k.sharePct, k.avg1m, k.avg3m, k.avg6m, k.slot, k.normalAppt, k.walkin, `"${k.peakHourLabel}"`].join(','));
      });
      d.byClinic.forEach((c) => {
        lines.push(['CLINIC', `"${c.clinicName} (${c.cln})"`, c.total, c.sharePct, c.avg1m, c.avg3m, c.avg6m, c.slot, c.normalAppt, c.walkin, `"${c.peakHourLabel}"`].join(','));
      });
    } else if (state.tab === 'time') {
      lines.push(['ช่วงเวลา', 'ยอดรวม', 'สัดส่วน(%)', 'เฉลี่ย/วันทำการ', 'นัด Slot', 'นัดปกติ', 'Walk-in', 'ตู้ Kiosk', 'เจ้าหน้าที่'].join(','));
      d.byHour.forEach((h) => {
        lines.push([`"${h.rangeLabel}"`, h.total, h.sharePct, h.avgPerWorkday, h.slot, h.normalAppt, h.walkin, h.kiosk, h.staff].join(','));
      });
    } else {
      lines.push(['ช่วงเวลา', 'วันทำการ', 'ยอดรวม', 'เฉลี่ย/วันทำการ', 'นัด Slot/วัน', 'นัดปกติ/วัน', 'Walk-in/วัน', 'Kiosk/วัน', 'เจ้าหน้าที่/วัน', 'สัดส่วน Kiosk(%)'].join(','));
      ['1m', '3m', '6m'].forEach((k) => {
        const b = d.benchmarks[k];
        lines.push([`"${b.label}"`, b.workdays, b.total, b.avgPerWorkday, b.avgSlotPerWorkday, b.avgNormalApptPerWorkday, b.avgWalkinPerWorkday, b.avgKioskPerWorkday, b.avgStaffPerWorkday, b.kioskPct].join(','));
      });
    }

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    if (typeof toastOk === 'function') toastOk(`ส่งออกไฟล์ ${filename} เรียบร้อย`);
  }

  function bindTooltips(root) {
    const tooltip = document.getElementById('sr-tooltip');
    if (!tooltip) return;
    root.querySelectorAll('[data-tip-html], [data-tip]').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const html = el.dataset.tipHtml || escHtml(el.dataset.tip || '');
        if (!html) return;
        tooltip.innerHTML = html;
        tooltip.style.display = 'block';
      });
      el.addEventListener('mousemove', (e) => {
        const rect = tooltip.getBoundingClientRect();
        const x = Math.min(window.innerWidth - rect.width - 14, e.clientX + 14);
        const y = Math.min(window.innerHeight - rect.height - 14, e.clientY + 14);
        tooltip.style.left = `${Math.max(8, x)}px`;
        tooltip.style.top = `${Math.max(8, y)}px`;
      });
      el.addEventListener('mouseleave', () => {
        tooltip.style.display = 'none';
      });
    });
  }

  function renderCurrentTab() {
    const d = state.data;
    if (!d) return;
    const body = document.getElementById('sr-body');
    const sub = document.getElementById('sr-subtitle');
    const chSeg = document.getElementById('sr-channel-seg');
    const kSel = document.getElementById('sr-kiosk-select');
    const cSel = document.getElementById('sr-cln-select');
    if (!body) return;

    const isHideGlobalChannel = state.tab === 'staff' || state.tab === 'services';
    if (chSeg) chSeg.style.display = isHideGlobalChannel ? 'none' : 'inline-flex';
    if (kSel) kSel.style.display = isHideGlobalChannel ? 'none' : '';
    if (cSel) cSel.style.display = state.tab === 'services' ? 'none' : '';

    const cur = d.benchmarks[d.range];
    const clnLabel = state.cln === 'ALL'
      ? 'ทุกจุดบริการ'
      : (d.filters.clinics.find(c => c.cln === state.cln)?.clinicName || state.cln);
    const kioskLabel = state.kiosk === 'ALL' ? 'ทุกตู้ Kiosk' : state.kiosk;
    const insLabel = state.insGroup === 'ALL'
      ? ''
      : ` • สิทธิ์: ${(d.filters.insGroups || []).find(g => g.code === state.insGroup)?.label || state.insGroup}`;
    const holLabel = state.excludeHolidays ? ' • ไม่นับวันหยุด (จ.–ศ.)' : ' • รวมทุกวัน (รวมวันหยุด)';
    const dayUnit = d.avgDayLabel || (state.excludeHolidays ? 'วันทำการ' : 'วัน');
    if (sub) sub.textContent = `ช่วงข้อมูล: ${fmtThaiDate(cur.startDate)} – ${fmtThaiDate(cur.endDate)} (${cur.denomDays || cur.workdays} ${dayUnit}) • ${clnLabel} • ${kioskLabel}${insLabel}${holLabel}`;

    if (state.tab === 'overview') body.innerHTML = renderOverviewTab(d);
    else if (state.tab === 'time') body.innerHTML = renderTimeTab(d);
    else if (state.tab === 'kiosk_clinic') body.innerHTML = renderKioskClinicTab(d);
    else if (state.tab === 'staff') body.innerHTML = renderStaffTab(d);
    else if (state.tab === 'services') body.innerHTML = renderServicesTab(d);
    else if (state.tab === 'ins_group') body.innerHTML = renderInsGroupTab(d);

    bindTooltips(body);

    body.querySelectorAll('#sr-svc-source-seg [data-svcsource]').forEach((btn) => {
      btn.onclick = () => {
        state.svcSource = btn.dataset.svcsource;
        renderCurrentTab();
      };
    });

    body.querySelectorAll('#sr-svc-metric-seg [data-svcmetric]').forEach((btn) => {
      btn.onclick = () => {
        state.svcMetric = btn.dataset.svcmetric;
        renderCurrentTab();
      };
    });

    const jumpStaffBtn = body.querySelector('#sr-jump-staff-tab');
    if (jumpStaffBtn) {
      jumpStaffBtn.onclick = () => {
        state.tab = 'staff';
        document.querySelectorAll('#sr-tabs [data-srtab]').forEach(b => b.classList.toggle('active', b.dataset.srtab === 'staff'));
        renderCurrentTab();
      };
    }

    body.querySelectorAll('#sr-hour-mode-seg [data-hmode]').forEach((btn) => {
      btn.onclick = () => {
        state.hourStackMode = btn.dataset.hmode;
        renderCurrentTab();
      };
    });

    body.querySelectorAll('#sr-khm-mode-seg [data-khmmode]').forEach((btn) => {
      btn.onclick = () => {
        state.kioskHeatmapMode = btn.dataset.khmmode;
        renderCurrentTab();
      };
    });

    body.querySelectorAll('#sr-khm-scale-seg [data-khmscale]').forEach((btn) => {
      btn.onclick = () => {
        state.kioskHeatScale = btn.dataset.khmscale;
        renderCurrentTab();
      };
    });

    body.querySelectorAll('.sr-hm-appt-seg [data-hmappt]').forEach((btn) => {
      btn.onclick = () => {
        state.heatmapApptFilter = btn.dataset.hmappt;
        if (state.heatmapApptFilter !== 'all') state.heatmapStatMode = 'avg';
        renderCurrentTab();
      };
    });

    body.querySelectorAll('.sr-hm-stat-seg [data-hmstat]').forEach((btn) => {
      btn.onclick = () => {
        state.heatmapStatMode = btn.dataset.hmstat;
        renderCurrentTab();
      };
    });

    const clearKioskBtn = body.querySelector('#sr-clear-kiosk');
    if (clearKioskBtn) {
      clearKioskBtn.onclick = () => {
        state.kiosk = 'ALL';
        if (kSel) kSel.value = 'ALL';
        loadData(false);
      };
    }

    body.querySelectorAll('[data-pick-kiosk]').forEach((row) => {
      row.onclick = () => {
        const picked = row.dataset.pickKiosk;
        state.kiosk = state.kiosk === picked ? 'ALL' : picked;
        if (kSel) kSel.value = state.kiosk;
        loadData(false);
      };
    });

    body.querySelectorAll('[data-pick-cln]').forEach((row) => {
      row.onclick = () => {
        const picked = row.dataset.pickCln;
        state.cln = state.cln === picked ? 'ALL' : picked;
        if (cSel) cSel.value = state.cln;
        loadData(false);
      };
    });

    const iSel = document.getElementById('sr-ins-select');
    const clearInsBtn = body.querySelector('#sr-clear-ins');
    if (clearInsBtn) {
      clearInsBtn.onclick = () => {
        state.insGroup = 'ALL';
        if (iSel) iSel.value = 'ALL';
        loadData(false);
      };
    }

    body.querySelectorAll('[data-pick-ins]').forEach((row) => {
      row.onclick = () => {
        const picked = row.dataset.pickIns;
        state.insGroup = state.insGroup === picked ? 'ALL' : picked;
        if (iSel) iSel.value = state.insGroup;
        loadData(false);
      };
    });

    const staffSearchInput = body.querySelector('#sr-staff-search');
    if (staffSearchInput) {
      staffSearchInput.oninput = (e) => {
        state.staffSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderCurrentTab();
        const nextInput = body.querySelector('#sr-staff-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      };
    }
  }

  function populateDropdowns(d) {
    const cSel = document.getElementById('sr-cln-select');
    const kSel = document.getElementById('sr-kiosk-select');
    const iSel = document.getElementById('sr-ins-select');
    if (cSel) {
      cSel.innerHTML = `<option value="ALL">ทุกจุดบริการ / คลินิก (${d.filters.clinics.length})</option>` +
        d.filters.clinics.map(c =>
          `<option value="${escHtml(c.cln)}" ${c.cln === state.cln ? 'selected' : ''}>${escHtml(c.clinicName)} (${escHtml(c.cln)})</option>`
        ).join('');
    }
    if (kSel) {
      kSel.innerHTML = `<option value="ALL">ทุกตู้ Kiosk</option>` +
        d.filters.kiosks.map(k =>
          `<option value="${escHtml(k)}" ${k === state.kiosk ? 'selected' : ''}>${escHtml(k)}</option>`
        ).join('');
    }
    if (iSel && Array.isArray(d.filters.insGroups)) {
      iSel.innerHTML = `<option value="ALL">ทุกกลุ่มสิทธิ์การรักษา</option>` +
        d.filters.insGroups.map(g =>
          `<option value="${escHtml(g.code)}" ${g.code === state.insGroup ? 'selected' : ''}>${escHtml(g.label)}</option>`
        ).join('');
    }
    const sDate = document.getElementById('sr-start-date');
    const eDate = document.getElementById('sr-end-date');
    if (sDate && eDate && d.dateBounds) {
      sDate.min = d.dateBounds.min;
      sDate.max = d.dateBounds.max;
      eDate.min = d.dateBounds.min;
      eDate.max = d.dateBounds.max;
      if (!state.startDate) state.startDate = d.activeWindow?.startYmd || d.dateBounds.min;
      if (!state.endDate) state.endDate = d.activeWindow?.endYmd || d.dateBounds.max;
      sDate.value = state.startDate;
      eDate.value = state.endDate;
    }
  }

  async function loadData(forceRefresh) {
    if (state.loading) return;
    state.loading = true;
    const body = document.getElementById('sr-body');
    if (body) {
      body.innerHTML = '<div class="card"><div class="card-body text-muted text-center py-5"><i class="fas fa-spinner fa-spin mr-2"></i>กำลังประมวลผลข้อมูลการรับบริการย้อนหลัง 1 / 3 / 6 เดือน...</div></div>';
    }
    try {
      const qs = new URLSearchParams({
        range: state.range,
        cln: state.cln,
        kiosk: state.kiosk,
        ins_group: state.insGroup,
        channel: state.channel,
        exclude_holidays: state.excludeHolidays ? '1' : '0',
        refresh: forceRefresh ? '1' : '0',
      });
      if (state.range === 'custom' && state.startDate && state.endDate) {
        qs.set('start_date', state.startDate);
        qs.set('end_date', state.endDate);
      }
      const data = await api({ url: `/admin/api/service-report?${qs.toString()}`, method: 'GET' });
      state.data = data;
      populateDropdowns(data);
      renderCurrentTab();
    } catch (xhr) {
      const msg = (xhr && xhr.responseJSON && xhr.responseJSON.error) || 'โหลดรายงานการรับบริการไม่สำเร็จ';
      if (body) body.innerHTML = `<div class="alert alert-danger">${escHtml(msg)}</div>`;
      if (typeof toastErr === 'function') toastErr(msg);
    } finally {
      state.loading = false;
    }
  }

  function mountShell() {
    const root = document.getElementById('service-report-root');
    if (!root) return;
    root.innerHTML = `
      <style>
        .sr-header-card .card-body { padding: 1rem 1.15rem 0 !important; }
        .sr-seg-group {
          display: inline-flex; background: var(--bg, #f1f5f9); padding: 3px;
          border-radius: 8px; border: 1px solid var(--border, #e2e8f0); gap: 2px;
        }
        .sr-seg-btn {
          border: 0; background: transparent; padding: 0.32rem 0.7rem; border-radius: 6px;
          font-size: 0.8rem; font-weight: 600; color: var(--muted, #64748b); cursor: pointer; white-space: nowrap;
        }
        .sr-seg-btn.active {
          background: var(--surface, #fff); color: var(--primary, #3b82f6);
          box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
        }
        .sr-check-chip {
          display: inline-flex; align-items: center; gap: 6px; margin: 0 !important;
          padding: 0.36rem 0.75rem; border-radius: 8px;
          background: var(--bg, #f1f5f9); border: 1px solid var(--border, #e2e8f0);
          font-size: 0.8rem; font-weight: 600; color: var(--muted, #64748b);
          cursor: pointer; user-select: none; white-space: nowrap;
          transition: background .15s, border-color .15s, color .15s;
        }
        .sr-check-chip input[type="checkbox"] {
          margin: 0; width: 15px; height: 15px; accent-color: var(--primary, #3b82f6); cursor: pointer;
        }
        .sr-check-chip.is-checked {
          background: rgba(59, 130, 246, 0.1); border-color: rgba(59, 130, 246, 0.45);
          color: var(--primary, #3b82f6);
        }
        .sr-tabs {
          display: flex; align-items: center; gap: 4px; border-top: 1px solid var(--border, #e2e8f0);
          padding-top: 0.55rem; margin-top: 0.75rem; overflow-x: auto;
        }
        .sr-tab {
          border: 1px solid transparent; border-bottom: none; background: transparent;
          color: var(--muted, #64748b); font-size: 0.84rem; font-weight: 600;
          padding: 0.5rem 0.9rem; border-radius: 8px 8px 0 0; cursor: pointer; white-space: nowrap;
        }
        .sr-tab:hover { color: var(--text, #0f172a); background: rgba(15, 23, 42, 0.04); }
        .sr-tab.active {
          background: var(--bg, #f1f5f9); color: var(--primary, #3b82f6);
          border-color: var(--border, #e2e8f0); box-shadow: 0 -2px 0 var(--primary, #3b82f6) inset;
        }
        .sr-tab-staff.active { color: #7c3aed; box-shadow: 0 -2px 0 #7c3aed inset; }
        .sr-kpi-card {
          background: var(--surface, #fff); border: 1px solid var(--border, #e2e8f0);
          border-top: 3px solid #94a3b8; border-radius: 10px; padding: 0.85rem 1rem; height: 100%;
          box-shadow: var(--sh-sm);
        }
        .sr-kpi-label { font-size: 0.78rem; color: var(--muted, #64748b); font-weight: 600; margin-bottom: 0.2rem; }
        .sr-kpi-val { font-size: 1.55rem; font-weight: 700; line-height: 1.2; color: var(--text, #0f172a); }
        .sr-kpi-sub { font-size: 0.77rem; color: var(--muted, #64748b); margin-top: 0.3rem; }
        .sr-svg-chart { width: 100%; height: auto; display: block; }
        .sr-chart-hit { cursor: pointer; }
        .sr-chart-hit:hover rect { opacity: 0.88; }
        .sr-donut-layout { display: flex; align-items: center; gap: 1.15rem; flex-wrap: wrap; }
        .sr-donut-svg { width: 164px; height: 164px; flex-shrink: 0; }
        .sr-donut-seg { cursor: pointer; transition: opacity .14s; }
        .sr-donut-seg:hover { opacity: 0.82; }
        .sr-donut-legend { flex: 1; min-width: 210px; display: flex; flex-direction: column; gap: 0.6rem; }
        .sr-legend-row { display: flex; align-items: center; gap: 0.6rem; }
        .sr-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
        .sr-legend-info { flex: 1; min-width: 0; display: flex; flex-direction: column; }
        .sr-legend-val { text-align: right; display: flex; flex-direction: column; font-family: monospace; font-size: 0.85rem; }
        .sr-legend-val span { font-size: 0.74rem; color: var(--muted, #64748b); }
        .sr-trend { display: inline-flex; align-items: center; font-size: 0.72rem; font-weight: 700; padding: 1px 6px; border-radius: 999px; margin-left: 4px; }
        .sr-trend-up { background: #dcfce7; color: #15803d; }
        .sr-trend-down { background: #fee2e2; color: #b91c1c; }
        .sr-trend-flat { background: #f1f5f9; color: #64748b; }
        .sr-table { width: 100%; border-collapse: collapse; font-size: 0.83rem; }
        .sr-table th, .sr-table td { padding: 0.52rem 0.65rem; border-bottom: 1px solid var(--border, #e2e8f0); vertical-align: middle; }
        .sr-table th { font-size: 0.77rem; font-weight: 700; color: var(--muted, #64748b); background: var(--light, #f8fafc); position: sticky; top: 0; z-index: 1; white-space: nowrap; }
        .sr-table th.num, .sr-table td.num { text-align: right; white-space: nowrap; }
        .sr-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
        .sr-row-active { background: #eff6ff !important; }
        .sr-clickable-row { cursor: pointer; }
        .sr-clickable-row:hover { background: #f8fafc; }
        .sr-inline-bar-wrap { display: flex; align-items: center; gap: 0.45rem; }
        .sr-inline-bar-track { flex: 1; height: 8px; background: #e2e8f0; border-radius: 999px; overflow: hidden; min-width: 70px; }
        .sr-inline-bar-fill { height: 100%; border-radius: 999px; }
        .sr-heatmap-table { width: 100%; border-collapse: separate; border-spacing: 3px; font-size: 0.8rem; }
        .sr-heatmap-table th { font-size: 0.75rem; font-weight: 700; color: var(--muted, #64748b); padding: 0.35rem 0.2rem; text-align: center; }
        .sr-hm-day { text-align: center; background: var(--light, #f8fafc); border-radius: 6px; padding: 0.45rem 0.4rem; }
        .sr-hm-kiosk-name { text-align: left; background: var(--light, #f8fafc); border-radius: 6px; padding: 0.45rem 0.65rem; white-space: nowrap; }
        .sr-hm-cell { text-align: center; font-family: monospace; font-size: 0.77rem; font-weight: 700; padding: 0.46rem 0.2rem; border-radius: 6px; cursor: pointer; transition: transform .1s, box-shadow .1s; }
        .sr-hm-cell:hover { transform: scale(1.06); box-shadow: 0 2px 8px rgba(15, 23, 42, 0.2); position: relative; z-index: 2; }
        .sr-kiosk-hm-box { border: 1px solid var(--border, #e2e8f0); border-radius: 10px; padding: 0.75rem; background: var(--surface, #fff); height: 100%; }
        .sr-kiosk-hm-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 0.55rem; padding-bottom: 0.45rem; border-bottom: 1px solid var(--border, #e2e8f0); }
        .sr-kiosk-hm-title { font-size: 0.85rem; }
        .sr-heatmap-mini { border-spacing: 2px; font-size: 0.72rem; }
        .sr-heatmap-mini th { font-size: 0.68rem; padding: 0.2rem 0.1rem; }
        .sr-heatmap-mini .sr-hm-day { padding: 0.28rem 0.25rem; font-size: 0.72rem; }
        .sr-heatmap-mini .sr-hm-cell { padding: 0.28rem 0.1rem; font-size: 0.7rem; border-radius: 4px; }
        .sr-heat-swatch { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(15, 23, 42, 0.14); vertical-align: middle; }
        .sr-tooltip {
          position: fixed; z-index: 9999; display: none; pointer-events: none;
          background: rgba(15, 23, 42, 0.94); color: #f8fafc; font-size: 0.79rem; line-height: 1.48;
          padding: 0.5rem 0.7rem; border-radius: 8px; box-shadow: 0 8px 22px rgba(15, 23, 42, 0.28); max-width: 340px;
        }
      </style>

      <div class="card sr-header-card mb-3">
        <div class="card-body">
          <div class="d-flex justify-content-between align-items-start flex-wrap mb-2" style="gap:10px;">
            <div>
              <div class="d-flex align-items-center flex-wrap" style="gap:8px;">
                <h5 class="mb-0 font-weight-bold"><i class="fas fa-chart-area text-primary mr-1"></i> รายงานการรับบริการ &amp; วิเคราะห์ภาระงานหน้างาน</h5>
                <span class="badge badge-primary">มาตรฐานสากล ISO / Pareto 80-20</span>
              </div>
              <div id="sr-subtitle" class="small text-muted mt-1">กำลังโหลดข้อมูลวิเคราะห์ย้อนหลัง 1 / 3 / 6 เดือน...</div>
            </div>
            <div class="d-flex align-items-center" style="gap:6px;">
              <button type="button" id="sr-btn-csv" class="btn btn-sm btn-outline-secondary"><i class="fas fa-file-csv mr-1"></i>ส่งออก CSV</button>
              <button type="button" id="sr-btn-refresh" class="btn btn-sm btn-primary"><i class="fas fa-sync-alt mr-1"></i>รีเฟรชข้อมูล</button>
            </div>
          </div>

          <div class="d-flex align-items-center flex-wrap" style="gap:8px;">
            <div class="sr-seg-group" id="sr-range-seg">
              <button type="button" class="sr-seg-btn active" data-range="1m">1 เดือน (30 วัน)</button>
              <button type="button" class="sr-seg-btn" data-range="3m">3 เดือน (90 วัน)</button>
              <button type="button" class="sr-seg-btn" data-range="6m">6 เดือน (180 วัน)</button>
              <button type="button" class="sr-seg-btn" data-range="custom">กำหนดเอง</button>
            </div>

            <div id="sr-custom-date-wrap" class="d-none align-items-center" style="gap:5px;">
              <input type="date" id="sr-start-date" class="form-control form-control-sm" style="width:136px;" aria-label="วันที่เริ่มต้น">
              <span class="small text-muted">–</span>
              <input type="date" id="sr-end-date" class="form-control form-control-sm" style="width:136px;" aria-label="วันที่สิ้นสุด">
              <button type="button" id="sr-apply-custom" class="btn btn-sm btn-primary">ดูข้อมูล</button>
            </div>

            <div class="sr-seg-group" id="sr-channel-seg">
              <button type="button" class="sr-seg-btn active" data-channel="all">ทุกช่องทาง</button>
              <button type="button" class="sr-seg-btn" data-channel="kiosk">เฉพาะตู้ Kiosk</button>
              <button type="button" class="sr-seg-btn" data-channel="staff">เฉพาะเจ้าหน้าที่</button>
            </div>

            <select id="sr-cln-select" class="form-control form-control-sm" style="width:210px;">
              <option value="ALL">ทุกจุดบริการ / คลินิก</option>
            </select>

            <select id="sr-kiosk-select" class="form-control form-control-sm" style="width:195px;">
              <option value="ALL">ทุกตู้ Kiosk</option>
            </select>

            <select id="sr-ins-select" class="form-control form-control-sm" style="width:185px;">
              <option value="ALL">ทุกกลุ่มสิทธิ์การรักษา</option>
            </select>

            <label class="sr-check-chip is-checked" id="sr-exclude-holidays-wrap" for="sr-exclude-holidays" title="ไม่นับวันเสาร์–อาทิตย์ และวันหยุดราชการ (ตาราง holiday)">
              <input type="checkbox" id="sr-exclude-holidays" checked>
              <span>ไม่นับวันหยุด</span>
            </label>
          </div>

          <div class="sr-tabs" id="sr-tabs">
            <button type="button" class="sr-tab active" data-srtab="overview">1. ภาพรวม &amp; ค่าเฉลี่ย 1/3/6 เดือน</button>
            <button type="button" class="sr-tab" data-srtab="time">2. วิเคราะห์ตามช่วงเวลา &amp; Heatmap</button>
            <button type="button" class="sr-tab" data-srtab="kiosk_clinic">3. แยกตามตู้ Kiosk &amp; จุดบริการ (Pareto)</button>
            <button type="button" class="sr-tab sr-tab-staff" data-srtab="staff">4. การลงทะเบียนโดยเจ้าหน้าที่ (รายงานแยก)</button>
            <button type="button" class="sr-tab" data-srtab="services">5. แยกบริการ LAB / X-RAY / Clinic ตามช่วงเวลา</button>
            <button type="button" class="sr-tab" data-srtab="ins_group">6. แยกตามกลุ่มสิทธิ์การรักษา</button>
          </div>
        </div>
      </div>

      <div id="sr-body"></div>
      <div id="sr-tooltip" class="sr-tooltip"></div>
    `;

    const customWrap = root.querySelector('#sr-custom-date-wrap');
    root.querySelectorAll('#sr-range-seg [data-range]').forEach((btn) => {
      btn.onclick = () => {
        const nextRange = btn.dataset.range;
        if (state.range === nextRange && nextRange !== 'custom') return;
        state.range = nextRange;
        root.querySelectorAll('#sr-range-seg [data-range]').forEach(b => b.classList.toggle('active', b.dataset.range === state.range));
        if (customWrap) {
          customWrap.classList.toggle('d-none', state.range !== 'custom');
          customWrap.classList.toggle('d-inline-flex', state.range === 'custom');
        }
        if (state.range !== 'custom') loadData(false);
      };
    });

    const applyCustomBtn = root.querySelector('#sr-apply-custom');
    if (applyCustomBtn) {
      applyCustomBtn.onclick = () => {
        const sVal = root.querySelector('#sr-start-date')?.value || '';
        const eVal = root.querySelector('#sr-end-date')?.value || '';
        if (!sVal || !eVal) return;
        state.range = 'custom';
        state.startDate = sVal;
        state.endDate = eVal;
        loadData(false);
      };
    }

    root.querySelectorAll('#sr-channel-seg [data-channel]').forEach((btn) => {
      btn.onclick = () => {
        if (state.channel === btn.dataset.channel) return;
        state.channel = btn.dataset.channel;
        root.querySelectorAll('#sr-channel-seg [data-channel]').forEach(b => b.classList.toggle('active', b.dataset.channel === state.channel));
        loadData(false);
      };
    });

    root.querySelector('#sr-cln-select').onchange = (e) => {
      state.cln = e.target.value || 'ALL';
      loadData(false);
    };

    root.querySelector('#sr-kiosk-select').onchange = (e) => {
      state.kiosk = e.target.value || 'ALL';
      loadData(false);
    };

    root.querySelector('#sr-ins-select').onchange = (e) => {
      state.insGroup = e.target.value || 'ALL';
      loadData(false);
    };

    const holCheck = root.querySelector('#sr-exclude-holidays');
    const holWrap = root.querySelector('#sr-exclude-holidays-wrap');
    if (holCheck) {
      holCheck.onchange = (e) => {
        state.excludeHolidays = Boolean(e.target.checked);
        if (holWrap) holWrap.classList.toggle('is-checked', state.excludeHolidays);
        loadData(false);
      };
    }

    root.querySelectorAll('#sr-tabs [data-srtab]').forEach((btn) => {
      btn.onclick = () => {
        if (state.tab === btn.dataset.srtab) return;
        state.tab = btn.dataset.srtab;
        root.querySelectorAll('#sr-tabs [data-srtab]').forEach(b => b.classList.toggle('active', b.dataset.srtab === state.tab));
        renderCurrentTab();
      };
    });

    root.querySelector('#sr-btn-refresh').onclick = () => loadData(true);
    root.querySelector('#sr-btn-csv').onclick = exportCsv;
  }

  function ensure() {
    if (!mounted) {
      mounted = true;
      mountShell();
    }
    if (!state.data && !state.loading) {
      loadData(false);
    }
  }

  return { ensure, reload: () => loadData(true) };
})();
