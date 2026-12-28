import type { KidVideo, ResumeVideo } from '@/lib/api'
import type { Topic } from './TopicTabs'

/**
 * Nho cho be DANG DUYET o Trang chu / Kenh: ke nao, bo video nao, cuon toi dau.
 *
 * Nam NGOAI React vi luoi video bi go khoi cay khi be mo video hoac het gio
 * (App ve man khac thay cho shell). Khong nho thi xem xong quay ra la ve ke dau
 * tien, dau trang — be phai tim lai tu dau. Luc quay ra ve NGAY tu day roi moi
 * hoi lai server ngam, nen khong thay vong xoay "Đang tải…".
 *
 * Chi song trong bo nho: tai lai trang la sach.
 */
export interface HomeMemory {
  topics: Topic[]
  resume: ResumeVideo[]
  selectedId: number
  videos: KidVideo[]
  total: number
}

export interface DiscoverMemory {
  catalog: { channels: Topic[]; total: number }
  sourceId: number
  seed: number
  videos: KidVideo[]
  total: number
}

/** Theo id be. */
export const homeMemory = new Map<number, HomeMemory>()
export const discoverMemory = new Map<number, DiscoverMemory>()

/** Vi tri cuon theo `scrollKey` cua KidPage. */
export const scrollMemory = new Map<string, number>()

let lastOpened: number | null = null
let openedFromResume = false

/** Be vua mo video nay tu luoi — luc quay ra remote TV dat focus lai dung no. */
export function rememberOpened(videoId: number): void {
  lastOpened = videoId
  openedFromResume = false
}

/** Goi NGAY SAU khi mo: video duoc mo tu hang "Xem tiếp", khong phai tu ke. */
export function markOpenedFromResume(): void {
  openedFromResume = true
}

/** Card cua video vua mo, neu con trong luoi. Chi dung MOT lan. */
export function takeOpenedCard(): HTMLElement | null {
  if (lastOpened === null) return null
  // Video vua xem gio nam o CA hang "Xem tiếp" lan trong ke: phai ve dung cho
  // da bam, khong thi dang o cuoi ke ma bi keo tuot len dau trang.
  const area = openedFromResume ? '[data-resume-row]' : '.kgrid:not([data-resume-row])'
  const el = document.querySelector<HTMLElement>(`${area} [data-video-id="${lastOpened}"]`)
  lastOpened = null
  return el
}

/**
 * Trang dau vua hoi lai server + phan da "Xem thêm" truoc do. Bo trung phong
 * khi bo me vua them / xep lai video lam danh sach lech di.
 */
export function mergeRefreshed(fresh: KidVideo[], shown: KidVideo[]): KidVideo[] {
  if (shown.length <= fresh.length) return fresh
  const seen = new Set(fresh.map((v) => v.id))
  return [...fresh, ...shown.slice(fresh.length).filter((v) => !seen.has(v.id))]
}
