import type { ReactNode } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { EmptyBlock, ErrorBlock, LoadingBlock, Pagination, SelectField, type SelectOption } from '@english-center/ui'
import type { useRecordDirectory } from '@/hooks/useRecordDirectory'

interface DirectoryProps<T> {
  directory: ReturnType<typeof useRecordDirectory<T>>
  searchLabel: string
  filterLabel: string
  options: SelectOption[]
  unit: string
  emptyTitle: string
  children: (items: T[]) => ReactNode
}

export function RecordDirectory<T>({ directory, searchLabel, filterLabel, options, unit, emptyTitle, children }: DirectoryProps<T>) {
  const { query, search, setSearch, params, setFilter, setPage } = directory
  const data = query.data
  const start = data ? (params.page - 1) * data.pageSize : 0
  return <section className="min-w-0 overflow-hidden rounded-2xl border border-[#DCEAF3] bg-white shadow-2xs">
    <div className="grid gap-3 border-b border-[#DCEAF3] p-4 sm:grid-cols-[minmax(0,1fr)_210px] sm:p-5">
      <label className="relative flex min-w-0 items-center">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#64748B]" />
        <input type="search" aria-label={searchLabel} placeholder={searchLabel} maxLength={150}
          value={search} onChange={event => setSearch(event.target.value)}
          className="w-full rounded-xl border border-[#DCEAF3] bg-[#F8FBFD] py-2.5 pr-3 pl-10 text-sm text-[#243B53] placeholder:text-[#62768A] focus:border-[#75BDEB] focus:ring-2 focus:ring-[#EAF6FD] focus:outline-none" />
      </label>
      <SelectField aria-label={filterLabel} value={params.filter} onChange={event => setFilter(event.target.value)} options={options} />
    </div>
    {query.isPending ? <LoadingBlock label="Đang tải danh sách…" /> :
      query.isError ? <ErrorBlock message="Không tải được danh sách." onRetry={() => void query.refetch()} /> :
      data && data.items.length > 0 ? children(data.items) :
      data && params.page > 1 ? <EmptyBlock title="Trang này đã hết dữ liệu" action={<button type="button" className="font-bold text-[#2878B8]" onClick={() => setPage(1)}>Về trang đầu</button>} /> :
      <EmptyBlock title={params.q || params.filter ? 'Không tìm thấy kết quả' : emptyTitle}
        description={params.q || params.filter ? 'Thử từ khóa khác hoặc đổi bộ lọc.' : undefined} />}
    {data && data.items.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCEAF3] px-4 py-3 sm:px-5 [&_nav]:pt-0">
      <p aria-live="polite" className="text-xs text-[#52677B]"><strong>{start + 1}–{start + data.items.length}</strong> trong {data.total} {unit}</p>
      <Pagination page={params.page} totalPages={Math.ceil(data.total / data.pageSize)} onChange={setPage} />
    </div>}
  </section>
}

export function PersonName({ name, secondary }: { name: string; secondary?: string | null }) {
  const words = name.trim().split(/\s+/)
  const initials = ((words.length > 1 ? words[0]?.[0] ?? '' : '') + (words.at(-1)?.[0] ?? '')).toLocaleUpperCase('vi')
  return <div className="flex min-w-0 items-center gap-3">
    <span aria-hidden="true" className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EAF4FC] text-xs font-bold text-[#286A9C] sm:flex">{initials}</span>
    <div className="min-w-0"><span className="block font-bold break-words text-[#243B53]">{name}</span>
      {secondary && <span className="mt-0.5 block text-xs break-words text-[#52677B]">{secondary}</span>}
    </div>
  </div>
}

export function ViewRecord({ name, onClick }: { name: string; onClick: () => void }) {
  return <button type="button" aria-label={'Xem chi tiết ' + name} onClick={onClick}
    className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-bold whitespace-nowrap text-[#2878B8] hover:bg-[#EAF6FD] focus-visible:outline-2">
    Xem <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
  </button>
}

export function DetailFields({ title, fields }: { title: string; fields: [string, string | null | undefined][] }) {
  const present = fields.filter(([, value]) => value?.trim())
  if (!present.length) return null
  return <section className="border-t border-[#E4EDF4] py-4">
    <h3 className="mb-3 text-sm font-bold text-[#2878B8]">{title}</h3>
    <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">{present.map(([label, value]) =>
      <div key={label} className="min-w-0"><dt className="text-xs text-[#64748B]">{label}</dt>
        <dd className="mt-0.5 text-sm font-medium whitespace-pre-line text-[#243B53] [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
  </section>
}
