import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ApiError,
  kidApi,
  type KidConfig,
  type KidVideo,
  type PlaybackInfo,
  type Quota,
  type WatchReport,
} from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { currentMode } from '@/lib/mode'
import { backOr, isKidListing, useNavigate } from '@/lib/router'
import { sfx } from '@/lib/sfx'
import { Controls } from '@/player/Controls'
import {
  INITIAL_STATE,
  LocalPlayer,
  YouTubePlayer,
  type PlayerAdapter,
  type PlayerState,
} from '@/player/PlayerAdapter'
import { IconPlay } from '@/player/icons'
import { focusElement, useAutoFocus } from '@/nav/spatial'
import { EmptyState, Spinner } from '@/ui/Spinner'
import { FocusButton } from '@/ui/Focusable'

const HEARTBEAT_SEC = 15
/** Server chi nhan toi da chung nay giay moi lan bao (MAX_HEARTBEAT_SEC). */
const MAX_REPORT_SEC = 90
/** Mot nhip dem dai hon muc nay = may vua ngu / tab bi treo, khong tinh het. */
const MAX_TICK_SEC = 30
/** Bao "sap het gio" nam giua man hinh bao lau. */
const WARN_SHOW_MS = 8000
/** Het video ma server khong tra loi trong chung nay thi thoi, ve trang chu. */
const END_TIMEOUT_MS = 6000
// Du lau de be kip nhin hang "Video khác" ben duoi; cham / cuon trong do thi
// dem lai tu dau.
const CONTROLS_HIDE_MS = 5000

interface WatchProps {
  videoId: number
  profileId: number
  config: KidConfig
  /** Cho be bam ▶ roi moi phat (man het gio vua TU mo khoa). */
  startPaused: boolean
  onQuotaBlocked: (quota: Quota) => void
}

/** Mot luot xem mot video: tu luc dung player toi luc thao. */
interface WatchSession {
  logId: number | null
  /** Giay dang xem. null = chua phat duoc gi -> dung ghi de vi tri cu. */
  position: number | null
  duration: number
  closed: boolean
}

/** Con bao nhieu giay, theo gioi han SAP HET TRUOC. */
function remainingSec(q: Quota): number | null {
  if (q.dailyRemainingSec === null) return q.sessionRemainingSec
  if (q.sessionRemainingSec === null) return q.dailyRemainingSec
  return Math.min(q.dailyRemainingSec, q.sessionRemainingSec)
}

/** Card dang duoc chon bang remote trong luoi "Video khác" (neu co). */
function focusedUpNext(): HTMLElement | null {
  const el = document.activeElement
  return el instanceof HTMLElement && el.closest('[data-upnext]') ? el : null
}

/**
 * O ke tiep trong luoi "Video khác" theo HANG / COT. `null` = ra ngoai luoi.
 *
 * Tu tinh thay vi de spatial navigation do khoang cach: luoi da cuon thi card
 * hang tren bi khuat phia tren khung, va nut ⏪ nam ngay tren co the GAN hon
 * — bam len tu hang 2 la nhay mat len hang nut.
 */
function gridTarget(card: HTMLElement, key: string): HTMLElement | null {
  const cards = Array.from(card.parentElement?.children ?? []) as HTMLElement[]
  const i = cards.indexOf(card)
  const top = cards[0]?.offsetTop
  const cols = Math.max(1, cards.filter((c) => c.offsetTop === top).length)
  switch (key) {
    case 'ArrowLeft':
      return cards[i - 1] ?? card
    case 'ArrowRight':
      return cards[i + 1] ?? card
    case 'ArrowUp':
      return cards[i - cols] ?? null
    case 'ArrowDown': {
      const below = cards[i + cols]
      if (below) return below
      // Hang cuoi thieu card: xuong card cuoi neu no o hang duoi.
      const last = cards[cards.length - 1]
      if (last && last.offsetTop > card.offsetTop) return last
      return card
    }
  }
  return card
}

