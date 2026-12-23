const { db_ } = require('./db_config');
const fs = require("fs");
const moment = require('moment-timezone');
const currentDate = moment().tz('Asia/Bangkok');
const formattedDate = `${currentDate.date()}/${currentDate.month() + 1}/${currentDate.year() + 543} ${currentDate.hours()}:${currentDate.minutes().toString().padStart(2, '0')}:${currentDate.seconds().toString().padStart(2, '0')}`;

async function q4u_save(body) {
 
  
  const data = await query_connect(body);
  if(data==1){ return 1; }else{ return 0; }  
}


function query_connect(body) {
    let vn = body.vn;
    let queueId = body.queueId;
    let strQueueNumber = body.strQueueNumber;
  

    const sql1 = `INSERT INTO hi.visitqueueid (vn, queue_id, queue_number) VALUES ('${vn}', '${queueId}', '${strQueueNumber}')`;
  

    const sql2 = `INSERT INTO hi.visitpriorities (vn, priority) VALUES ('${vn}','1')`;
  
    return new Promise((resolve, reject) => {
      db_.query(sql1, [vn, queueId, strQueueNumber], (error, results1) => {
        if (error) {
          console.error('Error executing MySQL query:', error);
          reject(new Error('An error occurred while executing the query sql auth_save'));
        } else {
          db_.query(sql2, [vn], (error, results2) => {
            if (error) {
              const finalResults =1;
              resolve(finalResults);
              reject(new Error('An error occurred while executing the second query'));
            } else {
              // Combine or process the results as needed
              const finalResults =1;
              resolve(finalResults);
            }
          });
        }
      });
    });
  }
  
  



module.exports = { q4u_save };
