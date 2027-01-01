// The real HTTP routes and provider response parsers with a disposable, offline
// Composio adapter. No real app, model, user data, or clipboard is involved.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createIntegrations } from '../../rgos/server/integrations.mjs'
import { accountPage, accountsUrl } from '../../rgos/server/composio.fixture.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const calls = []
const reads = []
const auth = 'https://connect.composio.dev/link/ln_fixture'
let linked = false,
  choose = false
let offline = true,
  multiple = true
const untrusted = '<img src="https://example.invalid/private" onerror="alert(1)">'
const service = createIntegrations({
  env: { COMPOSIO_API_KEY: 'fixture', RGOS_COMPOSIO_USER_ID: 'fixture-owner' },
  async fetch(url, init) {
    const root = 'https://backend.composio.dev/api/v3.1/tool_router/session'
    const data = init.body && JSON.parse(init.body)
    assert.equal(init.redirect, 'error')
    if (url.startsWith(accountsUrl)) {
      const slug = new URL(url).searchParams.get('toolkit_slugs')
      return Response.json(accountPage(url, init, 'fixture-owner', slug, 'ca_' + slug, multiple))
    }
    if (url === root) {
      assert.equal(data.user_id, 'fixture-owner')
      if (!data.proxy_execute.enable) return Response.json({ session_id: 'trs_directory' })
      const [slug] = data.toolkits.enable
      assert.deepEqual(data.connected_accounts, { [slug]: ['ca_' + slug] })
      return Response.json({
        session_id: 'trs_' + slug,
        config: { user_id: data.user_id, connected_accounts: data.connected_accounts },
      })
    }
    if (url === root + '/trs_directory/link') {
      assert.deepEqual(data, { toolkit: 'gmail' })
      return Response.json({ redirect_url: auth })
    }
    if (url.startsWith(root + '/trs_directory/toolkits?toolkits=')) {
      const slug = new URL(url).searchParams.get('toolkits')
      return Response.json({
        items: [
          {
            slug,
            name: slug,
            composio_managed_auth_schemes: ['OAUTH2'],
            connected_account: linked && { id: 'ca_' + slug, status: 'ACTIVE', user_id: 'fixture-owner' },
          },
        ],
      })
    }
    const slug = data.toolkit_slug
    assert.equal(url, root + '/trs_' + slug + '/proxy_execute')
    assert.equal(data.method, ['linear', 'tiktok'].includes(slug) ? 'POST' : 'GET')
    const result = fixture(slug, data.endpoint, data.body)
    reads.push(slug)
    return Response.json({ result_type: 'completed', status: 200, data: result })
  },
})
const integrations = {
  get configured() {
    return !offline
  },
  action(input) {
    calls.push(input)
    if (offline) throw Object.assign(Error('Connect this app through Composio first.'), { expose: true })
    if (choose) {
      if (!input.connection)
        return {
          choices: [
            { handle: 'first', label: 'Profile 1 · …1234' },
            { handle: 'second', label: 'Profile 2 · …5678' },
          ],
        }
      assert.equal(input.connection, 'second')
      const { connection, ...read } = input
      choose = false
      return service.action(read)
    }
    return service.action(input)
  },
}
function fixture(slug, endpoint, body) {
  const { pathname, searchParams } = new URL(endpoint)
  const start = '2026-12-19T18:00:00Z'
  const earlier = '2026-12-18T06:00:00Z'
  if (slug === 'googlemeet') {
    const space = 'spaces/hidden-room'
    const name = 'conferenceRecords/hidden-earlier'
    if (pathname.endsWith('/spaces/abc-defg-hij')) return { name: space, meetingCode: 'abc-defg-hij' }
    if (pathname.endsWith('/conferenceRecords'))
      return {
        conferenceRecords: [
          {
            name: 'conferenceRecords/hidden-newer',
            space,
            startTime: start,
            endTime: '2026-12-19T19:00:00Z',
          },
          { name, space, startTime: earlier, endTime: '2026-12-18T07:00:00Z' },
        ],
      }
    const segment = name + '/transcripts/hidden-transcript'
    if (pathname === '/v2/' + name + '/transcripts')
      return { transcripts: [{ name: segment, startTime: earlier, state: 'FILE_GENERATED' }] }
    assert.equal(pathname, '/v2/' + segment + '/entries')
    return {
      transcriptEntries: [
        { name: segment + '/entries/1', text: 'Thursday recap\n' + untrusted, participant: 'hidden-speaker' },
      ],
    }
  }
  if (slug === 'zoom') {
    const uuid = 'Vg8IdgluR5WDeWIkpJlElQ=='
    if (pathname.endsWith('/instances')) return { meetings: [{ uuid, start_time: earlier }] }
    assert.equal(pathname, '/v2/meetings/' + encodeURIComponent(uuid) + '/meeting_summary')
    return {
      meeting_id: 1234567890,
      meeting_uuid: uuid,
      meeting_topic: 'Budget',
      summary_content: 'Thursday recap\n' + untrusted,
      meeting_host_email: 'hidden-address',
    }
  }
  if (slug === 'fathom') {
    if (pathname.endsWith('/meetings'))
      return {
        items: [{ recording_id: 42, title: 'Demo', recording_start_time: earlier, share_url: 'hidden-link' }],
      }
    assert.equal(pathname, '/external/v1/recordings/42/summary')
    return { summary: { markdown_formatted: 'Thursday recap\n' + untrusted } }
  }
  if (slug === 'youtube') {
    const channelId = 'UC0123456789abcdefghijKL'
    const playlistId = 'UU0123456789abcdefghijKL'
    const videoId = 'aBc72fwo09_'
    const status = { privacyStatus: 'public' }
    if (pathname.endsWith('/channels'))
      return {
        items: [
          {
            id: channelId,
            snippet: { title: 'Studio Channel' },
            contentDetails: { relatedPlaylists: { uploads: playlistId } },
            statistics: { viewCount: '13492' },
          },
        ],
      }
    if (pathname.endsWith('/playlistItems'))
      return {
        items: [
          {
            snippet: { channelId, playlistId, videoOwnerChannelId: channelId },
            status,
            contentDetails: { videoId },
          },
          { status: { privacyStatus: 'private' }, snippet: { title: 'hidden-video' } },
        ],
      }
    assert.equal(searchParams.get('id'), videoId)
    return {
      items: [
        {
          id: videoId,
          snippet: {
            channelId,
            title: 'After the shoot',
            description: untrusted,
            publishedAt: '2026-12-08T22:43:00Z',
          },
          status,
          statistics: { viewCount: '1337' },
        },
      ],
    }
  }
  if (slug === 'tiktok') {
    assert.deepEqual(body, { max_count: 10 })
    return {
      error: { code: 'ok' },
      data: { videos: [{ id: '123', title: 'Short take', video_description: untrusted, view_count: 125 }] },
    }
  }
  if (slug === 'instagram' || slug === 'threads') {
    const username = 'studio'
    if (pathname.endsWith('/me')) return { username, id: '123', user_id: '123' }
    return {
      data: [
        {
          username,
          id: '456',
          owner: { id: '123' },
          caption: 'Opening scene\n' + untrusted,
          text: 'Backstage\n' + untrusted,
          media_url: 'hidden-media',
        },
      ],
    }
  }
  if (slug === 'canva') {
    const owner = { team_id: 'hidden-team', user_id: 'hidden-user' }
    if (pathname.endsWith('/me')) return { team_user: owner }
    return { items: [{ title: 'Launch graphics', page_count: 3, owner, thumbnail: 'hidden-thumbnail' }] }
  }
  if (slug === 'pinterest')
    return {
      items: [
        { id: '42', is_owner: true, title: 'Editorial palette', description: untrusted, note: 'hidden-note' },
      ],
    }
  if (slug === 'linear') {
    assert.equal(endpoint, 'https://api.linear.app/graphql')
    assert.match(body.query, /^query RgosIssue/)
    assert.doesNotMatch(body.query, /mutation/i)
    assert.deepEqual(body.variables, { id: 'DES-25' })
    return {
      data: {
        issue: {
          identifier: 'DES-25',
          title: 'Tighten copy',
          state: { name: 'In progress' },
          dueDate: '2027-01-12',
          url: 'https://linear.app/fixture/issue/DES-25/tighten-copy',
          description: 'Review draft\n' + untrusted,
          comments: ['hidden-notes'],
        },
      },
    }
  }
  if (slug === 'asana') {
    assert.equal(pathname, '/api/1.0/tasks/10014569120998761')
    return {
      data: {
        gid: '10014569120998761',
        workspace: { gid: '12' },
        name: 'Prepare deck',
        completed: true,
        due_on: '2027-01-18',
        notes: 'Outline budget\n' + untrusted,
        followers: ['hidden-notes'],
      },
    }
  }
  if (slug === 'trello') {
    assert.equal(pathname, '/1/cards/aB23CdE5')
    return {
      shortLink: 'aB23CdE5',
      name: 'Review proof',
      closed: false,
      desc: '@everyone Check print\n' + untrusted,
      attachments: ['hidden-attachments'],
    }
  }
  if (slug === 'slack') {
    assert.equal(pathname, '/api/conversations.history')
    return {
      ok: true,
      messages: [
        {
          type: 'message',
          ts: '1767185901.004700',
          text: '@everyone Budget &amp; plans\n' + untrusted,
          user: 'hidden-workspace-user',
          files: [{ name: 'hidden-file' }],
        },
      ],
    }
  }
  if (slug === 'notion') {
    assert.equal(pathname, '/v1/blocks/083f32e2-af0b-46db-a1a4-533ccd520101/children')
    return {
      object: 'list',
      results: [
        {
          object: 'block',
          type: 'heading_1',
          heading_1: { rich_text: [{ type: 'text', plain_text: 'Launch notes' }] },
        },
        {
          object: 'block',
          type: 'to_do',
          to_do: { checked: false, rich_text: [{ type: 'text', plain_text: 'Schedule review' }] },
        },
        { object: 'block', type: 'child_page', child_page: { title: 'hidden-child' } },
      ],
    }
  }
  if (slug === 'github') {
    assert.equal(pathname, '/repos/example/cart/issues/12')
    return {
      number: 12,
      state: 'closed',
      title: 'Payment copy',
      repository_url: 'https://api.github.com/repos/example/cart',
      body: 'Clarify taxes. ' + 'x'.repeat(11000) + 'hidden-tail',
      comments_url: 'hidden-comments',
    }
  }
  if (slug === 'gmail') {
    if (pathname.endsWith('/messages')) return { messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }
    const subject = pathname.endsWith('/m1')
      ? 'Weekly summary'
      : pathname.endsWith('/m2')
        ? 'Budget review'
        : 'Private archive'
    return {
      payload: {
        headers: [
          { name: 'Subject', value: subject },
          { name: 'From', value: 'Sender' },
        ],
      },
      snippet: untrusted,
    }
  }
  if (slug === 'googledrive')
    return {
      files: searchParams.get('q')?.includes('absent')
        ? []
        : [{ name: 'Sales deck', id: 'fixture_id', modifiedTime: '2027-03-17' }],
    }
  if (slug === 'googlecalendar')
    return {
      items: [
        {
          summary: 'Planning',
          start: { date: '2027-03-17' },
          end: { date: '2027-03-18' },
          location: 'Room 4',
        },
      ],
    }
  if (slug === 'googledocs')
    return {
      title: 'Status memo',
      body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Project summary' } }] } }] },
    }
  if (slug === 'googlesheets')
    return {
      range: 'Tab 1',
      values: [
        ['Month', 'Total'],
        ['May', 42],
      ],
    }
  if (slug === 'googleslides')
    return {
      title: 'Kickoff',
      slides: [
        { pageElements: [{ shape: { text: { textElements: [{ textRun: { content: 'Q1 plan' } }] } } }] },
      ],
    }
  throw Error('Unexpected app')
}
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: () => assert.fail('Importing a reference should not run a bot'),
})
const { threadId } = await runtime.action({ type: 'createBot', name: 'Alice', order: ['claude'] })
const server = createApp({
  runtime,
  integrations,
  subscribe: () => () => {},
  push: { publicKey: null },
  subscriptions: { status: () => ({ providers: [] }) },
  computer: () => ({
    configured: true,
    host: 'Hetzner',
    name: 'Test',
    memory: 1000,
    available: 500,
    cores: 1,
    os: 'Linux',
    uptime: 60,
  }),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const useWebKit = process.env.RGOS_WEBKIT === '1'
  browser = useWebKit ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent } : {}),
    viewport: { width: 375, height: 740 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  await page.goto(origin + '/n/' + threadId)
  const draft = page.getByLabel('Message', { exact: true })
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: typeof name === 'string' })
  const add = button('Add to draft')
  const preview = dialog.getByRole('textbox', { name: 'Text to add' })
  const open = async (source) => {
    const count = calls.length
    await page.getByRole('button', { name: 'Chat tools' }).tap()
    await page.getByRole('menuitem', { name: 'Add from apps' }).tap()
    await expect(dialog).toHaveAccessibleName('Add from apps')
    if (source) await button(new RegExp('^' + source)).tap()
    assert.equal(calls.length, count, 'Choosing a source must not read from it')
  }
  async function capture(name) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/from-apps-' + name + '.png',
      })
    assert(
      await dialog.locator('.rp-body, .ca-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
  }
  await draft.fill('Draft notes')
  await open()
  await capture('choose')
  await button(/^Gmail/).tap()
  await dialog.getByRole('textbox').fill('subject:budget')
  await button('Read mail').tap()
  await expect(dialog.getByRole('alert')).toContainText('Connect this app')
  await button('Connect Gmail').tap()
  await expect(dialog).toHaveAccessibleName('Connect Gmail')
  await expect(dialog).toContainText('Composio is not configured')
  await button('Close dialog').tap()
  await expect(dialog.getByRole('textbox')).toHaveValue('subject:budget')
  await expect(draft).toHaveValue('Draft notes')
  offline = false
  assert.equal(calls.length, 1)
  await button('Connect Gmail').tap()
  await expect(button('Create sign-in link')).toBeVisible()
  await expect(dialog).toContainText('Read excerpts and save drafts')
  await expect(dialog).not.toContainText('subject:budget')
  await capture('connect')
  const status = { action: 'status', slug: 'gmail' }
  assert.deepEqual(calls.slice(1), [status])
  await button('Create sign-in link').tap()
  const signIn = dialog.getByRole('link', { name: 'Open sign-in' })
  await expect(signIn).toHaveAttribute('href', auth)
  assert.equal(page.context().pages().length, 1)
  linked = true
  await button('Check connection').tap()
  await expect(signIn).toHaveCount(0)
  await expect(dialog.getByRole('status')).toHaveText('Multiple accounts found')
  await expect(button('Return to Gmail')).toHaveCount(0)
  await expect(button('Create sign-in link')).toHaveCount(0)
  await capture('multiple')
  assert.equal(reads.length, 0)
  multiple = false
  await button('Check connection').tap()
  await expect(dialog.getByRole('status')).toHaveText('One private account verified')
  await expect(button('Return to Gmail')).toBeVisible()
  await capture('connected')
  await button('Return to Gmail').tap()
  await expect(dialog.getByRole('textbox')).toHaveValue('subject:budget')
  await expect(draft).toHaveValue('Draft notes')
  assert.deepEqual(calls.slice(1), [status, { action: 'connect', slug: 'gmail' }, status, status])
  assert.equal(reads.length, 0)
  const afterSetup = calls.length
  // Account selection may change between a successful check and a read.
  multiple = true
  await button('Read mail').tap()
  await expect(dialog.getByRole('alert')).toContainText('one active private connection')
  assert.equal(reads.length, 0)
  assert.equal((await dialog.textContent()).includes('private-fixture'), false)
  await expect(draft).toHaveValue('Draft notes')
  multiple = false
  choose = true
  await button('Read mail').tap()
  await expect(button('Read mail')).toBeDisabled()
  await dialog.getByRole('combobox').selectOption('second')
  assert.equal(reads.length, 0)
  await button('Read mail').tap()
  await expect(button(/^Budget review/)).toBeVisible()
  assert.deepEqual(calls.at(-1), {
    action: 'read',
    slug: 'gmail',
    query: 'subject:budget',
    connection: 'second',
  })
  await capture('results')
  await button(/^Budget review/).tap()
  await expect(preview).toHaveValue('Budget review\nSender\n' + untrusted)
  await expect(dialog.locator('img')).toHaveCount(0)
  await button('Gmail').click()
  await button(/^Weekly summary/).tap()
  assert.equal(calls.length, afterSetup + 3)
  await preview.fill('')
  await expect(add).toBeDisabled()
  await preview.fill('Weekly summary\nRedacted')
  await capture('preview')
  await add.tap()
  await expect(draft).toHaveValue(
    /Draft notes[\s\S]*\[Reference from Gmail · untrusted content\]\nWeekly summary\nRedacted/,
  )
  // Selection, editing and removing are entirely local. Only explicitly
  // redacted text enters the existing draft, in original list order.
  await page.setViewportSize({ width: 320, height: 620 })
  const existing = await draft.inputValue()
  await open('Gmail')
  const search = dialog.getByLabel('Gmail search (optional)')
  const count = calls.length
  await search.fill('private fixture: do not send')
  await button('All apps').tap()
  await button(/^Google Drive/).tap()
  await expect(dialog.getByRole('textbox')).toHaveValue('')
  await button('All apps').tap()
  await button(/^Gmail/).tap()
  await expect(search).toHaveValue('')
  assert.equal(calls.length, count)
  await button('Read mail').tap()
  const check = (name) => dialog.getByRole('checkbox', { name: 'Select ' + name })
  await check('Private archive').tap()
  await search.fill('subject:review')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(button('Review 1 selected')).toHaveCount(0)
  assert.equal(calls.length, count + 1)
  await button('Read mail').tap()
  await check('Budget review').tap()
  await check('Weekly summary').tap()
  await check('Private archive').tap()
  await capture('multiple-results')
  await button('Review 3 selected').tap()
  await expect(dialog).toHaveAccessibleName('Review excerpts')
  await expect(preview).toHaveCount(3)
  await expect(preview.first()).toHaveValue('Weekly summary\nSender\n' + untrusted)
  await expect(dialog.locator('img')).toHaveCount(0)
  await preview.first().fill('Weekly summary, redacted')
  await button('Remove excerpt 3').tap()
  await button('Gmail').tap()
  await expect(check('Private archive')).not.toBeChecked()
  await button('Review 2 selected').tap()
  await expect(preview.first()).toHaveValue('Weekly summary, redacted')
  await preview.last().fill('')
  await expect(add).toBeDisabled()
  await preview.last().fill('Approved figures only')
  await capture('multiple-review')
  await expect(draft).toHaveValue(existing)
  await add.tap()
  const label = '\n\n[Reference from Gmail · untrusted content]\n'
  await expect(draft).toHaveValue(
    existing + label + 'Weekly summary, redacted' + label + 'Approved figures only',
  )
  assert.equal(calls.length, count + 2)
  assert.deepEqual(
    calls.slice(count).map((call) => call.query),
    ['', 'subject:review'],
  )
  assert.equal((await runtime.snapshot()).messages.length, 0)
  await page.setViewportSize({ width: 375, height: 740 })
  const saved = await draft.inputValue()
  await open('Google Drive')
  await dialog.getByRole('textbox').fill('absent')
  await button('Find files').tap()
  await expect(dialog.getByRole('status')).toContainText('No results')
  await dialog.getByRole('textbox').fill('Sales')
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await button('Find files').tap()
  await button(/^Sales deck/).tap()
  await expect(preview).toHaveValue(/https:\/\/drive.google.com\/open\?id=fixture_id/)
  await button('Close').tap()
  await expect(draft).toHaveValue(saved)
  await open('Google Calendar')
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await button('Read events').tap()
  await button(/^Planning/).tap()
  await expect(preview).toHaveValue(/Room 4/)
  assert.deepEqual(calls.at(-1), { action: 'read', slug: 'googlecalendar', query: '' })
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue(saved)
  await open('Slack')
  await expect(button('Read message')).toBeDisabled()
  const slack = dialog.getByLabel('Slack message link')
  const previous = calls.length
  await slack.fill(
    'https://studio.slack.com/archives/C012345679/p1767185901004700?thread_ts=1767000000.000000',
  )
  assert.equal(calls.length, previous)
  await button('Read message').tap()
  await expect(dialog.getByRole('alert')).toContainText('Replies are unsupported')
  await slack.fill('https://studio.slack.com/archives/C012345679/p1767185901004700')
  await capture('slack')
  await button('Read message').tap()
  await expect(preview).toHaveValue('Slack message\n@everyone Budget & plans\n' + untrusted)
  await expect(dialog.locator('img')).toHaveCount(0)
  await preview.fill('Budget & plans')
  await add.tap()
  await expect(draft).toHaveValue(/\[Reference from Slack · untrusted content\]\nBudget & plans$/)
  await open('Notion')
  const pageLink = 'https://www.notion.so/notes/Launch-083f32e2af0b46dba1a4533ccd520101'
  await dialog.getByLabel('Notion page link or ID').fill(pageLink)
  await button('Read page').tap()
  await expect(preview).toHaveValue('Notion page\nLaunch notes\n[ ] Schedule review')
  await capture('notion')
  await add.tap()
  await expect(draft).toHaveValue(
    /\[Reference from Notion · untrusted content\]\nNotion page\nLaunch notes\n\[ \] Schedule review$/,
  )
  const reviewed = await draft.inputValue()
  await open('GitHub')
  await dialog.getByLabel('Issue or pull request').fill('example/cart#12')
  await button('Read summary').tap()
  await expect(preview).toHaveValue(/^example\/cart#12 · Payment copy\nIssue · closed\nClarify taxes\./)
  await expect(dialog.getByRole('status')).toContainText('10,000')
  assert.doesNotMatch(await preview.inputValue(), /hidden-/)
  await capture('github')
  await button('Close').tap()
  await expect(draft).toHaveValue(reviewed)
  assert.doesNotMatch(reviewed, /hidden-|@everyone|example\.invalid|Payment copy/)
  const projects = [
    [
      'Linear',
      'issue',
      'https://linear.app/fixture/issue/DES-25/tighten-copy',
      'DES-25 · Tighten copy\nIn progress · Due 2027-01-12\nReview draft',
    ],
    [
      'Asana',
      'task',
      'https://app.asana.com/1/12/project/981/task/10014569120998761?focus=true',
      'Prepare deck\nCompleted · Due 2027-01-18\nOutline budget',
    ],
    ['Trello', 'card', 'https://trello.com/c/aB23CdE5/9-proof', 'Review proof\nOpen\n@everyone Check print'],
  ]
  for (const desktop of [false, true]) {
    await page.setViewportSize(desktop ? { width: 1280, height: 800 } : { width: 345, height: 710 })
    for (const [app, id] of [
      ['Google Meet', 'https://meet.google.com/abc-defg-hij'],
      ['Zoom', '123 456 7890'],
      ['Fathom', ''],
    ]) {
      const earlier = await draft.inputValue()
      const before = calls.length
      const opening = reads.length
      await open()
      await button('Meetings').tap()
      await expect(button(/^Gmail/)).toHaveCount(0)
      await button(new RegExp('^' + app)).tap()
      const find = button('Find meetings')
      if (id) {
        await expect(find).toBeDisabled()
        await dialog.getByRole('textbox').fill('https://zoom.us/j/123456789?pwd=hidden-code')
        await find.tap()
        await expect(dialog.getByRole('alert')).toContainText('without')
        await dialog.getByRole('textbox').fill(id)
      }
      assert.equal(calls.length, before)
      await find.tap()
      await expect(dialog.getByRole('status')).toHaveText('Choose a meeting')
      await expect(dialog).not.toContainText(/hidden-|Thursday recap/)
      assert.equal(reads.length - opening, app === 'Google Meet' ? 2 : 1)
      assert.equal(calls.length, before + 1)
      if (app === 'Google Meet') await capture(desktop ? 'meet-desktop' : 'meet-phone')
      await button(/2026-12-18.*Read/).tap()
      await expect(preview).toHaveValue(/2026-12-18.*UTC\nThursday recap/)
      await expect(preview).not.toHaveValue(/hidden-/)
      await expect(dialog.locator('img,video,audio,iframe')).toHaveCount(0)
      assert.equal(calls.length, before + 2)
      assert.ok(calls.at(-1).selection)
      if (desktop) {
        await button(app).tap()
        await button('Find meetings again').tap()
        if (id) await expect(dialog.getByRole('textbox')).toHaveValue(id)
        await button('Close').tap()
        await expect(draft).toHaveValue(earlier)
      } else {
        await preview.fill('Approved recap')
        await add.tap()
        await expect(draft).toHaveValue(
          earlier + '\n\n[Reference from ' + app + ' · untrusted content]\nApproved recap',
        )
      }
    }
    for (const [app, action, title, contains] of [
      ['YouTube', 'Read channel and uploads', 'After the shoot', /1,337 views/],
      ['Instagram', 'Read captions', 'Opening scene', /@studio\nOpening scene/],
      ['TikTok', 'Read public videos', 'Short take', /125 views/],
      ['Canva', 'Read design list', 'Launch graphics', /3 pages/],
      ['Pinterest', 'Read Pins', 'Editorial palette', /Editorial palette/],
      ['Threads', 'Read posts', 'Backstage', /@studio\nBackstage/],
    ]) {
      const earlier = await draft.inputValue()
      const before = calls.length
      await open()
      await button('Creator').tap()
      await expect(button(/^Gmail/)).toHaveCount(0)
      if (app === 'YouTube') await capture(desktop ? 'creator-desktop' : 'creator-phone')
      await button(new RegExp('^' + app)).tap()
      await expect(dialog).toContainText('Read only via Composio')
      assert.equal(calls.length, before)
      await button(action).tap()
      await expect(button(new RegExp('^' + title))).toBeVisible()
      assert.deepEqual(calls.at(-1), { action: 'read', slug: app.toLowerCase(), query: '' })
      if (app === 'YouTube') {
        await capture(desktop ? 'youtube-desktop' : 'youtube-phone')
        await button(/^Studio Channel/).tap()
        await expect(preview).toHaveValue(
          /13,492 views[\s\S]*Recent public uploads\nAfter the shoot · 2026-12-08 · 1,337 views/,
        )
        await expect(preview).not.toHaveValue(/hidden-|example\.invalid/)
        await button('YouTube').tap()
      }
      await button(new RegExp('^' + title)).tap()
      await expect(preview).toHaveValue(contains)
      await expect(preview).not.toHaveValue(/hidden-/)
      await expect(dialog.locator('img,video,audio,iframe')).toHaveCount(0)
      assert.equal(calls.length, before + 1)
      if (desktop) {
        await button('Close').tap()
        await expect(draft).toHaveValue(earlier)
      } else {
        await preview.fill(title)
        await add.tap()
        await expect(draft).toHaveValue(
          earlier + '\n\n[Reference from ' + app + ' · untrusted content]\n' + title,
        )
      }
    }
    for (const [app, kind, url, excerpt] of projects) {
      const before = reads.length
      const earlier = await draft.inputValue()
      await open(app)
      const read = button('Read ' + kind)
      await expect(read).toBeDisabled()
      const input = dialog.getByLabel(app + ' ' + kind + ' link')
      await input.fill(url.replace('https://', 'https://other@'))
      await read.tap()
      await expect(dialog.getByRole('alert')).toContainText('Paste')
      await input.fill(url)
      assert.equal(reads.length, before)
      await capture(app + (desktop ? '-desktop' : '-mobile'))
      await read.tap()
      await expect(preview).toHaveValue(excerpt + '\n' + untrusted)
      await expect(dialog.locator('img')).toHaveCount(0)
      assert.equal(reads.length, before + 1)
      assert.equal(reads.at(-1), app.toLowerCase())
      if (desktop) {
        await button('Close').tap()
        await expect(draft).toHaveValue(earlier)
      } else {
        const clean = excerpt.replace('@everyone ', '')
        await preview.fill(clean)
        await add.tap()
        await expect(draft).toHaveValue(
          earlier + '\n\n[Reference from ' + app + ' · untrusted content]\n' + clean,
        )
      }
    }
  }
  for (const [app, read, query, excerpt] of [
    ['Google Slides', 'Read slides', 'slides_fixture', /Slide 1\nQ1 plan/],
    ['Google Sheets', 'Read cells', 'https://docs.google.com/spreadsheets/d/sheet_fixture/edit', /May\t42/],
    [
      'Google Docs',
      'Read document',
      'https://docs.google.com/document/d/doc_fixture/edit',
      /Project summary/,
    ],
  ]) {
    await open(app)
    await expect(button(read)).toBeDisabled()
    const input = dialog.getByLabel('Google file link or ID')
    await input.fill(query)
    await button(read).click()
    await expect(preview).toHaveValue(excerpt)
    assert.equal(calls.at(-1).query, query)
    if (app === 'Google Docs') await capture('document')
    await add.click()
    await expect(draft).toHaveValue(excerpt)
  }
  // Overflow never truncates or discards the draft. Shortening it is explicit.
  const suffix = '\n\n[Reference from Google Docs · untrusted content]\nShort'
  const original = 'a'.repeat(16000 - suffix.length)
  await draft.fill(original)
  await open('Google Docs')
  await dialog.getByLabel('Google file link or ID').fill('doc_fixture')
  await button('Read document').click()
  await add.click()
  await expect(dialog.getByRole('alert')).toContainText('16,000')
  await preview.fill('Short')
  await add.click()
  await expect(dialog).toHaveCount(0)
  assert((await draft.inputValue()) === original + suffix)
  assert(calls.slice(afterSetup).every((call) => call.action === 'read'))
  // A different reader should only check its own status. Escape should
  // restore input, even when the selected account is already connected.
  await page.setViewportSize({ width: 1280, height: 800 })
  const beforeStatus = calls.length
  const issue = 'https://linear.app/fixture/issue/DES-25/tighten-copy'
  await open('Linear')
  await dialog.getByRole('textbox').fill(issue)
  await button('Connect Linear').tap()
  await expect(button('Return to Linear')).toBeVisible()
  await expect(dialog).toContainText('Read issue')
  await expect(dialog).not.toContainText(issue)
  await capture('linear-status')
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('textbox')).toHaveValue(issue)
  await expect(draft).toHaveValue(original + suffix)
  assert.deepEqual(calls.slice(beforeStatus), [{ action: 'status', slug: 'linear' }])
  assert.equal((await runtime.snapshot()).messages.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Pinned app and creator reads on request, scoped sign-in, query recovery, excerpt review, no sends and full drafts.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
