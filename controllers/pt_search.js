const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');

// เก็บเวลาอ่านบัตร / ค้นหา HN ล่าสุด (server time) สำหรับใช้เป็น time_arrival / time_start
const SEARCH_TIME_TTL_MS = 2 * 60 * 60 * 1000; // 2 ชั่วโมง
const lastSearchTimeByHn = new Map();

function recordSearchTime(hn) {
  if (!hn) return;
  const now = Date.now();
  const formatted = moment(now).tz('Asia/Bangkok').format('YYYY-MM-DD HH:mm:ss');
  lastSearchTimeByHn.set(String(hn), { time: formatted, ts: now });

  // ล้างรายการที่หมดอายุเมื่อ map โตเกิน 500 รายการ
  if (lastSearchTimeByHn.size > 500) {
    for (const [k, v] of lastSearchTimeByHn.entries()) {
      if (now - v.ts > SEARCH_TIME_TTL_MS) lastSearchTimeByHn.delete(k);
    }
  }
}

function getLastSearchTime(hn) {
  if (!hn) return null;
  const entry = lastSearchTimeByHn.get(String(hn));
  if (!entry) return null;
  if (Date.now() - entry.ts > SEARCH_TIME_TTL_MS) {
    lastSearchTimeByHn.delete(String(hn));
    return null;
  }
  return entry.time;
}

async function pt_search(pid) {
  
  const data = await query_connect(pid);
  if (Array.isArray(data) && data.length > 0 && data[0].hn) {
    recordSearchTime(data[0].hn);
  }
  return data;
}

function query_connect(pid) {
  const sql = `SELECT
      p.*, CONCAT(getPname(p.male,round(DATEDIFF(CURDATE(),p.brthdate) / 365.25),p.mrtlst),' ',fname,'  ',lname) as fullname, round(DATEDIFF(CURDATE(),p.brthdate) / 365.25) as age, getPname(p.male,timestampdiff(year,p.brthdate,CURDATE()),p.mrtlst) as p_name,
      concat(IFNULL(p.addrpart,''),' ',IFNULL(mooban.namemoob,''),' ',IFNULL(tumbon.nametumb,''),' ',IFNULL(ampur.nameampur,''),' ',IFNULL(changwat.namechw,'')) as addr, i.an , i.dchdate,  o.vstdttm,
		COUNT(p.hn) AS cHN,
		  GROUP_CONCAT(
        CONCAT(p.hn)
        ORDER BY p.hn
        SEPARATOR ', '
    ) AS hn_vn
     FROM 	
     pt p 
     LEFT JOIN hi.changwat on p.chwpart = changwat.chwpart
     LEFT JOIN hi.ampur on  p.chwpart = ampur.chwpart and  p.amppart = ampur.amppart
     LEFT JOIN hi.tumbon on p.chwpart = tumbon.chwpart and p.amppart = tumbon.amppart and p.tmbpart = tumbon.tmbpart
     LEFT JOIN hi.mooban on p.chwpart = mooban.chwpart and p.amppart = mooban.amppart and p.tmbpart = mooban.tmbpart and p.moopart = mooban.moopart 
     LEFT JOIN (SELECT o.hn, o.vstdttm FROM ovst o INNER JOIN pt p ON o.hn = p.hn  WHERE DATE(o.vstdttm) BETWEEN CURRENT_DATE() - INTERVAL 1 DAY AND CURRENT_DATE() AND p.pop_id ='${pid}'  ORDER BY o.vstdttm DESC limit 1 ) AS o ON p.hn =o.hn
     LEFT JOIN (SELECT i.hn, i.an, i.dchdate FROM ipt i INNER JOIN pt p ON i.hn = p.hn WHERE i.rgtdate BETWEEN CURRENT_DATE() - INTERVAL 30 DAY AND CURRENT_DATE() AND p.pop_id ='${pid}' ORDER BY i.rgtdate DESC limit 1) AS i ON p.hn =i.hn  
      WHERE p.pop_id='${pid}'`;

  return new Promise((resolve, reject) => {
    db_.query(sql, (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql pt_search'));
      } else { 
        resolve(results);
      }
    });
  });
}

module.exports = { pt_search, getLastSearchTime };
