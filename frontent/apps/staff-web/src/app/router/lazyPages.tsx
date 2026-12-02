import { lazyWithRetry } from '@/app/router/lazyWithRetry'

export const StaffProfilePage = lazyWithRetry(() =>
  import('@/features/auth/pages/StaffProfilePage').then((m) => ({ default: m.StaffProfilePage })),
)
export const StaffDashboardPage = lazyWithRetry(() =>
  import('@/features/dashboard/pages/StaffDashboardPage').then((m) => ({
    default: m.StaffDashboardPage,
  })),
)
export const CoursesPage = lazyWithRetry(() =>
  import('@/features/courses/pages/CoursesPage').then((m) => ({ default: m.CoursesPage })),
)
export const TuitionPoliciesPage = lazyWithRetry(() =>
  import('@/features/tuition/pages/TuitionPoliciesPage').then((m) => ({
    default: m.TuitionPoliciesPage,
  })),
)
export const TrainingSupervisionPage = lazyWithRetry(() =>
  import('@/features/training/pages/TrainingSupervisionPage').then((m) => ({
    default: m.TrainingSupervisionPage,
  })),
)
export const CenterInfoPage = lazyWithRetry(() =>
  import('@/features/content/pages/CenterInfoPage').then((m) => ({ default: m.CenterInfoPage })),
)
export const BranchesPage = lazyWithRetry(() =>
  import('@/features/content/pages/BranchesPage').then((m) => ({ default: m.BranchesPage })),
)
export const NewsPage = lazyWithRetry(() =>
  import('@/features/content/pages/NewsPage').then((m) => ({ default: m.NewsPage })),
)
export const JobsPage = lazyWithRetry(() =>
  import('@/features/content/pages/JobsPage').then((m) => ({ default: m.JobsPage })),
)
export const AchievementsPage = lazyWithRetry(() =>
  import('@/features/content/pages/AchievementsPage').then((m) => ({
    default: m.AchievementsPage,
  })),
)
export const MaterialsPage = lazyWithRetry(() =>
  import('@/features/learning/pages/MaterialsPage').then((m) => ({ default: m.MaterialsPage })),
)
export const StudyZoneListPage = lazyWithRetry(() =>
  import('@/features/learning/pages/StudyZoneListPage').then((m) => ({
    default: m.StudyZoneListPage,
  })),
)
export const StudyZoneExerciseEditorPage = lazyWithRetry(() =>
  import('@/features/learning/pages/StudyZoneExerciseEditorPage').then((m) => ({
    default: m.StudyZoneExerciseEditorPage,
  })),
)
export const TestsListPage = lazyWithRetry(() =>
  import('@/features/learning/pages/TestsListPage').then((m) => ({ default: m.TestsListPage })),
)
export const TestAuthoringPage = lazyWithRetry(() =>
  import('@/features/learning/pages/TestAuthoringPage').then((m) => ({
    default: m.TestAuthoringPage,
  })),
)
export const ToeicConfigPage = lazyWithRetry(() =>
  import('@/features/toeic-config/pages/ToeicConfigPage').then((m) => ({
    default: m.ToeicConfigPage,
  })),
)
export const ReportsPage = lazyWithRetry(() =>
  import('@/features/reports/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
)
export const SchedulesPage = lazyWithRetry(() => import('@/features/training/pages/SchedulesPage'))
export const ConsultationsPage = lazyWithRetry(() => import('@/features/consultations/ConsultationsPage'))

export const StudentAccountsPage = lazyWithRetry(() => import('@/features/accounts/StudentAccountsPage'))
