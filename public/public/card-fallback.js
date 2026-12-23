(() => {
  const clinicDisplayName = (clinic) => {
    const raw = String(clinic?.name || clinic?.cln || '');
    const searchable = `${raw} ${String(clinic?.cln || '')}`;
    if (/\bemergency(?:\s+room)?\b|\bER\b|ห้องฉุกเฉิน/iu.test(searchable)) return 'ห้องฉุกเฉิน (ER)';
    if (/ชันสูตร|พยาธิวิทยา|pathology/iu.test(searchable)) return 'ห้องแลป';
    if (/กายภาพ|physical\s*therapy|physiotherapy/iu.test(searchable)) return 'คลินิกกายภาพ';
    return raw;
  };
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const waitingNow = (clinic) => {
    const hours = clinic?.open_hours || {};
    if (hours.is_24h) return Number(clinic?.queue?.waiting_total) || 0;
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const parse = (value, fallback) => {
      const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
      return match ? Number(match[1]) * 60 + Number(match[2]) : fallback;
    };
    return minutes >= parse(hours.open, 360) && minutes < parse(hours.close, 960)
      ? Number(clinic?.queue?.waiting_total) || 0 : 0;
  };
  const render = async () => {
    if (window.__wrDashboardAppActive) return;
    const grid = document.getElementById('cards-grid');
    if (!grid || grid.children.length) return;
    try {
      const response = await fetch('/api/overview', { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json();
      if (window.__wrDashboardAppActive || grid.children.length) return;
      const active = (payload.data || []).filter((c) => Number(c?.queue?.arrivals_today) > 0);
      if (!active.length) return;
      grid.innerHTML = active.map((c) => `<div class="card" data-cln="${escapeHtml(c.cln)}" style="--card-accent:#2d9be8"><div class="card-head"><span class="card-kicker">คิวปัจจุบัน</span><span class="card-dot"></span></div><h3>${escapeHtml(clinicDisplayName(c))}</h3><div class="big"><strong>${waitingNow(c)}</strong><small>คิวรอ</small></div><div class="meta"><span>ยอดวันนี้ ${escapeHtml(c.queue.arrivals_today)}</span><span>ตรวจแล้ว ${escapeHtml(c.queue.finished_today)}</span></div></div>`).join('');
      grid.hidden = false;
    } catch (_) {}
  };
  window.setTimeout(() => { void render(); }, 5000);
})();
