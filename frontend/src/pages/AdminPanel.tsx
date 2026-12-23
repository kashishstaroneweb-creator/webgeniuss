import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Coins,
  Eye,
  Image,
  LayoutTemplate,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Timer,
  UserCog,
  Users,
  Wand2,
  XCircle,
} from 'lucide-react';
import api from '@/lib/api';
import { toast } from 'sonner';
import Button from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import WebsitePreview from '@/components/WebsitePreview';
import { GeneratingLoader } from '@/components/GeneratingLoader';

type AdminTab = 'overview' | 'users' | 'generations' | 'ledger' | 'templates';

interface AdminDashboard {
  totals: {
    users: number;
    activeUsers: number;
    websites: number;
    generations: number;
    todayGenerations: number;
    successfulGenerations: number;
    failedGenerations: number;
    inProgressGenerations: number;
    successRate: number;
    creditsConsumed: number;
    creditsGranted: number;
    adminAdjustments: number;
    subscriptionGrants: number;
    netCredits: number;
    remainingUserCredits: number;
    imageGenerations: number;
    avgDurationMs: number;
  };
  byFramework: Record<string, number>;
  byStatus: Record<string, number>;
  byKind: Record<string, number>;
  recentGenerations: GenerationUsage[];
  topUsers: AdminUser[];
  recentLedger: CreditLedgerRow[];
}

interface AdminUser {
  id: string;
  name: string;
  email: string;
  roleName?: string;
  subscriptionPlan?: string;
  creditsBalance: number;
  creditsUsed: number;
  accountStatus?: string;
  createdAt?: string;
}

interface GenerationUsage {
  id?: string;
  userId: string;
  websiteId?: string;
  websiteName?: string;
  kind: 'generate' | 'edit';
  promptPreview?: string;
  prompt?: string;
  framework?: string;
  imageAttached: boolean;
  status: 'started' | 'success' | 'failed';
  estimatedCostCredits: number;
  actualCostCredits?: number;
  v0ChatId?: string;
  durationMs?: number;
  errorMessage?: string;
  startedAt?: string;
}

interface GenerationDetail {
  generation: GenerationUsage;
  user: AdminUser | null;
  website: GeneratedWebsite | null;
}

interface CreditLedgerRow {
  id?: string;
  userId: string;
  type: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  reason?: string;
  referenceId?: string;
  createdBy?: string;
  createdAt?: string;
}

interface V0Account {
  ok: boolean;
  statusCode?: number;
  baseUrl?: string;
  keyConfigured: boolean;
  keyPreview?: string | null;
  user?: {
    id?: string;
    email?: string;
  };
  plan?: {
    plan?: string;
    billingCycle?: {
      start?: number;
      end?: number;
    };
    balance?: {
      remaining?: number;
      total?: number;
    };
    [key: string]: unknown;
  };
  checkedAt?: string;
  error?: string;
  message?: string;
}

type WebsiteFramework = 'next' | 'react' | 'html';

interface PreviewableWebsite {
  id: string;
  websiteName?: string;
  name?: string;
  framework?: WebsiteFramework;
  prompt?: string;
  htmlCode?: string;
  cssCode?: string;
  jsCode?: string;
  components?: Array<{ name: string; type: string; path: string; code: string; language: string }>;
  viteConfig?: {
    packageJson?: string;
    viteConfig?: string;
    indexHtml?: string;
    mainJs?: string;
    mainJsx?: string;
    styleCss?: string;
  };
  v0DemoUrl?: string;
  reactArtifactUrl?: string;
  reactBuildStatus?: 'queued' | 'building' | 'ready' | 'failed';
  createdAt?: string;
}

interface GeneratedWebsite extends PreviewableWebsite {
  websiteName: string;
}

interface WebsiteTemplate extends PreviewableWebsite {
  slug?: string;
  description?: string;
  category?: string;
  tags?: string[];
  thumbnailUrl?: string;
  status?: 'draft' | 'published' | 'archived';
  isFeatured?: boolean;
  isPremium?: boolean;
  sortOrder?: number;
  sourceWebsiteId?: string;
}

function StatCard({
  label,
  value,
  detail,
  icon: Icon,
  to,
}: {
  label: string;
  value: string | number;
  detail?: string;
  icon: React.ElementType;
  to: string;
}) {
  return (
    <Link to={to} aria-label={`View ${label}`} className="block rounded-2xl transition hover:ring-1 hover:ring-emerald-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
    <Card className="h-full rounded-2xl py-5">
      <CardContent className="flex items-center justify-between gap-4 px-5">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="mt-2 text-2xl font-semibold text-foreground">{value}</p>
          {detail ? <p className="mt-1 truncate text-xs text-muted-foreground">{detail}</p> : null}
        </div>
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
          <Icon className="h-5 w-5" />
        </div>
      </CardContent>
    </Card>
    </Link>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        status === 'success' && 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
        status === 'failed' && 'border-red-400/25 bg-red-400/10 text-red-300',
        status === 'started' && 'border-amber-400/25 bg-amber-400/10 text-amber-200',
        status === 'active' && 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
        status === 'suspended' && 'border-red-400/25 bg-red-400/10 text-red-300',
      )}
    >
      {status}
    </span>
  );
}

