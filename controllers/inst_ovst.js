const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const settings = require('./settings');
const { getLastSearchTime } = require('./pt_search');
const { getActivePatternByClinic, executeAutoVisit } = require('./auto_visit_engine');
const { checkHislotRegisterWindow } = require('./queue_hislot');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function inst_ovst(body) {

const result = {};

body.forEach(item => {
    result[item.name] = item.value;
});

  body = result;
  const autoPattern = await getActivePatternByClinic(body.cln);
  if (autoPattern && autoPattern.override_pttype && String(autoPattern.override_pttype).trim()) {
    body.pttype = String(autoPattern.override_pttype).trim();
  }
  let data1 = await sql_regisCheck(body);
  let data2 ="";
  let data3 ="";
  let data4 ="";
  let data5 ="";
  let data6 ="";
  let data7 ="";
  let data8 ="";
  let data9 ="";
  let data10 ="";
  let data11 ="";
  let data12 ="";
  let data13 ="";
  let data14 ="";
  let data15 ="";
  let data16 ="";
  let data17 ="";
  let vn = "";
  let vn_fu = "";
  let dpm = "";
  let cln_id_x = "";
  let status ="";
  let lab_code =""; 
  let xray_code =""; 
  let dct =""; 
  let clncode =""; 
 
 
  if(data1.length==0){   
          // ตรวจสอบช่วงเวลาอนุญาตลงทะเบียนสำหรับนัดแบบ Slot (เช่น ก่อนเวลานัดรายการแรก 30 นาที)
          const slotWindow = await checkHislotRegisterWindow({ hn: body.hn, cln: body.cln });
          if (slotWindow && slotWindow.allowed === false) {
            return `4|${slotWindow.message}|${slotWindow.title || ''}`;
          }
  
          data2 = await sql_checkFU(body);
          data3 = await sql_instOvst(body);
          data4 = await sql_updatePT(body);
          data5 = await sql_getVN(body);
 
          if(data5.length>0){ //check vn exists

            vn=data5[0].vn;
            const timeRegis = moment().tz('Asia/Bangkok').format('YYYY-MM-DD HH:mm:ss');
            const timeStart = getLastSearchTime(body.hn) || body.time_start || body.datetime || timeRegis;
            const hasAppointment = data2.length > 0;
            const clnName = (body.clnname || '').trim() || await sql_getClnName(body.cln);

            data6 = await sql_instINSURE(body,vn);
            data14 = await sql_instServiceType(vn, autoPattern?.service_type || '1');        
            data16 = await sql_instVisitLogs(body,vn);
            data17 = await sql_instScreen(body, vn);

            try {
              await sql_instVisitPeriodDatetime(body, vn, { timeStart, timeRegis, hasAppointment });
            } catch (err) {
              console.error('sql_instVisitPeriodDatetime error:', err.message);
            }

            try {
              await sql_instVisitTimestamp(body, vn, { timeStart, timeEnd: timeRegis, clnName });
            } catch (err) {
              console.error('sql_instVisitTimestamp error:', err.message);
            }

                if(body.cln=="40100"){   data7 = await sql_instDT(body,vn);   dpm="dtt";  data8 = await  sql_instDAILY(body,vn,dpm); }else{   dpm="nrs";  data8 = await  sql_instDAILY(body,vn,dpm); }
                    
                   if(data2.length>0){ //check fu                     

                    await processFollowUpOrders(body, vn, data2);

                      if (autoPattern) {
                        try {
                          await executeAutoVisit({
                            vn,
                            hn: body.hn,
                            cln: body.cln,
                            pttype: body.pttype,
                            vstdttm: body.datetime,
                            date: body.date,
                            time: body.time,
                            register: settings.getStr('register_user'),
                          });
                        } catch (autoErr) {
                          console.error('[inst_ovst] executeAutoVisit error:', autoErr.message);
                        }
                      }

                      status=3; 
                      return `${status}|${vn}`;

                     }else{

                      if (autoPattern) {
                        try {
                          await executeAutoVisit({
                            vn,
                            hn: body.hn,
                            cln: body.cln,
                            pttype: body.pttype,
                            vstdttm: body.datetime,
                            date: body.date,
                            time: body.time,
                            register: settings.getStr('register_user'),
                          });
                        } catch (autoErr) {
                          console.error('[inst_ovst] executeAutoVisit error:', autoErr.message);
                        }
                      }

                      status=1;
                      return `${status}|${vn}`; 

                     }     
                     

        } //if(data2.length>0){ //check fu

  
  
      }else{ 

    const existingVn = data1[0].vn;
    try {
      const pendingFu = await sql_checkFU(body);
      if (pendingFu.length > 0) {
        await processFollowUpOrders(body, existingVn, pendingFu);
      }
    } catch (fuErr) {
      console.error('[inst_ovst] pending FU sync error:', fuErr.message);
    }

    status=2;
    return `${status}|${existingVn}`; 
 
   }   
 
 
} 


