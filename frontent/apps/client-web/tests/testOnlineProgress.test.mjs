import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Window } from 'happy-dom'

async function openExam(t, attempt, testRecord) {
  const browser = new Window({ url: 'http://localhost:5173' })
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'localStorage', 'sessionStorage']) {
    Object.defineProperty(globalThis, key, { configurable: true, value: browser[key] })
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { QueryClientProvider } = await import('@tanstack/react-query')
  const { queryClient: client } = await import('../src/services/api/queryClient.ts')
  const { default: TestTakingPage } = await import('../src/features/test-online/pages/TestTakingPage.tsx')
  const { default: TestResultPage } = await import('../src/features/test-online/pages/TestResultPage.tsx')
  const { attemptApi } = await import('../src/features/test-online/api/attemptApi.ts')
  const { testApi } = await import('../src/features/test-online/api/testApi.ts')
  const getAttempt = t.mock.method(attemptApi, 'getAttemptById', async () => attempt)
  const getTest = t.mock.method(testApi, 'getTestById', async () => testRecord)
  const router = createMemoryRouter([
    { path: '/test-online/take/:attemptId', element: createElement(TestTakingPage) },
    { path: '/test-online/result/:attemptId', element: createElement(TestResultPage) },
    { path: '/', element: 'Home' },
  ], { initialEntries: ['/test-online/take/' + attempt.id] })
  let root = createRoot(document.body)
  t.after(async () => {
    await act(async () => root.unmount())
    router.dispose()
    client.clear()
    await browser.happyDOM.close()
  })
  const click = async (label) => {
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === label)
    assert.ok(button, label)
    await act(async () => button.click())
  }
  const waitFor = async (condition) => {
    for (let i = 0; i < 50 && !condition(); i++) await act(async () => delay(10))
    assert.ok(condition())
  }
  const mount = async () => {
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))))
    await waitFor(() => document.getElementById('test-question-' + attempt.currentQuestionId))
  }
  const reload = async () => {
    await act(async () => root.unmount())
    client.clear()
    root = createRoot(document.body)
    await mount()
  }
  await mount()
  return { act, browser, router, attemptApi, getAttempt, getTest, click, waitFor, reload }
}

