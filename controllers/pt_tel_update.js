const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function pt_tel_update(body) {
  
  const data = await query_connect(body);
  if(data){ return 1; }else{ return 0; }
}


function query_connect(body) {

        let hn=body.hn;      
        let hometel=body.hometel;
  
    const sql = `UPDATE hi.pt SET hometel='${hometel}' WHERE hn = '${hn}'`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql, [hn, hometel], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql pt_tel_update'));
        } else {
          resolve(results);
        }
      });
    });
  }
  



module.exports = { pt_tel_update };
