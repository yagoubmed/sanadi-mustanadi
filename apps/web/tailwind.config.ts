import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: { 950: '#071426', 900: '#0B1F3A', 800: '#12305A', 700: '#1B4377' },
        brand: { 50: '#EFF9F8', 100: '#D6F1EE', 500: '#0E9C93', 600: '#0B847D' },
      },
      fontFamily: {
        sans: ['"Noto Sans Arabic"', 'Cairo', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 16px rgba(11, 31, 58, 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
