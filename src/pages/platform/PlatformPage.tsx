import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Copy, Loader2, LogOut, Plus, RefreshCw, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, Label } from '@/components/ui/input'
import { Dialog, DialogFooter } from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table'
import { EmptyState } from '@/components/ui/states'
import { useToast } from '@/components/ui/toast'
import { useAuth } from '@/services/auth/AuthContext'
import { createSchool, listSchools, resetProprietorPassword, setSchoolActive, type PlatformSchool } from '@/services/api/logins'
import { formatDate } from '@/lib/utils'
import logoIcon from '@/assets/logo-icon.png'

interface Handover { title: string; schoolName?: string; schoolCode?: string; name: string; email: string | null; password: string }

const suggestCode = (name: string) => {
  const words = name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean)
  const code = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3)
  return code.toUpperCase().slice(0, 6)
}

/** The platform owner's screen: create schools and their proprietors, suspend schools, reset a proprietor's password. */
export default function PlatformPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [schools, setSchools] = useState<PlatformSchool[] | null>(null)
  const [problem, setProblem] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [handover, setHandover] = useState<Handover | null>(null)
  const [confirmReset, setConfirmReset] = useState<PlatformSchool | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setSchools(await listSchools()); setProblem('') }
    catch (e) { setProblem((e as Error).message); setSchools([]) }
  }, [])
  useEffect(() => { void load() }, [load])

  async function toggleActive(s: PlatformSchool) {
    setBusyId(s.id)
    try { await setSchoolActive(s.id, !s.is_active); await load(); toast({ title: s.is_active ? 'School suspended' : 'School reactivated', description: s.name, tone: 'success' }) }
    catch (e) { toast({ title: 'Could not change this school', description: (e as Error).message, tone: 'error' }) }
    finally { setBusyId(null) }
  }
  async function doReset(s: PlatformSchool) {
    setBusyId(s.id)
    try {
      const r = await resetProprietorPassword(s.id)
      setHandover({ title: `New password for ${r.proprietor.name}`, schoolName: s.name, schoolCode: s.code, name: r.proprietor.name, email: r.proprietor.email, password: r.temporary_password })
    } catch (e) { toast({ title: 'Could not reset the password', description: (e as Error).message, tone: 'error' }) }
    finally { setBusyId(null) }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex h-16 items-center gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
        <img src={logoIcon} alt="" className="h-8 w-8 rounded-lg object-cover" />
        <span className="text-lg font-semibold tracking-tight text-slate-900">CLASSLAYER</span>
        <Badge tone="info">Platform owner</Badge>
        <div className="ml-auto flex items-center gap-2">
          {user && <Button variant="outline" size="sm" onClick={() => navigate('/app/dashboard')}>Open my school</Button>}
          <Button variant="ghost" size="sm" onClick={async () => { await signOut(); navigate('/login') }}><LogOut className="h-4 w-4" /> Sign out</Button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Schools</h1>
            <p className="mt-0.5 text-sm text-slate-500">Each school has its own proprietor, who then creates every other login. You never see a school's students, results or fees.</p>
          </div>
          <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New school</Button>
        </div>

        {problem && <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{problem}</p>}
        {schools === null ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : schools.length === 0 ? (
          <EmptyState icon={<Building2 className="h-5 w-5" />} title="No schools yet" description="Create the first school and its proprietor." action={<Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New school</Button>} />
        ) : (
          <Table>
            <THead><TR><TH>School</TH><TH>Code</TH><TH>Proprietor</TH><TH>Created</TH><TH>Status</TH><TH className="text-right"> </TH></TR></THead>
            <TBody>
              {schools.map((s) => (
                <TR key={s.id}>
                  <TD className="font-medium text-slate-900">{s.name}</TD>
                  <TD className="font-mono font-semibold">{s.code}</TD>
                  <TD>{s.proprietor ? <>{s.proprietor.name}<span className="block text-xs text-slate-400">{s.proprietor.email}</span></> : <span className="text-slate-400">—</span>}</TD>
                  <TD>{formatDate(s.created_at)}</TD>
                  <TD><Badge tone={s.is_active ? 'success' : 'danger'}>{s.is_active ? 'Active' : 'Suspended'}</Badge></TD>
                  <TD>
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" disabled={busyId === s.id || !s.proprietor} onClick={() => setConfirmReset(s)}><RefreshCw className="h-3.5 w-3.5" /> Reset proprietor password</Button>
                      <Button size="sm" variant="ghost" disabled={busyId === s.id} onClick={() => toggleActive(s)}>{s.is_active ? 'Suspend' : 'Reactivate'}</Button>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </main>

      <NewSchoolDialog open={newOpen} onClose={() => setNewOpen(false)}
        onCreated={(h) => { setNewOpen(false); setHandover(h); void load() }} />
      <ConfirmDialog open={!!confirmReset} onClose={() => setConfirmReset(null)}
        title={`Reset the proprietor's password for ${confirmReset?.name ?? ''}?`}
        description="Their current password stops working. You'll get a temporary one to give them, and they will choose their own when they sign in."
        confirmLabel="Reset password" destructive={false}
        onConfirm={() => { if (confirmReset) void doReset(confirmReset) }} />
      {handover && <HandoverDialog h={handover} onClose={() => setHandover(null)} />}
    </div>
  )
}

function NewSchoolDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (h: Handover) => void }) {
  const [form, setForm] = useState({ name: '', code: '', codeTouched: false, ownerName: '', ownerEmail: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(''); setBusy(true)
    try {
      const r = await createSchool({ name: form.name, code: form.code, proprietor_name: form.ownerName, proprietor_email: form.ownerEmail })
      onCreated({ title: 'School created', schoolName: r.school.name, schoolCode: r.school.code, name: r.proprietor.name, email: r.proprietor.email, password: r.temporary_password })
      setForm({ name: '', code: '', codeTouched: false, ownerName: '', ownerEmail: '' })
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onClose={onClose} title="New school" description="Creates the school and its proprietor's account.">
      <form onSubmit={submit} className="space-y-4">
        <div><Label>School name</Label>
          <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value, code: f.codeTouched ? f.code : suggestCode(e.target.value) }))} required /></div>
        <div><Label>School code</Label>
          <Input value={form.code} className="font-mono uppercase" maxLength={8} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), codeTouched: true }))} required />
          <p className="mt-1 text-xs text-slate-400">2–8 letters or numbers. Everyone types this when they sign in, and it can't be changed once logins exist.</p></div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><Label>Proprietor's name</Label><Input value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} required /></div>
          <div><Label>Proprietor's email</Label><Input type="email" value={form.ownerEmail} onChange={(e) => setForm((f) => ({ ...f, ownerEmail: e.target.value }))} required /></div>
        </div>
        <p className="text-xs text-slate-400">The proprietor is the only person who signs in with an email address. No email is sent: you'll get a temporary password to hand over.</p>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Create school</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

function HandoverDialog({ h, onClose }: { h: Handover; onClose: () => void }) {
  const { toast } = useToast()
  const text = `${h.schoolName ? h.schoolName + '\n' : ''}Sign in at ${window.location.origin} → "Email login"\nEmail: ${h.email}\nTemporary password: ${h.password}`
  return (
    <Dialog open onClose={onClose} title={h.title} description={h.schoolName ? `${h.schoolName} · School code ${h.schoolCode}` : undefined}>
      <div className="space-y-4">
        <div className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
          <p><b>Give this to {h.name} now.</b> It is shown only once. They sign in on the <b>Email login</b> tab and will be asked to choose their own password straight away.</p>
        </div>
        <dl className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Email</dt><dd className="font-mono font-semibold">{h.email}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Temporary password</dt><dd className="font-mono font-semibold">{h.password}</dd></div>
        </dl>
        <DialogFooter>
          <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(text); toast({ title: 'Copied', tone: 'success' }) } catch { toast({ title: 'Could not copy', tone: 'error' }) } }}><Copy className="h-4 w-4" /> Copy</Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}
