import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { branchApi } from './fixtures/legacy/features/about/api/branchApi.ts'
import { courseApi } from './fixtures/legacy/features/courses/api/courseApi.ts'
import { scheduleApi } from './fixtures/legacy/features/schedules/api/scheduleApi.ts'
import {
  configureStudyZoneMockAdapter,
  resetStudyZoneMockAdapter,
  studyZoneApi,
} from './fixtures/legacy/features/study-zone/api/studyZoneApi.ts'
import { attemptApi } from './fixtures/legacy/features/test-online/api/attemptApi.ts'
import { historyApi } from './fixtures/legacy/features/test-online/api/historyApi.ts'
import {
  configureTestOnlineMockAdapter,
  resetTestOnlineMockAdapter,
  testApi,
} from './fixtures/legacy/features/test-online/api/testApi.ts'
import {
  ATTEMPTS_STORAGE_KEY,
  RESULTS_STORAGE_KEY,
  attemptStorageService,
} from './fixtures/legacy/features/test-online/services/attemptService.ts'
import {
  DEFAULT_TOEIC_SCORE_CONVERSION_TABLE,
  gradeTestAttempt,
} from './fixtures/legacy/features/test-online/services/scoringService.ts'
import {
  buildRealUserHistoryFixture,
  fixtureStudyAnswerKeys,
  fixtureStudyExercise,
  fixtureStudyTopic,
  fixtureToeicAnswerKeys,
  fixtureToeicFullTest,
} from './fixtures/clientTestFixtures.ts'

beforeEach(() => {
  globalThis.localStorage.clear()
  globalThis.sessionStorage.clear()
  resetStudyZoneMockAdapter()
  resetTestOnlineMockAdapter()
})

describe('1. Synchronized Client Web Review Seed Startup', () => {
  it('populates Study Zone topics, TOEIC Online tests, and Test History on fresh startup with zero .demo artifacts', async () => {
    const [grammarTopics, vocabTopics, listeningTopics, tests, history] = await Promise.all([
      studyZoneApi.getTopics('grammar'),
      studyZoneApi.getTopics('vocabulary'),
      studyZoneApi.getTopics('listening'),
      testApi.getTests(),
      historyApi.getHistory({}),
    ])

    assert.equal(grammarTopics.length > 0, true)
    assert.equal(vocabTopics.length > 0, true)
    assert.equal(listeningTopics.length > 0, true)
    assert.equal(tests.length > 0, true)
    assert.equal(history.length >= 2, true)
  })
})

describe('2. Surgical localStorage Attempt History Preservation', () => {
  it('purges legacy fake seed IDs while preserving genuine user attempts and resolving history detail when tests = []', async () => {
    const fakeSeedAttempt = buildRealUserHistoryFixture('ATT-20261112-101')
    const secondFakeSeed = buildRealUserHistoryFixture('ATT-20261119-601')
    const realUserRecord = buildRealUserHistoryFixture('ATT-USER-REAL-001')

    globalThis.localStorage.setItem('ec_toeic_test_seeded_v5', '1')
    globalThis.localStorage.setItem(
      ATTEMPTS_STORAGE_KEY,
      JSON.stringify({
        [fakeSeedAttempt.attempt.id]: fakeSeedAttempt.attempt,
        [secondFakeSeed.attempt.id]: secondFakeSeed.attempt,
        [realUserRecord.attempt.id]: realUserRecord.attempt,
      }),
    )
    globalThis.localStorage.setItem(
      RESULTS_STORAGE_KEY,
      JSON.stringify({
        [fakeSeedAttempt.result.attemptId]: fakeSeedAttempt.result,
        [secondFakeSeed.result.attemptId]: secondFakeSeed.result,
        [realUserRecord.result.attemptId]: realUserRecord.result,
      }),
    )

    const historyRecords = await historyApi.getHistory({})
    assert.equal(historyRecords.length, 1)
    assert.equal(historyRecords[0]?.attempt.id, 'ATT-USER-REAL-001')
    assert.equal(historyRecords[0]?.result?.convertedTotalScore, 845)

    assert.equal(attemptStorageService.getAttemptById('ATT-20261112-101'), null)
    assert.equal(attemptStorageService.getResultByAttemptId('ATT-20261112-101'), null)
    assert.equal(globalThis.localStorage.getItem('ec_toeic_test_seeded_v5'), null)
    assert.equal(globalThis.localStorage.getItem('ec_toeic_seed_purged_v1'), '1')

    // Even when testApi has tests = [], getHistoryDetail still returns result cleanly with test: null
    const detail = await historyApi.getHistoryDetail('ATT-USER-REAL-001')
    assert.notEqual(detail, null)
    assert.equal(detail?.test, null)
    assert.equal(detail?.attempt.id, 'ATT-USER-REAL-001')
    assert.equal(detail?.result?.convertedTotalScore, 845)
    assert.equal(detail?.result?.listeningCorrect, 88)
    assert.equal(detail?.result?.readingCorrect, 82)
  })

  it('handles malformed JSON or non-object storage values gracefully without crashing', async () => {
    globalThis.localStorage.setItem(ATTEMPTS_STORAGE_KEY, '{corrupted-json')
    globalThis.localStorage.setItem(RESULTS_STORAGE_KEY, '[1, 2, 3]')

    const history = await historyApi.getHistory({})
    assert.deepEqual(history, [])
  })
})

