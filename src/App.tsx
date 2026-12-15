import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import confetti from 'canvas-confetti'
import { honorBadges, HONOR_LEGEND } from './lib/honors'
import {
  BBALL_POSITIONS,
  windowLabel,
  eligiblePositions,
  FB_SLOTS,
  FB_OFF_POSITIONS,
  FB_DEF_POSITIONS,
} from './types'
import type {
  BballPlayer,
  BballPosition,
  BballSeason,
  BballStats,
  YearWindow,
  FbPlayer,
  FbPosition,
  FbSeason,
  FbStats,
} from './types'
import {
  getSchool,
  applyTheme,
  DEFAULT_SCHOOL_ID,
  SCHOOLS,
  type School,
  type Theme,
} from './schools'
import {
  buildFullPool,
  buildSchoolWheels,
  generateFullSpins,
  power5OfFull,
  FULL_BBALL_ID,
  FULL_FB_ID,
  type FullPlayer,
  type EraSpin,
} from './lib/full'
import {
  buildFullFbPool,
  buildFbSchoolWheels,
  power5OfFullFb,
  type FullFbPlayer,
} from './lib/full-football'
import { buildRollingWindows, datasetMaxYear } from './lib/windows'
import {
  DAILY_BBALL_ERAS,
  getDateKey,
  isValidDateKey,
  seedFor,
  generateSpins,
} from './lib/daily'
import {
  initDraft,
  draftToSlot,
  skip,
  canSkip,
  safeSkipsLeft,
  isComplete,
  isPickable,
  currentWindow,
  playersThisEra,
  eligibleOpenSlots,
  type DraftState,
} from './lib/game'
import {
  playerRating,
  bestSeason,
  seasonForWindow,
  recordLabel,
  BBALL_GAMES,
} from './lib/rating'
import {
  evaluateRoster,
  savedDailyFrom,
  rosterFromSaved,
  teamStatTotals,
  windowByPosition,
} from './lib/result'
import {
  loadDaily,
  loadStreak,
  saveDailyResult,
  displayStreak,
  isOfficialPlay,
  resetProgressForSignOut,
  EMPTY_STREAK,
  type Streak,
  type SavedDaily,
} from './lib/progress'
import {
  accountsEnabled,
  loadAccount,
  logout,
  saveAccount,
  type Account,
} from './lib/account'
import { syncProgress, type SyncResult } from './lib/sync'
import { AccountContext, useAccountUi, type AccountUi } from './account-context'
import { AccountButton } from './AccountButton'
import { AccountDialog } from './AccountDialog'
import {
  submitDaily,
  readStanding,
  formatStanding,
  leaderboardEnabled,
  type Standing,
} from './lib/leaderboard'
import { LeaderboardPanel } from './Leaderboard'
import { buildShareString, buildFbShareString } from './lib/share'
import { buildReelPlan, buildIndexReelPlan } from './lib/reel'
import type { ReelPlan } from './lib/reel'
import {
  initFbDraft,
  draftToSlot as fbDraftToSlot,
  currentSide as fbCurrentSide,
  currentFbWindow,
  fbEraProgress,
  isFbComplete,
  isPickable as fbIsPickable,
  eligibleOpenSlots as fbEligibleOpenSlots,
  playersThisEra as fbPlayersThisEra,
  fewerNamesForGroup,
  canRespin as fbCanRespin,
  respin as fbRespin,
  type FbDraftState,
} from './lib/football-game'
import {
  FB_DRAFT_ROUNDS,
  FB_RESPINS_PER_SIDE,
  fbEraSequences,
  fbWindows,
} from './lib/football'
import {
  fbPlayerRating,
  fbSeasonForWindow,
  fbBestSeason,
  FB_GAMES,
} from './lib/football-rating'
import {
  fbEvaluate,
  fbSavedDailyFrom,
  fbRosterFromSaved,
  fbWindowBySlot,
} from './lib/football-result'
import { setupAutoUpdate } from './lib/version'
import {
  getMode,
  isGameMode,
  modesForSport,
  sportOffersMode,
  randomSeed,
  DEFAULT_MODE,
  type GameMode,
  type ModeConfig,
} from './lib/modes'
import {
  getSport,
  isSportId,
  sportsForSchool,
  sportPlayableForSchool,
  type SportConfig,
} from './lib/sports'

const GAMES = BBALL_GAMES

/** Spin duration (ms). Kept in sync with the wheel's CSS deceleration. */
const SPIN_MS = 2600

// ── Full games ────────────────────────────────────────────────────────────────
// The two cross-school home cards use sentinel "school" ids (FULL_BBALL_ID /
// FULL_FB_ID, lib/full.ts). They aren't real `School`s (no single dataset), so
// routing special-cases them before the normal school → sport → mode flow.

/** Neutral multi-school theme for the Full games (no single school's colors). */
const FULL_THEME: Theme = {
  brand: '#1f2933',
  brand2: '#323f4b',
  accent: '#f0b429',
  ink: '#0b1118',
}

/**
 * A synthetic `School` so Full Basketball can reuse `ModeMenu` (which is keyed on
 * `school.id`/`name`/`theme`). It has no `basketball` dataset of its own — the
 * combined pool is built from every live school in `FullGame` — but it carries the
 * sentinel id used for its own daily lock + streak namespace.
 */
const FULL_BBALL_SCHOOL: School = {
  id: FULL_BBALL_ID,
  name: 'Full Basketball',
  short: 'Full',
  mascot: 'All Schools',
  emoji: '🏀',
  theme: FULL_THEME,
  hasFootball: false,
  power5: true,
  available: true,
}

/** Full Football's synthetic `School` — same sentinel pattern as Full Basketball.
 *  Its combined pool is built from every school with a REAL football dataset in
 *  `FullFbGame`; it owns the `full-football` daily lock + streak namespace. */
const FULL_FB_SCHOOL: School = {
  id: FULL_FB_ID,
  name: 'Full Football',
  short: 'Full',
  mascot: 'All Schools',
  emoji: '🏈',
  theme: FULL_THEME,
  hasFootball: true,
  power5: true,
  available: true,
}

/** schoolId → display metadata (name + emoji) for Full era labels and per-pick tags. */
const SCHOOL_META = new Map(
  SCHOOLS.map((s) => [s.id, { name: s.name, emoji: s.emoji }]),
)

/** "Michigan Football" — but a Full sentinel already names its sport, so don't
 *  double it ("Full Football Football" / "Full Basketball Basketball"). */
function schoolSportLabel(school: School, sport: SportConfig): string {
  return school.name.endsWith(sport.name)
    ? school.name
    : `${school.name} ${sport.name}`
}

/** The per-pick origin tag for a drafted player, if it carries school provenance
 *  (a `FullPlayer` / `FullFbPlayer` in the Full games). Plain single-school picks
 *  return null. */
function schoolTagOf(
  p: BballPlayer | FbPlayer,
): { name: string; emoji: string } | null {
  const id = (p as Partial<FullPlayer | FullFbPlayer>).schoolId
  return id ? (SCHOOL_META.get(id) ?? null) : null
}

/** Reel geometry for an era spin: a chronological wheel of era start years that
 *  lands on `targetYear`. Memoized so the plan stays stable across the spin's
 *  re-renders — a fresh plan mid-spin would restart the scroll.
 *
 *  This lives in its own hook rather than inline in `Playing`/`FbPlaying` on
 *  purpose. Inline, `targetYear` is `currentWindow(state)?.start`, and that
 *  window object is later handed to `seasonFor(...)`; the React Compiler can't
 *  see inside that call, so it must assume the window (and anything aliasing it)
 *  may be mutated afterwards and gives up on the component
 *  (`react-hooks/preserve-manual-memoization`). Taking the year as a plain
 *  parameter severs the alias, and both call sites stop duplicating the memo.
 */
function useReelPlan(
  wheel: YearWindow[],
  targetYear: number | null,
): ReelPlan | null {
  return useMemo(
    () => (targetYear === null ? null : buildReelPlan(wheel, targetYear)),
    [wheel, targetYear],
  )
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** Subscribe to OS-level reduced-motion changes. Module-level (not inline) so the
 *  reference is stable — a fresh function each render would resubscribe forever.
 *  `matchMedia` can be absent (old browsers, and jsdom before 31.1), so every
 *  access is optional. */
function subscribeReducedMotion(onChange: () => void): () => void {
  const mq = window.matchMedia?.(REDUCED_MOTION_QUERY)
  mq?.addEventListener('change', onChange)
  return () => mq?.removeEventListener('change', onChange)
}

function readReducedMotion(): boolean {
  return window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false
}

/** The user's reduced-motion preference. `useSyncExternalStore` is React's
 *  designated way to read browser state: it's safe to call during render (the
 *  old `useRef(...).current` read was not — see issue #69) and, as a bonus, the
 *  value now tracks the OS setting instead of freezing at mount. */
function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion)
}

type StatKey = keyof BballStats
const STAT_COLS: { key: StatKey; label: string }[] = [
  { key: 'pts', label: 'PTS' },
  { key: 'reb', label: 'REB' },
  { key: 'ast', label: 'AST' },
  { key: 'stl', label: 'STL' },
  { key: 'blk', label: 'BLK' },
]

/** The season to show/rate for a player, given the era they're seen in. */
function seasonFor(p: BballPlayer, w?: YearWindow): BballSeason | null {
  return w ? seasonForWindow(p, w) : bestSeason(p)
}

/** Stat cell: a missing (unpublished) value shows as an em dash, not 0.0. */
function fmtStat(season: BballSeason | null, key: StatKey): string {
  const v = season?.stats[key]
  return v === undefined ? '—' : v.toFixed(1)
}

/** Year chip from a season, e.g. "'13"; em dash when there's no season. */
function fmtYear(season: BballSeason | null): string {
  return season ? `'${String(season.year).slice(2)}` : '—'
}

const SCHOOL_STORAGE_KEY = 'ysas:school'

function param(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name)
}

function activeDateKey(): string {
  const q = param('date')
  if (q && isValidDateKey(q)) return q
  return getDateKey()
}

/** True when the page was opened on a `?date=` playtest link. */
function isPlaytestDate(): boolean {
  const q = param('date')
  return !!q && isValidDateKey(q)
}

/** True for a routable school id — a live `School` OR a Full-game sentinel. */
function isRoutableSchoolId(id: string | null | undefined): boolean {
  return (
    id === FULL_BBALL_ID ||
    id === FULL_FB_ID ||
    (!!id && !!getSchool(id)?.available)
  )
}

function initialSchoolId(): string | null {
  const q = param('school')
  if (isRoutableSchoolId(q)) return q
  const saved = localStorage.getItem(SCHOOL_STORAGE_KEY)
  if (isRoutableSchoolId(saved)) return saved
  return null
}

function initialModeId(): GameMode | null {
  const q = param('mode')
  return isGameMode(q) ? q : null
}

function initialSportId(): string | null {
  const q = param('sport')
  return isSportId(q) ? q : null
}

/**
 * Counters the account sync bumps so mounted screens re-read localStorage
 * (their state is seeded from it once, in useState initializers): `all` on any
 * change (the mode menu's streak chips), `reset` when the device's progress
 * was wiped (sign-out), and one per game whose streak or saved daily changed.
 * A game's counters are part of its React key, so ONLY that game remounts — a
 * draft in progress in another game, or a free-play result, is left alone.
 */
interface Epochs {
  all: number
  reset: number
  games: Record<string, number>
}

/**
 * The app shell: the optional account (lib/account.ts) around the game's
 * screens. Owns the sign-in, the account dialog (an overlay — the screens stay
 * mounted underneath, hidden) and the cross-device sync (lib/sync.ts), which
 * runs on load, on signing in, and whenever the tab comes back.
 */
