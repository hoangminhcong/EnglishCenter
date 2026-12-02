import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PERMISSION_CODES, STAFF_ROLES } from '@english-center/contracts'
import { STAFF_NAVIGATION_ITEMS } from '@/services/permissions/navigation.config'
import { isPermittedStaffRoute, resolveStaffDefaultHomePath } from '@/services/permissions/permissions.config'
import { sanitizeInternalRoutePath } from '@/services/portal/portalResolver'

test('admin navigation reaches consultation intake, schedule management and retained admin pages', () => {
  assert.deepEqual(STAFF_ROLES, ['ADMIN'])
  const admin = { permissions: PERMISSION_CODES, scopes: {}, defaultLandingRoute: '/dashboard' }
  assert.equal(resolveStaffDefaultHomePath(admin), '/dashboard')
  const paths = STAFF_NAVIGATION_ITEMS.flatMap(item => [item.path, ...(item.children ?? []).map(child => child.path)])
  for (const path of ['/dashboard','/accounts','/consultations','/training/schedules','/courses','/learning/tests','/reports']) {
    assert.ok(paths.includes(path))
    assert.ok(isPermittedStaffRoute(admin, path))
  }
  for (const path of ['/accounts/roles','/sales','/academic/classes','/teacher','/accounting']) {
    assert.ok(!paths.includes(path))
    assert.ok(!isPermittedStaffRoute(admin, path))
  }
  assert.equal(isPermittedStaffRoute({ ...admin, permissions: ['consultations.view'] }, '/accounts'), false)
  assert.equal(isPermittedStaffRoute({ ...admin, permissions: ['training.view'] }, '/consultations'), false)
})

test('portal redirects are internal and require a permitted destination', () => {
  assert.equal(sanitizeInternalRoutePath('//external.example','/login'), '/login')
  assert.equal(sanitizeInternalRoutePath('/profile','/login'), '/profile')
  assert.equal(resolveStaffDefaultHomePath({ permissions: [], scopes: {}, defaultLandingRoute: '/dashboard' }), '/no-access')
})
