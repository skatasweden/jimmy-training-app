import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { compressImage } from '@/lib/image-compress'
import { MEDIA_LIMITS, type MediaKind, type MediaSummary } from '@/lib/media'
import { apiErrorText } from '@/lib/api-errors'
import { Button } from '@/components/ui/Button'
import { useFieldLabel } from '@/components/ui/Field'

const ACCEPT: Record<MediaKind, string> = {
  image: 'image/jpeg,image/png,image/webp',
  video: 'video/mp4,video/quicktime,video/webm',
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} kB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * ONE upload slot for one media kind (image or video) — used by the exercise editor (image +
 * video) and the workout/program editors (cover image): preview via the signed URL or an empty
 * paper-3 placeholder, "Välj fil / Byt" + "Ta bort". Images are compressed in the browser first
 * (image-compress.ts); the server sniffs the bytes and caps the size regardless (G8). The caller
 * names the slot (`label`, `hint`) — the texts for the buttons/phases live in common:media.
 */
export function MediaSlot({
  kind,
  current,
  url,
  onUpload,
  onRemove,
  busy,
  label,
  hint,
  inputId,
}: {
  kind: MediaKind
  current: MediaSummary | null
  url: string | null | undefined
  onUpload: (file: Blob) => Promise<void>
  onRemove: () => Promise<void>
  busy: boolean
  label: string
  hint: string
  inputId: string
}) {
  const labelClass = useFieldLabel().replace('mb-2 ', '')
  const { t } = useTranslation('common')
  const inputRef = useRef<HTMLInputElement>(null)
  const [phase, setPhase] = useState<'idle' | 'compressing' | 'uploading'>('idle')
  const [error, setError] = useState<string | null>(null)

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
        setError(t('media.errors.payloadTooLarge'))
        return
      }
      setPhase('uploading')
      await onUpload(blob)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unsupported_media_type') setError(t('media.errors.unsupportedMediaType'))
      else if (err instanceof ApiError && err.code === 'payload_too_large') setError(t('media.errors.payloadTooLarge'))
      else setError(apiErrorText(err))
    } finally {
      setPhase('idle')
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function onRemoveClick() {
    setError(null)
    try {
      await onRemove()
    } catch (err) {
      setError(apiErrorText(err))
    }
  }

  const working = busy || phase !== 'idle'

  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-6">
      <div className="w-full md:w-[220px] md:shrink-0">
        <div className="aspect-[4/3] w-full overflow-hidden rounded border border-line bg-paper-3">
          {current && url ? (
            kind === 'image' ? (
              <img src={url} alt="" className="h-full w-full object-cover" />
            ) : (
              <video src={url} controls playsInline preload="metadata" className="h-full w-full bg-ink object-contain">
                {t('media.videoUnsupported')}
              </video>
            )
          ) : null}
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p className={labelClass}>{label}</p>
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
            {phase === 'compressing' ? t('media.compressing') : phase === 'uploading' ? t('media.uploading') : current ? t('media.replace') : t('media.choose')}
          </Button>
          {current ? (
            <Button type="button" variant="ghost" disabled={working} onClick={() => void onRemoveClick()}>{t('media.remove')}</Button>
          ) : null}
        </div>
        <p className={`text-[0.85rem] leading-[1.6] ${error ? 'text-danger' : 'text-muted'}`} role={error ? 'alert' : undefined}>{error ?? hint}</p>
      </div>
    </div>
  )
}
