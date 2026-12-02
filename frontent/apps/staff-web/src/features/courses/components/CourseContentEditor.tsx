import { useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ManagedCourseContent } from '@english-center/contracts'
import { Button, ErrorBlock, LoadingBlock, Modal } from '@english-center/ui'
import { toSafeEmbedUrl, toSafeVideoFileUrl } from '@english-center/utils'
import { MediaUploadBox } from '@/shared/components/MediaUploadBox'
import { CLIENT_APP_URL } from '@/services/api/apiConfig'
import { coursesApi } from '../api/coursesApi'
import type { ManagedCourseRecord } from '../types/courses.types'
import { useToast } from '@/shared/feedback/useToast'

interface EditorProps {
  course: ManagedCourseRecord
  canEdit: boolean
  onClose: () => void
}

function Field({ label, value, onChange, multiline, placeholder }: {
  label: string
  value?: string
  onChange: (value: string) => void
  multiline?: boolean
  placeholder?: string
}) {
  const props = {
    value: value ?? '', placeholder,
    className: 'mt-1 block w-full rounded-xl border border-[#DCEAF3] bg-white px-3 py-2 text-sm font-normal outline-none focus:border-[#75BDEB] focus:ring-1 focus:ring-[#75BDEB]',
  }
  return (
    <label className="block text-sm font-semibold text-[#243B53]">
      {label}
      {multiline
        ? <textarea {...props} rows={3} onChange={e => onChange(e.target.value)} />
        : <input {...props} onChange={e => onChange(e.target.value)} />}
    </label>
  )
}

function Section({ title, children, expanded = false }: { title: string; children: ReactNode; expanded?: boolean }) {
  return (
    <details open={expanded} className="rounded-xl border border-[#DCEAF3] bg-white">
      <summary className="cursor-pointer rounded-xl px-4 py-3 font-bold text-[#243B53] hover:bg-[#F5FAFE]">{title}</summary>
      <div className="space-y-3 border-t border-[#DCEAF3] px-4 py-4">{children}</div>
    </details>
  )
}

export function CourseContentEditor(props: EditorProps) {
  const { course, onClose } = props
  const queryKey = ['staff', 'course-content', course.id]
  const content = useQuery({
    queryKey, queryFn: () => coursesApi.getContent(course.id), gcTime: 0, refetchOnWindowFocus: false,
  })
  const cache = useQueryClient()
  const { notify } = useToast()
  const save = useMutation({
    mutationFn: (value: ManagedCourseContent) => coursesApi.saveContent(course.id, value),
    onSuccess: saved => {
      cache.setQueryData(queryKey, saved)
      void cache.invalidateQueries({ queryKey: ['staff', 'courses'] })
      notify({ tone: 'success', title: 'Đã lưu nội dung chi tiết', description: course.name })
      onClose()
    },
  })
  return (
    <Modal open title={'Nội dung chi tiết · ' + course.name} maxWidthClassName="max-w-3xl"
      onClose={() => { if (!save.isPending) onClose() }}>
      {content.isPending ? <LoadingBlock label="Đang tải nội dung khóa học…" />
        : content.isError ? <ErrorBlock message={content.error.message || 'Không tải được nội dung khóa học.'}
            onRetry={() => void content.refetch()} />
        : <ContentForm {...props} initial={content.data} saving={save.isPending} error={save.error?.message}
            onSave={value => save.mutate(value)} />}
    </Modal>
  )
}


