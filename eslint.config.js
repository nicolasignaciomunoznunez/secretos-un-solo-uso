import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  { ignores: ['**/dist/', '**/node_modules/'] },
  js.configs.recommended,
  { rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  { files: ['**/*.js'], languageOptions: { globals: globals.node } },
  { files: ['packages/**/*.js'], languageOptions: { globals: globals['shared-node-browser'] } },
  {
    files: ['web/src/**/*.{js,jsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: reactHooks.configs.recommended.rules,
  },
];
