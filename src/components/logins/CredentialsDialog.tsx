import { createPortal } from 'react-dom'
import { Copy, Download, Printer, ShieldAlert } from 'lucide-react'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { roleLabels } from '@/lib/permissions'
import type { Role } from '@/types'

export interface CredRow { name: string; role?: string; loginId?: string; password?: string; error?: string }

const roleName = (r?: string) => (r ? roleLabels[r as Role] ?? r : '')

function printSlips() {
  document.body.classList.add('printing-slips')
  const done = () => { document.body.classList.remove('printing-slips'); window.removeEventListener('afterprint', done) }
  window.addEventListener('afterprint', done)
  window.print()
}

function downloadCsv(schoolCode: string, rows: CredRow[]) {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
  const lines = [['Name', 'Role', 'School code', 'Login ID', 'Password'].map(esc).join(',')]
  rows.filter((r) => r.password).forEach((r) => lines.push([r.name, roleName(r.role), schoolCode, r.loginId ?? '', r.password ?? ''].map(esc).join(',')))
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a'); a.href = url; a.download = `logins-${schoolCode}.csv`; a.click()
  URL.revokeObjectURL(url)
}

/** Shows freshly created / reset logins ONCE, with printable slips. Passwords cannot be shown again later. */
export function CredentialsDialog({ open, onClose, title, schoolCode, schoolName, rows }: {
  open: boolean; onClose: () => void; title: string; schoolCode: string; schoolName: string; rows: CredRow[]
}) {
  const { toast } = useToast()
  if (!open) return null
  const good = rows.filter((r) => r.password)
  const bad = rows.filter((r) => r.error)

  async function copyAll() {
    const text = good.map((r) => `${r.name}\tSchool code ${schoolCode}\tLogin ID ${r.loginId}\tPassword ${r.password}`).join('\n')
    try { await navigator.clipboard.writeText(text); toast({ title: 'Copied', tone: 'success' }) }
    catch { toast({ title: 'Could not copy', description: 'Use Print or Download instead.', tone: 'error' }) }
  }

  return (
    <>
      <Dialog open={open} onClose={onClose} title={title} description={`${schoolName} · School code ${schoolCode}`} className="max-w-2xl">
        <div className="space-y-4">
          <div className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
            <p><b>Save these now.</b> Passwords are shown only once and cannot be looked up later — if one is lost, use "Reset password" to make a new one.</p>
          </div>
          {good.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-3 py-2 text-left">Name</th><th className="px-3 py-2 text-left">Login ID</th><th className="px-3 py-2 text-left">Password</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {good.map((r, i) => (
                    <tr key={i}><td className="px-3 py-2 text-slate-800">{r.name}<span className="block text-xs text-slate-400">{roleName(r.role)}</span></td>
                      <td className="px-3 py-2 font-mono font-semibold">{r.loginId}</td><td className="px-3 py-2 font-mono font-semibold">{r.password}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {bad.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <p className="font-medium">{bad.length} could not be created:</p>
              <ul className="mt-1 list-disc pl-5">{bad.map((r, i) => <li key={i}>{r.name || 'Unnamed'} — {r.error}</li>)}</ul>
            </div>
          )}
          {good.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={printSlips}><Printer className="h-4 w-4" /> Print login slips</Button>
              <Button variant="outline" onClick={() => downloadCsv(schoolCode, rows)}><Download className="h-4 w-4" /> Download CSV</Button>
              <Button variant="outline" onClick={copyAll}><Copy className="h-4 w-4" /> Copy</Button>
            </div>
          )}
        </div>
      </Dialog>
      {createPortal(
        <div id="print-root">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', padding: '8mm', fontFamily: 'system-ui, sans-serif' }}>
            {good.map((r, i) => (
              <div key={i} style={{ border: '1.5px dashed #64748b', borderRadius: '8px', padding: '12px', breakInside: 'avoid', fontSize: '12px', lineHeight: 1.5 }}>
                <div style={{ fontWeight: 700, fontSize: '14px' }}>{schoolName}</div>
                <div style={{ color: '#475569', marginBottom: '6px' }}>{r.name}{r.role ? ` · ${roleName(r.role)}` : ''}</div>
                <div>School code: <b style={{ fontFamily: 'monospace', fontSize: '15px' }}>{schoolCode}</b></div>
                <div>Login ID: <b style={{ fontFamily: 'monospace', fontSize: '15px' }}>{r.loginId}</b></div>
                <div>Password: <b style={{ fontFamily: 'monospace', fontSize: '15px' }}>{r.password}</b></div>
                <div style={{ color: '#64748b', marginTop: '6px' }}>Sign in at {window.location.origin} — keep this slip private.</div>
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
