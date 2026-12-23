const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function pt_image_update(body) {
  
  const data = await query_connect(body);
  if(data){ return 1; }else{ return 0; }
}


function query_connect(body) {

        let pid=body.pid;  
  
    const sql = `UPDATE hi.pt SET pathimage='${pid}.jpg' WHERE pop_id = '${pid}'`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql, [pid], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql pt_image_update'));
        } else {
          resolve(results);
        }
      });
    });
  }
  



module.exports = { pt_image_update };
