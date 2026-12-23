const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function auth_save(body) {

  const result = {};

body.forEach(item => {
    result[item.name] = item.value;
});

  body = result; 
  
  const data = await query_connect(body);

   if(data==1){ return 1; }else{ return 0; }   

}

function query_connect(body) {
      
        let cid=body.cid;      
        let json_data=body.json_data; 
        let claimCode=body.claimcode; 
        let claimType=body.claimtype;  
        let cln=body.cln+':'+body.kiosname;  
        let dt=  body.datetime.split(' ');
        let regist_date=dt[0];
        let regist_time=dt[1];  
        let vn=body.vn;
        let mainInscl=body.mainInscl;
        let subInscl=body.subInscl;
        let hospmain=body.hospmain;
        let hospsub=body.hospsub;
    
    const sql = `INSERT INTO hi.kios_pttype (cid, json_data, claimCode, claimType, cln, regist_date, regist_time , vn, mainInscl_nhso, subInscl_nhso, hospmain_nhso, hospsub_nhso) VALUES ('${cid}','${json_data}','${claimCode}','${claimType}','${cln}','${regist_date}','${regist_time}','${vn}','${mainInscl}','${subInscl}','${hospmain}','${hospsub}')`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql, [cid, json_data, claimCode, claimType, cln, regist_date, regist_time, vn, mainInscl, subInscl, hospmain, hospsub], (error, results) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql auth_save'));
        } else {
          results= 1; 
          resolve(results);
       
        }
      });
    });
  }
  



module.exports = { auth_save };
