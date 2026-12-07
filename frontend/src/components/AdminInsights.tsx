import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '@/lib/api';
import Button from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';

interface Summary {
  runs: number; success: number; failed: number; running: number; creditsCharged: number;
  estimatedCredits: number; providerCostUsd: number | null; costCoverage: number;
  inputTokens: number | null; outputTokens: number | null; tokenCoverage: number;
  avgDurationMs: number | null; compressed: number;
}
interface Group extends Summary { key: string; name?: string; email?: string }
interface Analytics { totals: Summary; daily: Group[]; byStack: Group[]; byUser: Group[]; from: string; to: string }
const number = (value: number | null | undefined) => value == null ? 'Unavailable' : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
const field = 'rounded-lg border border-border bg-background px-3 py-2 text-sm';

export function AdminAnalytics() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setData(null);
    api.get(`/admin/analytics?days=${days}`).then((res) => { if (active) setData(res.data); })
      .catch(() => { if (active) setError('Could not load analytics. Please retry.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [days, revision]);
  const totals = data?.totals;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-3">
      <label className="text-sm">Period <select className={field} value={days} onChange={(e) => setDays(Number(e.target.value))}>
        <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
      </select></label>
      <Button variant="outline" disabled={loading} onClick={() => setRevision((value) => value + 1)}>Refresh</Button>
      <span className="text-xs text-muted-foreground">Daily boundaries use UTC. Includes today.</span>
    </div>
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {loading && <p role="status">Loading analytics...</p>}
    {data && totals && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Runs', number(totals.runs), `${totals.success} successful · ${totals.failed} failed · ${totals.running} running`],
          ['Credits charged', number(totals.creditsCharged), 'Recorded charges on successful runs'],
          ['Provider cost (USD)', totals.providerCostUsd == null ? 'Unavailable' : `$${number(totals.providerCostUsd)}`, `Reported for ${totals.costCoverage} of ${totals.runs} runs`],
          ['Average duration', totals.avgDurationMs == null ? 'Unavailable' : `${Math.round(totals.avgDurationMs / 1000)}s`, `${totals.compressed} prompts compressed`],
        ].map(([label, value, detail]) => <Card key={label}><CardContent className="pt-5"><p className="text-sm text-muted-foreground">{label}</p><p className="my-2 text-2xl font-semibold">{value}</p><p className="text-xs text-muted-foreground">{detail}</p></CardContent></Card>)}
      </div>
      <p className="text-sm text-muted-foreground">Input tokens: {number(totals.inputTokens)} · Output tokens: {number(totals.outputTokens)} · Token reporting: {totals.tokenCoverage}/{totals.runs} runs. Credits are internal units, not dollar costs. Missing provider costs and tokens are excluded; totals may be partial. Existing generation records do not include provider billing or token data.</p>
      <Card><CardHeader><CardTitle>Daily usage</CardTitle></CardHeader><CardContent>
        <div className="max-h-80 space-y-2 overflow-auto" aria-label="Daily generation counts and credit charges">
          {data.daily.map((row) => <div key={row.key} className="grid grid-cols-[6rem_1fr_7rem] items-center gap-3 text-xs">
            <span>{row.key}</span><div className="rounded bg-secondary"><div className="h-3 rounded bg-emerald-500" style={{ width: `${row.runs / Math.max(1, ...data.daily.map((day) => day.runs)) * 100}%` }} /></div>
            <span>{row.runs} runs · {number(row.creditsCharged)} cr</span>
          </div>)}
        </div>
      </CardContent></Card>
      <UsageTable title="Usage by stack" rows={data.byStack} />
      <UsageTable title="Top users by credits charged (up to 50)" rows={data.byUser} users />
      {!totals.runs && <p className="text-sm text-muted-foreground">No generation records in this period.</p>}
    </>}
  </div>;
}

