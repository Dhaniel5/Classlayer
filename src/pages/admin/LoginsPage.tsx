import { useCallback, useEffect, useState } from 'react'
import { Loader2, AlertTriangle, RefreshCw, KeyRound, UserPlus } from 'lucide-react'
import { useStore } from '@/services/store'
import { useAuth } from '@/services/auth/AuthContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, Label, Select } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table'
import { EmptyState } from '@/components/ui/states'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { CredentialsDialog, type CredRow } from '@/components/logins/CredentialsDialog'
import { roleLabels } from '@/lib/permissions'
import {
  createLogins, listProfiles, resetLogin, setCanManageLogins, setLoginDisabled, ServiceError,
  type CreateItem, type CreateResponse, type ProfileRow,
} from '@/services/api/logins'
import type { Role } from '@/types'

const DELEGATE_CANNOT_TOUCH: Role[] = ['proprietor', 'head_of_school', 'admin']
const STAFF_ROLES: Role[] = ['head_of_school', 'head_of_academics', 'admin', 'accountant', 'proprietor']
const DELEGATE_STAFF_ROLES: Role[] = ['head_of_academics', 'accountant']

interface Person { id: string; name: string; detail: string }
interface Creds { title: string; schoolCode: string; schoolName: string; rows: CredRow[] }

