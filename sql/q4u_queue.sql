/*
 Navicat Premium Data Transfer

 Source Server         : 192.168.8.104
 Source Server Type    : MySQL
 Source Server Version : 100339
 Source Host           : 192.168.8.104:3306
 Source Schema         : hi

 Target Server Type    : MySQL
 Target Server Version : 100339
 File Encoding         : 65001

 Date: 11/11/2025 11:24:23
*/

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------
-- Table structure for q4u_queue
-- ----------------------------
DROP TABLE IF EXISTS `q4u_queue`;
CREATE TABLE `q4u_queue`  (
  `queue_id` int NOT NULL AUTO_INCREMENT,
  `hn` varchar(15) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL,
  `vn` varchar(16) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL,
  `service_point_id` int NOT NULL,
  `priority_id` int NULL DEFAULT NULL,
  `room_id` int NULL DEFAULT NULL COMMENT 'ช่องบริการ',
  `date_serv` date NOT NULL COMMENT 'วันที่รับบริการ',
  `time_serv` time NULL DEFAULT NULL,
  `queue_number` varchar(10) CHARACTER SET utf8 COLLATE utf8_general_ci NOT NULL COMMENT 'หมายเลขQ',
  `queue_running` int NULL DEFAULT 0,
  `his_queue` varchar(6) CHARACTER SET utf8 COLLATE utf8_general_ci NULL DEFAULT NULL COMMENT 'หมายเลขQ(Hosxp)',
  `queue_status_id` int NULL DEFAULT NULL COMMENT 'สถานะQ',
  `mark_pending` enum('N','Y') CHARACTER SET utf8 COLLATE utf8_general_ci NULL DEFAULT 'N' COMMENT 'N=Not pending Y=pending',
  `remark` text CHARACTER SET utf8 COLLATE utf8_general_ci NULL COMMENT 'หมายเหตุรับบริการ',
  `date_create` datetime NOT NULL COMMENT 'เวลาสร้างQ',
  `date_update` timestamp NULL DEFAULT current_timestamp ON UPDATE CURRENT_TIMESTAMP COMMENT 'เวลาปรับปรุ่งQ',
  `pending_to_service_point_id` int NULL DEFAULT NULL COMMENT 'แผนกที่ถูกส่งคิวต่อ',
  `is_interview` char(1) CHARACTER SET utf8 COLLATE utf8_general_ci NULL DEFAULT 'N',
  `is_completed` char(1) CHARACTER SET utf8 COLLATE utf8_general_ci NULL DEFAULT 'N',
  `queue_interview` int NULL DEFAULT NULL COMMENT 'ลำดับคิวในการซักประวัติ',
  `is_cancel` enum('Y','N') CHARACTER SET utf8 COLLATE utf8_general_ci NULL DEFAULT 'N',
  PRIMARY KEY (`vn`, `service_point_id`, `queue_number`, `hn`) USING BTREE,
  UNIQUE INDEX `q4u_queue_un`(`queue_id` ASC) USING BTREE,
  INDEX `vn`(`vn` ASC) USING BTREE,
  INDEX `date_serv`(`date_serv` ASC) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 1622229 CHARACTER SET = utf8 COLLATE = utf8_general_ci ROW_FORMAT = DYNAMIC;

SET FOREIGN_KEY_CHECKS = 1;