export function Watch({
  videoId,
  profileId,
  config,
  startPaused,
  onQuotaBlocked,
}: WatchProps): React.ReactElement {
  const navigate = useNavigate()

  const [info, setInfo] = useState<PlaybackInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [playerState, setPlayerState] = useState<PlayerState>(INITIAL_STATE)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [ended, setEnded] = useState(false)
  const [embedBlocked, setEmbedBlocked] = useState(false)
  const [waiting, setWaiting] = useState(startPaused)
  /** Sap het gio: con may giay. null = chua toi luc bao. */
  const [warnSec, setWarnSec] = useState<number | null>(null)
  const [warnBig, setWarnBig] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const adapterRef = useRef<PlayerAdapter | null>(null)
  const sessionRef = useRef<WatchSession | null>(null)
  /**
   * So giay da phat THAT ma chua bao server. Cong don qua tam dung / tua / mang
   * giat. Truoc day dem bang mot interval 15 giay chay lai tu dau moi lan player
   * ngung mot nhip — be tua lien tuc la khong bao gio bi tru gio.
   */
  const watchedRef = useRef(0)
  /** 0 = chua bao, 1 = da bao "sap het", 2 = da bao "phut cuoi". */
  const warnStageRef = useRef(0)
  const hideTimerRef = useRef<number | null>(null)
  /** So video da tu dong phat lien tiep — de chan autoplay vo han. */
  const autoplayCountRef = useRef(0)

  /** Lay ra so giay nguyen chua bao (phan le de danh lan sau). */
  const takeReport = useCallback((s: WatchSession | null): WatchReport => {
    const seconds = Math.min(Math.floor(watchedRef.current), MAX_REPORT_SEC)
    watchedRef.current -= seconds
    return {
      logId: s?.logId ?? null,
      seconds,
      position: s?.position ?? null,
      duration: s?.duration ?? 0,
    }
  }, [])

  // ─── Hien/an thanh dieu khien ──────────────────────────────────────
  const showControls = useCallback(() => {
    setControlsVisible(true)
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => setControlsVisible(false), CONTROLS_HIDE_MS)
  }, [])

  useEffect(() => {
    showControls()
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    }
  }, [showControls])

  // ─── Tai thong tin phat ────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setEnded(false)
    // Thao player cua video truoc NGAY (va ghi nhan luot xem cua no), khong
    // doi toi khi video moi tai xong.
    setInfo(null)

    kidApi
      .video(videoId, profileId)
      .then((data) => {
        if (cancelled) return
        if (data.blocked) {
          onQuotaBlocked(data.quota)
          return
        }
        setInfo(data)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof ApiError ? err.message : 'Không mở được video')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [videoId, profileId, onQuotaBlocked])

  /**
   * Ve luoi video ma be vua chon (Trang chu hoac Kenh) bang cach LUI lich su,
   * khong day them muc moi — xem backOr. Nut Back cua remote TV cung di duong
   * nay (useBackHandler ben duoi).
   */
  const goHome = useCallback(() => {
    backOr('/home', isKidListing)
  }, [])

  useBackHandler(() => {
    sfx.back()
    goHome()
  })

  /** Be da bam ve trang chu truoc khi server tra loi -> dung lui them buoc nua. */
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // ─── Ket thuc video ────────────────────────────────────────────────
  const handleEnded = useCallback(() => {
    // Thao player NGAY LAP TUC: iframe cua YouTube se hien luoi
    // "video de xuat" ngay sau khi ENDED. Thao truoc la cach duy nhat
    // dam bao tre khong thay cua so ra ngoai whitelist (nguyen tac P4).
    adapterRef.current?.destroy()
    adapterRef.current = null
    setEnded(true)

    const session = sessionRef.current
    if (session) session.closed = true
    const report = takeReport(session)

    // Mat mang / server khong tra loi dung luc nay thi ve trang chu — truoc day
    // be ket mai o man 👋.
    const timeout = new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error('timeout')), END_TIMEOUT_MS)
    })

    Promise.race([kidApi.watchEnd(profileId, report, true), timeout]).then(({ quota }) => {
      if (!mountedRef.current) return
      if (!quota.allowed) {
        // Video nay da xem HET: mo khoa xong thi chon video khac, khong phat
        // lai no tu dau.
        goHome()
        onQuotaBlocked(quota)
        return
      }

      const next = info?.next
      const canAutoplay =
        info?.autoplay === true &&
        next != null &&
        autoplayCountRef.current + 1 < (info.autoplayMax ?? 3)

      if (canAutoplay && next) {
        autoplayCountRef.current += 1
        // THAY tai cho: Back tu video ke tiep ve thang luoi video, khong lui
        // qua tung video da tu phat.
        navigate(`/watch/${next.id}`, { replace: true })
      } else {
        sfx.pop()
        goHome()
      }
    }).catch(() => {
      if (mountedRef.current) goHome()
    })
  }, [info, profileId, navigate, goHome, onQuotaBlocked, takeReport])

  // ─── Khoi tao player ───────────────────────────────────────────────
  useEffect(() => {
    const video = info?.video
    const container = containerRef.current
    if (!video || !container || waiting) return

    const startSec = info?.resumeSec ?? 0
    // Hybrid: file local thi dung <video> (sach quang cao), khong thi stream.
    const adapter: PlayerAdapter = video.localUrl
      ? new LocalPlayer(video.localUrl, startSec)
      : new YouTubePlayer(video.youtubeId, startSec)

    adapterRef.current = adapter
    setPlayerState(INITIAL_STATE)

    const session: WatchSession = { logId: null, position: null, duration: 0, closed: false }
    sessionRef.current = session

    void adapter.mount(container, {
      onState: (s) => {
        // Chi tin vi tri sau khi da phat that: luc dang tai player bao 0, ghi
        // lai la mat cho xem do.
        if (s.time > 0 && (s.playing || session.position !== null)) {
          session.position = s.time
          session.duration = s.duration
        }
        setPlayerState(s)
      },
      onEnded: handleEnded,
      onError: (msg, blocked) => {
        setError(msg)
        if (blocked) {
          setEmbedBlocked(true)
          // Bao ve server de LAN SAU video nay khong hien cho tre nua.
          // Khong co YT_API_KEY thi day la cach duy nhat biet duoc.
          void kidApi.reportEmbedBlocked(profileId, video.id).catch(() => {})
        }
      },
    })

    const reportLeft = (): void => {
      const report = takeReport(session)
      if (report.logId === null && report.seconds === 0) return
      void kidApi.watchEnd(profileId, report, false).catch(() => {})
    }

    void kidApi
      .watchStart(profileId, video.id)
      .then(({ logId, quota }) => {
        session.logId = logId
        // Be da roi video truoc khi server tra loi -> dong luot xem ngay.
        if (session.closed) reportLeft()
        else if (!quota.allowed) onQuotaBlocked(quota)
      })
      .catch(() => {
        // Mat mang: video van chay, heartbeat van tinh gio (khong co nhat ky).
      })

    return () => {
      adapter.destroy()
      adapterRef.current = null
      container.replaceChildren()
      // Ghi nhan thoi gian + vi tri khi roi giua chung (ve trang chu, sang video
      // khac, het gio). Xem HET thi handleEnded da bao roi.
      if (!session.closed) {
        session.closed = true
        reportLeft()
      }
    }
    // `handleEnded` doi khi info doi, nhung ta CHI muon dung player khi doi video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.video?.id, waiting])

  // ─── Heartbeat ─────────────────────────────────────────────────────
  const beat = useCallback(
    (keepalive = false) => {
      const session = sessionRef.current
      if (!session || session.closed) return
      const report = takeReport(session)

      kidApi
        .heartbeat(profileId, report, keepalive)
        .then(({ quota }) => {
          if (session.closed) return
          if (!quota.allowed) {
            adapterRef.current?.pause()
            onQuotaBlocked(quota)
            return
          }

          const left = quota.warning ? remainingSec(quota) : null
          setWarnSec(left)
          // Bao HAI lan thoi (toi moc canh bao, va phut cuoi). Bao moi 15 giay
          // suot 5 phut thi be nghe quen, thanh ra khong con la bao nua.
          const stage = left === null ? 0 : left <= 60 ? 2 : 1
          if (stage > warnStageRef.current) {
            sfx.warn()
            setWarnBig(true)
          }
          warnStageRef.current = stage
        })
        .catch(() => {
          // Mat mang tam thoi — cu de video chay, so giay nay bao bu lan sau.
          watchedRef.current += report.seconds
          retryAtRef.current = performance.now() + HEARTBEAT_SEC * 1000
        })
    },
    [profileId, onQuotaBlocked, takeReport],
  )
  const retryAtRef = useRef(0)

  const playing = playerState.playing && !ended
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const count = (): void => {
      const now = performance.now()
      watchedRef.current += Math.min((now - last) / 1000, MAX_TICK_SEC)
      last = now
    }
    const timer = window.setInterval(() => {
      count()
      if (watchedRef.current >= HEARTBEAT_SEC && last >= retryAtRef.current) beat()
    }, 1000)
    return () => {
      window.clearInterval(timer)
      count()
    }
  }, [playing, beat])

  // Tat man hinh / vuot tat app: bao ngay vi tri dang xem, co the khong con
  // dip nao nua (iPhone khong ban su kien dong trang).
  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden' && sessionRef.current?.position != null) beat(true)
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [beat])

  useEffect(() => {
    if (!warnBig) return
    const timer = window.setTimeout(() => setWarnBig(false), WARN_SHOW_MS)
    return () => window.clearTimeout(timer)
  }, [warnBig])

  // ─── Phim tat: mui tien NGANG la TUA, khong di chuyen focus ────────
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const adapter = adapterRef.current
      if (!adapter) return

      // Dang chon trong luoi "Video khác": mui ten di giua cac video theo
      // hang/cot. Len o hang dau la thoat ra — mui ten lai la tua nhu cu.
      const card = focusedUpNext()
      if (card && e.key.startsWith('Arrow')) {
        e.preventDefault()
        e.stopPropagation()
        showControls()
        const target = gridTarget(card, e.key)
        if (target === null) card.blur()
        else if (target !== card) {
          focusElement(target)
          sfx.tick()
        }
        return
      }

      // TV: mui ten xuong = vao luoi "Video khác" (khong co thi giam am luong
      // nhu cu). Am luong tren TV da co nut rieng cua remote.
      if (e.key === 'ArrowDown' && currentMode() === 'tv') {
        const first = document.querySelector<HTMLElement>('[data-upnext] [data-focusable]')
        if (first) {
          e.preventDefault()
          e.stopPropagation()
          showControls()
          focusElement(first)
          return
        }
      }

      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault()
          e.stopPropagation()
          adapter.seekBy(-10)
          showControls()
          break
        case 'ArrowRight':
          e.preventDefault()
          e.stopPropagation()
          adapter.seekBy(10)
          showControls()
          break
        case 'ArrowUp':
          e.preventDefault()
          e.stopPropagation()
          adapter.setVolume(Math.min(1, adapter.getState().volume + 0.1))
          showControls()
          break
        case 'ArrowDown':
          e.preventDefault()
          e.stopPropagation()
          adapter.setVolume(Math.max(0, adapter.getState().volume - 0.1))
          showControls()
          break
        case ' ':
        case 'k':
          e.preventDefault()
          adapter.toggle()
          showControls()
          break
      }
    }
    // capture: chay TRUOC spatial navigation o cap window.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [showControls])

  // ─── Render ────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="grid h-full place-items-center" style={{ background: '#000' }}>
        <Spinner label="Đang mở video…" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="grid h-full place-items-center" style={{ background: '#000' }}>
        <EmptyState
          emoji={embedBlocked ? '🙈' : '😕'}
          title={embedBlocked ? 'Video này không mở được ở đây' : 'Không xem được video này'}
          hint={
            embedBlocked
              ? 'Kênh này không cho xem ngoài YouTube. Bố mẹ sẽ lo nhé — video này sẽ không hiện nữa.'
              : error
          }
        >
          <FocusButton className="kbtn kbtn-primary mt-3" onClick={goHome} sound="back">
            🏠 Về trang chủ
          </FocusButton>
        </EmptyState>
      </div>
    )
  }

  if (!info?.video) {
    return (
      <div className="grid h-full place-items-center" style={{ background: '#000' }}>
        <EmptyState emoji="🤔" title="Không tìm thấy video">
          <FocusButton className="kbtn kbtn-primary mt-3" onClick={goHome} sound="back">
            🏠 Về trang chủ
          </FocusButton>
        </EmptyState>
      </div>
    )
  }

  if (waiting) {
    return <ReadyToResume video={info.video} onStart={() => setWaiting(false)} onHome={goHome} />
  }

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: '#000' }}>
      {/* Khung chua player (iframe hoac <video>) */}
      <div ref={containerRef} className="kplayer-video absolute inset-0" />

      {/*
        OVERLAY CHAN 100% POINTER EVENT (nguyen tac P4).

        Co y KHONG "chua lo" cho vung an toan cua iframe: YouTube co the doi
        layout bat ky luc nao, va mot lo hong o day la tre bam vao tieu de
        roi sang youtube.com. Chan sach, roi tu ve thanh dieu khien rieng.

        Tap vao overlay = bat/tat thanh dieu khien.
      */}
      <button
        type="button"
        className="absolute inset-0 z-10 cursor-default"
        style={{ background: 'transparent', border: 'none' }}
        aria-label="Bấm để hiện hoặc ẩn thanh điều khiển"
        onClick={() => {
          if (controlsVisible) setControlsVisible(false)
          else showControls()
        }}
        onDoubleClick={(e) => e.preventDefault()}
        onContextMenu={(e) => e.preventDefault()}
        // May tinh: lan chuot tren video la hien thanh dieu khien + luoi
        // "Video khác" (lan tiep tren luoi thi cuon luoi).
        onWheel={showControls}
      />

      {/* Dang tai / dang buffer */}
      {(!playerState.ready || playerState.buffering) && !ended ? (
        <div className="kplayer-video pointer-events-none absolute inset-0 z-[15] grid place-items-center">
          <div
            className="anim-spin rounded-full"
            style={{
              width: 64,
              height: 64,
              border: '7px solid rgba(255,255,255,0.22)',
              borderTopColor: 'var(--focus)',
            }}
          />
        </div>
      ) : null}

      {warnSec !== null && !ended && (warnBig || controlsVisible) ? (
        <TimeWarning sec={warnSec} big={warnBig} />
      ) : null}

      {/* Sau khi player bi thao khi ENDED: che man hinh den, tranh nhay giat
          truoc khi dieu huong di. */}
      {ended ? (
        <div
          className="absolute inset-0 z-[18] grid place-items-center"
          style={{ background: '#000' }}
        >
          <div style={{ fontSize: 56 }} className="anim-wave" aria-hidden="true">
            👋
          </div>
        </div>
      ) : null}

      {!ended ? (
        <Controls
          state={playerState}
          visible={controlsVisible}
          title={info.video.title}
          hasNext={info.next !== null}
          onHome={goHome}
          onToggle={() => {
            adapterRef.current?.toggle()
            showControls()
          }}
          onSeekBy={(d) => {
            adapterRef.current?.seekBy(d)
            showControls()
          }}
          onSeekTo={(s) => {
            adapterRef.current?.seek(s)
            showControls()
          }}
          onVolume={(v) => {
            adapterRef.current?.setVolume(v)
            adapterRef.current?.setMuted(v === 0)
            showControls()
          }}
          onNext={() => {
            if (info.next) navigate(`/watch/${info.next.id}`, { replace: true })
          }}
          related={info.related ?? []}
          showDuration={config.showDuration}
          showDownloadBadge={config.showDownloadBadge}
          // THAY tai cho nhu nut ⏭: Back ve thang luoi video.
          onPick={(v: KidVideo) => navigate(`/watch/${v.id}`, { replace: true })}
          onActivity={showControls}
        />
      ) : null}
    </div>
  )
}

