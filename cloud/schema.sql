-- 财务工作台 · B 档多用户账本（Cloudflare D1 / SQLite 语法）
-- 应用：bash tools/deploy-cloud.sh（wrangler d1 execute --file schema.sql）
--
-- 设计要点：
--   · records 一行一张单据，带 version 做乐观锁；updated_seq 是「本账本的变更序」
--     （不是全局审计号），前端按它增量拉取。
--   · audit 只追加（append-only）：Worker 里只有 INSERT，没有 UPDATE / DELETE 的代码路径。
--   · 老的单机云备份（backups 表，端到端加密）原样保留，老客户端不受影响。

CREATE TABLE IF NOT EXISTS users (
  uid       TEXT PRIMARY KEY,
  email     TEXT NOT NULL UNIQUE,
  name      TEXT NOT NULL DEFAULT '',
  pwd_hash  TEXT NOT NULL,          -- PBKDF2-SHA256，hex
  salt      TEXT NOT NULL,          -- 随机 16 字节，hex
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  k          TEXT PRIMARY KEY,      -- sha256(token) 的 hex，明文 token 只在客户端
  uid        TEXT NOT NULL,
  created_at TEXT NOT NULL,
  exp        INTEGER NOT NULL       -- Unix 秒
);
CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions(uid);

CREATE TABLE IF NOT EXISTS books (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  owner_uid  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  seq_head   INTEGER NOT NULL DEFAULT 0   -- 本账本已发出的最大变更序
);

CREATE TABLE IF NOT EXISTS members (
  book_id  TEXT NOT NULL,
  uid      TEXT NOT NULL,
  role     TEXT NOT NULL,           -- owner / accountant / cashier / viewer
  added_at TEXT NOT NULL,
  PRIMARY KEY (book_id, uid)
);
CREATE INDEX IF NOT EXISTS idx_members_uid ON members(uid);

CREATE TABLE IF NOT EXISTS records (
  book_id     TEXT NOT NULL,
  mod         TEXT NOT NULL,
  id          TEXT NOT NULL,
  data        TEXT NOT NULL,        -- 单据 JSON（与单机 localStorage 里的形状一致）
  version     INTEGER NOT NULL,     -- 每次改 +1；提交要带它，不匹配 → 409
  deleted     INTEGER NOT NULL DEFAULT 0,
  updated_seq INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL,
  PRIMARY KEY (book_id, mod, id)
);
CREATE INDEX IF NOT EXISTS idx_records_delta ON records(book_id, updated_seq);

CREATE TABLE IF NOT EXISTS audit (
  seq     INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL,
  uid     TEXT NOT NULL,
  action  TEXT NOT NULL,            -- create / update / delete / book.create / member.add ...
  mod     TEXT,
  rec_id  TEXT,
  before  TEXT,                     -- 改前快照（JSON），update / delete 才有
  after   TEXT,                     -- 改后快照
  ip      TEXT,
  ua      TEXT,
  at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_book_at ON audit(book_id, at);
CREATE INDEX IF NOT EXISTS idx_audit_book_seq ON audit(book_id, seq);

-- 手动 / 每日快照（R2 未开通时先落 D1，单条上限 1.9 MB，超了就让你导出成文件）
CREATE TABLE IF NOT EXISTS snapshots (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL,
  at      TEXT NOT NULL,
  bytes   INTEGER NOT NULL,
  data    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_book ON snapshots(book_id, at);

-- 老接口：单机云备份（端到端加密密文），保持原样
CREATE TABLE IF NOT EXISTS backups (
  k          TEXT PRIMARY KEY,
  blob       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

-- v244：登录 / 注册限速计数（滑动窗口）。按 key = 维度 + 标识 计数，窗口过期自动清零。
CREATE TABLE IF NOT EXISTS ratelimit (
  k        TEXT PRIMARY KEY,
  n        INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);

-- v245：注册 / 找回密码用的「邮箱验证码」。
--   · 只存 sha256(email + ':' + code)，不存明文 —— 万一库被拖走，也拿不到能直接用的验证码。
--   · exp 是 Unix 秒，过期即作废；used=1 表示已用过（一次性）。
--   · purpose 区分用途：signup（注册） / reset（找回密码），两边互不通用。
CREATE TABLE IF NOT EXISTS email_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  purpose    TEXT NOT NULL,          -- signup / reset
  email      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  exp        INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  tries      INTEGER NOT NULL DEFAULT 0,   -- 猜错次数，超过就作废（防暴力猜 6 位数）
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_codes ON email_codes(purpose, email, exp);

-- v250：每本账的「角色能力模板」可自定义。
--   默认走 worker.mjs 里那份 ROLES 常量；这里只存「 owner 改过的」那几个角色。
--   customized=1 才生效，customized=0 或这行不存在 → 回退默认。
--   为什么单独存：出纳该看哪些模块、能不能看审计，是「这本账怎么管」的事，
--   不是全局常量 —— 甲账的出纳只能动资金，乙账的出纳可以看预算，不该用同一份常量。
--   owner 位不能在这里设为 1：所有权只有「转让」一条路（见 members/:uid/transfer）。
CREATE TABLE IF NOT EXISTS book_roles (
  book_id    TEXT NOT NULL,
  role       TEXT NOT NULL,
  customized INTEGER NOT NULL DEFAULT 0,
  read       INTEGER NOT NULL DEFAULT 0,
  write      INTEGER NOT NULL DEFAULT 0,
  mods       TEXT NOT NULL DEFAULT '*',   -- JSON 数组 或 '*'；仅 customized=1 时生效
  audit      INTEGER NOT NULL DEFAULT 0,
  admin      INTEGER NOT NULL DEFAULT 0,
  owner      INTEGER NOT NULL DEFAULT 0,   -- 恒为 0：所有权不由这里给
  readMods   TEXT NOT NULL DEFAULT '*',   -- JSON 数组 或 '*'；仅 customized=1 时生效
  PRIMARY KEY (book_id, role)
);
CREATE INDEX IF NOT EXISTS idx_book_roles_book ON book_roles(book_id);