function UsageTable({ title, rows, users = false }: { title: string; rows: Group[]; users?: boolean }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent className="overflow-x-auto">
    <table className="w-full text-left text-sm"><thead><tr className="border-b border-border text-muted-foreground">
      {['Name', 'Runs', 'Success', 'Failed', 'Credits charged', 'Reported USD'].map((label) => <th className="p-3" key={label}>{label}</th>)}
    </tr></thead><tbody>{rows.map((row) => <tr key={row.key} className="border-b border-border/40">
      <td className="p-3">{users ? <><p>{row.name}</p><p className="text-xs text-muted-foreground">{row.email}</p></> : row.key}</td>
      <td className="p-3">{row.runs}</td><td className="p-3">{row.success}</td><td className="p-3">{row.failed}</td>
      <td className="p-3">{number(row.creditsCharged)}</td><td className="p-3">{row.providerCostUsd == null ? 'Unavailable' : `$${number(row.providerCostUsd)}`}</td>
    </tr>)}</tbody></table>
    {!rows.length && <p className="py-4 text-sm text-muted-foreground">No usage in this period.</p>}
  </CardContent></Card>;
}

interface Activity {
  id: string; actorName: string; actorEmail: string; action: string;
  targetType: string; targetName?: string; status: string; responseStatus?: number;
  createdAt: string; details?: Record<string, string | number | boolean>;
}
const actionLabel = (action: string) => {
  if (action.includes('/credits')) return 'Adjust credits';
  if (action.startsWith('DELETE') && action.includes('users/')) return 'Delete user';
  if (action.includes('/publish')) return 'Publish template';
  if (action.includes('/archive')) return 'Archive template';
  if (action.includes('/from-website/')) return 'Create template';
  if (action.startsWith('DELETE')) return 'Delete template';
  return 'Update template';
};
export function AdminActivityLog({ query }: { query: string }) {
  const [rows, setRows] = useState<Activity[]>([]);
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    api.get('/admin/activity').then((res) => { if (active) setRows(res.data); })
      .catch(() => { if (active) setError('Could not load activity. Please retry.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);
  const filtered = rows.filter((row) => (status === 'all' || row.status === status) &&
    [row.actorName, row.actorEmail, row.targetName, actionLabel(row.action), JSON.stringify(row.details)].join(' ').toLowerCase().includes(query.toLowerCase()));
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3"><label className="text-sm">Result <select className={field} value={status} onChange={(e) => setStatus(e.target.value)}>
      <option value="all">All</option><option value="success">Success</option><option value="failed">Failed</option><option value="pending">Pending</option>
    </select></label><Button variant="outline" disabled={loading} onClick={() => setRevision((value) => value + 1)}>Refresh</Button></div>
    <p className="text-xs text-muted-foreground">Latest 500 admin actions. Logging starts with this update. Pending means completion has not been confirmed. <Link className="text-emerald-400 underline" to="/admin?tab=ledger">View credit balances in the ledger.</Link></p>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    {loading && <p role="status">Loading activity...</p>}
    <Card><CardContent className="overflow-x-auto"><table className="w-full min-w-[750px] text-left text-sm"><thead><tr className="border-b border-border text-muted-foreground">
      {['Time', 'Admin', 'Action', 'Target', 'Result', 'Details'].map((label) => <th className="p-3" key={label}>{label}</th>)}
    </tr></thead><tbody>{filtered.map((row) => <tr key={row.id} className="border-b border-border/40 align-top">
      <td className="p-3">{new Date(row.createdAt).toLocaleString()}</td><td className="p-3"><p>{row.actorName}</p><p className="text-xs text-muted-foreground">{row.actorEmail}</p></td>
      <td className="p-3">{actionLabel(row.action)}</td><td className="p-3">{row.targetName || row.targetType}</td>
      <td className="p-3">{row.status}{row.responseStatus ? ` (${row.responseStatus})` : ''}</td>
      <td className="max-w-sm break-words p-3">{Object.entries(row.details || {}).map(([key, value]) => <p key={key}><span className="text-muted-foreground">{key}: </span>{String(value)}</p>)}</td>
    </tr>)}</tbody></table>{!loading && !error && !filtered.length && <p className="py-6 text-center text-muted-foreground">No matching admin activity.</p>}</CardContent></Card>
  </div>;
}
