import { useState } from 'react'
import type { StaffAccountStatus } from '@english-center/contracts'
import { Badge, DataTable, DataTableCell, DataTableHead, DataTableHeaderCell, DataTableRow, Modal, type BadgeTone } from '@english-center/ui'
import { formatDateTimeVi } from '@english-center/utils'
import { useRecordDirectory } from '@/hooks/useRecordDirectory'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { PageHeader } from '@/shared/components/PageHeader'
import { DetailFields, PersonName, RecordDirectory, ViewRecord } from '@/shared/components/RecordDirectory'

const statuses = {
  ACTIVE: { label: 'Hoạt động', tone: 'success' },
  PENDING_ACTIVATION: { label: 'Chờ kích hoạt', tone: 'warning' },
  LOCKED: { label: 'Đã khóa', tone: 'danger' },
  DISABLED: { label: 'Vô hiệu hóa', tone: 'neutral' },
  PASSWORD_RESET_REQUIRED: { label: 'Cần đổi mật khẩu', tone: 'warning' },
} satisfies Record<StaffAccountStatus, { label: string; tone: BadgeTone }>
interface StudentAccount {
  id: string; username: string; email: string; status: StaffAccountStatus; createdAt: string
  fullName: string | null; studentCode: string | null; phone: string | null; lastLoginAt: string | null
}
const options = [{ value: '', label: 'Tất cả trạng thái' }, ...Object.entries(statuses).map(([value, { label }]) => ({ value, label }))]

export default function StudentAccountsPage() {
  useDocumentTitle('Quản lý tài khoản')
  const directory = useRecordDirectory<StudentAccount>('/staff/student-accounts', 'status')
  const [selected, setSelected] = useState<StudentAccount | null>(null)
  return <div>
    <PageHeader title="Quản lý tài khoản" description="Danh sách tài khoản học viên đã tạo trên website." />
    <RecordDirectory directory={directory} searchLabel="Tìm tên, mã học viên, email hoặc điện thoại" filterLabel="Trạng thái tài khoản"
      options={options} unit="học viên" emptyTitle="Chưa có tài khoản học viên">
      {items => <DataTable>
        <DataTableHead><DataTableRow>
          <DataTableHeaderCell>Học viên</DataTableHeaderCell>
          <DataTableHeaderCell className="hidden lg:table-cell">Liên hệ</DataTableHeaderCell>
          <DataTableHeaderCell className="hidden sm:table-cell">Trạng thái</DataTableHeaderCell>
          <DataTableHeaderCell className="hidden md:table-cell">Ngày tạo</DataTableHeaderCell>
          <DataTableHeaderCell><span className="sr-only">Chi tiết tài khoản</span></DataTableHeaderCell>
        </DataTableRow></DataTableHead>
        <tbody>{items.map(item => <DataTableRow key={item.id}>
          <DataTableCell className="max-w-64"><PersonName name={item.fullName || item.username} secondary={item.studentCode || item.email} />
            <div className="mt-1.5 sm:hidden"><Badge tone={statuses[item.status].tone}>{statuses[item.status].label}</Badge></div>
          </DataTableCell>
          <DataTableCell className="hidden max-w-64 [overflow-wrap:anywhere] lg:table-cell">{item.email}
            {item.phone && <span className="block text-xs text-[#64748B]">{item.phone}</span>}</DataTableCell>
          <DataTableCell className="hidden sm:table-cell"><Badge tone={statuses[item.status].tone}>{statuses[item.status].label}</Badge></DataTableCell>
          <DataTableCell className="hidden whitespace-nowrap text-[#52677B] md:table-cell"><time dateTime={item.createdAt}>{formatDateTimeVi(item.createdAt)}</time></DataTableCell>
          <DataTableCell className="w-16 text-right"><ViewRecord name={item.fullName || item.username} onClick={() => setSelected(item)} /></DataTableCell>
        </DataTableRow>)}</tbody>
      </DataTable>}
    </RecordDirectory>
    <Modal open={!!selected} title="Chi tiết tài khoản học viên" maxWidthClassName="max-w-xl" onClose={() => setSelected(null)}>
      {selected && <>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F4F9FD] p-4">
          <PersonName name={selected.fullName || selected.username} secondary={selected.studentCode} />
          <Badge tone={statuses[selected.status].tone}>{statuses[selected.status].label}</Badge>
        </div>
        <DetailFields title="Thông tin tài khoản" fields={[['Tên đăng nhập', selected.username], ['Ngày tạo', formatDateTimeVi(selected.createdAt)],
          ['Đăng nhập gần nhất', selected.lastLoginAt ? formatDateTimeVi(selected.lastLoginAt) : 'Chưa đăng nhập']]} />
        <DetailFields title="Liên hệ" fields={[['Email', selected.email], ['Số điện thoại', selected.phone]]} />
      </>}
    </Modal>
  </div>
}
