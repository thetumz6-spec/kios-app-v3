-- ==============================================================================
-- KIOS App API — Auto-Insert Visit Pattern Tables & Seed (Clinic-Bound)
-- รองรับการตั้งค่าแพทเทิร์นลงข้อมูลอัตโนมัติผูกกับคลินิก (ovstost=1, DX, CC, PI, PE,
-- Advice, Lab + เงื่อนไขประวัติย้อนหลัง, หัตถการ, คิดราคา incoth)
--
-- รันสคริปต์นี้ครั้งเดียวโดย DBA บนฐานข้อมูลหลัก (hi):
--   mysql -u root -p hi < sql/init_auto_visit_pattern.sql
-- ==============================================================================

SET NAMES utf8mb4;

-- 1. หัวแพทเทิร์นผูกกับคลินิก
CREATE TABLE IF NOT EXISTS `kios_auto_visit_patterns` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `pattern_code` VARCHAR(50) NOT NULL,
  `pattern_name` VARCHAR(255) NOT NULL,
  `cln` VARCHAR(10) NOT NULL,
  `override_pttype` VARCHAR(2) NULL DEFAULT NULL COMMENT 'บังคับสิทธิ์เมื่อลงคลินิกนี้ เช่น 95 (NULL = ใช้สิทธิ์เดิม)',
  `auto_ovstost` TINYINT NULL DEFAULT 1 COMMENT 'สถานะจำหน่ายอัตโนมัติ เช่น 1=กลับบ้าน (NULL = ไม่เปลี่ยน)',
  `default_dct` VARCHAR(10) NULL DEFAULT NULL COMMENT 'รหัสแพทย์ตั้งต้นใน ovst.dct / oDDMMYY.dct / oprt.dct',
  `service_type` VARCHAR(5) NOT NULL DEFAULT '1' COMMENT 'ค่า hi.service_type.service (ปกติ 1, Telemed 5)',
  `lab_request_by` VARCHAR(100) NULL DEFAULT 'AUTO/KIOS' COMMENT 'ข้อความ lbbk.requestby',
  `lab_auto_finish` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '0=รอผลแล็บ (ปกติ), 1=ปิดผลทันที',
  `lab_price_mode` ENUM('auto_ptright','pricelabcgd','pricelab') NOT NULL DEFAULT 'auto_ptright' COMMENT 'auto_ptright=ตรวจ lab.ptright ตามสูตร HI',
  `service_fee_enabled` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1=ลงค่าบริการผู้ป่วยนอกใน incoth ด้วย',
  `service_fee_income` VARCHAR(2) NOT NULL DEFAULT '05',
  `service_fee_cgd` VARCHAR(10) NOT NULL DEFAULT '55020',
  `service_fee_amount` DECIMAL(9,2) NOT NULL DEFAULT 50.00,
  `extra_incoth_json` TEXT NULL COMMENT 'รายการ incoth เพิ่มเติมอื่นๆ (JSON Array)',
  `active` TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1=เปิด, 0=ปิด, -1=ลบแบบ soft-delete',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_auto_pattern_code` (`pattern_code`),
  KEY `idx_auto_pattern_cln` (`cln`, `active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 2. กฎตามช่วงอายุและเพศ ภายใน Pattern
CREATE TABLE IF NOT EXISTS `kios_auto_visit_rules` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `pattern_id` INT NOT NULL,
  `rule_name` VARCHAR(150) NOT NULL,
  `priority` INT NOT NULL DEFAULT 10,
  `age_min_months` INT NOT NULL DEFAULT 0 COMMENT 'อายุต่ำสุด (เดือน) เช่น 0, 6, 13, 36, 72, 156',
  `age_max_months` INT NULL DEFAULT NULL COMMENT 'อายุสูงสุด (เดือน) รวมขอบบน, NULL = ไม่จำกัด',
  `gender` ENUM('ALL','1','2') NOT NULL DEFAULT 'ALL' COMMENT 'ALL=ทุกเพศ, 1=ชาย, 2=หญิง',
  `cc_text` TEXT NULL COMMENT 'C.C. ลง hi.symptm (ระบบตัดแถวไม่เกิน 40 ตัวอักษร)',
  `pi_text` TEXT NULL COMMENT 'P.I. แยกบรรทัดด้วย \\n ลง hi.pillness',
  `pe_text` TEXT NULL COMMENT 'P.E. แยกบรรทัดด้วย \\n ลง hi.sign',
  `advice_text` VARCHAR(200) NULL DEFAULT NULL COMMENT 'คำแนะนำ ลง hi.visitadvice (สูงสุด 200 ตัวอักษร)',
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_auto_rules_pattern` (`pattern_id`, `active`, `priority`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 3. รายการ ICD-10 ของแต่ละ Rule
CREATE TABLE IF NOT EXISTS `kios_auto_visit_rule_dx` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `rule_id` INT NOT NULL,
  `icd10` VARCHAR(7) NOT NULL,
  `is_primary` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1=PDx (cnt=1), 0=SDx (cnt=0)',
  `gender` ENUM('ALL','1','2') NOT NULL DEFAULT 'ALL' COMMENT 'เงื่อนไขเพศเฉพาะรหัสโรค',
  `sort_order` INT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_auto_dx_rule` (`rule_id`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 4. รายการ Lab + เงื่อนไขเพศ/ช่วงอายุย่อย/ประวัติตรวจย้อนหลัง
CREATE TABLE IF NOT EXISTS `kios_auto_visit_rule_labs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `rule_id` INT NOT NULL,
  `labcode` VARCHAR(3) NOT NULL,
  `gender` ENUM('ALL','1','2') NOT NULL DEFAULT 'ALL',
  `age_min_months` INT NULL DEFAULT NULL COMMENT 'ช่วงอายุย่อยต่ำสุด (เดือน) เฉพาะ Lab นี้',
  `age_max_months` INT NULL DEFAULT NULL COMMENT 'ช่วงอายุย่อยสูงสุด (เดือน) เฉพาะ Lab นี้',
  `cooldown_type` ENUM('NONE','DAYS','YEARS','CALENDAR_YEARS','LIFETIME') NOT NULL DEFAULT 'NONE',
  `cooldown_value` INT NOT NULL DEFAULT 0 COMMENT 'จำนวนวัน หรือ จำนวนปี สำหรับ cooldown',
  `history_labcodes` VARCHAR(100) NULL DEFAULT NULL COMMENT 'รหัส lab เทียบเท่าสำหรับตรวจประวัติ lbbk เช่น 035,E01',
  `price_override` DECIMAL(9,2) NULL DEFAULT NULL COMMENT 'กำหนดราคาเองใน incoth (NULL=ดึงจาก hi.lab)',
  `sort_order` INT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_auto_labs_rule` (`rule_id`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 5. รายการหัตถการ (oprt) — รองรับอนาคต
CREATE TABLE IF NOT EXISTS `kios_auto_visit_rule_oprt` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `rule_id` INT NOT NULL,
  `icd9cm` VARCHAR(32) NOT NULL,
  `codeicd9id` VARCHAR(7) NULL DEFAULT '',
  `icd9name` VARCHAR(90) NULL DEFAULT '',
  `qty` INT NOT NULL DEFAULT 1,
  `charge_override` DECIMAL(9,2) NULL DEFAULT NULL,
  `income_code` VARCHAR(2) NOT NULL DEFAULT '04',
  `gender` ENUM('ALL','1','2') NOT NULL DEFAULT 'ALL',
  `sort_order` INT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_auto_oprt_rule` (`rule_id`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 6. บันทึก Audit Log และป้องกันรันซ้ำใน VN เดิม
CREATE TABLE IF NOT EXISTS `kios_auto_visit_logs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `vn` INT NOT NULL,
  `hn` INT NOT NULL,
  `cln` VARCHAR(10) NOT NULL,
  `pttype` VARCHAR(2) NULL DEFAULT NULL,
  `pattern_id` INT NULL DEFAULT NULL,
  `rule_id` INT NULL DEFAULT NULL,
  `rule_name` VARCHAR(150) NULL DEFAULT NULL,
  `age_months` INT NULL DEFAULT NULL,
  `gender` VARCHAR(5) NULL DEFAULT NULL,
  `inserted_dx_json` TEXT NULL,
  `inserted_labs_json` TEXT NULL,
  `skipped_labs_json` TEXT NULL,
  `inserted_oprt_json` TEXT NULL,
  `total_incoth` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('SUCCESS','SKIPPED','ERROR') NOT NULL DEFAULT 'SUCCESS',
  `error_message` TEXT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_auto_visit_log_vn` (`vn`),
  KEY `idx_auto_visit_log_date` (`created_at`),
  KEY `idx_auto_visit_log_cln` (`cln`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ==============================================================================
-- Seed ข้อมูลตั้งต้น: คลินิก Z6100 (โครงการตรวจสุขภาพฟรี PP) สิทธิ์ 95
-- (รันซ้ำได้ปลอดภัย หากมี PP_CHECKUP_Z6100 อยู่แล้วจะไม่ซ้ำ)
-- ==============================================================================

INSERT IGNORE INTO `kios_auto_visit_patterns`
  (`pattern_code`, `pattern_name`, `cln`, `override_pttype`, `auto_ovstost`, `default_dct`, `service_type`, `lab_request_by`, `lab_auto_finish`, `lab_price_mode`, `service_fee_enabled`, `service_fee_income`, `service_fee_cgd`, `service_fee_amount`, `active`)
VALUES
  ('PP_CHECKUP_Z6100', 'โครงการตรวจสุขภาพฟรีตามกลุ่มวัย (Z6100)', 'Z6100', '95', 1, '', '1', 'AUTO/Z6100', 0, 'auto_ptright', 0, '05', '55020', 50.00, 1);

-- หมายเหตุ: หากต้องการ Seed กฎทั้ง 10 กลุ่มวัยทันที สามารถกดปุ่ม "โหลดแพทเทิร์นตั้งต้น Z6100"
-- ในหน้า Admin (/admin → Auto-Insert Pattern) หรือรันสคริปต์ seed จากฝั่งแอปได้อัตโนมัติ

-- ==============================================================================
-- ตัวอย่างสิทธิ์สำหรับ DB user (DBA ปรับชื่อ user และ host ตามความเหมาะสม)
-- ==============================================================================
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_auto_visit_patterns  TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_auto_visit_rules     TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_auto_visit_rule_dx   TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_auto_visit_rule_labs TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_auto_visit_rule_oprt TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON hi.kios_auto_visit_logs      TO 'kios_user'@'%';
-- GRANT SELECT, INSERT, UPDATE ON hi.ovstdx, hi.symptm, hi.pillness, hi.sign, hi.visitadvice, hi.lbbk, hi.oprt, hi.incoth TO 'kios_user'@'%';
-- FLUSH PRIVILEGES;
