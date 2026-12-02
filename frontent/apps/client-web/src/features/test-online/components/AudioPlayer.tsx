import { useEffect, useRef, useState } from 'react'
import SharedAudioPlayer from '@/features/study-zone/components/AudioPlayer'
import type { AudioGroupState } from '@/features/test-online/types/test.types'
import type { NormalizedAudioItem } from '@/features/test-online/utils/questionMedia'

type ExamProps = {
  mode: 'exam_strict_once'
  tracks: NormalizedAudioItem[]
  state: AudioGroupState
  onPlayStarted?: (id: string) => void | Promise<void>
  onPlayCompleted?: (id: string) => void | Promise<void>
}
type ReviewProps = {
  mode: 'review'
  src: string
  durationSeconds?: number
}

function ListeningAudio({ tracks, state, onPlayStarted, onPlayCompleted }: ExamProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const retryPlayback = useRef<() => void>(() => {})
  const skipUnavailableTrack = useRef<() => void>(() => {})
  const callbacks = useRef({ onPlayStarted, onPlayCompleted })
  const [retry, setRetry] = useState<'play' | 'file' | null>(null)
  useEffect(() => { callbacks.current = { onPlayStarted, onPlayCompleted } }, [onPlayStarted, onPlayCompleted])

  // The group is keyed by its immutable version ID. A fresh mount resumes its saved timeline.
  const initial = useRef({ tracks, state })
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const { tracks, state } = initial.current
    const group = state.audioGroupId
    let index = 0, previousSeconds = 0, cancelled = false, finished = false
    let resumeAt = 0
    let started: Promise<void> | undefined
    function recordStart() {
      if (!started) started = Promise.resolve(callbacks.current.onPlayStarted?.(group)).catch(error => {
        started = undefined
        throw error
      })
      return started
    }
    async function complete() {
      if (finished || cancelled) return
      finished = true
      try {
        await recordStart()
        if (!cancelled) await callbacks.current.onPlayCompleted?.(group)
      } catch {
        finished = false
        if (!cancelled) setRetry('play')
      }
    }
    function next(duration: number) {
      if (cancelled || !audio) return
      previousSeconds += duration
      resumeAt = 0
      index++
      setRetry(null)
      const track = tracks[index]
      if (track) audio.src = track.url
      else void complete()
    }
    async function play() {
      if (cancelled || finished || !audio) return
      if (!tracks[index]) { void complete(); return }
      const duration = audio.duration
      const elapsed = state.startedAt ? Math.max(0, (Date.now() - Date.parse(state.startedAt)) / 1000 - previousSeconds) : 0
      if (Number.isFinite(duration) && elapsed >= duration) { next(duration); return }
      const startAt = Math.max(elapsed, resumeAt)
      if (startAt > audio.currentTime && audio.readyState >= 1) audio.currentTime = startAt
      try {
        await audio.play()
        if (!cancelled) await recordStart()
        if (!cancelled && !audio.error) setRetry(null)
      } catch {
        if (!cancelled && !audio.error) setRetry('play')
      }
    }
    function ended() { next(audio!.duration || tracks[index]?.durationSeconds || 0) }
    function failed() {
      if (cancelled || finished) return
      resumeAt = Math.max(resumeAt, audio?.currentTime ?? 0)
      setRetry('file')
    }
    audio.addEventListener('loadedmetadata', play)
    audio.addEventListener('ended', ended)
    audio.addEventListener('error', failed)
    retryPlayback.current = () => {
      if (audio.error && tracks[index]) audio.load()
      else void play()
    }
    skipUnavailableTrack.current = () => {
      if (audio.error && tracks[index]) next(tracks[index].durationSeconds ?? 0)
    }
    const gesture = () => {
      if (audio.paused && !audio.error && audio.readyState >= 1 && tracks[index]) void play()
    }
    window.addEventListener('pointerdown', gesture)
    window.addEventListener('keydown', gesture)
    if (tracks[0]) audio.src = tracks[0].url
    return () => {
      cancelled = true
      retryPlayback.current = () => {}
      skipUnavailableTrack.current = () => {}
      audio.removeEventListener('loadedmetadata', play)
      audio.removeEventListener('ended', ended)
      audio.removeEventListener('error', failed)
      window.removeEventListener('pointerdown', gesture)
      window.removeEventListener('keydown', gesture)
      audio.pause()
    }
  }, [])
  return <>
    <audio ref={audioRef} preload="auto" className="hidden" />
    {retry === 'file' && (
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <span role="alert">Không tải được tệp nghe.</span>
        <button type="button" className="font-semibold underline" onClick={() => retryPlayback.current()}>Tải lại âm thanh</button>
        <button type="button" className="underline" onClick={() => skipUnavailableTrack.current()}>Bỏ qua tệp này</button>
      </div>
    )}
    {retry === 'play' && <button type="button" onClick={() => retryPlayback.current()}>Tiếp tục phần nghe</button>}
  </>
}

export default function TestAudioPlayer(props: ExamProps | ReviewProps) {
  if (props.mode === 'review') return <SharedAudioPlayer src={props.src} showLabel labelText="Âm thanh:" defaultDurationSeconds={props.durationSeconds ?? 5} />
  if (props.state.status === 'LOCKED' || props.state.status === 'COMPLETED') return null
  return <ListeningAudio key={props.state.audioGroupId} {...props} />
}
