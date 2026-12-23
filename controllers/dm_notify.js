const { db_ } = require('./db_config');
const fs = require("fs");
const path = require('path');
const moment = require('moment-timezone');
const axios = require('axios');
const QRCode = require('qrcode');
const settings = require('./settings');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;


async function notify_dm(body) {
  
  const currentDateEn = moment().format('YYYY-MM-DD');  
  
  const checkToken_ = await queue_checkToken();

  let Token_ = "";
    
  if(checkToken_.length > 0) {

    console.log(moment(checkToken_[0].cdate).format('YYYY-MM-DD'));
 
    if(moment(checkToken_[0].cdate).format('YYYY-MM-DD')==currentDateEn){
       console.log('ok');
       Token_= checkToken_[0].values5;      
       queue_notify (body,Token_);   
    }else{
      console.log('no');
      Token_ = await queue_tokenGet();  
      await queue_saveToken(Token_, currentDateEn); 
      queue_notify (body,Token_); 
    }  
 
  }
  
}

async function queue_checkToken() {

  const sql = `SELECT cdate, values5 FROM hi_setup WHERE common_code ='API_USER_VACCINE' AND value1 = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [settings.getStr('moph_user')], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(new Error('An error occurred while executing the query sql queue_checkToken'));
      } else {
        resolve(results);
      }
    });
  });
}

async function queue_tokenGet() {
  return new Promise((resolve, reject) => {
    let config = {
      method: 'get',
      maxBodyLength: Infinity,
      url: settings.mophTokenUrl(),
      headers: { }
    };

    axios.request(config)
    .then((response) => {
      resolve(response.data.info);
    })
    .catch((error) => {
      console.error('Error making the request:', error);
      reject(new Error('An error occurred while making the request'));
    });
  });
}

async function queue_saveToken(token, cdate) {

  const sql = `UPDATE hi_setup SET values5 = ? , cdate = ? WHERE common_code ='API_USER_VACCINE' AND value1 = ?`;

  return new Promise((resolve, reject) => {
    db_.query(sql, [token, cdate, settings.getStr('moph_user')], (error, results) => {
      if (error) {
        console.error('Error executing MySQL query:', error);
        reject(0);
      } else {
        resolve(1);
      }
    });
  });
}

  

async function queue_notify (body,Token_){
   
  let version_ = Math.floor(Math.random() * 10000)+1;
  let cid_ ="";  
  let massage_ ="";  

   cid_=body.cid; 
   fbs_=body.fbs1; 
   bw_=body.bw; 
   massage_=body.desc; 

   let dataObj = {
    "datas": [cid_], // ใช้ตัวแปรโดยตรง
    "messages": [
        {
            "type": "flex", // ✅ แก้ไขเป็น "flex"
            "altText": `${settings.getStr('hosp_name')} - ข้อความ Flex Message`,
            "contents": { // ✅ ใส่ bubble ไว้ใน "contents"
                "type": "bubble",
                "hero": {
                    "type": "image",
                    "url": settings.getStr('dm_logo_url'),
                    "size": "md",
                    "aspectRatio": "20:13",
                    "aspectMode": "cover",
                    "action": {
                        "type": "uri",
                        "label": "Line",
                        "uri": settings.getStr('hosp_website_url')
                    }
                },
                "body": {
                    "type": "box",
                    "layout": "vertical",
                    "contents": [
                        {
                            "type": "text",
                            "text": settings.getStr('hosp_name'),
                            "weight": "bold",
                            "size": "xl",
                            "color": "#071FBEFF",
                            "contents": []
                        },
                        {
                          "type": "box",
                          "layout": "baseline",
                          "spacing": "sm",
                          "contents": [
                              {
                                  "type": "text",
                                  "text": "วันที่",
                                  "size": "sm",
                                  "color": "#AAAAAA",
                                  "flex": 1,
                                  "contents": []
                              },
                              {
                                  "type": "text",
                                  "text": formattedDate,
                                  "size": "sm",
                                  "color": "#666666",
                                  "flex": 5,
                                  "gravity": "bottom",
                                  "wrap": true,
                                  "contents": []
                              }
                          ]
                      },                                               
                      {
                        "type": "box",
                        "layout": "vertical",
                        "margin": "xs",
                        "contents": [ 
                          {
                            "type": "text",
                            "text": `น้ำหนัก ${bw_} ค่าน้ำตาล ${fbs_}`, 
                            "size": "md",
                            "color": "#666666",
                            "flex": 0,
                            "align": "center",
                            "margin": "xs",
                            "contents": []
                           }, 
                          {
                            "type": "text",
                            "text": "คำแนะนำ", 
                            "size": "md",
                            "color": "#3D895FFF",
                            "flex": 0,
                            "align": "center",
                            "margin": "xs",
                            "contents": []
                        }, 
                        {
                          "type": "text",
                          "text": massage_,
                          "size": "md",
                          "color": "#666666",
                          "margin": "xs",
                          "wrap": true,
                          "contents": []
                        }
                        ]
                      }
                    ]
                },
                "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "flex": 0,
                    "spacing": "sm",
                    "contents": [
                        {
                            "type": "button",
                            "action": {
                                "type": "uri",
                                "label": "การดูแลสุขภาพ(แนะนำ)",
                                "uri": settings.getStr('dm_app_url')
                            },
                            "height": "sm",
                            "style": "link"
                        },
                        {
                            "type": "spacer",
                            "size": "sm"
                        }
                    ]
                }
            }
        }
    ]
};

// แปลงเป็น JSON String
let data = JSON.stringify(dataObj);

        
        let config = {
          method: 'post',
          maxBodyLength: Infinity,
          url: settings.getStr('moph_send_url'),
          headers: {
            'Content-Type': 'application/json', 
            'Authorization':  'Bearer '+Token_ 
          },
          data : data
        };
     
          axios.request(config)
        .then((response) => {
          console.log(response.data);
        })
        .catch((error) => {
          console.log(error);
        }); 
     
 
  }
   
  
 


module.exports = { notify_dm };
