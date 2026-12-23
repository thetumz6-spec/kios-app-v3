SET NAMES utf8mb4;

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

CREATE TABLE IF NOT EXISTS `kios_queue_running` (
  `queue_date` DATE NOT NULL,
  `group_code` VARCHAR(50) NOT NULL,
  `last_no` INT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`queue_date`, `group_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT INTO `kios_queue_group` (`cln`, `cln_name`, `group_code`, `group_name`, `queue_mode`, `queue_prefix`, `pad_length`, `active`)
VALUES
  ('k0400', 'คลินิกโรคไตเรื้อรัง', 'O7', 'กลุ่มคลินิกโรคไต', 'q4u', 'A', 3, 1),
  ('k0200', 'คลินิกล้างไตทางช่องท้อง', 'O7', 'กลุ่มคลินิกโรคไต', 'q4u', 'A', 3, 1),
  ('k0300', 'คลินิกโรคไต', 'O7', 'กลุ่มคลินิกโรคไต', 'q4u', 'A', 3, 1),
  ('k0700', 'ศูนย์ไตเทียมโรงพยาบาล', 'O7', 'กลุ่มคลินิกโรคไต', 'q4u', 'A', 3, 1),
  ('k0500', 'คลินิกไตเทียม บ.รีนัลแคร์', 'O7', 'กลุ่มคลินิกโรคไต', 'q4u', 'A', 3, 1)
ON DUPLICATE KEY UPDATE
  `cln_name` = VALUES(`cln_name`),
  `group_code` = VALUES(`group_code`),
  `group_name` = VALUES(`group_name`);