function sql_regisCheck(body) {

        let hn=body.hn;      
        let cln=body.cln;
  
    const sql = `SELECT vn FROM hi.ovst WHERE hn = '${hn}' AND cln = '${cln}' AND DATE(ovst.vstdttm) = CURDATE() ORDER BY vn DESC LIMIT 1`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql, [hn, cln], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql query_check_regist'));
        } else {
          resolve(results);         
        }
      });
    });
  }
  
function sql_checkFU(body) {
  const hn = String(body.hn || '').trim();
  const cln = String(body.cln || '').trim();

  const sql = `
    SELECT x.*
    FROM (
      SELECT
        o.id,
        o.vn,
        o.hn,
        o.cln,
        o.dct,
        o.fudate,
        o.futime,
        o.fuok,
        o.slot_id,
        o.dscrptn,
        s.cln AS slot_cln,
        SUBSTR(o.cln, 1, 1) AS cln_id,
        CASE
          WHEN LENGTH(o.cln) = 4 AND SUBSTR(o.cln, 1, 1) = '7' THEN COALESCE(l.labname, '')
          ELSE ''
        END AS lab_name,
        CASE
          WHEN LENGTH(o.cln) = 5 AND SUBSTR(o.cln, 1, 1) = '8' THEN COALESCE(xr.xryname, '')
          ELSE ''
        END AS xray_name,
        CASE
          WHEN LENGTH(o.cln) = 4 AND SUBSTR(o.cln, 1, 1) = '7' THEN COALESCE(l.labcode, '')
          ELSE ''
        END AS lab_code,
        CASE
          WHEN LENGTH(o.cln) = 5 AND SUBSTR(o.cln, 1, 1) = '8' THEN COALESCE(xr.xrycode, '')
          ELSE ''
        END AS xray_code,
        CASE
          WHEN LENGTH(o.cln) = 4 AND SUBSTR(o.cln, 1, 1) = '7' THEN '70100'
          WHEN LENGTH(o.cln) = 5 AND SUBSTR(o.cln, 1, 1) = '8' THEN '80100'
          WHEN o.cln = '7' THEN '70100'
          WHEN o.cln = '8' THEN '80100'
          WHEN o.slot_id IS NOT NULL AND o.slot_id > 0 AND s.cln IS NOT NULL AND s.cln <> '' THEN s.cln
          WHEN LENGTH(o.cln) = 5 THEN o.cln
          WHEN LENGTH(o.cln) = 3 AND SUBSTR(o.cln, 1, 1) = '4' THEN '40100'
          WHEN LENGTH(o.cln) = 1 THEN
            COALESCE(
              (SELECT c2.cln FROM hi.cln c2 WHERE SUBSTR(c2.cln, 1, 1) = o.cln LIMIT 1),
              '10100'
            )
          ELSE '10100'
        END AS clncode
      FROM hi.oapp o
      LEFT JOIN hi.slot_setup s ON s.id = o.slot_id
      LEFT JOIN hi.lab l ON LENGTH(o.cln) = 4 AND SUBSTR(o.cln, 1, 1) = '7' AND l.labcode = SUBSTR(o.cln, 2, 3)
      LEFT JOIN hi.xray xr ON LENGTH(o.cln) = 5 AND SUBSTR(o.cln, 1, 1) = '8' AND xr.xrycode = SUBSTR(o.cln, 2, 4)
      WHERE o.fudate = CURDATE()
        AND o.hn = ?
        AND o.fuok = 0
    ) AS x
    WHERE x.clncode IN (?, '70100', '80100')
       OR (x.slot_id IS NOT NULL AND x.slot_id > 0 AND x.slot_cln = ?)
    ORDER BY x.id ASC
  `;

  return new Promise((resolve, reject) => {
    db_.query(sql, [hn, cln, cln], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sqlCheckFU'));
      } else {
        resolve(results);
      }
    });
  });
}

