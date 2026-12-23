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

 Date: 24/07/2026 11:31:18
*/

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------
-- Table structure for kios_pttype_map_cln
-- ----------------------------
DROP TABLE IF EXISTS `kios_pttype_map_cln`;
CREATE TABLE `kios_pttype_map_cln`  (
  `id` int NOT NULL AUTO_INCREMENT,
  `cln` varchar(255) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  `pttype_import` varchar(255) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  `pttype_export` varchar(255) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  `gendercheck` varchar(3) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT '0',
  `desc` varchar(255) CHARACTER SET tis620 COLLATE tis620_thai_ci NULL DEFAULT NULL,
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 171 CHARACTER SET = tis620 COLLATE = tis620_thai_ci ROW_FORMAT = Dynamic;

SET FOREIGN_KEY_CHECKS = 1;
