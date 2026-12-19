import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { env } from './config.js';
mkdirSync(dirname(env.dbPath), { recursive: true });
export const db = new Database(env.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.exec(`
CREATE TABLE IF NOT EXISTS runs (
 id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id TEXT NOT NULL, section TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, image_url TEXT NOT NULL, content_json TEXT NOT NULL,
 pinterest_status TEXT NOT NULL DEFAULT 'pending', pinterest_post_id TEXT,
 facebook_status TEXT NOT NULL DEFAULT 'pending', facebook_post_id TEXT,
 instagram_status TEXT NOT NULL DEFAULT 'pending', instagram_post_id TEXT,
 error TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_section_listing ON runs(section, listing_id, id);
CREATE TABLE IF NOT EXISTS image_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id TEXT NOT NULL, image_url TEXT NOT NULL, used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(listing_id,image_url));
CREATE TABLE IF NOT EXISTS app_lock (name TEXT PRIMARY KEY, locked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pinterest_listing_posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 listing_id TEXT NOT NULL,
 section TEXT NOT NULL,
 status TEXT NOT NULL,
 pinterest_pin_id TEXT,
 image_urls_json TEXT NOT NULL,
 content_json TEXT NOT NULL,
 error TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pinterest_posts_section_listing ON pinterest_listing_posts(section, listing_id, status);

`);
export type RunRow = { id:number; listing_id:string; section:string; image_url:string; content_json:string; pinterest_status:string; facebook_status:string; instagram_status:string; };
export function acquireRunLock(): boolean {
 const now = Math.floor(Date.now()/1000); db.prepare("DELETE FROM app_lock WHERE name='scheduler' AND locked_at < ?").run(now - 3600);
 try { db.prepare("INSERT INTO app_lock(name,locked_at) VALUES('scheduler',?)").run(now); return true; } catch { return false; }
}
export function releaseRunLock(){ db.prepare("DELETE FROM app_lock WHERE name='scheduler'").run(); }
export function findIncompleteRun(section:string, ids:string[], includeMeta=true): RunRow | undefined {
 if (!ids.length) return undefined;
 const q = ids.map(()=>'?').join(',');
 const incomplete = includeMeta
  ? `(pinterest_status!='posted' OR facebook_status!='posted' OR instagram_status!='posted')`
  : `pinterest_status!='posted'`;
 return db.prepare(`SELECT * FROM runs WHERE lower(section)=lower(?) AND listing_id IN (${q}) AND ${incomplete} ORDER BY id ASC LIMIT 1`).get(section,...ids) as RunRow | undefined;
}