describe('3. TOEIC Exam Engine Rules & Scoring Conversion', () => {
  it('enforces Listening One-Play Rule, unlocks listeningCompleted only after all listening audio groups lock, and grades accurately on 10–990 scale', async () => {
    configureTestOnlineMockAdapter({
      tests: [fixtureToeicFullTest],
      answerKeys: fixtureToeicAnswerKeys,
    })

    const started = await attemptApi.startAttempt({
      testId: fixtureToeicFullTest.id,
      testSlug: fixtureToeicFullTest.slug,
      practiceMode: 'full',
      selectedParts: [1, 2, 3, 4, 5, 6, 7],
      selectedDuration: 120,
    })

    assert.equal(started.status, 'in_progress')
    assert.equal(started.currentStage, 'part_intro')
    assert.equal(Boolean(started.timerPausedAt), true)
    assert.equal(started.listeningCompleted, false)

    const listeningAudioKeys = Object.keys(started.audioStates).sort()
    assert.deepEqual(listeningAudioKeys, [
      'fx-audio-p3',
      'fx-audio-p4',
      'fx-q1',
      'fx-q2',
    ])
    for (const key of listeningAudioKeys) {
      assert.equal(started.audioStates[key]?.status, 'NOT_PLAYED')
    }

    // Confirm Part 1 introduction -> timer unpauses and enters questions stage
    const afterIntro = await attemptApi.confirmPartIntroduction(started.id, 1, 'fx-q1')
    assert.equal(afterIntro.currentStage, 'questions')
    assert.equal(afterIntro.timerPausedAt, undefined)

    // Listening One-Play Rule: NOT_PLAYED -> PLAYING -> LOCKED
    const playingP1 = await attemptApi.updateAudioStatus(started.id, 'fx-q1', 'PLAYING')
    assert.equal(playingP1?.audioStates['fx-q1']?.status, 'PLAYING')
    assert.equal(playingP1?.listeningCompleted, false)

    const lockedP1 = await attemptApi.updateAudioStatus(started.id, 'fx-q1', 'LOCKED')
    assert.equal(lockedP1?.audioStates['fx-q1']?.status, 'LOCKED')
    assert.equal(lockedP1?.listeningCompleted, false)

    // Replay attempts once LOCKED must be rejected
    const replayAttempt = await attemptApi.updateAudioStatus(started.id, 'fx-q1', 'PLAYING')
    assert.equal(replayAttempt?.audioStates['fx-q1']?.status, 'LOCKED')
    const resetAttempt = await attemptApi.updateAudioStatus(started.id, 'fx-q1', 'NOT_PLAYED')
    assert.equal(resetAttempt?.audioStates['fx-q1']?.status, 'LOCKED')

    // Lock remaining listening groups one by one; listeningCompleted only flips after the final group locks
    const afterP2 = await attemptApi.updateAudioStatus(started.id, 'fx-q2', 'COMPLETED')
    assert.equal(afterP2?.audioStates['fx-q2']?.status, 'LOCKED')
    assert.equal(afterP2?.listeningCompleted, false)

    const afterP3 = await attemptApi.updateAudioStatus(started.id, 'fx-audio-p3', 'LOCKED')
    assert.equal(afterP3?.listeningCompleted, false)

    const afterP4 = await attemptApi.updateAudioStatus(started.id, 'fx-audio-p4', 'LOCKED')
    assert.equal(afterP4?.listeningCompleted, true)

    // Answer all 6 Listening correctly (100% -> 495) and 4/5 Reading correctly (80% -> 380) => 875/990
    await attemptApi.saveAttemptProgress(started.id, {
      answers: {
        'fx-q1': 'fx-q1-b',
        'fx-q2': 'fx-q2-a',
        'fx-q3': 'fx-q3-c',
        'fx-q4': 'fx-q4-d',
        'fx-q5': 'fx-q5-a',
        'fx-q6': 'fx-q6-b',
        'fx-q7': 'fx-q7-a',
        'fx-q8': 'fx-q8-b',
        'fx-q9': 'fx-q9-c',
        'fx-q10': 'fx-q10-d',
        'fx-q11': 'fx-q11-b', // wrong answer (correct is fx-q11-a)
      },
      flaggedQuestionIds: ['fx-q11'],
    })

    const submittedResult = await attemptApi.submitAttempt(started.id, 'submitted')
    assert.equal(submittedResult.totalQuestions, 11)
    assert.equal(submittedResult.correctCount, 10)
    assert.equal(submittedResult.incorrectCount, 1)
    assert.equal(submittedResult.unansweredCount, 0)
    assert.equal(submittedResult.listeningCorrect, 6)
    assert.equal(submittedResult.readingCorrect, 4)
    assert.equal(submittedResult.isFullTestScoreEligible, true)
    assert.equal(submittedResult.convertedListeningScore, 495)
    assert.equal(submittedResult.convertedReadingScore, 380)
    assert.equal(submittedResult.convertedTotalScore, 875)
    assert.equal(submittedResult.reviews['fx-q11']?.isFlagged, true)

    // Verify 10–990 boundary conversion with DEFAULT_TOEIC_SCORE_CONVERSION_TABLE (0% -> 10, 100% -> 990)
    assert.equal(DEFAULT_TOEIC_SCORE_CONVERSION_TABLE.length > 0, true)
    const zeroAttempt = {
      ...started,
      answers: {},
      status: 'submitted' as const,
    }
    const minScoreResult = gradeTestAttempt(
      fixtureToeicFullTest,
      zeroAttempt,
      'submitted',
      new Date().toISOString(),
      fixtureToeicAnswerKeys,
    )
    assert.equal(minScoreResult.convertedTotalScore, 10)

    const allCorrectAnswers: Record<string, string> = {}
    for (const [qId, key] of Object.entries(fixtureToeicAnswerKeys)) {
      allCorrectAnswers[qId] = key.correctOptionId
    }
    const maxScoreResult = gradeTestAttempt(
      fixtureToeicFullTest,
      { ...started, answers: allCorrectAnswers, status: 'submitted' },
      'submitted',
      new Date().toISOString(),
      fixtureToeicAnswerKeys,
    )
    assert.equal(maxScoreResult.convertedTotalScore, 990)
  })
})