const formatDuration = (ms?: number) => {
  if (!ms) return '-';
  if (ms < 1000) return `${ms}ms`;
  return `${Math.round(ms / 1000)}s`;
};

const formatDate = (value?: string) => {
  if (!value) return '-';
  return new Date(value).toLocaleString();
};

const formatUnixDate = (value?: number) => {
  if (!value) return '-';
  const ms = value < 1000000000000 ? value * 1000 : value;
  return new Date(ms).toLocaleDateString();
};

const formatNumber = (value?: number) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return '-';
  return value.toLocaleString();
};

const adminTabCopy: Record<AdminTab, { title: string; description: string }> = {
  overview: {
    title: 'Admin Overview',
    description: 'Monitor users, generations, credits, and v0-linked operational health.',
  },
  users: {
    title: 'User Management',
    description: 'Review accounts, internal credit balances, roles, and account status.',
  },
  generations: {
    title: 'Generation Logsss',
    description: 'Inspect generation and edit runs, costs, status, timing, and v0 chat references.',
  },
  ledger: {
    title: 'Credit Ledger',
    description: 'Audit internal credit grants, deductions, adjustments, and resulting balances.',
  },
  templates: {
    title: 'Template Library',
    description: 'Create, refine, publish, and archive reusable website templates.',
  },
};

