import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Channels, Home } from '@/kid/Home'
import { KidShell, type KidTab } from '@/kid/KidShell'
import { discoverMemory, rememberOpened } from '@/kid/listMemory'
import { ProfilePick } from '@/kid/ProfilePick'
import { TimeUp } from '@/kid/TimeUp'
import { Watch } from '@/kid/Watch'
import { adminApi, type KidConfig, type KidProfile, type KidVideo, kidApi, type Quota } from '@/lib/api'
import { initMode } from '@/lib/mode'
import { useBackHandler, useBackKeys } from '@/lib/back'
import { backOr, isKidListing, matchPath, useNavigate, usePath } from '@/lib/router'
import { setSfxEnabled, sfx } from '@/lib/sfx'
import { hideSplash } from '@/lib/splash'
import { getStoredProfileId, setStoredProfileId } from '@/lib/store'
import { useAutoFullscreen } from '@/lib/tv'
import { useSpatialNavigation } from '@/nav/spatial'
import { warmYouTubeApi } from '@/player/PlayerAdapter'
import { PinDialog } from '@/ui/ParentGate'
import { EmptyState, Spinner } from '@/ui/Spinner'

/**
 * Trang bo me tach thanh goi JS rieng (~1/3 dung luong app): may cua be khong
 * phai tai no moi lan mo.
 *
 * Tai hong thi hien nut tai lai trang thay vi de ca app trang bong — hay gap
 * nhat la app dang mo san trong khi server vua cap nhat: file cu khong con.
 */
const AdminApp = lazy(() =>
  import('@/admin/AdminApp')
    .then((m) => ({ default: m.AdminApp }))
    .catch(() => ({ default: AdminLoadFailed })),
)

function AdminLoadFailed(_props: { onExit: () => void }): React.ReactElement {
  return (
    <div className="grid h-full place-items-center">
      <EmptyState
        emoji="🔌"
        title="Chưa mở được trang bố mẹ"
        hint="Mất kết nối, hoặc app vừa được cập nhật. Tải lại trang là được."
      >
        <button
          type="button"
          data-focusable
          className="kbtn kbtn-primary mt-3"
          onClick={() => window.location.reload()}
        >
          🔄 Tải lại
        </button>
      </EmptyState>
    </div>
  )
}

const DEFAULT_CONFIG: KidConfig = {
  uiModeOverride: 'auto',
  sfxEnabled: true,
  showDuration: true,
  showDownloadBadge: true,
  warnBeforeMin: 5,
}

