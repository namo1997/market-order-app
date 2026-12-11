-- SOLAO table booking (MySQL 8). Applied by `npm run migrate` (idempotent).
-- Times are Asia/Bangkok wall clock: `date` + `time` (HH:MM). Instants are ISO-8601 UTC strings.

CREATE TABLE IF NOT EXISTS tb_branches (
  code VARCHAR(8) NOT NULL PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  full_name VARCHAR(120) NOT NULL DEFAULT '',
  phone VARCHAR(20) NOT NULL DEFAULT '',
  image VARCHAR(20) NOT NULL DEFAULT '',
  pos_zones JSON NOT NULL,
  table_groups JSON NOT NULL,
  settings JSON NOT NULL,
  info JSON NULL,
  staff_pin_hash VARCHAR(200) NOT NULL DEFAULT '',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tb_slots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  branch_code VARCHAR(8) NOT NULL,
  time CHAR(5) NOT NULL,
  capacity INT NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  days VARCHAR(20) NULL, -- weekdays the round runs, "0,5,6" (0 = Sunday), NULL = every day
  UNIQUE KEY uq_slot (branch_code, time),
  CONSTRAINT fk_slot_branch FOREIGN KEY (branch_code) REFERENCES tb_branches(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tb_closures (
  branch_code VARCHAR(8) NOT NULL,
  date DATE NOT NULL,
  note VARCHAR(120) NOT NULL DEFAULT '',
  PRIMARY KEY (branch_code, date),
  CONSTRAINT fk_closure_branch FOREIGN KEY (branch_code) REFERENCES tb_branches(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One date's own rounds: capacity 0 closes a weekly round that day, a time that is not a
-- weekly round adds a round for that day only.
CREATE TABLE IF NOT EXISTS tb_day_rounds (
  branch_code VARCHAR(8) NOT NULL,
  date DATE NOT NULL,
  time CHAR(5) NOT NULL,
  capacity INT NOT NULL,
  PRIMARY KEY (branch_code, date, time),
  CONSTRAINT fk_dayround_branch FOREIGN KEY (branch_code) REFERENCES tb_branches(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tb_bookings (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(16) NOT NULL,
  branch_code VARCHAR(8) NOT NULL,
  date DATE NOT NULL,
  time CHAR(5) NOT NULL,
  party INT NOT NULL,
  name VARCHAR(60) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  source ENUM('link','phone') NOT NULL,
  status ENUM('booked','arrived','no_show','cancelled') NOT NULL DEFAULT 'booked',
  table_no VARCHAR(10) NOT NULL DEFAULT '',
  arrived_via ENUM('','staff','pos','auto') NOT NULL DEFAULT '',
  arrived_at VARCHAR(32) NOT NULL DEFAULT '',
  pos_opened_at VARCHAR(32) NOT NULL DEFAULT '',
  cancel_token VARCHAR(40) NOT NULL DEFAULT '',
  created_by VARCHAR(30) NOT NULL DEFAULT '',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  UNIQUE KEY uq_booking_code (code),
  KEY idx_branch_date (branch_code, date),
  CONSTRAINT fk_booking_branch FOREIGN KEY (branch_code) REFERENCES tb_branches(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pictures the owner uploads on the settings page (hero, ticket, logo, venue photos).
-- Ids are never reused, so /media/<id> can be cached forever.
CREATE TABLE IF NOT EXISTS tb_media (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  branch_code VARCHAR(8) NOT NULL,
  mime VARCHAR(40) NOT NULL,
  bytes INT NOT NULL,
  data MEDIUMBLOB NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_media_branch (branch_code),
  CONSTRAINT fk_media_branch FOREIGN KEY (branch_code) REFERENCES tb_branches(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tb_app_settings (
  k VARCHAR(40) NOT NULL PRIMARY KEY,
  v TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
