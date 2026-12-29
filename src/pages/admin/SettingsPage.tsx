import { useEffect, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { useStore } from '@/services/store'
import { useAuth } from '@/services/auth/AuthContext'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Input, Label, Select } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table'
import { useToast } from '@/components/ui/toast'
import { defaultGradeBands } from '@/lib/grading'
import { roleLabels } from '@/lib/permissions'
import type { Role, School } from '@/types'

export default function SettingsPage() {
  const { school, actions } = useStore()
  const { user } = useAuth()
  const { toast } = useToast()
  const [form, setForm] = useState({
    name: school.name, address: school.address, phone: school.phone, email: school.email,
    currentSession: school.currentSession, currentTerm: school.currentTerm as School['currentTerm'],
  })
  const [busy, setBusy] = useState(false)

  async function save(label: string) {
    setBusy(true)
    try { await actions.updateSchool(form); toast({ title: 'Settings saved', description: label, tone: 'success' }) }
    catch (err) { toast({ title: 'Could not save', description: (err as Error).message, tone: 'error' }) }
    finally { setBusy(false) }
  }
  const saveBtn = (label: string) => (
    <Button onClick={() => save(label)} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save Changes</Button>
  )

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500 mt-0.5">Configure CLASSLAYER for your school</p>
      </div>
      <Tabs defaultValue="school">
        <TabsList>
          <TabsTrigger value="school">School Profile</TabsTrigger>
          <TabsTrigger value="academic">Academic</TabsTrigger>
          <TabsTrigger value="features">Features</TabsTrigger>
          <TabsTrigger value="ai">AI</TabsTrigger>
        </TabsList>

        <TabsContent value="school">
          <Card>
            <CardHeader><CardTitle>School Profile</CardTitle></CardHeader>
            <CardContent className="space-y-4 max-w-md">
              <div><Label>School code</Label>
                <p className="text-sm font-mono font-semibold text-slate-900">{user?.schoolCode ?? '—'}</p>
                <p className="text-xs text-slate-400 mt-0.5">Used when people sign in. It cannot be changed once logins have been created.</p></div>
              <div><Label>School name</Label><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
              <div><Label>Address</Label><Input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label>Phone</Label><Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></div>
                <div><Label>Email</Label><Input value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
              </div>
              <p className="text-xs text-slate-400">School logo upload isn't available yet; the CLASSLAYER logo is used throughout.</p>
              {saveBtn('School profile')}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="academic">
          <Card>
            <CardHeader><div><CardTitle>Academic Settings</CardTitle><CardDescription>Changing the term opens a fresh fee record for every active student</CardDescription></div></CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <div><Label>Academic session</Label><Input value={form.currentSession} onChange={(e) => setForm((f) => ({ ...f, currentSession: e.target.value }))} placeholder="2026/2027" /></div>
                <div><Label>Current term</Label>
                  <Select value={form.currentTerm} onChange={(e) => setForm((f) => ({ ...f, currentTerm: e.target.value as School['currentTerm'] }))}>
                    <option>First Term</option><option>Second Term</option><option>Third Term</option>
                  </Select></div>
              </div>
              <div>
                <p className="text-sm font-medium text-slate-700 mb-2">Grading scale</p>
                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-w-md">
                  {defaultGradeBands.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-4 py-2.5">
                      <Badge tone="neutral">{b.label}</Badge><span className="text-sm text-slate-600">{b.min}–{b.max}%</span><span className="text-sm text-slate-500">{b.remark}</span>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-slate-400 mt-2">Read-only for now. The scale lives in <code>src/lib/grading.ts</code> and is not tied to any country's system.</p>
              </div>
              {saveBtn('Academic settings')}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="features"><FeaturesPanel /></TabsContent>

        <TabsContent value="ai">
          <Card>
            <CardHeader><CardTitle>AI</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <p className="text-sm text-slate-600">Insights, student summaries and report comments are generated by built-in rules that read only your school's recorded data.</p>
              <Badge tone="neutral">Rule-based · no external AI provider connected</Badge>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}

function FeaturesPanel() {
  const { school, actions, schemaOutdated } = useStore()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const on = school.features.assignments

  async function toggle() {
    setBusy(true)
    try {
      await actions.setFeature('assignments', !on)
      toast({ title: on ? 'Assignments turned off' : 'Assignments turned on', tone: 'success' })
    } catch (err) {
      toast({ title: 'Could not change this setting', description: (err as Error).message, tone: 'error' })
    } finally { setBusy(false) }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Optional modules</CardTitle>
          <CardDescription>Turn on only what your school uses. A switched-off module disappears for everyone; its data is kept.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {schemaOutdated && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            The database needs its latest update before this module can be used. Run <code>002_assignments_and_features.sql</code> in
            Supabase (SQL Editor), then reload.
          </p>
        )}
        <div className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
          <div>
            <p className="text-sm font-medium text-slate-900">Assignments</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Teachers post homework with a task, subject and due date. Students do it in their notebooks. Teachers then record a
              score or done / not done, and parents can see it.
            </p>
          </div>
          <button
            role="switch" aria-checked={on} aria-label="Assignments" onClick={toggle} disabled={busy || schemaOutdated}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-teal-600' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[1.375rem]' : 'left-0.5'}`} />
          </button>
        </div>
        <p className="text-xs text-slate-400">Other optional modules will be added here as they become available.</p>
      </CardContent>
    </Card>
  )
}
