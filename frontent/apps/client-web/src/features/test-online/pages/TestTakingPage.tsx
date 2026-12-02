import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  LayoutGrid,
  Lock,
  Send,
  X,
} from 'lucide-react'
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/ui/StateViews'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { ApiClientError } from '@/services/api/httpClient'
import { useSubmitAttempt, useTestAttemptProgress, useTestAttemptSession } from '@/features/test-online/hooks/useTestAttempt'
import { useTestTimer } from '@/features/test-online/hooks/useTestTimer'
import { attemptApi } from '@/features/test-online/api/attemptApi'
import TestTimer from '@/features/test-online/components/TestTimer'
import PartIntroduction from '@/features/test-online/components/PartIntroduction'
import TestQuestionRenderer from '@/features/test-online/components/TestQuestionRenderer'
import QuestionNavigator from '@/features/test-online/components/QuestionNavigator'
import TestSubmitModal from '@/features/test-online/components/TestSubmitModal'
import ExitExamConfirmModal from '@/features/test-online/components/ExitExamConfirmModal'
import {
  isMultiQuestionSharedGroup,
  normalizeGroupMedia,
  normalizeQuestionMedia,
} from '@/features/test-online/utils/questionMedia'
import type {
  QuestionGroup,
  TestAttempt,
  TestPart,
  TestQuestion,
  ToeicPartNumber,
} from '@/features/test-online/types/test.types'

interface ExamStepCursor {
  part: TestPart
  group: QuestionGroup
  /** Nếu là bài theo từng câu đơn (Part 1, Part 2, Part 5) thì mỗi bước là 1 câu riêng lẻ */
  singleQuestion?: TestQuestion
  firstQuestionId: string
  stepLabel: string
}

