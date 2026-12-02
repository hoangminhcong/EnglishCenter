import { Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import { LoadingBlock } from '@english-center/ui'
import { AuthGuard } from '@/app/guards/AuthGuard'
import { PermissionGuard } from '@/app/guards/PermissionGuard'
import { StaffHomeRedirect } from '@/app/guards/StaffHomeRedirect'
import {
  AchievementsPage,
  BranchesPage,
  CenterInfoPage,
  CoursesPage,
  JobsPage,
  MaterialsPage,
  NewsPage,
  ReportsPage,
  StaffDashboardPage,
  StaffProfilePage,
  StudyZoneExerciseEditorPage,
  StudyZoneListPage,
  TestAuthoringPage,
  TestsListPage,
  ToeicConfigPage,
  TrainingSupervisionPage,
  SchedulesPage,
  ConsultationsPage,
  StudentAccountsPage,
  TuitionPoliciesPage,
} from '@/app/router/lazyPages'
import {
  ForbiddenPage,
  NoAccessPage,
  StaffNotFoundPage,
  StaffRouteErrorPage,
  StudentPortalRedirectPage,
} from '@/components/StaffSystemPages'
import { StaffLayout } from '@/layouts/StaffLayout/StaffLayout'
import { StaffLoginPage } from '@/features/auth/pages/StaffLoginPage'

const renderLazy = (node: ReactNode) => (
  <Suspense fallback={<LoadingBlock label="Đang tải phân hệ nghiệp vụ..." />}>{node}</Suspense>
)

export const staffRouter = createBrowserRouter([
  {
    path: '/login',
    element: <StaffLoginPage />,
    errorElement: <StaffRouteErrorPage />,
  },
  {
    path: '/student',
    element: <StudentPortalRedirectPage />,
    errorElement: <StaffRouteErrorPage />,
  },
  {
    path: '/student/*',
    element: <StudentPortalRedirectPage />,
    errorElement: <StaffRouteErrorPage />,
  },
  {
    element: (
      <AuthGuard>
        <StaffLayout />
      </AuthGuard>
    ),
    errorElement: <StaffRouteErrorPage />,
    children: [
      { path: '/', element: <StaffHomeRedirect /> },
      { path: '/staff', element: <Navigate to="/" replace /> },

      // ==================== PERSONAL STAFF ACCOUNT & PASSWORD ====================
      { path: '/profile', element: renderLazy(<StaffProfilePage />) },
      { path: '/account', element: <Navigate to="/profile" replace /> },
      { path: '/change-password', element: <Navigate to="/profile?tab=password" replace /> },

      // ==================== SAFE MODULE ROOT REDIRECTS ====================
      { path: '/admin', element: <Navigate to="/dashboard" replace /> },
      { path: '/admin/dashboard', element: <Navigate to="/dashboard" replace /> },
      { path: '/content', element: <Navigate to="/content/center-info" replace /> },
      { path: '/learning', element: <Navigate to="/learning/materials" replace /> },

      {
        path: '/dashboard',
        element: (
          <PermissionGuard permission="dashboard.view">
            {renderLazy(<StaffDashboardPage />)}
          </PermissionGuard>
        ),
      },

      {
        path: '/courses',
        element: (
          <PermissionGuard permission="courses.view">
            {renderLazy(<CoursesPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/tuition',
        element: (
          <PermissionGuard permission="tuition.view">
            {renderLazy(<TuitionPoliciesPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/training',
        element: (
          <PermissionGuard permission="training.view">
            {renderLazy(<TrainingSupervisionPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/content/center-info',
        element: (
          <PermissionGuard permission="center_info.view">
            {renderLazy(<CenterInfoPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/content/branches',
        element: (
          <PermissionGuard permission="branches.view">
            {renderLazy(<BranchesPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/content/news',
        element: (
          <PermissionGuard permission="news.view">
            {renderLazy(<NewsPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/content/jobs',
        element: (
          <PermissionGuard permission="jobs.view">
            {renderLazy(<JobsPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/content/achievements',
        element: (
          <PermissionGuard permission="achievements.view">
            {renderLazy(<AchievementsPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/learning/materials',
        element: (
          <PermissionGuard permission="materials.view">
            {renderLazy(<MaterialsPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/learning/study-zone',
        element: (
          <PermissionGuard permission="study_zone.view">
            {renderLazy(<StudyZoneListPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/learning/study-zone/:exerciseId',
        element: (
          <PermissionGuard permission="study_zone.view">
            {renderLazy(<StudyZoneExerciseEditorPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/learning/tests',
        element: (
          <PermissionGuard permission="tests.view">
            {renderLazy(<TestsListPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/learning/tests/:testId',
        element: (
          <PermissionGuard permission="tests.view">
            {renderLazy(<TestAuthoringPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/config/toeic',
        element: (
          <PermissionGuard permission="toeic_config.view">
            {renderLazy(<ToeicConfigPage />)}
          </PermissionGuard>
        ),
      },
      {
        path: '/reports',
        element: (
          <PermissionGuard permission="reports.view">
            {renderLazy(<ReportsPage />)}
          </PermissionGuard>
        ),
      },
      { path: '/accounts', element: <PermissionGuard permission="student_accounts.view">{renderLazy(<StudentAccountsPage />)}</PermissionGuard> },
      { path: '/consultations', element: <PermissionGuard permission="consultations.view">{renderLazy(<ConsultationsPage />)}</PermissionGuard> },
      { path: '/training/schedules', element: <PermissionGuard permission="training.view">{renderLazy(<SchedulesPage />)}</PermissionGuard> },
      { path: '/no-access', element: <NoAccessPage /> },
      { path: '/403', element: <ForbiddenPage /> },
      { path: '/404', element: <StaffNotFoundPage /> },
      { path: '*', element: <StaffNotFoundPage /> },
    ],
  },
])
