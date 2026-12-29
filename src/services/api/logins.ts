import { supabase, friendlyError } from '@/lib/supabase'
import type { Role } from '@/types'

/** `setup` = the server function hasn't been deployed (yet). */
export class ServiceError extends Error {
  setup: boolean
  constructor(message: string, setup: boolean) { super(message); this.setup = setup }
}

async function callFn<T>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> })
  if (error) {
    const ctx = (error as { context?: Response }).context
    let message = 'The service could not be reached.'
    let setup = true // no HTTP response at all = not deployed / offline
    if (ctx && typeof ctx.json === 'function') {
      setup = false
      try {
        const j = await ctx.json()
        message = j?.error ?? j?.message ?? message
        setup = ctx.status === 404 && (j?.code === 'NOT_FOUND' || /function was not found/i.test(j?.message ?? ''))
      } catch { /* keep default */ }
    }
    throw new ServiceError(setup ? `The "${name}" service isn't set up yet — see the README ("Deploy the two functions").` : message, setup)
  }
  return data as T
}

// ---------------------------------------------------------------- school logins
export interface ProfileRow {
  user_id: string; role: Role; full_name: string; login_id: string | null
  teacher_id: string | null; parent_id: string | null
  can_manage_logins: boolean; must_change_password: boolean; disabled: boolean; created_at: string
}

/** The school's logins. The database only returns these to the proprietor and people allowed to manage logins. */
export async function listProfiles(): Promise<ProfileRow[]> {
  const { data, error } = await supabase.from('profiles')
    .select('user_id, role, full_name, login_id, teacher_id, parent_id, can_manage_logins, must_change_password, disabled, created_at')
    .order('created_at')
  if (error) throw new Error(friendlyError(error))
  return (data ?? []) as ProfileRow[]
}

export type CreateItem =
  | { kind: 'teacher' | 'parent'; ref_id: string }
  | { kind: 'staff'; role: Role; full_name: string }
export interface CreatedLogin {
  index: number; ok: boolean; name: string; role?: string; login_id?: string; password?: string; user_id?: string; error?: string
}
export interface CreateResponse { school_code: string; school_name: string; results: CreatedLogin[] }

/** Creates logins in batches of 100 (the server's limit) and joins the results. */
export async function createLogins(items: CreateItem[], forceChange: boolean): Promise<CreateResponse> {
  const results: CreatedLogin[] = []
  let schoolCode = ''
  let schoolName = ''
  for (let i = 0; i < items.length; i += 100) {
    const r = await callFn<CreateResponse>('manage-logins', { action: 'create', items: items.slice(i, i + 100), force_change: forceChange })
    schoolCode = r.school_code
    schoolName = r.school_name
    results.push(...r.results.map((x) => ({ ...x, index: x.index + i })))
  }
  if (results.length === 0) throw new ServiceError('Nothing to create.', false)
  return { school_code: schoolCode, school_name: schoolName, results }
}

export interface ResetResponse { school_code: string; school_name: string; name: string; role: string; login_id: string; password: string }
export const resetLogin = (userId: string, forceChange: boolean) =>
  callFn<ResetResponse>('manage-logins', { action: 'reset', user_id: userId, force_change: forceChange })
export const setLoginDisabled = (userId: string, disabled: boolean) =>
  callFn<{ ok: true }>('manage-logins', { action: 'set_disabled', user_id: userId, disabled })

/** Only the proprietor can do this (the database enforces it). */
export async function setCanManageLogins(userId: string, value: boolean): Promise<void> {
  const { data, error } = await supabase.from('profiles').update({ can_manage_logins: value }).eq('user_id', userId).select('user_id')
  if (error) throw new Error(friendlyError(error))
  if (!data || data.length === 0) throw new Error("You don't have permission to change this.")
}

// ---------------------------------------------------------------- platform owner
export interface PlatformSchool {
  id: string; code: string; name: string; is_active: boolean; created_at: string
  proprietor: { name: string; email: string | null } | null
}
export const listSchools = () => callFn<{ schools: PlatformSchool[] }>('platform-admin', { action: 'list_schools' }).then((r) => r.schools)
export const createSchool = (input: { name: string; code: string; proprietor_name: string; proprietor_email: string }) =>
  callFn<{ school: { id: string; code: string; name: string }; proprietor: { name: string; email: string }; temporary_password: string }>('platform-admin', { action: 'create_school', ...input })
export const setSchoolActive = (schoolId: string, active: boolean) =>
  callFn<{ ok: true }>('platform-admin', { action: 'set_active', school_id: schoolId, active })
export const resetProprietorPassword = (schoolId: string) =>
  callFn<{ proprietor: { name: string; email: string | null }; temporary_password: string }>('platform-admin', { action: 'reset_proprietor_password', school_id: schoolId })
