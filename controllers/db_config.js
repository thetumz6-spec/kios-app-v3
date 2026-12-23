 const mysql = require('mysql2'); 
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../config.env') });

const db_ = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  dateStrings: true,
  port: parseInt(process.env.DB_PORT, 10),
  waitForConnections: true,
  connectionLimit: 50,
  queueLimit: 0,
  charset: 'utf8mb4', 
  pool: {
    min: 0,
    max: 64
  }
});

const db2_ = mysql.createPool({
  host: process.env.DB2_HOST,
  user: process.env.DB2_USER,
  password: process.env.DB2_PASSWORD,
  database: process.env.DB2_NAME,
  dateStrings: true,
  port: parseInt(process.env.DB2_PORT, 10),
  waitForConnections: true,
  connectionLimit: 50,
  queueLimit: 0,
  charset: 'utf8mb4', 
  pool: {
    min: 0,
    max: 64
  }
});

db_.on('connection', (conn) => {
  conn.query('SET NAMES utf8mb4', (err) => {
    if (err) throw err;
  });
});

db2_.on('connection', (conn) => {
  conn.query('SET NAMES utf8mb4', (err) => {
    if (err) throw err;
  });
});

const PDFpath_ = './public/img';
const Jsonpath_ = './public/json';

module.exports = {
    db_, 
    db2_, 
    PDFpath_,
    Jsonpath_
  };