const { db_ } = require('./db_config');
const moment = require('moment-timezone');
const axios = require('axios');

const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.format('HH:mm:ss')}`;

async function SENDcloseVisitCheck(body) {
  try {
    console.log('Request Body:', body);
    const token = await getOrUpdateToken(body);
    return token ? await requestAuthenCode(body, token) : null;
  } catch (error) {
    console.error('SENDcloseVisit error:', error);
    return null;
  }
}

async function getOrUpdateToken(body) {
  const currentDateEn = moment().format('YYYY-MM-DD');
  const [tokenData] = await queryDB("SELECT * FROM hi_setup WHERE common_code = 'FDH'");

  if (tokenData?.cdate && moment(tokenData.cdate).format('YYYY-MM-DD') === currentDateEn) {
    console.log('Token is valid.');
    return tokenData.token;
  }

  console.log('Token expired, fetching new one.');
  const newToken = await fetchNewToken(body, tokenData);
  if (newToken) await updateToken(newToken, currentDateEn);
  return newToken;
}

async function fetchNewToken(body, tokenData) {
  try {
    const { hcode } = body;
    const { value2: user, value3: password_hash } = tokenData;
    const { data } = await axios.post(`https://fdh.moph.go.th/token`, {
      Action: 'get_moph_access_token',
      user,
      password_hash,
      hospital_code: hcode
    });
    return data;
  } catch (error) {
    console.error('Error fetching token:', error.response?.data || error.message);
    return null;
  }
}

async function updateToken(token, cdate) {
  return queryDB(`UPDATE hi_setup SET token = ?, cdate = ? WHERE common_code = 'FDH'`, [token, cdate]);
}

async function requestAuthenCode(body, token) {
  try {
    const { visit_number } = body;
    const { data } = await axios.get('https://fdh.moph.go.th/api/v1/authen_code/list', body, {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });

    if (data?.data) {
      const { transaction_id = '', authen_code = '' } = data.data || {};
      const [checkVn] = await queryDB(`SELECT vn FROM invoice WHERE vn = ?`, [visit_number]);

      if (checkVn?.vn) {
        await updateInvoice(body, transaction_id, authen_code);
      } else {
        await saveInvoice(body, transaction_id, authen_code);
      }
    }
    return data;
  } catch (error) {
    console.error('Authen request error:', error.response?.data || error.message);
    throw error.response?.data || { message: error.message, status: null };
  }
}

async function updateInvoice({ visit_number, service_date_time, invoice_date_time, total_amount, paid_amount, privilege_amount, recorder_pid }, transaction_id, authen_code) {
  try {
    const result = await queryDB(
      `UPDATE invoice SET authen_code_closevisit=?, transaction_id_closevisit=?, service_date_time=?, invoice_date_time=?, total_amount=?, paid_amount=?, privilege_amount=?, recorder_pid=? WHERE vn = ?`,
      [authen_code, transaction_id, service_date_time, invoice_date_time, total_amount, paid_amount, privilege_amount, recorder_pid, visit_number]
    );
    console.log('Update Invoice Result:', result);
  } catch (error) {
    console.error('Update Invoice Error:', error);
  }
}

async function saveInvoice({ visit_number, service_date_time, invoice_date_time, total_amount, paid_amount, privilege_amount, recorder_pid }, transaction_id, authen_code) {
  try {
    const result = await queryDB(
      `INSERT INTO invoice (vn, authen_code_closevisit, transaction_id_closevisit, service_date_time, invoice_date_time, total_amount, paid_amount, privilege_amount, recorder_pid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [visit_number, authen_code, transaction_id, service_date_time, invoice_date_time, total_amount, paid_amount, privilege_amount, recorder_pid]
    );
    console.log('Save Invoice Result:', result);
  } catch (error) {
    console.error('Save Invoice Error:', error);
  }
}

async function queryDB(sql, params = []) {
  return new Promise((resolve, reject) => {
    db_.query(sql, params, (error, results) => {
      if (error) {
        console.error('Database error:', error);
        return reject(error);
      }
      resolve(results.affectedRows || results);
    });
  });
}

module.exports = { SENDcloseVisitCheck };