/**
 * Man cho sau khi TU mo khoa: dung video dang xem do, be bam ▶ la chay tiep.
 * Cu bam nay cung la thu trinh duyet doi truoc khi cho phat co tieng.
 */
function ReadyToResume({
  video,
  onStart,
  onHome,
}: {
  video: KidVideo
  onStart: () => void
  onHome: () => void
}): React.ReactElement {
  useAutoFocus(true)
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-6 text-center"
      style={{ background: '#000', padding: 'var(--safe-pad)' }}
    >
      <FocusButton
        className="kresume"
        onClick={onStart}
        aria-label={`Xem tiếp: ${video.title}`}
      >
        {video.thumbnail ? <img src={video.thumbnail} alt="" /> : null}
        <span className="kresume-play" aria-hidden="true">
          <IconPlay />
        </span>
      </FocusButton>
      <h1 className="text-3xl font-extrabold">Xem tiếp nhé!</h1>
      <FocusButton className="kbtn kbtn-ghost" onClick={onHome} sound="back">
        🏠 Về trang chủ
      </FocusButton>
    </div>
  )
}

/** "Còn 5 phút nữa" — to luc vua toi moc, sau do thu nho, chi hien cung nut dieu khien. */
function TimeWarning({ sec, big }: { sec: number; big: boolean }): React.ReactElement {
  const min = Math.max(1, Math.ceil(sec / 60))
  return (
    <div className={big ? 'kwarn kwarn-big' : 'kwarn'} role="status">
      <span className={big ? 'anim-wave' : undefined} aria-hidden="true">
        {big ? '🧸' : '⏳'}
      </span>
      <span>{big ? `Còn ${min} phút nữa là nghỉ nhé!` : `Còn ${min} phút`}</span>
    </div>
  )
}
