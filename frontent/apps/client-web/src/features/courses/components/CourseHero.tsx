import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { SCHEDULE_PATH } from '@/config/center-info'
import type { Course } from '@/features/courses/types'

export default function CourseHero({ course, onConsultClick }: { course: Course; onConsultClick: () => void }) {
  return (
    <header className="border-b border-[#DCEAF3] bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <Link to="/courses" className="font-semibold text-[#2878B8] hover:underline">Khóa học</Link>
          <ChevronRight aria-hidden="true" className="h-4 w-4 text-[#90A4B5]" />
          <h1 className="font-bold text-[#243B53]">{course.name}</h1>
        </div>
        <div className="flex items-center gap-4 text-sm font-semibold">
          <Link to={SCHEDULE_PATH} className="text-[#2878B8] hover:underline">Lịch khai giảng</Link>
          <button type="button" onClick={onConsultClick} className="text-[#B44C17] hover:underline">Đăng ký tư vấn</button>
        </div>
      </div>
    </header>
  )
}
