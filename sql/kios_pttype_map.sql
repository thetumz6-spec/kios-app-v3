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

 Date: 24/07/2026 11:30:43
*/

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------
-- Table structure for kios_pttype_map
-- ----------------------------
DROP TABLE IF EXISTS `kios_pttype_map`;
CREATE TABLE `kios_pttype_map`  (
  `inscl` varchar(10) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  `name` varchar(255) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  `maininscl` varchar(10) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  `local_inscl` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL COMMENT 'สิทธิ์การรักษา รพ.',
  `ampur_inscl` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL COMMENT 'สิทธิ์การรักษา ต่างอำเภอ',
  `changwat_inscl` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL COMMENT 'สิทธิ์การรักษา ต่างจังหวัด',
  `wr_inscl` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL COMMENT 'สิทธิ์การรักษา รพ.วาริน',
  `ss_inscl` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL COMMENT 'สิทธิ์การรักษา รพ.สรรพสิทธิ์',
  `dd_inscl` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL COMMENT 'สิทธิ์การรักษา รพ.เดช'
) ENGINE = InnoDB CHARACTER SET = tis620 COLLATE = tis620_thai_ci ROW_FORMAT = DYNAMIC;

SET FOREIGN_KEY_CHECKS = 1;
