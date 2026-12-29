const { db_ } = require('./db_config');
const fs = require("fs");
const path = require('path');
const moment = require('moment-timezone');
const axios = require('axios');
const settings = require('./settings');
const { formatQueueDisplay, resolveQueueDisplay } = require('./queue_display');

async function notify_queue(body) {
  
  const currentDateEn = moment().format('YYYY-MM-DD');  
  
  const checkToken_ = await queue_checkToken();

  let Token_ = "";
    
  if(checkToken_.length > 0) {

    console.log(moment(checkToken_[0].cdate).format('YYYY-MM-DD'));

    let enrichedBody = body || {};
    if (enrichedBody.queueDisplay === undefined && settings.get('queue_display_enabled')) {
      try {
        const qDisp = await resolveQueueDisplay(enrichedBody);
        enrichedBody = { ...enrichedBody, ...qDisp };
      } catch (_) { /* fallback to sync formatQueueDisplay */ }
    }
 
    if(moment(checkToken_[0].cdate).format('YYYY-MM-DD')==currentDateEn){
       console.log('ok');
       Token_= checkToken_[0].values5;      
       queue_notify (enrichedBody,Token_);   
    }else{
      console.log('no');
      Token_ = await queue_tokenGet();  
      await queue_saveToken(Token_, currentDateEn); 
      queue_notify (enrichedBody,Token_); 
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

async function queue_getQrcode(vn_) {
  return new Promise((resolve, reject) => {
    let config = {
      method: 'get',
      maxBodyLength: Infinity,
      url: `${settings.getStr('queue_qr_track_url')}?vn=${vn_}#${vn_}`,
      headers: { }
    };

    axios.request(config)
    .then((response) => {
      resolve(response.data.info);
    })
    .catch((error) => {
      console.error('Error making the request:', error);
      reject(new Error('An error occurred while making the request queue_getQrcode'));
    });
  });
}


async function queue_notify (body,Token_){
   
  let version_ = Math.floor(Math.random() * 10000)+1;
  let cid_ =""; 
  let vn_ =""; 
  let fullname_ =""; 
  let sex_ =""; 
  let age_ =""; 
  let pttype_ =""; 
  let queueNumber_ =""; 
  let authencode_ =""; 
  let datetime_ =""; 
  let qname_ =""; 
  let kios_name_ =""; 
  let hospname_ =""; 
  let clnname_ =""; 

    cid_=body.cid;
    vn_=body.vn;
    hn_=body.hn;
    fullname_=body.fullname;
    sex_=body.sex==1?'ชาย':'หญิง';
    age_=body.age;
    pttype_=body.pttype;
    queueNumber_=body.queueNumber;
    authencode_=body.authencode;
    datetime_=body.datetime;
    qname_ =body.qname;
    kios_name_ =body.kios_name;
    hospname_ =body.hospname;
    clnname_ =body.clnname;

    const isSlot_ = Boolean(body.is_slot || body.slot_time);
    const slotType_ = body.slot_type || settings.getStr('hislot_type_label') || 'ประเภท: นัดตามเวลา (SLOT)';
    const slotTime_ = body.slot_time || queueNumber_;
    const slotOtherItems_ = body.slot_other_items ? String(body.slot_other_items).trim() : '';
    const queueDisplay_ = body.queueDisplay !== undefined
      ? String(body.queueDisplay || '').trim()
      : (formatQueueDisplay(body).text || '');

      let data = JSON.stringify({
        "datas": [
          `${cid_}`
        ],
        "messages": [{
          "type": "flex",
          "altText": `${hospname_}`,
          "contents": {
            "type": "bubble",
            "hero": {
              "type": "image",
              "url": settings.getStr('queue_logo_url'),
              "size": "full",
              "aspectRatio": "80:15",
              "aspectMode": "cover"
            },
            "body": {
              "type": "box",
              "layout": "vertical",
              "spacing": "md",
              "backgroundColor": "#f5fcfb",
              "contents": [                
                {
                  "type": "text",
                  "text": `${clnname_}`,
                  "weight": "bold",
                  "size": "xl",
                  "color": "#206803FF",
                  "align": "center",
                  "gravity": "center",
                  "wrap": true,
                  "contents": []
                },
                {
                  "type": "text",
                  "text": `HN ${hn_}\n${fullname_}`,
                  "weight": "bold",
                  "size": "xl",
                  "color": "#000000",
                  "align": "center",
                  "gravity": "center",
                  "wrap": true,
                  "contents": []
                },
                {
                  "type": "text",
                  "text": `เพศ: ${sex_} อายุ: ${age_}`,
                  "weight": "bold",
                  "color": "#000000",
                  "align": "center",
                  "gravity": "center",
                  "wrap": true,
                  "contents": []
                },
                {
                  "type": "text",
                  "text": `${pttype_}`,
                  "weight": "bold",
                  "size": "xl",
                  "color": "#000000",
                  "align": "center",
                  "gravity": "center",
                  "wrap": true,
                  "contents": []
                },
                {
                  "type": "text",
                  "text": isSlot_ ? `${slotType_}` : "หมายเลขคิว",
                  "weight": "bold",              
                  "color": "#000000",
                  "align": "center",
                  "gravity": "center",
                  "wrap": true,
                  "contents": []
                },
                {
                  "type": "box",
                  "layout": "vertical",
                  "spacing": "sm",
                  "contents": [
                    {
                      "type": "box",
                      "layout": "baseline",
                      "spacing": "sm",
                      "contents": [
                        {
                          "type": "text",
                          "text": isSlot_ ? `${slotTime_}` : `${queueNumber_}`,
                          "weight": "bold",
                          "size": isSlot_ ? "3xl" : "4xl",
                          "color": "#F52702FF",
                          "flex": 4,
                          "align": "center",
                          "wrap": true,
                          "contents": []
                        }
                      ]
                    },
                    ...(queueDisplay_ ? [{
                      "type": "text",
                      "text": queueDisplay_,
                      "weight": "bold",
                      "size": "xl",
                      "color": "#333333",
                      "align": "center",
                      "wrap": true,
                      "margin": "xs",
                      "contents": []
                    }] : [])
                  ]
                },
                ...(slotOtherItems_ ? [{
                  "type": "box",
                  "layout": "vertical",
                  "margin": "md",
                  "paddingAll": "10px",
                  "borderWidth": "1px",
                  "borderColor": "#CCCCCC",
                  "cornerRadius": "8px",
                  "backgroundColor": "#FFFFFF",
                  "contents": [
                    {
                      "type": "text",
                      "text": "รายการตามเวลานัดอื่นๆ",
                      "weight": "bold",
                      "size": "sm",
                      "color": "#000000",
                      "wrap": true
                    },
                    {
                      "type": "text",
                      "text": slotOtherItems_,
                      "size": "xs",
                      "color": "#333333",
                      "margin": "xs",
                      "wrap": true
                    }
                  ]
                }] : []),
                {
                  "type": "text",
                  "text": `Authen Code: ${authencode_}`,
                  "weight": "bold",
                  "color": "#4287f5",
                  "wrap": true,
                  "align": "center",
                  "contents": []
                },
                {
                  "type": "text",
                  "text": `${datetime_}`,
                  "weight": "bold",
                  "wrap": true,
                  "align": "center",
                  "contents": []
                },
                {
                  "type": "text",
                  "text": "โปรดรอเรียกคิวจากเจ้าหน้าที่ ณ จุดบริการ",
                  "weight": "bold",
                  "size": "xs",
                  "color": "#000000",
                  "margin": "md",
                  "wrap": true,
                  "align": "center",
                  "contents": []
                }
              ]
            },           
          "footer": {
            "type": "box",
            "layout": "horizontal",
            "flex": 1,
            "contents": [
              {
                "type": "button",
                "action": {
                  "type": "uri",
                  "label": "กดติดตามสถานะคิวของคุณ (ที่นี่)",
                  "uri": `${settings.getStr('queue_qr_track_url')}?vn=${vn_}#${vn_}`
                },
                "color": "#0070FFFF",
                "style": "link",
                "position": "relative"
              }
            ]
          }
          }
        }
        ]
      });
        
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
   
  
 


module.exports = { notify_queue };
