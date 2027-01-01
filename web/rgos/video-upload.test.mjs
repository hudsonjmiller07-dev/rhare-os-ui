// Browser transport with an in-memory peer. No large file is allocated here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { uploadVideo, videoTransfer } from './video-upload.ts'
import { fileIssue } from './attachment-limits.ts'

const MiB = 1024 ** 2
const sample = (size = 500, name = 'phone.mov', type = 'video/quicktime') => ({
  name, type, size: size * MiB,
  slice(start, end) { return { start, size: Math.min(end, this.size) - start } },
})
const copy = { name: 'phone.mp4', type: 'video/mp4', size: 1234, id: 'small' }
const ok = body => Response.json(body)
const send = file => uploadVideo(file, 'csrf', 'send', new AbortController().signal)

test('reserve at most 25 MiB per saved video without raising file count or ordinary size budgets', () => {
  assert.equal(fileIssue([sample()]), '')
  assert.equal(fileIssue([sample(500, 'phone.MOV', '')]), '')
  assert.match(fileIssue([sample(501)]), /500 MB/)
  assert.match(fileIssue([sample(26, 'report.pdf', 'application/pdf')]), /25 MB/)
  assert.match(fileIssue([sample(26, 'music.mp4', 'audio/mp4')]), /25 MB/)
  assert.equal(fileIssue([sample(), ...Array(9).fill(sample(25))]), '')
  assert.match(fileIssue([sample(), ...Array(10).fill(sample(25))]), /250 MB/)
  assert.match(fileIssue(Array(101).fill(sample(1))), /100 files/)
})

test('resume after losing a receipt, never send the same saved bytes twice', async t => {
  let offset = 0, polls = 0, count = 0
  const file = sample()
  const actions = [], messages = [], keys = new Set()
  const state = videoTransfer(file)
  const release = state.subscribe(() => messages.push(state.snapshot()?.text))
  t.after(release)
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/attachments')
    assert.equal(init.headers['X-CSRF-Token'], 'csrf')
    keys.add(init.headers['X-RGOS-Upload'])
    actions.push(init.headers['X-RGOS-Video'])
    if (!init.body) {
      polls++
      return ok({ offset, attachment: offset === file.size ? copy : undefined })
    }
    assert.equal(init.body.start, offset)
    assert.ok(init.body.size <= 20_000_000)
    offset += init.body.size
    if (++count === 2) throw Error('lost acknowledgement')
    return ok({ offset, processing: offset === file.size })
  })
  assert.deepEqual(await send(file), copy)
  assert.equal(offset, file.size)
  assert.equal(keys.size, 1)
  assert.equal(polls, 3)
  assert.equal(count, 63)
  assert.deepEqual(actions.slice(0, 5), ['open', 'part', 'part', 'open', 'part'])
  assert.ok(messages.some(s => s?.includes('Reconnecting')))
  assert.ok(messages.some(s => s?.includes('Making a smaller')))
  assert.equal(state.snapshot(), undefined)
})

test('Cancel aborts the active piece, releases the server copy and stops polling', async t => {
  const file = sample()
  const actions = []
  t.mock.method(globalThis, 'fetch', async (url, { signal, headers }) => {
    const action = headers['X-RGOS-Video']
    actions.push(action)
    if (action !== 'part') return ok({ offset: 0 })
    videoTransfer(file).snapshot().cancel()
    signal.throwIfAborted()
  })
  await assert.rejects(send(file), /cancelled/)
  assert.deepEqual(actions, ['open', 'part', 'cancel'])
  assert.equal(videoTransfer(file).snapshot(), undefined)
})

test('a 25 MB only server rejects before the first byte', async t => {
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(body, undefined)
    return Response.json({ error: 'Choose a video up to 25 MB.' }, { status: 413 })
  })
  await assert.rejects(send(sample()), /25 MB/)
})