function getDailyTableName() {
  const now = moment().tz('Asia/Bangkok');
  const day = now.format('DD');
  const month = now.format('MM');
  const year = String(now.year() + 543).slice(-2);
  return `hi.o${day}${month}${year}`;
}

function sql_getExistingLabCodes(vn) {
  return new Promise((resolve) => {
    db_.query('SELECT labcode FROM hi.lbbk WHERE vn = ?', [vn], (error, results) => {
      if (error || !Array.isArray(results)) {
        if (error) console.error('Error executing sql_getExistingLabCodes:', error);
        resolve([]);
      } else {
        resolve(results.map(r => String(r.labcode || '').trim()).filter(Boolean));
      }
    });
  });
}

function sql_getExistingXrayCodes(vn) {
  return new Promise((resolve) => {
    db_.query('SELECT xrycode FROM hi.xryrqt WHERE vn = ?', [vn], (error, results) => {
      if (error || !Array.isArray(results)) {
        if (error) console.error('Error executing sql_getExistingXrayCodes:', error);
        resolve([]);
      } else {
        resolve(results.map(r => String(r.xrycode || '').trim()).filter(Boolean));
      }
    });
  });
}

async function processFollowUpOrders(body, vn, fuRows) {
  if (!Array.isArray(fuRows) || fuRows.length === 0) {
    return { hasLab: false, hasXray: false, labCount: 0, xrayCount: 0 };
  }

  const [existingLabs, existingXrays] = await Promise.all([
    sql_getExistingLabCodes(vn),
    sql_getExistingXrayCodes(vn),
  ]);

  const seenLabs = new Set(existingLabs);
  const seenXrays = new Set(existingXrays);
  const processedOappIds = [];
  let hasLab = false;
  let hasXray = false;
  let labCount = 0;
  let xrayCount = 0;

  for (const element of fuRows) {
    const clncode = String(element.clncode || '').trim();
    const labCode = String(element.lab_code || '').trim();
    const xrayCode = String(element.xray_code || '').trim();
    const dct = String(element.dct || '').trim();
    const rawClnId = String(element.cln_id || '').trim();
    const clnIdX = rawClnId.length === 1 ? `0${rawClnId}` : rawClnId;

    if (labCode) {
      hasLab = true;
      if (!seenLabs.has(labCode)) {
        await sql_instLAB(body, vn, labCode, clnIdX, dct);
        seenLabs.add(labCode);
        labCount++;
      }
    }

    if (xrayCode) {
      hasXray = true;
      if (!seenXrays.has(xrayCode)) {
        await sql_instXRY(body, vn, xrayCode);
        seenXrays.add(xrayCode);
        xrayCount++;
      }
    }

    if (clncode === '70100') hasLab = true;
    if (clncode === '80100') hasXray = true;

    if (element.id) {
      processedOappIds.push(element.id);
    }
  }

  if (hasLab) {
    try {
      await sql_updateLAB(vn);
    } catch (err) {
      console.error('[inst_ovst] sql_updateLAB error:', err.message);
    }
  }

  if (hasXray) {
    try {
      await sql_updateXRAY(vn);
    } catch (err) {
      console.error('[inst_ovst] sql_updateXRAY error:', err.message);
    }
  }

  try {
    await sql_instRegisterFu(body, vn, body.cln);
  } catch (err) {
    console.error('[inst_ovst] sql_instRegisterFu error:', err.message);
  }

  if (processedOappIds.length > 0) {
    try {
      await sql_updateOAPPByIds(processedOappIds);
    } catch (err) {
      console.error('[inst_ovst] sql_updateOAPPByIds error:', err.message);
    }
  }

  return { hasLab, hasXray, labCount, xrayCount };
}

