// Design tokens — the single source is DESIGN.md (palette, type, radii, motion). Keep in sync.
// The values mirror the public start page (app/src/features/start/start.css), which is the
// reference design for the whole product: paper / ink / one green accent, Bricolage Grotesque +
// Inter, 3px radius, hairlines instead of boxes.
import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./app/index.html', './app/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#f6f5f1',
        'paper-2': '#efede6',
        'paper-3': '#e7e4db',
        ink: '#1b1a16',
        muted: '#5f5b53',
        faint: '#98948c',
        dark: '#21231d',
        accent: '#2f4739',
        'accent-soft': '#46533a',
        line: '#1b1a161f',
        'line-soft': '#1b1a1612',
        'line-on-dark': '#f6f5f129',
        danger: '#a4402f',
        // The training surface on the phone (app/DESIGN_SYSTEM.md "Soft cards"): white cards on the
        // paper ground, a green wash for what is active, and warm sand for rest.
        surface: '#ffffff',
        'accent-tint': '#e4ece5',
        rest: '#f4e6c8',
        'rest-ink': '#5b4310',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'Inter', 'system-ui', 'sans-serif'],
        body: ['Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        DEFAULT: '3px',
        sm: '2px',
        // Soft cards: the card, the control inside it, the chip inside that.
        card: '24px',
        control: '16px',
        chip: '10px',
      },
      boxShadow: {
        // Ink-tinted, low and wide — a card rests on the paper, it does not float above it.
        card: '0 1px 2px rgba(27, 26, 22, 0.05), 0 12px 32px -14px rgba(27, 26, 22, 0.20)',
        dock: '0 -1px 0 rgba(27, 26, 22, 0.04), 0 18px 44px -10px rgba(27, 26, 22, 0.38)',
      },
      transitionTimingFunction: {
        // The one easing family (start.css `.reveal`, `.kort__media img`).
        out: 'cubic-bezier(0.2, 0.6, 0.2, 1)',
      },
      keyframes: {
        fadeUp: {
          from: { opacity: '0', transform: 'translateY(18px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        blink: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0' } },
        // A set is ticked: the check lands.
        pop: { '0%': { transform: 'scale(0.6)', opacity: '0' }, '60%': { transform: 'scale(1.12)', opacity: '1' }, '100%': { transform: 'scale(1)', opacity: '1' } },
        // A panel opens where the finger is.
        rise: { from: { opacity: '0', transform: 'translateY(10px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        // The last three seconds of a clock.
        beat: { '0%, 100%': { transform: 'scale(1)' }, '50%': { transform: 'scale(1.045)' } },
      },
      animation: {
        'fade-up': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) both',
        'fade-up-100': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.08s both',
        'fade-up-200': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.16s both',
        'fade-up-300': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.24s both',
        'fade-up-400': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.4s both',
        blink: 'blink 1s step-end infinite',
        pop: 'pop 0.32s cubic-bezier(0.2, 0.6, 0.2, 1) both',
        rise: 'rise 0.28s cubic-bezier(0.2, 0.6, 0.2, 1) both',
        beat: 'beat 1s cubic-bezier(0.2, 0.6, 0.2, 1) infinite',
      },
    },
  },
  plugins: [],
}

export default config
