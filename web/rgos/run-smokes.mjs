// Every browser check, on fresh builds of the code beside this file. Run it from
// the main folder, so that a helper in NODE_OPTIONS finds web/node_modules:
//   npm --prefix rgos run test:e2e                         all of them
//   npm --prefix rgos run test:e2e -- vault-box reactions  only these
// It never touches rgos/dist and gives each check an empty home folder.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

// A new check goes on one of these lists. The run fails until it does.
// The Rhare look is what ships. Long ones come first, to end sooner.
const RHARE = `
  agent-progress notification-preview reply-dots working-line
  agent burst big-upload composer-controls connections-profile details-layout instant key-lines layout-worker mobile-layout own-computer own-place postiz quiet-runs sidebar-update steer team-routines update-order
  auto-update fast-start model-chip swipe swipe-back vault-box vault-import owner-tour brand app-logos connect-card bot-messages bot-tools-chat browser-login browser-takeover
  bulk-vision connect-code draft-restart first-message gmail-draft hold instant-send links question-cards reactions
  connect-apps
  routine-run routines routines-history settings-allowed settings-connections settings-watches
  match slack-draft smooth smooth-chat usage-rings alive video-upload vision voice-message voice-server voice-phone
`
// These look for controls that only the look without the brand has.
const ORIGINAL = `
  accessibility activity alert-check allowances answer app-request attachment-batch avatar bot-computer bot-picker
  bot-removal bot-template bot-voice calls catalog chat-avatar chat-files chat-memory compare connections details
  document document-batch documents draft-limit draft-recovery from-apps gallery group-profile history https
  integrations live-answer mac-window markup media memory-import navigation ocr pages passage phone plan-usage
  questions read-aloud readiness reply reporting roster-actions roster-edit schedule sections sessions settings
  settings-find skills smoke specialist-review specialized-roles task-hints team team-overview theme unread vault
  voice-mode webhook work-board writing-canvas
`
// Parts of another check. They do nothing when started alone.
const PARTS = { 'avatar-image': 'avatar', notifications: 'https', 'paired-alerts': 'https', 'paired-click': 'https' }
// One run for each window size covers the same checks within the time limit.
const BY_SIZE = ['brand', 'match', 'vault-box']
const MINUTES = 5
// Updates the app some twenty times in a row and cannot be split.
// Includes the visible offer on idle releases and two independent signed-in devices.
const LONGER = { 'auto-update': 15 }
const AT_ONCE = 3

const here = import.meta.dirname
const root = join(here, '../..')
const words = (text) => text.trim().split(/\s+/)
const looks = { rhare: words(RHARE), original: words(ORIGINAL) }
const listed = [...looks.rhare, ...looks.original, ...Object.keys(PARTS)]
const nameOf = (file) => file.replace(/\.mjs$/, '').replace(/-smoke$/, '')
const found = readdirSync(here).filter((file) => /^(.+-)?smoke\.mjs$/.test(file)).map(nameOf)
const fileOf = (name) => join(here, name === 'smoke' ? 'smoke.mjs' : name + '-smoke.mjs')

const wrong = [
  ...found
    .filter((name) => !listed.includes(name))
    .map(
      (name) =>
        'web/rgos/' + (name === 'smoke' ? name : name + '-smoke') + '.mjs is on no list. Add the word "' + name +
        '" to RHARE in web/rgos/run-smokes.mjs, or to ORIGINAL if it needs the look without the brand.',
    ),
  ...listed.filter((name) => !found.includes(name)).map((name) => name + ' is listed but has no file'),
  ...listed.filter((name, i) => listed.indexOf(name) !== i).map((name) => name + ' is listed twice'),
]
const asked = process.argv.slice(2).map(nameOf)
wrong.push(...asked.filter((name) => !found.includes(name)).map((name) => 'There is no check named ' + name))
if (wrong.length) {
  console.error(wrong.join('\n'))
  process.exit(1)
}
// Asking for a part runs the check that holds it.
const only = asked.map((name) => PARTS[name] ?? name)

const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ??
  join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright') }
// Leftover choices must not quietly shorten a full run.
if (!only.length) for (const key of ['RGOS_TEST_ONLY', 'RGOS_TEST_SIZE']) delete env[key]

