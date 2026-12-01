import js from '@eslint/js';
import globals from 'globals';

const sharedRules = {
  'no-unused-vars': [
    'warn',
    { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^_' },
  ],
  'no-empty': ['warn', { allowEmptyCatch: true }],
  eqeqeq: ['warn', 'smart'],
  'no-var': 'warn',
  // `let d; d = fn(d)` is intentional when callbacks capture the variable
  // before assignment completes, so respect read-before-assign here.
  'prefer-const': ['warn', { ignoreReadBeforeAssign: true }],
};

export default [
  {
    ignores: ['node_modules/**', '.verify-tmp/**', 'dist/**', '**/*.min.js'],
  },
  js.configs.recommended,

  // Node-side code (Express server, DB, libs, Vercel entry).
  {
    files: ['server.js', 'lib/**/*.js', 'db/**/*.js', 'api/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: sharedRules,
  },

  // Browser code. Scripts share globals across files (API, SBBlocks, toast, ...),
  // so undefined-global checks are disabled here; per-file syntax/style rules stay on.
  {
    files: ['public/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.serviceworker },
    },
    rules: {
      ...sharedRules,
      'no-undef': 'off',
      'no-redeclare': 'off',
    },
  },

  // Service worker uses worker-specific globals.
  {
    files: ['public/sw.js'],
    languageOptions: {
      globals: { ...globals.serviceworker },
    },
  },
];
