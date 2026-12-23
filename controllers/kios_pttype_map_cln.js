const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function kios_pttype_map_cln() {
  const data = await query_connect();
  return data;
}

function query_connect() {
  const sql = `SELECT * FROM kios_pttype_map_cln ORDER BY id ASC`;

  return new Promise((resolve, reject) => {
    db_.query(sql, (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql kios_pttype_map_cln'));
      } else {
        resolve(results);
      }
    });
  });
}

module.exports = { kios_pttype_map_cln };
