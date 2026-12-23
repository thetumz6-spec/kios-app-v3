const { db_ } = require('./db_config');
const fs = require("fs");
const path = require('path');
const moment = require('moment-timezone');
const axios = require('axios');
const QRCode = require('qrcode');
const settings = require('./settings');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;


async function notify_massage(body) {
  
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

   cid_=body.cid; 
   hn_=body.hn; 
   name_=body.fullname; 
   date_app=body.date;
   time_app=body.time;
   desc_=body.service; 
   status_=body.status=="1"?"🔔 แจ้งเตือนนัดหมาย":"🔔 แจ้งเตือนยกเลิกนัด"; 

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
    "url": settings.getStr('massage_logo_url'),
    "align": "center",
    "size": "md",
    "aspectRatio": "20:13",
    "aspectMode": "fit",
    "backgroundColor": "#FFFFFFFF",
    "action": {
      "type": "uri",
      "label": "Line",
      "uri": "https://linecorp.com/"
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
        "align": "center",
        "contents": []
      },
      {
        "type": "box",
        "layout": "horizontal",
        "margin": "md",
        "height": "30px",
        "backgroundColor": "#3864E1FF",
        "borderColor": "#FFFFFFFF",
        "cornerRadius": "5px",
        "contents": [
          {
            "type": "text",
            "text": status_,
            "weight": "bold",
            "size": "md",
            "color": "#FFFFFFFF",
            "flex": 0,
            "align": "center",
            "gravity": "center",
            "margin": "md",
            "offsetStart": "40px",
            "contents": []
          }
        ]
      },
      {
        "type": "box",
        "layout": "vertical",
        "spacing": "sm",
        "margin": "lg",
        "contents": [
          {
            "type": "box",
            "layout": "baseline",
            "paddingBottom": "5px",
            "contents": [
              {
                "type": "text",
                "text": "👤 HN",
                "weight": "bold",
                "size": "md",
                "color": "#797979FF",
                "flex": 3,
                "contents": []
              },
              {
                "type": "text",
                "text": hn_,
                "weight": "bold",
                "size": "md",
                "color": "#000000FF",
                "flex": 4,
                "contents": []
              }
            ]
          },
          {
            "type": "box",
            "layout": "baseline",
            "paddingBottom": "5px",
            "contents": [
              {
                "type": "text",
                "text": "👤 ชื่อ",
                "weight": "bold",
                "size": "md",
                "color": "#797979FF",
                "flex": 3,
                "contents": []
              },
              {
                "type": "text",
                "text": name_,
                "weight": "bold",
                "color": "#000000FF",
                "flex": 5,
                "contents": []
              }
            ]
          },
          {
            "type": "box",
            "layout": "baseline",
            "spacing": "md",
            "paddingBottom": "5px",
            "contents": [
              {
                "type": "text",
                "text": "📅 วันนัด",
                "weight": "bold",
                "size": "md",
                "color": "#797979FF",
                "flex": 3,
                "contents": []
              },
              {
                "type": "text",
                "text": moment(date_app).locale('th').add(543, 'years').format('Do MMMM YYYY') ,
                "weight": "bold",
                "size": "md",
                "color": "#000000FF",
                "flex": 5,
                "gravity": "bottom",
                "wrap": true,
                "contents": []
              }
            ]
          },
          {
            "type": "box",
            "layout": "baseline",
            "paddingBottom": "5px",
            "contents": [
              {
                "type": "text",
                "text": "⏰ เวลา",
                "weight": "bold",
                "size": "md",
                "color": "#797979FF",
                "flex": 3,
                "contents": []
              },
              {
                "type": "text",
                "text": moment(time_app.padStart(4, '0'), "HHmm").format("HH:mm")+" น.",
                "weight": "bold",
                "size": "md",
                "color": "#000000FF",
                "flex": 5,
                "contents": []
              }
            ]
          },
          {
            "type": "box",
            "layout": "baseline",
            "paddingBottom": "5px",
            "contents": [
              {
                "type": "text",
                "text": "💆 บริการ",
                "weight": "bold",
                "size": "md",
                "color": "#797979FF",
                "flex": 3,
                "contents": []
              },
              {
                "type": "text",
                "text": desc_,
                "weight": "bold",
                "size": "md",
                "color": "#000000FF",
                "flex": 5,
                "contents": []
              }
            ]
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
    "borderWidth": "1px",
    "borderColor": "#C2C2C2FF",
    "contents": [
      {
        "type": "spacer",
        "size": "sm"
      },
        {
        "type": "text",
        "text": "🙏กรุณามาก่อนเวลานัด 15 นาที",
        "weight": "bold",
        "color": "#007B13FF",
        "align": "center",
        "contents": []
      },
      {
        "type": "text",
        "text": "⚠️ หากไม่สะดวกมาตามนัด",
        "weight": "bold",
        "size": "sm",
        "color": "#B31E1EFF",
        "align": "center",
        "contents": []
      },
      {
        "type": "text",
        "text": "กรุณาแจ้งล่วงหน้า",
        "weight": "bold",
        "size": "sm",
        "color": "#B31E1EFF",
        "align": "center",
        "contents": []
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
   
  
 


module.exports = { notify_massage };