const work = mkdtempSync(join(tmpdir(), 'rgos-smokes-'))
const logs = join(work, 'logs')
mkdirSync(logs)
const running = new Set()
// Each command leads its own group, so its browsers and servers go with it.
const end = (child) => {
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    /* already gone */
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    running.forEach(end)
    rmSync(work, { recursive: true, force: true })
    process.exit(130)
  })

async function run(command, args, { cwd, env, log, minutes }) {
  const out = openSync(log, 'w')
  const started = Date.now()
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', out, out] })
  running.add(child)
  let late = false
  const timer = setTimeout(() => {
    late = true
    end(child)
  }, minutes * 60_000)
  const code = await new Promise((resolve) => {
    child.on('error', () => resolve(1))
    child.on('exit', (code) => resolve(code ?? 1))
  })
  clearTimeout(timer)
  end(child)
  running.delete(child)
  closeSync(out)
  return { ok: code === 0 && !late, late, minutes, log, seconds: Math.round((Date.now() - started) / 1000) }
}
const because = ({ log, late, minutes }) => {
  if (late) return 'stopped after ' + minutes + ' minutes'
  const lines = readFileSync(log, 'utf8').split('\n').map((line) => line.trim())
  return (lines.find((line) => /^(\w*Error\b|FAIL\b|[\w.]+: Timeout)/.test(line)) ?? lines.findLast(Boolean) ?? 'no output').slice(0, 200)
}

const began = Date.now()
const jobs = Object.entries(looks).flatMap(([look, names]) =>
  names
    .filter((name) => !only.length || only.includes(name))
    .flatMap((name) =>
      BY_SIZE.includes(name) && !env.RGOS_TEST_SIZE
        ? ['mac', 'phone'].map((size) => ({ look, name, size }))
        : [{ look, name }],
    ),
)
let code = 1
try {
  const needed = [...new Set(jobs.map(({ look }) => look))]
  const builds = await Promise.all(
    needed.map(async (look) => {
      const { RGOS_BRAND: _, NODE_OPTIONS: __, ...plain } = env
      const log = join(logs, 'build-' + look + '.log')
      const built = await run(
        process.execPath,
        ['node_modules/vite/bin/vite.js', 'build', '--config', 'rgos.config.ts', '--outDir', join(work, look), '--emptyOutDir'],
        { cwd: join(root, 'web'), env: look === 'original' ? { ...plain, RGOS_BRAND: 'off' } : plain, log, minutes: MINUTES },
      )
      console.log((built.ok ? 'built  ' : 'FAIL   ') + look + ' look')
      return built
    }),
  )
  const broken = builds.filter(({ ok }) => !ok)
  if (broken.length) for (const build of broken) console.log(readFileSync(build.log, 'utf8').slice(-3000))
  else {
    const failed = []
    const queue = [...jobs]
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let job; (job = queue.shift()); ) {
          const { look, name, size } = job
          const id = name + (size ? '-' + size : '')
          const home = join(work, 'homes', id)
          const pictures = join(logs, id)
          for (const folder of [home, pictures]) mkdirSync(folder, { recursive: true })
          const dist = join(work, look)
          const result = await run(process.execPath, [fileOf(name)], {
            cwd: root,
            log: join(logs, id + '.log'),
            minutes: LONGER[name] ?? MINUTES,
            env: { ...env, HOME: home, RGOS_TEST_DIST: dist, TOUR_DIST: dist, RGOS_TEST_OUTPUT: pictures, ...(size && { RGOS_TEST_SIZE: size }) },
          })
          if (!result.ok) failed.push({ id, name, look, result })
          console.log((result.ok ? 'pass   ' : 'FAIL   ') + id.padEnd(22) + String(result.seconds).padStart(4) + ' s' + (result.ok ? '' : '  ' + because(result)))
        }
      }),
    )
    const names = new Set(jobs.map(({ name }) => name))
    const bad = [...new Set(failed.map(({ name }) => name))]
    console.log('\n' + (names.size - bad.length) + ' of ' + names.size + ' checks passed in ' + Math.round((Date.now() - began) / 60_000) + ' min')
    for (const { id, look, result } of failed) console.log('FAIL  ' + id + ' (' + look + ' look): ' + because(result))
    if (bad.length) console.log('Logs and pictures: ' + logs + '\nAgain: npm --prefix rgos run test:e2e -- ' + bad.join(' '))
    else code = 0
  }
} finally {
  for (const folder of code ? ['rhare', 'original', 'homes'] : ['']) rmSync(join(work, folder), { recursive: true, force: true })
}
process.exit(code)
