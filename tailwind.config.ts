// Design tokens — the single source is app/DESIGN_SYSTEM.md (palette, type, radii). Keep in sync.
import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./app/index.html', './app/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#f0e9df',
        'bg-alt': '#e6ddd2',
        accent: '#f04e3e',
        'accent-dark': '#c93526',
        'accent-light': '#fce0dd',
        brown: '#1a0f09',
        'brown-mid': '#362318',
        'text-body': '#62493e',
        'text-muted': '#7a6358',
        border: '#d9cec4',
        'table-header': '#f8f4ef',
        'table-row-alt': '#faf8f5',
        'table-expanded': '#f5f0ea',
        pass: '#2d7a4f',
        fail: '#f04e3e',
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        body: ['DM Sans', 'system-ui', 'sans-serif'],
        mono: ['Azeret Mono', 'ui-monospace', 'SF Mono', 'Menlo', 'monospace'],
      },
      borderRadius: {
        card: '18px',
        stat: '20px',
        badge: '6px',
        pill: '9999px',
      },
      boxShadow: {
        'card-hover': '0 16px 40px rgba(30, 19, 12, 0.08)',
        deep: '0 20px 52px rgba(30, 19, 12, 0.22)',
      },
      keyframes: {
        fadeUp: {
          from: { opacity: '0', transform: 'translateY(24px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        blink: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0' } },
      },
      animation: {
        'fade-up': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-up-100': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.05s both',
        'fade-up-200': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.15s both',
        'fade-up-300': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.25s both',
        'fade-up-400': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.40s both',
        blink: 'blink 1s step-end infinite',
      },
    },
  },
  plugins: [],
}

export default config
