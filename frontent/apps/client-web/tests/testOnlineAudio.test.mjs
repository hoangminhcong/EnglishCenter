import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'

test('restored Listening group skips elapsed tracks, resumes once, and stays locked after completion', async () => {
  const browser = new Window({ url: 'http://localhost:5173' })
  for (const key of ['window','document','navigator','HTMLElement','Element','Node']) {
    Object.defineProperty(globalThis, key, { configurable: true, value: browser[key] })
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { default: Player } = await import('../src/features/test-online/components/AudioPlayer.tsx')
  const root = createRoot(document.body)
  const state = { audioGroupId: 'group', status: 'PLAYING', startedAt: new Date(Date.now() - 9000).toISOString() }
  const events = [], offsets = []
  const props = { mode: 'exam_strict_once', tracks: [{ url: '/one.mp3' }, { url: '/two.mp3' }], state,
    onPlayStarted: async id => events.push('start/' + id), onPlayCompleted: async id => events.push('lock/' + id) }
  try {
    await act(async () => root.render(createElement(Player, props)))
    const audio = document.querySelector('audio')
    assert.ok(audio)
    Object.defineProperties(audio, {
      readyState: { value: 1 }, duration: { get: () => audio.src.endsWith('one.mp3') ? 4 : 15 },
      play: { value: async () => { offsets.push(audio.currentTime) } },
    })
    const dispatch = name => act(async () => { audio.dispatchEvent(new browser.Event(name)) })
    await dispatch('loadedmetadata')
    assert.match(audio.src, /two\.mp3$/)
    assert.deepEqual(offsets, [])
    await dispatch('loadedmetadata')
    assert.equal(offsets.length, 1)
    assert.ok(offsets[0] >= 5 && offsets[0] < 8)
    await dispatch('ended')
    assert.deepEqual(events, ['start/group','lock/group'])
    await act(async () => root.render(createElement(Player, { ...props, state: { ...state, status: 'LOCKED' } })))
    assert.equal(document.querySelector('audio'), null)

    const nextProps = { ...props, state: { audioGroupId: 'next', status: 'NOT_PLAYED' }, tracks: [{ url: '/next.mp3' }] }
    await act(async () => root.render(createElement(Player, nextProps)))
    const nextAudio = document.querySelector('audio')
    let loads = 0
    Object.defineProperties(nextAudio, {
      error: { value: { code: 2 } },
      load: { value: () => { loads++ } },
    })
    await act(async () => nextAudio.dispatchEvent(new browser.Event('error')))
    assert.match(document.querySelector('[role=alert]').textContent, /Không tải được/)
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Tải lại âm thanh').click())
    assert.equal(loads, 1)
    assert.deepEqual(events, ['start/group', 'lock/group'])
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Bỏ qua tệp này').click())
    assert.deepEqual(events, ['start/group', 'lock/group', 'start/next', 'lock/next'])
  } finally {
    await act(async () => root.unmount())
    await browser.happyDOM.close()
  }
})
