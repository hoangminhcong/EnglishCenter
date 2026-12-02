import { useState } from 'react'
import { Badge, DataTable, DataTableCell, DataTableHead, DataTableHeaderCell, DataTableRow, Modal, type BadgeTone } from '@english-center/ui'
import { formatDateTimeVi } from '@english-center/utils'
import { useRecordDirectory } from '@/hooks/useRecordDirectory'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { PageHeader } from '@/shared/components/PageHeader'
import { DetailFields, PersonName, RecordDirectory, ViewRecord } from '@/shared/components/RecordDirectory'

const sources = {
  'footer-form': { label: 'Form tư vấn', tone: 'info' },
  'course-page': { label: 'Trang khóa học', tone: 'success' },
  'schedule-modal': { label: 'Lịch khai giảng', tone: 'warning' },
} satisfies Record<string, { label: string; tone: BadgeTone }>
interface Inquiry {
  id: string; fullName: string; createdAt: string; source: keyof typeof sources; phone: string; courseName: string
  email?: string; facebook?: string; school?: string; branchName?: string; classCode?: string; preferredTime?: string
  purpose?: string; currentLevel?: string; targetGoal?: string; note?: string
}
const options = [{ value: '', label: 'Tất cả nguồn đăng ký' }, ...Object.entries(sources).map(([value, { label }]) => ({ value, label }))]

export default function ConsultationsPage() {
  useDocumentTitle('Đăng ký tư vấn')
  const directory = useRecordDirectory<Inquiry>('/staff/consultations', 'source')
  const [selected, setSelected] = useState<Inquiry | null>(null)
  return <div>
    <PageHeader title="Đăng ký tư vấn" description="Thông tin khách gửi từ website, mới nhất ở đầu danh sách." />
    <RecordDirectory directory={directory} searchLabel="Tìm tên, điện thoại, email hoặc khóa học" filterLabel="Nguồn đăng ký"
      options={options} unit="đăng ký" emptyTitle="Chưa có đăng ký tư vấn">
      {items => <DataTable>
        <DataTableHead><DataTableRow>
          <DataTableHeaderCell>Người gửi</DataTableHeaderCell>
          <DataTableHeaderCell className="hidden md:table-cell">Khóa học quan tâm</DataTableHeaderCell>
          <DataTableHeaderCell className="hidden xl:table-cell">Nguồn đăng ký</DataTableHeaderCell>
          <DataTableHeaderCell className="hidden sm:table-cell">Thời gian gửi</DataTableHeaderCell>
          <DataTableHeaderCell><span className="sr-only">Chi tiết đăng ký</span></DataTableHeaderCell>
        </DataTableRow></DataTableHead>
        <tbody>{items.map(item => <DataTableRow key={item.id}>
          <DataTableCell className="max-w-64"><PersonName name={item.fullName} secondary={item.phone} />
            <p className="mt-1 text-xs text-[#52677B] md:hidden">{item.courseName}</p>
            <time dateTime={item.createdAt} className="text-xs text-[#64748B] sm:hidden">{formatDateTimeVi(item.createdAt)}</time>
          </DataTableCell>
          <DataTableCell className="hidden max-w-64 break-words md:table-cell">{item.courseName}
            {item.classCode && <span className="block text-xs text-[#64748B]">{item.classCode}</span>}</DataTableCell>
          <DataTableCell className="hidden xl:table-cell"><Badge tone={sources[item.source].tone}>{sources[item.source].label}</Badge></DataTableCell>
          <DataTableCell className="hidden whitespace-nowrap text-[#52677B] sm:table-cell"><time dateTime={item.createdAt}>{formatDateTimeVi(item.createdAt)}</time></DataTableCell>
          <DataTableCell className="w-16 text-right"><ViewRecord name={item.fullName} onClick={() => setSelected(item)} /></DataTableCell>
        </DataTableRow>)}</tbody>
      </DataTable>}
    </RecordDirectory>
    <Modal open={!!selected} title="Chi tiết đăng ký tư vấn" maxWidthClassName="max-w-2xl" onClose={() => setSelected(null)}>
      {selected && <>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F4F9FD] p-4">
          <PersonName name={selected.fullName} secondary={formatDateTimeVi(selected.createdAt)} />
          <Badge tone={sources[selected.source].tone}>{sources[selected.source].label}</Badge>
        </div>
        <DetailFields title="Thông tin liên hệ" fields={[['Điện thoại', selected.phone], ['Email', selected.email], ['Facebook', selected.facebook],
          ['Trường / nơi làm việc', selected.school], ['Khung giờ liên hệ', selected.preferredTime]]} />
        <DetailFields title="Nhu cầu học tập" fields={[['Khóa học quan tâm', selected.courseName], ['Cơ sở', selected.branchName], ['Lớp đã chọn', selected.classCode],
          ['Nhu cầu', selected.purpose], ['Trình độ hiện tại', selected.currentLevel], ['Mục tiêu', selected.targetGoal]]} />
        <DetailFields title="Ghi chú" fields={[['Nội dung khách gửi', selected.note]]} />
      </>}
    </Modal>
  </div>
}