function sql_instOvst(body) {

    let hn=body.hn;      
    let cln=body.cln;
    let datetime=body.datetime;
    let pttype=body.pttype;    
    let register = settings.getStr('register_user');

const sql = `INSERT INTO hi.ovst (hn, vstdttm, cln, pttype, register) VALUES ('${hn}','${datetime}','${cln}','${pttype}','${register}')`;

return new Promise((resolve, reject) => {
  db_.query(sql, [hn, datetime, cln, pttype, register], (error, results) => {
    if (error) {
      console.error('Error executing MySQL query:', error);
      reject(new Error('An error occurred while executing the query sql sqlinstOvst'));
    } else {
      resolve(results);
    }
  });
});
}
 

function sql_updatePT(body) {
  let hn_ = body.hn;
  let date_ = body.date;
  let pttype = body.pttype;

  const sql = `
    UPDATE hi.pt 
    SET ldate = ?, pttype = ? 
    WHERE hn = ?
  `;

  return new Promise((resolve, reject) => {
    db_.query(sql, [date_, pttype, hn_], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql_updatePT'));
      } else {
        resolve(results);
      }
    });
  });
}

function sql_getVN(body) {

  let hn=body.hn;      
  let cln=body.cln;

const sql = `SELECT vn FROM hi.ovst WHERE hn = '${hn}' AND cln = '${cln}' AND DATE(ovst.vstdttm) = CURDATE() ORDER BY vn DESC LIMIT 1`;

return new Promise((resolve, reject) => {
db_.query(sql, [hn, cln], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sqlgetVN'));
  } else {
    resolve(results);
  }
});
});
}

function sql_instVisitLogs(body, vn) {
    let hn = body.hn;
    let cln = body.cln;
    let datetime = body.datetime;
    let pttype = body.pttype;
    let register = settings.getStr('register_user');

    // log ข้อความที่จะบันทึกลงใน visitlogs
    let log = `INSERT INTO hi.ovst (hn, vstdttm, cln, pttype, register) VALUES ('${hn}','${datetime}','${cln}','${pttype}','${register}')`;

    const sql = `INSERT INTO hi.visitlogs (vn, log, useredt, srvdttm) VALUES (?, ?, ?, ?)`;

    return new Promise((resolve, reject) => {
        db_.query(sql, [vn, log, register, datetime], (error, results) => {
            if (error) {
                console.error('Error executing MySQL query:', error);
                reject(new Error('An error occurred while executing sql_instVisitLogs'));
            } else {
                resolve(results);
            }
        });
    });
}


