import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { CalendarDays, Pencil, Plus } from 'lucide-react'
import {
  Badge, Button, DataTable, DataTableCell, DataTableContainer, DataTableHead, DataTableHeaderCell,
  DataTableRow, EmptyBlock, ErrorBlock, InputField, LoadingBlock, Modal, SelectField,
} from '@english-center/ui'
import type { CenterClassOfferingDto } from '@english-center/contracts'
import { formatDate } from '@english-center/utils'
import { ActionGuard } from '@/app/guards/ActionGuard'
import { coursesApi } from '@/features/courses/api/coursesApi'
import { cmsApi } from '@/features/content/api/cmsApi'
import { staffHttpClient } from '@/services/api/httpClient'
import { PageHeader } from '@/shared/components/PageHeader'
import { useToast } from '@/shared/feedback/useToast'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'

type Schedule = CenterClassOfferingDto & { courseName: string; branchName: string }
const endpoint = '/staff/training/schedules'
const statuses = { upcoming: 'Sắp mở', open: 'Đang mở', full: 'Đủ chỗ', ongoing: 'Đang học', completed: 'Đã kết thúc', cancelled: 'Đã hủy' }
const statusOptions = Object.entries(statuses).map(([value, label]) => ({ value, label }))
const sectionClass = 'grid gap-4 sm:grid-cols-2'
const legendClass = 'mb-3 text-sm font-extrabold text-[#2878B8]'

