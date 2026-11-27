import type { Config } from 'tailwindcss';

/**
 * Brand palette sampled from the official Aureva Atelier logo:
 *   ivory background  #F8F1EB
 *   logo brown        #684E38
 * Champagne gold is the accent used for rules, hovers and focus states.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ivory: {
          DEFAULT: '#F8F1EB',
          50: '#FDFBF8',
          100: '#FAF5EF',
          200: '#F8F1EB',
          300: '#F0E6DB',
          400: '#E6D8C9',
        },
        champagne: {
          DEFAULT: '#C9A96E',
          50: '#FAF5EA',
          100: '#F3E8D0',
          200: '#E8D4A8',
          300: '#DCBF86',
          400: '#C9A96E',
          500: '#B38F52',
          600: '#8F7040',
        },
        cocoa: {
          DEFAULT: '#684E38',
          50: '#F5F0EB',
          100: '#E3D8CD',
          200: '#BFA994',
          300: '#9A7F66',
          400: '#7E6350',
          500: '#684E38',
          600: '#543E2C',
          700: '#3F2F22',
          800: '#2B2018',
        },
        blush: { DEFAULT: '#E8CFC9', 100: '#F6E9E5', 200: '#EFDAD5', 300: '#E8CFC9' },
        success: '#4F7A5A',
        danger: '#A4473F',
      },
      fontFamily: {
        display: ['var(--font-display)', 'Georgia', 'serif'],
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
      },
      letterSpacing: {
        luxe: '0.18em',
      },
      borderRadius: {
        none: '0',
        sm: '2px',
        DEFAULT: '2px',
      },
      boxShadow: {
        soft: '0 1px 2px rgba(104,78,56,0.06), 0 8px 24px -12px rgba(104,78,56,0.18)',
        lift: '0 2px 4px rgba(104,78,56,0.08), 0 20px 40px -16px rgba(104,78,56,0.28)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-in-right': {
          from: { transform: 'translateX(100%)' },
          to: { transform: 'translateX(0)' },
        },
        'slide-in-left': {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(0)' },
        },
        'rise-in': {
          from: { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      animation: {
        'fade-in': 'fade-in 200ms ease-out',
        'slide-in-right': 'slide-in-right 320ms cubic-bezier(0.22,1,0.36,1)',
        'slide-in-left': 'slide-in-left 320ms cubic-bezier(0.22,1,0.36,1)',
        'rise-in': 'rise-in 260ms cubic-bezier(0.22,1,0.36,1)',
      },
    },
  },
  plugins: [],
};

export default config;