export default function AdminPanel() {
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: AdminTab =
    requestedTab === 'users' ||
    requestedTab === 'generations' ||
    requestedTab === 'ledger' ||
    requestedTab === 'templates'
      ? requestedTab
      : 'overview';
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [generations, setGenerations] = useState<GenerationUsage[]>([]);
  const [ledger, setLedger] = useState<CreditLedgerRow[]>([]);
  const [templates, setTemplates] = useState<WebsiteTemplate[]>([]);
  const [v0Account, setV0Account] = useState<V0Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  useEffect(() => { setQuery(searchParams.get('q') || ''); }, [searchParams]);
  const usersById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const renderUser = (userId: string) => {
    const user = usersById.get(userId);
    return (
      <div className="min-w-[180px]">
        <p className="font-medium text-foreground">{user?.name || 'Deleted or unavailable user'}</p>
        {user?.email && <p className="text-xs text-muted-foreground">{user.email}</p>}
      </div>
    );
  };
  const [adjustingUser, setAdjustingUser] = useState<string | null>(null);
  const [creditAmount, setCreditAmount] = useState(10);
  const [creditAction, setCreditAction] = useState<'add' | 'remove'>('add');
  const [savingUserAction, setSavingUserAction] = useState(false);
  const [deletingUser, setDeletingUser] = useState<AdminUser | null>(null);
  const [creditReason, setCreditReason] = useState('Manual admin credit adjustment');
  const [templatePrompt, setTemplatePrompt] = useState('');
  const [templateWebsiteName, setTemplateWebsiteName] = useState('');
  const [templateFramework, setTemplateFramework] = useState<WebsiteFramework>('react');
  const [generatingTemplateDraft, setGeneratingTemplateDraft] = useState(false);
  const [editingTemplateDraft, setEditingTemplateDraft] = useState(false);
  const [templateEditPrompt, setTemplateEditPrompt] = useState('');
  const [draftWebsite, setDraftWebsite] = useState<GeneratedWebsite | null>(null);
  const [previewItem, setPreviewItem] = useState<GeneratedWebsite | WebsiteTemplate | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [generationDetail, setGenerationDetail] = useState<GenerationDetail | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [publishingFromWebsite, setPublishingFromWebsite] = useState<GeneratedWebsite | null>(null);
  const [templateMeta, setTemplateMeta] = useState({
    name: '',
    description: '',
    category: '',
    tags: '',
    thumbnailUrl: '',
    isFeatured: false,
    isPremium: false,
    sortOrder: 0,
  });

  const loadAdminData = async (showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const [dashboardRes, usersRes, generationsRes, ledgerRes, templatesRes, v0AccountRes] = await Promise.all([
        api.get('/admin/dashboard'),
        api.get('/admin/users'),
        api.get('/admin/generations'),
        api.get('/admin/ledger'),
        api.get('/admin/templates'),
        api.get('/admin/v0-account').catch((error) => ({
          data: {
            ok: false,
            statusCode: error.response?.status,
            keyConfigured: false,
            message: error.response?.data?.message || 'Failed to load v0 account',
            error: error.response?.data?.error || error.message,
          },
        })),
      ]);
      setDashboard(dashboardRes.data);
      setUsers(Array.isArray(usersRes.data) ? usersRes.data : []);
      setGenerations(Array.isArray(generationsRes.data) ? generationsRes.data : []);
      setLedger(Array.isArray(ledgerRes.data) ? ledgerRes.data : []);
      setTemplates(Array.isArray(templatesRes.data) ? templatesRes.data : []);
      setV0Account(v0AccountRes.data);
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    void loadAdminData();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadAdminData(false);
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const filteredUsers = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return users;
    return users.filter((user) =>
      [user.name, user.email, user.roleName, user.subscriptionPlan].some((item) =>
        String(item || '').toLowerCase().includes(needle),
      ),
    );
  }, [query, users]);

  const filteredGenerations = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return generations.filter((item) => {
      if (searchParams.get('status') && item.status !== searchParams.get('status')) return false;
      if (searchParams.get('kind') && item.kind !== searchParams.get('kind')) return false;
      if (searchParams.get('framework') && item.framework !== searchParams.get('framework')) return false;
      if (searchParams.get('date') === 'today' && (!item.startedAt || new Date(item.startedAt).toDateString() !== new Date().toDateString())) return false;
      const user = usersById.get(item.userId);
      return [user?.name, user?.email, item.userId, item.websiteId, item.websiteName, item.promptPreview, item.framework, item.status, item.v0ChatId].some((value) =>
        String(value || '').toLowerCase().includes(needle),
      );
    });
  }, [generations, query, usersById, searchParams]);

  const filteredLedger = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return ledger.filter((item) => {
      const user = usersById.get(item.userId);
      return [user?.name, user?.email, item.userId, item.referenceId, item.type, item.reason, item.createdBy]
        .some((value) => String(value || '').toLowerCase().includes(needle));
    });
  }, [ledger, query, usersById]);

  const handleAdjustCredits = async () => {
    if (!adjustingUser) return;
    setSavingUserAction(true);
    try {
      await api.post(`/admin/users/${adjustingUser}/credits`, {
        amount: creditAction === 'remove' ? -creditAmount : creditAmount,
        reason: creditReason.trim(),
      });
      setAdjustingUser(null);
      toast.success('Credits updated');
      await loadAdminData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Unable to update credits');
    } finally {
      setSavingUserAction(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser) return;
    setSavingUserAction(true);
    try {
      await api.delete(`/admin/users/${deletingUser.id}`);
      setDeletingUser(null);
      toast.success('User account deleted');
      await loadAdminData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Unable to delete account');
    } finally {
      setSavingUserAction(false);
    }
  };

  const openPublishModal = (website: GeneratedWebsite) => {
    setPublishingFromWebsite(website);
    setTemplateMeta({
      name: website.websiteName || 'Website Template',
      description: '',
      category: website.framework || 'Website',
      tags: '',
      thumbnailUrl: '',
      isFeatured: false,
      isPremium: false,
      sortOrder: 0,
    });
  };

  const handleGenerateTemplateDraft = async () => {
    const prompt = templatePrompt.trim();
    if (!prompt) return;
    setGeneratingTemplateDraft(true);
    setDraftWebsite(null);
    try {
      const res = await api.post('/website/generate', {
        prompt,
        displayPrompt: prompt,
        websiteName: templateWebsiteName || `Template Draft ${Date.now()}`,
        framework: templateFramework,
      });
      setDraftWebsite(res.data);
      setTemplateEditPrompt('');
      await loadAdminData();
    } finally {
      setGeneratingTemplateDraft(false);
    }
  };

  const handleEditTemplateDraft = async () => {
    const editPrompt = templateEditPrompt.trim();
    if (!draftWebsite?.id || !editPrompt) return;
    setEditingTemplateDraft(true);
    try {
      const res = await api.post(`/website/${draftWebsite.id}/edit`, {
        editPrompt,
        displayEditPrompt: editPrompt,
        framework: draftWebsite.framework || templateFramework,
      });
      setDraftWebsite(res.data);
      setTemplateEditPrompt('');
      await loadAdminData();
    } finally {
      setEditingTemplateDraft(false);
    }
  };

  const handlePublishTemplate = async () => {
    if (!publishingFromWebsite?.id || !templateMeta.name.trim()) return;
    await api.post(`/admin/templates/from-website/${publishingFromWebsite.id}`, {
      name: templateMeta.name.trim(),
      description: templateMeta.description.trim(),
      category: templateMeta.category.trim(),
      tags: templateMeta.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      thumbnailUrl: templateMeta.thumbnailUrl.trim(),
      basePrompt: publishingFromWebsite.prompt || templatePrompt,
      status: 'published',
      isFeatured: templateMeta.isFeatured,
      isPremium: templateMeta.isPremium,
      sortOrder: Number(templateMeta.sortOrder || 0),
    });
    setPublishingFromWebsite(null);
    setDraftWebsite(null);
    await loadAdminData();
  };

  const handleArchiveTemplate = async (id: string) => {
    await api.post(`/admin/templates/${id}/archive`);
    await loadAdminData();
  };

  const handlePublishExistingTemplate = async (id: string) => {
    await api.post(`/admin/templates/${id}/publish`);
    await loadAdminData();
  };

  const handlePreviewGeneration = async (websiteId: string) => {
    setPreviewLoadingId(websiteId);
    try {
      const response = await api.get(`/admin/websites/${websiteId}/preview`);
      setPreviewItem(response.data);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Unable to load this website preview');
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleOpenGenerationDetail = async (item: GenerationUsage) => {
    if (!item.id) return;
    setDetailLoadingId(item.id);
    try {
      const response = await api.get(`/admin/generations/${item.id}`);
      setGenerationDetail(response.data);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Unable to load generation details');
    } finally {
      setDetailLoadingId(null);
    }
  };

  return (
    <div className="admin-panel min-h-full p-4 sm:p-6 lg:p-8">
      <header className="mb-6 flex flex-col gap-4 border-b border-border/60 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Admin
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{adminTabCopy[activeTab].title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{adminTabCopy[activeTab].description}</p>
        </div>
        {activeTab === 'overview' ? (
          <Button variant="outline" onClick={() => loadAdminData()} disabled={loading} className="gap-2">
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            Refresh
          </Button>
        ) : null}
      </header>

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-end">
        {activeTab !== 'overview' ? (
          <div className="relative w-full lg:w-80">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search admin data..."
              className="w-full rounded-xl border border-border bg-background/60 py-2 pl-9 pr-3 text-sm outline-none transition focus:border-emerald-400/50"
            />
          </div>
        ) : null}
      </div>

      {activeTab === 'generations' && ['status', 'kind', 'framework', 'date'].some((key) => searchParams.has(key)) ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>Filtered by: {['status', 'kind', 'framework', 'date'].filter((key) => searchParams.has(key)).map((key) => `${key}: ${searchParams.get(key)}`).join(', ')}</span>
          <Link to="/admin?tab=generations" className="text-emerald-300 hover:underline">Clear filters</Link>
        </div>
      ) : null}

      {activeTab === 'overview' && dashboard ? (
        <div className="space-y-6">
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Coins className="h-4 w-4 text-emerald-300" />
                v0 Account Credits
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 lg:grid-cols-[1fr_1fr_1.2fr]">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Remaining</p>
                <p className="mt-2 text-3xl font-semibold text-foreground">
                  {formatNumber(v0Account?.plan?.balance?.remaining)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  of {formatNumber(v0Account?.plan?.balance?.total)} shared v0 credits
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Plan</p>
                <p className="mt-2 text-2xl font-semibold capitalize text-foreground">
                  {v0Account?.plan?.plan || '-'}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Cycle {formatUnixDate(v0Account?.plan?.billingCycle?.start)} - {formatUnixDate(v0Account?.plan?.billingCycle?.end)}
                </p>
              </div>
              <div className="min-w-0 rounded-xl border border-border/60 bg-background/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={v0Account?.ok ? 'active' : 'failed'} />
                  <span className="text-xs text-muted-foreground">
                    API key {v0Account?.keyConfigured ? v0Account.keyPreview || 'configured' : 'missing'}
                  </span>
                </div>
                <p className="mt-2 truncate text-sm text-foreground">{v0Account?.user?.email || 'No v0 account loaded'}</p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {v0Account?.ok
                    ? `Checked ${formatDate(v0Account.checkedAt)}`
                    : v0Account?.message || v0Account?.error || 'Unable to fetch v0 account'}
                </p>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard to="/admin?tab=users" label="Users" value={dashboard.totals.users} detail={`${dashboard.totals.activeUsers} active`} icon={Users} />
            <StatCard to="/admin?tab=generations" label="Generations" value={dashboard.totals.generations} detail={`${dashboard.totals.successRate}% success rate`} icon={Activity} />
            <StatCard to="/admin?tab=ledger" label="Credits Used" value={dashboard.totals.creditsConsumed} detail={`${dashboard.totals.remainingUserCredits} remaining liability`} icon={Coins} />
            <StatCard to="/admin?tab=generations" label="Avg Duration" value={formatDuration(dashboard.totals.avgDurationMs)} detail={`${dashboard.totals.imageGenerations} image-reference runs`} icon={Timer} />
            <StatCard to="/admin?tab=generations&date=today" label="Today" value={dashboard.totals.todayGenerations} detail={`${dashboard.totals.inProgressGenerations} running now`} icon={RefreshCw} />
            <StatCard to="/admin?tab=ledger" label="Credits Granted" value={dashboard.totals.creditsGranted} detail={`${dashboard.totals.subscriptionGrants} from plans`} icon={CheckCircle2} />
            <StatCard to="/admin?tab=ledger" label="Net Credits" value={dashboard.totals.netCredits} detail={`${dashboard.totals.adminAdjustments} admin adjustments`} icon={BarChart3} />
            <StatCard to="/admin?tab=generations&status=failed" label="Failures" value={dashboard.totals.failedGenerations} detail={`${dashboard.totals.successfulGenerations} successful`} icon={XCircle} />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_0.85fr]">
            <Card className="rounded-2xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <BarChart3 className="h-4 w-4 text-emerald-300" />
                  Framework Usage
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {Object.entries(dashboard.byFramework || {}).map(([framework, count]) => (
                  <div key={framework}>
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <span className="capitalize text-foreground">{framework}</span>
                      <span className="text-muted-foreground">{count}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full rounded-full bg-emerald-400"
                        style={{ width: `${Math.min(100, (count / Math.max(1, dashboard.totals.generations)) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="rounded-2xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <UserCog className="h-4 w-4 text-emerald-300" />
                  Top Credit Users
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {dashboard.topUsers.map((user) => (
                  <div key={user.id} className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-background/40 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                    </div>
                    <span className="shrink-0 text-sm font-medium text-emerald-300">{user.creditsUsed}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="rounded-2xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="h-4 w-4 text-emerald-300" />
                  Generation Mix
                </CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {Object.entries(dashboard.byStatus || {}).map(([status, count]) => (
                  <Link key={status} to={`/admin?tab=generations&status=${encodeURIComponent(status)}`} className="rounded-xl border border-border/60 bg-background/40 p-3 hover:bg-secondary">
                    <p className="text-xs uppercase text-muted-foreground">{status}</p>
                    <p className="mt-2 text-xl font-semibold text-foreground">{count}</p>
                  </Link>
                ))}
                {Object.entries(dashboard.byKind || {}).map(([kind, count]) => (
                  <Link key={kind} to={`/admin?tab=generations&kind=${encodeURIComponent(kind)}`} className="rounded-xl border border-border/60 bg-background/40 p-3 hover:bg-secondary">
                    <p className="text-xs uppercase text-muted-foreground">{kind}</p>
                    <p className="mt-2 text-xl font-semibold text-foreground">{count}</p>
                  </Link>
                ))}
              </CardContent>
            </Card>

            <Card className="rounded-2xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Coins className="h-4 w-4 text-emerald-300" />
                  Recent Credit Activity
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {(dashboard.recentLedger || []).map((item) => (
                  <div key={item.id || `${item.userId}-${item.createdAt}`} className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-background/40 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-foreground">{item.reason || item.type}</p>
                      <p className="truncate text-xs text-muted-foreground">{usersById.get(item.userId)?.email || item.userId}</p>
                      <p className="truncate text-xs text-muted-foreground">{formatDate(item.createdAt)}</p>
                    </div>
                    <span className={cn('shrink-0 text-sm font-semibold', item.amount >= 0 ? 'text-emerald-300' : 'text-red-300')}>
                      {item.amount >= 0 ? '+' : ''}{item.amount}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {activeTab === 'users' ? (
        <Card className="rounded-2xl">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-border/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Plan</th>
                  <th className="px-5 py-3">Credits</th>
                  <th className="px-5 py-3">Used</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user) => (
                  <tr key={user.id} className="border-b border-border/40">
                    <td className="px-5 py-3">
                      <p className="font-medium text-foreground">{user.name}</p>
                      <p className="text-xs text-muted-foreground">{user.email}</p>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{user.roleName || 'user'}</td>
                    <td className="px-5 py-3 text-muted-foreground">{user.subscriptionPlan || 'free'}</td>
                    <td className="px-5 py-3 font-medium text-emerald-300">{user.creditsBalance}</td>
                    <td className="px-5 py-3 text-muted-foreground">{user.creditsUsed}</td>
                    <td className="px-5 py-3"><StatusBadge status={user.accountStatus || 'active'} /></td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        {(['add', 'remove'] as const).map((action) => (
                          <Button key={action} size="sm" variant="outline" onClick={() => {
                            setAdjustingUser(user.id);
                            setCreditAction(action);
                            setCreditAmount(10);
                            setCreditReason('Manual admin credit adjustment');
                          }}>
                            {action === 'add' ? 'Add credits' : 'Remove credits'}
                          </Button>
                        ))}
                        {(!user.roleName || user.roleName === 'user') && (
                          <Button size="sm" variant="outline" className="text-red-400" onClick={() => setDeletingUser(user)}>
                            Delete account
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {activeTab === 'generations' ? (
        <Card className="rounded-2xl">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full min-w-[1100px] text-left text-sm">
              <thead className="border-b border-border/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Prompt</th>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Project</th>
                  <th className="px-5 py-3">Kind</th>
                  <th className="px-5 py-3">Framework</th>
                  <th className="px-5 py-3">Image</th>
                  <th className="px-5 py-3">Credits</th>
                  <th className="px-5 py-3">Duration</th>
                  <th className="px-5 py-3">Started</th>
                  <th className="px-5 py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredGenerations.map((item) => (
                  <tr
                    key={item.id || `${item.userId}-${item.startedAt}`}
                    className="cursor-pointer border-b border-border/40 transition hover:bg-emerald-400/5"
                    onClick={() => handleOpenGenerationDetail(item)}
                    title="Open full generation details"
                  >
                    <td className="px-5 py-3"><StatusBadge status={item.status} /></td>
                    <td className="max-w-[360px] px-5 py-3">
                      <p className="truncate text-foreground">{item.promptPreview || '-'}</p>
                      {item.errorMessage ? <p className="mt-1 truncate text-xs text-red-300">{item.errorMessage}</p> : null}
                    </td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-foreground">{usersById.get(item.userId)?.name || 'Unavailable user'}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{usersById.get(item.userId)?.email || 'Email unavailable'}</p>
                    </td>
                    <td className="px-5 py-3 text-foreground">{item.websiteName || (item.websiteId ? 'Unavailable project' : 'Not created')}</td>
                    <td className="px-5 py-3 text-muted-foreground">{item.kind}</td>
                    <td className="px-5 py-3 text-muted-foreground">{item.framework || '-'}</td>
                    <td className="px-5 py-3">
                      {item.imageAttached ? <Image className="h-4 w-4 text-emerald-300" /> : <span className="text-muted-foreground">-</span>}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{item.actualCostCredits ?? item.estimatedCostCredits}</td>
                    <td className="px-5 py-3 text-muted-foreground">{formatDuration(item.durationMs)}</td>
                    <td className="px-5 py-3 text-muted-foreground">{formatDate(item.startedAt)}</td>
                    <td className="px-5 py-3">
                      {item.websiteId && item.status === 'success' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-2"
                          disabled={previewLoadingId === item.websiteId}
                          onClick={(event) => {
                            event.stopPropagation();
                            handlePreviewGeneration(item.websiteId!);
                          }}
                        >
                          <Eye className="h-4 w-4" />
                          {previewLoadingId === item.websiteId ? 'Loading...' : 'Preview'}
                        </Button>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {activeTab === 'ledger' ? (
        <Card className="rounded-2xl">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full min-w-[950px] text-left text-sm">
              <thead className="border-b border-border/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Project / Reference ID</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Amount</th>
                  <th className="px-5 py-3">Before</th>
                  <th className="px-5 py-3">After</th>
                  <th className="px-5 py-3">Reason</th>
                  <th className="px-5 py-3">Created</th>
                </tr>
              </thead>
              <tbody>
                {filteredLedger.map((item) => (
                  <tr key={item.id || `${item.userId}-${item.createdAt}`} className="border-b border-border/40">
                    <td className="px-5 py-3">{renderUser(item.userId)}</td>
                    <td className="px-5 py-3 font-mono text-xs text-muted-foreground">{item.referenceId || 'No project reference'}</td>
                    <td className="px-5 py-3 text-muted-foreground">{item.type}</td>
                    <td className={cn('px-5 py-3 font-medium', item.amount >= 0 ? 'text-emerald-300' : 'text-red-300')}>
                      {item.amount >= 0 ? '+' : ''}{item.amount}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{item.balanceBefore}</td>
                    <td className="px-5 py-3 text-muted-foreground">{item.balanceAfter}</td>
                    <td className="max-w-[360px] truncate px-5 py-3 text-muted-foreground">{item.reason || '-'}</td>
                    <td className="px-5 py-3 text-muted-foreground">{formatDate(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {activeTab === 'templates' ? (
        <div className="space-y-5">
          <div className="grid gap-5 xl:grid-cols-[420px_minmax(0,1fr)]">
            <Card className="rounded-2xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Sparkles className="h-4 w-4 text-emerald-300" />
                  Template Workspace
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Draft Name</label>
                  <input
                    value={templateWebsiteName}
                    onChange={(event) => setTemplateWebsiteName(event.target.value)}
                    placeholder="Template website name"
                    className="admin-readable-field w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Generation Prompt</label>
                  <textarea
                    value={templatePrompt}
                    onChange={(event) => setTemplatePrompt(event.target.value)}
                    rows={7}
                    placeholder="Describe the reusable template you want to generate..."
                    className="admin-readable-field w-full resize-none rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex rounded-xl border border-border/70 bg-background/50 p-0.5">
                    {(['next', 'react', 'html'] as WebsiteFramework[]).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setTemplateFramework(item)}
                        disabled={generatingTemplateDraft || editingTemplateDraft}
                        className={cn(
                          'rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition disabled:opacity-50',
                          templateFramework === item ? 'bg-emerald-500 text-white' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                        )}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                  <Button onClick={handleGenerateTemplateDraft} disabled={generatingTemplateDraft || editingTemplateDraft || !templatePrompt.trim()} className="gap-2">
                    <Send className="h-4 w-4" />
                    {generatingTemplateDraft ? 'Generating...' : draftWebsite ? 'Regenerate' : 'Generate'}
                  </Button>
                </div>

                {draftWebsite ? (
                  <div className="space-y-3 border-t border-border/60 pt-4">
                    <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 p-3">
                      <p className="text-sm font-medium text-foreground">{draftWebsite.websiteName}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Saved as a normal generated website. Refine it here, then publish a snapshot as a template.</p>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Edit Prompt</label>
                      <textarea
                        value={templateEditPrompt}
                        onChange={(event) => setTemplateEditPrompt(event.target.value)}
                        rows={4}
                        placeholder="Refine this draft before publishing..."
                        className="admin-readable-field w-full resize-none rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button onClick={handleEditTemplateDraft} disabled={editingTemplateDraft || generatingTemplateDraft || !templateEditPrompt.trim()} variant="outline" className="gap-2">
                        <Wand2 className="h-4 w-4" />
                        {editingTemplateDraft ? 'Applying...' : 'Apply Edit'}
                      </Button>
                      <Button onClick={() => openPublishModal(draftWebsite)} disabled={editingTemplateDraft || generatingTemplateDraft} className="gap-2">
                        <LayoutTemplate className="h-4 w-4" />
                        Publish as Template
                      </Button>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <div className="flex min-h-[640px] flex-col overflow-hidden rounded-2xl border border-border/60 bg-background/40">
              <div className="flex min-h-14 items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{draftWebsite?.websiteName || 'Template Draft Preview'}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {generatingTemplateDraft
                      ? 'Generating and saving draft website...'
                      : editingTemplateDraft
                        ? 'Applying edit and saving updated draft...'
                        : draftWebsite
                          ? 'Live preview of the saved draft website'
                          : 'Generate a draft to open the same preview flow users see'}
                  </p>
                </div>
                {draftWebsite ? (
                  <Button size="sm" variant="outline" onClick={() => setPreviewItem(draftWebsite)} className="gap-2">
                    <Eye className="h-4 w-4" />
                    Fullscreen
                  </Button>
                ) : null}
              </div>
              <div className="min-h-0 flex-1 bg-white">
                {generatingTemplateDraft || editingTemplateDraft ? (
                  <GeneratingLoader
                    variant={editingTemplateDraft ? 'building' : 'generating'}
                    title={editingTemplateDraft ? 'Updating draft...' : 'Generating draft...'}
                    subtitle="The template draft will stay saved in website history"
                  />
                ) : draftWebsite ? (
                  <WebsitePreview
                    html={draftWebsite.htmlCode}
                    css={draftWebsite.cssCode}
                    js={draftWebsite.jsCode}
                    components={draftWebsite.components}
                    viteConfig={draftWebsite.viteConfig}
                    websiteName={draftWebsite.websiteName}
                    prompt={draftWebsite.prompt}
                    v0DemoUrl={draftWebsite.v0DemoUrl}
                    artifactUrl={draftWebsite.reactArtifactUrl}
                    className="h-full rounded-none border-0"
                  />
                ) : (
                  <div className="flex h-full min-h-[520px] items-center justify-center bg-background p-6 text-center">
                    <div className="max-w-sm">
                      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-300">
                        <LayoutTemplate className="h-5 w-5" />
                      </div>
                      <h3 className="text-base font-semibold text-foreground">No draft generated yet</h3>
                      <p className="mt-2 text-sm text-muted-foreground">Create a reusable website draft, refine it with edit prompts, then publish the saved version to the user template library.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <LayoutTemplate className="h-4 w-4 text-emerald-300" />
                Published Template Library
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {templates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
                  No templates yet. Generate a draft and publish it.
                </div>
              ) : templates.map((template) => (
                <div key={template.id} className="flex flex-col gap-3 rounded-xl border border-border/60 bg-background/40 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-foreground">{template.name || 'Untitled template'}</p>
                      <StatusBadge status={template.status || 'draft'} />
                      {template.isPremium ? <span className="rounded-full border border-amber-400/25 bg-amber-400/10 px-2 py-0.5 text-xs text-amber-200">premium</span> : null}
                    </div>
                    <p className="mt-1 truncate text-xs text-muted-foreground">{template.description || template.category || template.framework}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setPreviewItem(template)} className="gap-2">
                      <Eye className="h-4 w-4" />
                      Preview
                    </Button>
                    {template.status !== 'published' ? (
                      <Button size="sm" onClick={() => handlePublishExistingTemplate(template.id)}>
                        Publish
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => handleArchiveTemplate(template.id)}>
                        Archive
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {deletingUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="delete-user-title" className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <h2 id="delete-user-title" className="text-lg font-semibold">Delete user account?</h2>
            <p className="my-4 text-sm text-muted-foreground">
              Permanently delete the account for {deletingUser.email}? They will lose access immediately.
              Historical websites, generation logs, and credit records will be retained. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={savingUserAction} onClick={() => setDeletingUser(null)}>Cancel</Button>
              <Button disabled={savingUserAction} className="bg-red-600 text-white hover:bg-red-700" onClick={handleDeleteUser}>
                {savingUserAction ? 'Deleting...' : 'Delete account'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {adjustingUser ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-foreground">{creditAction === 'add' ? 'Add credits' : 'Remove credits'}</h2>
              <button
                type="button"
                disabled={savingUserAction}
                onClick={() => setAdjustingUser(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <label className="block text-sm font-medium text-foreground">
                Amount
                <input
                  type="number"
                  min="0.01"
                  max="100000"
                  step="any"
                  value={creditAmount}
                  onChange={(event) => setCreditAmount(Number(event.target.value))}
                  className="mt-1 w-full rounded-xl border border-border bg-background/60 px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                />
              </label>
              <label className="block text-sm font-medium text-foreground">
                Reason
                <textarea
                  value={creditReason}
                  onChange={(event) => setCreditReason(event.target.value)}
                  rows={3}
                  className="mt-1 w-full resize-none rounded-xl border border-border bg-background/60 px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" disabled={savingUserAction} onClick={() => setAdjustingUser(null)}>Cancel</Button>
                <Button onClick={handleAdjustCredits} disabled={savingUserAction || !Number.isFinite(creditAmount) || creditAmount <= 0 || creditAmount > 100000 || !creditReason.trim()} className="gap-2">
                  <CheckCircle2 className="h-4 w-4" />
                  {savingUserAction ? 'Saving...' : 'Apply'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {publishingFromWebsite ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-foreground">Publish as Template</h2>
              <button
                type="button"
                onClick={() => setPublishingFromWebsite(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                value={templateMeta.name}
                onChange={(event) => setTemplateMeta((current) => ({ ...current, name: event.target.value }))}
                placeholder="Template name"
                className="admin-readable-field w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
              />
              <textarea
                value={templateMeta.description}
                onChange={(event) => setTemplateMeta((current) => ({ ...current, description: event.target.value }))}
                rows={3}
                placeholder="Short description"
                className="admin-readable-field w-full resize-none rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={templateMeta.category}
                  onChange={(event) => setTemplateMeta((current) => ({ ...current, category: event.target.value }))}
                  placeholder="Category"
                  className="admin-readable-field rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                />
                <input
                  value={templateMeta.tags}
                  onChange={(event) => setTemplateMeta((current) => ({ ...current, tags: event.target.value }))}
                  placeholder="Tags, comma separated"
                  className="admin-readable-field rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
                />
              </div>
              <input
                value={templateMeta.thumbnailUrl}
                onChange={(event) => setTemplateMeta((current) => ({ ...current, thumbnailUrl: event.target.value }))}
                placeholder="Optional thumbnail URL"
                className="admin-readable-field w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-emerald-400/50"
              />
              <div className="flex flex-wrap gap-3 text-sm">
                <label className="inline-flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={templateMeta.isFeatured}
                    onChange={(event) => setTemplateMeta((current) => ({ ...current, isFeatured: event.target.checked }))}
                  />
                  Featured
                </label>
                <label className="inline-flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={templateMeta.isPremium}
                    onChange={(event) => setTemplateMeta((current) => ({ ...current, isPremium: event.target.checked }))}
                  />
                  Premium
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setPublishingFromWebsite(null)}>Cancel</Button>
                <Button onClick={handlePublishTemplate} disabled={!templateMeta.name.trim()} className="gap-2">
                  <CheckCircle2 className="h-4 w-4" />
                  Publish Template
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {previewItem ? (
        <WebsitePreview
          html={previewItem.htmlCode}
          css={previewItem.cssCode}
          js={previewItem.jsCode}
          components={previewItem.components}
          viteConfig={previewItem.viteConfig}
          websiteName={previewItem.websiteName || previewItem.name}
          prompt={previewItem.prompt}
          v0DemoUrl={previewItem.v0DemoUrl}
          artifactUrl={previewItem.reactArtifactUrl}
          isModal={true}
          onClose={() => setPreviewItem(null)}
        />
      ) : null}

      {generationDetail ? (
        <div className="fixed inset-0 z-50 bg-background/95 p-3 backdrop-blur-md sm:p-5">
          <div className="mx-auto flex h-full max-w-[1800px] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3">
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold text-foreground">
                  {generationDetail.website?.websiteName || 'Generation details'}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {generationDetail.user?.name || 'Unavailable user'} · {generationDetail.user?.email || 'Email unavailable'}
                </p>
              </div>
              <Button variant="outline" onClick={() => setGenerationDetail(null)} className="gap-2">
                <XCircle className="h-4 w-4" /> Close
              </Button>
            </div>

            <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(320px,38%)_minmax(0,62%)]">
              <aside className="min-h-0 overflow-y-auto border-b border-border p-5 lg:border-b-0 lg:border-r">
                <div className="mb-5 flex flex-wrap gap-2">
                  <StatusBadge status={generationDetail.generation.status} />
                  <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                    {generationDetail.generation.kind}
                  </span>
                  <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                    {generationDetail.generation.framework || 'unknown framework'}
                  </span>
                </div>

                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Full user prompt</p>
                <div className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-border bg-background/60 p-4 text-sm leading-6 text-foreground">
                  {generationDetail.generation.prompt || 'No prompt was recorded for this generation.'}
                </div>

                {generationDetail.generation.errorMessage ? (
                  <div className="mt-4 rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-sm text-red-200">
                    {generationDetail.generation.errorMessage}
                  </div>
                ) : null}

                <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
                  <div><dt className="text-muted-foreground">Credits</dt><dd className="text-foreground">{generationDetail.generation.actualCostCredits ?? generationDetail.generation.estimatedCostCredits}</dd></div>
                  <div><dt className="text-muted-foreground">Duration</dt><dd className="text-foreground">{formatDuration(generationDetail.generation.durationMs)}</dd></div>
                  <div className="col-span-2"><dt className="text-muted-foreground">Started</dt><dd className="text-foreground">{formatDate(generationDetail.generation.startedAt)}</dd></div>
                  {generationDetail.generation.v0ChatId ? <div className="col-span-2"><dt className="text-muted-foreground">v0 Chat ID</dt><dd className="break-all font-mono text-xs text-foreground">{generationDetail.generation.v0ChatId}</dd></div> : null}
                </dl>
              </aside>

              <main className="min-h-[420px] bg-background/40 p-3 lg:min-h-0">
                {generationDetail.website ? (
                  <WebsitePreview
                    html={generationDetail.website.htmlCode}
                    css={generationDetail.website.cssCode}
                    js={generationDetail.website.jsCode}
                    components={generationDetail.website.components}
                    viteConfig={generationDetail.website.viteConfig}
                    websiteName={generationDetail.website.websiteName}
                    prompt={generationDetail.website.prompt}
                    v0DemoUrl={generationDetail.website.v0DemoUrl}
                    artifactUrl={generationDetail.website.reactArtifactUrl}
                    isModal={false}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-center text-muted-foreground">
                    No website preview is available for this log.
                  </div>
                )}
              </main>
            </div>
          </div>
        </div>
      ) : null}

      {detailLoadingId ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="rounded-xl border border-border bg-card px-6 py-4 text-sm text-foreground shadow-xl">Loading generation details...</div>
        </div>
      ) : null}

      {loading && !dashboard ? (
        <div className="flex min-h-[360px] items-center justify-center text-sm text-muted-foreground">
          Loading admin analytics...
        </div>
      ) : null}
    </div>
  );
}