test('Part 3 keeps both panels, saves selections in order and opens the graded result without fetching it again', async (t) => {
  const prompt = 'Where do the speakers most likely work?'
  const question = {
    id: 'q3', partNumber: 3, questionNumber: 3, questionText: prompt,
    options: [{ id: 'a', label: 'A', text: 'At a shipping company' }, { id: 'b', label: 'B', text: 'At a restaurant' }],
  }
  const testRecord = {
    id: 'test', slug: 'mini', title: 'Mini Listening', testType: 'mini_test',
    parts: [{
      id: 'p3', partNumber: 3, section: 'listening', title: 'Part 3: Conversations',
      questionGroups: [{ id: 'g3', partNumber: 3, audioGroupId: 'g3', audioUrl: '/clip.mp3', questions: [question] }],
    }],
  }
  const attempt = {
    id: 'attempt', testId: testRecord.id, status: 'in_progress', selectedParts: [3], introducedParts: [3],
    startedAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    currentPartNumber: 3, currentStage: 'questions', currentQuestionId: question.id,
    answers: {}, flaggedQuestionIds: [],
    audioStates: { g3: { audioGroupId: 'g3', status: 'NOT_PLAYED' } }, listeningCompleted: false,
  }
  const writes = []
  const { act, browser, router, attemptApi, getAttempt, getTest, click, waitFor } = await openExam(t, attempt, testRecord)
  t.mock.method(attemptApi, 'saveAttemptProgress', (_id, patch) => {
    const request = Promise.withResolvers()
    writes.push({ patch, ...request })
    return request.promise
  })
  const { httpClient } = await import('../src/services/api/httpClient.ts')
  const { historyApi } = await import('../src/features/test-online/api/historyApi.ts')
  const result = {
    attemptId: attempt.id, testId: testRecord.id, testTitle: 'Mini Listening', status: 'submitted',
    selectedParts: [3], startedAt: attempt.startedAt, submittedAt: attempt.startedAt, actualDurationSeconds: 10,
    totalQuestions: 1, correctCount: 1, accuracyPercent: 100, partStats: [],
    reviews: { q3: { questionId: 'q3', selectedOptionId: 'b', correctOptionId: 'b', isCorrect: true } },
  }
  const submit = t.mock.method(httpClient, 'post', async () => result)
  const getDetail = t.mock.method(historyApi, 'getHistoryDetail', async () => ({ test: testRecord, attempt, result }))
  const getResult = t.mock.method(attemptApi, 'getAttemptResult', async () => result)
  const lock = Promise.withResolvers()
  t.mock.method(attemptApi, 'updateAudioStatus', async (_id, group, status) => {
    assert.equal(group, 'g3')
    return status === 'LOCKED' ? lock.promise : {
      ...attempt, answers: { q3: 'b' }, audioStates: { g3: { audioGroupId: 'g3', status } },
    }
  })

  const card = () => document.getElementById('test-question-q3')
  assert.ok(card())
  assert.ok(card().textContent.indexOf(prompt) >= 0 && card().textContent.indexOf(prompt) < card().textContent.indexOf('At a shipping company'))
  const layout = card().closest('.grid')
  assert.equal(layout.childElementCount, 2)
  assert.ok(layout.lastElementChild.contains(card()))
  assert.ok(!layout.firstElementChild.textContent.includes(prompt))

  const [first, second] = card().querySelectorAll('button[aria-pressed]')
  await act(async () => first.click())
  assert.equal(first.getAttribute('aria-pressed'), 'true')
  await act(async () => second.click())
  assert.equal(second.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(writes.map((write) => write.patch.answers), [{ q3: 'a' }])

  await act(async () => writes[0].resolve({ ...attempt, answers: { q3: 'a' } }))
  assert.equal(second.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(writes.map((write) => write.patch.answers), [{ q3: 'a' }, { q3: 'b' }])
  await click('NỘP BÀI')
  await click('GỬI BÀI NGAY')
  assert.equal(submit.mock.callCount(), 0)

  await act(async () => writes[1].reject(new Error('Mất kết nối')))
  assert.equal(first.getAttribute('aria-pressed'), 'true')
  assert.equal(submit.mock.callCount(), 0)
  assert.match(document.querySelector('[role=dialog]').textContent, /chưa lưu/)
  await click('ĐÓNG')
  assert.match(document.body.textContent, /Mất kết nối/)
  assert.match(document.body.textContent, /Câu 3 \(B\)/)

  await click('Lưu lại đáp án')
  assert.deepEqual(writes[2].patch, { answers: { q3: 'b' } })
  await act(async () => writes[2].resolve({ ...attempt, answers: { q3: 'b' } }))
  assert.equal(second.getAttribute('aria-pressed'), 'true')
  await act(async () => document.querySelector('audio').dispatchEvent(new browser.Event('ended')))
  assert.equal(first.disabled, true)
  assert.match(document.querySelector('[role=status]').textContent, /lưu phần nghe/)
  await act(async () => first.click())
  assert.equal(writes.length, 3)
  await act(async () => lock.resolve({
    ...attempt, answers: { q3: 'b' }, listeningCompleted: true,
    audioStates: { g3: { audioGroupId: 'g3', status: 'LOCKED' } },
  }))
  assert.equal(first.disabled, true)
  await click('GỬI BÀI NGAY')
  assert.equal(submit.mock.callCount(), 1)
  assert.equal(router.state.location.pathname, '/test-online/result/attempt')
  await waitFor(() => document.body.textContent.includes('Hoàn thành'))
  assert.deepEqual([getAttempt, getTest, getResult, getDetail].map(fn => fn.mock.callCount()), [1, 1, 0, 0])
  await act(async () => router.navigate('/'))
  await act(async () => router.navigate('/test-online/result/attempt'))
  await waitFor(() => document.body.textContent.includes('Hoàn thành'))
  assert.deepEqual([getAttempt, getTest, getResult, getDetail].map(fn => fn.mock.callCount()), [1, 1, 0, 1])
})

test('reload recovers an unacknowledged answer before submission and a lost submission response recovers the same grade', async t => {
  const { httpClient, ApiClientError } = await import('../src/services/api/httpClient.ts')
  const testRecord = { id: 'quiz', title: 'Reading', parts: [{
    id: 'part', partNumber: 5, section: 'reading', title: 'Part 5', questionGroups: [{
      id: 'group', questions: [{ id: 'one', questionNumber: 1, partNumber: 5, questionText: 'Question one',
        options: [{ id: 'b', label: 'B', text: 'Choice B' }] }],
    }],
  }] }
  const attempt = { id: 'draft', testId: 'quiz', status: 'in_progress', selectedParts: [5], introducedParts: [5],
    currentStage: 'questions', currentPartNumber: 5, currentQuestionId: 'one', listeningCompleted: true,
    startedAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    answers: {}, audioStates: {}, flaggedQuestionIds: [] }
  const { act, click, reload, waitFor, router, attemptApi } = await openExam(t, attempt, testRecord)
  const offline = new ApiClientError('Mất mạng', 0, undefined, 'NETWORK_ERROR')
  const retry = Promise.withResolvers()
  const save = t.mock.method(attemptApi, 'saveAttemptProgress', () => retry.promise)
  save.mock.mockImplementationOnce(async () => { throw offline })
  await act(async () => document.querySelector('button[aria-pressed]').click())
  await reload()
  assert.match(document.body.textContent, /Câu 1 \(B\)/)
  assert.equal(document.querySelector('button[aria-pressed]').getAttribute('aria-pressed'), 'false')
  const score = { attemptId: attempt.id, testId: 'quiz', testTitle: 'Reading', status: 'submitted',
    selectedParts: [5], startedAt: attempt.startedAt, submittedAt: attempt.startedAt, actualDurationSeconds: 5,
    totalQuestions: 1, correctCount: 1, accuracyPercent: 100, partStats: [],
    reviews: { one: { questionId: 'one', selectedOptionId: 'b', correctOptionId: 'b', isCorrect: true } } }
  const post = t.mock.method(httpClient, 'post', async () => { throw offline })
  const lookup = t.mock.method(attemptApi, 'getAttemptResult', async id => {
    assert.equal(id, 'draft')
    return score
  })
  await click('NỘP BÀI')
  await click('GỬI BÀI NGAY')
  assert.equal(post.mock.callCount(), 0)
  assert.equal(save.mock.callCount(), 2)
  assert.deepEqual(save.mock.calls[1].arguments, ['draft', { answers: { one: 'b' } }])
  const busy = [...document.querySelectorAll('button')].find(b => b.textContent === 'ĐANG NỘP…')
  assert.equal(busy.disabled, true)
  await act(async () => busy.click())
  await act(async () => retry.resolve({ ...attempt, answers: { one: 'b' } }))
  await waitFor(() => document.body.textContent.includes('Hoàn thành'))
  assert.equal(router.state.location.pathname, '/test-online/result/draft')
  assert.equal(post.mock.callCount(), 1)
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(sessionStorage.getItem('ec_exam_unsaved_v1:guest:draft'), null)
})

test('an unconfirmed submission can be retried on the same attempt and access errors are surfaced directly', async t => {
  const { httpClient, ApiClientError } = await import('../src/services/api/httpClient.ts')
  const { attemptApi } = await import('../src/features/test-online/api/attemptApi.ts')
  const score = { attemptId: 'same-id' }
  const post = t.mock.method(httpClient, 'post', async () => score)
  const lookup = t.mock.method(attemptApi, 'getAttemptResult', async () => null)
  post.mock.mockImplementationOnce(async () => { throw new ApiClientError('Timeout', 0, undefined, 'TIMEOUT_ERROR') })
  await assert.rejects(attemptApi.submitAttempt('same-id'), /Chưa xác nhận/)
  assert.deepEqual(await attemptApi.submitAttempt('same-id'), score)
  assert.deepEqual(post.mock.calls[0].arguments, post.mock.calls[1].arguments)
  post.mock.mockImplementationOnce(async () => { throw new ApiClientError('Sai phiên', 403) })
  await assert.rejects(attemptApi.submitAttempt('same-id'), /Sai phiên/)
  assert.equal(lookup.mock.callCount(), 1)
})

test('Reading moves while saves are pending and restores the saved question if navigation fails', async (t) => {
  const questions = [1, 2, 3].map(n => ({
    id: 'q' + n, questionNumber: n, partNumber: 5, questionText: 'Prompt ' + n,
    options: [{ id: 'a' + n, label: 'A', text: 'Choice ' + n }],
  }))
  const testRecord = { id: 'test', title: 'Reading', parts: [{
    id: 'p5', partNumber: 5, section: 'reading', title: 'Part 5',
    questionGroups: questions.map(q => ({ id: 'g' + q.id, questions: [q] })),
  }, {
    id: 'p7', partNumber: 7, section: 'reading', title: 'Part 7',
    questionGroups: [{ id: 'g7', partNumber: 7, passageText: 'A shared passage',
      questions: [4, 5].map(n => ({ ...questions[0], id: 'q' + n, questionNumber: n, partNumber: 7 })) }],
  }] }
  const attempt = {
    id: 'reading', testId: testRecord.id, status: 'in_progress', selectedParts: [5, 7], introducedParts: [5],
    startedAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    currentPartNumber: 5, currentStage: 'questions', currentQuestionId: 'q1', listeningCompleted: true,
    answers: {}, flaggedQuestionIds: [], audioStates: {},
  }
  const { act, attemptApi, click, getAttempt } = await openExam(t, attempt, testRecord)
  const writes = []
  t.mock.method(attemptApi, 'saveAttemptProgress', (_id, patch) => {
    const request = Promise.withResolvers()
    writes.push({ ...request, patch })
    return request.promise
  })
  await act(async () => document.querySelector('#test-question-q1 button[aria-pressed]').click())
  await click('CÂU TIẾP')
  assert.ok(document.getElementById('test-question-q2'))
  await click('CÂU TIẾP')
  assert.ok(document.getElementById('test-question-q3'))
  assert.equal(writes.length, 1)
  const answered = { ...attempt, answers: { q1: 'a1' } }
  await act(async () => writes[0].resolve(answered))
  assert.equal(writes[1].patch.currentQuestionId, 'q2')
  await act(async () => writes[1].resolve({ ...answered, currentQuestionId: 'q2' }))
  assert.ok(document.getElementById('test-question-q3'))
  assert.equal(writes[2].patch.currentQuestionId, 'q3')
  await act(async () => writes[2].reject(new Error('Mất kết nối')))
  assert.ok(document.getElementById('test-question-q2'))
  assert.match(document.querySelector('[role=alert]').textContent, /Mất kết nối/)
  const scrolled = t.mock.method(HTMLElement.prototype, 'scrollIntoView', function () { return this.id })
  const introduction = Promise.withResolvers()
  const confirm = t.mock.method(attemptApi, 'confirmPartIntroduction', () => introduction.promise)
  await act(async () => document.querySelector('button[aria-expanded]').click())
  await act(async () => document.querySelector('aside button[aria-label^="Câu 5"]').click())
  assert.ok(document.getElementById('test-question-q4'))
  assert.equal(scrolled.mock.calls.at(-1)?.result, 'test-question-q5')
  assert.deepEqual(confirm.mock.calls[0].arguments, ['reading', 7, 'q5'])
  const onLast = { ...answered, currentPartNumber: 7, introducedParts: [5, 7], currentQuestionId: 'q5' }
  await act(async () => introduction.resolve(onLast))
  await act(async () => document.querySelector('#test-question-q5 button[aria-pressed]').click())
  await act(async () => writes[3].reject(new Error('Mất phản hồi')))
  const stored = { ...onLast, answers: { ...answered.answers, q5: 'a1' } }
  getAttempt.mock.mockImplementationOnce(async () => stored)
  await click('Dùng bài đã lưu')
  assert.equal(document.querySelector('#test-question-q5 button[aria-pressed]').getAttribute('aria-pressed'), 'true')
  assert.equal(sessionStorage.getItem('ec_exam_unsaved_v1:guest:reading'), null)
})

test('moving to a new Reading part displays its instructions and questions while progress is in flight', async t => {
  const testRecord = { id: 'test', title: 'Reading', parts: [5, 6].map(n => ({
    id: 'p' + n, title: 'Part ' + n, partNumber: n, section: 'reading', instructions: [], importantNotes: [],
    questionGroups: [{ id: 'g' + n, questions: [{ id: 'q' + n, partNumber: n, questionNumber: n,
      questionText: 'Prompt ' + n, options: [{ id: 'a', label: 'A', text: 'Choice' }] }] }],
  })) }
  const attempt = { id: 'parts', testId: 'test', status: 'in_progress', selectedParts: [5, 6], introducedParts: [5],
    startedAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    currentPartNumber: 5, currentStage: 'questions', currentQuestionId: 'q5', listeningCompleted: true,
    answers: {}, flaggedQuestionIds: [], audioStates: {} }
  const { act, click, attemptApi } = await openExam(t, attempt, testRecord)
  const moved = Promise.withResolvers(), started = Promise.withResolvers()
  t.mock.method(attemptApi, 'saveAttemptProgress', () => moved.promise)
  const confirm = t.mock.method(attemptApi, 'confirmPartIntroduction', () => started.promise)
  await click('CÂU TIẾP')
  assert.match(document.body.textContent, /HƯỚNG DẪN PHẦN ĐỌC/)
  await click('BẮT ĐẦU')
  assert.ok(document.getElementById('test-question-q6'))
  assert.equal(confirm.mock.callCount(), 0)
  const intro = { ...attempt, currentPartNumber: 6, currentQuestionId: 'q6', currentStage: 'part_intro', timerPausedAt: new Date().toISOString() }
  await act(async () => moved.resolve(intro))
  assert.ok(document.getElementById('test-question-q6'))
  assert.deepEqual(confirm.mock.calls[0].arguments, ['parts', 6, 'q6'])
  await act(async () => started.reject(new Error('Mất kết nối')))
  assert.match(document.body.textContent, /HƯỚNG DẪN PHẦN ĐỌC/)
})

test('an audio-only Part 2 question keeps both panels with A, B and C on the right', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: Renderer } = await import('../src/features/test-online/components/TestQuestionRenderer.tsx')
  const question = {
    id: 'q2', questionNumber: 2, audioUrl: '/part2.mp3',
    options: ['A', 'B', 'C'].map((label) => ({ id: label, label, text: '' })),
  }
  const browser = new Window()
  try {
    browser.document.body.innerHTML = renderToStaticMarkup(createElement(Renderer, {
      mode: 'exam', part: { partNumber: 2 }, group: { id: 'g2', questions: [question] },
      answers: { q2: 'A' }, flaggedQuestionIds: [], onSelectAnswer() {}, onToggleFlag() {},
    }))
    const grid = browser.document.querySelector('.grid')
    assert.ok(grid.classList.contains('lg:grid-cols-[minmax(0,11fr)_minmax(0,10fr)]'))
    assert.equal(grid.childElementCount, 2)
    assert.match(grid.firstElementChild.textContent, /Câu 2/)
    const options = [...grid.lastElementChild.querySelectorAll('button[aria-pressed]')]
    assert.deepEqual(options.map((option) => option.textContent.trim()), ['A.', 'B.', 'C.'])
    assert.equal(options[0].getAttribute('aria-pressed'), 'true')
  } finally {
    await browser.happyDOM.close()
  }
})
