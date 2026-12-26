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

                    data2.forEach(element => {

                      vn_fu=element.vn;
                      clncode=element.clncode;
                      lab_code=element.lab_code;
                      xray_code=element.xray_code;
                      dct=element.dct;

                      if(element.cln_id.length==1){ cln_id_x="0"+element.cln_id;  }else{ cln_id_x=element.cln_id;  }         
 
                      if(lab_code){ data12 =  sql_instLAB(body,vn,lab_code,cln_id_x,dct); }
                      if(xray_code){ data13 =  sql_instXRY(body,vn,xray_code); }

                      if(clncode=='70100'){ data10 =  sql_updateLAB(vn); }
                      if(clncode=='80100'){ data11 =  sql_updateXRAY(vn); }
 
                      data15 = sql_instRegisterFu(body,vn,clncode);
                      data9 = sql_updateOAPP(vn_fu);
                    
                    });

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

    status=2;
    return `${status}|${data1[0].vn}`; 
 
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
 
        let hn=body.hn;      
        let cln=body.cln;
  
    const sql = `SELECT x.* FROM
        (SELECT o.*,
                SUBSTR(o.cln,1,1) as cln_id,
                (SELECT  if(SUBSTR(o.cln,1,1)='7',labname,'') FROM lab WHERE lab.labcode = SUBSTR(o.cln,2,3)) as lab_name,
                (SELECT  if(SUBSTR(o.cln,1,1)='8',xryname,'') FROM xray WHERE xray.xrycode = SUBSTR(o.cln,2,4)) as xray_name,
                
                 (SELECT  if(SUBSTR(o.cln,1,1)='7',SUBSTR(o.cln,2,3),'') FROM lab WHERE lab.labcode = SUBSTR(o.cln,2,3)) as lab_code,
                (SELECT  if(SUBSTR(o.cln,1,1)='8',SUBSTR(o.cln,2,4),'') FROM xray WHERE xray.xrycode = SUBSTR(o.cln,2,4)) as xray_code,
                
                CASE LENGTH(o.cln)
                    WHEN 1 THEN
                        (SELECT o.cln FROM cln WHERE cln.id = o.cln)
                    WHEN 4 THEN
                     if(SUBSTR(o.cln,1,1)='7','70100','')
                    WHEN 5 THEN
                      if(SUBSTR(o.cln,1,1)='8','80100',o.cln)
                    ELSE '10100'
                END AS clncode,
                
                CASE LENGTH(o.cln)
                    WHEN 1 THEN
                        (SELECT namecln FROM cln WHERE cln.id = o.cln)
                    WHEN 4 THEN
                     if(SUBSTR(o.cln,1,1)='7','LAB','')
                    WHEN 5 THEN
                      if(SUBSTR(o.cln,1,1)='8','XRAY',cln.namecln)
                    ELSE 'คลินิกตรวจโรคทั่วไป *'
                END AS namecln
                 FROM oapp o
                LEFT JOIN cln ON o.cln = cln.cln
                WHERE fudate = CURDATE() AND o.hn = '${hn}' AND o.fuok = 0 ) as x 
                
            WHERE x.clncode IN ('${cln}','70100','80100') GROUP BY lab_code, xray_code`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql, [hn, cln], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql sqlCheckFU'));
        } else {
          resolve(results);
        }
      });
    });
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

function sql_updateOAPP(vn_fu) {

  let fuok=1;    
 
const sql = `UPDATE hi.oapp SET fuok = 1 WHERE oapp.vn = '${vn_fu}'`;

return new Promise((resolve, reject) => {
db_.query(sql, [fuok, vn_fu], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_updateOAPP'));
  } else {
    resolve(results);
  }
});
});
}

function sql_updateLAB(vn) {

  let fuok=1;
    
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = String(now.getFullYear() + 543).slice(-2);
  const tableDay = `hi.o${day}${month}${year}`;
 
const sql = `UPDATE ${tableDay} SET lab = '${fuok}' WHERE vn = '${vn}'`;

return new Promise((resolve, reject) => {
db_.query(sql, [fuok, vn], (error, results) => {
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

  let fuok=1;
 
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = String(now.getFullYear() + 543).slice(-2);
  const tableDay = `hi.o${day}${month}${year}`;
 
const sql = `UPDATE ${tableDay} SET xry = '${fuok}' WHERE vn = '${vn}'`;

return new Promise((resolve, reject) => {
db_.query(sql, [fuok, vn], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_updateXRAY'));
  } else {
    resolve(results);
  }
});
});
}

function sql_instLAB(body,vn,lab_code,cln_id_x,dct) {

  if(lab_code  !=='' || lab_code !== null || lab_code !== undefined ){

  let an ="0";
  let hn=body.hn;
  let datetime=body.datetime;  
  let date=body.date;  
  let time=body.time;  
  let pttype=body.pttype;  
  let requestby=`FU${dct}/${cln_id_x}`;
  let labgroup="1";

const sql = `INSERT INTO hi.lbbk (lbbk.vn, lbbk.an, lbbk.hn, lbbk.vstdttm, lbbk.labcode,lbbk.senddate,lbbk.sendtime,lbbk.pttype,lbbk.requestby,lbbk.labgroup)
            VALUES ('${vn}','${an}','${hn}','${datetime}','${lab_code}','${date}','${time}','${pttype}','${requestby}','${labgroup}')`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, an, hn, datetime, lab_code, date, time, pttype, requestby, labgroup], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instLAB'));
  } else {
    resolve(results);
  }
});
});
}

}

function sql_instXRY(body,vn,xray_code) {

  if(xray_code !=='' || xray_code !== null  || xray_code !== undefined) {

  let an ="0";
  let hn=body.hn;  
  let date=body.date;  
  let vsttime=body.time; 
  let rqttime=body.time; 

const sql = `INSERT INTO hi.xryrqt (xryrqt.vn, xryrqt.an, xryrqt.hn, xryrqt.vstdate, xryrqt.vsttime, xryrqt.rqttime, xryrqt.xrycode)
              VALUES ('${vn}','${an}','${hn}','${date}','${vsttime}','${rqttime}','${xray_code}')`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, an, hn, date, vsttime, rqttime, xray_code], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instXRY'));
  } else {
    resolve(results);
  }
});
});
}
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

function sql_instRegisterFu(body,vn,clncode) {


  let hn=body.hn;  
  let fname=body.fname;  
  let lname=body.lname;    
  let prtq="1"; 

const sql = `INSERT INTO hi.registerfu (vn, hn, fname, lname, cln, prtq) VALUES ('${vn}','${hn}','${fname}','${lname}','${clncode}','${prtq}')`;

return new Promise((resolve, reject) => {
db_.query(sql, [vn, hn, fname, lname, clncode, prtq], (error, results) => {
  if (error) {
    console.error('Error executing MySQL query:', error);
    reject(new Error('An error occurred while executing the query sql sql_instServiceType'));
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
