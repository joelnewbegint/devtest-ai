import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { Selector } from '@astryxdesign/core/Selector';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { Stack } from '@astryxdesign/core/Stack';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import { useToast } from '@astryxdesign/core/Toast';
import { TopNav } from '@astryxdesign/core/TopNav';
import { Theme } from '@astryxdesign/core/theme';
import {
  Accessibility,
  Activity,
  Bot,
  Bug,
  Cpu,
  FileBarChart2,
  Flame,
  FolderKanban,
  Gauge,
  Globe,
  History,
  LayoutDashboard,
  MonitorSmartphone,
  Moon,
  Play,
  Radar,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Webhook,
  Zap,
} from 'lucide-react';
import { apiFetch, getSocket } from './api';
import { defaultThemeSlug, themes } from './astryx-themes';
import { AccessibilityTestingPage } from './components/AccessibilityTestingPage';
import { AiBugFixerPage } from './components/AiBugFixerPage';
import { ApiTestingPage } from './components/ApiTestingPage';
import { AutomatedTestingPage } from './components/AutomatedTestingPage';
import { BugDetectionPage } from './components/BugDetectionPage';
import { LiveBrowserPage } from './components/LiveBrowserPage';
import { LoadTestingPage } from './components/LoadTestingPage';
import { OverviewPage } from './components/OverviewPage';
import { PerformanceTestingPage } from './components/PerformanceTestingPage';
import { PlaywrightSensePage } from './components/PlaywrightSensePage';
import { ProjectManagerPage } from './components/ProjectManagerPage';
import { ReportsPage } from './components/ReportsPage';
import { ResponsiveTestingPage } from './components/ResponsiveTestingPage';
import { SecurityTestingPage } from './components/SecurityTestingPage';
import { SettingsPage } from './components/SettingsPage';
import { type ToastMessage } from './components/Toast';
import { TestHistoryPage } from './components/TestHistoryPage';
import type {
  BugItem,
  DiscoveryMap,
  ModuleId,
  OverviewData,
  PlaywrightCliInfo,
  Project,
  SystemTelemetry,
  ToolStatus,
} from './types';

