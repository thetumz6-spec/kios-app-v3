const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;
const axios = require('axios');
  
async function SENDFDH(body) {
 
  const data = await GETconfig(body);
  return data;

}

async function GETconfig(body) {
  const currentDateEn = moment().format('YYYY-MM-DD');
  const checkToken_ = await fdh_checkToken();

  let Token_ = "";

  if (checkToken_.length > 0) {
    const tokenCdate = moment(checkToken_[0].cdate).format('YYYY-MM-DD');

     
    if (tokenCdate === currentDateEn) {
      console.log('Token is valid.');
      Token_ = checkToken_[0].token;
      return await GETTOKEN(body, Token_);
    } else {
     
      console.log('Token expired, fetching new one.');
      Token_ = await fdh_tokenGet(body, checkToken_);
      await fdh_saveToken(Token_, currentDateEn);
      return await GETTOKEN(body, Token_);
    }
  }
}

async function fdh_checkToken() {
  const sql = `SELECT * FROM hi_setup WHERE common_code = 'FDH'`;

  return new Promise((resolve, reject) => {
    db_.query(sql, (error, results) => {
      if (error) {
        console.error('MySQL query error:', error);
        reject(new Error('Error executing query fdh_checkToken'));
      } else {
        resolve(results);
      }
    });
  });
}

async function fdh_tokenGet(body, checkToken_) {
  const { hcode } = body;
  const user = checkToken_[0].value2;
  const password_hash = checkToken_[0].value3;

  return new Promise((resolve, reject) => {
    const config = {
      method: 'POST',
      maxBodyLength: Infinity,
      url: `https://fdh.moph.go.th/token?Action=get_moph_access_token&user=${user}&password_hash=${password_hash}&hospital_code=${hcode}`,
    };

    axios.request(config)
      .then(response => resolve(response.data))
      .catch(error => {
        console.error('Request error:', error);
        reject(new Error('Error during token retrieval'));
      });
  });
}

async function fdh_saveToken(token, cdate) {
  const sql = `UPDATE hi_setup SET token = '${token}', cdate = '${cdate}' WHERE common_code = 'FDH'`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [token, cdate], (error) => {
      if (error) {
        console.error('MySQL update error:', error);
        reject(0);
      } else {
        resolve(1);
      }
    });
  });
}

async function GETTOKEN(body, Token_) {

 const { cid, hcode, vn, service_date_time  } = body;
  
  const data = JSON.stringify({
    service_date_time: service_date_time,
    cid: cid,
    hcode: hcode,
    total_amout: "50.00",
    invoice_number: hcode+vn,
    vn: vn,
  });

  
  return new Promise((resolve, reject) => {
    const config = {
      method: 'POST',
      maxBodyLength: Infinity,
      url: 'https://fdh.moph.go.th/api/v1/reservation',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer '+Token_,
      },
      data: data,
    };

    axios.request(config)
      .then(response => {
        resolve(response.data);
        const transaction_uid = response.data.data.transaction_uid; 

        fdh_saveHI(body.vn, transaction_uid);
      })
      .catch(error => {
        if (error.response) {
          console.error(error.response.data);
          reject({
            message: error.response.data.message,
            message_th: error.response.data.message_th,
            status: error.response.status,
          });
        } else {
          reject({
            message: error.message,
            status: null,
          });
        }
      });
  });
}

async function fdh_saveHI(vn, transaction_uid) {

  const price = `50.00`;
  const systems = `kios`;

  const sql = `INSERT INTO hi7_book_fdh (vn, transaction_uid, price, systems) VALUES (?, ?, ?, ?)`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [vn, transaction_uid, price, systems], (error) => {
      if (error) {
        console.error('MySQL insert error:', error);
        reject(0);
      } else {
        resolve(1);
      }
    });
  });
}
 

   
module.exports = { SENDFDH };
