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

window.setInterval(() => {
  if (window.__wrDashboardAppActive) return;
  const grid = document.getElementById('cards-grid');
  if (!grid) return;
  if (grid.children.length) {
    grid.hidden = false;
    return;
  }
  fetch('/api/overview').then((response) => response.json()).then((payload) => {
    if (window.__wrDashboardAppActive) return;
    const active = (payload.data || []).filter((clinic) => Number(clinic?.queue?.arrivals_today) > 0);
    grid.innerHTML = active.map((clinic) => `
      <div class="card" style="--card-accent:#2d9be8">
        <div class="card-head"><span class="card-kicker">คิวปัจจุบัน</span><span class="card-dot"></span></div>
        <h3>${escapeHtml(clinicDisplayName(clinic))}</h3>
        <div class="big"><strong>${waitingNow(clinic)}</strong><small>คิวรอ</small></div>
        <div class="meta"><span>ยอดวันนี้ ${clinic.queue.arrivals_today}</span><span>จบแล้ว ${clinic.queue.finished_today}</span></div>
      </div>`).join('');
  }).catch(() => {});
}, 1000);
