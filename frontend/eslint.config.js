import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      // Dashboard panels intentionally fetch external data in effects and toggle
      // local loading state around those requests. The React compiler rule is
      // too strict for this existing Vite SPA pattern.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  {
    // shadcn 생성 파일은 훅(useSidebar 등)을 컴포넌트와 함께 내보낸다 — 원본 그대로 둔다.
    files: ['src/components/ui/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
])
