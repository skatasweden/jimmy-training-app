import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Segmented } from '@/components/ui/Segmented'
import { useLanguage } from '@/lib/language'

/**
 * Every language, each written in itself (Svenska · English · Suomi) — never flags. One tap
 * changes the whole app at once. `size="lg"` is the phone's full-width row.
 */
export function LanguagePicker({ size = 'md', tone = 'line' }: { size?: 'md' | 'lg'; tone?: 'line' | 'soft' | 'inset' }) {
  const { t } = useTranslation('common')
  const { code, languages, setLanguage } = useLanguage()
  const names = Object.fromEntries(languages.map((l) => [l.code, l.name]))
  return (
    <Segmented
      options={languages.map((l) => l.code)}
      value={code}
      onChange={setLanguage}
      label={t('language.label')}
      render={(c) => names[c] ?? c}
      size={size}
      tone={tone}
    />
  )
}

/**
 * The start page's language button: the current language's name; one tap opens the list, one tap
 * picks (two taps in all). Inherits the header's colour, so it reads on the dark hero and on paper.
 */
export function LanguageMenu({ className = '' }: { className?: string }) {
  const { t } = useTranslation('common')
  const { code, languages, setLanguage } = useLanguage()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  const current = languages.find((l) => l.code === code)
  return (
    <div ref={root} className={`lang-menu ${className}`}>
      <button
        type="button"
        className="lang-menu__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('language.label')}: ${current?.name ?? code}`}
        onClick={() => setOpen((o) => !o)}
        data-testid="language-button"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
        <span>{current?.name ?? code}</span>
      </button>
      {open ? (
        <ul className="lang-menu__list" role="listbox" aria-label={t('language.label')}>
          {languages.map((l) => (
            <li key={l.code} role="option" aria-selected={l.code === code}>
              <button type="button" lang={l.code} onClick={() => { setLanguage(l.code); setOpen(false) }}>
                {l.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
