/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#fafaf6',
        card: '#ffffff',
        ink: '#222823',
        muted: '#5d655e',
        line: '#dcdfd8',
        accent: '#ae4613',
        orange: '#ff842e',
        warmbg: '#ffdebd',
        warmtext: '#703009',
        leaf: '#49744c',
        leafbg: '#edf4ee',
        alertbg: '#fff3e0',
        alertborder: '#f0a254',
      },
      fontFamily: {
        sans: [
          'Inter',
          'system-ui',
          '-apple-system',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
