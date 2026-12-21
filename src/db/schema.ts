/**
 * Offline-first Relational Database Schema (Room / SQLite DDL Specification)
 * Enforces strict Gold vs. Silver segregation via CHECK constraints & composite
 * indexes, foreign key integrity, 3-decimal milligram precision, INR die-cutting
 * charges, and unified Machining & Enamel Issue/Receive shop ledgers.
 */

export const SCHEMA_VERSION = 6;

export const RELATIONAL_SQL_SCHEMA = `-- KaratLedger Offline-First Relational Database Schema (SQLite / Room v6)
PRAGMA foreign_keys = ON;

CREATE TABLE company_profile (
  id                TEXT PRIMARY KEY CHECK (id = 'default'),
  company_name      TEXT NOT NULL,
  business_address  TEXT NOT NULL,
  mobile_number     TEXT NOT NULL,
  email_address     TEXT NOT NULL,
  security_mode     TEXT NOT NULL CHECK (security_mode IN ('PIN', 'FINGERPRINT', 'FACE')),
  pin_code          TEXT NOT NULL,
  onboarding_step   TEXT NOT NULL CHECK (onboarding_step IN ('OTP', 'PROFILE', 'SETTINGS', 'COMPLETE')),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE master_items (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  created_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_master_items_name_ci ON master_items (LOWER(name));

CREATE TABLE master_caratages (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  metal_type        TEXT NOT NULL CHECK (metal_type IN ('GOLD', 'SILVER')),
  purity_percent    REAL NOT NULL CHECK (purity_percent > 0 AND purity_percent <= 100),
  created_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_master_caratages_metal_name ON master_caratages (metal_type, LOWER(name));

CREATE TABLE goldsmiths (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  mobile_number     TEXT NOT NULL,
  address           TEXT NOT NULL,
  photo_data_url    TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX idx_goldsmiths_name ON goldsmiths (LOWER(name));

CREATE TABLE goldsmith_transactions (
  transaction_id    TEXT PRIMARY KEY, -- GS-YYYYMMDD-HHMMSS
  goldsmith_id      TEXT NOT NULL REFERENCES goldsmiths(id) ON DELETE RESTRICT,
  transaction_type  TEXT NOT NULL CHECK (transaction_type IN ('DEBIT', 'CREDIT')),
  metal_type        TEXT NOT NULL CHECK (metal_type IN ('GOLD', 'SILVER')),
  item_name         TEXT NOT NULL,
  ornament_name     TEXT NOT NULL DEFAULT '', -- Purpose / Ornament Name on DEBIT issues (tracked as Dashboard WIP)
  work_status       TEXT CHECK (work_status IS NULL OR work_status IN ('WIP', 'FINISHED')),
  weight            NUMERIC(12,3) NOT NULL CHECK (weight > 0),
  wastage_weight    NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (
                      (transaction_type = 'CREDIT' AND wastage_weight >= 0)
                      OR (transaction_type = 'DEBIT' AND wastage_weight = 0)
                    ), -- Allowed karigar salary wastage maintained separately
  carat             TEXT NOT NULL,
  notes             TEXT NOT NULL DEFAULT '',
  transaction_date  TEXT NOT NULL,
  created_at        TEXT NOT NULL
);
CREATE INDEX idx_gs_tx_segregated_ledger
  ON goldsmith_transactions (goldsmith_id, metal_type, transaction_date, created_at);
CREATE INDEX idx_gs_tx_wip
  ON goldsmith_transactions (metal_type, transaction_type, work_status);

CREATE TABLE die_cutters (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  mobile_number     TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_die_cutters_name_ci ON die_cutters (LOWER(name));

CREATE TABLE die_cutting_records (
  transaction_id        TEXT PRIMARY KEY, -- DIE-YYYYMMDD-HHMMSS (single ID kept from Issue through Receive)
  status                TEXT NOT NULL CHECK (status IN ('PENDING', 'COMPLETED')),
  die_cutter_id         TEXT REFERENCES die_cutters(id) ON DELETE RESTRICT,
  vendor_name           TEXT NOT NULL,
  metal_type            TEXT NOT NULL CHECK (metal_type IN ('GOLD', 'SILVER')),
  item_name             TEXT NOT NULL,
  metal_issued          NUMERIC(12,3) NOT NULL CHECK (metal_issued > 0),
  metal_received        NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (
                          (status = 'PENDING' AND metal_received = 0)
                          OR (status = 'COMPLETED' AND metal_received > 0)
                        ),
  weight_difference     NUMERIC(12,3) NOT NULL, -- metal_issued - metal_received
  amount_rupees         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (
                          (status = 'COMPLETED' AND amount_rupees >= 0)
                          OR (status = 'PENDING' AND amount_rupees = 0)
                        ), -- Work charges in INR recorded on Receive
  notes                 TEXT NOT NULL DEFAULT '',
  receive_notes         TEXT NOT NULL DEFAULT '',
  record_date           TEXT NOT NULL, -- Issued date (YYYY-MM-DD)
  created_at            TEXT NOT NULL, -- Issued ISO timestamp
  received_date         TEXT,          -- Auto-stamped YYYY-MM-DD on Receive
  received_at           TEXT,          -- Auto-stamped ISO date-time on Receive
  CHECK (
    (status = 'PENDING' AND received_at IS NULL)
    OR (status = 'COMPLETED' AND received_at IS NOT NULL)
  )
);
CREATE INDEX idx_die_cutting_metal_date ON die_cutting_records (metal_type, record_date);
CREATE INDEX idx_die_cutting_status ON die_cutting_records (metal_type, status);

CREATE TABLE machining_shops (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  created_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_machining_shops_name_ci ON machining_shops (LOWER(name));

CREATE TABLE machining_records (
  transaction_id        TEXT PRIMARY KEY, -- MCH-YYYYMMDD-HHMMSS (single ID kept from Issue through Receive)
  status                TEXT NOT NULL CHECK (status IN ('PENDING', 'COMPLETED')),
  shop_id               TEXT REFERENCES machining_shops(id) ON DELETE RESTRICT,
  shop_name             TEXT NOT NULL,
  metal_type            TEXT NOT NULL CHECK (metal_type IN ('GOLD', 'SILVER')),
  item_name             TEXT NOT NULL,
  carat                 TEXT NOT NULL,
  weight_issued         NUMERIC(12,3) NOT NULL CHECK (weight_issued > 0),
  enamel_weight         NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (
                          (status = 'COMPLETED' AND enamel_weight >= 0)
                          OR (status = 'PENDING' AND enamel_weight = 0)
                        ),
  total_weight_received NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (
                          (status = 'COMPLETED' AND total_weight_received > 0 AND total_weight_received >= enamel_weight)
                          OR (status = 'PENDING' AND total_weight_received = 0)
                        ),
  wastage_weight        NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (
                          (status = 'COMPLETED' AND wastage_weight >= 0)
                          OR (status = 'PENDING' AND wastage_weight = 0)
                        ),
  dust_weight           NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (
                          (status = 'COMPLETED' AND dust_weight >= 0)
                          OR (status = 'PENDING' AND dust_weight = 0)
                        ),
  notes                 TEXT NOT NULL DEFAULT '',
  receive_notes         TEXT NOT NULL DEFAULT '',
  record_date           TEXT NOT NULL, -- Issued date (YYYY-MM-DD)
  created_at            TEXT NOT NULL, -- Issued ISO timestamp
  received_date         TEXT,          -- Auto-stamped YYYY-MM-DD on Receive
  received_at           TEXT,          -- Auto-stamped ISO date-time on Receive
  CHECK (
    (status = 'PENDING' AND received_at IS NULL)
    OR (status = 'COMPLETED' AND received_at IS NOT NULL)
  )
);
CREATE INDEX idx_machining_metal_date ON machining_records (metal_type, record_date);
CREATE INDEX idx_machining_shop_metal ON machining_records (shop_name, metal_type, status);
`;