interface NavGroup {
  title: string;
  items: Array<{
    id: ModuleId;
    label: string;
    icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'sense', label: 'Playwright Sense', icon: Radar },
      { id: 'projects', label: 'Project Manager', icon: FolderKanban },
      { id: 'browser', label: 'Live Browser', icon: Globe },
    ],
  },
  {
    title: 'Quality Suites',
    items: [
      { id: 'tests', label: 'Automated Testing', icon: Activity },
      { id: 'bugs', label: 'Bug Detection', icon: Bug },
      { id: 'fixer', label: 'AI Bug Fixer', icon: Bot },
      { id: 'api', label: 'API Testing', icon: Webhook },
      { id: 'responsive', label: 'Responsive Testing', icon: MonitorSmartphone },
      { id: 'performance', label: 'Performance Testing', icon: Gauge },
      { id: 'security', label: 'Security Testing', icon: ShieldCheck },
      { id: 'accessibility', label: 'Accessibility Testing', icon: Accessibility },
      { id: 'load', label: 'Load Testing', icon: Flame },
    ],
  },
  {
    title: 'Reporting & System',
    items: [
      { id: 'history', label: 'Test History', icon: History },
      { id: 'reports', label: 'Reports', icon: FileBarChart2 },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

function DevTestStudio({ dark, onToggleDark }: { dark: boolean; onToggleDark: () => void }) {
  const showToast = useToast();
  const [module, setModule] = useState<ModuleId>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryMap | null>(null);
  const [bugs, setBugs] = useState<BugItem[]>([]);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [playwrightCli, setPlaywrightCli] = useState<PlaywrightCliInfo | null>(null);

  const [socketConnected, setSocketConnected] = useState(false);
  const [scanStatus, setScanStatus] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const notify = useCallback(
    (type: ToastMessage['type'], title: string, message?: string) => {
      showToast({
        body: message ? `${title}: ${message}` : title,
        type: type === 'error' ? 'error' : 'info',
        isAutoHide: type !== 'error',
      });
    },
    [showToast],
  );

  const loadHealthAndTools = useCallback(async () => {
    try {
      const data = await apiFetch<{
        telemetry: SystemTelemetry;
        tools: ToolStatus[];
        playwrightCli: PlaywrightCliInfo;
      }>('/api/health');
      setTelemetry(data.telemetry);
      setTools(data.tools);
      setPlaywrightCli(data.playwrightCli);
    } catch {
      // ignore initial retry
    }
  }, []);

  const loadProjects = useCallback(async () => {
    const list = await apiFetch<Project[]>('/api/projects');
    setProjects(list);
    setActiveProjectId((prev) => (prev && list.some((p) => p.id === prev) ? prev : list[0]?.id || ''));
  }, []);

  const loadProjectData = useCallback(async (projectId?: string) => {
    const [ov, bugList] = await Promise.all([
      apiFetch<OverviewData>(`/api/overview${projectId ? `?projectId=${projectId}` : ''}`),
      apiFetch<BugItem[]>(`/api/bugs${projectId ? `?projectId=${projectId}` : ''}`),
    ]);
    setOverview(ov);
    setBugs(bugList);
    if (projectId) {
      const disc = await apiFetch<DiscoveryMap | null>(`/api/projects/${projectId}/discovery`);
      setDiscovery(disc);
    } else {
      setDiscovery(null);
    }
  }, []);

  useEffect(() => {
    loadHealthAndTools();
    loadProjects();
  }, [loadHealthAndTools, loadProjects]);

  useEffect(() => {
    loadProjectData(activeProjectId || undefined);
  }, [activeProjectId, loadProjectData]);

  useEffect(() => {
    const socket = getSocket();
    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);
    const onTel = (t: SystemTelemetry) => setTelemetry(t);
    const onScan = (ev: { step: string }) => setScanStatus(ev.step);
    const onServerStatus = () => loadProjects();

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('system:telemetry', onTel);
    socket.on('scan:progress', onScan);
    socket.on('project:server-status', onServerStatus);

    if (socket.connected) setSocketConnected(true);
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('system:telemetry', onTel);
      socket.off('scan:progress', onScan);
      socket.off('project:server-status', onServerStatus);
    };
  }, [loadProjects]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;
  const openBugCount = bugs.filter((b) => b.status !== 'fixed' && b.status !== 'verified' && b.status !== 'ignored').length;

  const handleQuickScan = async () => {
    if (!activeProject) {
      notify('warning', 'No active project', 'Add or select a project first.');
      setModule('projects');
      return;
    }
    setBusy(true);
    setScanStatus('Starting Quick Scan...');
    try {
      await apiFetch(`/api/projects/${activeProject.id}/quick-scan`, { method: 'POST' });
      notify('success', 'Quick Scan complete', `Scanned ${activeProject.name}`);
      await loadProjectData(activeProject.id);
    } catch (err) {
      notify('error', 'Quick Scan failed', String(err));
    } finally {
      setBusy(false);
      setScanStatus('');
    }
  };

  const handleFullTest = async () => {
    if (!activeProject) {
      notify('warning', 'No active project', 'Add or select a project first.');
      setModule('projects');
      return;
    }
    setBusy(true);
    setScanStatus('Starting Full Application Test...');
    try {
      await apiFetch(`/api/projects/${activeProject.id}/full-test`, { method: 'POST' });
      notify('success', 'Full Application Test complete', `All suites executed for ${activeProject.name}`);
      await loadProjectData(activeProject.id);
    } catch (err) {
      notify('error', 'Full Application Test failed', String(err));
    } finally {
      setBusy(false);
      setScanStatus('');
    }
  };

  const handleUniversalBrowser = async (action: 'start' | 'stop') => {
    try {
      if (action === 'start') {
        await apiFetch('/api/browser/start', {
          method: 'POST',
          body: JSON.stringify({ session: 'default', url: activeProject?.url || 'about:blank', browser: 'chromium' }),
        });
        notify('success', 'Browser started');
        setModule('browser');
      } else {
        await apiFetch('/api/browser/stop', { method: 'POST', body: JSON.stringify({ session: 'default' }) });
        notify('info', 'Browser stopped');
      }
    } catch (err) {
      notify('error', `Browser ${action} failed`, String(err));
    }
  };

  const handleQuickReport = async () => {
    if (!activeProject) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${activeProject.id}/reports`, {
        method: 'POST',
        body: JSON.stringify({ format: 'html' }),
      });
      notify('success', 'HTML Report generated');
      setModule('reports');
    } catch (err) {
      notify('error', 'Report generation failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const sideNav = (
    <SideNav
      collapsible={{
        isCollapsed: sidebarCollapsed,
        onCollapsedChange: setSidebarCollapsed,
        hasButton: true,
        buttonLabel: 'Toggle sidebar',
      }}
      header={
        <SideNavHeading
          heading="DevTest AI"
          subheading="Universal QA Studio"
          icon={
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center text-white font-black text-xs">
              DT
            </div>
          }
        />
      }
      footer={
        <Stack gap={1.5}>
          <Stack direction="horizontal" justify="between" align="center">
            <Text type="supporting" color="secondary" size="xsm">
              Live Link
            </Text>
            <Stack direction="horizontal" gap={1.5} align="center">
              <StatusDot
                variant={socketConnected ? 'success' : 'error'}
                isPulsing={socketConnected}
                label={socketConnected ? 'Connected' : 'Reconnecting'}
              />
              <Text size="xsm" weight="medium" color={socketConnected ? 'primary' : 'secondary'}>
                {socketConnected ? 'Connected' : 'Reconnecting'}
              </Text>
            </Stack>
          </Stack>
          {telemetry && (
            <Stack direction="horizontal" justify="between" align="center">
              <Stack direction="horizontal" gap={1} align="center">
                <Icon icon={Cpu} size="xsm" color="secondary" />
                <Text type="supporting" color="secondary" size="xsm">
                  RAM
                </Text>
              </Stack>
              <Text type="code" size="xsm" hasTabularNumbers color="secondary">
                {telemetry.ramUsedGb}/{telemetry.ramTotalGb}G
              </Text>
            </Stack>
          )}
        </Stack>
      }
    >
      {NAV_GROUPS.map((group) => (
        <SideNavSection key={group.title} title={group.title}>
          {group.items.map((item) => (
            <SideNavItem
              key={item.id}
              label={item.label}
              icon={<Icon icon={item.icon} size="sm" />}
              isSelected={module === item.id}
              onClick={() => setModule(item.id)}
              endContent={
                item.id === 'bugs' && openBugCount > 0 ? (
                  <Badge variant="error" label={String(openBugCount)} />
                ) : undefined
              }
            />
          ))}
        </SideNavSection>
      ))}
    </SideNav>
  );

  const topNav = (
    <TopNav
      label="Studio controls"
      startContent={
        <Stack direction="horizontal" gap={2} align="center" wrap="wrap">
          <Selector
            label="Active Project"
            isLabelHidden
            size="sm"
            width={240}
            hasSearch={projects.length > 5}
            placeholder="No Projects"
            options={projects.map((p) => ({
              value: p.id,
              label: `${p.name} (${p.framework})`,
            }))}
            value={activeProjectId || undefined}
            onChange={(val) => {
              if (val) setActiveProjectId(val);
            }}
            isDisabled={projects.length === 0}
          />
          {scanStatus && <Badge variant="info" label={scanStatus} />}
        </Stack>
      }
      endContent={
        <Stack direction="horizontal" gap={1.5} align="center" wrap="wrap">
          <Button
            label="Quick Scan"
            variant="secondary"
            size="sm"
            icon={<Icon icon={Zap} />}
            isDisabled={busy}
            onClick={handleQuickScan}
          />
          <Button
            label="Full Application Test"
            variant="primary"
            size="sm"
            icon={<Icon icon={Sparkles} />}
            isLoading={busy}
            onClick={handleFullTest}
          />
          <Button
            label="Start Browser"
            variant="secondary"
            size="sm"
            icon={<Icon icon={Play} />}
            onClick={() => handleUniversalBrowser('start')}
          />
          <Button
            label="Stop Browser"
            variant="ghost"
            size="sm"
            icon={<Icon icon={Square} />}
            onClick={() => handleUniversalBrowser('stop')}
          />
          <Button
            label="Generate Report"
            variant="secondary"
            size="sm"
            icon={<Icon icon={FileBarChart2} />}
            isDisabled={busy || !activeProject}
            onClick={handleQuickReport}
          />
          <IconButton
            label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            tooltip={dark ? 'Light theme' : 'Dark theme'}
            variant="ghost"
            size="sm"
            icon={<Icon icon={dark ? Sun : Moon} />}
            onClick={onToggleDark}
          />
        </Stack>
      }
    />
  );

  return (
    <AppShell topNav={topNav} sideNav={sideNav} contentPadding={6} height="fill" variant="elevated">
      <div className="max-w-[1600px] w-full mx-auto">
        {module === 'overview' && (
          <OverviewPage
            overview={overview}
            project={activeProject}
            discovery={discovery}
            onDiscover={async () => {
              if (!activeProject) return;
              setBusy(true);
              try {
                await apiFetch(`/api/projects/${activeProject.id}/discovery`, { method: 'POST' });
                notify('success', 'Application discovery complete');
                await loadProjectData(activeProject.id);
              } catch (err) {
                notify('error', 'Discovery failed', String(err));
              } finally {
                setBusy(false);
              }
            }}
            busy={busy}
          />
        )}
        {module === 'sense' && (
          <PlaywrightSensePage
            activeProjectId={activeProjectId}
            onSelectProject={setActiveProjectId}
            onNavigate={setModule}
            onRefreshProjects={loadProjects}
            notify={notify}
          />
        )}
        {module === 'projects' && (
          <ProjectManagerPage
            projects={projects}
            activeProjectId={activeProjectId}
            onSelectProject={setActiveProjectId}
            onRefresh={loadProjects}
            notify={notify}
          />
        )}
        {module === 'browser' && <LiveBrowserPage project={activeProject} notify={notify} />}
        {module === 'tests' && (
          <AutomatedTestingPage
            project={activeProject}
            onRefreshOverview={() => loadProjectData(activeProjectId || undefined)}
            notify={notify}
          />
        )}
        {module === 'bugs' && (
          <BugDetectionPage
            project={activeProject}
            bugs={bugs}
            onRefresh={() => loadProjectData(activeProjectId || undefined)}
            onGoToFixer={() => setModule('fixer')}
            notify={notify}
          />
        )}
        {module === 'fixer' && (
          <AiBugFixerPage
            project={activeProject}
            bugs={bugs}
            onRefresh={() => loadProjectData(activeProjectId || undefined)}
            notify={notify}
          />
        )}
        {module === 'api' && <ApiTestingPage project={activeProject} notify={notify} />}
        {module === 'responsive' && <ResponsiveTestingPage project={activeProject} notify={notify} />}
        {module === 'performance' && (
          <PerformanceTestingPage
            project={activeProject}
            onRefreshOverview={() => loadProjectData(activeProjectId || undefined)}
            notify={notify}
          />
        )}
        {module === 'security' && <SecurityTestingPage project={activeProject} tools={tools} notify={notify} />}
        {module === 'accessibility' && (
          <AccessibilityTestingPage
            project={activeProject}
            onRefreshOverview={() => loadProjectData(activeProjectId || undefined)}
            notify={notify}
          />
        )}
        {module === 'load' && <LoadTestingPage project={activeProject} tools={tools} notify={notify} />}
        {module === 'history' && <TestHistoryPage project={activeProject} />}
        {module === 'reports' && <ReportsPage project={activeProject} notify={notify} />}
        {module === 'settings' && (
          <SettingsPage
            telemetry={telemetry}
            tools={tools}
            playwrightCli={playwrightCli}
            onRefreshTools={loadHealthAndTools}
            notify={notify}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function App() {
  const [dark, setDark] = useState(true);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={dark ? 'dark' : 'light'}>
      <LayerProvider>
        <DevTestStudio dark={dark} onToggleDark={() => setDark((d) => !d)} />
      </LayerProvider>
    </Theme>
  );
}
