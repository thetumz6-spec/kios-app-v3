-- ==============================================================================
-- KIOS App API — Initial Schema for Admin, Monitoring & Shared Queue Tables
-- รันสคริปต์นี้ครั้งเดียวโดย DBA บนฐานข้อมูลหลัก (เช่น hi) ก่อนเริ่มใช้งานบน Server ใหม่:
--   mysql -u root -p hi < sql/init_admin_tables.sql
--
-- หมายเหตุ:
--   - ใช้ CREATE TABLE IF NOT EXISTS ปลอดภัยต่อตารางที่มีอยู่แล้ว
--   - เมื่อแอปเริ่มทำงานครั้งแรก จะ seed ค่าตั้งต้นจาก .env และสร้างบัญชี admin ให้อัตโนมัติ
-- ==============================================================================

SET NAMES utf8mb4;

-- 1. ตารางเก็บการตั้งค่าระบบ (แก้ไขได้จากหน้า Admin)
CREATE TABLE IF NOT EXISTS `kios_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `setting_key` VARCHAR(100) NOT NULL,
  `setting_value` TEXT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kios_settings_key` (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 2. ตารางผู้ใช้งานหน้า Admin
CREATE TABLE IF NOT EXISTS `kios_admin_users` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(50) NOT NULL,
  `password_hash` VARCHAR(100) NOT NULL,
  `display_name` VARCHAR(100) NULL DEFAULT NULL,
  `role` ENUM('admin','viewer') NOT NULL DEFAULT 'admin',
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_login` DATETIME NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kios_admin_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 3. ตารางสถานะตู้ KIOS (Heartbeat ทุก 30 วินาที)
CREATE TABLE IF NOT EXISTS `kios_heartbeat` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `kios_name` VARCHAR(100) NOT NULL,
  `ip` VARCHAR(45) NULL DEFAULT NULL,
  `user_agent` VARCHAR(255) NULL DEFAULT NULL,
  `page` VARCHAR(100) NULL DEFAULT NULL,
  `screen` VARCHAR(20) NULL DEFAULT NULL,
  `app_version` VARCHAR(50) NULL DEFAULT NULL,
  `card_status` TINYINT(1) NOT NULL DEFAULT 0,
  `service_open` VARCHAR(10) NULL DEFAULT NULL,
  `service_close` VARCHAR(10) NULL DEFAULT NULL,
  `extra_json` TEXT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `first_seen` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kios_heartbeat_name` (`kios_name`),
  KEY `idx_kios_heartbeat_last_seen` (`last_seen`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 4. ตารางประวัติการแจ้งเตือน (Offline / Online alerts)
CREATE TABLE IF NOT EXISTS `kios_alerts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `alert_key` VARCHAR(150) NOT NULL,
  `kios_name` VARCHAR(100) NULL DEFAULT NULL,
  `type` VARCHAR(30) NOT NULL,
  `message` VARCHAR(500) NULL DEFAULT NULL,
  `cleared` TINYINT(1) NOT NULL DEFAULT 0,
  `sent_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kios_alerts_key` (`alert_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 5. ตารางกลุ่มคิวรวมคลินิก (Shared Queue Group)
CREATE TABLE IF NOT EXISTS `kios_queue_group` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `cln` VARCHAR(20) NOT NULL,
  `cln_name` VARCHAR(255) DEFAULT NULL,
  `group_code` VARCHAR(50) NOT NULL,
  `group_name` VARCHAR(255) DEFAULT NULL,
  `queue_mode` VARCHAR(20) NOT NULL DEFAULT 'q4u',
  `queue_prefix` VARCHAR(10) DEFAULT 'A',
  `pad_length` INT NOT NULL DEFAULT 3,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kios_queue_group_cln` (`cln`),
  KEY `idx_kios_queue_group_code` (`group_code`, `active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 6. ตารางเลขรันคิวรวมรายวัน (ใช้เมื่อ queue_mode = 'local')
CREATE TABLE IF NOT EXISTS `kios_queue_running` (
  `queue_date` DATE NOT NULL,
  `group_code` VARCHAR(50) NOT NULL,
  `last_no` INT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`queue_date`, `group_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ==============================================================================
-- ตัวอย่างสิทธิ์สำหรับ DB user (DBA ปรับชื่อ user และ host ตามความเหมาะสม)
-- ==============================================================================
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_settings       TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_admin_users    TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_heartbeat      TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_alerts         TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_queue_group    TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_queue_running  TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_pttype_map     TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_pttype_map_cln TO 'kios_user'@'%';
-- FLUSH PRIVILEGES;