function sql_instScreen(body, vn) {
    let hn = body.hn;
   let fullname = body.fullname 
    || `${body.pname || ''}${body.fname || ''} ${body.lname || ''}`.trim();
    let cid = body.cid; 
    let cln = body.cln;
    let screen = settings.getStr('screen_text');
    let triage_id = "5";
    let priority_id = "1";
    let register = settings.getStr('register_user');
    let stations = "1";
    let date_create = body.datetime;
 
    let sql = `INSERT INTO hi.hi7_screen 
               (hn, vn, fullname, cid, cln, screen, triage_id, priority_id, usercreate, stations, date_create) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    return new Promise((resolve, reject) => {
        db_.query(sql, [hn, vn, fullname, cid, cln, screen, triage_id, priority_id, register, stations, date_create], (error, results) => {
            if (error) {
                console.error('Error executing MySQL query:', error);
                reject(new Error('An error occurred while executing sql_instScreen'));
            } else {
                resolve(results);
            }
        });
    });
}



function sql_instINSURE(body,vn) {
 
  let hn=body.hn;      
  let cln=body.cln;
  let pop_id=body.cid;
  let pttype=body.pttype;
  let datein=body.datein;
  let dateexp=body.dateexp;
  let hospmain=body.hospmain;    
  let hospsub=body.hospsub;  
  let note = settings.getStr('note_text');
  let datetime=body.datetime;  
 
const sql = `INSERT INTO hi.insure (vn, hn, pop_id, pttype, datein, dateexp, hospmain, hospsub,  note, notedate) VALUES ('${vn}','${hn}','${pop_id}','${pttype}','${datein}','${dateexp}','${hospmain}','${hospsub}','${note}','${datetime}')`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, hn, cln, pop_id, pttype, datein, dateexp, hospmain, note, datetime], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instINSURE'));
  } else {
    resolve(results);
  }
});
});
}

function sql_instDT(body,vn) {
 
  let hn=body.hn;
  let pttype=body.pttype;   
  let an ="0";
  let datetime=body.datetime;  

const sql = `INSERT INTO hi.dt (vn, vstdttm, an,  hn, pttype) VALUES ('${vn}','${datetime}','${an}','${hn}','${pttype}')`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, datetime, an, hn, pttype], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instDT'));
  } else {
    resolve(results);
  }
});
});
}

function sql_instDAILY(body,vn,dpm) {

  let hn=body.hn;      
  let fname=body.fname;
  let lname=body.lname;
  let male=body.male;
  let age=body.age;
  let pttype=body.pttype;
  let vsttime=body.time; 
  let status = "1";

  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = String(now.getFullYear() + 543).slice(-2);
  const tableDay = `hi.o${day}${month}${year}`;

const sql = `INSERT INTO ${tableDay} (vn ,hn, fname, lname, male, age, pttype, vsttime, ${dpm} ) VALUES 
                ('${vn}','${hn}','${fname}','${lname}','${male}','${age}','${pttype}','${vsttime}','${status}')`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, hn, fname, lname, male, age, pttype, vsttime, status], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instINSURE'));
  } else {
    resolve(results);
  }
});
});
}

function sql_updateOAPPByIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return Promise.resolve();
  const placeholders = ids.map(() => '?').join(',');
  const sql = `UPDATE hi.oapp SET fuok = 1 WHERE id IN (${placeholders}) AND fudate = CURDATE()`;

  return new Promise((resolve, reject) => {
    db_.query(sql, ids, (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sql_updateOAPPByIds'));
      } else {
        resolve(results);
      }
    });
  });
}

function sql_updateLAB(vn) {
  const tableDay = getDailyTableName();
  const sql = `UPDATE ${tableDay} SET lab = ? WHERE vn = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [1, vn], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sql_updateLAB'));
      } else {
        resolve(results);
      }
    });
  });
}

function sql_updateXRAY(vn) {
  const tableDay = getDailyTableName();
  const sql = `UPDATE ${tableDay} SET xry = ? WHERE vn = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [1, vn], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sql_updateXRAY'));
      } else {
        resolve(results);
      }
    });
  });
}

function sql_instLAB(body, vn, lab_code, cln_id_x, dct) {
  const code = String(lab_code || '').trim();
  if (!code) return Promise.resolve(null);

  const now = moment().tz('Asia/Bangkok');
  const an = '0';
  const hn = body.hn;
  const datetime = body.datetime || now.format('YYYY-MM-DD HH:mm:ss');
  const date = body.date || now.format('YYYY-MM-DD');
  const time = body.time || now.format('HHmm');
  const pttype = body.pttype || '';
  const requestby = `FU${dct || ''}/${cln_id_x || '07'}`;
  const labgroup = '1';

  const sql = `INSERT INTO hi.lbbk (vn, an, hn, vstdttm, labcode, senddate, sendtime, pttype, requestby, labgroup)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [vn, an, hn, datetime, code, date, time, pttype, requestby, labgroup], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sql_instLAB'));
      } else {
        resolve(results);
      }
    });
  });
}

function sql_instXRY(body, vn, xray_code) {
  const code = String(xray_code || '').trim();
  if (!code) return Promise.resolve(null);

  const now = moment().tz('Asia/Bangkok');
  const an = '0';
  const hn = body.hn;
  const date = body.date || now.format('YYYY-MM-DD');
  const vsttime = body.time || now.format('HHmm');
  const rqttime = body.time || now.format('HHmm');

  const sql = `INSERT INTO hi.xryrqt (vn, an, hn, vstdate, vsttime, rqttime, xrycode)
               VALUES (?, ?, ?, ?, ?, ?, ?)`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [vn, an, hn, date, vsttime, rqttime, code], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sql_instXRY'));
      } else {
        resolve(results);
      }
    });
  });
}

