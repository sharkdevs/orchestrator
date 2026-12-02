import js from '@eslint/js';

export default [
  js.configs.recommended,
  {
    files: ['test/**/*.mjs'],
    languageOptions: { globals: { structuredClone: 'readonly' } }
  },
  {
    files: ['src/**/*.mjs'],
    rules: {
      'no-restricted-globals': ['error', 'fetch', 'process', 'console'],
      'no-restricted-imports': ['error', {
        patterns: ['node:*', 'https:*', 'http:*']
      }]
    }
  }
];
