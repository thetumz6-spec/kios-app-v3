const { db_ } = require('./db_config');
const axios = require('axios');

async function check_authenPCU() {
  try {
    // ดึงข้อมูลจาก query_connect1
    const data = await query_connect1();
    if (data.length === 0) {
      console.log('ไม่พบข้อมูลจาก kios_pttype_log');
      return;
    }

    // ถ้ามีข้อมูล data → ดึงข้อมูลต่อจาก query_connect2
    const data2 = await query_connect2(data[0]);
    if (data2.length === 0) {
      console.log('ไม่พบข้อมูลใน ovst สำหรับ hn');
      return;
    }

    // ถ้ามีข้อมูล data2 → ดึงข้อมูลต่อจาก query_connect3
    const data3 = await query_connect3(data2[0]);
    if (data3.length === 0) {
      console.log('ไม่พบข้อมูลในการ update');
      return;
    }

        // ถ้ามีข้อมูล data2 → ดึงข้อมูลต่อจาก query_connect3
    const data4 = await query_connect4(data3);
    if (data4.length === 0) {
      console.log('ไม่พบข้อมูลในการ select');
      return;
    }

            // ถ้ามีข้อมูล data2 → ดึงข้อมูลต่อจาก query_connect3
    const data5 = await query_connect5(data4[0]);
    if (data5.length === 0) {
      console.log('ไม่พบข้อมูลในการ insert');
      return;
    }
 
    console.log('ok');

  } catch (error) {
    console.error('Error in check_authenPCU:', error);
  }
}

function query_connect1() {
  const sql = `SELECT hn FROM kios_pttype_log WHERE vn = 0 AND regist_date ='0000-00-00' AND regist_time = '00:00:00' AND hn <> ''  LIMIT 1`;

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

function query_connect2(data) {
  const sql = `SELECT vn, hn, DATE(vstdttm) AS regist_date, TIME(vstdttm) AS regist_time FROM ovst WHERE  DATE(vstdttm) = CURDATE() AND cln = '70100'  AND hn = ?   LIMIT 1`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [data.hn], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query ovst'));
      } else {
        resolve(results);
      }
    });
  });
}

function query_connect3(data) { 

 const sql = `UPDATE hi.kios_pttype_log SET vn=?, regist_date=?, regist_time=? WHERE vn= 0 AND  hn = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [data.vn, data.regist_date, data.regist_time, data.hn], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query kios_pttype_log'));
      } else {
        resolve(data.vn);
      }
    });
  });   
}

function query_connect4(vn) {

  console.log(vn);

  const sql = `SELECT * FROM hi.kios_pttype_log WHERE vn = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [vn], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query ovst'));
      } else {
        resolve(results);
      }
    });
  });
}

function query_connect5(data) {
  const sql = `INSERT INTO hi.kios_pttype (cid, claimCode, claimType, cln, regist_date, regist_time, vn, mainInscl_nhso, subInscl_nhso, hospmain_nhso, hospsub_nhso) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [data.pid, data.status, data.claimType, data.cln, data.regist_date, data.regist_time, data.vn, data.mainInscl_nhso, data.subInscl_nhso, data.hospmain_nhso, data.hospsub_nhso], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query kios_pttype'));
      } else {
        resolve(results);
      }
    });
  });
}

module.exports = { check_authenPCU };
