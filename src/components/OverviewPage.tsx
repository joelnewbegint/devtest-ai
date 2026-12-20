import React from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Icon, type IconColor } from '@astryxdesign/core/Icon';
import { Stack } from '@astryxdesign/core/Stack';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import {
  Activity,
  AlertOctagon,
  Bug,
  CheckCircle2,
  Clock,
  FolderGit2,
  Gauge,
  Globe,
  ShieldCheck,
  Sparkles,
  Timer,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DiscoveryMap, OverviewData, Project } from '../types';

const PIE_COLORS = ['#10b981', '#f43f5e', '#64748b'];
const SEV_COLORS: Record<string, string> = {
  Critical: '#e11d48',
  High: '#f97316',
  Medium: '#eab308',
  Low: '#0ea5e9',
};

export const OverviewPage: React.FC<{
  overview: OverviewData | null;
  project: Project | null;
  discovery: DiscoveryMap | null;
  onDiscover: () => void;
  busy: boolean;
}> = ({ overview, project, discovery, onDiscover, busy }) => {
  const m = overview?.metrics;
  const c = overview?.charts;

  const cards: Array<{
    label: string;
    value: string | number;
    icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
    color: IconColor;
  }> = [
    { label: 'Total Projects', value: m?.totalProjects ?? 0, icon: FolderGit2, color: 'accent' },
    { label: 'Discovered Pages', value: m?.totalDiscoveredPages ?? 0, icon: Globe, color: 'info' },
    { label: 'Total Test Cases', value: m?.totalTestCases ?? 0, icon: Activity, color: 'purple' },
    { label: 'Passed Tests', value: m?.passedTests ?? 0, icon: CheckCircle2, color: 'success' },
    { label: 'Failed Tests', value: m?.failedTests ?? 0, icon: XCircle, color: 'error' },
    { label: 'Skipped Tests', value: m?.skippedTests ?? 0, icon: Clock, color: 'secondary' },
    { label: 'Pass Rate', value: `${m?.passRate ?? 0}%`, icon: Sparkles, color: 'success' },
    { label: 'Critical Bugs', value: m?.criticalBugs ?? 0, icon: AlertOctagon, color: 'error' },
    { label: 'High Bugs', value: m?.highBugs ?? 0, icon: Bug, color: 'orange' },
    { label: 'Medium / Low Bugs', value: `${m?.mediumBugs ?? 0} / ${m?.lowBugs ?? 0}`, icon: Bug, color: 'warning' },
    { label: 'Fixed / Unresolved', value: `${m?.fixedBugs ?? 0} / ${m?.unresolvedBugs ?? 0}`, icon: ShieldCheck, color: 'teal' },
    { label: 'Avg Page Load', value: m?.avgPageLoadMs ? `${m.avgPageLoadMs} ms` : '—', icon: Timer, color: 'cyan' },
    { label: 'Avg API Response', value: m?.avgApiResponseMs ? `${m.avgApiResponseMs} ms` : '—', icon: Activity, color: 'blue' },
    {
      label: 'Performance Score',
      value: m?.performanceScore !== null && m?.performanceScore !== undefined ? `${m.performanceScore}/100` : '—',
      icon: Gauge,
      color: 'success',
    },
    {
      label: 'Accessibility Score',
      value: m?.accessibilityScore !== null && m?.accessibilityScore !== undefined ? `${m.accessibilityScore}/100` : '—',
      icon: ShieldCheck,
      color: 'accent',
    },
    {
      label: 'Last Execution Duration',
      value: m?.lastExecutionDurationMs ? `${(m.lastExecutionDurationMs / 1000).toFixed(2)} s` : '—',
      icon: Clock,
      color: 'purple',
    },
  ];

  return (
    <Stack gap={6}>
      <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={3}>
        <Stack gap={1}>
          <Heading level={1}>
            {project ? `${project.name} — Live Quality Overview` : 'Universal Testing Overview'}
          </Heading>
          <Text type="supporting" color="secondary">
            All metrics below are computed strictly from real SQLite test runs, discovery maps, and diagnostic engines.
          </Text>
        </Stack>
        {project && (
          <Button
            variant="primary"
            icon={<Icon icon={Globe} />}
            isLoading={busy}
            label={busy ? 'Scanning...' : 'Run Application Discovery'}
            onClick={onDiscover}
          />
        )}
      </Stack>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {cards.map((card) => (
          <Card key={card.label} padding={3} elevation="none">
            <Stack gap={1.5}>
              <Stack direction="horizontal" justify="between" align="center" gap={2}>
                <Text type="label" size="xsm" color="secondary" maxLines={1}>
                  {card.label}
                </Text>
                <Icon icon={card.icon} size="sm" color={card.color} />
              </Stack>
              <Text size="xl" weight="bold" hasTabularNumbers>
                {card.value}
              </Text>
            </Stack>
          </Card>
        ))}
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card padding={4}>
          <Stack gap={3}>
            <Heading level={3}>Test Results Breakdown</Heading>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={c?.testResults || []} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={3}>
                    {(c?.testResults || []).map((_, idx) => (
                      <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Stack>
        </Card>

        <Card padding={4}>
          <Stack gap={3}>
            <Heading level={3}>Bug Severity Distribution</Heading>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={c?.bugSeverity || []}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                    {(c?.bugSeverity || []).map((entry, idx) => (
                      <Cell key={idx} fill={SEV_COLORS[entry.name] || '#6366f1'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Stack>
        </Card>

        <Card padding={4}>
          <Stack gap={3}>
            <Heading level={3}>Module-Wise Results</Heading>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={c?.moduleResults || []}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                  <XAxis dataKey="module" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="passed" stackId="a" fill="#10b981" />
                  <Bar dataKey="failed" stackId="a" fill="#f43f5e" />
                  <Bar dataKey="pending" stackId="a" fill="#64748b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Stack>
        </Card>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card padding={4}>
          <Stack gap={3}>
            <Heading level={3}>Performance Score & LCP Trend</Heading>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={c?.perfTrends || []}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="score" name="Lighthouse Score" stroke="#10b981" fill="#10b98133" />
                  <Area type="monotone" dataKey="fcpMs" name="FCP (ms)" stroke="#0ea5e9" fill="#0ea5e922" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Stack>
        </Card>

        <Card padding={4}>
          <Stack gap={3}>
            <Heading level={3}>Execution History Trend</Heading>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={c?.historyChart || []}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="passed" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="failed" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Stack>
        </Card>
      </div>

      {/* Discovery Structure Map */}
      {discovery && (
        <Card padding={4}>
          <Stack gap={4}>
            <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
              <Stack gap={1}>
                <Heading level={3}>Application Structure Map & Coverage</Heading>
                <Text type="supporting" color="secondary" size="sm">
                  Discovered {discovery.coverage.discoveredPages} pages, {discovery.coverage.discoveredForms} forms,{' '}
                  {discovery.coverage.discoveredButtons} buttons, {discovery.coverage.discoveredApis} APIs,{' '}
                  {discovery.coverage.dialogsCount} dialogs, {discovery.coverage.dropdownsCount} dropdowns
                </Text>
              </Stack>
              <Text type="supporting" color="secondary" size="xsm">
                Updated {new Date(discovery.discoveredAt).toLocaleString()}
              </Text>
            </Stack>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card padding={3} variant="muted">
                <Stack gap={2}>
                  <Heading level={5}>Discovered Pages ({discovery.pages.length})</Heading>
                  <ul className="space-y-1.5 max-h-40 overflow-auto">
                    {discovery.pages.map((p) => (
                      <li key={p.url} className="flex items-center justify-between gap-2">
                        <Text type="code" size="xsm" maxLines={1}>
                          {p.pathname}
                        </Text>
                        <Stack direction="horizontal" gap={1.5} align="center">
                          <StatusDot
                            variant={p.status >= 400 ? 'error' : 'success'}
                            label={`HTTP ${p.status}`}
                          />
                          <Text type="code" size="xsm" hasTabularNumbers color="secondary">
                            {p.status} ({p.loadTimeMs}ms)
                          </Text>
                        </Stack>
                      </li>
                    ))}
                  </ul>
                </Stack>
              </Card>

              <Card padding={3} variant="muted">
                <Stack gap={2}>
                  <Heading level={5}>Discovered API Endpoints ({discovery.apis.length})</Heading>
                  <ul className="space-y-1.5 max-h-40 overflow-auto">
                    {discovery.apis.map((a, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <Stack direction="horizontal" gap={1.5} align="center" className="min-w-0">
                          <Badge variant="blue" label={a.method} />
                          <Text type="code" size="xsm" maxLines={1}>
                            {a.url}
                          </Text>
                        </Stack>
                        <Text type="supporting" size="xsm" color="secondary">
                          {a.status || a.source}
                        </Text>
                      </li>
                    ))}
                  </ul>
                </Stack>
              </Card>

              <Card padding={3} variant="muted">
                <Stack gap={2}>
                  <Heading level={5}>Workflows & Modules ({discovery.workflows.length})</Heading>
                  <ul className="space-y-1.5 max-h-40 overflow-auto">
                    {discovery.workflows.map((w, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <Text size="xsm" weight="semibold" maxLines={1}>
                          {w.name}
                        </Text>
                        <Badge variant="neutral" label={`${w.steps.length} steps`} />
                      </li>
                    ))}
                  </ul>
                </Stack>
              </Card>
            </div>
          </Stack>
        </Card>
      )}
    </Stack>
  );
};
