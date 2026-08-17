import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import './start.css'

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
/** Inline custom property the reveal transition reads (`--reveal-delay`). */
const delay = (seconds: number): CSSProperties => ({ '--reveal-delay': `${seconds}s` } as CSSProperties)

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

  // 3. The page owns the document ground while mounted (paper instead of the app's beige)
  useEffect(() => {
    const html = document.documentElement
    const prevBg = html.style.background
    const prevScroll = html.style.scrollBehavior
    html.style.background = '#f6f5f1'
    html.style.scrollBehavior = 'smooth'
    return () => {
      html.style.background = prevBg
      html.style.scrollBehavior = prevScroll
    }
  }, [])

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
            <a href="#programmet" onClick={closeMenu}>
              {t('start.nav.program')}
            </a>
            <a href="#coachen" onClick={closeMenu}>
              {t('start.nav.coach')}
            </a>
            <Link to="/login" onClick={closeMenu}>
              {t('start.nav.login')}
            </Link>
          </nav>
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
              {t('start.hero.lead')}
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
              {t('start.intro.before')}
              <em>{t('start.intro.emphasis')}</em>
              {t('start.intro.after')}
            </p>
          </div>
        </section>

        {/* Three values */}
        <section className="section varden">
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
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* How it works + numbers */}
        <section className="section salj" id="sa-funkar-det">
          <div className="wrap salj__grid">
            <div className="salj__text reveal">
              <p className="eyebrow">{t('start.how.eyebrow')}</p>
              <h2>
                {t('start.how.titleLine1')}
                <br />
                {t('start.how.titleLine2')}
              </h2>
              <p className="lead">{t('start.how.lead')}</p>
              <a className="link-arrow" href="#programmet">
                {t('start.how.link')} <span className="arrow">→</span>
              </a>
            </div>
            <div className="salj__siffror reveal" style={delay(0.12)}>
              <div className="siffra">
                <span className="siffra__num">
                  {t('start.how.num1')}
                  <span className="siffra__pct">{t('start.how.num1Unit')}</span>
                </span>
                <span className="siffra__label">{t('start.how.num1Label')}</span>
              </div>
              <hr className="hairline" />
              <div className="siffra">
                <span className="siffra__num">
                  {t('start.how.num2')}
                  <span className="siffra__pct">{t('start.how.num2Unit')}</span>
                </span>
                <span className="siffra__label">{t('start.how.num2Label')}</span>
              </div>
            </div>
          </div>
        </section>

        {/* Photo band */}
        <section className="band reveal">
          <img
            className="band__img"
            src="/foton/band-telefon.jpg"
            alt={t('start.band.imageAlt')}
            loading="lazy"
            style={{ objectPosition: 'center 30%' }}
          />
          <div className="band__caption wrap">
            <p className="eyebrow eyebrow--light">{t('start.band.caption')}</p>
          </div>
        </section>

        {/* The program */}
        <section className="section event" id="programmet">
          <div className="wrap">
            <div className="event__head reveal">
              <p className="eyebrow">{t('start.program.eyebrow')}</p>
              <h2>{t('start.program.title')}</h2>
              <p className="lead">{t('start.program.lead')}</p>
            </div>
            <ul className="event__logg">
              {(['1', '2', '3'] as const).map((n, i) => (
                <li
                  className="event__rad reveal"
                  key={n}
                  style={delay(i * 0.06)}
                >
                  <span className="event__datum">{t(`start.program.row${n}Label`)}</span>
                  <span className="event__info">
                    <span className="event__titel">{t(`start.program.row${n}Title`)}</span>
                    <span className="event__meta">{t(`start.program.row${n}Meta`)}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="event__foot reveal">
              <Link className="link-arrow" to="/login">
                {t('start.program.link')} <span className="arrow">→</span>
              </Link>
            </div>
          </div>
        </section>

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

        {/* Three steps (reference: reviews) */}
        <section className="section recensioner">
          <div className="wrap">
            <div className="recensioner__head reveal">
              <p className="eyebrow">{t('start.steps.eyebrow')}</p>
              <h2>{t('start.steps.title')}</h2>
              <p className="lead">{t('start.steps.lead')}</p>
            </div>
            <div className="reviews__grid">
              {(['1', '2', '3'] as const).map((n, i) => (
                <blockquote
                  className="review reveal"
                  key={n}
                  style={delay(i * 0.08)}
                >
                  <p className="review__stars">{t(`start.steps.step${n}Label`)}</p>
                  <p className="review__quote">{t(`start.steps.step${n}Text`)}</p>
                  <footer className="review__name">{t(`start.steps.step${n}Meta`)}</footer>
                </blockquote>
              ))}
            </div>
          </div>
        </section>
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
              <a className="site-footer__link" href="#programmet">
                {t('start.nav.program')}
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
