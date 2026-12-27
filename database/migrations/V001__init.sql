-- 在空的专用数据库中由建表账号执行一次。应用账号只需该库的读写权限。
-- 故意不使用 DROP 或 IF NOT EXISTS，避免误覆盖其他账本。
CREATE TABLE rent_journal (
  revision BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  account VARCHAR(128) NOT NULL,
  author VARCHAR(80) NOT NULL,
  recorded VARCHAR(128) NOT NULL,
  `change` LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE rent_members (
  id CHAR(36) NOT NULL PRIMARY KEY,
  label VARCHAR(64) NOT NULL,
  nickname VARCHAR(64),
  invited BIGINT NOT NULL,
  invite_hash CHAR(64) UNIQUE,
  expires BIGINT NOT NULL,
  revoked BIGINT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE rent_devices (
  digest CHAR(64) NOT NULL PRIMARY KEY,
  member_id CHAR(36) NOT NULL,
  expires BIGINT NOT NULL,
  FOREIGN KEY (member_id) REFERENCES rent_members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE owner_sessions (
  digest CHAR(64) NOT NULL PRIMARY KEY,
  expires BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- 仅迁移命令可以初始化这一行。启动时核对本机账本标识，写入时用作事务锁。
CREATE TABLE rent_meta (
  id TINYINT NOT NULL PRIMARY KEY CHECK (id = 1),
  schema_version INT NOT NULL,
  book_id CHAR(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
