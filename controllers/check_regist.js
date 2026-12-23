const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function check_regist(body) {
  
  const data = await query_connect(body);
  return data;    
 
} 

function query_connect(body) {

        let hn=body.hn;      
        let cln=body.cln;
  
    const sql = `SELECT vn FROM hi.ovst WHERE hn = '${hn}' AND cln = '${cln}' AND DATE(ovst.vstdttm) = CURDATE() ORDER BY vn DESC LIMIT 1`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql, [hn, cln], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql query_connect'));
        } else {
          resolve(results);
        }
      });
    });
  }
  



module.exports = { check_regist };
