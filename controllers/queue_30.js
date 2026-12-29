const { PDFpath_ } = require('./db_config');
const PDFDocument = require("pdfkit-table");
const QRCode = require('qrcode');
const settings = require('./settings');
const { formatQueueDisplay } = require('./queue_display');
const { getSavedLayout, renderTicketPdf, generateQrBuffer } = require('./ticket_renderer');

async function PDF_queue30(body) {
  const saved = getSavedLayout('queue30');
  if (saved) {
    try {
      return await renderTicketPdf(saved, body);
    } catch (e) {
      console.error('ticket30 layout render failed, fallback to default:', e.message);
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
      const imageBuffer = await generateQrBuffer(vn);

      // ✅ สร้าง PDF ลง memory
      const doc = new PDFDocument({ margin: 110, size: 'A3' });
      const buffers = [];

      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => {
        const pdfBuffer = Buffer.concat(buffers);
        resolve(pdfBuffer);
      });

      doc.image('./img/logo-mini.png', 120, 0, { width: 110, height: 110 });
      doc.image(imageBuffer, 190, 760, { width: 480, height: 480 });

      doc.moveUp(7);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(hospname, { width: 650, align: 'center' });
      doc.moveUp(0.20);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(80).text(clnname, { width: 650, align: 'center' });
      doc.moveUp(0.35);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(100).text(`HN ${hn}`, { width: 650, align: 'center' });
      doc.moveUp(0.30);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(80).text(fullname, { width: 650, align: 'center' });
      doc.moveUp(0.20);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(`เพศ: ${sex} อายุ: ${age} ปี`, { width: 650, align: 'center' });
      doc.moveUp(0.20);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(pttype, { width: 650, align: 'center' });
      doc.moveUp(0.8);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(150).text(queueNumber, { width: 650, align: 'center' });
      const qDisp = body.queueDisplay !== undefined
        ? { text: String(body.queueDisplay || '').trim(), fontSize: Number(body.queueDisplayFontSize) || 56 }
        : formatQueueDisplay(body);
      if (qDisp && qDisp.text) {
        doc.moveUp(0.45);
        doc.font('./fonts/THSarabun Bold.ttf').fontSize(qDisp.fontSize || 56).text(qDisp.text, { width: 650, align: 'center' });
        doc.moveUp(0.1);
      } else {
        doc.moveUp(0.3);
      }
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(60).text(`เลข Authen ${authencode}`, { width: 650, align: 'center' });
      doc.moveUp(0.10);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(45).text(`วันที่ ${datetime} น.`, { width: 650, align: 'center' });
      doc.moveUp(0.10);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(45).text(`ระบบตู้ KIOS : ${kios_name}`, { width: 650, align: 'center' });
      doc.moveUp(0.10);
      doc.font('./fonts/THSarabun Bold.ttf').fontSize(45).text(`* บัตร 2 ส่วน สำหรับ จนท. และ ผู้รับบริการ *`, { width: 650, align: 'left' });    
    
const text1 = settings.getStr('queue30_note1');
const text2 = settings.getStr('queue30_note2');
const fontSize = 60;
const boxWidth = 700;
const lineSpacing = 5; // ช่องว่างระหว่างข้อความ

// ตั้งฟอนต์
doc.font('./fonts/THSarabun Bold.ttf').fontSize(fontSize);

// คำนวณความสูงกล่องจากข้อความ 2 บรรทัด + padding
const boxHeight = fontSize * 2 + lineSpacing + 15; // 20 = padding บน/ล่าง

// คำนวณตำแหน่งกลางหน้ากระดาษ
const centerX = 90;
const centerY = 670;
 

// วาดกล่อง
doc.rect(centerX, centerY, boxWidth, boxHeight)
   .lineWidth(2)
   .strokeColor('black')
   .stroke();

// วางข้อความแรก
doc.text(text1, 110, centerY + 5, { // +10 = padding บน
  width: boxWidth,
  align: 'left'
});

// วางข้อความที่สอง
doc.text(text2, 110, centerY + 5 + fontSize + lineSpacing, { // เลื่อนลงตาม fontSize + spacing
  width: boxWidth,
  align: 'left'
});

      doc.end();

    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { PDF_queue30 };
