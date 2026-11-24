/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        pixel: ['"Press Start 2P"', 'monospace'],
        body: ['VT323', 'monospace'],
      },
      colors: {
        night: '#14102a',
        night2: '#1d1838',
        copycat: '#c084fc',
        cream: '#f3e9d2',
        lantern: '#f59e0b',
        cipher: '#22d3ee',
      },
    },
  },
  plugins: [],
}
