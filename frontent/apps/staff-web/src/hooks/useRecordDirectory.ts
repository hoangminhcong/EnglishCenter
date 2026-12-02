import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { staffHttpClient } from '@/services/api/httpClient'

interface DirectoryPage<T> { items: T[]; total: number; pageSize: number }

export function useRecordDirectory<T>(endpoint: string, filterKey: string) {
  const [search, setSearch] = useState('')
  const [params, setParams] = useState({ page: 1, q: '', filter: '' })
  useEffect(() => {
    if (search.trim() === params.q) return
    const timer = window.setTimeout(() => setParams(prev => ({ ...prev, page: 1, q: search.trim() })), 250)
    return () => window.clearTimeout(timer)
  }, [search, params.q])

  const query = useQuery({
    queryKey: ['staff', endpoint, params],
    queryFn: () => staffHttpClient.get<DirectoryPage<T>>(endpoint, {
      page: params.page, q: params.q || undefined, [filterKey]: params.filter || undefined,
    }),
  })
  return { query, params, search, setSearch,
    setFilter: (filter: string) => setParams({ page: 1, q: search.trim(), filter }),
    setPage: (page: number) => setParams(prev => ({ ...prev, page })),
  }
}
