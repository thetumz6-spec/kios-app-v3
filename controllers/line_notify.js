/**
 * line_notify.js — LINE Notify sender for admin alerts (https://notify-api.line.me)
 * Token/configurable from Admin page (group: line_notify).
 */
const axios = require('axios');
const settings = require('./settings');

async function sendLineNotify(message) {
  const enabled = settings.get('line_notify_enabled');
  const token = settings.getStr('line_notify_token');
  if (!enabled || !token) return { sent: false, reason: 'LINE Notify ยังไม่ได้เปิดใช้งาน หรือยังไม่ได้ตั้งค่า Token' };
  try {
    const resp = await axios.post(
      'https://notify-api.line.me/api/notify',
      new URLSearchParams({ message }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${token}` }, timeout: 10000 }
    );
    return { sent: resp.status === 200, status: resp.status, body: resp.data };
  } catch (err) {
    const status = err.response?.status;
    const detail = status === 401 ? 'Token ไม่ถูกต้อง' : status === 429 ? 'ยิงถี่เกินไป (rate limit)' : err.message;
    return { sent: false, status, error: detail };
  }
}

module.exports = { sendLineNotify };
