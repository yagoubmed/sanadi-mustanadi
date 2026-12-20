import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#061324',
          900: '#0B1F3A',
          800: '#12305A',
          700: '#1B4377',
          600: '#245790',
        },
        brand: {
          50: '#EFF9F8',
          100: '#D6F1EE',
          500: '#0E9C93',
          600: '#0B847D',
          700: '#076B66',
        },
        gold: {
          50: '#FBF7EA',
          100: '#F4E7C3',
          200: '#EBD69A',
          300: '#DDBB6B',
          400: '#CBA052',
          500: '#B8862F',
          600: '#966A1F',
          700: '#755018',
        },
        parchment: {
          50: '#FFFCF6',
          100: '#F9F4E9',
          200: '#EFE6D5',
          300: '#E3D6BC',
        },
      },
      fontFamily: {
        sans: ['"Noto Sans Arabic"', 'Cairo', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 16px rgba(11, 31, 58, 0.08)',
        book: '0 18px 40px -18px rgba(11, 31, 58, 0.45)',
        inset: 'inset 0 1px 0 rgba(255, 255, 255, 0.12)',
      },
      backgroundImage: {
        'paper-grain':
          'radial-gradient(circle at 15% 10%, rgba(184,134,47,0.07) 0, transparent 35%), radial-gradient(circle at 85% 80%, rgba(14,156,147,0.06) 0, transparent 35%)',
        'hero-glow':
          'radial-gradient(circle at 20% 15%, rgba(14,156,147,0.35) 0, transparent 42%), radial-gradient(circle at 80% 80%, rgba(184,134,47,0.30) 0, transparent 40%)',
      },
    },
  },
  plugins: [],
};

export default config;