export default function SchedulesPage() {
  useDocumentTitle('Lịch khai giảng')
  const cache = useQueryClient()
  const { notify } = useToast()
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null)
  const selected = editing && editing !== 'new' ? editing : undefined
  const schedules = useQuery({ queryKey: ['staff', 'training', 'schedules'], queryFn: () => staffHttpClient.get<Schedule[]>(endpoint) })
  const courses = useQuery({ queryKey: ['staff', 'courses', 'lookup'], queryFn: coursesApi.listLookup, enabled: !!editing })
  const branches = useQuery({ queryKey: ['staff', 'cms', 'branches', 'active'], queryFn: cmsApi.listActiveBranches, enabled: !!editing })
  const availableCourses = courses.data?.filter(course => course.status === 'active' || course.status === 'paused' || course.id === selected?.courseId) ?? []
  const ready = !courses.isError && !branches.isError && availableCourses.length > 0 && !!branches.data?.length
  const save = useMutation({
    mutationFn: (data: FormData) => {
      const body = {
        ...Object.fromEntries(data), endDate: data.get('endDate') || undefined,
        maxStudents: Number(data.get('maxStudents')), isPublishedOnWeb: data.has('isPublishedOnWeb'),
      }
      return selected ? staffHttpClient.put<Schedule>(endpoint + '/' + selected.id, body) : staffHttpClient.post<Schedule>(endpoint, body)
    },
    onSuccess: saved => {
      setEditing(null)
      notify({ tone: 'success', title: 'Đã lưu lịch khai giảng', description: saved.classCode + ' · ' + saved.className })
      void cache.invalidateQueries({ queryKey: ['staff', 'training'] })
    },
  })
  function edit(value: Schedule | 'new') { save.reset(); setEditing(value) }
  function close() { if (!save.isPending) setEditing(null) }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (ready && !save.isPending) save.mutate(new FormData(event.currentTarget))
  }

  return <div className="space-y-5">
    <PageHeader title="Lịch khai giảng" actions={<ActionGuard permission="training.manage">
      <Button onClick={() => edit('new')}><Plus className="h-4 w-4" />Tạo lịch</Button>
    </ActionGuard>} />
    {schedules.isPending ? <LoadingBlock label="Đang tải lịch khai giảng…" /> :
      schedules.isError ? <ErrorBlock message="Không tải được lịch khai giảng." onRetry={() => void schedules.refetch()} /> :
      !schedules.data.length ? <EmptyBlock title="Chưa có lịch khai giảng" description="Tạo lịch cho một khóa học để chọn ngày mở lớp và thời gian học." /> :
      <DataTableContainer><DataTable>
        <DataTableHead><DataTableRow>{['Lớp học', 'Cơ sở', 'Lịch học', 'Trạng thái', 'Thao tác'].map(label =>
          <DataTableHeaderCell key={label}>{label}</DataTableHeaderCell>)}</DataTableRow></DataTableHead>
        <tbody>{schedules.data.map(item => <DataTableRow key={item.id}>
          <DataTableCell><div className="font-bold text-[#243B53]">{item.className}</div>
            <p className="text-xs text-[#64748B]">{item.classCode} · {item.courseName}</p></DataTableCell>
          <DataTableCell>{item.branchName}<p className="text-xs text-[#64748B]">{item.roomLabel}</p></DataTableCell>
          <DataTableCell><p className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-[#2878B8]" />{formatDate(item.startDate)}</p>
            <p className="mt-1 text-xs text-[#64748B]">{item.studyDays} · {[item.startTime, item.endTime].filter(Boolean).join(' – ')}</p></DataTableCell>
          <DataTableCell><Badge tone={item.status === 'open' ? 'success' : 'neutral'}>{statuses[item.status]}</Badge>
            <p className="mt-1 text-xs text-[#64748B]">{item.isPublishedOnWeb ? 'Đã bật công bố' : 'Chưa công bố'}</p></DataTableCell>
          <DataTableCell><ActionGuard permission="training.manage"><Button variant="secondary" size="sm" onClick={() => edit(item)} aria-label={'Sửa lịch ' + item.classCode}><Pencil className="h-3.5 w-3.5" />Sửa</Button></ActionGuard></DataTableCell>
        </DataTableRow>)}</tbody>
      </DataTable></DataTableContainer>}

    <Modal open={!!editing} onClose={close} maxWidthClassName="max-w-3xl"
      title={selected ? 'Chỉnh sửa lịch khai giảng' : 'Tạo lịch khai giảng'}
      footer={<><Button variant="secondary" onClick={close} disabled={save.isPending}>Hủy</Button>
        {ready && <Button type="submit" form="schedule-editor" loading={save.isPending}>{selected ? 'Lưu thay đổi' : 'Tạo lịch'}</Button>}</>}>
      {courses.isError || branches.isError ? <ErrorBlock message="Không tải được danh mục khóa học hoặc cơ sở." onRetry={() => { void courses.refetch(); void branches.refetch() }} /> :
       courses.isPending || branches.isPending ? <LoadingBlock label="Đang tải danh mục…" /> :
       !ready ? <EmptyBlock title={!availableCourses.length ? 'Chưa có khóa học để mở lịch' : 'Chưa có cơ sở hoạt động'}
         description={!availableCourses.length ? 'Tạo hoặc kích hoạt một khóa học trước khi mở lớp.' : 'Thêm hoặc kích hoạt cơ sở cho lớp học.'}
         action={<Link className="font-bold text-[#2878B8] hover:underline" to={!availableCourses.length ? '/courses' : '/content/branches'}>{!availableCourses.length ? 'Quản lý khóa học' : 'Quản lý cơ sở'}</Link>} /> :
       <form id="schedule-editor" key={selected?.id ?? 'new'} onSubmit={submit} className="space-y-5">
         <fieldset><legend className={legendClass}>Thông tin lớp</legend>
           <div className={sectionClass}>
             <InputField id="sc-name" name="className" label="Tên lớp *" placeholder="VD: Foundation TOEIC buổi tối" required maxLength={200} defaultValue={selected?.className} />
             <SelectField id="sc-course" name="courseId" label="Khóa học *" required defaultValue={selected?.courseId ?? ''}
               options={[{ value: '', label: 'Chọn khóa học' }, ...availableCourses.map(x => ({ value: x.id, label: x.name }))]} />
             <SelectField id="sc-branch" name="branchId" label="Cơ sở *" required defaultValue={selected?.branchId ?? ''}
               options={[{ value: '', label: 'Chọn cơ sở' }, ...branches.data.map(x => ({ value: x.id, label: x.name }))]} />
             <SelectField id="sc-mode" name="studyMode" label="Hình thức" defaultValue={selected?.studyMode ?? 'Offline'}
               options={[{ value: 'Offline', label: 'Tại cơ sở' }, { value: 'Online', label: 'Trực tuyến' }]} />
             <InputField id="sc-room" name="roomLabel" label="Phòng học" maxLength={100} defaultValue={selected?.roomLabel} placeholder="VD: P.201" />
             <InputField id="sc-capacity" name="maxStudents" label="Sĩ số tối đa *" type="number" min={1} required defaultValue={selected?.maxStudents ?? 25} />
           </div>
         </fieldset>
         <fieldset className="border-t border-[#DCEAF3] pt-4"><legend className={legendClass}>Thời gian học</legend>
           <div className={sectionClass}>
             <InputField id="sc-start" name="startDate" label="Ngày khai giảng *" type="date" required defaultValue={selected?.startDate} />
             <InputField id="sc-end" name="endDate" label="Ngày kết thúc" type="date" defaultValue={selected?.endDate} />
             <div className="sm:col-span-2"><InputField id="sc-days" name="studyDays" label="Ngày học trong tuần *" required defaultValue={selected?.studyDays ?? 'Thứ 2 - Thứ 4 - Thứ 6'} /></div>
             <InputField id="sc-from" name="startTime" label="Giờ bắt đầu *" required defaultValue={selected?.startTime ?? '18:30'} />
             <InputField id="sc-to" name="endTime" label="Giờ kết thúc" defaultValue={selected?.endTime ?? '20:30'} />
           </div>
         </fieldset>
         <fieldset><legend className={legendClass}>Đăng ký và hiển thị</legend>
           <div className={sectionClass}><SelectField id="sc-status" name="status" label="Trạng thái lớp" defaultValue={selected?.status ?? 'open'} options={statusOptions} />
             <label className="flex items-center gap-2 self-end rounded-xl border border-[#DCEAF3] bg-[#F5FAFE] px-3 py-2.5 text-sm font-semibold text-[#243B53]">
               <input type="checkbox" name="isPublishedOnWeb" defaultChecked={selected?.isPublishedOnWeb ?? true} className="h-4 w-4 accent-[#2878B8]" />Công bố trên website
             </label></div>
         </fieldset>
         {save.isError && <p role="alert" className="rounded-xl bg-[#FFF1EF] px-4 py-3 text-sm font-semibold text-[#B93A2E]">{save.error.message}</p>}
       </form>}
    </Modal>
  </div>
}
