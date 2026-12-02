import { useAuth } from '@/features/auth/hooks/useAuth'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAsync } from '@/hooks/useAsync'
import { CLIENT_QUERY_KEYS } from '@/services/api/queryKeys'
import { attemptApi } from '@/features/test-online/api/attemptApi'
import { testApi } from '@/features/test-online/api/testApi'
import { historyApi } from '@/features/test-online/api/historyApi'
import { ApiClientError } from '@/services/api/httpClient'
import type { Test, TestAttempt, TestAttemptResult } from '@/features/test-online/types/test.types'

export interface ActiveAttemptSession {
  attempt: TestAttempt
  test: Test
}

type UpdateAttempt = (attempt: TestAttempt) => TestAttempt
type SaveProgress = (attempt: TestAttempt) => Promise<TestAttempt>
type AnswerChange = { questionId: string; optionId: string }
type ProgressQueue = {
  saved: TestAttempt
  drafts: Map<string, AnswerChange>
  sending: Set<AnswerChange>
  pending: Set<UpdateAttempt>
  writes: Map<Promise<TestAttempt>, AnswerChange | undefined>
  tail: Promise<void>
}

function draftKey(attempt: Pick<TestAttempt, 'id' | 'studentId'>) {
  return `ec_exam_unsaved_v1:${attempt.studentId ?? 'guest'}:${attempt.id}`
}

function persistDrafts(queue: ProgressQueue) {
  try {
    const key = draftKey(queue.saved)
    if (queue.drafts.size) sessionStorage.setItem(key, JSON.stringify([...queue.drafts.values()]))
    else sessionStorage.removeItem(key)
  } catch { /* Storage can be unavailable. Keep the choices in this tab's memory. */ }
}

function openQueue(saved: TestAttempt): ProgressQueue {
  const queue: ProgressQueue = { saved, drafts: new Map(), sending: new Set(), pending: new Set(), writes: new Map(), tail: Promise.resolve() }
  try {
    const items: unknown = JSON.parse(sessionStorage.getItem(draftKey(saved)) ?? '[]')
    if (saved.status === 'in_progress' && Array.isArray(items)) {
      for (const item of items) {
        if (typeof item?.questionId === 'string' && typeof item.optionId === 'string' && saved.answers[item.questionId] !== item.optionId) {
          queue.drafts.set(item.questionId, { questionId: item.questionId, optionId: item.optionId })
        }
      }
    }
  } catch { /* An unreadable draft cannot override the server's answers. */ }
  persistDrafts(queue)
  return queue
}

