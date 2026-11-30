import { useQuery } from '@tanstack/react-query'
import type { PublicAchievementDto } from '@english-center/contracts'
import { httpClient } from '@/services/api/httpClient'
import { API_ENDPOINTS } from '@/services/api/endpoints'
import ArticleCategoryPageView from '@/features/articles/components/ArticleCategoryPageView'

export default function StudentsPage() {
  const achievements = useQuery({
    queryKey: ['public', 'achievements'],
    queryFn: () => httpClient.get<PublicAchievementDto[]>(API_ENDPOINTS.achievements),
    staleTime: 0,
  })
  return (
    <>
      <ArticleCategoryPageView
        category="student"
        bannerTitle="HỌC VIÊN"
        bannerBadge="Góc học viên English Center"
        bannerSubtitle="Cập nhật chuẩn đầu ra ngoại ngữ các trường đại học, câu chuyện thành công và kinh nghiệm chinh phục TOEIC từ học viên."
        breadcrumbLabel="Học viên"
        searchPlaceholder="Tìm bài viết học viên, chuẩn đầu ra..."
      />
      <section className="mx-auto max-w-7xl px-4 py-8">
        <h2 className="text-xl font-bold">Vinh danh học viên</h2>
        {achievements.isFetching ? <p role="status">Đang tải thành tích…</p>
          : achievements.isError ? <p role="alert">{achievements.error.message} <button onClick={() => void achievements.refetch()}>Thử lại</button></p>
          : achievements.data?.length ? (
            <ul className="mt-4 grid gap-4 sm:grid-cols-2">
              {achievements.data.map((item) => (
                <li key={item.id} className="rounded-lg border p-4">
                  <h3 className="font-bold">{item.displayStudentName}</h3>
                  <p>{item.courseName} · {item.examYear} · TOEIC {item.totalScore}</p>
                  {item.shareQuote && <p>{item.shareQuote}</p>}
                </li>
              ))}
            </ul>
          ) : <p>Chưa có thành tích được công bố.</p>}
      </section>
    </>
  )
}
