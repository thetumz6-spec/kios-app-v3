const { db_ } = require('./db_config');
const axios = require('axios');
const settings = require('./settings');

async function send_reclaimCode() {
  try {
    const data = await query_connect();
    if (data.length === 0) {
      console.log('No data found.');
      return;
    }
    await sendClaimCode(data[0]); // ส่งเฉพาะข้อมูลตัวแรก 
    console.log(data[0]);
  } catch (error) {
    console.error('Error in send_reclaimCode:', error);
  }
}

function query_connect() {
  const sql = `SELECT *  
               FROM kios_pttype_log 
               WHERE vn !=0 AND pid !='' AND claimType !='' AND mobile !='' 
                 AND correlationId !='' AND hcode !='' AND hn !='' AND status = '' 
               LIMIT 1`;

  return new Promise((resolve, reject) => {
    db_.query(sql, (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query kios_pttype_log'));
      } else {
        resolve(results);
      }
    });
  });
}

async function sendClaimCode(data) {
  try {
    let config = {
      method: 'post',
      maxBodyLength: Infinity,
      url: `${settings.getStr('smartcard_base_url')}/api/nhso-service/confirm-save`,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify(data) // ส่งเป็น JSON
    };

    const response = await axios.request(config);
    if (response && response.data) {
      let correlationId = response.data.correlationId;
      let claimCode = response.data.claimcode;
      let claimType = response.data.claimtype;
     
      await query_instDB_1(claimCode, correlationId);
      await query_instDB_2(data.pid, claimCode, claimType, data.cln, data.regist_date, data.regist_time, data.vn, data.mainInscl, data.subInscl, data.hospmain, data.hospsub);
    }
  } catch (error) {
    console.error('Error sending claim code:', error);
    let correlationId = data.correlationId || 'unknown';
    await query_instDB_1('error', correlationId);
  }
}

function query_instDB_1(claimCode, correlationId) {
  const sql = `UPDATE hi.kios_pttype_log SET status=? WHERE correlationId = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [claimCode, correlationId], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query kios_pttype_log'));
      } else {
        resolve(results);
      }
    });
  });
}

function query_instDB_2(cid, claimCode, claimType, cln, regist_date, regist_time, vn, mainInscl, subInscl, hospmain, hospsub) {
  const sql = `INSERT INTO hi.kios_pttype (cid, claimCode, claimType, cln, regist_date, regist_time, vn, mainInscl_nhso, subInscl_nhso, hospmain_nhso, hospsub_nhso) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [cid, claimCode, claimType, cln, regist_date, regist_time, vn, mainInscl, subInscl, hospmain, hospsub], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query kios_pttype'));
      } else {
        resolve(results);
      }
    });
  });
}

module.exports = { send_reclaimCode };
