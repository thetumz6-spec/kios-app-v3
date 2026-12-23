const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function pttype_check(body) {
  
  const data = await query_connect(body);
  return data;
}

function query_connect(body) {

    let pttype = body.pttype;
    let hn = body.hn;

  const sql = `SELECT * FROM (
      SELECT * FROM ovst o WHERE o.hn = '${hn}' ORDER BY o.vstdttm DESC LIMIT 1 
      ) AS a  WHERE CAST(a.pttype AS INTEGER) IN (${pttype})`;

  return new Promise((resolve, reject) => {
    db_.query(sql, (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql pttype_check'));
      } else {
        resolve(results);
      }
    });
  });
}

module.exports = { pttype_check };