export default function TestTakingPage() {
  const { attemptId = '' } = useParams<{ attemptId: string }>()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { data: session, loading, error, retry } = useTestAttemptSession(attemptId)
  const submitAttempt = useSubmitAttempt()

  const { attempt, savedAttempt, saveProgress, flushProgress, unsavedAnswers, retryAnswers, keepServerAnswer } = useTestAttemptProgress(session?.attempt)
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null)
  const [submitModalOpen, setSubmitModalOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [progressError, setProgressError] = useState<string | null>(null)
  const [closingAudio, setClosingAudio] = useState<{ id: string; saving: boolean } | null>(null)
  const [exitModalOpen, setExitModalOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitReason, setSubmitReason] = useState<'submitted' | 'expired'>('submitted')
  const [retryingAnswers, setRetryingAnswers] = useState(false)
  const [navDrawerOpen, setNavDrawerOpen] = useState(false)

  const allowLeaveRef = useRef(false)
  const scrollTargetRef = useRef<string | null>(null)
  const test = session?.test ?? null

  const reportProgressError = useCallback((err: unknown) => {
    setProgressError(err instanceof Error ? err.message : 'Không thể lưu tiến độ. Vui lòng thử lại.')
  }, [])

  const isExamInProgress = Boolean(
    attempt && attempt.status === 'in_progress' && !submitting,
  )

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isExamInProgress &&
      !allowLeaveRef.current &&
      currentLocation.pathname !== nextLocation.pathname &&
      !nextLocation.pathname.startsWith('/test-online/result/'),
  )

  useEffect(() => {
    if (!isExamInProgress) return
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isExamInProgress])

  useEffect(() => {
    if (attempt && attempt.status !== 'in_progress' && !submitting) {
      navigate(`/test-online/result/${attempt.id}`, { replace: true })
    }
  }, [attempt, submitting, navigate])

  const selectedParts = attempt?.selectedParts
  const activeParts = useMemo(() => {
    if (!test || !selectedParts) return []
    const set = new Set(selectedParts)
    return test.parts
      .filter((p) => set.has(p.partNumber))
      .sort((a, b) => a.partNumber - b.partNumber)
  }, [test, selectedParts])

  /**
   * Chuỗi bước làm bài:
   * - Part 1, Part 2, Part 5 (câu đơn): mỗi bước là 1 câu riêng lẻ.
   * - Part 3, Part 4, Part 6, Part 7 (cụm câu dùng chung đoạn hội thoại / bài nói / đoạn văn): mỗi bước là 1 cụm câu hỏi.
   */
  const examSteps = useMemo<ExamStepCursor[]>(() => {
    const steps: ExamStepCursor[] = []
    for (const part of activeParts) {
      for (const group of part.questionGroups) {
        const isSharedMultiQuestionStimulus = isMultiQuestionSharedGroup(group)

        if (!isSharedMultiQuestionStimulus) {
          for (const q of group.questions) {
            steps.push({
              part,
              group,
              singleQuestion: q,
              firstQuestionId: q.id,
              stepLabel: `Câu ${q.questionNumber}`,
            })
          }
        } else {
          const firstNum = group.questions[0]?.questionNumber ?? 1
          const lastNum =
            group.questions[group.questions.length - 1]?.questionNumber ?? firstNum
          steps.push({
            part,
            group,
            firstQuestionId: group.questions[0]?.id ?? '',
            stepLabel: `Câu ${firstNum} – ${lastNum}`,
          })
        }
      }
    }
    return steps
  }, [activeParts])

  const totalQuestions = useMemo(
    () =>
      activeParts.reduce(
        (sum, p) =>
          sum + p.questionGroups.reduce((gSum, g) => gSum + g.questions.length, 0),
        0,
      ),
    [activeParts],
  )

  const answeredCount = useMemo(
    () => (attempt ? Object.keys(attempt.answers).length : 0),
    [attempt],
  )

  const finishAttempt = useCallback(async (reason: 'submitted' | 'expired') => {
    if (!attempt || !test || attempt.status !== 'in_progress' || allowLeaveRef.current) return
    setSubmitting(true)
    setSubmitError(null)
    setSubmitReason(reason)
    setSubmitModalOpen(true)
    allowLeaveRef.current = true
    try {
      const saved = await flushProgress()
      if (reason === 'submitted') {
        if (!saved) throw new Error('Có thay đổi chưa lưu. Kiểm tra các câu được báo lỗi rồi gửi lại.')
        await retryAnswers()
      }
      await submitAttempt(attempt, test, reason)
      navigate(`/test-online/result/${attempt.id}`, { replace: true })
    } catch (err) {
      if (reason === 'expired' && err instanceof ApiClientError && err.status === 409) {
        setSubmitReason('submitted')
        setSubmitModalOpen(false)
        setProgressError(err.message)
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Chưa xác nhận được kết quả. Vui lòng thử lại.')
      }
      allowLeaveRef.current = false
      setSubmitting(false)
    }
  }, [attempt, test, navigate, flushProgress, retryAnswers, submitAttempt])

  const handleAutoExpire = useCallback(() => { void finishAttempt('expired') }, [finishAttempt])

  const timer = useTestTimer(
    savedAttempt?.deadlineAt,
    savedAttempt?.status === 'in_progress' && savedAttempt.currentStage === 'questions',
    handleAutoExpire,
    savedAttempt?.currentStage === 'part_intro'
      ? (savedAttempt.timerPausedAt ?? savedAttempt.startedAt)
      : undefined,
  )

  const currentPart = useMemo(() => {
    if (!attempt) return activeParts[0]
    return (
      activeParts.find((p) => p.partNumber === attempt.currentPartNumber) ?? activeParts[0]
    )
  }, [activeParts, attempt])

  const currentGroup = currentPart?.questionGroups.find((group) =>
    group.questions.some((question) => question.id === attempt?.currentQuestionId),
  ) ?? currentPart?.questionGroups[0]

  const activeQuestionId =
    (currentGroup?.questions.some((question) => question.id === selectedQuestionId)
      ? selectedQuestionId
      : attempt?.currentQuestionId) ?? currentGroup?.questions[0]?.id ?? ''

  const moveToPartAndGroup = async (
    targetPart: TestPart,
    targetGroup: QuestionGroup,
    questionId = targetGroup.questions[0]?.id,
    { skipIntroIfReading = false, scrollToQuestion = false } = {},
  ) => {
    if (!attempt || !questionId || allowLeaveRef.current) return

    scrollTargetRef.current = scrollToQuestion ? questionId : null
    setProgressError(null)
    setSelectedQuestionId(null)
    const cursor = {
      currentPartNumber: targetPart.partNumber,
      currentQuestionId: questionId,
      listeningJustCompletedNotice: false,
    }
    const previewReadingCursor = (visible: TestAttempt): TestAttempt => {
      if (!visible.listeningCompleted || visible.status !== 'in_progress') return visible
      const introduced = visible.introducedParts.includes(targetPart.partNumber)
      return {
        ...visible, ...cursor,
        currentStage: introduced || skipIntroIfReading ? 'questions' : 'part_intro',
        introducedParts: !introduced && skipIntroIfReading ? [...visible.introducedParts, targetPart.partNumber] : visible.introducedParts,
      }
    }
    try {
      await saveProgress((saved) => {
        if (skipIntroIfReading && targetPart.section === 'reading' &&
          !saved.introducedParts.includes(targetPart.partNumber)) {
          return attemptApi.confirmPartIntroduction(saved.id, targetPart.partNumber, questionId)
        }
        return attemptApi.saveAttemptProgress(saved.id, cursor)
      }, targetPart.section === 'reading' ? previewReadingCursor : undefined)
    } catch (err) {
      if (scrollTargetRef.current === questionId) scrollTargetRef.current = null
      reportProgressError(err)
    }
  }

  const handleConfirmPartIntro = async () => {
    if (!attempt || !currentPart || !activeQuestionId || allowLeaveRef.current) return
    setProgressError(null)
    try {
      await saveProgress((saved) => attemptApi.confirmPartIntroduction(
        saved.id,
        currentPart.partNumber,
        activeQuestionId,
      ), currentPart.section === 'reading' ? (visible) => ({
        ...visible, currentStage: 'questions', currentPartNumber: currentPart.partNumber, currentQuestionId: activeQuestionId,
        introducedParts: visible.introducedParts.includes(currentPart.partNumber) ? visible.introducedParts : [...visible.introducedParts, currentPart.partNumber],
      }) : undefined)
    } catch (err) {
      reportProgressError(err)
    }
  }

  const handleSelectAnswer = (questionId: string, optionId: string) => {
    if (!attempt || attempt.status !== 'in_progress' || allowLeaveRef.current || listeningAnswersClosed) return
    setProgressError(null)
    setSelectedQuestionId(questionId)
    const answers = { [questionId]: optionId }
    void saveProgress(
      (saved) => {
        const canUpdateCursor = !currentStep?.singleQuestion
          && currentGroup?.questions.some((question) => question.id === saved.currentQuestionId)
        return attemptApi.saveAttemptProgress(saved.id, {
          answers,
          currentQuestionId: canUpdateCursor ? questionId : undefined,
        })
      },
      (visible) => ({ ...visible, answers: { ...visible.answers, ...answers } }),
      { questionId, optionId },
    ).catch(reportProgressError)
  }

  const handleToggleFlag = (questionId: string) => {
    if (!attempt || attempt.status !== 'in_progress' || allowLeaveRef.current) return
    setProgressError(null)
    const shouldFlag = !attempt.flaggedQuestionIds.includes(questionId)
    const updateFlags = (saved: TestAttempt) => {
      const ids = new Set(saved.flaggedQuestionIds)
      if (shouldFlag) ids.add(questionId)
      else ids.delete(questionId)
      return { ...saved, flaggedQuestionIds: [...ids] }
    }
    void saveProgress(
      (saved) => attemptApi.saveAttemptProgress(saved.id, {
        flaggedQuestionIds: updateFlags(saved).flaggedQuestionIds,
      }),
      updateFlags,
    ).catch(reportProgressError)
  }

  const handleAudioPlayStarted = useCallback(async (audioGroupId: string) => {
    try {
      await saveProgress(async (saved) =>
        await attemptApi.updateAudioStatus(saved.id, audioGroupId, 'PLAYING') ?? saved,
      )
    } catch (err) {
      reportProgressError(err)
      throw err
    }
  }, [saveProgress, reportProgressError])

  const currentStepIndex = useMemo(() => {
    if (!currentGroup) return 0
    const byQuestion = examSteps.findIndex(
      (step) =>
        step.group.id === currentGroup.id &&
        (step.singleQuestion ? step.singleQuestion.id === attempt?.currentQuestionId : true),
    )
    if (byQuestion >= 0) return byQuestion
    return Math.max(
      0,
      examSteps.findIndex((step) => step.group.id === currentGroup.id),
    )
  }, [examSteps, currentGroup, attempt?.currentQuestionId])

  const currentStep = examSteps[currentStepIndex]

  // Cuộn về đầu trang khi chuyển bước làm bài / chuyển cụm câu / chuyển Part (không cuộn khi chọn đáp án câu dưới trong cùng cụm)
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [
    attemptId,
    attempt?.currentPartNumber,
    attempt?.currentStage,
    currentStepIndex,
  ])

  useEffect(() => {
    if (navDrawerOpen || scrollTargetRef.current !== activeQuestionId) return
    const question = document.getElementById(`test-question-${activeQuestionId}`)
    if (question) {
      scrollTargetRef.current = null
      question.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [navDrawerOpen, activeQuestionId, attempt?.currentStage, currentStepIndex])

  const handleAudioPlayCompleted = useCallback(async (audioGroupId: string) => {
    setClosingAudio({ id: audioGroupId, saving: true })
    try {
      await retryAnswers()
      const updated = await saveProgress(async (saved) =>
        await attemptApi.updateAudioStatus(saved.id, audioGroupId, 'LOCKED') ?? saved,
      )
      setSelectedQuestionId(null)
      setClosingAudio(null)
      if (updated.status === 'in_progress' && updated.listeningCompleted &&
        !activeParts.some((part) => part.section === 'reading') && !allowLeaveRef.current) {
        setSubmitModalOpen(true)
      }
    } catch (err) {
      setClosingAudio({ id: audioGroupId, saving: false })
      reportProgressError(err)
      throw err
    }
  }, [activeParts, saveProgress, retryAnswers, reportProgressError])

  const isListeningSection = currentPart?.section === 'listening'
  const singleQuestion = currentStep?.singleQuestion

  // Kiểm tra bước hiện tại có file âm thanh hay bị khuyết âm thanh:
  // Nếu là Part 1–4 có âm thanh -> tự chuyển câu khi hết âm thanh (ẩn nút CÂU TIẾP).
  // Nếu câu ở Part 1–4 bị bỏ trống/khuyết âm thanh -> tự hiện nút CÂU TIẾP để không bao giờ kẹt bài thi.
  const currentStepAudioKey = useMemo(() => {
    if (!isListeningSection || !currentGroup) return ''
    const gMedia = normalizeGroupMedia(currentGroup)
    if (singleQuestion) {
      const qMedia = normalizeQuestionMedia(singleQuestion)
      if (qMedia.audios.length > 0 && gMedia.audios.length === 0) {
        return singleQuestion.id
      }
      if (gMedia.audios.length > 0) {
        return currentGroup.audioGroupId ?? currentGroup.id
      }
      return ''
    }
    return gMedia.audios.length > 0 ? (currentGroup.audioGroupId ?? currentGroup.id) : ''
  }, [currentGroup, singleQuestion, isListeningSection])

  const isListeningWithAudio = isListeningSection && Boolean(currentStepAudioKey)
  const currentAudioState = attempt?.audioStates[currentStepAudioKey]
  const listeningAnswersClosed = isListeningSection && (
    closingAudio?.id === currentStepAudioKey || attempt?.listeningCompleted ||
    currentAudioState?.status === 'COMPLETED' || currentAudioState?.status === 'LOCKED'
  )

  // Ở phần Reading (Part 5, 6, 7): cho phép chuyển qua lại tự do giữa các câu và các cụm câu thuộc Reading (nhưng không lùi ngược vào Listening)
  const canGoPrevStep = useMemo(() => {
    if (!attempt || isListeningSection || currentStepIndex <= 0) return false
    const prevStep = examSteps[currentStepIndex - 1]
    if (!prevStep) return false
    return prevStep.part.section === 'reading'
  }, [attempt, isListeningSection, currentStepIndex, examSteps])

  const canGoNextStep = useMemo(() => {
    if (!attempt || isListeningWithAudio || currentStepIndex >= examSteps.length - 1) {
      return false
    }
    const nextStep = examSteps[currentStepIndex + 1]
    if (!nextStep) return false
    if (isListeningSection) {
      return true
    }
    return nextStep.part.section === 'reading'
  }, [attempt, isListeningSection, isListeningWithAudio, currentStepIndex, examSteps])

  const handleGoPrevStep = () => {
    if (!canGoPrevStep) return
    const prev = examSteps[currentStepIndex - 1]
    if (prev) {
      void moveToPartAndGroup(prev.part, prev.group, prev.firstQuestionId, { skipIntroIfReading: true })
    }
  }

  const handleGoNextStep = () => {
    if (!canGoNextStep) return
    const next = examSteps[currentStepIndex + 1]
    if (next) {
      void moveToPartAndGroup(next.part, next.group, next.firstQuestionId)
    }
  }

  const handleJumpToQuestion = (
    partNumber: ToeicPartNumber,
    groupId: string,
    questionId: string,
  ) => {
    if (!attempt) return
    const targetPart = activeParts.find((p) => p.partNumber === partNumber)
    const targetGroup = targetPart?.questionGroups.find((g) => g.id === groupId)
    if (!targetPart || !targetGroup) return

    // Trong phần Listening: chỉ cho phép cuộn giữa các câu nằm trong ĐÚNG cụm đang phát hiện tại (Part 3, 4), cấm chuyển sang câu khác hoặc Part khác
    if (targetPart.section === 'listening') {
      const isSameActiveListeningGroup =
        !attempt.listeningCompleted &&
        attempt.currentStage === 'questions' &&
        currentPart?.partNumber === targetPart.partNumber &&
        currentGroup?.id === targetGroup.id

      if (!isSameActiveListeningGroup || (currentStep?.singleQuestion && currentStep.singleQuestion.id !== questionId)) {
        return
      }

      setNavDrawerOpen(false)
      scrollTargetRef.current = questionId
      setSelectedQuestionId(questionId)
      return
    }

    // Chặn nhảy vào Reading nếu chưa hoàn thành Listening
    if (!attempt.listeningCompleted) {
      return
    }

    // Phần Reading (Part 5, 6, 7): cho phép nhảy tự do tới bất kỳ câu đơn hoặc cụm câu nào
    setNavDrawerOpen(false)
    const isMultiQuestionGroup = isMultiQuestionSharedGroup(targetGroup)

    void moveToPartAndGroup(targetPart, targetGroup, questionId, {
      skipIntroIfReading: true, scrollToQuestion: isMultiQuestionGroup,
    })
  }

  const resolveUnsavedAnswers = async (useServerForQuestion?: string) => {
    if (retryingAnswers || allowLeaveRef.current) return
    setRetryingAnswers(true)
    setProgressError(null)
    try {
      if (useServerForQuestion) await keepServerAnswer(useServerForQuestion)
      else await retryAnswers()
    } catch (err) {
      reportProgressError(err)
    } finally {
      setRetryingAnswers(false)
    }
  }

  const unsavedLabels = unsavedAnswers.map(change => {
    const question = activeParts.flatMap(part => part.questionGroups).flatMap(group => group.questions)
      .find(q => q.id === change.questionId)
    const option = question?.options.find(item => item.id === change.optionId)
    return { id: change.questionId, label: question ? `Câu ${question.questionNumber}${option ? ` (${option.label})` : ''}` : 'Lựa chọn cũ' }
  })

  const handleConfirmExitExam = () => {
    allowLeaveRef.current = true
    setExitModalOpen(false)
    if (blocker.state === 'blocked') {
      blocker.proceed()
      return
    }
    if (test) {
      navigate(`/test-online/${test.slug}`)
    } else {
      navigate('/test-online')
    }
  }

  const handleCancelExitExam = () => {
    if (blocker.state === 'blocked') {
      blocker.reset()
    }
    setExitModalOpen(false)
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12">
        <LoadingBlock label="Đang tải phòng thi TOEIC trực tuyến..." />
      </div>
    )
  }

  if (error) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12">
        <ErrorBlock message={error} onRetry={retry} />
      </div>
    )
  }

  if (!attempt) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12">
        <EmptyBlock
          title="Không tìm thấy phiên làm bài"
          description="Hãy mở lượt thi bằng tài khoản hoặc trình duyệt đã dùng khi bắt đầu."
          action={<button type="button" onClick={() => navigate('/test-online')}>Về danh sách đề thi</button>}
        />
      </div>
    )
  }

  if (!test || !currentPart) {
    return <ErrorBlock message="Không tải được phần thi đã chọn của lượt làm bài này." onRetry={retry} />
  }

  return (
    <div className="ec-reading-font min-h-screen bg-[#F5FAFE] pb-16">
      {/* Thanh thông tin cố định phía trên cùng của phòng thi */}
      <div className="sticky top-0 z-30 border-b border-[#DCEAF3] bg-[#75BDEB] text-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setExitModalOpen(true)}
              title="Rời phòng thi về trang thiết lập đề (có xác nhận)"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/40 bg-white/15 text-white transition hover:bg-white/25"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2.5">
              <span className="text-sm font-bold uppercase tracking-wide text-white ec-shadow-text sm:text-base">
                HỆ THỐNG THI TRỰC TUYẾN
              </span>
              <span className="hidden text-white/60 sm:inline">•</span>
              <h1 className="hidden text-sm font-extrabold uppercase text-white ec-shadow-text sm:inline">
                {test.title}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setSubmitModalOpen(true)}
              className="inline-flex items-center justify-center rounded-lg bg-[#F26522] px-4 py-2 text-xs font-black uppercase tracking-wide text-white shadow-xs transition hover:bg-[#d95314] sm:px-5"
            >
              <span>NỘP BÀI</span>
            </button>

            <TestTimer timer={timer} />

            <span className="hidden text-sm font-bold text-white ec-shadow-text md:inline">
              {user?.fullName ?? 'Học viên'}
            </span>

            <button
              type="button"
              onClick={() => setNavDrawerOpen((v) => !v)}
              title="Mở bảng danh sách câu hỏi"
              aria-expanded={navDrawerOpen}
              className={`flex h-9 w-9 items-center justify-center rounded-lg transition ${
                navDrawerOpen
                  ? 'bg-[#F26522] text-white shadow-sm'
                  : 'bg-white/25 text-white hover:bg-white/35'
              }`}
            >
              <LayoutGrid className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Ngăn danh sách câu hỏi trượt bên trái */}
      {navDrawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/25"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNavDrawerOpen(false)
          }}
        >
          <aside className="fixed bottom-0 left-0 top-0 z-50 w-[280px] overflow-y-auto border-r border-[#DCEAF3] bg-[#F4F5F7] p-4 shadow-2xl sm:w-[300px]">
            <div className="mb-3 flex items-center justify-between border-b border-[#DCEAF3] pb-2.5">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#243B53]">
                Danh sách câu hỏi ({answeredCount}/{totalQuestions})
              </span>
              <button
                type="button"
                onClick={() => setNavDrawerOpen(false)}
                aria-label="Đóng bảng câu hỏi"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#718096] transition hover:bg-[#EAF6FD] hover:text-[#243B53]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <QuestionNavigator
              activeParts={activeParts}
              currentPartNumber={currentPart.partNumber}
              currentGroupId={currentGroup?.id}
              singleListeningQuestionId={currentStep?.singleQuestion?.id}
              currentStage={attempt.currentStage}
              activeQuestionId={activeQuestionId}
              answers={attempt.answers}
              flaggedQuestionIds={attempt.flaggedQuestionIds}
              listeningCompleted={attempt.listeningCompleted}
              mode="exam"
              onJumpToQuestion={handleJumpToQuestion}
            />
          </aside>
        </div>
      )}

      {/* Khu vực nội dung chính của phòng thi */}
      <div className="mx-auto max-w-7xl px-4 pt-6 lg:px-6">
        {unsavedLabels.length > 0 && (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p role="alert">Đáp án chưa được xác nhận. Bạn có thể lưu lại hoặc bỏ thay đổi để dùng bài đã lưu trên máy chủ.</p>
            <ul className="my-2">
              {unsavedLabels.map(({ id, label }) => (
                <li key={id} className="flex items-center gap-3">
                  <strong>{label}</strong>
                  <button type="button" disabled={retryingAnswers || submitting} className="underline"
                    aria-label={`Dùng đáp án đã lưu cho ${label}`} onClick={() => void resolveUnsavedAnswers(id)}>Dùng bài đã lưu</button>
                </li>
              ))}
            </ul>
            <button type="button" disabled={retryingAnswers || submitting} onClick={() => void resolveUnsavedAnswers()} className="font-bold underline">
              {retryingAnswers ? 'Đang lưu…' : 'Lưu lại đáp án'}
            </button>
          </div>
        )}
        {closingAudio?.id === currentStepAudioKey && (
          <p role="status" className="mb-3 text-sm font-semibold text-[#243B53]">
            {closingAudio.saving ? 'Đang lưu phần nghe vừa xong…' : 'Phần nghe đang chờ lưu. Khi có kết nối, bấm “Tiếp tục phần nghe”.'}
          </p>
        )}
        {progressError && (
          <div role="alert" className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#B91C1C]">
            <span>{progressError}</span>
            <button
              type="button"
              onClick={() => setProgressError(null)}
              aria-label="Đóng thông báo lỗi"
              className="rounded px-1.5 py-0.5 text-[#B91C1C] hover:bg-[#FEE2E2]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {attempt.currentStage === 'part_intro' ? (
          <PartIntroduction
            part={currentPart}
            listeningJustCompletedNotice={attempt.listeningJustCompletedNotice}
            answeredCount={answeredCount}
            totalQuestions={totalQuestions}
            onOpenNav={() => setNavDrawerOpen(true)}
            onStartPart={handleConfirmPartIntro}
          />
        ) : (
          <div className="flex flex-col gap-5">
            <div className="rounded-xl border border-[#DCEAF3] bg-white p-5 shadow-xs sm:p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#EAF6FD] pb-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-xl font-black uppercase tracking-tight text-[#2878B8] sm:text-2xl">
                    {currentPart.title}
                  </h2>

                  {currentStep && (
                    <span className="rounded-lg bg-[#EAF6FD] px-3 py-1 text-xs font-extrabold tabular-nums text-[#2878B8]">
                      {currentStep.stepLabel}
                    </span>
                  )}

                  {/* Thanh chọn nhanh Part: chỉ cho bấm chuyển qua lại giữa các Part Đọc (P5, P6, P7) sau khi đã xong phần Nghe */}
                  {!isListeningSection && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeParts.map((part) => {
                        const isCurrentPart = part.partNumber === currentPart.partNumber
                        const isLockedPart = part.section === 'listening'

                        return (
                          <button
                            key={part.id}
                            type="button"
                            disabled={isLockedPart}
                            onClick={() => {
                              if (isLockedPart) return
                              const firstGroup = part.questionGroups[0]
                              if (firstGroup) {
                                void moveToPartAndGroup(
                                  part,
                                  firstGroup,
                                  firstGroup.questions[0]?.id,
                                  { skipIntroIfReading: true },
                                )
                              }
                            }}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-extrabold transition ${
                              isCurrentPart
                                ? 'bg-[#75BDEB] text-white'
                                : isLockedPart
                                  ? 'cursor-not-allowed bg-slate-100 text-slate-400'
                                  : 'bg-[#EAF6FD] text-[#2878B8] hover:bg-[#75BDEB] hover:text-white'
                            }`}
                          >
                            {isLockedPart && <Lock className="h-3 w-3" />}
                            <span>P{part.partNumber}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Cụm điều hướng bên phải:
                    - Nếu đang làm Part 1–4 (Listening): KHÔNG hiện nút CÂU TRƯỚC / CÂU TIẾP (hết âm thanh tự chuyển câu luôn).
                    - Nếu đang làm Part 5–7 (Reading): hiện đầy đủ nút CÂU TRƯỚC / CÂU TIẾP để chuyển tự do giữa các câu và cụm câu. */}
                <div className="flex flex-wrap items-center gap-2">
                  {!isListeningWithAudio && (
                    <>
                      {!isListeningSection && (
                        <button
                          type="button"
                          disabled={!canGoPrevStep}
                          onClick={handleGoPrevStep}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCEAF3] bg-[#F5FAFE] px-3.5 py-2 text-xs font-extrabold uppercase text-[#243B53] transition hover:border-[#75BDEB] hover:bg-[#EAF6FD] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          <span>CÂU TRƯỚC</span>
                        </button>
                      )}

                      {currentStepIndex < examSteps.length - 1 ? (
                        <button
                          type="button"
                          disabled={!canGoNextStep}
                          onClick={handleGoNextStep}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#75BDEB] px-4 py-2 text-xs font-extrabold uppercase text-white shadow-2xs transition hover:bg-[#5aaee3] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <span>CÂU TIẾP</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSubmitModalOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#F26522] px-4 py-2 text-xs font-black uppercase text-white shadow-xs transition hover:bg-[#d95314]"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>NỘP BÀI</span>
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setNavDrawerOpen(true)}
                    title="Mở bảng danh sách câu hỏi"
                    className="rounded-lg bg-[#F26522] px-4 py-2 text-xs font-black tabular-nums text-white shadow-xs transition hover:bg-[#d95314] sm:text-sm"
                  >
                    {answeredCount}/{totalQuestions}
                  </button>
                </div>
              </div>

              {currentGroup && (
                <TestQuestionRenderer
                  part={currentPart}
                  group={currentGroup}
                  activeQuestionId={activeQuestionId}
                  singleQuestionId={currentStep?.singleQuestion?.id}
                  answers={attempt.answers}
                  answersDisabled={listeningAnswersClosed}
                  flaggedQuestionIds={attempt.flaggedQuestionIds}
                  audioGroupState={currentAudioState}
                  mode="exam"
                  onSelectAnswer={handleSelectAnswer}
                  onToggleFlag={handleToggleFlag}
                  onAudioPlayStarted={handleAudioPlayStarted}
                  onAudioPlayCompleted={handleAudioPlayCompleted}
                />
              )}
            </div>
          </div>
        )}
      </div>

      <TestSubmitModal
        open={submitModalOpen}
        examName={test.title}
        examType={
          attempt.practiceMode === 'full'
            ? 'TOEIC Listening & Reading'
            : `Luyện theo Part (${attempt.selectedParts.map((p) => `Part ${p}`).join(', ')})`
        }
        totalQuestions={totalQuestions}
        answeredCount={answeredCount}
        flaggedCount={attempt.flaggedQuestionIds.length}
        submitting={submitting}
        errorMessage={[submitError, unsavedLabels.length ? `Chưa lưu: ${unsavedLabels.map(item => item.label).join(', ')}.` : null].filter(Boolean).join(' ')}
        onCancel={() => {
          setSubmitError(null)
          setSubmitModalOpen(false)
        }}
        onConfirmSubmit={() => void finishAttempt(submitReason)}
      />

      <ExitExamConfirmModal
        open={exitModalOpen || blocker.state === 'blocked'}
        title="Xác nhận rời khỏi phòng thi"
        description="Bạn đang trong thời gian làm bài thi TOEIC và chưa nộp bài. Bạn có chắc chắn muốn thoát khỏi phòng thi không?"
        answeredCount={answeredCount}
        totalQuestions={totalQuestions}
        onCancel={handleCancelExitExam}
        onConfirmExit={handleConfirmExitExam}
      />
    </div>
  )
}
