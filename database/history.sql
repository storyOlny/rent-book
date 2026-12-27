-- 迁移程序在核对目标库后创建。账本业务代码不需要写这张表。
CREATE TABLE schema_migrations (
  version INT UNSIGNED NOT NULL PRIMARY KEY,
  filename VARCHAR(160) NOT NULL,
  checksum CHAR(64) NOT NULL,
  action ENUM('apply','baseline') NOT NULL,
  state ENUM('running','applied','baselined','failed') NOT NULL,
  executed_by VARCHAR(288) NOT NULL,
  started_at DATETIME(6) NOT NULL,
  finished_at DATETIME(6),
  steps JSON NOT NULL,
  error_code VARCHAR(80)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
  COMMENT='rent-book migration history v1';
