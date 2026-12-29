import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { useAuth } from '@/services/auth/AuthContext'
import { setRememberMe } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import logoFull from '@/assets/logo.png'

const SCHOOL_CODE_KEY = 'cl_school_code'

export default function LoginPage() {
  const { user, status, signIn, signInWithCode, resetPassword } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState<'code' | 'email'>('code')
  const [schoolCode, setSchoolCode] = useState(() => localStorage.getItem(SCHOOL_CODE_KEY) ?? '')
  const [loginId, setLoginId] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  if (status === 'ready' && user) return <Navigate to={user.role === 'parent' ? '/parent/home' : '/app/dashboard'} replace />
  if (status === 'platform') return <Navigate to="/platform" replace />
  if (status === 'no_role') return <Navigate to="/app/dashboard" replace />

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(''); setInfo(''); setBusy(true)
    try {
      setRememberMe(remember)
      if (mode === 'code') {
        await signInWithCode(schoolCode, loginId, password)
        localStorage.setItem(SCHOOL_CODE_KEY, schoolCode.trim().toUpperCase())
      } else {
        await signIn(email, password)
      }
      navigate('/')
    } catch (err) {
      setError((err as Error).message)
    } finally { setBusy(false) }
  }

  async function handleForgot() {
    setError(''); setInfo('')
    if (!email.trim()) { setError('Enter your email above first, then click "Forgot password?".'); return }
    try {
      await resetPassword(email)
      setInfo('If that email has an account, a password reset link is on its way.')
    } catch (err) { setError((err as Error).message) }
  }

  const tab = (m: 'code' | 'email', label: string) => (
    <button type="button" onClick={() => { setMode(m); setError(''); setInfo('') }}
      className={cn('flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors', mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
      {label}
    </button>
  )

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center mb-8">
          <img src={logoFull} alt="CLASSLAYER — Smarter Schools. Brighter Futures." className="h-28 w-auto" />
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm p-6 sm:p-7">
          <h1 className="text-lg font-semibold text-slate-900">Welcome back</h1>
          <div className="mt-4 mb-5 flex gap-1 rounded-xl bg-slate-100 p-1">
            {tab('code', 'School login')}
            {tab('email', 'Email login')}
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'code' ? (
              <>
                <p className="text-sm text-slate-500 -mt-1">For teachers, parents and school staff. Your school gave you a login slip.</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="school">School code</Label>
                    <Input id="school" autoCapitalize="characters" autoComplete="off" placeholder="e.g. BHA" value={schoolCode} onChange={(e) => setSchoolCode(e.target.value.toUpperCase())} required />
                  </div>
                  <div>
                    <Label htmlFor="loginid">Login ID</Label>
                    <Input id="loginid" autoCapitalize="characters" autoComplete="username" placeholder="e.g. T0004" value={loginId} onChange={(e) => setLoginId(e.target.value.toUpperCase())} required />
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-500 -mt-1">For proprietors and the platform owner.</p>
                <div>
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
              </>
            )}
            <div>
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" autoComplete="current-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            <div className="flex items-center justify-between text-sm">
              <label className="flex items-center gap-2 text-slate-600">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="rounded border-slate-300" />
                Remember me
              </label>
              {mode === 'email' && <button type="button" onClick={handleForgot} className="text-teal-700 hover:underline">Forgot password?</button>}
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            {info && <p className="text-sm text-emerald-700">{info}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Log in
            </Button>
            {mode === 'code' && <p className="text-xs text-slate-400 text-center">Forgot your password? Ask your school's office to reset it for you.</p>}
          </form>
        </div>
      </div>
    </div>
  )
}
