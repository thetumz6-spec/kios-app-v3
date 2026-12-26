const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const { checkHislotRegisterWindow } = require('./queue_hislot');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function fudate_check(body) {
  
  const data = await query_connect(body);
  if (Array.isArray(data) && data.length > 0 && body && body.hn) {
    const slotWindowCache = new Map();
    for (const row of data) {
      const slotId = Number(row.slot_id) || 0;
      if (slotId > 0) {
        if (!slotWindowCache.has(slotId)) {
          try {
            const win = await checkHislotRegisterWindow({
              hn: body.hn,
              cln: row.slot_cln || row.cln,
              slot_id: slotId,
            });
            slotWindowCache.set(slotId, win);
          } catch (_) {
            slotWindowCache.set(slotId, null);
          }
        }
        const win = slotWindowCache.get(slotId);
        if (win && win.is_slot) {
          row.can_register_now = win.allowed !== false;
          row.register_open_time = win.register_open_time_str || '';
          row.register_open_time_int = win.register_open_time_int;
          row.earliest_item_label = win.earliest_item_label || '';
          row.register_before_min = win.register_before_min;
          row.wait_minutes = win.wait_minutes || 0;
          row.register_block_title = win.title || '';
          row.register_block_message = win.message || '';
          row.register_block_align = win.align || 'center';
        }
      }
    }
  }
 
  return  data;
}

function query_connect(body) {

    let hn = body.hn;

  const sql = `SELECT a.fudate_th,
    if(a.fu_cln='LAB',CONCAT('LAB : ',count(a.fu_cln),' EA'),if(a.fu_cln='XRAY',CONCAT('XRAY : ',count(a.fu_cln),' EA'),a.fu_cln)) as cln_list,
    a.cln,
    MAX(a.slot_id) AS slot_id,
    MAX(a.slot_cln) AS slot_cln,
    MAX(a.slot_label) AS slot_label
FROM
(SELECT   o.cln, o.vn,o.fudate, o.slot_id, s.cln AS slot_cln, s.slot_label,
    CONCAT(DATE_FORMAT( o.fudate , '%d' ) , ' ', 
      CASE DATE_FORMAT( o.fudate , '%m' ) 
            WHEN '01' THEN 'ม.ค.'
            WHEN '02' THEN 'ก.พ.'
            WHEN '03' THEN 'มี.ค.'
            WHEN '04' THEN 'เม.ย.'
            WHEN '05' THEN 'พ.ค.'
            WHEN '06' THEN 'มิ.ย.'
            WHEN '07' THEN 'ก.ค.'
            WHEN '08' THEN 'ส.ค.'
            WHEN '09' THEN 'ก.ย.'
            WHEN '10' THEN 'ต.ค.'
            WHEN '11' THEN 'พ.ย.'
              ELSE 'ธ.ค.' END
          , ' ', substr(DATE_FORMAT( o.fudate , '%Y' ) +543,3,2) ) as fudate_th,
    CASE
			
			WHEN LENGTH( o.cln ) = 1 THEN
			( SELECT CONCAT(namecln,' ',o.dscrptn) FROM cln WHERE SUBSTR( cln.cln, 1, 1 ) = o.cln LIMIT 1 ) 
			WHEN LENGTH( o.cln ) = 5 
			AND SUBSTR( o.cln, 1, 1 ) = '8' THEN
				(
				SELECT
					xryname 
				FROM
					xray 
				WHERE
				xrycode = SUBSTR( o.cln, 2 ) LIMIT 1) 
				WHEN LENGTH( o.cln ) = 5 THEN
				( SELECT namecln FROM cln WHERE cln.cln = o.cln LIMIT 1 ) 
				WHEN SUBSTR( o.cln, 1, 1 ) = '7' THEN
				(
				SELECT
					labname 
				FROM
					lab 
				WHERE
				labcode = SUBSTR( o.cln, 2 ) LIMIT 1) ELSE ( SELECT namecln FROM cln WHERE cln.id = o.cln LIMIT 1 ) 
			END AS fu_cln		
          FROM oapp o
          LEFT JOIN slot_setup s ON s.id = o.slot_id
          WHERE o.fudate = CURDATE() AND o.hn =  '${hn}' ) AS a GROUP BY a.fu_cln ORDER BY (MAX(a.slot_id) IS NOT NULL AND MAX(a.slot_id) > 0) DESC, a.fu_cln DESC`;

  return new Promise((resolve, reject) => {
    db_.query(sql, (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql fudate_check'));
      } else {
        resolve(results);
      }
    });
  });
}

module.exports = { fudate_check };
