import { useLayoutEffect, useRef, useState } from 'react'
import type { KidConfig, KidVideo, ResumeVideo } from '@/lib/api'
import { VideoCard } from '@/ui/VideoCard'
import { markOpenedFromResume } from './listMemory'

/**
 * Hang "Xem tiếp" tren dau trang chu: video be dang xem do.
 *
 * DUNG MOT HANG, vua bao nhieu cot thi hien bay nhieu — khong cuon ngang (da bo
 * o ca app: tre khong biet ben phai con gi) va khong day luoi video xuong sau.
 * Dem cot tu chinh luoi (.kgrid) thay vi tu tinh: tablet, dien thoai, TV moi noi
 * mot so cot khac nhau. Card thua khong ve ra, nen remote khong roi vao no.
 */
export function ResumeRow({
  videos,
  config,
  onSelect,
}: {
  videos: ResumeVideo[]
  config: KidConfig
  onSelect: (v: KidVideo) => void
}): React.ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const [cols, setCols] = useState(2)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const n = getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length
      if (n > 0) setCols(n)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  return (
    <section aria-label="Xem tiếp">
      <h2 className="krow-title">
        <span aria-hidden="true">▶️</span> Xem tiếp
      </h2>
      <div className="kgrid" ref={ref} role="list" data-resume-row>
        {videos.slice(0, cols).map((v) => (
          <div role="listitem" key={v.id} className="contents">
            <VideoCard
              video={v}
              ringColor="#ff0033"
              showDuration={config.showDuration}
              showDownloadBadge={config.showDownloadBadge}
              progress={v.progress}
              onSelect={(picked) => {
                onSelect(picked)
                markOpenedFromResume()
              }}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
