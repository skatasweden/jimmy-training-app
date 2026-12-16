import { LanguageMenu } from '@/components/language/LanguagePicker'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import './start.css'
import {
  INSTAGRAM_HANDLE,
  INSTAGRAM_POSTS,
  instagramPermalink,
  instagramThumb,
  type InstagramPost,
} from './instagram-posts'

/**
 * Public start page (marketing landing) at `/`. Visual design is a 1:1 port of the TUR Second Hand
 * reference site (see start.css); content is Finsk Sisu's. Three behaviours, same as the
 * reference `sajt.js`: header gets a background after scrolling, hamburger menu on mobile, and
 * `.reveal` elements fade in as they scroll into view (instantly under reduced motion or when
 * IntersectionObserver is missing).
 *
 * The page carries no app state — login lands on `/login` (slice 1). Photos live in
 * app/public/foton/ (exported from Bilder/, EXIF orientation baked in).
 */
const INSTAGRAM_SCRIPT_ID = 'instagram-embed-js'
type Instgrm = { Embeds: { process: () => void } }
type InstagramWindow = Window & { instgrm?: Instgrm }

/** Loads https://www.instagram.com/embed.js once and resolves with `window.instgrm` (null if blocked). */
function loadInstagramEmbeds(): Promise<Instgrm | null> {
  const w = window as InstagramWindow
  if (w.instgrm?.Embeds) return Promise.resolve(w.instgrm)
  return new Promise((resolve) => {
    const existing = document.getElementById(INSTAGRAM_SCRIPT_ID) as HTMLScriptElement | null
    const script = existing ?? document.createElement('script')
    const done = () => resolve((window as InstagramWindow).instgrm ?? null)
    script.addEventListener('load', done, { once: true })
    script.addEventListener('error', () => resolve(null), { once: true })
    if (existing) return
    script.id = INSTAGRAM_SCRIPT_ID
    script.src = 'https://www.instagram.com/embed.js'
    script.async = true
    document.body.appendChild(script)
  })
}

/** Inline custom property the reveal transition reads (`--reveal-delay`). */
const delay = (seconds: number): CSSProperties => ({ '--reveal-delay': `${seconds}s` } as CSSProperties)

/**
 * Full-width photo band. Rendered twice — once after the intro (shown on mobile) and once after
 * the three steps (shown on desktop); start.css hides the other one per breakpoint. Both images are
 * `loading="lazy"`, so the hidden copy is never fetched. The caption is desktop-only — on a phone it
 * would cover the hand and the phone.
 */
function PhotoBand({ variant }: { variant: 'mobile' | 'desktop' }) {
  const { t } = useTranslation()
  return (
    <section className={`band band--${variant} reveal`}>
      <img
        className="band__img"
        src="/foton/band-telefon.jpg"
        alt={t('start.band.imageAlt')}
        loading="lazy"
      />
      {variant === 'desktop' && (
        <div className="band__caption wrap">
          <p className="eyebrow eyebrow--light">{t('start.band.caption')}</p>
        </div>
      )}
    </section>
  )
}

