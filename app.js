const fastify = require('fastify')({ logger: true });
const path = require('path');
const Minio = require('minio');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, 'config.env') });

const PORT = parseInt(process.env.PORT || '40004', 10);
const HOST = process.env.HOST || '0.0.0.0';

fastify.register(require('@fastify/cors'), {
  origin: '*',
  allowedHeaders: ['Content-Type', 'Authorization'],
  methods: ['GET', 'POST', 'PUT', 'DELETE']
});

fastify.register(require('@fastify/multipart'), {
  limits: {
    fieldNameSize: 200,
    fieldSize: 1024 * 1024 * 200,
    fields: 10,
    fileSize: 1024 * 1024 * 200,
    files: 1,
  }
});

fastify.register(require('@fastify/static'), {
  root: path.join(__dirname, 'public'),
  prefix: '/public/',
  constraints: {}
});

/*======================================= Function ========================================*/
const { PDF_queue } = require('./controllers/queue');
const { PDF_queue30 } = require('./controllers/queue_30');
const { PDF_hislot, resolveHislotInfo, evaluateRegisterWindow } = require('./controllers/queue_hislot');
const { resolveQueueDisplay } = require('./controllers/queue_display');
const { notify_queue } = require('./controllers/queue_notify');
const { notify_dm } = require('./controllers/dm_notify');
const { notify_massage } = require('./controllers/massage_notify');
const { list_hcode } = require('./controllers/list_hcode');
const { list_cln } = require('./controllers/list_cln');
const { list_pttype_local } = require('./controllers/list_pttype_local');
const { list_pttype_map } = require('./controllers/list_pttype_map');
const { kios_pttype_map_cln } = require('./controllers/kios_pttype_map_cln');
const { pt_search } = require('./controllers/pt_search');
const { pttype_check } = require('./controllers/pttype_check');
const { fudate_check } = require('./controllers/fudate_check');
const { q4u_save } = require('./controllers/q4u_save');
const { auth_save } = require('./controllers/auth_save');
const { pt_tel_update } = require('./controllers/pt_tel_update');
const { pt_image_update } = require('./controllers/pt_image_update');
const { check_regist } = require('./controllers/check_regist');
const { inst_ovst } = require('./controllers/inst_ovst');
const { json_dashboard } = require('./controllers/dashboard');
const { SENDFDH } = require('./controllers/send_fdh');
const { send_saveDraft } = require('./controllers/send_saveDraft');
const { send_reclaimCode } = require('./controllers/send_reclaimCode');
const { SENDcloseVisit } = require('./controllers/send_closevisit');
const { SENDcloseVisitCheck } = require('./controllers/send_closevisitCheck');
const { check_authenPCU } = require('./controllers/check_authenPCU');

const settings = require('./controllers/settings');
const { registerAdminRoutes } = require('./controllers/admin_api');
const { handleHeartbeat, checkOffline } = require('./controllers/kios_status');
const { getActiveQueueGroupMap, createSharedQueue } = require('./controllers/queue_group');
const { hi7QueueCreate } = require('./controllers/hi7_queue');
const { synthesizeTTS } = require('./controllers/tts_voice');
/*======================================= route ========================================*/

