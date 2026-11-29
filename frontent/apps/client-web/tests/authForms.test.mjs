import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Window } from 'happy-dom'

const browser = new Window({ url: 'http://localhost:5173' })
for (const key of [
  'window', 'document', 'localStorage', 'sessionStorage', 'navigator',
  'HTMLElement', 'HTMLInputElement', 'HTMLFormElement', 'Element', 'Node',
  'Event', 'FormData',
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: browser[key] })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { act, createElement, StrictMode } = await import('react')
const { createRoot } = await import('react-dom/client')
const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
const { AuthPage } = await import('../src/features/auth/pages/AuthPage.tsx')
const { authService, authSessionStore } = await import('../src/features/auth/services/authService.ts')

let root
let router

beforeEach(() => {
  browser.localStorage.clear()
  browser.sessionStorage.clear()
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root'))
})

afterEach(async () => {
  await act(async () => root.unmount())
  router.dispose()
})

after(() => browser.happyDOM.close())

async function openForm(path) {
  router = createMemoryRouter([
    { path: '/login', element: createElement(AuthPage) },
    { path: '/register', element: createElement(AuthPage, { defaultTab: 'register' }) },
    { path: '/student/dashboard', element: createElement('p', null, 'Student dashboard') },
  ], { initialEntries: [path] })
  await act(async () => {
    root.render(createElement(StrictMode, null, createElement(RouterProvider, { router })))
  })
}

async function fill(fields) {
  await act(async () => {
    for (const [id, value] of Object.entries(fields)) {
      const input = document.getElementById(id)
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
}

async function submit(id) {
  await act(async () => {
    document.getElementById(id).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await delay(0)
  })
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return
    await act(async () => { await delay(20) })
  }
  assert.ok(check(), 'Expected form result within two seconds')
}

const registration = {
  'reg-fullname': 'Học Viên Kiểm Thử',
  'reg-username': 'test.auth.form',
  'reg-email': 'auth-form@example.com',
  'reg-phone': '0987654321',
  'reg-password': 'Password123',
  'reg-confirm-password': 'Password123',
}

test('empty forms stay on the page and never call the service, including after route changes', async (t) => {
  const login = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request') })
  const register = t.mock.method(authService, 'register')
  await openForm('/login')
  await submit('loginForm')
  assert.equal(document.querySelectorAll('.just-validate-error-label').length, 2)
  await act(async () => { await router.navigate('/register') })
  await submit('registerForm')
  assert.equal(document.querySelectorAll('.just-validate-error-label').length, 6)
  await act(async () => { await router.navigate('/login') })
  await submit('loginForm')
  assert.equal(document.querySelectorAll('.just-validate-error-label').length, 2)
  assert.equal(login.mock.callCount(), 0)
  assert.equal(register.mock.callCount(), 0)
})

test('registration validates all fields and rechecks confirmation against the latest password', async (t) => {
  const register = t.mock.method(authService, 'register', async () => ({ success: true, message: 'Created' }))
  await openForm('/register')
  await fill({
    'reg-fullname': ' ', 'reg-username': 'a', 'reg-email': 'wrong',
    'reg-phone': '123', 'reg-password': 'short', 'reg-confirm-password': 'different',
  })
  await submit('registerForm')
  assert.equal(document.querySelectorAll('.just-validate-error-label').length, 6)
  await fill(registration)
  await fill({ 'reg-password': 'Changed123' })
  await submit('registerForm')
  assert.match(document.body.textContent, /Mật khẩu xác nhận không khớp/)
  assert.equal(register.mock.callCount(), 0)
  await fill({ 'reg-confirm-password': 'Changed123' })
  await submit('registerForm')
  assert.equal(register.mock.callCount(), 1)
  assert.equal(register.mock.calls[0].arguments[0].password, 'Changed123')
  assert.equal(router.state.location.pathname, '/login')
  assert.equal(document.getElementById('login-identifier').value, 'test.auth.form')
})

test('login sends current values and rememberMe once while a request is pending', async (t) => {
  let finishLogin
  const login = t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { finishLogin = resolve }))
  t.mock.method(authService, 'checkSession', async () => ({ defaultLandingRoute: '/student/dashboard' }))
  await openForm('/login')
  await fill({ 'login-identifier': 'old', 'login-password': 'oldpass' })
  await fill({ 'login-identifier': 'latest', 'login-password': 'Latest123' })
  await act(async () => document.querySelector('[name="rememberMe"]').click())
  await submit('loginForm')
  await submit('loginForm')
  assert.equal(login.mock.callCount(), 1)
  const [url, request] = login.mock.calls[0].arguments
  assert.ok(url.endsWith('/auth/login'))
  assert.equal(request.credentials, 'include')
  assert.deepEqual(JSON.parse(request.body), {
    identifier: 'latest', password: 'Latest123', rememberMe: false,
  })
  await act(async () => finishLogin(Response.json({ success: true })))
  assert.equal(router.state.location.pathname, '/student/dashboard')
})