export function App(): React.ReactElement {
  const path = usePath()
  const navigate = useNavigate()

  const [config, setConfig] = useState<KidConfig | null>(null)
  const [profile, setProfile] = useState<KidProfile | null>(null)
  const [quota, setQuota] = useState<Quota | null>(null)
  const [blocked, setBlocked] = useState<Quota | null>(null)
  const [showPin, setShowPin] = useState(false)
  const [isParent, setIsParent] = useState(false)
  const [booting, setBooting] = useState(true)
  /** Trang xem video vua TU mo khoa: cho be bam ▶, khong tu phat. */
  const [holdPath, setHoldPath] = useState<string | null>(null)

  // ─── Khoi dong: cau hinh + phien admin + be da chon ────────────────
  useEffect(() => {
    let cancelled = false

    async function boot(): Promise<void> {
      const storedId = getStoredProfileId()
      // Goi SONG SONG: ba cau nay khong phu thuoc nhau, cho lan luot la mo app
      // cham gap ba tren mang yeu. Cau nao loi thi dung mac dinh —
      // ProfilePick se bao loi ket noi.
      const [cfg, me, list] = await Promise.all([
        kidApi.config().catch(() => DEFAULT_CONFIG),
        // Bo me co the da dang nhap tu truoc (cookie con hieu luc).
        adminApi.me().catch(() => null),
        // Nho be da chon lan truoc de khong phai chon lai moi lan mo.
        storedId === null ? null : kidApi.profiles().catch(() => null),
      ])
      if (cancelled) return

      setConfig(cfg)
      initMode(cfg.uiModeOverride)
      setSfxEnabled(cfg.sfxEnabled)
      if (me) setIsParent(me.authenticated)
      setProfile(list?.profiles.find((p) => p.id === storedId) ?? null)
      setBooting(false)
    }

    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  // Ngoi sao chay not phan con lai roi man khoi dong mo dan. No con chay
  // them mot chut nen Trang chu kip tai danh sach video o ben duoi.
  useEffect(() => {
    if (!booting) hideSplash()
  }, [booting])

  // Nhuong cho luoi video va anh bia tai xong truoc da.
  const kidReady = !booting && profile !== null
  useEffect(() => {
    if (!kidReady) return
    const timer = window.setTimeout(warmYouTubeApi, 2000)
    return () => window.clearTimeout(timer)
  }, [kidReady])

  // Roi trang do roi thi lan sau mo lai video la phat binh thuong.
  useEffect(() => {
    if (holdPath !== null && path !== holdPath) setHoldPath(null)
  }, [path, holdPath])

  // ─── Dieu huong bang D-pad + nut Back (toan cuc, MOT lan duy nhat) ──
  useSpatialNavigation()
  useBackKeys()

  // Giao dien cua be tren tablet chua cai app: an thanh dia chi moi khi cham.
  // Trang bo me thi khong — bo me can thanh dia chi (vd mo link HTTPS).
  useAutoFullscreen(!path.startsWith('/admin'))

  // Tang duoi cung cua nut Back. Trang xem video va cac hop thoai dang ky
  // tang rieng nam tren — toi duoc day la khong ai trong so do dang mo.
  useBackHandler(() => {
    // Trang bo me / trang xem video (dang bi man "het gio" che) -> ve luoi
    // video cua be. Trang Kenh -> ve Trang chu.
    if (path.startsWith('/admin') || path.startsWith('/watch/')) {
      sfx.back()
      backOr('/home', isKidListing)
    } else if (path === '/channels') {
      sfx.back()
      backOr('/home')
    }
    // Trang chu / chon be: trang dau, khong con cho nao de lui.
  })

  const handleQuotaBlocked = useCallback((q: Quota) => {
    setBlocked(q)
    setQuota(q)
  }, [])

  /**
   * PHAI boc useCallback. Truyen inline arrow function xuong Home lam
   * identity doi moi render -> useEffect cua Home chay lai -> vong lap
   * vo han goi /api/kid/home. (Home cung tu bao ve bang ref, nhung
   * giu on dinh o day la dung dan hon.)
   */
  const handleQuota = useCallback((q: Quota) => {
    setQuota(q)
    if (!q.allowed) setBlocked(q)
  }, [])

  /**
   * Mo khoa. GIU NGUYEN trang dang o duoi man het gio: dang xem do thi xem tiep
   * dung video do (vi tri do server nho — `resumeSec`), dang chon thi ve luoi.
   */
  const handleRecheck = useCallback(
    (q: Quota, autoStart: boolean) => {
      setBlocked(null)
      setQuota(q)
      if (path.startsWith('/watch/')) setHoldPath(autoStart ? null : path)
      else if (!isKidListing(path)) navigate('/home', { replace: true })
    },
    [navigate, path],
  )

  const pickProfile = useCallback(
    (p: KidProfile) => {
      setProfile(p)
      setStoredProfileId(p.id)
      setBlocked(null)
      navigate('/home')
    },
    [navigate],
  )

  const switchProfile = useCallback(() => {
    if (profile) void kidApi.closeSession(profile.id).catch(() => {})
    setProfile(null)
    setStoredProfileId(null)
    setQuota(null)
    setBlocked(null)
    navigate('/')
  }, [profile, navigate])

  if (booting || !config) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner label="Đang mở…" />
      </div>
    )
  }

  // ─── Trang quan tri ────────────────────────────────────────────────
  if (isParent && path.startsWith('/admin')) {
    return (
      <Suspense
        fallback={
          <div className="grid h-full place-items-center">
            <Spinner label="Đang mở…" />
          </div>
        }
      >
        <AdminApp
          onExit={() => {
            setIsParent(false)
            // Vao day tu man het gio giua chung video -> thoat ra ve lai video
            // do: TimeUp tu hoi server, vua duoc cho them gio thi xem tiep.
            backOr('/home', (p) => isKidListing(p) || (blocked !== null && p.startsWith('/watch/')))
          }}
        />
      </Suspense>
    )
  }

  const pinDialog = showPin ? (
    <PinDialog
      onSuccess={() => {
        setShowPin(false)
        setIsParent(true)
        navigate('/admin')
      }}
      onCancel={() => setShowPin(false)}
    />
  ) : null

  const openParentGate = (): void => {
    // Da dang nhap roi thi vao thang, khong hoi PIN lai.
    if (isParent) {
      navigate('/admin')
      return
    }

    // Hoi server MOI LAN chu khong nho tu luc khoi dong: bo me co the vua tat
    // hoac bat PIN tu mot may khac. Loi bat ky (mat mang, PIN vua bat lai giua
    // chung) -> roi ve hop nhap PIN nhu binh thuong.
    void adminApi
      .me()
      .then(async (me) => {
        if (!me.authenticated) {
          if (me.pinEnabled) {
            setShowPin(true)
            return
          }
          await adminApi.login('')
        }
        setIsParent(true)
        navigate('/admin')
      })
      .catch(() => setShowPin(true))
  }

  // ─── Chon be ───────────────────────────────────────────────────────
  if (!profile) {
    return (
      <>
        <ProfilePick onPick={pickProfile} onOpenParentGate={openParentGate} />
        {pinDialog}
      </>
    )
  }

  // ─── Het gio ───────────────────────────────────────────────────────
  if (blocked && !blocked.allowed) {
    return (
      <>
        <TimeUp
          quota={blocked}
          profileId={profile.id}
          profileName={profile.name}
          onRecheck={handleRecheck}
          onSwitchProfile={switchProfile}
          onOpenParentGate={openParentGate}
        />
        {pinDialog}
      </>
    )
  }

  // ─── Xem video (toan man hinh, khong co shell) ─────────────────────
  const watchMatch = matchPath('/watch/:id', path)
  if (watchMatch?.id) {
    const videoId = Number(watchMatch.id)
    if (Number.isFinite(videoId)) {
      return (
        <>
          <Watch
            videoId={videoId}
            profileId={profile.id}
            config={config}
            startPaused={holdPath === path}
            onQuotaBlocked={handleQuotaBlocked}
          />
          {pinDialog}
        </>
      )
    }
  }

  // ─── Cac trang trong shell ─────────────────────────────────────────
  const tab: KidTab = path === '/channels' ? 'channels' : 'home'
  const openVideo = (v: KidVideo): void => {
    rememberOpened(v.id)
    navigate(`/watch/${v.id}`)
  }

  return (
    <>
      <KidShell
        profile={profile}
        quota={quota}
        tab={tab}
        // Ve Trang chu = LUI lai neu vua tu do sang: bam qua lai giua hai
        // tab khong duoc lam lich su dai ra (Back cua remote = back lich su).
        onTab={(t) => {
          if (t === 'home') {
            backOr('/home')
            return
          }
          // Chu dong vao tab Kenh = bo video MOI. Chi giu bo cu khi xem video
          // xong quay ra.
          if (tab !== t) discoverMemory.delete(profile.id)
          navigate(`/${t}`)
        }}
        onSwitchProfile={switchProfile}
        onOpenParentGate={openParentGate}
      >
        {tab === 'home' ? (
          <Home
            profileId={profile.id}
            config={config}
            onSelect={openVideo}
            onQuota={handleQuota}
          />
        ) : null}

        {tab === 'channels' ? (
          <Channels
            profileId={profile.id}
            config={config}
            onSelect={openVideo}
            onQuota={handleQuota}
          />
        ) : null}
      </KidShell>
      {pinDialog}
    </>
  )
}
