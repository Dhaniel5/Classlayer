import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Role, User } from '@/types'
import { supabase, isSupabaseConfigured, friendlyError } from '@/lib/supabase'
import { toLoginEmail } from '@/lib/loginEmail'

/** platform = the platform owner, who has no school of their own to open */
type Status = 'loading' | 'signed_out' | 'no_role' | 'platform' | 'ready'

interface AuthContextValue {
  user: User | null
  status: Status
  sessionEmail: string | null
  isPlatformAdmin: boolean
  signIn: (email: string, password: string) => Promise<void>
  signInWithCode: (schoolCode: string, loginId: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  resetPassword: (email: string) => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)
const palette = ['#2563EB', '#0EA5A0', '#7C3AED', '#DB2777', '#EA580C', '#059669']
const BAD_LOGIN = 'Check your details and try again.'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState<Status>(isSupabaseConfigured ? 'loading' : 'signed_out')
  const [sessionEmail, setSessionEmail] = useState<string | null>(null)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)

  const loadProfile = useCallback(async (session: Session | null) => {
    if (!session) {
      setUser(null); setSessionEmail(null); setIsPlatformAdmin(false); setStatus('signed_out'); return
    }
    setSessionEmail(session.user.email ?? null)
    const { data, error } = await supabase.rpc('get_my_profile')
    const platform = !!data?.is_platform_admin
    setIsPlatformAdmin(platform)
    if (error || !data || !data.role) {
      setUser(null); setStatus(platform ? 'platform' : 'no_role'); return
    }
    setUser({
      id: session.user.id,
      name: data.full_name || session.user.email || 'User',
      email: session.user.email ?? '',
      role: data.role as Role,
      linkedId: data.linked_id ?? undefined,
      avatarColor: palette[session.user.id.charCodeAt(0) % palette.length],
      schoolId: data.school_id ?? undefined,
      schoolName: data.school_name ?? undefined,
      schoolCode: data.school_code ?? undefined,
      loginId: data.login_id ?? null,
      canManageLogins: !!data.can_manage_logins,
      mustChangePassword: !!data.must_change_password,
      isPlatformAdmin: platform,
    })
    setStatus('ready')
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) return
    supabase.auth.getSession().then(({ data }) => loadProfile(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      // Do not call Supabase inside this callback directly (can deadlock) — defer.
      setTimeout(() => { void loadProfile(session) }, 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  const signInWithEmail = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    if (error) throw new Error(error.message === 'Invalid login credentials' ? BAD_LOGIN : friendlyError(error))
  }
  const signIn = signInWithEmail
  const signInWithCode = (schoolCode: string, loginId: string, password: string) =>
    signInWithEmail(toLoginEmail(schoolCode, loginId), password)

  const signOut = async () => {
    await supabase.auth.signOut()
    setUser(null); setIsPlatformAdmin(false); setStatus('signed_out')
  }
  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: window.location.origin + '/set-password',
    })
    if (error) throw new Error(friendlyError(error))
  }
  const refreshProfile = async () => {
    const { data } = await supabase.auth.getSession()
    await loadProfile(data.session)
  }

  return (
    <AuthContext.Provider value={{ user, status, sessionEmail, isPlatformAdmin, signIn, signInWithCode, signOut, resetPassword, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
