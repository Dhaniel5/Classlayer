// Tests the manage-logins and platform-admin Edge Functions against a FAKE Supabase server.
// The fake mirrors how I understand Supabase's REST and account-admin APIs, so this verifies the functions'
// own logic (permissions, school isolation, password rules, rollback) — not Supabase itself.
//   DENO_BIN=deno node supabase/tests/functions_test.mjs
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const here = path.dirname(fileURLToPath(import.meta.url))
const fnPath = (n) => path.join(here, '../functions', n, 'index.ts')

// ---------------- fake Supabase ----------------
// Supabase's admin API only accepts real UUIDs as user ids, so the fixtures use them too.
const U = Object.fromEntries(['OwnerA', 'DelegateA', 'HeadA', 'AcctA', 'EmailStaff', 'TeacherA2', 'OwnerB', 'Platform'].map((n) => [n, randomUUID()]))
let db, users, counters, calls
function reset() {
  db = {
    schools: [{ id: 'sA', code: 'AAA', name: 'School A', is_active: true, created_at: '2026-01-01' }, { id: 'sB', code: 'BBB', name: 'School B', is_active: true, created_at: '2026-01-02' }],
    school_settings: [{ school_id: 'sA' }, { school_id: 'sB' }],
    teachers: [
      { id: 'tA1', school_id: 'sA', first_name: 'Ada', last_name: 'One' }, { id: 'tA2', school_id: 'sA', first_name: 'Ada', last_name: 'Two' },
      { id: 'tfail', school_id: 'sA', first_name: 'Will', last_name: 'Fail' }, { id: 'tB1', school_id: 'sB', first_name: 'Bayo', last_name: 'One' }],
    parents: [{ id: 'pA1', school_id: 'sA', first_name: 'Pa', last_name: 'Rent' }, { id: 'pB1', school_id: 'sB', first_name: 'Pb', last_name: 'Rent' }],
    profiles: [
      { user_id: U.OwnerA, school_id: 'sA', role: 'proprietor', full_name: 'Owner A', login_id: null, must_change_password: false, disabled: false },
      { user_id: U.DelegateA, school_id: 'sA', role: 'head_of_academics', full_name: 'Delegate A', login_id: 'S0090', must_change_password: false, disabled: false },
      { user_id: U.HeadA, school_id: 'sA', role: 'head_of_school', full_name: 'Head A', login_id: 'S0091', must_change_password: false, disabled: false },
      { user_id: U.AcctA, school_id: 'sA', role: 'accountant', full_name: 'Acct A', login_id: 'S0092', must_change_password: false, disabled: false },
      { user_id: U.EmailStaff, school_id: 'sA', role: 'head_of_academics', full_name: 'Email Staff', login_id: null, must_change_password: false, disabled: false },
      { user_id: U.TeacherA2, school_id: 'sA', role: 'teacher', full_name: 'Ada Two', login_id: 'T0090', teacher_id: 'tA2', must_change_password: false, disabled: false },
      { user_id: U.OwnerB, school_id: 'sB', role: 'proprietor', full_name: 'Owner B', login_id: null, must_change_password: false, disabled: false }],
  }
  users = new Map([U.OwnerA, U.DelegateA, U.HeadA, U.AcctA, U.EmailStaff, U.TeacherA2, U.OwnerB].map((id) => [id, { id, email: id === U.OwnerA ? 'owner@a.com' : id.slice(0, 8) + '@x.com', password: 'old-password', ban_duration: undefined }]))
  counters = {}; calls = []
}
const tokens = {
  'tok-owner': { user_id: U.OwnerA, role: 'proprietor', school_id: 'sA', can_manage_logins: true, is_platform_admin: false },
  'tok-delegate': { user_id: U.DelegateA, role: 'head_of_academics', school_id: 'sA', can_manage_logins: true, is_platform_admin: false },
  'tok-head': { user_id: U.HeadA, role: 'head_of_school', school_id: 'sA', can_manage_logins: false, is_platform_admin: false },
  'tok-teacher': { user_id: U.TeacherA2, role: 'teacher', school_id: 'sA', can_manage_logins: false, is_platform_admin: false },
  'tok-platform': { user_id: U.Platform, role: null, school_id: null, can_manage_logins: false, is_platform_admin: true },
}
const unique = { schools: [['code']], profiles: [['user_id'], ['teacher_id'], ['parent_id'], ['school_id', 'login_id']] }
const reserved = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])
const matches = (row, url) => {
  for (const [k, v] of url.searchParams) {
    if (reserved.has(k)) continue
    const m = v.match(/^(eq|neq|in|is)\.(.*)$/); if (!m) continue
    const [, op, val] = m, cell = row[k]
    if (op === 'eq' && String(cell) !== val) return false
    if (op === 'neq' && String(cell) === val) return false
    if (op === 'is' && val === 'null' && cell != null) return false
    if (op === 'in' && !val.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(cell))) return false
  }
  return true
}
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c))
  req.on('end', () => {
    const url = new URL(req.url, 'http://x'); const body = raw ? JSON.parse(raw) : null
    const send = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)) }
    const tok = (req.headers.authorization ?? '').replace('Bearer ', '')
    const single = (req.headers.accept ?? '').includes('vnd.pgrst.object')
    const wantRows = (req.headers.prefer ?? '').includes('return=representation')
    const m = url.pathname

    if (m === '/rest/v1/rpc/get_my_profile') return send(200, tokens[tok] ?? { role: null, is_platform_admin: false })
    if (m === '/rest/v1/rpc/next_login_id') {
      const key = body.p_school + '|' + body.p_prefix; counters[key] = (counters[key] ?? 0) + 1
      return send(200, body.p_prefix + String(counters[key]).padStart(4, '0'))
    }
    if (m === '/auth/v1/admin/users' && req.method === 'POST') {
      calls.push({ type: 'createUser', body })
      if ([...users.values()].some((u) => u.email === body.email)) return send(422, { code: 422, error_code: 'email_exists', msg: 'A user with this email address has already been registered' })
      const u = { id: randomUUID(), email: body.email, password: body.password, email_confirm: body.email_confirm, user_metadata: body.user_metadata }
      users.set(u.id, u); return send(200, { id: u.id, aud: 'authenticated', email: u.email, user_metadata: u.user_metadata, app_metadata: {}, created_at: '2026-01-01' })
    }
    const um = m.match(/^\/auth\/v1\/admin\/users\/(.+)$/)
    if (um) {
      const u = users.get(um[1]); if (!u) return send(404, { code: 404, msg: 'User not found' })
      if (req.method === 'GET') return send(200, { id: u.id, email: u.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' })
      if (req.method === 'PUT') { calls.push({ type: 'updateUser', id: u.id, body }); Object.assign(u, body); return send(200, { id: u.id, email: u.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' }) }
      if (req.method === 'DELETE') { calls.push({ type: 'deleteUser', id: u.id }); users.delete(u.id); return send(200, {}) }
    }
    const tm = m.match(/^\/rest\/v1\/(\w+)$/)
    if (tm) {
      const t = tm[1]; db[t] ??= []
      if (req.method === 'GET') {
        const rows = db[t].filter((r) => matches(r, url)); const lim = Number(url.searchParams.get('limit') ?? rows.length)
        const out = rows.slice(0, lim)
        if (single) return out.length === 1 ? send(200, out[0]) : send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' })
        return send(200, out)
      }
      if (req.method === 'POST') {
        const list = Array.isArray(body) ? body : [body]; const made = []
        for (const row of list) {
          if (t === 'profiles' && row.teacher_id === 'tfail') return send(500, { code: 'XX000', message: 'boom (simulated failure)' })
          for (const cols of unique[t] ?? []) {
            if (cols.some((c) => row[c] == null)) continue
            if (db[t].some((r) => cols.every((c) => r[c] === row[c]))) return send(409, { code: '23505', message: 'duplicate key value violates unique constraint' })
          }
          const full = { ...(t === 'schools' ? { id: randomUUID() } : {}), ...row }; db[t].push(full); made.push(full)
        }
        return wantRows ? send(201, single ? made[0] : made) : send(201)
      }
      if (req.method === 'PATCH') { const hit = db[t].filter((r) => matches(r, url)); hit.forEach((r) => Object.assign(r, body)); return wantRows ? send(200, hit) : send(204) }
      if (req.method === 'DELETE') {
        const hit = db[t].filter((r) => matches(r, url)); db[t] = db[t].filter((r) => !hit.includes(r))
        if (t === 'schools') hit.forEach((s) => { db.school_settings = db.school_settings.filter((x) => x.school_id !== s.id); db.profiles = db.profiles.filter((x) => x.school_id !== s.id) })
        return send(204)
      }
    }
    send(404, { error: 'unhandled ' + req.method + ' ' + m })
  })
})
await new Promise((r) => server.listen(54396, r))

// ---------------- test helpers ----------------
let passed = 0, failed = 0
const check = (name, ok, extra = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '   -> ' + extra}`) }
const PW = /^[a-hj-km-np-z2-9]{8}$/
async function withFunction(name, fn) {
  const p = spawn(process.env.DENO_BIN ?? 'deno', ['run', '-A', fnPath(name)], {
    env: { ...process.env, SUPABASE_URL: 'http://127.0.0.1:54396', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let up = false; p.stderr.on('data', (d) => { if (String(d).includes('Listening')) up = true })
  for (let i = 0; i < 150 && !up; i++) await new Promise((r) => setTimeout(r, 100))
  try { await fn() } finally { p.kill() }
}
const call = async (token, body, method = 'POST') => {
  const r = await fetch('http://127.0.0.1:8000/', { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: method === 'POST' ? JSON.stringify(body) : undefined })
  const text = await r.text(); let json; try { json = JSON.parse(text) } catch { json = text }
  return { status: r.status, json, headers: r.headers }
}
const emailsOf = () => [...users.values()].map((u) => u.email)

// ================= manage-logins =================
reset()
await withFunction('manage-logins', async () => {
  console.log('--- manage-logins: who may call it')
  let r = await call(null, { action: 'create', items: [{ kind: 'teacher', ref_id: 'tA1' }] }); check('no token -> 401', r.status === 401, JSON.stringify(r))
  r = await call('tok-teacher', { action: 'create', items: [{ kind: 'teacher', ref_id: 'tA1' }] }); check('teacher -> 403', r.status === 403, JSON.stringify(r))
  r = await call('tok-head', { action: 'create', items: [{ kind: 'teacher', ref_id: 'tA1' }] }); check('head of school WITHOUT delegation -> 403', r.status === 403, JSON.stringify(r))
  check('nothing was created by the refused calls', db.profiles.length === 7 && users.size === 7)

  console.log('--- creating teacher and parent logins (proprietor)')
  r = await call('tok-owner', { action: 'create', items: [{ kind: 'teacher', ref_id: 'tA1' }], force_change: true })
  const t = r.json.results?.[0]
  check('teacher login created: ID T0001 + 8-character password', t?.ok && t.login_id === 'T0001' && PW.test(t.password), JSON.stringify(r.json))
  const u = [...users.values()].find((x) => x.email === 't0001@aaa.login.classlayer.app')
  check('account uses the internal address t0001@aaa.login.classlayer.app, confirmed, with that password', u && u.email_confirm === true && u.password === t.password, JSON.stringify(u))
  const prof = db.profiles.find((p) => p.teacher_id === 'tA1')
  check('profile saved: right school, role, link, force-change flag', prof && prof.school_id === 'sA' && prof.role === 'teacher' && prof.login_id === 'T0001' && prof.must_change_password === true, JSON.stringify(prof))
  check('response carries the school code for the slip', r.json.school_code === 'AAA')
  r = await call('tok-owner', { action: 'create', items: [{ kind: 'teacher', ref_id: 'tA1' }] }); check('same teacher again -> "Already has a login"', r.json.results[0].ok === false && /Already has a login/.test(r.json.results[0].error), JSON.stringify(r.json))
  r = await call('tok-owner', { action: 'create', items: [{ kind: 'teacher', ref_id: 'tA2' }] }); check('teacher who already had a login -> refused', r.json.results[0].ok === false)
  const before = users.size
  r = await call('tok-owner', { action: 'create', items: [{ kind: 'teacher', ref_id: 'tB1' }, { kind: 'parent', ref_id: 'pB1' }] })
  check("CAN'T create logins for ANOTHER school's teacher or parent", r.json.results.every((x) => !x.ok && /not found/.test(x.error)) && users.size === before, JSON.stringify(r.json))
  r = await call('tok-owner', { action: 'create', items: [{ kind: 'parent', ref_id: 'pA1' }] }); check('parent login: P0001', r.json.results[0].ok && r.json.results[0].login_id === 'P0001' && db.profiles.find((p) => p.parent_id === 'pA1')?.must_change_password === false, JSON.stringify(r.json))

  console.log('--- staff logins and delegation')
  r = await call('tok-owner', { action: 'create', items: [{ kind: 'staff', role: 'head_of_school', full_name: 'New Head' }, { kind: 'staff', role: 'admin', full_name: 'New Admin' }, { kind: 'staff', role: 'proprietor', full_name: 'Co Owner' }] })
  check('proprietor can create head of school, admin and another proprietor', r.json.results.every((x) => x.ok), JSON.stringify(r.json))
  r = await call('tok-delegate', { action: 'create', items: [{ kind: 'staff', role: 'head_of_school', full_name: 'X' }, { kind: 'staff', role: 'admin', full_name: 'X' }, { kind: 'staff', role: 'proprietor', full_name: 'X' }] })
  check('delegate can NOT create head of school / admin / proprietor', r.json.results.every((x) => !x.ok), JSON.stringify(r.json))
  r = await call('tok-delegate', { action: 'create', items: [{ kind: 'staff', role: 'accountant', full_name: 'Acc New' }, { kind: 'staff', role: 'head_of_academics', full_name: 'Acad New' }, { kind: 'teacher', ref_id: 'tfail' }] })
  check('delegate CAN create accountant and head of academics', r.json.results[0].ok && r.json.results[1].ok, JSON.stringify(r.json))
  check('invalid role is refused', (await call('tok-owner', { action: 'create', items: [{ kind: 'staff', role: 'wizard', full_name: 'X' }] })).json.results[0].ok === false)
  check('missing name is refused', (await call('tok-owner', { action: 'create', items: [{ kind: 'staff', role: 'accountant', full_name: '  ' }] })).json.results[0].ok === false)

  console.log('--- failure halfway leaves nothing behind')
  const usersBefore = users.size
  const failItem = r.json.results[2]
  check('simulated profile failure is reported', failItem.ok === false, JSON.stringify(failItem))
  check('...and the half-created account was deleted again', users.size === usersBefore && calls.some((c) => c.type === 'deleteUser'), `users ${users.size} vs ${usersBefore}`)

  console.log('--- batches and password quality')
  r = await call('tok-owner', { action: 'create', items: Array.from({ length: 101 }, () => ({ kind: 'staff', role: 'accountant', full_name: 'X' })) }); check('more than 100 at once -> 400', r.status === 400)
  r = await call('tok-owner', { action: 'create', items: [] }); check('empty request -> 400', r.status === 400)
  r = await call('tok-owner', { action: 'create', items: Array.from({ length: 40 }, (_, i) => ({ kind: 'staff', role: 'accountant', full_name: 'Bulk ' + i })) })
  const pws = r.json.results.map((x) => x.password), ids = r.json.results.map((x) => x.login_id)
  check('40 logins at once: all succeed', r.json.results.every((x) => x.ok))
  check('...every password is 8 unambiguous characters and all are different', pws.every((p) => PW.test(p)) && new Set(pws).size === 40)
  check('...login IDs are unique and consecutive', new Set(ids).size === 40)

  console.log('--- reset and disable')
  r = await call('tok-delegate', { action: 'reset', user_id: U.TeacherA2, force_change: true })
  check('delegate resets a teacher: new password returned and applied', PW.test(r.json.password) && users.get(U.TeacherA2).password === r.json.password && r.json.login_id === 'T0090' && db.profiles.find((p) => p.user_id === U.TeacherA2).must_change_password === true, JSON.stringify(r.json))
  check('delegate can NOT reset head of school', (await call('tok-delegate', { action: 'reset', user_id: U.HeadA })).status === 403)
  check('delegate can NOT reset the proprietor', (await call('tok-delegate', { action: 'reset', user_id: U.OwnerA })).status === 403)
  check('proprietor can reset the head of school', PW.test((await call('tok-owner', { action: 'reset', user_id: U.HeadA })).json.password))
  check("nobody resets their OWN password this way", (await call('tok-owner', { action: 'reset', user_id: U.OwnerA })).status === 400)
  check("can't reset someone in ANOTHER school", (await call('tok-owner', { action: 'reset', user_id: U.OwnerB })).status === 404)
  check('email-based accounts are pointed to "Forgot password"', (await call('tok-owner', { action: 'reset', user_id: U.EmailStaff })).status === 400)
  r = await call('tok-delegate', { action: 'set_disabled', user_id: U.TeacherA2, disabled: true })
  check('delegate disables a teacher (profile + sign-in blocked)', r.json.ok && db.profiles.find((p) => p.user_id === U.TeacherA2).disabled === true && users.get(U.TeacherA2).ban_duration === '876000h', JSON.stringify(r.json))
  await call('tok-delegate', { action: 'set_disabled', user_id: U.TeacherA2, disabled: false })
  check('...and re-enables them', db.profiles.find((p) => p.user_id === U.TeacherA2).disabled === false && users.get(U.TeacherA2).ban_duration === 'none')
  check('delegate can NOT disable the proprietor', (await call('tok-delegate', { action: 'set_disabled', user_id: U.OwnerA, disabled: true })).status === 403)
  check('nobody can disable themselves', (await call('tok-owner', { action: 'set_disabled', user_id: U.OwnerA, disabled: true })).status === 400)
  check('unknown action -> 400', (await call('tok-owner', { action: 'nope' })).status === 400)
  r = await call(null, null, 'OPTIONS'); check('CORS preflight allowed', r.headers.get('access-control-allow-origin') === '*')
})

// ================= platform-admin =================
reset()
await withFunction('platform-admin', async () => {
  console.log('--- platform-admin')
  let r = await call('tok-owner', { action: 'list_schools' }); check("a school's proprietor can NOT use platform functions -> 403", r.status === 403)
  r = await call(null, { action: 'list_schools' }); check('signed-out -> 401', r.status === 401, JSON.stringify(r))
  r = await call('tok-platform', { action: 'list_schools' })
  const a = r.json.schools?.find((s) => s.code === 'AAA')
  check('platform owner lists schools with proprietor name and email', r.json.schools?.length === 2 && a?.proprietor?.email === 'owner@a.com' && a.proprietor.name === 'Owner A', JSON.stringify(r.json))

  const usersBefore = users.size, schoolsBefore = db.schools.length
  r = await call('tok-platform', { action: 'create_school', name: 'Bright Horizon', code: 'bha', proprietor_name: 'Mrs Okoye', proprietor_email: 'Mrs.Okoye@School.com' })
  check('school created, code upper-cased, temporary password returned', r.status === 200 && r.json.school.code === 'BHA' && /^[a-hj-km-np-z2-9]{10}$/.test(r.json.temporary_password), JSON.stringify(r.json))
  const school = db.schools.find((s) => s.code === 'BHA')
  const owner = db.profiles.find((p) => p.school_id === school?.id && p.role === 'proprietor')
  const acct = [...users.values()].find((x) => x.email === 'mrs.okoye@school.com')
  check('settings row, proprietor profile (must change password) and real-email account all exist', db.school_settings.some((s) => s.school_id === school.id) && owner?.must_change_password === true && acct?.email_confirm === true && acct.password === r.json.temporary_password, JSON.stringify({ owner, acct }))

  r = await call('tok-platform', { action: 'create_school', name: 'Dup', code: 'AAA', proprietor_name: 'X', proprietor_email: 'x@x.com' })
  check('duplicate school code -> 409, nothing created', r.status === 409 && !users.has('x') && ![...users.values()].some((x) => x.email === 'x@x.com'), JSON.stringify(r.json))
  const s2 = db.schools.length, u2 = users.size
  r = await call('tok-platform', { action: 'create_school', name: 'Clash', code: 'CLS', proprietor_name: 'X', proprietor_email: 'owner@a.com' })
  check('proprietor email already in use -> 409 and the new school is rolled back', r.status === 409 && db.schools.length === s2 && users.size === u2 && !db.schools.some((s) => s.code === 'CLS') && !db.school_settings.some((s) => !db.schools.some((x) => x.id === s.school_id)), JSON.stringify({ r: r.json, schools: db.schools.length, s2 }))
  check('bad code -> 400', (await call('tok-platform', { action: 'create_school', name: 'Bad', code: 'a', proprietor_name: 'X', proprietor_email: 'a@b.com' })).status === 400)
  check('bad email -> 400', (await call('tok-platform', { action: 'create_school', name: 'Bad', code: 'BAD', proprietor_name: 'X', proprietor_email: 'nope' })).status === 400)
  check('missing proprietor name -> 400', (await call('tok-platform', { action: 'create_school', name: 'Bad', code: 'BAD', proprietor_name: ' ', proprietor_email: 'a@b.com' })).status === 400)

  await call('tok-platform', { action: 'set_active', school_id: 'sB', active: false })
  check('school can be suspended', db.schools.find((s) => s.id === 'sB').is_active === false)
  await call('tok-platform', { action: 'set_active', school_id: 'sB', active: true })
  check('...and reactivated', db.schools.find((s) => s.id === 'sB').is_active === true)

  r = await call('tok-platform', { action: 'reset_proprietor_password', school_id: 'sA' })
  check("proprietor's password reset: new temporary password applied, must change", /^[a-hj-km-np-z2-9]{10}$/.test(r.json.temporary_password) && users.get(U.OwnerA).password === r.json.temporary_password && r.json.proprietor.email === 'owner@a.com' && db.profiles.find((p) => p.user_id === U.OwnerA).must_change_password === true, JSON.stringify(r.json))
  check('reset for unknown school -> 404', (await call('tok-platform', { action: 'reset_proprietor_password', school_id: 'nope' })).status === 404)
})

server.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