fastify.post('/getpdf/:filename', async (request, reply) => {
  try {
    const pdf_ = request.params.filename;
    const { body } = request;

    let buffer = null;

    switch (pdf_) {
      case 'queue': {
        // ตรวจสอบจาก oapp.slot_id — ถ้าเป็นนัดแบบ Hislot ใช้ฟอร์มพิมพ์ Hislot อัตโนมัติ
        const slotInfo = await resolveHislotInfo(body);
        const baseBody = (slotInfo && slotInfo.is_slot) ? { ...body, ...slotInfo } : body;
        const qDisplay = await resolveQueueDisplay(baseBody);
        const notifyBody = { ...baseBody, ...qDisplay };
        if (slotInfo && slotInfo.is_slot) {
          buffer = await PDF_hislot(notifyBody);
        } else {
          buffer = await PDF_queue(notifyBody);       // ✅ รอสร้าง PDF
        }
        await notify_queue(notifyBody);         // ✅ รอส่ง notify
        break;
      }
      case 'hislot': {
        const slotInfo = await resolveHislotInfo(body);
        const baseHislot = slotInfo ? { ...body, ...slotInfo } : body;
        const qDisplay = await resolveQueueDisplay(baseHislot);
        const hislotBody = { ...baseHislot, ...qDisplay };
        buffer = await PDF_hislot(hislotBody);
        await notify_queue(hislotBody);
        break;
      }
      case 'queue30': {
        const qDisplay = await resolveQueueDisplay(body);
        const body30 = { ...body, ...qDisplay };
        buffer = await PDF_queue30(body30);       // ✅ รอสร้าง PDF
        await notify_queue(body30);             // ✅ รอส่ง notify
        break;
      }
      default:
        return reply.status(400).send({ error: 'Unknown PDF type' });
    }

    if (!buffer) {
      return reply.status(500).send({ error: 'PDF generation failed' });
    }

    reply
      .type('application/pdf')
      .header('Content-Disposition', 'attachment; filename=queue.pdf')
      .send(buffer);

  } catch (error) {
    console.error(error);
    reply.status(500).send({ error: 'Something went wrong' });
  }
});


