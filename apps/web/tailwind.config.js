/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#f5f0e6',
        surface: '#fcfaf5',
        ink: '#17130c',
        inksoft: '#4a4234',
        dark: '#16130f',
        darksoft: '#221d16',
        claw: '#b3271e',
        clawdeep: '#8c1d15',
        kept: '#1f6b3c',
        hairline: '#d8d0bf',
      },
      fontFamily: {
        display: ['"Archivo"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        sans: ['system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', '"Cascadia Code"', 'Menlo', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