function sql_instServiceType(vn, serviceCode = '1') {

  let service = String(serviceCode || '1').trim() || '1';

const sql = `INSERT INTO hi.service_type  (vn, service) VALUES (?, ?)`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, service], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instServiceType'));
  } else {
    resolve(results);
  }
});
});
}

function sql_instRegisterFu(body, vn, clncode) {
  const hn = body.hn;
  const fname = body.fname || '';
  const lname = body.lname || '';
  const cln = clncode || body.cln || '';
  const prtq = '1';

  const sql = `INSERT IGNORE INTO hi.registerfu (vn, hn, fname, lname, cln, prtq) VALUES (?, ?, ?, ?, ?, ?)`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [vn, hn, fname, lname, cln, prtq], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql sql_instRegisterFu'));
      } else {
        resolve(results);
      }
    });
  });
}

function extractTimeOnly(datetimeStr) {
  if (!datetimeStr) return '';
  const m = moment(datetimeStr, ['YYYY-MM-DD HH:mm:ss', moment.ISO_8601], true);
  if (m.isValid()) return m.format('HH:mm:ss');
  const parts = String(datetimeStr).trim().split(' ');
  return parts[1] || parts[0] || '';
}

function sql_getClnName(cln) {
  const sql = `SELECT namecln FROM hi.cln WHERE cln = ? LIMIT 1`;
  return new Promise((resolve) => {
    db_.query(sql, [cln], (error, results) => {
      if (error || !results || results.length === 0) {
        if (error) console.error('Error executing sql_getClnName:', error);
        resolve('');
      } else {
        resolve((results[0].namecln || '').trim());
      }
    });
  });
}

function sql_instVisitPeriodDatetime(body, vn, { timeStart, timeRegis, hasAppointment }) {
  const visitDate = body.datetime || timeRegis;
  const prescriptionNo = '';
  const cln = body.cln;
  const triageLevel = '5';
  const serviceType = hasAppointment ? '2' : '1';
  const timeAppointment = hasAppointment ? timeRegis : null;
  const timeArrival = timeStart;
  const timeFinish = '0000-00-00 00:00:00';
  const detail = hasAppointment ? 'ลงทะเบียนมาตามนัด (KIOSK)' : 'ลงทะเบียน WALKIN (KIOSK)';

  const sql = `
    INSERT INTO hi.visit_period_datetime
      (vn, visit_date, prescription_no, cln, triage_level, service_type, time_appointment, time_arrival, time_regis, time_finish, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      time_regis = VALUES(time_regis),
      detail = VALUES(detail)
  `;

  return new Promise((resolve, reject) => {
    db_.query(
      sql,
      [vn, visitDate, prescriptionNo, cln, triageLevel, serviceType, timeAppointment, timeArrival, timeRegis, timeFinish, detail],
      (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing sql_instVisitPeriodDatetime'));
        } else {
          resolve(results);
        }
      }
    );
  });
}

function sql_instVisitTimestamp(body, vn, { timeStart, timeEnd, clnName }) {
  const stageCode = 'REG';
  const referenceType = 'LIC';
  const referenceCode = settings.getStr('register_user');
  const clinicCode = body.cln;
  const clinicType = String(clinicCode) === '20100' ? 'E' : 'G';
  const startTimeText = extractTimeOnly(timeStart);
  const endTimeText = extractTimeOnly(timeEnd);
  const detail = `ส่งตรวจคลินิก (${clinicCode})${clnName} โดย KIOS เวลา ${startTimeText} ลงทะเบียนส่งตรวจคลินิก (${clinicCode}) ${clnName} โดย KIOS เวลา ${endTimeText}`;

  const sql = `
    INSERT INTO hi.visit_timestamp
      (vn, stage_code, reference_type, reference_code, clinic_code, clinic_type, time_start, time_end, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  return new Promise((resolve, reject) => {
    db_.query(
      sql,
      [vn, stageCode, referenceType, referenceCode, clinicCode, clinicType, timeStart, timeEnd, detail],
      (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing sql_instVisitTimestamp'));
        } else {
          resolve(results);
        }
      }
    );
  });
}

module.exports = { inst_ovst };
