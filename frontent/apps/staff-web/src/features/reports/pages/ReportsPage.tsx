import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Badge,
  DataTable,
  DataTableCell,
  DataTableContainer,
  DataTableHead,
  DataTableHeaderCell,
  DataTableRow,
  EmptyBlock,
  ErrorBlock,
  LoadingBlock,
  SelectField,
} from '@english-center/ui'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useStaffAuth } from '@/features/auth/hooks/useStaffAuth'
import { cmsApi } from '@/features/content/api/cmsApi'
import { reportsApi } from '@/features/reports/api/reportsApi'
import { hasPermission } from '@/services/permissions/permissions.config'
import { PageHeader } from '@/shared/components/PageHeader'
import {
  DonutBreakdownChart,
} from '@/shared/components/SvgCharts'

export function ReportsPage() {
  useDocumentTitle('Báo cáo thống kê')
  const { user } = useStaffAuth()
  const canViewTests = hasPermission(user, 'tests.view')

  const [period, setPeriod] = useState<'3m' | '6m'>('6m')
  const [branchFilter, setBranchFilter] = useState('ALL')


  const { data: branches = [] } = useQuery({
    queryKey: ['staff', 'cms', 'branches'],
    queryFn: () => cmsApi.listBranches(),
  })

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['staff', 'reports', branchFilter, period],
    queryFn: () => reportsApi.getSummary(branchFilter, period),
  })

  if (isLoading) return <LoadingBlock label="Đang tổng hợp báo cáo thống kê..." />
  if (error || !data) {
    return (
      <ErrorBlock
        message="Không thể tải dữ liệu báo cáo."
        onRetry={() => {
          void refetch()
        }}
      />
    )
  }


  return (
    <div className="space-y-5">
      <PageHeader
        title="Báo cáo Thống kê"
        description="Lượt làm bài theo cơ sở, kỳ báo cáo và bộ đề."
      />

        <div className="flex flex-wrap items-center gap-2.5">
          <SelectField
            id="rep-branch"
            aria-label="Lọc theo cơ sở"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            options={[
              { value: 'ALL', label: 'Toàn hệ thống English Center' },
              ...branches.map((b) => ({ value: b.id, label: b.shortLabel || b.name })),
            ]}
          />
          <SelectField
            id="rep-period"
            aria-label="Chọn kỳ thống kê"
            value={period}
            onChange={(e) => setPeriod(e.target.value as '3m' | '6m')}
            options={[
              { value: '3m', label: 'Kỳ 3 tháng gần nhất' },
              { value: '6m', label: 'Kỳ 6 tháng gần nhất' },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#DCEAF3] bg-white p-5 shadow-2xs lg:col-span-5">
            <div className="mb-4">
              <h2 className="text-base font-bold text-[#243B53]">
                Phân bổ lượt thi theo Bộ đề
              </h2>
              <p className="text-xs text-[#64748B]">
                Tổng hợp trực tiếp từ ngân hàng đề Test Online hiện có.
              </p>
            </div>
            <DonutBreakdownChart
              title="Phân bổ lượt luyện tập"
              centerLabel="Tổng lượt"
              slices={data.testOnlineAttemptsByCollection}
            />
          </div>

          <div className="lg:col-span-7">
            {data.topTestsTable.length === 0 ? (
              <EmptyBlock title="Chưa có lượt làm bài trong kỳ đã chọn" />
            ) : (
              <DataTableContainer>
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell>Mã & Đề thi</DataTableHeaderCell>
                      <DataTableHeaderCell className="whitespace-nowrap">
                        Tổng lượt làm bài
                      </DataTableHeaderCell>
                      <DataTableHeaderCell className="whitespace-nowrap">
                        Số câu soạn thảo
                      </DataTableHeaderCell>
                      <DataTableHeaderCell className="whitespace-nowrap">
                        Phiên bản & Trạng thái
                      </DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {data.topTestsTable.map((row) => (
                      <DataTableRow key={row.id}>
                        <DataTableCell>
                          {canViewTests ? (
                            <Link
                              to={`/learning/tests/${row.id}`}
                              className="font-bold text-[#2878B8] hover:underline"
                            >
                              {row.title}
                            </Link>
                          ) : (
                            <p className="font-bold text-[#243B53]">{row.title}</p>
                          )}
                          <code className="block text-xs whitespace-nowrap text-[#64748B]">
                            {row.code}
                          </code>
                        </DataTableCell>
                        <DataTableCell className="font-semibold whitespace-nowrap">
                          {row.attempts.toLocaleString('vi-VN')}
                        </DataTableCell>
                        <DataTableCell className="font-bold whitespace-nowrap text-[#2878B8]">
                          {row.totalQuestions} câu
                        </DataTableCell>
                        <DataTableCell className="whitespace-nowrap">
                          <Badge tone={row.status === 'published' ? 'success' : 'neutral'}>
                            v{row.versionNumber} • {row.status}
                          </Badge>
                        </DataTableCell>
                      </DataTableRow>
                    ))}
                  </tbody>
                </DataTable>
              </DataTableContainer>
            )}
          </div>
        </div>
    </div>
  )
}
