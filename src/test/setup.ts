import { configure } from '@testing-library/react'

// Vitest global setup.
//
// jsdom (as wired here) doesn't provide a working `localStorage`: Node 22 ships
// an experimental global `localStorage` that shadows jsdom's and is inert unless
// the process is started with `--localstorage-file`. Rather than couple the test
// run to that flag, install a small in-memory Storage shim so the daily-result /
// streak persistence (`src/lib/progress.ts`) is testable and deterministic.

class MemoryStorage implements Storage {
  private store = new Map<string, string>()

  get length(): number {
    return this.store.size
  }
  clear(): void {
    this.store.clear()
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }
  // For Storage-interface compliance only — nothing in the suite calls key().
  // Map iterates in insertion order (the spec leaves Storage order to the UA).
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null
  }
  removeItem(key: string): void {
    this.store.delete(key)
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value))
  }
}

Object.defineProperty(globalThis, 'localStorage', {
  value: new MemoryStorage(),
  configurable: true,
  writable: true,
})

// No test may pass or fail on how long it took. Testing Library's `findBy*`
// and `waitFor` give up after one second by default, which is a verdict on the
// runner, not on the code: the same tree runs several times slower on one CI
// runner than on another. A wait that is going to succeed returns as soon as
// it does, so a long limit costs nothing on a passing run. Kept below the 30 s
// test limit so a wait that fails reports what it was waiting for.
export const WAIT_MS = 20_000
configure({ asyncUtilTimeout: WAIT_MS })