export default function LoginsPage() {
  const { teachers, parents, students } = useStore()
  const { user } = useAuth()
  const { toast } = useToast()
  const [profiles, setProfiles] = useState<ProfileRow[] | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [creds, setCreds] = useState<Creds | null>(null)
  const [confirmReset, setConfirmReset] = useState<ProfileRow | null>(null)
  const isOwner = user?.role === 'proprietor'

  const reload = useCallback(async () => {
    try { setProfiles(await listProfiles()); setProblem('') }
    catch (e) { setProblem((e as Error).message); setProfiles([]) }
  }, [])
  useEffect(() => { void reload() }, [reload])

  if (!user) return null
  const canTouch = (p: ProfileRow) => p.user_id !== user.id && (isOwner || !DELEGATE_CANNOT_TOUCH.includes(p.role))

  function showCreated(res: CreateResponse, title: string) {
    setCreds({
      title, schoolCode: res.school_code, schoolName: res.school_name,
      rows: res.results.map((r) => (r.ok ? { name: r.name, role: r.role, loginId: r.login_id, password: r.password } : { name: r.name, error: r.error })),
    })
  }
  async function create(items: CreateItem[], force: boolean, title: string) {
    if (items.length === 0) return
    setBusy(true)
    try {
      showCreated(await createLogins(items, force), title)
      await reload()
    } catch (e) { toast({ title: 'Could not create logins', description: (e as Error).message, tone: 'error' }) }
    finally { setBusy(false) }
  }
  async function doReset(p: ProfileRow) {
    setBusy(true)
    try {
      const r = await resetLogin(p.user_id, true)
      setCreds({ title: `New password for ${r.name}`, schoolCode: r.school_code, schoolName: r.school_name, rows: [{ name: r.name, role: r.role, loginId: r.login_id, password: r.password }] })
      await reload()
    } catch (e) { toast({ title: 'Could not reset the password', description: (e as Error).message, tone: 'error' }) }
    finally { setBusy(false) }
  }
  async function toggle(p: ProfileRow) {
    try {
      await setLoginDisabled(p.user_id, !p.disabled)
      toast({ title: p.disabled ? 'Login enabled' : 'Login disabled', description: p.full_name, tone: 'success' })
      await reload()
    } catch (e) { toast({ title: 'Could not change this login', description: (e as Error).message, tone: 'error' }) }
  }

  const byTeacher = new Map((profiles ?? []).filter((p) => p.teacher_id).map((p) => [p.teacher_id as string, p]))
  const byParent = new Map((profiles ?? []).filter((p) => p.parent_id).map((p) => [p.parent_id as string, p]))
  const teacherPeople: Person[] = teachers.filter((t) => t.status === 'Active').map((t) => ({
    id: t.id, name: `${t.firstName} ${t.lastName}`, detail: [t.email, t.phone].filter(Boolean).join(' · '),
  }))
  const parentPeople: Person[] = parents.map((p) => ({
    id: p.id, name: `${p.firstName} ${p.lastName}`,
    detail: students.filter((s) => p.studentIds.includes(s.id)).map((s) => s.firstName).join(', ') || p.phone,
  }))
  const staff = (profiles ?? []).filter((p) => p.role !== 'teacher' && p.role !== 'parent')

  const panelProps = { loaded: profiles !== null, busy, canTouch, onReset: setConfirmReset, onToggle: toggle }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Logins</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Create sign-in details for teachers, parents and staff — no email needed. People sign in with the school code, their
          Login ID and a password you give them on a printed slip.
        </p>
      </div>

      {problem && (
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" /><p>{problem}</p>
        </div>
      )}

      <Tabs defaultValue="teachers">
        <TabsList>
          <TabsTrigger value="teachers">Teachers ({teacherPeople.length})</TabsTrigger>
          <TabsTrigger value="parents">Parents ({parentPeople.length})</TabsTrigger>
          <TabsTrigger value="staff">Staff ({staff.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="teachers">
          <PeoplePanel {...panelProps} kind="teacher" noun="teacher" people={teacherPeople} profileFor={(id) => byTeacher.get(id)} defaultForce
            onCreate={(ids, force) => create(ids.map((id) => ({ kind: 'teacher', ref_id: id })), force, 'Teacher logins')} />
        </TabsContent>
        <TabsContent value="parents">
          <PeoplePanel {...panelProps} kind="parent" noun="parent" people={parentPeople} profileFor={(id) => byParent.get(id)} defaultForce={false}
            onCreate={(ids, force) => create(ids.map((id) => ({ kind: 'parent', ref_id: id })), force, 'Parent logins')} />
        </TabsContent>
        <TabsContent value="staff">
          <StaffPanel {...panelProps} staff={staff} isOwner={isOwner} myId={user.id}
            onCreate={(name, role, force) => create([{ kind: 'staff', role, full_name: name }], force, 'Staff login')}
            onDelegate={async (p, value) => {
              try { await setCanManageLogins(p.user_id, value); toast({ title: value ? 'Can now create logins' : 'No longer creates logins', description: p.full_name, tone: 'success' }); await reload() }
              catch (e) { toast({ title: 'Could not change this', description: (e as Error).message, tone: 'error' }) }
            }} />
        </TabsContent>
      </Tabs>

      <ConfirmDialog open={!!confirmReset} onClose={() => setConfirmReset(null)}
        title={`Reset password for ${confirmReset?.full_name ?? ''}?`}
        description="Their current password stops working immediately. You'll get a new one to hand over."
        confirmLabel="Reset password" destructive={false}
        onConfirm={() => { if (confirmReset) void doReset(confirmReset) }} />
      {creds && <CredentialsDialog open onClose={() => setCreds(null)} {...creds} />}
    </div>
  )
}

function StatusBadge({ p }: { p: ProfileRow | undefined }) {
  if (!p) return <Badge tone="neutral">No login yet</Badge>
  if (p.disabled) return <Badge tone="danger">Disabled</Badge>
  return <Badge tone="success">Has login</Badge>
}

function RowActions({ p, busy, canTouch, onReset, onToggle }: {
  p: ProfileRow; busy: boolean; canTouch: (p: ProfileRow) => boolean; onReset: (p: ProfileRow) => void; onToggle: (p: ProfileRow) => void
}) {
  if (!canTouch(p)) return null
  return (
    <div className="flex justify-end gap-1.5">
      {p.login_id && <Button size="sm" variant="outline" disabled={busy} onClick={() => onReset(p)}><RefreshCw className="h-3.5 w-3.5" /> Reset password</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => onToggle(p)}>{p.disabled ? 'Enable' : 'Disable'}</Button>
    </div>
  )
}

interface CommonProps {
  loaded: boolean; busy: boolean; canTouch: (p: ProfileRow) => boolean
  onReset: (p: ProfileRow) => void; onToggle: (p: ProfileRow) => void
}

function PeoplePanel({ kind, noun, people, profileFor, defaultForce, onCreate, loaded, busy, canTouch, onReset, onToggle }: CommonProps & {
  kind: 'teacher' | 'parent'; noun: string; people: Person[]; profileFor: (id: string) => ProfileRow | undefined
  defaultForce: boolean; onCreate: (ids: string[], force: boolean) => void
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [force, setForce] = useState(defaultForce)
  if (people.length === 0) return <EmptyState title={`No ${noun}s yet`} description={kind === 'teacher' ? 'Add teachers first (Teachers page), then create their logins here.' : 'Parents are added when you add a student. Then create their logins here.'} />

  const without = people.filter((p) => !profileFor(p.id))
  const allSelected = without.length > 0 && without.every((p) => selected.has(p.id))
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <Button disabled={busy || selected.size === 0 || !loaded} onClick={() => { onCreate([...selected], force); setSelected(new Set()) }}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Create logins for selected ({selected.size})
        </Button>
        <Button variant="outline" disabled={busy || without.length === 0 || !loaded} onClick={() => setSelected(new Set(without.map((p) => p.id)))}>
          Select everyone without a login ({without.length})
        </Button>
        <label className="flex items-center gap-2 text-sm text-slate-600 sm:ml-auto">
          <input type="checkbox" className="rounded border-slate-300" checked={force} onChange={(e) => setForce(e.target.checked)} />
          Ask them to choose their own password on first sign-in
        </label>
      </div>
      <Table>
        <THead>
          <TR>
            <TH className="w-10"><input type="checkbox" className="rounded border-slate-300" aria-label="Select all" checked={allSelected} disabled={without.length === 0}
              onChange={(e) => setSelected(e.target.checked ? new Set(without.map((p) => p.id)) : new Set())} /></TH>
            <TH>Name</TH><TH>Login ID</TH><TH>Status</TH><TH className="text-right"> </TH>
          </TR>
        </THead>
        <TBody>
          {people.map((person) => {
            const p = profileFor(person.id)
            return (
              <TR key={person.id}>
                <TD>{!p && <input type="checkbox" className="rounded border-slate-300" aria-label={`Select ${person.name}`} checked={selected.has(person.id)} onChange={() => toggle(person.id)} />}</TD>
                <TD><span className="font-medium text-slate-900">{person.name}</span>{person.detail && <span className="block text-xs text-slate-400">{person.detail}</span>}</TD>
                <TD className="font-mono">{p?.login_id ?? (p ? 'Email' : '—')}</TD>
                <TD><StatusBadge p={p} /></TD>
                <TD>{p && <RowActions p={p} busy={busy} canTouch={canTouch} onReset={onReset} onToggle={onToggle} />}</TD>
              </TR>
            )
          })}
        </TBody>
      </Table>
      <p className="text-xs text-slate-400">
        After you create logins you'll get a printable slip for each person. Passwords are shown only once. If one is lost, use "Reset password".
      </p>
    </div>
  )
}

function StaffPanel({ staff, isOwner, myId, onCreate, onDelegate, busy, canTouch, onReset, onToggle }: CommonProps & {
  staff: ProfileRow[]; isOwner: boolean; myId: string
  onCreate: (name: string, role: Role, force: boolean) => void; onDelegate: (p: ProfileRow, value: boolean) => void
}) {
  const assignable = isOwner ? STAFF_ROLES : DELEGATE_STAFF_ROLES
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>(assignable[0])

  return (
    <div className="space-y-4">
      <Card><CardContent className="pt-5">
        <form className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:items-end" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onCreate(name.trim(), role, true); setName('') } }}>
          <div className="sm:col-span-2"><Label>Full name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mrs. A. Okoye" /></div>
          <div><Label>Role</Label>
            <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {assignable.map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}
            </Select></div>
          <Button type="submit" disabled={busy || !name.trim()}><KeyRound className="h-4 w-4" /> Create staff login</Button>
        </form>
        {!isOwner && <p className="mt-2 text-xs text-slate-400">You can create accountants and heads of academics. Only the proprietor can create other staff logins.</p>}
      </CardContent></Card>

      {staff.length === 0 ? <EmptyState title="No staff logins yet" /> : (
        <Table>
          <THead><TR><TH>Name</TH><TH>Role</TH><TH>Signs in with</TH>{isOwner && <TH>Can create logins</TH>}<TH>Status</TH><TH className="text-right"> </TH></TR></THead>
          <TBody>
            {staff.map((p) => (
              <TR key={p.user_id}>
                <TD className="font-medium text-slate-900">{p.full_name}{p.user_id === myId && <span className="ml-1 text-xs text-slate-400">(you)</span>}</TD>
                <TD>{roleLabels[p.role]}</TD>
                <TD className="font-mono">{p.login_id ?? 'Email'}</TD>
                {isOwner && (
                  <TD>
                    {p.role === 'proprietor'
                      ? <span className="text-xs text-slate-400">Always</span>
                      : <input type="checkbox" className="rounded border-slate-300" aria-label={`${p.full_name} can create logins`} checked={p.can_manage_logins} onChange={(e) => onDelegate(p, e.target.checked)} />}
                  </TD>
                )}
                <TD><StatusBadge p={p} /></TD>
                <TD><RowActions p={p} busy={busy} canTouch={canTouch} onReset={onReset} onToggle={onToggle} /></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {isOwner && <p className="text-xs text-slate-400">Tick "Can create logins" for anyone you put in charge of this (for example the head of school or school admin). They can then create and reset logins for teachers, parents, accountants and heads of academics.</p>}
    </div>
  )
}

export { ServiceError }
