import assert from 'node:assert/strict'
import test from 'node:test'
import { authService } from '../src/features/auth/services/authService.ts'
import { coursesApi } from '../src/features/courses/api/coursesApi.ts'

test('staff restore distinguishes an expired cookie from a service outage', async (t) => {
  let status = 401
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'Service' } }, { status }))
  assert.equal(await authService.getCurrentSession(), null)
  const [url, options] = request.mock.calls[0].arguments
  assert.equal(new URL(url).pathname, '/api/v1/auth/me')
  assert.equal(options.credentials, 'include')
  assert.equal(options.headers.Authorization, undefined)
  status = 503
  await assert.rejects(authService.getCurrentSession(), { status: 503 })
})

test('staff catalog uses the server regardless of an old browser catalog', async (t) => {
  localStorage.setItem('ec_staff_mock_courses_v6', '[{"id":"legacy"}]')
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true, data: [] }))
  assert.deepEqual(await coursesApi.listCourses(), [])
  assert.equal(new URL(request.mock.calls[0].arguments[0]).pathname, '/api/v1/staff/courses')
})
