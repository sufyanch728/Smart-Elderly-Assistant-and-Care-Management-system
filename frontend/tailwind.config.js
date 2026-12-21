/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Core brand palette
        brand: {
          forest: '#18332f',
          teal: '#087f68',
          'teal-dark': '#066653',
          mint: '#d7eee7',
          canvas: '#f4f7f5',
          border: '#d4e0dc',
          muted: '#4a5d59',
        },
        // Semantic aliases preserved for existing components
        primary: '#087f68',
        primarydark: '#18332f',
        primarylight: '#d7eee7',
        accent: '#e6a229',
        danger: '#b93838',
        success: '#0f765a',
        warning: '#a16207',
        surface: '#ffffff',
        canvas: '#f4f7f5',
        ink: '#18332f',
        muted: '#4a5d59',
      },
      fontFamily: {
        sans: [
          'Inter',
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'Roboto',
          'Arial',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: '0 1px 2px rgba(24, 51, 47, 0.05), 0 1px 3px rgba(24, 51, 47, 0.04)',
        elevated: '0 8px 24px -8px rgba(24, 51, 47, 0.14)',
      },
    },
  },
  plugins: [],
};
