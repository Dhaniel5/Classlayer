// CLASSLAYER — manage-logins (Supabase Edge Function)
//
// Creates, resets and disables the logins of a school's staff, teachers and parents WITHOUT email.
// Each person signs in with  School code + Login ID + password  (e.g. BHA / T0004 / k7mq4xde).
// It runs on the server because it needs the service-role key, which must never reach the browser.
//
// Rules enforced HERE (not just on the screens):
//  * the caller must be the proprietor, or someone the proprietor allowed to manage logins;
//  * everything stays inside the caller's own school;
//  * the proprietor can create any staff role; a delegate can only create teachers, parents,
//    accountants and heads of academics, and cannot reset/disable the proprietor, head of school or admin;
//  * passwords are generated here (random, unambiguous characters) and are shown to the caller ONCE.
//
// No secrets to add: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

/** Must match src/lib/loginEmail.ts in the app. This address is never emailed; it is just the account's internal name. */
const LOGIN_EMAIL_DOMAIN = 'login.classlayer.app'

const STAFF_ROLES = ['proprietor', 'head_of_school', 'head_of_academics', 'admin', 'accountant']
const DELEGATE_CAN_CREATE = ['head_of_academics', 'accountant']
const DELEGATE_CANNOT_TOUCH = ['proprietor', 'head_of_school', 'admin']
const MAX_PER_CALL = 100
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789' // no 0/o, 1/l/i — easy to read off a printed slip

export function generatePassword(length = 8): string {
  const out: string[] = []
  const limit = 256 - (256 % ALPHABET.length) // reject biased bytes
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out.push(ALPHABET[b % ALPHABET.length])
    }
  }
  return out.join('')
}

export const loginEmail = (schoolCode: string, loginId: string) =>
  `${loginId.trim().toLowerCase()}@${schoolCode.trim().toLowerCase()}.${LOGIN_EMAIL_DOMAIN}`

export function mayCreateStaffRole(callerRole: string, role: string): boolean {
  if (!STAFF_ROLES.includes(role)) return false
  return callerRole === 'proprietor' || DELEGATE_CAN_CREATE.includes(role)
}
export function mayManageTarget(callerRole: string, targetRole: string): boolean {
  return callerRole === 'proprietor' || !DELEGATE_CANNOT_TOUCH.includes(targetRole)
}

function cors(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*', // access is controlled by the signed-in user's token, not by origin
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(), 'Content-Type': 'application/json' } })

type Item = { kind?: string; ref_id?: string; role?: string; full_name?: string }

export async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors() })
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)

  // 1. Who is calling? Ask the database using the caller's own token.
  const caller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: me, error: meError } = await caller.rpc('get_my_profile')
  if (meError || !me?.role) return reply({ error: 'You must be signed in with a school login.' }, 401)
  if (!me.can_manage_logins) return reply({ error: 'You are not allowed to manage logins. Ask the proprietor.' }, 403)
  const callerRole = String(me.role)
  const schoolId = String(me.school_id)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return reply({ error: 'Invalid request.' }, 400) }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: school } = await admin.from('schools').select('code, name').eq('id', schoolId).single()
  if (!school) return reply({ error: 'School not found.' }, 404)

  // ---------- create ----------
  if (body.action === 'create') {
    const items = Array.isArray(body.items) ? (body.items as Item[]) : []
    if (items.length === 0) return reply({ error: 'Nothing to create.' }, 400)
    if (items.length > MAX_PER_CALL) return reply({ error: `Create at most ${MAX_PER_CALL} logins at a time.` }, 400)
    const force = body.force_change === true
    const results = []
    for (let index = 0; index < items.length; index++) {
      results.push({ index, ...(await createOne(admin, school.code, schoolId, callerRole, items[index], force)) })
    }
    return reply({ school_code: school.code, school_name: school.name, results })
  }

  // ---------- reset / disable ----------
  if (body.action === 'reset' || body.action === 'set_disabled') {
    const userId = String(body.user_id ?? '')
    if (userId === String(me.user_id)) {
      return reply({ error: body.action === 'reset' ? 'Use "Change password" for your own account.' : 'You cannot disable your own login.' }, 400)
    }
    const { data: target } = await admin.from('profiles')
      .select('user_id, role, full_name, login_id').eq('user_id', userId).eq('school_id', schoolId).single()
    if (!target) return reply({ error: 'That login was not found in your school.' }, 404)
    if (!mayManageTarget(callerRole, target.role)) {
      return reply({ error: 'Only the proprietor can change this account.' }, 403)
    }

    if (body.action === 'reset') {
      if (!target.login_id) return reply({ error: 'This account signs in with an email address. Use "Forgot password" on the login page.' }, 400)
      const password = generatePassword()
      const { error } = await admin.auth.admin.updateUserById(userId, { password })
      if (error) return reply({ error: 'Could not reset the password: ' + error.message }, 500)
      await admin.from('profiles').update({ must_change_password: body.force_change === true }).eq('user_id', userId)
      return reply({ school_code: school.code, school_name: school.name, name: target.full_name, role: target.role, login_id: target.login_id, password })
    }

    const disabled = body.disabled === true
    const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: disabled ? '876000h' : 'none' })
    if (error) return reply({ error: 'Could not update the account: ' + error.message }, 500)
    await admin.from('profiles').update({ disabled }).eq('user_id', userId)
    return reply({ ok: true, disabled })
  }

  return reply({ error: 'Unknown action.' }, 400)
}