export function useTestAttemptProgress(serverAttempt?: TestAttempt) {
  const [view, setView] = useState<{ attempt: TestAttempt; saved: TestAttempt; unsaved: AnswerChange[] }>()
  const queueRef = useRef<ProgressQueue | null>(null)

  const refresh = useCallback((queue: ProgressQueue) => {
    if (queueRef.current !== queue) return
    setView({
      attempt: [...queue.pending].reduce((attempt, update) => update(attempt), queue.saved),
      saved: queue.saved,
      unsaved: [...queue.drafts.values()].filter(choice => !queue.sending.has(choice)),
    })
  }, [])

  useEffect(() => {
    if (!serverAttempt) {
      queueRef.current = null
      return
    }
    if (queueRef.current?.saved.id !== serverAttempt.id || serverAttempt.status !== 'in_progress') {
      queueRef.current = openQueue(serverAttempt)
      refresh(queueRef.current)
    }
  }, [serverAttempt, refresh])

  const saveProgress = useCallback((save: SaveProgress, optimistic?: UpdateAttempt, choice?: AnswerChange) => {
    const progress = queueRef.current
    if (!progress || progress.saved.id !== serverAttempt?.id) return Promise.reject(new Error('Chưa tải được lượt thi.'))
    if (choice) {
      progress.drafts.set(choice.questionId, choice)
      progress.sending.add(choice)
      persistDrafts(progress)
    }

    if (optimistic) {
      progress.pending.add(optimistic)
      refresh(progress)
    }

    // Mỗi phản hồi là toàn bộ lượt thi. Lưu theo thứ tự thao tác để tránh ghi đè tiến độ mới.
    const result = progress.tail.then(async () => {
      let confirmed = false
      try {
        if (progress.saved.status === 'in_progress') {
          progress.saved = await save(progress.saved)
          confirmed = true
        }
        return progress.saved
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 409) {
          // Một tab khác có thể đã chuyển câu. Dùng tiến độ máy chủ cho thao tác tiếp theo.
          const current = await attemptApi.getAttemptById(progress.saved.id)
          if (current) {
            progress.saved = current
            confirmed = true
          }
        }
        throw error
      } finally {
        if (choice) {
          progress.sending.delete(choice)
          if (confirmed && progress.drafts.get(choice.questionId) === choice && progress.saved.answers[choice.questionId] === choice.optionId) {
            progress.drafts.delete(choice.questionId)
          }
        }
        if (progress.saved.status !== 'in_progress') progress.drafts.clear()
        if (queueRef.current === progress && (choice || progress.saved.status !== 'in_progress')) persistDrafts(progress)
        if (optimistic) progress.pending.delete(optimistic)
        progress.writes.delete(result)
        refresh(progress)
      }
    })
    progress.writes.set(result, choice)
    progress.tail = result.then(() => {}, () => {})
    return result
  }, [serverAttempt?.id, refresh])

  const retryAnswers = useCallback(() => saveProgress(async saved => {
    const queue = queueRef.current
    if (!queue || queue.saved.id !== saved.id) return saved
    const choices = [...queue.drafts.values()].filter(choice => !queue.sending.has(choice))
    if (!choices.length) return saved
    const answers = Object.fromEntries(choices.map(choice => [choice.questionId, choice.optionId]))
    const updated = await attemptApi.saveAttemptProgress(saved.id, { answers })
    for (const choice of choices) {
      if (queue.drafts.get(choice.questionId) === choice) queue.drafts.delete(choice.questionId)
    }
    persistDrafts(queue)
    return updated
  }), [saveProgress])

  const keepServerAnswer = (questionId: string) => {
    const queue = queueRef.current
    const choice = queue?.drafts.get(questionId)
    return saveProgress(async saved => {
      const current = await attemptApi.getAttemptById(saved.id)
      if (!current) throw new Error('Không tìm thấy lượt thi để kiểm tra đáp án đã lưu.')
      if (queue && queue.drafts.get(questionId) === choice) {
        queue.drafts.delete(questionId)
        persistDrafts(queue)
      }
      return current
    })
  }

  const flushProgress = useCallback(async () => {
    const queue = queueRef.current
    if (!queue || queue.saved.id !== serverAttempt?.id) return true
    const writes = [...queue.writes]
    const results = await Promise.allSettled(writes.map(([write]) => write))
    return results.every((result, index) => {
      const choice = writes[index][1]
      return result.status === 'fulfilled' || Boolean(choice && !queue.drafts.has(choice.questionId))
    })
  }, [serverAttempt?.id])

  return {
    attempt: view?.attempt.id === serverAttempt?.id ? view?.attempt : serverAttempt,
    savedAttempt: view?.saved.id === serverAttempt?.id ? view?.saved : serverAttempt,
    unsavedAnswers: view?.attempt.id === serverAttempt?.id ? view?.unsaved ?? [] : [],
    retryAnswers, keepServerAnswer,
    saveProgress,
    flushProgress,
  }
}

export function useTestAttemptSession(attemptId: string) {
  const scope = useAuth().user?.id ?? 'guest'
  const fetcher = useCallback(async (): Promise<ActiveAttemptSession | null> => {
    if (!attemptId) return null
    const attempt = await attemptApi.getAttemptById(attemptId)
    if (!attempt) return null
    const test = await testApi.getTestById(attempt.testId)
    if (!test) throw new ApiClientError('Không tải được phiên bản đề gắn với lượt thi này.', 404)
    return { attempt, test }
  }, [attemptId])

  return useAsync(fetcher, [scope, attemptId], {
    queryKey: CLIENT_QUERY_KEYS.testOnline.attemptSession(scope, attemptId),
    revalidateOnMount: true,
    enabled: Boolean(attemptId),
  })
}

type SubmittedResult = { result: TestAttemptResult; test: Test }

export function useSubmitAttempt() {
  const client = useQueryClient()
  const scope = useAuth().user?.id ?? 'guest'
  return useCallback(async (attempt: TestAttempt, test: Test, reason: 'submitted' | 'expired') => {
    const result = await attemptApi.submitAttempt(attempt.id, reason)
    try { sessionStorage.removeItem(draftKey(attempt)) } catch { /* Storage is optional. */ }
    client.setQueryData<SubmittedResult>(CLIENT_QUERY_KEYS.testOnline.submittedResult(scope, attempt.id), { result, test })
  }, [client, scope])
}

export function useTestAttemptResult(attemptId: string) {
  const client = useQueryClient()
  const scope = useAuth().user?.id ?? 'guest'
  const fetcher = useCallback(async () => {
    if (!attemptId) return null
    // Chỉ dùng phản hồi nộp bài cho lần mở ngay sau đó. Mở lại sẽ kiểm tra phiên trên máy chủ.
    const key = CLIENT_QUERY_KEYS.testOnline.submittedResult(scope, attemptId)
    const submitted = client.getQueryData<SubmittedResult>(key)
    if (submitted) {
      client.removeQueries({ queryKey: key, exact: true })
      return { ...submitted, attempt: null }
    }
    return historyApi.getHistoryDetail(attemptId)
  }, [attemptId, client, scope])

  return useAsync(fetcher, [scope, attemptId], {
    queryKey: CLIENT_QUERY_KEYS.testOnline.attemptResult(scope, attemptId),
    revalidateOnMount: true,
    enabled: Boolean(attemptId),
  })
}
