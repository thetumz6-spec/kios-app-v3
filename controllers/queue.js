const { PDFpath_ } = require('./db_config');
const PDFDocument = require("pdfkit-table");
const QRCode = require('qrcode');
const settings = require('./settings');
const { formatQueueDisplay } = require('./queue_display');
const { getSavedLayout, renderTicketPdf, generateQrBuffer } = require('./ticket_renderer');

async function PDF_queue(body) {
  const saved = getSavedLayout('queue');
  if (saved) {
    try {
      return await renderTicketPdf(saved, body);
    } catch (e) {
      console.error('ticket layout render failed, fallback to default:', e.message);
    }
  }
  return new Promise(async (resolve, reject) => {
    try {
      let {
        vn,
        hn,
        fullname,
        sex,
        age,
        pttype,
        queueNumber,
        authencode,
        datetime,
        qname,
        kios_name,
        hospname,
        clnname
      } = body;

      sex = sex == 1 ? 'ชาย' : 'หญิง';
      hospname = hospname || ' ';
      clnname = clnname || ' ';
      hn = hn || '-';
      fullname = fullname || ' ';
      pttype = pttype || ' ';
      queueNumber = (queueNumber !== undefined && queueNumber !== null && String(queueNumber).trim() !== '') ? String(queueNumber) : '-';
      authencode = authencode || '-';
      datetime = datetime || '-';
      kios_name = kios_name || '-';

      // ✅ สร้าง QR Code ขอบบาง คมชัดสูง
      const imageBuffer = await generateQrBuffer(`${settings.getStr('queue_qr_track_url')}?vn=${vn}#${vn}`);

      // ✅ สร้าง PDF ลง memory
      const doc = new PDFDocument({ margin: 110, size: 'A3' });
      const buffers = [];

      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => {
        const pdfBuffer = Buffer.concat(buffers);
        resolve(pdfBuffer);
      });

      doc.image('./img/logo-mini.png', 120, 15, { width: 110, height: 110 });
      doc.image(imageBuffer, 190, 680, { width: 480, height: 480 });

      doc.moveUp(5.5);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(hospname, { width: 650, align: 'center' });
      doc.moveUp(0.20);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(80).text(clnname, { width: 650, align: 'center' });
      doc.moveUp(0.30);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(100).text(`HN ${hn}`, { width: 650, align: 'center' });
      doc.moveUp(0.30);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(80).text(fullname, { width: 650, align: 'center' });
      doc.moveUp(0.20);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(`เพศ: ${sex} อายุ: ${age} ปี`, { width: 650, align: 'center' });
      doc.moveUp(0.20);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(pttype, { width: 650, align: 'center' });
      doc.moveUp(0.5);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(150).text(queueNumber, { width: 650, align: 'center' });
      const qDisp = body.queueDisplay !== undefined
        ? { text: String(body.queueDisplay || '').trim(), fontSize: Number(body.queueDisplayFontSize) || 56 }
        : formatQueueDisplay(body);
      if (qDisp && qDisp.text) {
        doc.moveUp(0.35);
        doc.font('./fonts/THSarabun Bold.ttf').fontSize(qDisp.fontSize || 56).text(qDisp.text, { width: 650, align: 'center' });
        doc.moveUp(0.05);
      } else {
        doc.moveUp(0.2);
      }
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(`เลข Authen ${authencode}`, { width: 650, align: 'center' });
      doc.moveUp(0.10);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(45).text(`วันที่ ${datetime} น.`, { width: 650, align: 'center' });
      doc.moveUp(0.10);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(45).text(`ระบบตู้ KIOS : ${kios_name}`, { width: 650, align: 'center' });
      doc.moveUp(0.10);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(45).text(`** บัตร 2 ส่วน สำหรับ จนท. และ ผู้รับบริการ **`, { width: 750, align: 'left' });

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { PDF_queue };
