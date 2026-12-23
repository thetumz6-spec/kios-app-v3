const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function send_saveDraft(body) {
    // No need to convert to an object, as body is already an object
    const result = body; 
  
    // Proceed with querying the database
    try {
      const data = await query_connect(result);
      return data === 1 ? 1 : 0;
    } catch (error) {
      console.error("Error in send_saveDraft:", error);
      return 0;
    }
  
  }
  
  function query_connect(body) {
    // Extract properties from body
    const vn = body.vn||'';
    const correlationId = body.correlationId;
    const status = body.status||'';
    const pid = body.pid;
    const claimType = body.claimType;
    const mobile = body.mobile;
    const hn = body.hn;
    const hcode = body.hcode;
    const cln = body.cln;
    const regist_date = body.regist_date||'';
    const regist_time = body.regist_time||'';
    const mainInscl = body.mainInscl;
    const subInscl = body.subInscl;
    const hospmain = body.hospmain;
    const hospsub = body.hospsub;   
 
    // SQL query using placeholders
    const sql = `INSERT INTO hi.kios_pttype_log (vn, correlationId, status, pid, claimType, hn, mobile, hcode, cln, regist_date, regist_time, mainInscl_nhso, subInscl_nhso, hospmain_nhso, hospsub_nhso) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  
    // Return a Promise for async operation
    return new Promise((resolve, reject) => {
      db_.query(sql, [vn, correlationId, status, pid, claimType, hn, mobile, hcode, cln, regist_date, regist_time, mainInscl, subInscl, hospmain, hospsub], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query'));
        } else {
          // Check how many rows were affected (inserted)
          if (results.affectedRows > 0) {
            resolve(1); // Success
          } else {
            resolve(0); // No rows inserted
          }
        }
      });
    });
  }
   

module.exports = { send_saveDraft };
