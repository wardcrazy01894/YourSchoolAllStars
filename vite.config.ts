import { execSync } from 'child_process'
import { defineConfig, configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Served from a github.io PROJECT page (https://wardcrazy01894.github.io/
// YourSchoolAllStars/), so the base path must match the repo name or every
// asset URL 404s. If a custom domain is added later, change this back to '/'.
// (`vitest/config` re-exports vite's defineConfig and adds the typed `test` key.)

function getBuildHash(): string {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim()
  } catch {
    return 'dev'
  }
}

const BUILD_HASH = getBuildHash()

export default defineConfig({
  base: '/YourSchoolAllStars/',
  plugins: [
    react(),
    {
      // Emit /version.json so the client can detect a new deploy on tab focus.
      name: 'version-json',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ hash: BUILD_HASH }),
        })
      },
    },
  ],
  define: {
    'import.meta.env.VITE_BUILD_HASH': JSON.stringify(BUILD_HASH),
  },
  test: {
    environment: 'jsdom',
    // jsdom in this toolchain doesn't expose `localStorage` (Node 22's
    // experimental global shadows it and is inert without --localstorage-file),
    // so the persistence tests need an in-memory Storage shim — see the setup.
    setupFiles: ['./src/test/setup.ts'],
    exclude: [...configDefaults.exclude, '**/.claude/worktrees/**'],
    // Thirty seconds a test, not the default five. A limit is here to
    // stop a test that has hung, never to judge one that is slow: the same
    // tree runs several times slower on one CI runner than on another, and a
    // test that passed its pull request must pass again on main and in the
    // deploy (WhereHePlay lost a deploy to the default on 2026-12-22).
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // One more go for a test that hit the limit, and only for that: a real
    // failure is never retried, so retrying cannot hide a wrong answer.
    retry: { count: 1, condition: /timed out in \d+ms/ },
  },
})