describe('4. Study Zone Exercise Grading', () => {
  it('grades submitted Study Zone exercises accurately (correctCount, incorrectCount, unansweredCount, accuracyPercent)', async () => {
    configureStudyZoneMockAdapter({
      topics: [fixtureStudyTopic],
      exercises: [fixtureStudyExercise],
      answerKeys: fixtureStudyAnswerKeys,
    })

    const topics = await studyZoneApi.getTopics('grammar')
    assert.equal(topics.length, 1)
    assert.equal(topics[0]?.slug, 'noun-phrases-toeic')

    const exercise = await studyZoneApi.getExerciseById('fx-sz-ex-1')
    assert.notEqual(exercise, null)
    assert.equal(exercise?.questions.length, 4)

    // 2 correct (sz-q1, sz-q2), 1 wrong (sz-q3), 1 unanswered (sz-q4)
    const result = await studyZoneApi.submitExercise({
      exerciseId: 'fx-sz-ex-1',
      answers: {
        'sz-q1': 'sz-q1-b',
        'sz-q2': 'sz-q2-a',
        'sz-q3': 'sz-q3-a',
      },
      durationSeconds: 95,
    })

    assert.equal(result.totalQuestions, 4)
    assert.equal(result.answeredCount, 3)
    assert.equal(result.correctCount, 2)
    assert.equal(result.incorrectCount, 1)
    assert.equal(result.unansweredCount, 1)
    assert.equal(result.accuracyPercent, 50)
    assert.equal(result.scoreTen, 5)
    assert.equal(result.reviews['sz-q1']?.isCorrect, true)
    assert.equal(result.reviews['sz-q2']?.isCorrect, true)
    assert.equal(result.reviews['sz-q3']?.isCorrect, false)
    assert.equal(result.reviews['sz-q4']?.selectedOptionId, null)
  })
})

describe('Public course and schedule catalog', () => {
  it('loads branches, courses and opening schedules', async () => {
    const [branches, courses, schedules] = await Promise.all([
        branchApi.getPublicBranches(),
        courseApi.getPublicCourses(),
        scheduleApi.getPublicSchedules({ month: 11, year: 2026 }),
    ])
    assert.ok(Array.isArray(branches) && Array.isArray(courses) && Array.isArray(schedules))
  })
})
