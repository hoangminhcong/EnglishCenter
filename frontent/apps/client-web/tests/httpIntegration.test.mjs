import assert from 'node:assert/strict'
import test from 'node:test'
import { courseApi } from '../src/features/courses/api/courseApi.ts'
import { attemptApi } from '../src/features/test-online/api/attemptApi.ts'

test('public courses preserve an empty catalog and surface a server outage', async (t) => {
  let status = 200
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(status === 200 ? { success: true, data: [] } : { error: { message: 'Unavailable' } }, { status }),
  )
  assert.deepEqual(await courseApi.getPublicCourses(), [])
  const [url, options] = request.mock.calls[0].arguments
  assert.equal(new URL(url).pathname, '/api/v1/public/courses')
  assert.equal(options.credentials, 'include')
  status = 503
  await assert.rejects(courseApi.getPublicCourses(), { status: 503, message: 'Unavailable' })
})

test('attempt results preserve scope errors and reject an HTML proxy response', async (t) => {
  let response = Response.json({ error: { message: 'Forbidden' } }, { status: 403 })
  t.mock.method(globalThis, 'fetch', async () => response)
  await assert.rejects(attemptApi.getAttemptResult('attempt-id'), { status: 403 })
  response = new Response('<html>Proxy</html>')
  await assert.rejects(attemptApi.getAttemptResult('attempt-id'), /JSON/)
})
