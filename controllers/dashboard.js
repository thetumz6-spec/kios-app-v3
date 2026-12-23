const { db2_ } = require('./db_config');
const fs = require('fs');
const path = require('path');
const moment = require('moment-timezone');

async function queryDashboardStats() {
    let date_ = moment().format('YYYY-MM-DD');

    const sql = `
SELECT
  COUNT(DISTINCT o.hn) AS cHN,
  COUNT(o.vn) AS cVn,
  SUM(IF(p.fdate = ?, 1, 0)) AS nHN,

  (
    SELECT CONCAT(cln.namecln, '|', COUNT(o.vn))
    FROM ovst o
    LEFT JOIN cln ON o.cln = cln.cln
    WHERE DATE(o.vstdttm) = CURDATE()
    GROUP BY o.cln
    ORDER BY COUNT(o.vn) DESC
    LIMIT 1
  ) AS max,

  SUM(IF(o.ovstost = '1', 1, 0)) AS finish,

  -- ช่วงเวลา
  SUM(IF(TIME(o.vstdttm) BETWEEN '07:00:00' AND '15:59:59', 1, 0)) AS time_07_16,
  SUM(IF(TIME(o.vstdttm) BETWEEN '16:00:00' AND '19:59:59', 1, 0)) AS time_16_20,
  SUM(IF(TIME(o.vstdttm) BETWEEN '16:00:00' AND '23:59:59', 1, 0)) AS time_16_00,
  SUM(IF(TIME(o.vstdttm) BETWEEN '00:00:00' AND '06:59:59', 1, 0)) AS time_00_07

FROM (
  SELECT *
  FROM ovst o
  WHERE o.vstdttm BETWEEN ? AND ?
) AS o

LEFT JOIN pt p ON o.hn = p.hn
`;

    const [results] = await db2_.promise().query(sql, [date_, `${date_} 00:00:00`, `${date_} 23:59:59`]);
    return results;
}

async function saveToJSONFile(data) {
    const dirPath = path.join(__dirname, '../public/json');
    const filePath = path.join(dirPath, 'dashboard.json');
    await fs.promises.mkdir(dirPath, { recursive: true });
    await fs.promises.writeFile(filePath, JSON.stringify(data, null, 2));
}

async function json_dashboard() {
    try {
        const data = await queryDashboardStats();
        await saveToJSONFile(data);
        console.log('[dashboard] data saved to public/json/dashboard.json');
    } catch (err) {
        console.error('[dashboard] failed to query database or save dashboard.json:', err.message);
    }
}

module.exports = { json_dashboard, queryDashboardStats };