export default function App() {
  const [account, setAccount] = useState<Account | null>(() =>
    accountsEnabled() ? loadAccount() : null,
  )
  const [accountOpen, setAccountOpen] = useState(false)
  const [epochs, setEpochs] = useState<Epochs>({ all: 0, reset: 0, games: {} })
  const [syncAsk, setSyncAsk] = useState(0)

  function applySync(r: SyncResult, token: string) {
    if (r.status === 'signed-out') {
      // The server ended this session (signed out elsewhere, or pushed out by
      // newer sign-ins): carry on anonymously. Progress stays on the device.
      saveAccount(null)
      setAccount((a) => (a?.token === token ? null : a))
      return
    }
    if (r.status !== 'ok') return
    const { username, name } = r
    if (username && name)
      setAccount((a) => {
        if (!a || a.token !== token) return a
        if (a.username === username && a.name === name) return a
        const next = { ...a, username, name }
        saveAccount(next)
        return next
      })
    if (r.reset || r.changed.length > 0)
      setEpochs((e) => ({
        all: e.all + 1,
        reset: e.reset + (r.reset ? 1 : 0),
        games: {
          ...e.games,
          ...Object.fromEntries(
            r.changed.map((g) => [g, (e.games[g] ?? 0) + 1]),
          ),
        },
      }))
  }

  const token = account?.token
  const username = account?.username
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) setSyncAsk((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  useEffect(() => {
    if (!token || !username) return
    // No "is this effect still live?" guard on purpose: the sync writes
    // localStorage whatever happens to this effect, so the screens must be
    // told to re-read it even if a newer sync has since started.
    void syncProgress({ token, username }).then((r) => applySync(r, token))
  }, [token, username, syncAsk])

  function changeAccount(next: Account) {
    saveAccount(next)
    setAccount(next)
  }

  /**
   * Sign out. The streaks and finished days here are the account's, so the
   * device goes back to a fresh anonymous player (progress.ts:
   * resetProgressForSignOut says why) — but first the account gets whatever
   * only this device has (a day finished offline, a streak the server
   * missed). If the server can't be reached for that, nothing is wiped unless
   * the player insists (`force`).
   */
  async function signOut(force: boolean): Promise<'done' | 'unsaved'> {
    if (!account) return 'done'
    const r = await syncProgress({
      token: account.token,
      username: account.username,
    })
    if (r.status === 'offline' && !force) return 'unsaved'
    if (r.status === 'signed-out') {
      // The server had already ended this session, so nothing could be saved
      // to the account: drop the sign-in but KEEP the device's progress (the
      // same outcome as the sync finding a dead session on load).
      saveAccount(null)
      setAccount(null)
      return 'done'
    }
    // Best effort: with no connection the session lingers on the server, but
    // this device is signed out either way.
    await logout(account.token)
    saveAccount(null)
    setAccount(null)
    resetProgressForSignOut()
    setEpochs((e) => ({ ...e, all: e.all + 1, reset: e.reset + 1 }))
    return 'done'
  }

  const closeAccount = useCallback(() => setAccountOpen(false), [])
  const ui = useMemo<AccountUi | null>(
    () =>
      accountsEnabled() ? { account, open: () => setAccountOpen(true) } : null,
    [account],
  )

  return (
    <AccountContext.Provider value={ui}>
      {/* Hidden, not unmounted, while the dialog is open: a draft in progress
          must survive a trip to the account screen. */}
      <div style={{ display: accountOpen ? 'none' : 'contents' }}>
        <Screens epochs={epochs} />
      </div>
      {accountOpen && (
        <AccountDialog
          account={account}
          onChange={changeAccount}
          onSignOut={signOut}
          onClose={closeAccount}
        />
      )}
    </AccountContext.Provider>
  )
}

function Screens({ epochs }: { epochs: Epochs }) {
  /** The remount key for one game: its identity + the sync counters. */
  const keyFor = (school: string, sport: string, mode: GameMode) => {
    const id = `${school}:${sport}:${mode}`
    return `${id}:${epochs.reset}:${epochs.games[id] ?? 0}`
  }
  const [schoolId, setSchoolId] = useState<string | null>(initialSchoolId)
  const [sportId, setSportId] = useState<string | null>(initialSportId)
  const [modeId, setModeId] = useState<GameMode | null>(initialModeId)
  // The Full sentinels aren't real `School`s; substitute their synthetic
  // descriptors so the theme effect + any school-typed consumer stay well-typed.
  const isFull = schoolId === FULL_BBALL_ID
  const isFullFb = schoolId === FULL_FB_ID
  const school = isFull
    ? FULL_BBALL_SCHOOL
    : isFullFb
      ? FULL_FB_SCHOOL
      : getSchool(schoolId ?? DEFAULT_SCHOOL_ID)!

  useEffect(() => {
    applyTheme(school.theme)
  }, [school])

  useEffect(() => setupAutoUpdate(), [])

  function chooseSchool(id: string) {
    localStorage.setItem(SCHOOL_STORAGE_KEY, id)
    setSchoolId(id)
  }

  // Each step back clears the steps below it so the flow can't keep a stale
  // deeper selection (e.g. switching school must drop the chosen sport + mode).
  function backToSports() {
    setModeId(null)
    setSportId(null)
  }
  function switchSchool() {
    setModeId(null)
    setSportId(null)
    setSchoolId(null)
  }

  // Flow: school → sport → mode → game. A sport that isn't playable for this
  // school routes to a "coming soon" screen rather than a half-built draft. Today
  // that's football everywhere but Michigan (it's the only school with a curated
  // football dataset), plus any future not-yet-`available` sport.
  if (!schoolId) return <Picker onPick={chooseSchool} />
  // Full Basketball is implicitly basketball (no sport step): jump straight from
  // the home card to the mode menu (the same 4 modes, incl. Daily IQ) → FullGame.
  // It owns the `full-basketball` daily lock + streak namespace via PR 2.
  if (isFull) {
    const bball = getSport('basketball')
    if (!modeId || !sportOffersMode('basketball', modeId))
      return (
        <ModeMenu
          key={epochs.all}
          school={FULL_BBALL_SCHOOL}
          sport={bball}
          onPick={setModeId}
          onBackToSports={switchSchool}
          onSwitchSchool={switchSchool}
        />
      )
    return (
      <FullGame
        key={keyFor(FULL_BBALL_ID, 'basketball', modeId)}
        sport={bball}
        mode={getMode(modeId)}
        onExitToModes={() => setModeId(null)}
        onSwitchSchool={switchSchool}
      />
    )
  }
  // Full Football mirrors Full Basketball: implicitly football (no sport step),
  // home card → mode menu (incl. Gridiron IQ) → FullFbGame. It owns the
  // `full-football` daily lock + streak namespace.
  if (isFullFb) {
    const fb = getSport('football')
    if (!modeId || !sportOffersMode('football', modeId))
      return (
        <ModeMenu
          key={epochs.all}
          school={FULL_FB_SCHOOL}
          sport={fb}
          onPick={setModeId}
          onBackToSports={switchSchool}
          onSwitchSchool={switchSchool}
        />
      )
    return (
      <FullFbGame
        key={keyFor(FULL_FB_ID, 'football', modeId)}
        sport={fb}
        mode={getMode(modeId)}
        onExitToModes={() => setModeId(null)}
        onSwitchSchool={switchSchool}
      />
    )
  }
  if (!sportId)
    return (
      <SportMenu
        school={school}
        onPick={setSportId}
        onSwitchSchool={switchSchool}
      />
    )
  const sport = getSport(sportId)
  // Coming-soon when the sport isn't playable FOR THIS SCHOOL — either it's not
  // globally available yet, or the school carries no dataset for it (every school
  // but Michigan fields football but has no curated football data yet).
  if (!sportPlayableForSchool(school, sport.id))
    return (
      <SportComingSoon
        school={school}
        sport={sport}
        onBack={backToSports}
        onSwitchSchool={switchSchool}
      />
    )
  // Fall through to the menu when there's no mode OR the mode isn't one THIS sport
  // offers. `isGameMode` (in initialModeId) only validates that a `?mode=` param is
  // some real mode — not that the chosen sport offers it — so a cross-sport URL like
  // ?sport=basketball&mode=gridiron-iq would otherwise skip the menu and mislabel
  // the header + share with the other sport's mode. `sportOffersMode` is the gate.
  if (!modeId || !sportOffersMode(sport.id, modeId))
    return (
      <ModeMenu
        key={epochs.all}
        school={school}
        sport={sport}
        onPick={setModeId}
        onBackToSports={backToSports}
        onSwitchSchool={switchSchool}
      />
    )
  // key=school:sport:mode makes the remount explicit: Game's useState
  // initializers (seed/phase/state/streak) all derive from the chosen sport +
  // mode + loaded save, so any of those changing must start a fresh Game. The
  // account sync's counters ride along (keyFor), so a streak or a finished day
  // that arrived from another device is picked up the same way.
  // Football has its own parallel game component (12-man, two-phase draft, record
  // out of 16) so the live basketball flow stays untouched.
  const gameKey = keyFor(school.id, sport.id, modeId)
  if (sport.id === 'football')
    return (
      <FbGame
        key={gameKey}
        school={school}
        sport={sport}
        mode={getMode(modeId)}
        onExitToModes={() => setModeId(null)}
        onSwitchSchool={switchSchool}
      />
    )
  return (
    <Game
      key={gameKey}
      school={school}
      sport={sport}
      mode={getMode(modeId)}
      onExitToModes={() => setModeId(null)}
      onSwitchSchool={switchSchool}
    />
  )
}

/** The one page footer every screen shares: the fan-project disclaimer
 *  (`subject` = who we are not affiliated with) and, last, the studio credit. */
export function SiteFooter({ subject }: { subject: string }) {
  return (
    <footer className="footer">
      <div>
        An independent fan project. Not affiliated with or endorsed by {subject}
        . Player data curated from public sources.
      </div>
      <div>
        <AccountButton quiet />
      </div>
      <div>
        <a
          className="studio-credit"
          href="https://spicyals.com"
          target="_blank"
          rel="noopener"
        >
          A Spicy Al Software Solution
        </a>
      </div>
    </footer>
  )
}

function Picker({ onPick }: { onPick: (id: string) => void }) {
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">🏆</span>
          <div>
            YourSchoolAllStars
            <small>Pick your school</small>
          </div>
        </div>
        <div className="topbar-actions">
          <AccountButton />
        </div>
      </header>
      <section className="hero" style={{ paddingBottom: 8 }}>
        <h1>Build your school's all-time team.</h1>
        <p>
          Spin a 4-year window, draft your starting roster, and see how close to
          a perfect season you can get. Choose a school to start.
        </p>
      </section>
      <div className="picker">
        {/* Cross-school games first: draft from EVERY school, team + era spun
            together. */}
        {[
          { id: FULL_BBALL_ID, emoji: '🏀', name: 'Full Basketball' },
          { id: FULL_FB_ID, emoji: '🏈', name: 'Full Football' },
        ].map((full) => (
          <div
            key={full.id}
            className="school-card"
            style={{
              background: `linear-gradient(160deg, ${FULL_THEME.brand}, ${FULL_THEME.brand2})`,
              boxShadow: `inset 0 0 0 2px ${FULL_THEME.accent}55`,
            }}
            onClick={() => onPick(full.id)}
            role="button"
          >
            <div
              className="crest"
              style={{ background: FULL_THEME.accent, color: FULL_THEME.brand }}
            >
              {full.emoji}
            </div>
            <div className="sc-name">{full.name}</div>
            <div className="sc-mascot">All schools · any era</div>
          </div>
        ))}
        {SCHOOLS.map((s) => (
          <div
            key={s.id}
            className={`school-card${s.available ? '' : ' soon'}`}
            style={{
              background: `linear-gradient(160deg, ${s.theme.brand}, ${s.theme.brand2})`,
              boxShadow: s.available
                ? `inset 0 0 0 2px ${s.theme.accent}55`
                : 'none',
            }}
            onClick={() => s.available && onPick(s.id)}
            role={s.available ? 'button' : undefined}
            aria-disabled={!s.available}
          >
            {!s.available && <span className="soon-chip">Coming soon</span>}
            <div
              className="crest"
              style={{ background: s.theme.accent, color: s.theme.brand }}
            >
              {s.emoji}
            </div>
            <div className="sc-name">{s.name}</div>
            <div className="sc-mascot">{s.mascot}</div>
          </div>
        ))}
      </div>
      <SiteFooter subject="any university" />
    </div>
  )
}

function SportMenu({
  school,
  onPick,
  onSwitchSchool,
}: {
  school: School
  onPick: (id: string) => void
  onSwitchSchool: () => void
}) {
  // Only the sports this school actually fields (football is hidden where
  // `hasFootball` is false). A sport the school can't play yet (no dataset —
  // football everywhere but Michigan) still shows, but as a disabled "coming
  // soon" card rather than a clickable one that would open an empty draft.
  const sports = sportsForSchool(school)
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{school.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>{school.name}</small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ School
          </button>
        </div>
      </header>
      <section className="hero" style={{ paddingBottom: 8 }}>
        <h1>{school.name}</h1>
        <p>Pick a sport.</p>
      </section>
      <div className="mode-menu">
        {sports.map((s) => {
          const playable = sportPlayableForSchool(school, s.id)
          return (
            <button
              key={s.id}
              className={`mode-card${playable ? '' : ' soon'}`}
              // `aria-disabled` (not native `disabled`) keeps a "coming soon"
              // card in the tab order so screen-reader users can still reach it
              // and hear the chip — it's non-clickable because `onClick` is a
              // no-op when not playable, not because it's removed from focus.
              aria-disabled={!playable}
              onClick={playable ? () => onPick(s.id) : undefined}
            >
              {!playable && <span className="soon-chip">Coming soon</span>}
              <span className="mode-emoji">{s.emoji}</span>
              <span className="mode-name">{s.name}</span>
              <span className="mode-blurb">{s.blurb}</span>
            </button>
          )
        })}
      </div>
      <SiteFooter subject={school.name} />
    </div>
  )
}

function SportComingSoon({
  school,
  sport,
  onBack,
  onSwitchSchool,
}: {
  school: School
  sport: SportConfig
  onBack: () => void
  onSwitchSchool: () => void
}) {
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{sport.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>
              {school.name} {sport.name}
            </small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onBack}>
            ← Sports
          </button>
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ School
          </button>
        </div>
      </header>
      <section className="hero">
        <span className="banner">
          {sport.emoji} {school.name} {sport.name}
        </span>
        <h1>{sport.name} is coming soon.</h1>
        <p>
          We're building the {school.name} {sport.name.toLowerCase()} draft — a
          per-season roster across the eras, sourced the same careful way as
          basketball. It isn't playable yet, and we won't ship fabricated stats
          to fake it.
        </p>
        <p className="muted">
          In the meantime, the {school.name} basketball game is live.
        </p>
        <button className="btn primary" onClick={onBack}>
          ← Back to sports
        </button>
      </section>
      <SiteFooter subject={school.name} />
    </div>
  )
}