// deno-lint-ignore no-explicit-any
type AdminClient = any

async function createOne(
  admin: AdminClient, schoolCode: string, schoolId: string,
  callerRole: string, item: Item, force: boolean,
): Promise<Record<string, unknown>> {
  let role: string, prefix: string, fullName: string
  let link: { teacher_id?: string; parent_id?: string } = {}

  if (item.kind === 'teacher' || item.kind === 'parent') {
    const table = item.kind === 'teacher' ? 'teachers' : 'parents'
    const { data: person } = await admin.from(table).select('id, first_name, last_name').eq('id', String(item.ref_id ?? '')).eq('school_id', schoolId).single()
    if (!person) return { ok: false, name: '', error: `That ${item.kind} was not found in your school.` }
    fullName = `${person.first_name} ${person.last_name}`.trim()
    const col = item.kind === 'teacher' ? 'teacher_id' : 'parent_id'
    const { data: existing } = await admin.from('profiles').select('user_id').eq(col, person.id).maybeSingle()
    if (existing) return { ok: false, name: fullName, error: 'Already has a login. Use "Reset password" if they forgot it.' }
    role = item.kind; prefix = item.kind === 'teacher' ? 'T' : 'P'; link = { [col]: person.id }
  } else if (item.kind === 'staff') {
    role = String(item.role ?? ''); fullName = String(item.full_name ?? '').trim(); prefix = 'S'
    if (!fullName) return { ok: false, name: '', error: 'Enter the person\'s name.' }
    if (!mayCreateStaffRole(callerRole, role)) return { ok: false, name: fullName, error: 'You are not allowed to create this kind of login. Ask the proprietor.' }
  } else {
    return { ok: false, name: '', error: 'Unknown kind of login.' }
  }

  const { data: loginId, error: idError } = await admin.rpc('next_login_id', { p_school: schoolId, p_prefix: prefix })
  if (idError || !loginId) return { ok: false, name: fullName, error: 'Could not allocate a login ID.' }
  const password = generatePassword()

  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email: loginEmail(schoolCode, loginId), password, email_confirm: true,
    user_metadata: { full_name: fullName, login_id: loginId },
  })
  if (userError || !created?.user) return { ok: false, name: fullName, error: 'Could not create the account: ' + (userError?.message ?? 'unknown error') }

  const { error: profileError } = await admin.from('profiles').insert({
    user_id: created.user.id, school_id: schoolId, role, full_name: fullName, login_id: loginId,
    must_change_password: force, ...link,
  })
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id) // never leave an account without a profile
    return { ok: false, name: fullName, error: 'Could not save the login: ' + profileError.message }
  }
  return { ok: true, name: fullName, role, login_id: loginId, password, user_id: created.user.id }
}

Deno.serve(handler)
