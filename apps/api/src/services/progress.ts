import { getDb } from '../db/index.js'
import { sqlNow } from '../lib/time.js'

/**
 * Vi tri xem do cua tung be, tung video — de mo khoa / mo lai app la xem tiep.
 *
 * Luu o server chu khong o trinh duyet: het gio toi nay, mai xem tiep tren TV
 * van dung cho. Mot dong cho moi (be, video), ghi de lien tuc theo heartbeat.
 */

/** Moi xem chung nay giay thi coi nhu chua xem — lan sau cu tu dau. */
const MIN_POSITION_SEC = 10
/** Con lai it hon muc nay (hoac 10% voi video ngan) = da xem gan het. */
const NEAR_END_SEC = 30
/** Lui lai mot chut khi xem tiep de be bat lai mach chuyen. */
const REWIND_SEC = 3
/** Khong video nao dai hon mot ngay — chan so bua tu client. */
const MAX_SEC = 86_400

function toSec(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null
  return Math.min(raw, MAX_SEC)
}

/**
 * Ghi vi tri. Video lay tu `logId` cua CHINH BE NAY chu khong nhan videoId tu
 * client: dong watch_log chi duoc tao sau khi da qua hai tang cua.
 * `position` thieu / hong thi bo qua — client chua biet dang o dau.
 */
export function saveProgress(
  profileId: number,
  logId: number,
  position: unknown,
  duration: unknown,
): void {
  const pos = toSec(position)
  if (pos === null) return
  const db = getDb()
  const log = db
    .prepare<[number, number], { video_id: number }>(
      'SELECT video_id FROM watch_log WHERE id = ? AND profile_id = ?',
    )
    .get(logId, profileId)
  if (!log) return

  const dur = toSec(duration) ?? 0
  const nearEnd = dur > 0 && dur - pos < Math.min(NEAR_END_SEC, dur * 0.1)
  if (pos < MIN_POSITION_SEC || nearEnd) {
    clearProgress(profileId, log.video_id)
    return
  }

  db.prepare(
    `INSERT INTO watch_progress (profile_id, video_id, position_sec, duration_sec, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(profile_id, video_id) DO UPDATE SET
       position_sec = excluded.position_sec,
       duration_sec = excluded.duration_sec,
       updated_at   = excluded.updated_at`,
  ).run(profileId, log.video_id, Math.round(pos), Math.round(dur), sqlNow())
}

/** Xem het video -> lan sau xem tu dau. */
export function clearProgressByLog(profileId: number, logId: number): void {
  getDb()
    .prepare(
      `DELETE FROM watch_progress
        WHERE profile_id = @pid
          AND video_id = (SELECT video_id FROM watch_log WHERE id = @log AND profile_id = @pid)`,
    )
    .run({ pid: profileId, log: logId })
}

function clearProgress(profileId: number, videoId: number): void {
  getDb()
    .prepare('DELETE FROM watch_progress WHERE profile_id = ? AND video_id = ?')
    .run(profileId, videoId)
}

/** Bat dau phat tu giay thu may. 0 = tu dau. */
export function resumeSec(profileId: number, videoId: number): number {
  const row = getDb()
    .prepare<[number, number], { position_sec: number }>(
      'SELECT position_sec FROM watch_progress WHERE profile_id = ? AND video_id = ?',
    )
    .get(profileId, videoId)
  return row ? Math.max(0, row.position_sec - REWIND_SEC) : 0
}