export function ModeMenu({
  school,
  sport,
  onPick,
  onBackToSports,
  onSwitchSchool,
}: {
  school: School
  sport: SportConfig
  onPick: (id: GameMode) => void
  onBackToSports: () => void
  onSwitchSchool: () => void
}) {
  // Daily + Daily IQ + Classic are universal; the stats-hidden IQ mode is
  // sport-flavoured — basketball shows Hoops IQ, football shows Gridiron IQ.
  const modes = modesForSport(sport.id)
  // Each DAILY flow keeps its own lock + streak (Daily and Daily IQ are separate
  // one-shots). Read each here so every daily card can show ITS OWN streak —
  // read ONCE (side-effectful storage).
  // Shown as DISPLAY streaks: a lapsed one reads 0 days (storage keeps the old
  // count until the next play), so a card or the headline never claims a run
  // that can no longer be continued.
  const [streaks] = useState(
    () =>
      Object.fromEntries(
        modes
          .filter((m) => m.daily)
          .map((m) => [
            m.id,
            displayStreak(loadStreak(school.id, sport.id, m.id), getDateKey()),
          ]),
      ) as Record<string, Streak>,
  )
  // The headline is the LARGEST streak across every daily mode: the longest
  // current run and the highest best, whichever mode holds each (Alex's call).
  const headline = Object.values(streaks).reduce<Streak>(
    (acc, s) => ({
      current: Math.max(acc.current, s.current),
      max: Math.max(acc.max, s.max),
      lastDate: null,
    }),
    EMPTY_STREAK,
  )
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{sport.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>{schoolSportLabel(school, sport)}</small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onBackToSports}>
            ← Sports
          </button>
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ School
          </button>
        </div>
      </header>
      <section className="hero" style={{ paddingBottom: 8 }}>
        <h1>{schoolSportLabel(school, sport)}</h1>
        <p>Choose how you want to play.</p>
        <StreakChips streak={headline} />
      </section>
      <div className="mode-menu">
        {modes.map((m) => {
          // Every daily flow is a separate one-shot with an independent streak,
          // so each daily card carries its own chip (current + best); the
          // headline above is the largest across them. A mode never completed
          // (max 0) shows nothing; a lapsed streak shows "0 days" with the
          // best kept (displayStreak above).
          const s = m.daily ? (streaks[m.id] ?? EMPTY_STREAK) : undefined
          return (
            <button
              key={m.id}
              className="mode-card"
              onClick={() => onPick(m.id)}
            >
              <span className="mode-emoji">{m.emoji}</span>
              <span className="mode-name">{m.name}</span>
              <span className="mode-blurb">{m.blurb}</span>
              {s && s.max > 0 && (
                <span
                  className="streak-chip"
                  title="Your current streak in this mode · your best"
                >
                  🔥 {s.current} day{s.current === 1 ? '' : 's'} · 🏆 best{' '}
                  {s.max}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <SiteFooter
        subject={
          school.id === FULL_BBALL_ID || school.id === FULL_FB_ID
            ? 'any school'
            : school.name
        }
      />
    </div>
  )
}

function Game({
  school,
  sport,
  mode,
  onExitToModes,
  onSwitchSchool,
}: {
  school: School
  sport: SportConfig
  mode: ModeConfig
  onExitToModes: () => void
  onSwitchSchool: () => void
}) {
  // Memoized so its reference is stable across renders — it feeds the `windows`
  // useMemo below, which would otherwise recompute every render on a fresh `[]`.
  const players = useMemo(
    () => school.basketball?.players ?? [],
    [school.basketball],
  )
  const provisional = school.basketball?.provisional ?? false

  const dateKey = useMemo(() => activeDateKey(), [])
  // Daily mode shares ONE deterministic seed (same eras for everyone today);
  // Classic/Hoops IQ get a fresh random seed per game — and a new one on "play
  // again". State, not memo: playAgain mutates it to reshuffle the wheel.
  const [gameSeed, setGameSeed] = useState<number>(() =>
    mode.daily ? seedFor(dateKey, `${school.id}:${sport.id}`) : randomSeed(),
  )
  // Data-driven ROLLING wheel (#16): overlapping 4-year eras from 1994 up to the
  // dataset's most recent season, so the wheel grows itself as new seasons land
  // (no hand-maintained fixed block list). A data-less school yields no windows;
  // generateSpins then returns [] (dead-era safety net) rather than undefined spins.
  const windows = useMemo(() => {
    const maxYear = datasetMaxYear(players)
    return maxYear === null ? [] : buildRollingWindows(1994, maxYear, 4)
  }, [players])
  const spins = useMemo(
    () => generateSpins(gameSeed, DAILY_BBALL_ERAS, windows),
    [gameSeed, windows],
  )

  // The daily is a ONE-SHOT: if today's result is already saved, open straight to
  // the locked Results (reconstructed from the save) instead of letting them
  // replay. `?date=` playtest days hydrate the same way, per day. Read ONCE via a
  // useState initializer — it's a side-effectful localStorage read, not a derived
  // value, so it must not live in a useMemo (which React may recompute).
  // Only the DAILY is a one-shot with a persisted lock: load today's save so a
  // returning player opens straight to locked Results. Free-play modes never load
  // or save, so they always start fresh at the landing.
  const [savedToday] = useState(() =>
    mode.daily ? loadDaily(school.id, sport.id, dateKey, mode.id) : null,
  )

  const [phase, setPhase] = useState<'landing' | 'playing' | 'done'>(
    savedToday ? 'done' : 'landing',
  )
  const [state, setState] = useState<DraftState>(() =>
    savedToday ? rosterFromSaved(savedToday, players) : initDraft(spins),
  )
  const [streak, setStreak] = useState<Streak>(() =>
    loadStreak(school.id, sport.id, mode.id),
  )
  // Today's leaderboard standing — null until a submit returns (or always, when
  // the worker is off). A returning visit restores the cached submit so the
  // line survives a reload without re-POSTing.
  const [standing, setStanding] = useState<Standing | null>(() =>
    mode.daily ? readStanding(school.id, sport.id, mode.id, dateKey) : null,
  )
  // The persisted result for the locked view. Carries the EARNED wins/grade so a
  // returning player sees what they actually scored, even if the dataset's stats
  // were corrected since (the live re-rate would otherwise drift). Null until done.
  const [result, setResult] = useState<SavedDaily | null>(savedToday)
  // Already in the books on load (a returning visit), vs a fresh finish this
  // session — drives whether Results shows the "come back tomorrow" banner.
  const returning = savedToday !== null

  function start() {
    // Dead-era safety net (UI half): an empty wheel ⇒ no spins ⇒ an
    // already-complete draft that can never advance to Results. Don't enter the
    // playing phase at all — the Landing button is also disabled in this case.
    if (spins.length === 0) return
    setState(initDraft(spins))
    setPhase('playing')
  }

  function advance(next: DraftState) {
    setState(next)
    if (isComplete(next)) finish(next)
  }

  function finish(s: DraftState) {
    setPhase('done')
    const saved = savedDailyFrom(s, dateKey, GAMES, school.power5)
    setResult(saved)
    // Only the DAILY persists + advances the per-device streak. Free-play modes
    // (Classic / Hoops IQ) are replayable, so they neither save nor touch the
    // streak. saveDailyResult is idempotent and fail-safe; only a REAL play
    // (the page loaded on its date, even if it ends past midnight ET —
    // isOfficialPlay) moves
    // the streak — `?date=` playtest days save + lock but stay neutral.
    if (mode.daily) {
      const official = isOfficialPlay(dateKey, getDateKey(), isPlaytestDate())
      const updated = saveDailyResult(school.id, sport.id, saved, {
        advanceStreak: official,
        mode: mode.id,
      })
      setStreak(updated)
      // Best-effort: record the play server-side (worker/) and show the day's
      // standing. The worker reconciles its streak row with `seed` (the better
      // of the two wins) and returns it — adopt it (submitDaily also mirrors it
      // into localStorage). Non-official plays and an unset endpoint resolve
      // null and change nothing.
      void submitDaily({
        school: school.id,
        sport: sport.id,
        mode: mode.id,
        dateKey,
        score: saved.wins,
        strength: saved.strength ?? 0,
        seed: updated,
        official,
        saved,
        token: loadAccount()?.token,
      }).then((s) => {
        if (!s) return
        setStanding(s)
        if (s.streak) setStreak(s.streak)
      })
    }
    // Celebration is mode-agnostic on purpose: a great roster earns confetti in
    // Classic / Hoops IQ too, even though those don't save or touch the streak.
    if (
      saved.grade === 'PERFECT' ||
      saved.grade === 'HISTORIC' ||
      saved.grade === 'ELITE'
    ) {
      confetti({ particleCount: 140, spread: 75, origin: { y: 0.6 } })
    }
  }

  // Free-play replay: reshuffle to a fresh random wheel and start a new draft.
  // (Not offered for the daily — that's a one-shot; guard so a future refactor
  // that mis-wires the button can't silently bypass the daily lock.)
  function playAgain() {
    if (mode.daily) return
    const next = randomSeed()
    setGameSeed(next)
    setResult(null)
    setState(initDraft(generateSpins(next, DAILY_BBALL_ERAS, windows)))
    setPhase('playing')
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{sport.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>
              {school.name} {sport.name} · {mode.name}
              {provisional ? ' · provisional data' : ''}
            </small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onExitToModes}>
            ← Modes
          </button>
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ School
          </button>
        </div>
      </header>

      {phase === 'landing' && (
        <Landing
          school={school}
          mode={mode}
          dateKey={dateKey}
          playable={spins.length > 0}
          streak={streak}
          onStart={start}
        />
      )}
      {phase === 'playing' && (
        <Playing
          players={players}
          state={state}
          wheel={windows}
          hideStats={mode.hideStats}
          power5Of={() => school.power5}
          onAdvance={advance}
        />
      )}
      {phase === 'done' && (
        <Results
          school={school}
          mode={mode}
          state={state}
          dateKey={dateKey}
          streak={streak}
          standing={standing}
          saved={result}
          returning={returning}
          onPlayAgain={playAgain}
        />
      )}

      <SiteFooter subject={school.name} />
    </div>
  )
}

// ── Full Basketball ──────────────────────────────────────────────────────────
// Same draft flow as the single-school basketball Game, but every era spins BOTH
// a team and a window: a cross-school pool is scoped to the era's school each
// round, the spinner runs a two-phase (team → year) reel, and each starter is
// rated with its OWN school's power-5 flag (the non-power-5 haircut is per-player,
// never team-wide). It owns the `full-basketball` daily lock + streak namespace.
function FullGame({
  sport,
  mode,
  onExitToModes,
  onSwitchSchool,
}: {
  sport: SportConfig
  mode: ModeConfig
  onExitToModes: () => void
  onSwitchSchool: () => void
}) {
  const school = FULL_BBALL_SCHOOL
  // The cross-school pool and per-school era wheels derive from the live schools
  // once; they don't change during a session. Empty-data schools drop out in the
  // builders, so a dead era can never surface.
  const pool = useMemo(() => buildFullPool(SCHOOLS), [])
  const wheels = useMemo(() => buildSchoolWheels(SCHOOLS), [])

  const dateKey = useMemo(() => activeDateKey(), [])
  // Daily/Daily-IQ share ONE deterministic seed for today (same team+era sequence
  // for everyone); free-play modes get a fresh random seed per game. `seedFor`
  // ignores the mode, so Daily and Daily IQ naturally draw the same sequence.
  const [gameSeed, setGameSeed] = useState<number>(() =>
    mode.daily ? seedFor(dateKey, 'full:basketball') : randomSeed(),
  )
  const eras = useMemo<EraSpin[]>(
    () => generateFullSpins(gameSeed, DAILY_BBALL_ERAS, wheels),
    [gameSeed, wheels],
  )
  // The draft engine consumes a plain window list; eras[cursor] re-supplies the
  // school for that window, kept in lockstep with state.cursor.
  const spins = useMemo(() => eras.map((e) => e.window), [eras])

  const [savedToday] = useState(() =>
    mode.daily ? loadDaily(school.id, sport.id, dateKey, mode.id) : null,
  )
  const [phase, setPhase] = useState<'landing' | 'playing' | 'done'>(
    savedToday ? 'done' : 'landing',
  )
  const [state, setState] = useState<DraftState>(() =>
    savedToday ? rosterFromSaved(savedToday, pool) : initDraft(spins),
  )
  const [streak, setStreak] = useState<Streak>(() =>
    loadStreak(school.id, sport.id, mode.id),
  )
  // Today's leaderboard standing — null until a submit returns (or always, when
  // the worker is off). A returning visit restores the cached submit so the
  // line survives a reload without re-POSTing.
  const [standing, setStanding] = useState<Standing | null>(() =>
    mode.daily ? readStanding(school.id, sport.id, mode.id, dateKey) : null,
  )
  const [result, setResult] = useState<SavedDaily | null>(savedToday)
  const returning = savedToday !== null

  // This era's team: scope the surfaced pool + year wheel to its school, and
  // compute the team-reel landing index. Memoized on the school id so their
  // references stay stable across a spin's re-renders (a fresh array mid-spin
  // would restart the reel) and only change when the cursor advances.
  const eraSpin = eras[state.cursor] as EraSpin | undefined
  const eraSchoolId = eraSpin?.schoolId ?? null
  const eraWheel = useMemo(
    () =>
      eraSchoolId
        ? (wheels.find((w) => w.schoolId === eraSchoolId)?.windows ?? [])
        : [],
    [wheels, eraSchoolId],
  )
  const eraPool = useMemo(
    () => (eraSchoolId ? pool.filter((p) => p.schoolId === eraSchoolId) : pool),
    [pool, eraSchoolId],
  )
  const teamReel = useMemo(
    () =>
      wheels.map((w) => {
        const m = SCHOOL_META.get(w.schoolId)
        return { emoji: m?.emoji ?? '🏀', name: m?.name ?? w.schoolId }
      }),
    [wheels],
  )
  const teamTarget = useMemo(
    () =>
      eraSchoolId ? wheels.findIndex((w) => w.schoolId === eraSchoolId) : 0,
    [wheels, eraSchoolId],
  )
  const eraTag = useMemo(() => {
    if (!eraSchoolId) return undefined
    const m = SCHOOL_META.get(eraSchoolId)
    return { emoji: m?.emoji ?? '🏀', name: m?.name ?? eraSchoolId }
  }, [eraSchoolId])

  function start() {
    if (spins.length === 0) return
    setState(initDraft(spins))
    setPhase('playing')
  }

  function advance(next: DraftState) {
    setState(next)
    if (isComplete(next)) finish(next)
  }

  function finish(s: DraftState) {
    setPhase('done')
    // Per-player power-5: rate each starter on its OWN school's flag, so a
    // non-power-5 pick is dinged without touching its power-5 teammates.
    const saved = savedDailyFrom(s, dateKey, GAMES, power5OfFull)
    setResult(saved)
    if (mode.daily) {
      const official = isOfficialPlay(dateKey, getDateKey(), isPlaytestDate())
      const updated = saveDailyResult(school.id, sport.id, saved, {
        advanceStreak: official,
        mode: mode.id,
      })
      setStreak(updated)
      // Best-effort: record the play server-side (worker/) and show the day's
      // standing. The worker reconciles its streak row with `seed` (the better
      // of the two wins) and returns it — adopt it (submitDaily also mirrors it
      // into localStorage). Non-official plays and an unset endpoint resolve
      // null and change nothing.
      void submitDaily({
        school: school.id,
        sport: sport.id,
        mode: mode.id,
        dateKey,
        score: saved.wins,
        strength: saved.strength ?? 0,
        seed: updated,
        official,
        saved,
        token: loadAccount()?.token,
      }).then((s) => {
        if (!s) return
        setStanding(s)
        if (s.streak) setStreak(s.streak)
      })
    }
    if (
      saved.grade === 'PERFECT' ||
      saved.grade === 'HISTORIC' ||
      saved.grade === 'ELITE'
    ) {
      confetti({ particleCount: 140, spread: 75, origin: { y: 0.6 } })
    }
  }

  function playAgain() {
    if (mode.daily) return
    const next = randomSeed()
    setGameSeed(next)
    setResult(null)
    setState(
      initDraft(
        generateFullSpins(next, DAILY_BBALL_ERAS, wheels).map((e) => e.window),
      ),
    )
    setPhase('playing')
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{school.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>
              {school.name} · {mode.name}
            </small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onExitToModes}>
            ← Modes
          </button>
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ Home
          </button>
        </div>
      </header>

      {phase === 'landing' && (
        <Landing
          school={school}
          mode={mode}
          dateKey={dateKey}
          playable={spins.length > 0}
          streak={streak}
          onStart={start}
        />
      )}
      {phase === 'playing' && (
        <Playing
          players={eraPool}
          state={state}
          wheel={eraWheel}
          hideStats={mode.hideStats}
          power5Of={power5OfFull}
          onAdvance={advance}
          teamReel={teamReel}
          teamTarget={teamTarget}
          eraTag={eraTag}
          schoolTag={schoolTagOf}
        />
      )}
      {phase === 'done' && (
        <Results
          school={school}
          mode={mode}
          state={state}
          dateKey={dateKey}
          streak={streak}
          standing={standing}
          saved={result}
          returning={returning}
          onPlayAgain={playAgain}
          power5Of={power5OfFull}
          schoolTag={schoolTagOf}
        />
      )}

      <SiteFooter subject="any school" />
    </div>
  )
}

function StreakChips({ streak: stored }: { streak: Streak }) {
  if (stored.max === 0) return null // never completed a day — nothing to show
  // A lapsed streak reads 0 days (see displayStreak) — Landing and Results
  // pass the stored value, which only changes on a play.
  const streak = displayStreak(stored, getDateKey())
  return (
    <div className="streaks">
      <span className="streak-chip" title="Consecutive days played">
        🔥 {streak.current} day{streak.current === 1 ? '' : 's'}
      </span>
      <span className="streak-chip" title="Your longest streak">
        🏆 best {streak.max}
      </span>
    </div>
  )
}

function Landing({
  school,
  mode,
  dateKey,
  playable,
  streak,
  onStart,
}: {
  school: School
  mode: ModeConfig
  dateKey: string
  /** False when this school has no draftable wheel (no basketball data yet). */
  playable: boolean
  streak: Streak
  onStart: () => void
}) {
  const [showBoard, setShowBoard] = useState(false)
  return (
    <section className="hero">
      <span className="banner">
        {mode.daily
          ? `${mode.id === DEFAULT_MODE ? '🗓️ Daily Challenge' : `${mode.emoji} ${mode.name}`} · ${dateKey}`
          : `${mode.emoji} ${mode.name}`}
      </span>
      <h1>Build {school.name}'s all-time five.</h1>
      <p>
        {mode.daily
          ? 'Six eras spin in a fixed order today — the same for everyone. '
          : 'Six random eras spin, fresh every game. '}
        Draft a starting five (PG, SG, SF, PF, C): pick a player, then choose an
        open slot. You can <strong>skip one era</strong>. How close to a perfect{' '}
        <strong>40&ndash;0</strong> can you get?
      </p>
      {mode.hideStats && (
        <p className="muted">
          {mode.emoji} {mode.name}: stats, ratings, and award stars stay hidden
          while you draft — go on names alone. Stats and ratings reveal at the
          end.
        </p>
      )}
      {mode.daily && <StreakChips streak={streak} />}
      {playable ? (
        <button className="btn primary" onClick={onStart}>
          {mode.daily ? "▶ Play Today's Challenge" : `▶ Play ${mode.name}`}
        </button>
      ) : (
        <p className="muted">
          No {school.name} basketball data yet — check back soon.
        </p>
      )}
      {mode.daily && leaderboardEnabled() && (
        <button className="btn" onClick={() => setShowBoard((v) => !v)}>
          🏆 {showBoard ? 'Hide leaderboard' : "Today's leaderboard"}
        </button>
      )}
      {showBoard && (
        <LeaderboardPanel
          school={school.id}
          schoolLabel={school.short}
          sport="basketball"
          mode={mode.id}
          modeLabel={mode.name}
          dateKey={dateKey}
          games={GAMES}
          onClose={() => setShowBoard(false)}
        />
      )}
    </section>
  )
}

export function RosterRail({
  slots,
  windows,
  targetable,
  onPlace,
  hideRating,
  power5Of,
  schoolTag,
}: {
  slots: DraftState['slots']
  /** Era each filled slot was drafted from, so its rating matches the pick. */
  windows?: Partial<Record<BballPosition, YearWindow>>
  targetable?: BballPosition[]
  onPlace?: (pos: BballPosition) => void
  /** Hoops IQ: suppress the numeric rating while drafting (revealed at the end). */
  hideRating?: boolean
  /**
   * Per-player conference strength — false applies the non-power-5 rating
   * haircut to THAT player. REQUIRED (no default): an omitted resolver would
   * silently rate a non-power-5 player at full power-5 value. Single-school games
   * pass `() => school.power5`; Full Basketball resolves each player's own school.
   */
  power5Of: (player: BballPlayer) => boolean
  /** Full Basketball: the school each pick came from, shown as a small origin tag.
   *  Omitted (single-school games) → no tag. */
  schoolTag?: (player: BballPlayer) => { name: string; emoji: string } | null
}) {
  const targets = new Set(targetable ?? [])
  return (
    <div className="rail">
      {BBALL_POSITIONS.map((pos) => {
        const p = slots[pos]
        const isTarget = targets.has(pos)
        const tag = p ? (schoolTag?.(p) ?? null) : null
        return (
          <div
            key={pos}
            className={`slot ${p ? 'filled' : 'open'}${isTarget ? ' target' : ''}`}
            onClick={() => isTarget && onPlace?.(pos)}
            role={isTarget ? 'button' : undefined}
          >
            <div className="pos">{pos}</div>
            {p ? (
              <>
                <div className="pname">{p.name}</div>
                {tag && (
                  <div className="school-tag" title={tag.name}>
                    {tag.emoji} {tag.name}
                  </div>
                )}
                {!hideRating && (
                  <div className="prate">
                    {playerRating(p, windows?.[pos], power5Of(p))}
                  </div>
                )}
              </>
            ) : (
              <div className="pname muted">
                {isTarget ? 'tap to place' : '—'}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function Playing({
  players,
  state,
  wheel,
  hideStats,
  power5Of,
  onAdvance,
  teamReel,
  teamTarget,
  eraTag,
  schoolTag,
}: {
  players: BballPlayer[]
  state: DraftState
  /** The full rolling era wheel — the reel animation flashes labels from it. */
  wheel: YearWindow[]
  /** Hoops IQ: hide box-score numbers (year + stats + rating) while drafting. */
  hideStats: boolean
  /** Per-player conference strength — false applies the non-power-5 haircut to
   * that player. Single-school games pass `() => school.power5`. */
  power5Of: (player: BballPlayer) => boolean
  onAdvance: (s: DraftState) => void
  /**
   * Full Basketball: the ordered team wheel. When present the spin runs a
   * SEQUENTIAL two-phase reel — the team lands first, then the year. Omitted
   * (single-school games) → the single year reel, unchanged.
   */
  teamReel?: { emoji: string; name: string }[]
  /** Index in `teamReel` of THIS era's school (where the team reel lands). */
  teamTarget?: number
  /** Full Basketball: this era's school, labelled on the era bar. */
  eraTag?: { emoji: string; name: string }
  /** Full Basketball: per-pick origin tag, forwarded to the roster rail. */
  schoolTag?: (player: BballPlayer) => { name: string; emoji: string } | null
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reveal, setReveal] = useState(false)
  const [spinning, setSpinning] = useState(false)
  // `rolling` toggles the wheel's CSS transition on. Flipping it false→true AFTER
  // the reset frame is committed is what triggers the decelerating scroll (set it
  // true on mount and the column would jump to the target with no animation).
  const [rolling, setRolling] = useState(false)
  // Full Basketball spins two reels in sequence: 'team' lands the school, then
  // 'year' lands the era. 'idle' = single-school games (year reel only).
  const [spinPhase, setSpinPhase] = useState<'idle' | 'team' | 'year'>('idle')
  const timeoutRef = useRef<number | undefined>(undefined)
  const rafRef = useRef<number | undefined>(undefined)
  const reduced = usePrefersReducedMotion()
  const w = currentWindow(state)
  const era = playersThisEra(state, players)
  const selected = selectedId
    ? (era.find((p) => p.id === selectedId) ?? null)
    : null
  const targetSlots = selected ? eligibleOpenSlots(state, selected) : []
  const skipsLeft = safeSkipsLeft(state)

  // Geometry for this era's spin: a chronological wheel of era start years that
  // lands on w.start. Memoized on the target year so it stays stable across the
  // spin's re-renders (a fresh plan mid-spin would restart the scroll).
  const targetYear = w?.start ?? null
  const plan = useReelPlan(wheel, targetYear)
  // Full Basketball: geometry for the TEAM reel (phase 1). Present only when the
  // caller supplies a team wheel; single-school games leave it null and spin the
  // year reel alone. Memoized so it stays stable across the spin's re-renders.
  const teamPlan = useMemo(
    () =>
      teamReel && teamReel.length > 0
        ? buildIndexReelPlan(teamReel.length, teamTarget ?? 0)
        : null,
    [teamReel, teamTarget],
  )
  const twoPhase = teamPlan !== null
  // Each phase of a two-phase spin takes half the budget so the whole sequence
  // still lands in SPIN_MS; a single-phase spin uses the full budget.
  const phaseMs = twoPhase ? Math.round(SPIN_MS / 2) : SPIN_MS
  // Which strip the wheel is currently scrolling — team emojis during 'team',
  // era years otherwise. Its offset drives the translate.
  const activeOffset =
    spinPhase === 'team' ? (teamPlan?.offset ?? 0) : (plan?.offset ?? 0)

  // Group players by primary position. Normally sort within group by IN-WINDOW
  // points, but in Hoops IQ that would leak the hidden stat ranking — sort by name
  // instead so the order reveals nothing.
  const ptsIn = (p: BballPlayer) => seasonFor(p, w ?? undefined)?.stats.pts ?? 0
  const groups = BBALL_POSITIONS.map((pos) => ({
    pos,
    filled: state.slots[pos] !== null,
    players: era
      .filter((p) => p.position === pos)
      .sort((a, b) =>
        hideStats ? a.name.localeCompare(b.name) : ptsIn(b) - ptsIn(a),
      ),
  })).filter((g) => g.players.length > 0)

  function place(pos: BballPosition) {
    if (!selected) return
    onAdvance(draftToSlot(state, selected, pos))
    setSelectedId(null)
  }

  function selectPlayer(p: BballPlayer) {
    if (!isPickable(state, p)) return
    const slots = eligibleOpenSlots(state, p)
    if (slots.length === 1) {
      onAdvance(draftToSlot(state, p, slots[0]))
      setSelectedId(null)
    } else {
      setSelectedId(p.id) // multi-slot: let them choose in the rail
    }
  }

  // Each new era hides the pool until the player spins the reel for it. This is
  // React's "adjust state when a prop changes" pattern, NOT an effect: React
  // discards this render and immediately re-renders with the reset values, so
  // the stale `reveal` never reaches the DOM. An effect — even a layout one —
  // commits the stale render first, and the next era's pool flashes for a frame
  // (leaking the upcoming lineup). Guarded by the cursor compare, so it runs
  // once per era rather than every render.
  const [resetForCursor, setResetForCursor] = useState(state.cursor)
  if (resetForCursor !== state.cursor) {
    setResetForCursor(state.cursor)
    setReveal(false)
    setSpinning(false)
    setRolling(false)
    setSpinPhase('idle')
    setSelectedId(null)
  }

  // Timers/frames from the era we're leaving must not fire into the new one (a
  // late `setReveal(true)` would reveal a pool nobody spun for). Cleanup-only —
  // the reset above is not an effect's job. Still a LAYOUT effect so the clear
  // stays synchronous and pre-paint, exactly as before; a passive effect would
  // leave a frame in which a stale timer could still land.
  useLayoutEffect(() => {
    return () => {
      window.clearTimeout(timeoutRef.current)
      if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current)
    }
  }, [state.cursor])

  // Start one reel scroll: pin the column at the top with the transition OFF,
  // then enable it on the next committed frame so the browser animates from the
  // reset position instead of snapping to the target.
  function rollOnce() {
    setRolling(false)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => setRolling(true))
    })
  }

  function spin() {
    if (!w || spinning || reveal || !plan) return
    if (import.meta.env.DEV && !plan.found) {
      console.warn(`spin: target year ${targetYear} not on the wheel`)
    }
    // Honour prefers-reduced-motion: skip the scroll entirely and reveal at once.
    if (reduced) {
      setReveal(true)
      return
    }
    setSpinning(true)
    if (twoPhase) {
      // Phase 1: land the TEAM, then phase 2: land the YEAR, then reveal.
      setSpinPhase('team')
      rollOnce()
      timeoutRef.current = window.setTimeout(() => {
        setSpinPhase('year')
        rollOnce()
        timeoutRef.current = window.setTimeout(() => {
          setSpinning(false)
          setReveal(true)
        }, phaseMs)
      }, phaseMs)
    } else {
      setSpinPhase('idle')
      rollOnce()
      timeoutRef.current = window.setTimeout(() => {
        setSpinning(false)
        setReveal(true)
      }, phaseMs)
    }
  }

  return (
    <section>
      <RosterRail
        slots={state.slots}
        windows={windowByPosition(state.picks)}
        targetable={targetSlots}
        onPlace={place}
        hideRating={hideStats}
        power5Of={power5Of}
        schoolTag={schoolTag}
      />

      {!reveal ? (
        <div className="spinbar">
          <div className="wheel" aria-hidden="true">
            {/* Highlight the landing slot only once the wheel is moving, so no
                pre-spin cell sits under the band looking pre-selected. */}
            {rolling && <div className="wheel-band" />}
            <div
              className="wheel-col"
              style={{
                transform: `translateY(calc(var(--reel-cell) * ${
                  rolling ? -activeOffset : 0
                }))`,
                transition: rolling
                  ? `transform ${phaseMs - 80}ms cubic-bezier(0.1, 0.62, 0.22, 1)`
                  : 'none',
              }}
            >
              {/* Phase 1 (Full Basketball) scrolls the TEAM strip; otherwise the
                  era YEAR strip. The reveal of which team you landed on is the
                  point of the first reel, so it shows emoji + name. */}
              {spinPhase === 'team'
                ? (teamPlan?.cells ?? []).map((idx, i) => (
                    <div className="wheel-cell wheel-team" key={i}>
                      {teamReel?.[idx]?.emoji} {teamReel?.[idx]?.name}
                    </div>
                  ))
                : (plan?.cells ?? []).map((y, i) => (
                    <div className="wheel-cell" key={i}>
                      {y}
                    </div>
                  ))}
            </div>
          </div>
          <button
            className="btn primary"
            disabled={spinning || !w}
            onClick={spin}
          >
            {spinning
              ? spinPhase === 'team'
                ? 'Picking team…'
                : 'Spinning…'
              : `🎰 Spin era ${Math.min(state.cursor + 1, state.windows.length)} / ${state.windows.length}`}
          </button>
        </div>
      ) : (
        <>
          <div className="roundbar">
            <div className="era">
              {eraTag ? `${eraTag.emoji} ${eraTag.name} · ` : ''}
              {w ? windowLabel(w) : ''}
              <small>
                Era {Math.min(state.cursor + 1, state.windows.length)} /{' '}
                {state.windows.length}
              </small>
            </div>
            <button
              className="btn"
              disabled={!canSkip(state)}
              onClick={() => {
                setSelectedId(null)
                onAdvance(skip(state))
              }}
              title={
                skipsLeft > 0
                  ? 'Skip this era (advance to the next)'
                  : 'No skips left'
              }
            >
              ⏭ Skip era ({skipsLeft})
            </button>
          </div>

          {selected && (
            <div className="select-hint">
              Placing <strong>{selected.name}</strong> — tap a highlighted slot
              above.{' '}
              <button className="linkbtn" onClick={() => setSelectedId(null)}>
                cancel
              </button>
            </div>
          )}

          {/* Above the tables so it's seen before scrolling. No key in Hoops
              IQ (badges hidden there, and listing award tiers would only
              advertise what's being withheld), and none when no one in the
              pool is decorated — don't explain badges that can't appear. */}
          {!hideStats &&
            groups.some((g) =>
              g.players.some((p) => p.seasons.some((s) => s.honors.length > 0)),
            ) && <HonorKey />}

          {groups.map((g) => (
            <div className="pos-group" key={g.pos}>
              <div className="pos-group-head">
                <span className="pos-chip">{g.pos}</span>
                {g.filled && !g.players.some((p) => isPickable(state, p)) && (
                  <span className="filled-tag">{g.pos} slot filled</span>
                )}
              </div>
              <table className="pool">
                <thead>
                  <tr>
                    <th className="name">Player</th>
                    {/* Hoops IQ hides the box-score columns while drafting. */}
                    {!hideStats && <th>YR</th>}
                    {!hideStats &&
                      STAT_COLS.map((c) => <th key={c.key}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {g.players.map((p) => {
                    const pickable = isPickable(state, p)
                    const alt = eligiblePositions(p).filter(
                      (x) => x !== p.position,
                    )
                    const s = seasonFor(p, w ?? undefined)
                    return (
                      <tr
                        key={p.id}
                        className={`player${pickable ? '' : ' locked'}${selectedId === p.id ? ' selected' : ''}`}
                        onClick={() => selectPlayer(p)}
                      >
                        <td className="name">
                          {p.name}
                          {alt.length > 0 && (
                            <span className="alt-pos">+{alt.join('/')}</span>
                          )}
                          {/* Hoops IQ hides the badges entirely: they're a
                              strong "this player is good" tell, and the honor
                              strings embed the year (e.g. "All-American
                              (2003)") which would leak the hidden season via
                              the tooltip. */}
                          {!hideStats && s && <HonorBadges honors={s.honors} />}
                        </td>
                        {!hideStats && <td className="yr">{fmtYear(s)}</td>}
                        {!hideStats &&
                          STAT_COLS.map((c) => (
                            <td key={c.key}>{fmtStat(s, c.key)}</td>
                          ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
    </section>
  )
}

/** A player's award badges: distinct glyphs, most prestigious first, each with
 *  a hover tooltip (title) and the same text for screen readers (aria-label —
 *  emoji alone read poorly, and `title` isn't reliably announced). */
function HonorBadges({ honors }: { honors: string[] }) {
  return (
    <>
      {honorBadges(honors).map((b) => (
        <span
          key={b.emoji}
          className="honor"
          role="img"
          aria-label={`${b.label}: ${b.honors.join(', ')}`}
          title={`${b.label}: ${b.honors.join(', ')}`}
        >
          {b.emoji}
        </span>
      ))}
    </>
  )
}

/** Collapsible key explaining the award badges. Tooltips cover desktop hover,
 *  but touch devices have no hover — this is the mobile-reachable fallback. */
function HonorKey() {
  return (
    <details className="honor-key">
      <summary>🏆 What do the badges mean?</summary>
      <ul>
        {HONOR_LEGEND.map((e) => (
          <li key={e.emoji}>
            <span className="honor">{e.emoji}</span> {e.label}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function Results({
  school,
  mode,
  state,
  dateKey,
  streak,
  standing,
  saved,
  returning,
  onPlayAgain,
  power5Of,
  schoolTag,
}: {
  school: School
  mode: ModeConfig
  state: DraftState
  dateKey: string
  streak: Streak
  /** Today's anonymous leaderboard standing, when the worker returned one. */
  standing?: Standing | null
  /** The persisted result for this day; its EARNED wins/grade win over a re-rate. */
  saved: SavedDaily | null
  /** Already in the books on load (a returning visit) — shows the lock banner. */
  returning: boolean
  /** Free-play replay; only surfaced for non-daily modes. */
  onPlayAgain: () => void
  /**
   * Per-player conference strength. Omitted (single-school games) → the school's
   * own flag for every starter. Full Basketball passes a per-player resolver so
   * the non-power-5 haircut hits only the starters from non-power-5 schools.
   */
  power5Of?: (player: BballPlayer) => boolean
  /** Full Basketball: the school each starter came from, shown as an origin tag. */
  schoolTag?: (player: BballPlayer) => { name: string; emoji: string } | null
}) {
  const power5 = power5Of ?? (() => school.power5)
  // The live re-rate drives the per-row RTG table and team strength. But the
  // headline record + share use the EARNED wins/grade from the save when present:
  // a stats correction between play and replay must never rewrite what you scored.
  // (On a fresh finish, saved was just computed from this same state, so they match.)
  const live = evaluateRoster(state, GAMES, power5)
  const { ratingsByPosition, windowByPosition: winByPos } = live
  const strength = Math.round(live.strength)
  const wins = saved?.wins ?? live.wins
  const grade = saved?.grade ?? live.grade

  const share = buildShareString({
    schoolName: school.short,
    dateKey,
    wins,
    games: GAMES,
    grade,
    ratingsByPosition,
    daily: mode.daily,
    modeLabel: mode.name,
    // Daily IQ shares read "Daily IQ <date>"; the regular Daily stays "Daily
    // <date>". Keyed on the concrete mode id (not `hideStats`) so a future
    // daily-hidden-stats mode can't silently inherit the "Daily IQ" label.
    dailyLabel: mode.id === 'daily-iq' ? 'Daily IQ' : 'Daily',
  })

  const [copied, setCopied] = useState(false)
  const signedIn = !!useAccountUi()?.account
  const [showBoard, setShowBoard] = useState(false)
  function copyShare() {
    navigator.clipboard?.writeText(share).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      },
      () => {},
    )
  }

  // Team totals across the starting five, per stat (pure + unit-tested in
  // result.ts so the "same season as the box score" invariant has regression
  // coverage). A missing value counts as 0; empty slots contribute nothing.
  const totals = teamStatTotals(
    state.slots,
    winByPos,
    STAT_COLS.map((c) => c.key),
  )

  return (
    <section>
      {returning && (
        <div className="lock-note">
          ✓ Today's challenge is in the books. Come back tomorrow for a new one.
        </div>
      )}
      <div className="record">
        <div className="big">{recordLabel(wins, GAMES)}</div>
        <div className="grade">{grade}</div>
        <p className="muted">
          Team strength {saved?.strength ?? strength} / 100
        </p>
        {mode.daily && <StreakChips streak={streak} />}
        {mode.daily && standing && (
          <p className="standing" title="Anonymous daily leaderboard">
            🏆 {formatStanding(standing, returning)}
          </p>
        )}
      </div>

      <RosterRail
        slots={state.slots}
        windows={winByPos}
        power5Of={power5}
        schoolTag={schoolTag}
      />

      <div className="card" style={{ marginTop: 16 }}>
        <table className="pool">
          <thead>
            <tr>
              <th className="name">Your starting five</th>
              <th>YR</th>
              {STAT_COLS.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
              <th>RTG</th>
            </tr>
          </thead>
          <tbody>
            {BBALL_POSITIONS.map((pos) => {
              const p = state.slots[pos]
              const s = p ? seasonFor(p, winByPos[pos]) : null
              return (
                <tr key={pos}>
                  <td className="name">
                    <span className="pos-chip">{pos}</span>
                    {p ? p.name : <span className="muted">(empty)</span>}
                    {/* Results always reveal stats (even the IQ modes), so
                        badges are safe to show here. */}
                    {s && <HonorBadges honors={s.honors} />}
                  </td>
                  <td className="yr">{fmtYear(s)}</td>
                  {STAT_COLS.map((c) => (
                    <td key={c.key}>{p ? fmtStat(s, c.key) : '—'}</td>
                  ))}
                  <td>{p ? playerRating(p, winByPos[pos], power5(p)) : '—'}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="totals">
              <td className="name">Team totals</td>
              <td className="yr"></td>
              {STAT_COLS.map((c) => (
                <td key={c.key}>{totals[c.key].toFixed(1)}</td>
              ))}
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Only when a starter is actually decorated — don't explain badges
          that can't appear. */}
      {BBALL_POSITIONS.some((pos) => {
        const p = state.slots[pos]
        const s = p ? seasonFor(p, winByPos[pos]) : null
        return (s?.honors.length ?? 0) > 0
      }) && <HonorKey />}

      <pre className="share-pre">{share}</pre>
      <div className="row">
        <button className="btn primary" onClick={copyShare}>
          {copied ? '✓ Copied' : '📋 Copy result'}
        </button>
        {!mode.daily && (
          <button className="btn" onClick={onPlayAgain}>
            🔄 Play again
          </button>
        )}
        {mode.daily && leaderboardEnabled() && (
          <button className="btn" onClick={() => setShowBoard((v) => !v)}>
            🏆 {showBoard ? 'Hide leaderboard' : 'Leaderboard'}
          </button>
        )}
      </div>
      {showBoard && (
        <LeaderboardPanel
          school={school.id}
          schoolLabel={school.short}
          sport="basketball"
          mode={mode.id}
          modeLabel={mode.name}
          dateKey={dateKey}
          games={GAMES}
          // On the server for sure when a standing came back — or, signed
          // in, when the day was finished on another device (no standing here).
          yours={
            standing || signedIn
              ? { strength: saved?.strength ?? strength, score: wins }
              : undefined
          }
          standing={standing}
          onClose={() => setShowBoard(false)}
        />
      )}
      <p className="center muted" style={{ marginTop: 14 }}>
        {mode.daily
          ? 'New challenge at midnight ET. Come back tomorrow.'
          : `Free play — spin up another ${mode.name} team any time.`}
      </p>
    </section>
  )
}

// ── Football ─────────────────────────────────────────────────────────────────
// A parallel game flow for the 12-man, two-phase football draft. It mirrors the
// basketball Game/Playing/Results trio but on FbDraftState (offense first, then
// defense; one re-spin per side; record out of 16). Kept separate so the live
// basketball path is untouched — the engine pieces it shares (rolling windows,
// daily spins, reel plan, streak/daily persistence) are already sport-agnostic.

type FbStatKey = keyof FbStats
/**
 * Per-position stat columns. Football's box score is heterogeneous (a QB's
 * passing yards and a corner's interceptions are different scales), so each
 * position shows only its relevant columns — and since the pool is grouped by
 * position, every row in a group shares them. All values are SEASON TOTALS.
 */
const FB_STAT_COLS: Record<FbPosition, { key: FbStatKey; label: string }[]> = {
  QB: [
    { key: 'passYds', label: 'PYDS' },
    { key: 'passTD', label: 'PTD' },
    { key: 'passInt', label: 'INT' },
    { key: 'rushYds', label: 'RYDS' },
    { key: 'rushTD', label: 'RTD' },
  ],
  RB: [
    { key: 'rushYds', label: 'RYDS' },
    { key: 'rushTD', label: 'RTD' },
    { key: 'rec', label: 'REC' },
    { key: 'recYds', label: 'RcYD' },
  ],
  WR: [
    { key: 'rec', label: 'REC' },
    { key: 'recYds', label: 'YDS' },
    { key: 'recTD', label: 'TD' },
  ],
  TE: [
    { key: 'rec', label: 'REC' },
    { key: 'recYds', label: 'YDS' },
    { key: 'recTD', label: 'TD' },
  ],
  DE: [
    { key: 'sacks', label: 'SK' },
    { key: 'tfl', label: 'TFL' },
    { key: 'tackles', label: 'TKL' },
    { key: 'ff', label: 'FF' },
  ],
  DT: [
    { key: 'sacks', label: 'SK' },
    { key: 'tfl', label: 'TFL' },
    { key: 'tackles', label: 'TKL' },
  ],
  LB: [
    { key: 'tackles', label: 'TKL' },
    { key: 'tfl', label: 'TFL' },
    { key: 'sacks', label: 'SK' },
    { key: 'defInt', label: 'INT' },
  ],
  CB: [
    { key: 'defInt', label: 'INT' },
    { key: 'pbu', label: 'PBU' },
    { key: 'tackles', label: 'TKL' },
  ],
  S: [
    { key: 'tackles', label: 'TKL' },
    { key: 'defInt', label: 'INT' },
    { key: 'pbu', label: 'PBU' },
  ],
}

/** Football stat cell: a missing total shows as an em dash, not 0. */
function fmtFbStat(stats: FbStats, key: FbStatKey): string {
  const v = stats[key]
  return v === undefined ? '—' : String(v)
}

/**
 * The season representing a football player in a window: best in-window (the
 * only case live play produces), career-best fallback for stale saves, null
 * only for the (guard-forbidden) empty-seasons row.
 */
function fbSeasonShown(p: FbPlayer, w?: YearWindow): FbSeason | null {
  return w ? fbSeasonForWindow(p, w) : fbBestSeason(p)
}

/** Season chip, e.g. "'18", from the season shown for the window. */
function fmtFbYear(season: FbSeason | null): string {
  return season ? `'${String(season.year).slice(2)}` : '—'
}

/**
 * A player's position stat line as one compact, readable string, e.g.
 * "PYDS 2800 · PTD 24 · INT 8 · RYDS 210 · RTD 3". Shown at Results for ALL
 * football modes (mirroring basketball's Results stat columns) — NOT gated on
 * hideStats. For Gridiron IQ this is where the draft-hidden line is finally
 * revealed; for Daily/Classic it's the same end-of-game recap. Football's 12
 * heterogeneous stat sets don't fit one shared table, so each player carries
 * its own inline summary. The line comes from the season shown for the drafted
 * era — never an out-of-era year.
 */
function fbStatSummary(p: FbPlayer, season: FbSeason | null): string {
  if (!season) return ''
  return FB_STAT_COLS[p.position]
    .map((c) => `${c.label} ${fmtFbStat(season.stats, c.key)}`)
    .join(' · ')
}

function FbGame({
  school,
  sport,
  mode,
  onExitToModes,
  onSwitchSchool,
}: {
  school: School
  sport: SportConfig
  mode: ModeConfig
  onExitToModes: () => void
  onSwitchSchool: () => void
}) {
  const players = useMemo(
    () => school.football?.players ?? [],
    [school.football],
  )
  // For football, `provisional` would mean the bundled stats are MOCK
  // placeholders (kept for a future school's seed data — every shipped football
  // dataset today is real, so this is false and the mock banner never shows).
  const provisional = school.football?.provisional ?? false

  const dateKey = useMemo(() => activeDateKey(), [])
  const [gameSeed, setGameSeed] = useState<number>(() =>
    mode.daily ? seedFor(dateKey, `${school.id}:${sport.id}`) : randomSeed(),
  )
  // Football's rolling wheel: 4-year eras from the dataset's own floor (never
  // before FB_FIRST_YEAR = 1994 — see football.ts / docs/DATA-SOURCING.md) up to
  // its max season. Same data-driven rolling scheme basketball uses.
  const windows = useMemo(() => fbWindows(players), [players])
  // FB_DRAFT_ROUNDS windows, split by fbEraSequences into offense's 7 and
  // defense's 7 (one per slot + that side's re-spin), so neither side's sequence
  // can run dry and the defensive eras never depend on an offensive re-spin.
  const spins = useMemo(
    () => generateSpins(gameSeed, FB_DRAFT_ROUNDS, windows),
    [gameSeed, windows],
  )

  const [savedToday] = useState(() =>
    mode.daily ? loadDaily(school.id, sport.id, dateKey, mode.id) : null,
  )

  const [phase, setPhase] = useState<'landing' | 'playing' | 'done'>(
    savedToday ? 'done' : 'landing',
  )
  const [state, setState] = useState<FbDraftState>(() =>
    savedToday
      ? fbRosterFromSaved(savedToday, players)
      : initFbDraft(fbEraSequences(spins)),
  )
  const [streak, setStreak] = useState<Streak>(() =>
    loadStreak(school.id, sport.id, mode.id),
  )
  // Today's leaderboard standing — null until a submit returns (or always, when
  // the worker is off). A returning visit restores the cached submit so the
  // line survives a reload without re-POSTing.
  const [standing, setStanding] = useState<Standing | null>(() =>
    mode.daily ? readStanding(school.id, sport.id, mode.id, dateKey) : null,
  )
  const [result, setResult] = useState<SavedDaily | null>(savedToday)
  const returning = savedToday !== null

  function start() {
    if (spins.length === 0) return
    setState(initFbDraft(fbEraSequences(spins)))
    setPhase('playing')
  }

  function advance(next: FbDraftState) {
    setState(next)
    if (isFbComplete(next)) finish(next)
  }

  function finish(s: FbDraftState) {
    setPhase('done')
    const saved = fbSavedDailyFrom(s, dateKey, school.power5)
    setResult(saved)
    if (mode.daily) {
      const official = isOfficialPlay(dateKey, getDateKey(), isPlaytestDate())
      const updated = saveDailyResult(school.id, sport.id, saved, {
        advanceStreak: official,
        mode: mode.id,
      })
      setStreak(updated)
      // Best-effort: record the play server-side (worker/) and show the day's
      // standing. The worker reconciles its streak row with `seed` (the better
      // of the two wins) and returns it — adopt it (submitDaily also mirrors it
      // into localStorage). Non-official plays and an unset endpoint resolve
      // null and change nothing.
      void submitDaily({
        school: school.id,
        sport: sport.id,
        mode: mode.id,
        dateKey,
        score: saved.wins,
        strength: saved.strength ?? 0,
        seed: updated,
        official,
        saved,
        token: loadAccount()?.token,
      }).then((s) => {
        if (!s) return
        setStanding(s)
        if (s.streak) setStreak(s.streak)
      })
    }
    if (
      saved.grade === 'PERFECT' ||
      saved.grade === 'HISTORIC' ||
      saved.grade === 'ELITE'
    ) {
      confetti({ particleCount: 140, spread: 75, origin: { y: 0.6 } })
    }
  }

  function playAgain() {
    if (mode.daily) return
    const next = randomSeed()
    setGameSeed(next)
    setResult(null)
    setState(
      initFbDraft(
        fbEraSequences(generateSpins(next, FB_DRAFT_ROUNDS, windows)),
      ),
    )
    setPhase('playing')
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{sport.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>
              {school.name} {sport.name} · {mode.name}
              {provisional ? ' · mock data' : ''}
            </small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onExitToModes}>
            ← Modes
          </button>
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ School
          </button>
        </div>
      </header>

      {phase === 'landing' && (
        <FbLanding
          school={school}
          mode={mode}
          dateKey={dateKey}
          playable={spins.length > 0}
          provisional={provisional}
          streak={streak}
          onStart={start}
        />
      )}
      {phase === 'playing' && (
        <FbPlaying
          players={players}
          state={state}
          wheel={windows}
          hideStats={mode.hideStats}
          power5Of={() => school.power5}
          onAdvance={advance}
        />
      )}
      {phase === 'done' && (
        <FbResults
          school={school}
          mode={mode}
          state={state}
          dateKey={dateKey}
          streak={streak}
          standing={standing}
          saved={result}
          returning={returning}
          onPlayAgain={playAgain}
        />
      )}

      <SiteFooter subject={school.name} />
    </div>
  )
}

// ── Full Football ────────────────────────────────────────────────────────────
// Same draft flow as the single-school FbGame, but every era spins BOTH a team
// and a window: the cross-school pool is scoped to the era's school each round,
// the spinner runs a two-phase (team → year) reel, and each starter is rated
// with its OWN school's power-5 flag (the non-power-5 haircut is per-player,
// never team-wide). It owns the `full-football` daily lock + streak namespace.
function FullFbGame({
  sport,
  mode,
  onExitToModes,
  onSwitchSchool,
}: {
  sport: SportConfig
  mode: ModeConfig
  onExitToModes: () => void
  onSwitchSchool: () => void
}) {
  const school = FULL_FB_SCHOOL
  // The cross-school pool and per-school era wheels derive from the live schools
  // once; they don't change during a session. Provisional/empty-data schools drop
  // out in the builders, so a dead era can never surface.
  const pool = useMemo(() => buildFullFbPool(SCHOOLS), [])
  const wheels = useMemo(() => buildFbSchoolWheels(SCHOOLS), [])

  const dateKey = useMemo(() => activeDateKey(), [])
  // Daily/Daily-IQ share ONE deterministic seed for today (same team+era sequence
  // for everyone); free-play modes get a fresh random seed per game.
  const [gameSeed, setGameSeed] = useState<number>(() =>
    mode.daily ? seedFor(dateKey, 'full:football') : randomSeed(),
  )
  const eras = useMemo<EraSpin[]>(
    () => generateFullSpins(gameSeed, FB_DRAFT_ROUNDS, wheels),
    [gameSeed, wheels],
  )
  // The draft engine consumes a plain window list; eras[cursor] re-supplies the
  // school for that window, kept in lockstep with state.cursor.
  const spins = useMemo(() => eras.map((e) => e.window), [eras])

  const [savedToday] = useState(() =>
    mode.daily ? loadDaily(school.id, sport.id, dateKey, mode.id) : null,
  )
  const [phase, setPhase] = useState<'landing' | 'playing' | 'done'>(
    savedToday ? 'done' : 'landing',
  )
  const [state, setState] = useState<FbDraftState>(() =>
    savedToday
      ? fbRosterFromSaved(savedToday, pool)
      : initFbDraft(fbEraSequences(spins)),
  )
  const [streak, setStreak] = useState<Streak>(() =>
    loadStreak(school.id, sport.id, mode.id),
  )
  // Today's leaderboard standing — null until a submit returns (or always, when
  // the worker is off). A returning visit restores the cached submit so the
  // line survives a reload without re-POSTing.
  const [standing, setStanding] = useState<Standing | null>(() =>
    mode.daily ? readStanding(school.id, sport.id, mode.id, dateKey) : null,
  )
  const [result, setResult] = useState<SavedDaily | null>(savedToday)
  const returning = savedToday !== null

  // This era's team: scope the surfaced pool + year wheel to its school, and
  // compute the team-reel landing index. Memoized on the school id so their
  // references stay stable across a spin's re-renders (a fresh array mid-spin
  // would restart the reel) and only change when the cursor advances.
  const eraSpin = eras[state.cursor] as EraSpin | undefined
  const eraSchoolId = eraSpin?.schoolId ?? null
  const eraWheel = useMemo(
    () =>
      eraSchoolId
        ? (wheels.find((w) => w.schoolId === eraSchoolId)?.windows ?? [])
        : [],
    [wheels, eraSchoolId],
  )
  const eraPool = useMemo(
    () => (eraSchoolId ? pool.filter((p) => p.schoolId === eraSchoolId) : pool),
    [pool, eraSchoolId],
  )
  const teamReel = useMemo(
    () =>
      wheels.map((w) => {
        const m = SCHOOL_META.get(w.schoolId)
        return { emoji: m?.emoji ?? '🏈', name: m?.name ?? w.schoolId }
      }),
    [wheels],
  )
  const teamTarget = useMemo(
    () =>
      eraSchoolId ? wheels.findIndex((w) => w.schoolId === eraSchoolId) : 0,
    [wheels, eraSchoolId],
  )
  const eraTag = useMemo(() => {
    if (!eraSchoolId) return undefined
    const m = SCHOOL_META.get(eraSchoolId)
    return { emoji: m?.emoji ?? '🏈', name: m?.name ?? eraSchoolId }
  }, [eraSchoolId])

  function start() {
    if (spins.length === 0) return
    setState(initFbDraft(fbEraSequences(spins)))
    setPhase('playing')
  }

  function advance(next: FbDraftState) {
    setState(next)
    if (isFbComplete(next)) finish(next)
  }

  function finish(s: FbDraftState) {
    setPhase('done')
    // Per-player power-5: rate each starter on its OWN school's flag, so a
    // non-power-5 pick is dinged without touching its power-5 teammates.
    const saved = fbSavedDailyFrom(s, dateKey, power5OfFullFb)
    setResult(saved)
    if (mode.daily) {
      const official = isOfficialPlay(dateKey, getDateKey(), isPlaytestDate())
      const updated = saveDailyResult(school.id, sport.id, saved, {
        advanceStreak: official,
        mode: mode.id,
      })
      setStreak(updated)
      // Best-effort: record the play server-side (worker/) and show the day's
      // standing. The worker reconciles its streak row with `seed` (the better
      // of the two wins) and returns it — adopt it (submitDaily also mirrors it
      // into localStorage). Non-official plays and an unset endpoint resolve
      // null and change nothing.
      void submitDaily({
        school: school.id,
        sport: sport.id,
        mode: mode.id,
        dateKey,
        score: saved.wins,
        strength: saved.strength ?? 0,
        seed: updated,
        official,
        saved,
        token: loadAccount()?.token,
      }).then((s) => {
        if (!s) return
        setStanding(s)
        if (s.streak) setStreak(s.streak)
      })
    }
    if (
      saved.grade === 'PERFECT' ||
      saved.grade === 'HISTORIC' ||
      saved.grade === 'ELITE'
    ) {
      confetti({ particleCount: 140, spread: 75, origin: { y: 0.6 } })
    }
  }

  function playAgain() {
    if (mode.daily) return
    const next = randomSeed()
    setGameSeed(next)
    setResult(null)
    setState(
      initFbDraft(
        fbEraSequences(
          generateFullSpins(next, FB_DRAFT_ROUNDS, wheels).map((e) => e.window),
        ),
      ),
    )
    setPhase('playing')
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="ball">{school.emoji}</span>
          <div>
            YourSchoolAllStars
            <small>
              {school.name} · {mode.name}
            </small>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={onExitToModes}>
            ← Modes
          </button>
          <button className="btn ghost" onClick={onSwitchSchool}>
            ↺ Home
          </button>
        </div>
      </header>

      {phase === 'landing' && (
        <FbLanding
          school={school}
          mode={mode}
          dateKey={dateKey}
          playable={spins.length > 0}
          provisional={false}
          streak={streak}
          onStart={start}
        />
      )}
      {phase === 'playing' && (
        <FbPlaying
          players={eraPool}
          state={state}
          wheel={eraWheel}
          hideStats={mode.hideStats}
          power5Of={power5OfFullFb}
          onAdvance={advance}
          teamReel={teamReel}
          teamTarget={teamTarget}
          eraTag={eraTag}
          schoolTag={schoolTagOf}
        />
      )}
      {phase === 'done' && (
        <FbResults
          school={school}
          mode={mode}
          state={state}
          dateKey={dateKey}
          streak={streak}
          standing={standing}
          saved={result}
          returning={returning}
          onPlayAgain={playAgain}
          power5Of={power5OfFullFb}
          schoolTag={schoolTagOf}
        />
      )}

      <SiteFooter subject="any school" />
    </div>
  )
}

function FbLanding({
  school,
  mode,
  dateKey,
  playable,
  provisional,
  streak,
  onStart,
}: {
  school: School
  mode: ModeConfig
  dateKey: string
  /** False when this school has no draftable football wheel (no data yet). */
  playable: boolean
  /** Mock/placeholder data (a future school's seed) — surfaced so playtesters
   *  know stats aren't real yet. False for every shipped dataset today. */
  provisional: boolean
  streak: Streak
  onStart: () => void
}) {
  const [showBoard, setShowBoard] = useState(false)
  return (
    <section className="hero">
      <span className="banner">
        {mode.daily
          ? `${mode.id === DEFAULT_MODE ? '🗓️ Daily Challenge' : `${mode.emoji} ${mode.name}`} · ${dateKey}`
          : `${mode.emoji} ${mode.name}`}
      </span>
      <h1>Build {school.name}'s all-time roster.</h1>
      <p>
        {mode.daily
          ? 'Eras spin in a fixed order today — the same for everyone. '
          : 'Eras spin fresh every game. '}
        Draft 12 starters: six on offense (QB, RB, WR, TE, two FLEX), then six
        on defense (DE, DT, LB, CB, S, FLEX). You get{' '}
        <strong>one re-spin per side</strong>. How close to a perfect{' '}
        <strong>16&ndash;0</strong> can you get?
      </p>
      {mode.hideStats && (
        <p className="muted">
          {mode.emoji} {mode.name}: stats, ratings, and award stars stay hidden
          while you draft — go on names alone. Everything reveals at the end.
        </p>
      )}
      {provisional && (
        <p className="muted">
          🧪 Mock data: this roster uses placeholder stats so the flow can be
          tested end to end. Real, sourced numbers land once it plays right.
        </p>
      )}
      {mode.daily && <StreakChips streak={streak} />}
      {playable ? (
        <button className="btn primary" onClick={onStart}>
          {mode.daily ? "▶ Play Today's Challenge" : `▶ Play ${mode.name}`}
        </button>
      ) : (
        <p className="muted">
          No {school.name} football data yet — check back soon.
        </p>
      )}
      {mode.daily && leaderboardEnabled() && (
        <button className="btn" onClick={() => setShowBoard((v) => !v)}>
          🏆 {showBoard ? 'Hide leaderboard' : "Today's leaderboard"}
        </button>
      )}
      {showBoard && (
        <LeaderboardPanel
          school={school.id}
          schoolLabel={school.short}
          sport="football"
          mode={mode.id}
          modeLabel={mode.name}
          dateKey={dateKey}
          games={FB_GAMES}
          onClose={() => setShowBoard(false)}
        />
      )}
    </section>
  )
}

export function FbRosterRail({
  slots,
  targetable,
  onPlace,
  hideRating,
  power5Of,
  windowBySlot,
  schoolTag,
}: {
  slots: FbDraftState['slots']
  /** Slot ids the selected player can be placed into (highlighted + tappable). */
  targetable?: string[]
  onPlace?: (slotId: string) => void
  /** Gridiron IQ: suppress the numeric rating while drafting (shown at Results). */
  hideRating?: boolean
  /**
   * Per-player conference strength — false applies the non-power-5 rating
   * haircut to THAT player. REQUIRED (no default): an omitted resolver would
   * silently rate a non-power-5 player at full power-5 value. Single-school games
   * pass `() => school.power5`; Full Football resolves each player's own school.
   */
  power5Of: (player: FbPlayer) => boolean
  /** Era each slot was drafted from — scopes the shown rating to that era. */
  windowBySlot: Record<string, YearWindow>
  /** Full Football: the school each pick came from, shown as a small origin tag.
   *  Omitted (single-school games) → no tag. */
  schoolTag?: (player: FbPlayer) => { name: string; emoji: string } | null
}) {
  const targets = new Set(targetable ?? [])
  const sides: { side: 'offense' | 'defense'; label: string }[] = [
    { side: 'offense', label: 'Offense' },
    { side: 'defense', label: 'Defense' },
  ]
  return (
    <>
      {sides.map((grp) => (
        <div className="fb-rail-group" key={grp.side}>
          <div className="fb-rail-label">{grp.label}</div>
          <div className="rail fb">
            {FB_SLOTS.filter((slot) => slot.side === grp.side).map((slot) => {
              const p = slots[slot.id]
              const isTarget = targets.has(slot.id)
              const tag = p ? (schoolTag?.(p) ?? null) : null
              return (
                <div
                  key={slot.id}
                  className={`slot ${p ? 'filled' : 'open'}${isTarget ? ' target' : ''}`}
                  onClick={() => isTarget && onPlace?.(slot.id)}
                  role={isTarget ? 'button' : undefined}
                >
                  <div className="pos">{slot.label}</div>
                  {p ? (
                    <>
                      <div className="pname">{p.name}</div>
                      {tag && (
                        <div className="school-tag" title={tag.name}>
                          {tag.emoji} {tag.name}
                        </div>
                      )}
                      {!hideRating && (
                        <div className="prate">
                          {fbPlayerRating(
                            p,
                            windowBySlot[slot.id],
                            power5Of(p),
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="pname muted">
                      {isTarget ? 'tap to place' : '—'}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </>
  )
}

export function FbPlaying({
  players,
  state,
  wheel,
  hideStats,
  power5Of,
  onAdvance,
  teamReel,
  teamTarget,
  eraTag,
  schoolTag,
}: {
  players: FbPlayer[]
  state: FbDraftState
  /** The full rolling era wheel — the reel animation flashes labels from it. */
  wheel: YearWindow[]
  /** Gridiron IQ: hide the box-score + rating + award stars while drafting. */
  hideStats: boolean
  /** Per-player conference strength — false applies the non-power-5 haircut to
   * that player. Single-school games pass `() => school.power5`. */
  power5Of: (player: FbPlayer) => boolean
  onAdvance: (s: FbDraftState) => void
  /**
   * Full Football: the ordered team wheel. When present the spin runs a
   * SEQUENTIAL two-phase reel — the team lands first, then the year. Omitted
   * (single-school games) → the single year reel, unchanged.
   */
  teamReel?: { emoji: string; name: string }[]
  /** Index in `teamReel` of THIS era's school (where the team reel lands). */
  teamTarget?: number
  /** Full Football: this era's school, labelled on the era bar. */
  eraTag?: { emoji: string; name: string }
  /** Full Football: per-pick origin tag, forwarded to the roster rail. */
  schoolTag?: (player: FbPlayer) => { name: string; emoji: string } | null
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reveal, setReveal] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [rolling, setRolling] = useState(false)
  // Gridiron IQ only: "fewer names" trims each position to ~5 candidates so the
  // draft-on-names board is less overwhelming. Persists across eras within a game;
  // the reduction itself is deterministic (see `groups`), so toggling reveals
  // nothing. Meaningless outside IQ (stats are shown), so the control is hidden.
  const [fewerNames, setFewerNames] = useState(false)
  // Full Football spins two reels in sequence: 'team' lands the school, then
  // 'year' lands the era. 'idle' = single-school games (year reel only).
  const [spinPhase, setSpinPhase] = useState<'idle' | 'team' | 'year'>('idle')
  const timeoutRef = useRef<number | undefined>(undefined)
  const rafRef = useRef<number | undefined>(undefined)
  const reduced = usePrefersReducedMotion()
  const w = currentFbWindow(state)
  const side = fbCurrentSide(state)
  const eraProgress = fbEraProgress(state)
  const era = fbPlayersThisEra(state, players)
  const selected = selectedId
    ? (era.find((p) => p.id === selectedId) ?? null)
    : null
  const targetSlotIds = selected
    ? fbEligibleOpenSlots(state, selected).map((s) => s.id)
    : []
  const canRespin = fbCanRespin(state)
  const respinsLeft = FB_RESPINS_PER_SIDE - state.respinsUsed[side]

  const targetYear = w?.start ?? null
  const plan = useReelPlan(wheel, targetYear)
  // Full Football: geometry for the TEAM reel (phase 1). Present only when the
  // caller supplies a team wheel; single-school games leave it null and spin the
  // year reel alone. Memoized so it stays stable across the spin's re-renders.
  const teamPlan = useMemo(
    () =>
      teamReel && teamReel.length > 0
        ? buildIndexReelPlan(teamReel.length, teamTarget ?? 0)
        : null,
    [teamReel, teamTarget],
  )
  const twoPhase = teamPlan !== null
  // Each phase of a two-phase spin takes half the budget so the whole sequence
  // still lands in SPIN_MS; a single-phase spin uses the full budget.
  const phaseMs = twoPhase ? Math.round(SPIN_MS / 2) : SPIN_MS
  // Which strip the wheel is currently scrolling — team emojis during 'team',
  // era years otherwise. Its offset drives the translate.
  const activeOffset =
    spinPhase === 'team' ? (teamPlan?.offset ?? 0) : (plan?.offset ?? 0)

  // The current side's positions, in roster order. `era` is already side-filtered
  // by the engine, so grouping by these covers exactly the draftable pool.
  const sidePositions = side === 'offense' ? FB_OFF_POSITIONS : FB_DEF_POSITIONS
  // A position is "covered" when no OPEN slot on this side still accepts it (its
  // dedicated slot and every eligible FLEX are filled) — drives the covered tag.
  const openAcceptsPos = (pos: FbPosition) =>
    FB_SLOTS.some(
      (slot) =>
        slot.side === side &&
        state.slots[slot.id] === null &&
        slot.accepts.includes(pos),
    )
  const groups = sidePositions
    .map((pos) => {
      // Sort best-first by the rating of each player's best season WITHIN this
      // era (what drafting them here actually scores). In Gridiron IQ that
      // would leak the hidden ranking, so sort by name instead.
      const sorted = era
        .filter((p) => p.position === pos)
        .sort((a, b) =>
          hideStats || !w
            ? a.name.localeCompare(b.name)
            : fbPlayerRating(b, w, power5Of(b)) -
              fbPlayerRating(a, w, power5Of(a)),
        )
      // Gridiron IQ "fewer names": trim to the top 2 rated + a deterministic 3,
      // drawn only from still-draftable candidates so an open slot always keeps a
      // pickable option. Stable across toggles (no re-roll to out the good ones).
      // Only in IQ (stats hidden) and only when the user asks.
      const players =
        hideStats && fewerNames && w
          ? fewerNamesForGroup(
              state,
              sorted,
              (p) => fbPlayerRating(p, w, power5Of(p)),
              `${w.start}-${w.end}:${pos}`,
            )
          : sorted
      return { pos, players }
    })
    .filter((g) => g.players.length > 0)

  function place(slotId: string) {
    if (!selected) return
    onAdvance(fbDraftToSlot(state, selected, slotId))
    setSelectedId(null)
  }

  function selectPlayer(p: FbPlayer) {
    if (!fbIsPickable(state, p)) return
    const slots = fbEligibleOpenSlots(state, p)
    if (slots.length === 1) {
      onAdvance(fbDraftToSlot(state, p, slots[0].id))
      setSelectedId(null)
    } else {
      setSelectedId(p.id) // multi-slot (FLEX): let them choose in the rail
    }
  }

  // Each new era hides the pool until the player spins the reel for it. This is
  // React's "adjust state when a prop changes" pattern, NOT an effect: React
  // discards this render and immediately re-renders with the reset values, so
  // the stale `reveal` never reaches the DOM. An effect — even a layout one —
  // commits the stale render first, and the next era's pool flashes for a frame
  // (leaking the upcoming lineup). Guarded by the cursor compare, so it runs
  // once per era rather than every render.
  const [resetForCursor, setResetForCursor] = useState(state.cursor)
  if (resetForCursor !== state.cursor) {
    setResetForCursor(state.cursor)
    setReveal(false)
    setSpinning(false)
    setRolling(false)
    setSpinPhase('idle')
    setSelectedId(null)
  }

  // Timers/frames from the era we're leaving must not fire into the new one (a
  // late `setReveal(true)` would reveal a pool nobody spun for). Cleanup-only —
  // the reset above is not an effect's job. Still a LAYOUT effect so the clear
  // stays synchronous and pre-paint, exactly as before; a passive effect would
  // leave a frame in which a stale timer could still land.
  useLayoutEffect(() => {
    return () => {
      window.clearTimeout(timeoutRef.current)
      if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current)
    }
  }, [state.cursor])

  // Start one reel scroll: pin the column at the top with the transition OFF,
  // then enable it on the next committed frame so the browser animates from the
  // reset position instead of snapping to the target.
  function rollOnce() {
    setRolling(false)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => setRolling(true))
    })
  }

  function spin() {
    if (!w || spinning || reveal || !plan) return
    if (import.meta.env.DEV && !plan.found) {
      console.warn(`spin: target year ${targetYear} not on the wheel`)
    }
    if (reduced) {
      setReveal(true)
      return
    }
    setSpinning(true)
    if (twoPhase) {
      // Phase 1: land the TEAM, then phase 2: land the YEAR, then reveal.
      setSpinPhase('team')
      rollOnce()
      timeoutRef.current = window.setTimeout(() => {
        setSpinPhase('year')
        rollOnce()
        timeoutRef.current = window.setTimeout(() => {
          setSpinning(false)
          setReveal(true)
        }, phaseMs)
      }, phaseMs)
    } else {
      setSpinPhase('idle')
      rollOnce()
      timeoutRef.current = window.setTimeout(() => {
        setSpinning(false)
        setReveal(true)
      }, phaseMs)
    }
  }

  return (
    <section>
      {/* Gridiron IQ only: let the player thin each position to ~5 names. Flippable
          any time; the reduced set is stable so it can't be re-rolled to out the
          top players. Hidden outside IQ, where full stat lines are shown anyway. */}
      {hideStats && (
        <div className={`iq-names-toggle${fewerNames ? ' on' : ''}`}>
          <label>
            <span className="iq-names-icon" aria-hidden="true">
              👁️
            </span>
            <span className="iq-names-text">
              Fewer names{' '}
              <small>{fewerNames ? '~5 per position' : 'trim the board'}</small>
            </span>
            <input
              type="checkbox"
              checked={fewerNames}
              onChange={(e) => setFewerNames(e.target.checked)}
            />
            <span className="iq-names-switch" aria-hidden="true" />
          </label>
        </div>
      )}

      <FbRosterRail
        slots={state.slots}
        targetable={targetSlotIds}
        onPlace={place}
        hideRating={hideStats}
        power5Of={power5Of}
        windowBySlot={fbWindowBySlot(state.picks)}
        schoolTag={schoolTag}
      />

      {!reveal ? (
        <div className="spinbar">
          <div className="wheel" aria-hidden="true">
            {rolling && <div className="wheel-band" />}
            <div
              className="wheel-col"
              style={{
                transform: `translateY(calc(var(--reel-cell) * ${
                  rolling ? -activeOffset : 0
                }))`,
                transition: rolling
                  ? `transform ${phaseMs - 80}ms cubic-bezier(0.1, 0.62, 0.22, 1)`
                  : 'none',
              }}
            >
              {/* Phase 1 (Full Football) scrolls the TEAM strip; otherwise the
                  era YEAR strip. The reveal of which team you landed on is the
                  point of the first reel, so it shows emoji + name. */}
              {spinPhase === 'team'
                ? (teamPlan?.cells ?? []).map((idx, i) => (
                    <div className="wheel-cell wheel-team" key={i}>
                      {teamReel?.[idx]?.emoji} {teamReel?.[idx]?.name}
                    </div>
                  ))
                : (plan?.cells ?? []).map((y, i) => (
                    <div className="wheel-cell" key={i}>
                      {y}
                    </div>
                  ))}
            </div>
          </div>
          <button
            className="btn primary"
            disabled={spinning || !w}
            onClick={spin}
          >
            {spinning
              ? spinPhase === 'team'
                ? 'Picking team…'
                : 'Spinning…'
              : `🎰 Spin era ${eraProgress.era} / ${eraProgress.total}`}
          </button>
        </div>
      ) : (
        <>
          <div className="roundbar">
            <div className="era">
              {eraTag ? `${eraTag.emoji} ${eraTag.name} · ` : ''}
              {w ? windowLabel(w) : ''}
              <small>
                {side === 'offense' ? 'Offense' : 'Defense'} · Era{' '}
                {eraProgress.era} / {eraProgress.total}
              </small>
            </div>
            <button
              className="btn"
              disabled={!canRespin}
              onClick={() => {
                setSelectedId(null)
                onAdvance(fbRespin(state))
              }}
              title={
                canRespin
                  ? 'Re-spin this era (advance to the next without drafting)'
                  : 'No re-spins left on this side'
              }
            >
              🔄 Re-spin {side === 'offense' ? 'O' : 'D'} ({respinsLeft})
            </button>
          </div>

          {selected && (
            <div className="select-hint">
              Placing <strong>{selected.name}</strong> — tap a highlighted slot
              above.{' '}
              <button className="linkbtn" onClick={() => setSelectedId(null)}>
                cancel
              </button>
            </div>
          )}

          {/* Above the tables so it's seen before scrolling. No key in
              Gridiron IQ (badges hidden there), and none while the football
              dataset carries no honors — don't explain badges that can't
              appear. */}
          {!hideStats &&
            groups.some((g) =>
              g.players.some(
                (p) =>
                  (fbSeasonShown(p, w ?? undefined)?.honors.length ?? 0) > 0,
              ),
            ) && <HonorKey />}

          {groups.map((g) => {
            const cols = FB_STAT_COLS[g.pos]
            const covered = !openAcceptsPos(g.pos)
            return (
              <div className="pos-group" key={g.pos}>
                <div className="pos-group-head">
                  <span className="pos-chip">{g.pos}</span>
                  {covered && (
                    <span className="filled-tag">{g.pos} covered</span>
                  )}
                </div>
                <table className="pool">
                  <thead>
                    <tr>
                      <th className="name">Player</th>
                      {/* Gridiron IQ hides the box-score columns while drafting. */}
                      {!hideStats && <th>YR</th>}
                      {!hideStats &&
                        cols.map((c) => <th key={c.key}>{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {g.players.map((p) => {
                      const pickable = fbIsPickable(state, p)
                      // The season this era would credit — eligibility
                      // guarantees an in-window row, so no out-of-era stats.
                      const season = fbSeasonShown(p, w ?? undefined)
                      return (
                        <tr
                          key={p.id}
                          className={`player${pickable ? '' : ' locked'}${selectedId === p.id ? ' selected' : ''}`}
                          onClick={() => selectPlayer(p)}
                        >
                          <td className="name">
                            {p.name}
                            {/* Hide the badges in Gridiron IQ: they're a strong
                                "good player" tell, and the honor strings embed
                                the year (leaking the hidden season via the
                                tooltip). */}
                            {!hideStats && season && (
                              <HonorBadges honors={season.honors} />
                            )}
                          </td>
                          {!hideStats && (
                            <td className="yr">{fmtFbYear(season)}</td>
                          )}
                          {!hideStats &&
                            cols.map((c) => (
                              <td key={c.key}>
                                {season ? fmtFbStat(season.stats, c.key) : '—'}
                              </td>
                            ))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}

function FbResults({
  school,
  mode,
  state,
  dateKey,
  streak,
  standing,
  saved,
  returning,
  onPlayAgain,
  power5Of,
  schoolTag,
}: {
  school: School
  mode: ModeConfig
  state: FbDraftState
  dateKey: string
  streak: Streak
  /** Today's anonymous leaderboard standing, when the worker returned one. */
  standing?: Standing | null
  /** The persisted result for this day; its EARNED wins/grade win over a re-rate. */
  saved: SavedDaily | null
  returning: boolean
  onPlayAgain: () => void
  /**
   * Per-player conference strength. Omitted (single-school games) → the school's
   * own flag for every starter. Full Football passes a per-player resolver so
   * the non-power-5 haircut hits only the starters from non-power-5 schools.
   */
  power5Of?: (player: FbPlayer) => boolean
  /** Full Football: the school each starter came from, shown as an origin tag. */
  schoolTag?: (player: FbPlayer) => { name: string; emoji: string } | null
}) {
  const power5 = power5Of ?? (() => school.power5)
  // Live re-rate drives the per-row RTG + team strength; the headline record +
  // share use the EARNED wins/grade from the save when present (a stats fix
  // between play and replay must never rewrite what you scored).
  const live = fbEvaluate(state, power5)
  const strength = Math.round(live.strength)
  const wins = saved?.wins ?? live.wins
  const grade = saved?.grade ?? live.grade
  const ratings = FB_SLOTS.map((slot) => live.ratingBySlot[slot.id] ?? null)

  const share = buildFbShareString({
    schoolName: school.short,
    dateKey,
    wins,
    games: FB_GAMES,
    grade,
    ratings,
    daily: mode.daily,
    modeLabel: mode.name,
    // See basketball share: Daily IQ reads "Daily IQ <date>" (keyed on mode id).
    dailyLabel: mode.id === 'daily-iq' ? 'Daily IQ' : 'Daily',
  })

  const [copied, setCopied] = useState(false)
  const signedIn = !!useAccountUi()?.account
  const [showBoard, setShowBoard] = useState(false)
  function copyShare() {
    navigator.clipboard?.writeText(share).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      },
      () => {},
    )
  }

  return (
    <section>
      {returning && (
        <div className="lock-note">
          ✓ Today's challenge is in the books. Come back tomorrow for a new one.
        </div>
      )}
      <div className="record">
        <div className="big">
          {wins}&ndash;{FB_GAMES - wins}
        </div>
        <div className="grade">{grade}</div>
        <p className="muted">
          Team strength {saved?.strength ?? strength} / 100
        </p>
        {mode.daily && <StreakChips streak={streak} />}
        {mode.daily && standing && (
          <p className="standing" title="Anonymous daily leaderboard">
            🏆 {formatStanding(standing, returning)}
          </p>
        )}
      </div>

      <FbRosterRail
        slots={state.slots}
        power5Of={power5}
        windowBySlot={live.windowBySlot}
        schoolTag={schoolTag}
      />

      <div className="card" style={{ marginTop: 16 }}>
        <table className="pool">
          <thead>
            <tr>
              <th className="name">Your roster</th>
              <th>POS</th>
              <th>YR</th>
              <th>RTG</th>
            </tr>
          </thead>
          <tbody>
            {FB_SLOTS.map((slot) => {
              const p = state.slots[slot.id]
              // Everything on the row reads from the season credited for the
              // era this slot was drafted from — never an out-of-era year.
              const season = p
                ? fbSeasonShown(p, live.windowBySlot[slot.id])
                : null
              return (
                <tr key={slot.id}>
                  <td className="name">
                    <span className="pos-chip">{slot.label}</span>
                    {p ? p.name : <span className="muted">(empty)</span>}
                    {/* Results always reveal stats (even Gridiron IQ), so
                        badges are safe to show here. */}
                    {p && season && <HonorBadges honors={season.honors} />}
                    {p && (
                      <div className="fb-statline muted">
                        {fbStatSummary(p, season)}
                      </div>
                    )}
                  </td>
                  <td>{p ? p.position : '—'}</td>
                  <td className="yr">{fmtFbYear(season)}</td>
                  <td>
                    {p
                      ? fbPlayerRating(p, live.windowBySlot[slot.id], power5(p))
                      : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Only once the football dataset carries honors — don't explain badges
          that can't appear. */}
      {FB_SLOTS.some((slot) => {
        const p = state.slots[slot.id]
        const season = p ? fbSeasonShown(p, live.windowBySlot[slot.id]) : null
        return (season?.honors.length ?? 0) > 0
      }) && <HonorKey />}

      <pre className="share-pre">{share}</pre>
      <div className="row">
        <button className="btn primary" onClick={copyShare}>
          {copied ? '✓ Copied' : '📋 Copy result'}
        </button>
        {!mode.daily && (
          <button className="btn" onClick={onPlayAgain}>
            🔄 Play again
          </button>
        )}
        {mode.daily && leaderboardEnabled() && (
          <button className="btn" onClick={() => setShowBoard((v) => !v)}>
            🏆 {showBoard ? 'Hide leaderboard' : 'Leaderboard'}
          </button>
        )}
      </div>
      {showBoard && (
        <LeaderboardPanel
          school={school.id}
          schoolLabel={school.short}
          sport="football"
          mode={mode.id}
          modeLabel={mode.name}
          dateKey={dateKey}
          games={FB_GAMES}
          // On the server for sure when a standing came back — or, signed
          // in, when the day was finished on another device (no standing here).
          yours={
            standing || signedIn
              ? { strength: saved?.strength ?? strength, score: wins }
              : undefined
          }
          standing={standing}
          onClose={() => setShowBoard(false)}
        />
      )}
      <p className="center muted" style={{ marginTop: 14 }}>
        {mode.daily
          ? 'New challenge at midnight ET. Come back tomorrow.'
          : `Free play — spin up another ${mode.name} roster any time.`}
      </p>
    </section>
  )
}