export function StartPage() {
  const { t } = useTranslation()
  const rootRef = useRef<HTMLDivElement>(null)
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  // 1. Header background after 40px of scroll
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 40)
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])

  // 2. Reveal-on-scroll for everything with .reveal
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const els = Array.from(root.querySelectorAll<HTMLElement>('.reveal'))
    const wantsMotion = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (wantsMotion && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-in')
              io.unobserve(entry.target)
            }
          }
        },
        { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
      )
      els.forEach((el) => io.observe(el))
      return () => io.disconnect()
    }
    els.forEach((el) => el.classList.add('is-in'))
  }, [])

  // 3. Smooth anchor scrolling while mounted (the document is the scroller, not `.start-page`).
  //    The ground needs no override any more — the whole app shares the start page's paper.
  useEffect(() => {
    const html = document.documentElement
    const prevScroll = html.style.scrollBehavior
    html.style.scrollBehavior = 'smooth'
    return () => {
      html.style.scrollBehavior = prevScroll
    }
  }, [])

  // 4. Instagram player: a <dialog> on top of the page. Meta's embed.js is loaded the first time a
  //    post is opened (never on plain page view — no third-party script/cookies until the visitor
  //    asks for it), then it upgrades the blockquote inside the dialog into the playable embed.
  const [openPost, setOpenPost] = useState<InstagramPost | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!openPost) {
      if (dialog.open) dialog.close()
      return
    }
    if (!dialog.open) (dialog.showModal ?? dialog.show)?.call(dialog)
    document.body.style.overflow = 'hidden'
    void loadInstagramEmbeds().then((instgrm) => instgrm?.Embeds.process())
    return () => {
      document.body.style.overflow = ''
    }
  }, [openPost])

  const closeMenu = () => setMenuOpen(false)

  return (
    <div className="start-page" ref={rootRef}>
      <a className="skip" href="#innehall">
        {t('start.skip')}
      </a>

      <header
        className={`site-header${scrolled ? ' is-scrolled' : ''}`}
        id="site-header"
        data-hero-dark="true"
      >
        <div className="site-header__bar wrap">
          <a className="wordmark" href="#top" aria-label={t('start.wordmarkLabel')}>
            {t('app.name')}
          </a>
          <nav
            className={`nav${menuOpen ? ' is-open' : ''}`}
            id="nav"
            aria-label={t('start.menu.toggleLabel')}
          >
            <a href="#sa-funkar-det" onClick={closeMenu}>
              {t('start.nav.how')}
            </a>
            <a href="#coachen" onClick={closeMenu}>
              {t('start.nav.coach')}
            </a>
            <Link to="/login" onClick={closeMenu}>
              {t('start.nav.login')}
            </Link>
          </nav>
          <div className="site-header__end">
          <LanguageMenu />
          <button
            type="button"
            className="menu-toggle"
            id="menu-toggle"
            aria-label={menuOpen ? t('start.menu.closeLabel') : t('start.menu.openLabel')}
            aria-expanded={menuOpen}
            aria-controls="nav"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span />
            <span />
          </button>
          </div>
        </div>
      </header>

      <main id="innehall">
        {/* Hero */}
        <section className="hero" id="top">
          <img
            className="hero__img"
            src="/foton/hero-coaching.jpg"
            alt={t('start.hero.imageAlt')}
            fetchPriority="high"
          />
          <div className="hero__veil" />
          <div className="hero__inner wrap">
            <p className="eyebrow eyebrow--light reveal">{t('start.hero.eyebrow')}</p>
            <h1 className="hero__title reveal" style={delay(0.08)}>
              {t('start.hero.titleLine1')}
              <br />
              {t('start.hero.titleLine2')}
            </h1>
            <p className="hero__lead reveal" style={delay(0.16)}>
              {t('start.hero.leadLine1')}
              <br />
              {t('start.hero.leadLine2')}
            </p>
            <div className="hero__cta reveal" style={delay(0.24)}>
              <Link className="btn btn--light" to="/login">
                {t('start.hero.ctaPrimary')} <span className="arrow">→</span>
              </Link>
              <a className="btn btn--ghost btn--ghost-light" href="#sa-funkar-det">
                {t('start.hero.ctaSecondary')}
              </a>
            </div>
          </div>
        </section>

        {/* Intro statement */}
        <section className="section intro">
          <div className="wrap wrap--narrow">
            <p className="intro__statement reveal">
              <em>{t('start.intro.emphasis')}</em>
              {t('start.intro.after')}
            </p>
          </div>
        </section>

        {/* Photo band — mobile position: right under the intro (hidden > 820px, see start.css) */}
        <PhotoBand variant="mobile" />

        {/* Three values */}
        <section className="section varden" id="sa-funkar-det">
          <div className="wrap">
            <div className="varden__grid">
              {(['1', '2', '3'] as const).map((n, i) => (
                <article
                  className="varde reveal"
                  key={n}
                  style={delay(i * 0.08)}
                >
                  <span className="varde__nr">{t(`start.values.nr${n}`)}</span>
                  <h3 className="varde__titel">{t(`start.values.title${n}`)}</h3>
                  <p className="varde__text">{t(`start.values.text${n}`)}</p>
                  <p className="varde__meta">{t(`start.values.meta${n}`)}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
        {/* Photo band — desktop position: after the three steps (hidden ≤ 820px, see start.css) */}
        <PhotoBand variant="desktop" />

        {/* Coach + app cards */}
        <section className="section duo">
          <div className="wrap duo__grid">
            <article className="kort reveal" id="coachen">
              <div className="kort__media">
                <img
                  src="/foton/coach-jimmy.jpg"
                  alt={t('start.coach.imageAlt')}
                  loading="lazy"
                  style={{ objectPosition: 'center 22%' }}
                />
              </div>
              <p className="eyebrow">{t('start.coach.eyebrow')}</p>
              <h3>{t('start.coach.title')}</h3>
              <p className="kort__text">{t('start.coach.text')}</p>
              <a className="link-arrow" href="mailto:jimmy@finsksisu.se">
                {t('start.coach.link')} <span className="arrow">→</span>
              </a>
            </article>
            <article className="kort reveal" id="appen" style={delay(0.1)}>
              <div className="kort__media">
                <img src="/foton/app-rig.jpg" alt={t('start.app.imageAlt')} loading="lazy" />
              </div>
              <p className="eyebrow">{t('start.app.eyebrow')}</p>
              <h3>{t('start.app.title')}</h3>
              <p className="kort__text">{t('start.app.text')}</p>
              <Link className="link-arrow" to="/login">
                {t('start.app.link')} <span className="arrow">→</span>
              </Link>
            </article>
          </div>
        </section>

        {/* Instagram — the newest posts as tiles in the site's design; click → player on top of the page */}
        <section className="section insta" id="instagram">
          <div className="wrap">
            <div className="insta__head reveal">
              <p className="eyebrow">{t('start.instagram.eyebrow')}</p>
              <h2>{t('start.instagram.title')}</h2>
              <p className="lead">{t('start.instagram.lead')}</p>
            </div>
            <div className="insta__grid">
              {INSTAGRAM_POSTS.map((post, i) => (
                <button
                  type="button"
                  className="insta__tile reveal"
                  key={post.code}
                  style={delay((i % 3) * 0.08)}
                  onClick={() => setOpenPost(post)}
                  aria-label={`${t('start.instagram.openLabel')}: ${post.alt}`}
                >
                  <img src={instagramThumb(post)} alt="" loading="lazy" />
                  {post.kind === 'reel' && (
                    <span className="insta__badge" aria-hidden="true">
                      <span className="insta__play" /> {t('start.instagram.reelBadge')}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="insta__foot reveal">
              <a
                className="link-arrow"
                href={`https://www.instagram.com/${INSTAGRAM_HANDLE}/`}
                target="_blank"
                rel="noopener"
              >
                {t('start.instagram.link')} <span className="arrow">→</span>
              </a>
            </div>
          </div>
        </section>

        {/* The player. Native <dialog>: Esc closes, backdrop click closes (see onClick). */}
        <dialog
          className="insta__dialog"
          ref={dialogRef}
          aria-label={openPost?.alt}
          onClose={() => setOpenPost(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpenPost(null)
          }}
        >
          {openPost && (
            <div className="insta__player">
              <div className="insta__player-bar">
                <span className="eyebrow eyebrow--light">@{INSTAGRAM_HANDLE}</span>
                <button
                  type="button"
                  className="insta__close"
                  onClick={() => setOpenPost(null)}
                  aria-label={t('start.instagram.closeLabel')}
                >
                  ×
                </button>
              </div>
              <blockquote
                key={openPost.code}
                className="instagram-media"
                data-instgrm-permalink={instagramPermalink(openPost)}
                data-instgrm-version="14"
              >
                <p className="insta__loading">{t('start.instagram.loading')}</p>
              </blockquote>
            </div>
          )}
        </dialog>
      </main>

      <footer className="site-footer">
        <div className="wrap site-footer__grid">
          <div className="site-footer__brand">
            <p className="wordmark wordmark--footer">{t('app.name')}</p>
            <p className="site-footer__tag">{t('start.footer.tagline')}</p>
          </div>
          <div className="site-footer__col">
            <p className="eyebrow eyebrow--light">{t('start.footer.coachHeading')}</p>
            <p>
              {t('start.footer.coachLine1')}
              <br />
              {t('start.footer.coachLine2')}
            </p>
            <p className="site-footer__muted">
              {t('start.footer.coachMuted1')}
              <br />
              {t('start.footer.coachMuted2')}
            </p>
          </div>
          <div className="site-footer__col">
            <p className="eyebrow eyebrow--light">{t('start.footer.contactHeading')}</p>
            <p>
              <a className="site-footer__link" href="mailto:jimmy@finsksisu.se">
                jimmy@finsksisu.se
              </a>
            </p>
            <p>
              <a
                className="site-footer__link"
                href="https://www.instagram.com/finsksisu.se/"
                target="_blank"
                rel="noopener"
              >
                @finsksisu.se
              </a>
            </p>
          </div>
          <div className="site-footer__col">
            <p className="eyebrow eyebrow--light">{t('start.footer.menuHeading')}</p>
            <p>
              <a className="site-footer__link" href="#sa-funkar-det">
                {t('start.nav.how')}
              </a>
            </p>
            <p>
              <a className="site-footer__link" href="#coachen">
                {t('start.nav.coach')}
              </a>
            </p>
            <p>
              <Link className="site-footer__link" to="/login">
                {t('start.nav.login')}
              </Link>
            </p>
          </div>
        </div>
        <div className="wrap site-footer__base">
          <span>{t('start.footer.baseLeft')}</span>
          <span>{t('start.footer.baseRight')}</span>
        </div>
      </footer>
    </div>
  )
}
