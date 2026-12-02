import type { IsoDateString } from '../common/api.types'

export const CLASS_RECRUITMENT_STATUSES = [
  'upcoming',
  'open',
  'full',
  'ongoing',
  'completed',
  'cancelled',
] as const

export type ClassRecruitmentStatus = (typeof CLASS_RECRUITMENT_STATUSES)[number]

export interface CenterClassOfferingDto {
  id: string
  classCode: string
  className: string
  courseId: string
  branchId: string
  studyMode: 'Offline' | 'Online'
  classTypeLabel?: string
  startDate: IsoDateString
  startDateDisplay?: string
  endDate?: IsoDateString
  studyDays: string
  startTime: string
  endTime: string
  roomLabel?: string
  /** Sức chứa tối đa và số đã ghi danh chính thức (Enrollment) */
  maxStudents?: number
  enrolledStudents?: number
  /** Hạn đăng ký lớp học */
  registrationDeadline?: IsoDateString
  status: ClassRecruitmentStatus
  isPublishedOnWeb: boolean
}