fastify.post('/getData/queue_notify', async (request, reply) => {
  try {
      const { body } = request;
      const data = await notify_queue (body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong queue_notify' });
  }
});

fastify.post('/getData/dm_notify', async (request, reply) => {
  try {
      const { body } = request;
      const data = await notify_dm (body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong queue_notify' });
  }
});

fastify.post('/getData/massage_notify', async (request, reply) => {
  try {
      const { body } = request;
      const data = await notify_massage (body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong notify_massage' });
  }
});


fastify.get('/getData/list_cln', async (request, reply) => {
  try {
      const data = await list_cln();
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong list_cln' });
  }
});

fastify.get('/getData/list_hcode', async (request, reply) => {
  try {
      const data = await list_hcode();
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong list_hcode' });
  }
});

fastify.get('/getData/list_pttype_local', async (request, reply) => {
  try {
      const data = await list_pttype_local();
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong list_pttype_local' });
  }
});

fastify.get('/getData/list_pttype_map', async (request, reply) => {
  try {
      const data = await list_pttype_map();
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong list_pttype_map' });
  }
});

fastify.get('/getData/kios_pttype_map_cln', async (request, reply) => {
  try {
      const data = await kios_pttype_map_cln();
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong kios_pttype_map_cln' });
  }
});

fastify.post('/getData/pt_search', async (request, reply) => {
  const { body } = request;
  let pid = body.pid
      try {
      const data = await pt_search(pid);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong pt_search' });
  }
});

fastify.post('/getData/pttype_check', async (request, reply) => {
  const { body } = request;
      try {
      const data = await pttype_check(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong pttype_check' });
  }
});

fastify.post('/getData/fudate_check', async (request, reply) => {
  const { body } = request;
      try {
      const data = await fudate_check(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong fudate_check' });
  }
});

// ตรวจสอบนัดแบบ Hislot (เช็คจาก oapp.slot_id)
fastify.post('/getData/hislot_check', async (request, reply) => {
  try {
    const slot = await resolveHislotInfo(request.body || {});
    if (!slot) return reply.send({ is_slot: false });
    const win = evaluateRegisterWindow(slot);
    reply.send({
      is_slot: true,
      ...slot,
      can_register_now: win.allowed !== false,
      register_block_title: win.title || '',
      register_block_message: win.message || '',
      register_block_align: win.align || 'center',
      wait_minutes: win.wait_minutes || 0,
    });
  } catch (error) {
    console.error(error);
    reply.status(500).send({ error: 'Something went wrong hislot_check' });
  }
});

fastify.post('/getData/q4u_save', async (request, reply) => {
  const { body } = request;
      try {
      const data = await q4u_save(body);
      reply.send(data);
  } catch (error) {
      reply.send(0);
  }
});

// สร้างคิวโหมด hi7 (สลับกับ Q4U ด้วย setting queue_system_mode)
fastify.post('/getData/hi7_queue_create', async (request, reply) => {
  const { body } = request;
  try {
    const data = await hi7QueueCreate(body || {});
    reply.send(data);
  } catch (error) {
    console.error(error);
    reply.status(500).send({ ok: 0, error: 'Something went wrong hi7_queue_create' });
  }
});

fastify.post('/getData/auth_save', async (request, reply) => {
  const { body } = request;
      try {
      const data = await auth_save(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong auth_save' });
  }
});

fastify.post('/getData/pt_tel_update', async (request, reply) => {
  const { body } = request;
      try {
      const data = await pt_tel_update(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong pt_tel_update' });
  }
});

fastify.post('/getData/pt_image_update', async (request, reply) => {
  const { body } = request;
      try {
      const data = await pt_image_update(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong pt_image_update' });
  }
});

fastify.post('/getData/check_regist', async (request, reply) => {
  const { body } = request;
      try {
      const data = await check_regist(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong check_regist' });
  }
});

fastify.post('/getData/inst_ovst', async (request, reply) => {
  const { body } = request;
      try {
      const data = await inst_ovst(body);
      reply.send(data);
  } catch (error) {
      console.error(error);
      reply.status(500).send({ error: 'Something went wrong inst_ovst' });
  }
});


 fastify.post('/getData/sendFDH', async (request, reply) => {
  const { body } = request;
  try {
    const data = await SENDFDH(body);
    reply.send(data);
  } catch (error) {

    if (error.status) {

      reply.status(error.status).send({
        status: error.status,
        error: error.message || 'An error occurred',
        message_th: error.message_th || 'พบข้อผิดพลาด',
      });
    } else {

      reply.status(500).send({
        status: error.status,
        error: error.message || 'Internal Server Error',
        message_th: 'ข้อผิดพลาดจากเซิร์ฟเวอร์',
      });
    }
  }
});

fastify.post('/getData/saveDarft', async (request, reply) => {
  const { body } = request;
  try {
    const data = await send_saveDraft(body);
    reply.send(data);
  } catch (error) {

    if (error.status) {

      reply.status(error.status).send({
        status: error.status,
        error: error.message || 'An error occurred',
        message_th: error.message_th || 'พบข้อผิดพลาด',
      });
    } else {

      reply.status(500).send({
        status: error.status,
        error: error.message || 'Internal Server Error',
        message_th: 'ข้อผิดพลาดจากเซิร์ฟเวอร์',
      });
    }
  }
});

fastify.post('/getData/send_closevisit', async (request, reply) => {
  const { body } = request;
  try {
    const data = await SENDcloseVisit(body);
    reply.send(data);
  } catch (error) {

    if (error.status) {

      reply.status(error.status).send({
        status: error.status,
        error: error.message || 'An error occurred',
        message_th: error.message_th || 'พบข้อผิดพลาด',
      });
    } else {

      reply.status(500).send({
        status: error.status,
        error: error.message || 'Internal Server Error',
        message_th: 'ข้อผิดพลาดจากเซิร์ฟเวอร์',
      });
    }
  }
});

fastify.post('/getData/send_closevisitCheck', async (request, reply) => {
  const { body } = request;
  try {
    const data = await SENDcloseVisitCheck(body);
    reply.send(data);
  } catch (error) {
    if (error.status) {
      reply.status(error.status).send({
        status: error.status,
        error: error.message || 'An error occurred',
        message_th: error.message_th || 'พบข้อผิดพลาด',
      });
    } else {
      reply.status(500).send({
        status: error.status,
        error: error.message || 'Internal Server Error',
        message_th: 'ข้อผิดพลาดจากเซิร์ฟเวอร์',
      });
    }
  }
});


fastify.post('/ptimage/base64', async (request, reply) => {

  // MinIO config ปรับได้จากหน้า Admin (กลุ่ม minio) — ค่า default เท่าค่าเดิมที่เคย hardcode ไว้
  const minioClient = new Minio.Client(settings.minioOptions());

  const bucketName = settings.getStr('minio_bucket');

  try {
    const { base64Data, filename } = request.body

    // Validate input
    if (!base64Data || !filename) {
      return reply.status(400).send({ message: 'Base64 data and filename are required' })
    }

    // Remove the Base64 header
    const base64Image = base64Data.replace(/^data:image\/jpeg;base64,/, '')

    // Convert Base64 to Buffer
    const imageBuffer = Buffer.from(base64Image, 'base64')

    // Save to temporary file
    const tempFilePath = path.join(__dirname, 'tmp', `${filename}.jpg`);
    fs.mkdirSync(path.dirname(tempFilePath), { recursive: true });
    fs.writeFileSync(tempFilePath, imageBuffer)

    // Upload to MinIO
    await minioClient.fPutObject(bucketName, `${filename}.jpg`, tempFilePath, {
      'Content-Type': 'image/jpeg'
    })

    // Delete the temporary file
    fs.unlinkSync(tempFilePath)

    return reply.status(201).send({ message: `Successfully uploaded file: ${filename}.jpg` })
  } catch (error) {
    console.error(error)
    return reply.status(500).send({ error: error.message })
  }
});

/*====================== Admin / monitoring (ใหม่ — ไม่กระทบ route เดิม) ======================*/

// ตรวจสอบสุขภาพระบบ (public, สำหรับ uptime monitoring / docker healthcheck)
fastify.get('/health', async () => {
  const mem = process.memoryUsage();
  return {
    status: 'ok',
    uptime_sec: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    memory_mb: Math.round(mem.rss / 1024 / 1024),
    node: process.version,
    settings_ready: settings.isReady(),
  };
});

// config สาธารณะสำหรับหน้า kiosk (URL รูปผู้ป่วยจาก MinIO, โหมดคิว q4u/hi7, คิวรวมคลินิก, รูปสไลด์, เวลาเปิด-ปิดบริการ ฯลฯ)
fastify.get('/getData/public_config', async () => ({
  minio_public_base_url: settings.getStr('minio_public_base_url'),
  kiosk_logo_url: settings.getStr('kiosk_logo_url') || '/public/img/LOGO-HOSP.png',
  kiosk_slides: settings.getSlidesConfig(),
  kiosk_service_time: settings.getKioskServiceTimeConfig(),
  queue_print_copies: Number(settings.get('queue_print_copies')) || 2,
  queue_system_mode: (settings.getStr('queue_system_mode') || 'q4u').toLowerCase(),
  heartbeat_interval_sec: 30,
  queue_groups: await getActiveQueueGroupMap(),
}));

// รายการ mapping คิวรวมคลินิกที่เปิดใช้งาน (safe fallback = {} หากยังไม่มีตาราง)
fastify.get('/getData/queue_groups', async () => {
  return await getActiveQueueGroupMap();
});

// สร้างคิวรวมแบบรันเลขเองใน Kiosk (ใช้เมื่อกลุ่มตั้งค่า queue_mode = 'local')
fastify.post('/getData/shared_queue_create', async (request, reply) => {
  try {
    const data = await createSharedQueue(request.body || {});
    reply.send(data);
  } catch (error) {
    console.error('shared_queue_create error:', error);
    reply.status(500).send({ ok: 0, error: 'Something went wrong shared_queue_create' });
  }
});

// heartbeat จากตู้ kiosk (public เหมือน /getData/* อื่นๆ)
fastify.post('/getData/kios_heartbeat', async (request, reply) => {
  // ตารางระบบ (kios_heartbeat ฯลฯ) ยังไม่ถูกสร้าง — ตอบกลับแบบสงบ ไม่ยิง 500 ให้หน้าตู้
  // เมื่อ DBA รัน sql/init_admin_tables.sql แล้ว ระบบจะเริ่มบันทึกสถานะเองภายใน 15 วินาที
  if (!settings.isReady()) {
    return reply.send({ ok: false, reason: 'admin_tables_not_ready' });
  }
  try {
    const ip = request.headers['x-forwarded-for']?.split(',')[0]?.trim() || request.ip;
    const data = await handleHeartbeat(request.body || {}, ip, request.headers['user-agent']);
    reply.send(data);
  } catch (error) {
    console.error('kios_heartbeat error:', error.message);
    reply.status(500).send({ error: 'heartbeat failed' });
  }
});

// หน้า admin (login แยก)
fastify.get('/admin', async (req, reply) => reply.sendFile('admin/index.html'));
fastify.get('/admin/login', async (req, reply) => reply.sendFile('admin/login.html'));

registerAdminRoutes(fastify).catch(err => fastify.log.error(err, 'admin routes failed to register'));

/*====================== Background jobs (อ่านค่า interval จาก settings ได้) ======================*/

const jobTimers = {};
function scheduleJob(name, fn, settingKey) {
  const run = async () => {
    try { await fn(); } catch (e) { fastify.log.error(e, `${name} failed`); }
    const sec = Math.max(1, Number(settings.get(settingKey)) || 30);
    jobTimers[name] = setTimeout(run, sec * 1000);
    jobTimers[name].unref?.();
  };
  run();
}

scheduleJob('json_dashboard', json_dashboard, 'job_dashboard_interval_sec');       // default 180 วิ (เดิม 3 นาที)
scheduleJob('send_reclaimCode', send_reclaimCode, 'job_reclaim_interval_sec');     // default 30 วิ (เดิม 30 วิ)
scheduleJob('check_authenPCU', check_authenPCU, 'job_authen_pcu_interval_sec');    // default 10 วิ (เดิม 10 วิ)
scheduleJob('kios_status_check', checkOffline, 'job_status_check_interval_sec');   // default 60 วิ (ใหม่)

// เตรียมตาราง settings/admin/status + seed ค่าเริ่มต้น (retry เองถ้า DB ยังไม่พร้อม)
settings.init(fastify.log);

/*======================================================================================*/

fastify.get('/api/tts', async function (req, reply) {
  try {
    const text = String((req.query && req.query.text) || '').trim();
    const style = String((req.query && req.query.style) || 'female').trim();
    if (!text) {
      return reply.status(400).send({ error: 'Missing text parameter' });
    }
    const buf = await synthesizeTTS(text, style);
    return reply
      .type('audio/mpeg')
      .header('Cache-Control', 'public, max-age=86400')
      .send(buf);
  } catch (error) {
    fastify.log.error({ err: error.message }, 'TTS generation failed');
    return reply.status(500).send({ error: 'TTS generation failed' });
  }
});

fastify.get('/', async function (req, reply) {
  try {
  return reply.sendFile('index.html');
} catch (error) {
  console.error(error);
  reply.status(500).send({ error: 'Something went wrong' });
}
});

/*====================== Standard error handling + graceful shutdown ======================*/

fastify.setNotFoundHandler((request, reply) => {
  reply.status(404).send({ error: 'Not found', path: request.url });
});

fastify.setErrorHandler((error, request, reply) => {
  const status = error.status || error.statusCode || 500;
  fastify.log.error({ err: error.message, url: request.url }, 'unhandled error');
  reply.status(status).send({ error: error.message || 'Internal Server Error' });
});

function shutdown(signal) {
  fastify.log.warn(`${signal} received — shutting down gracefully`);
  Object.values(jobTimers).forEach(t => clearTimeout(t));
  fastify.close(() => {
    const { db_, db2_ } = require('./controllers/db_config');
    Promise.all([db_.end(), db2_.end()]).catch(() => {}).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

fastify.listen({
  port: PORT, host: HOST
}, (err, address) => {
  if (err) {
      console.error(err);
      process.exit(1);
  }
  console.log(`Server listening at ${address}`);
  console.log(`Admin console: http://localhost:${PORT}/admin`);
});