test('registration displays API errors and allows retry after a rejected request', async (t) => {
  let calls = 0
  t.mock.method(authService, 'register', async () => {
    if (++calls === 1) throw new Error('Email đã được sử dụng.')
    return { success: true, message: 'Created' }
  })
  await openForm('/register')
  await fill(registration)
  await submit('registerForm')
  assert.match(document.body.textContent, /Email đã được sử dụng/)
  assert.equal(document.querySelector('button[type="submit"]').disabled, false)
  await submit('registerForm')
  assert.equal(calls, 2)
  assert.equal(router.state.location.pathname, '/login')
})

test('staff credentials show the staff portal notice and clear the password', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    success: true, data: { outcome: 'PORTAL_REDIRECT_REQUIRED', message: 'Mở cổng nhân sự để tiếp tục.' },
  }))
  await openForm('/login')
  await fill({ 'login-identifier': 'staff', 'login-password': 'Staff123' })
  await submit('loginForm')
  assert.equal(router.state.location.pathname, '/login')
  assert.match(document.body.textContent, /Mở cổng nhân sự để tiếp tục/)
  assert.equal(document.getElementById('login-password').value, '')
})

test('register, login, restore and logout use the server even in mock data mode', async (t) => {
  const session = {
    accountType: 'STUDENT', portal: 'CLIENT',
    user: { id: 'server-id', username: 'test.auth.form', status: 'ACTIVE', displayName: 'Server User' },
  }
  const requests = []
  let logoutFails = true
  let expired = false
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname
    assert.equal(options.credentials, 'include')
    requests.push([options.method, path])
    switch (path) {
      case '/api/v1/auth/register':
        return Response.json({ data: { success: true, message: 'Created' } }, { status: 201 })
      case '/api/v1/auth/login': {
        const body = JSON.parse(options.body)
        if (body.password === 'Wrong123') return Response.json({}, { status: 401 })
        assert.equal(body.rememberMe, true)
        return Response.json({ success: true, data: { session } })
      }
      case '/api/v1/auth/me':
        return expired ? Response.json({}, { status: 401 }) : Response.json({ data: session })
      case '/api/v1/auth/logout':
        if (logoutFails) throw new TypeError('offline')
        expired = true
        return Response.json({ data: { loggedOut: true } })
      default: throw new Error('Unexpected endpoint: ' + path)
    }
  })
  await openForm('/register')
  await fill(registration)
  await submit('registerForm')
  await waitFor(() => router.state.location.pathname === '/login')
  assert.equal(document.getElementById('login-identifier').value, 'test.auth.form')
  await fill({ 'login-password': 'Wrong123' })
  await submit('loginForm')
  await waitFor(() => !document.querySelector('button[type="submit"]').disabled)
  assert.equal(router.state.location.pathname, '/login')
  assert.equal(authSessionStore.getCurrentUser(), null)
  await fill({ 'login-password': 'Password123' })
  await submit('loginForm')
  await waitFor(() => router.state.location.pathname === '/student/dashboard')
  assert.equal(authSessionStore.getCurrentUser().username, 'test.auth.form')
  await act(async () => { await authService.restoreSession() })
  assert.equal(authSessionStore.getCurrentUser().id, 'server-id')
  await assert.rejects(authService.logout())
  assert.equal(authSessionStore.getCurrentUser().id, 'server-id')
  logoutFails = false
  await act(async () => { await authService.logout() })
  assert.equal(authSessionStore.getCurrentUser(), null)
  localStorage.setItem('ec_auth_session_user_v2', JSON.stringify(session.user))
  await act(async () => { await authService.restoreSession() })
  assert.equal(authSessionStore.getCurrentUser(), null)
  assert.deepEqual(requests, [
    ['POST', '/api/v1/auth/register'], ['POST', '/api/v1/auth/login'], ['POST', '/api/v1/auth/login'],
    ['GET', '/api/v1/auth/me'], ['GET', '/api/v1/auth/me'],
    ['POST', '/api/v1/auth/logout'], ['POST', '/api/v1/auth/logout'],
    ['GET', '/api/v1/auth/me'],
  ])
})
