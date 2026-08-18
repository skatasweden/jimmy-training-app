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
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'Inter', 'system-ui', 'sans-serif'],
        body: ['Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        DEFAULT: '3px',
        sm: '2px',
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
      },
      animation: {
        'fade-up': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) both',
        'fade-up-100': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.08s both',
        'fade-up-200': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.16s both',
        'fade-up-300': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.24s both',
        'fade-up-400': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.4s both',
        blink: 'blink 1s step-end infinite',
      },
    },
  },
  plugins: [],
}

export default config
