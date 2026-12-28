import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef5fb',
          100: '#d7e7f6',
          600: '#1d4f8a',
          700: '#163f6f',
          900: '#0f2847',
        },
      },
    },
  },
  plugins: [],
};

export default config;