function lines(value: string) {
  return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

function splitPoint(line: string) {
  const colon = line.indexOf(':')
  if (colon <= 0 || !line.slice(colon + 1).trim()) return { lead: '', text: line }
  return { lead: line.slice(0, colon).trim(), text: line.slice(colon + 1).trim() }
}

function labeledPoint(lead: string | undefined, text: string) {
  return lead && text ? lead + ': ' + text : lead || text
}

function editorValues(initial: ManagedCourseContent, course: ManagedCourseRecord) {
  const intro = initial.introduction
  const photo = intro?.images?.[0]
  const media = initial.expectedOutcomes?.media
  return {
    paragraphs: intro ? intro.paragraphs.join('\n') : course.description,
    introPoints: intro ? (intro.bullets ?? []).map(item => labeledPoint(item.lead, item.text)).join('\n') : course.highlights.join('\n'),
    introImage: photo?.src ?? '',
    caption: photo?.caption ?? '',
    benefits: (initial.benefits?.items ?? []).map(item => labeledPoint(item.title, item.description)).join('\n'),
    benefitsImage: initial.benefits?.image ?? '',
    outcomes: (initial.expectedOutcomes?.items ?? []).join('\n'),
    video: media?.videoUrl ?? '',
    poster: media?.thumbnailUrl ?? '',
    videoTitle: media?.title ?? '',
  }
}

type DetailFields = ReturnType<typeof editorValues>
type ImageKey = 'introImage' | 'benefitsImage' | 'poster'

function courseContent(initial: ManagedCourseContent, fields: DetailFields, courseName: string): ManagedCourseContent {
  const source = initial.introduction
  const images = source?.images?.slice(1) ?? []
  if (fields.introImage) {
    images.unshift({ src: fields.introImage, caption: fields.caption.trim(),
      alt: fields.introImage === source?.images?.[0]?.src ? source.images[0].alt : courseName })
  }
  return {
    ...initial,
    introduction: {
      paragraphs: lines(fields.paragraphs), images,
      bullets: lines(fields.introPoints).map((line, index) => {
        const old = source?.bullets?.[index]
        if (old && line === labeledPoint(old.lead, old.text)) return old
        return { id: old?.id ?? crypto.randomUUID(), ...splitPoint(line) }
      }),
    },
    benefits: {
      image: fields.benefitsImage,
      imageAlt: fields.benefitsImage === initial.benefits?.image ? initial.benefits.imageAlt : courseName,
      items: lines(fields.benefits).map((line, index) => {
        const old = initial.benefits?.items[index]
        if (old && line === labeledPoint(old.title, old.description)) return old
        const { lead, text } = splitPoint(line)
        return { id: old?.id ?? crypto.randomUUID(), title: lead || text, description: lead ? text : '' }
      }),
    },
    expectedOutcomes: {
      items: lines(fields.outcomes),
      media: fields.video.trim() || fields.poster ? {
        thumbnailUrl: fields.poster, videoUrl: fields.video.trim(), title: fields.videoTitle.trim(),
      } : undefined,
    },
  }
}
function ContentForm({ course, canEdit, initial, saving, error, onClose, onSave }: EditorProps & {
  initial: ManagedCourseContent; saving: boolean; error?: string; onSave: (value: ManagedCourseContent) => void
}) {
  const [fields, setFields] = useState(() => editorValues(initial, course))
  const [imageBlocked, setImageBlocked] = useState<Partial<Record<ImageKey, boolean>>>({})
  const [validation, setValidation] = useState('')
  const blocked = Object.values(imageBlocked).some(Boolean)
  const edit = (key: keyof DetailFields, value: string) => {
    setFields(prev => ({ ...prev, [key]: value }))
    setValidation('')
  }

  function picture(key: ImageKey, label: string) {
    const url = fields[key]
    const preview = url.startsWith('/') ? CLIENT_APP_URL + url : url
    return <MediaUploadBox label={label} kind="image" persistImage disabled={!canEdit || saving}
      value={url ? { id: key, kind: 'image', fileName: label, mimeType: 'image/*', status: 'ready', url: preview } : null}
      onChange={media => edit(key, media?.url ?? '')}
      onImageSaveBlockedChange={busy => setImageBlocked(prev => ({ ...prev, [key]: busy }))} />
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canEdit || saving || blocked) return
    if (fields.video.trim() && !toSafeEmbedUrl(fields.video) && !toSafeVideoFileUrl(fields.video)) {
      setValidation('Hãy nhập liên kết YouTube, Vimeo hoặc tệp video MP4/WebM cho phần đầu ra.')
      return
    }
    const content = courseContent(initial, fields, course.name)
    if (new Blob([JSON.stringify(content)]).size > 1024 * 1024) {
      setValidation('Các ảnh đã chọn quá lớn để lưu cùng nhau. Hãy dùng ảnh nhỏ hơn hoặc gắn liên kết ảnh.')
      return
    }
    onSave(content)
  }

  return (
    <form onSubmit={submit}>
      <fieldset disabled={!canEdit || saving} className="space-y-3">
        <Section title="Giới thiệu khóa học" expanded>
          <Field multiline label="Đoạn giới thiệu" value={fields.paragraphs} onChange={value => edit('paragraphs', value)} />
          <Field multiline label="Các ý giới thiệu (mỗi dòng một ý)" value={fields.introPoints}
            placeholder="Có thể viết Cụm nhấn mạnh: nội dung" onChange={value => edit('introPoints', value)} />
          {picture('introImage', 'Ảnh giới thiệu')}
          {fields.introImage && <Field label="Chú thích dưới ảnh" value={fields.caption} onChange={value => edit('caption', value)} />}
        </Section>
        <Section title="Lợi ích của học viên">
          <Field multiline label="Các lợi ích (mỗi dòng một lợi ích)" value={fields.benefits}
            placeholder="Ngữ âm: Chuẩn hóa phát âm và luyện nghe." onChange={value => edit('benefits', value)} />
          {picture('benefitsImage', 'Ảnh lớp học')}
        </Section>
        <Section title="Đầu ra kỳ vọng của khóa">
          <Field multiline label="Kết quả đạt được (mỗi dòng một kết quả)" value={fields.outcomes}
            onChange={value => edit('outcomes', value)} />
          <Field label="Liên kết video" value={fields.video} placeholder="YouTube, Vimeo hoặc tệp MP4/WebM"
            onChange={value => edit('video', value)} />
          {picture('poster', 'Ảnh minh họa đầu ra')}
          {fields.video && <Field label="Tên hiển thị trên video" value={fields.videoTitle} onChange={value => edit('videoTitle', value)} />}
        </Section>
      </fieldset>
      {(validation || error) && <p role="alert" className="mt-3 text-sm font-semibold text-[#B93A2E]">{validation || error}</p>}
      <div className="sticky -bottom-6 mt-4 flex justify-end gap-2 border-t border-[#DCEAF3] bg-white py-3">
        <Button variant="secondary" disabled={saving} onClick={onClose}>Đóng</Button>
        {canEdit && <Button type="submit" loading={saving} disabled={blocked}>Lưu nội dung</Button>}
      </div>
    </form>
  )
}
