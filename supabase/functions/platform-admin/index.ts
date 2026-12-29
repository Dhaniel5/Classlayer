// CLASSLAYER — platform-admin (Supabase Edge Function)
//
// For the PLATFORM OWNER only (listed in the platform_admins table). Creates schools, creates each
// school's proprietor (the only person who needs a real email address), suspends schools, and resets
// a proprietor's password. It never reads any school's students, results or fees.
//
// No secrets to add: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export function generatePassword(length = 10): string {
  const out: string[] = []
  const limit = 256 - (256 % ALPHABET.length)
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out.push(ALPHABET[b % ALPHABET.length])
    }
  }
  return out.join('')
}

function cors(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(), 'Content-Type': 'application/json' } })

export async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors() })
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)

  const caller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: me, error: meError } = await caller.rpc('get_my_profile')
  if (meError || !me || !me.user_id) return reply({ error: 'You must be signed in.' }, 401)
  if (!me.is_platform_admin) return reply({ error: 'Only the platform owner can do this.' }, 403)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return reply({ error: 'Invalid request.' }, 400) }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

  if (body.action === 'list_schools') {
    const { data: schools, error } = await admin.from('schools').select('id, code, name, is_active, created_at').order('created_at')
    if (error) return reply({ error: error.message }, 500)
    const { data: owners } = await admin.from('profiles').select('school_id, user_id, full_name').eq('role', 'proprietor')
    const out = []
    for (const s of schools ?? []) {
      const owner = (owners ?? []).find((o: { school_id: string }) => o.school_id === s.id)
      let email: string | null = null
      if (owner) email = (await admin.auth.admin.getUserById(owner.user_id)).data.user?.email ?? null
      out.push({ ...s, proprietor: owner ? { name: owner.full_name, email } : null })
    }
    return reply({ schools: out })
  }

  if (body.action === 'create_school') {
    const name = String(body.name ?? '').trim()
    const code = String(body.code ?? '').trim().toUpperCase()
    const ownerName = String(body.proprietor_name ?? '').trim()
    const ownerEmail = String(body.proprietor_email ?? '').trim().toLowerCase()
    if (name.length < 2 || name.length > 80) return reply({ error: 'Enter the school name.' }, 400)
    if (!/^[A-Z0-9]{2,8}$/.test(code)) return reply({ error: 'The school code must be 2–8 letters or numbers, e.g. BHA.' }, 400)
    if (!ownerName) return reply({ error: 'Enter the proprietor\'s name.' }, 400)
    if (!/^\S+@\S+\.\S+$/.test(ownerEmail)) return reply({ error: 'Enter the proprietor\'s email address.' }, 400)

    const { data: school, error: schoolError } = await admin.from('schools').insert({ code, name }).select('id, code, name').single()
    if (schoolError || !school) {
      return reply({ error: schoolError?.code === '23505' ? 'That school code is already used. Choose another.' : 'Could not create the school.' }, schoolError?.code === '23505' ? 409 : 500)
    }
    const rollback = async (userId?: string) => {
      if (userId) await admin.auth.admin.deleteUser(userId)
      await admin.from('schools').delete().eq('id', school.id) // settings cascade with it
    }
    const year = new Date().getFullYear()
    const { error: settingsError } = await admin.from('school_settings').insert({
      school_id: school.id, name, current_session: `${year}/${year + 1}`, current_term: 'First Term',
    })
    if (settingsError) { await rollback(); return reply({ error: 'Could not set up the school: ' + settingsError.message }, 500) }

    const password = generatePassword(10)
    const { data: created, error: userError } = await admin.auth.admin.createUser({
      email: ownerEmail, password, email_confirm: true, user_metadata: { full_name: ownerName },
    })
    if (userError || !created?.user) {
      await rollback()
      return reply({ error: /already|exists|registered/i.test(userError?.message ?? '') ? 'That email address already has an account. Use a different email for this proprietor.' : 'Could not create the proprietor: ' + (userError?.message ?? 'unknown error') }, 409)
    }
    const { error: profileError } = await admin.from('profiles').insert({
      user_id: created.user.id, school_id: school.id, role: 'proprietor', full_name: ownerName, must_change_password: true,
    })
    if (profileError) { await rollback(created.user.id); return reply({ error: 'Could not save the proprietor: ' + profileError.message }, 500) }
    return reply({ school, proprietor: { name: ownerName, email: ownerEmail }, temporary_password: password })
  }

  if (body.action === 'set_active') {
    const { error } = await admin.from('schools').update({ is_active: body.active === true }).eq('id', String(body.school_id ?? ''))
    if (error) return reply({ error: error.message }, 500)
    return reply({ ok: true })
  }

  if (body.action === 'reset_proprietor_password') {
    const { data: owner } = await admin.from('profiles').select('user_id, full_name')
      .eq('school_id', String(body.school_id ?? '')).eq('role', 'proprietor').limit(1).maybeSingle()
    if (!owner) return reply({ error: 'This school has no proprietor.' }, 404)
    const password = generatePassword(10)
    const { error } = await admin.auth.admin.updateUserById(owner.user_id, { password })
    if (error) return reply({ error: 'Could not reset the password: ' + error.message }, 500)
    await admin.from('profiles').update({ must_change_password: true }).eq('user_id', owner.user_id)
    const email = (await admin.auth.admin.getUserById(owner.user_id)).data.user?.email ?? null
    return reply({ proprietor: { name: owner.full_name, email }, temporary_password: password })
  }

  return reply({ error: 'Unknown action.' }, 400)
}

Deno.serve(handler)
