import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { compressImage } from '@/lib/image-compress'
import { MEDIA_LIMITS, type MediaKind, type MediaSummary } from '@/hooks/useExercises'
import { Button } from '@/components/ui/Button'

const ACCEPT: Record<MediaKind, string> = {
  image: 'image/jpeg,image/png,image/webp',
  video: 'video/mp4,video/quicktime,video/webm',
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} kB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * One media kind (image or video) on the exercise editor: preview (via the signed URL) or an
 * empty paper-3 placeholder, "Välj fil / Byt" + "Ta bort". Images are compressed in the browser
 * first (image-compress.ts); the server sniffs the bytes and caps the size regardless (G8).
 */
export function MediaSlot({
  kind,
  current,
  url,
  onUpload,
  onRemove,
  busy,
}: {
  kind: MediaKind
  current: MediaSummary | null
  url: string | null | undefined
  onUpload: (file: Blob) => Promise<void>
  onRemove: () => Promise<void>
  busy: boolean
}) {
  const { t } = useTranslation(['exercises', 'common'])
  const inputRef = useRef<HTMLInputElement>(null)
  const [phase, setPhase] = useState<'idle' | 'compressing' | 'uploading'>('idle')
  const [error, setError] = useState<string | null>(null)
  const inputId = `exMedia-${kind}`

  async function onPick(file: File | undefined) {
    if (!file) return
    setError(null)
    try {
      let blob: Blob = file
      if (kind === 'image') {
        setPhase('compressing')
        blob = await compressImage(file)
      }
      if (blob.size > MEDIA_LIMITS[kind]) {
        setError(t('exercises:errors.payloadTooLarge'))
        return
      }
      setPhase('uploading')
      await onUpload(blob)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unsupported_media_type') setError(t('exercises:errors.unsupportedMediaType'))
      else if (err instanceof ApiError && err.code === 'payload_too_large') setError(t('exercises:errors.payloadTooLarge'))
      else setError(t('common:error.generic'))
    } finally {
      setPhase('idle')
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function onRemoveClick() {
    setError(null)
    try {
      await onRemove()
    } catch {
      setError(t('common:error.generic'))
    }
  }

  const working = busy || phase !== 'idle'
  const label = kind === 'image' ? t('exercises:media.image') : t('exercises:media.video')
  const hint = kind === 'image' ? t('exercises:media.imageHint') : t('exercises:media.videoHint')

  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-6">
      <div className="w-full md:w-[220px] md:shrink-0">
        <div className="aspect-[4/3] w-full overflow-hidden rounded border border-line bg-paper-3">
          {current && url ? (
            kind === 'image' ? (
              <img src={url} alt="" className="h-full w-full object-cover" />
            ) : (
              <video src={url} controls playsInline preload="metadata" className="h-full w-full bg-ink object-contain">
                {t('exercises:media.videoUnsupported')}
              </video>
            )
          ) : null}
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="eyebrow eyebrow--faint">{label}</p>
        {current ? (
          <p className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">
            {current.mime} · {formatBytes(current.size_bytes)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={ACCEPT[kind]}
            className="sr-only"
            disabled={working}
            onChange={(e) => void onPick(e.target.files?.[0])}
          />
          <Button type="button" variant="ghost" disabled={working} onClick={() => inputRef.current?.click()}>
            {phase === 'compressing' ? t('exercises:media.compressing') : phase === 'uploading' ? t('exercises:media.uploading') : current ? t('exercises:media.replace') : t('exercises:media.choose')}
          </Button>
          {current ? (
            <Button type="button" variant="ghost" disabled={working} onClick={() => void onRemoveClick()}>{t('exercises:media.remove')}</Button>
          ) : null}
        </div>
        <p className={`text-[0.85rem] leading-[1.6] ${error ? 'text-danger' : 'text-muted'}`} role={error ? 'alert' : undefined}>{error ?? hint}</p>
      </div>
    </div>
  )
}
