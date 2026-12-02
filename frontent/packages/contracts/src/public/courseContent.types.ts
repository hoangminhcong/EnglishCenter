export interface CourseIntroItem {
  id: string
  lead?: string // Cụm từ in đậm đầu dòng (nếu có)
  text: string
}

export interface CourseIntroductionSection {
  heading?: string // Mặc định: "GIỚI THIỆU KHÓA HỌC"
  paragraphs: string[] // Hỗ trợ không giới hạn số lượng đoạn văn
  bullets?: CourseIntroItem[] // Danh sách các ý giải thích phương pháp học
  images?: { src: string; alt: string; caption?: string }[] // Hỗ trợ 1 hoặc nhiều ảnh bên cột phải
}

export interface CourseBenefitItem {
  id: string
  title: string // VD: "Ngữ âm", "Từ vựng", "Nghe hiểu", "Thói quen học tập"
  description: string
}

export interface CourseBenefitsSection {
  heading?: string // Mặc định: "LỢI ÍCH CỦA HỌC VIÊN"
  image?: string
  imageAlt?: string
  items: CourseBenefitItem[]
}

export interface CourseVideoMedia {
  thumbnailUrl: string
  videoUrl?: string // Link YouTube embed / MP4 do Admin cấu hình (nếu trống thì chỉ hiển thị ảnh minh họa)
  title?: string
  durationLabel?: string
}

export interface CourseOutcomesSection {
  heading?: string // Mặc định: "ĐẦU RA KỲ VỌNG CỦA KHÓA"
  items: string[]
  media?: CourseVideoMedia
}

export interface CourseCurriculumModule {
  id: string
  title: string
  sessions?: string
  topics: string[]
}

export interface CourseFaqItem {
  id: string
  question: string
  answer: string
}

export interface CourseTestimonialItem {
  id: string
  studentName: string
  score: string
  schoolOrWork?: string
  avatar?: string
  comment: string
}

export interface CourseContent {
  bannerImage?: string
  introduction?: CourseIntroductionSection
  benefits?: CourseBenefitsSection
  expectedOutcomes?: CourseOutcomesSection
  teachingMethod?: {
    heading?: string
    paragraphs: string[]
    highlights?: string[]
  }
  curriculum?: CourseCurriculumModule[]
  gallery?: { src: string; caption?: string }[] // Hình ảnh hoạt động lớp học & kết quả học viên
  testimonials?: CourseTestimonialItem[]
  faqs?: CourseFaqItem[]
}

export type ManagedCourseContent = CourseContent & { revision: string }
