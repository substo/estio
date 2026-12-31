import {
    getScrapingConnections,
    getScrapingTasks,
    getScrapingRuns,
    getScrapingRunOverview,
    getDeepScrapeRuns,
    getDeepScrapeQueueDiagnostics,
    getDeepScrapeRunOverview,
    getScrapingCredentials,
} from './actions';
import { FormButtonLink } from '@/components/form/button';
import { EmptyState } from '@/components/form/content';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';
import { SettingsCard, SettingsPage } from '../_components/settings-ui';
import { RunScraperButton } from './_components/run-scraper-button';
import { RunHistoryPanel } from './_components/run-history-panel';
import { RunDeepScraperButton } from './_components/run-deep-scraper-button';
import { DeepRunsPanel } from './_components/deep-runs-panel';
import { ProspectingUnauthorized } from './_components/prospecting-unauthorized';
import { getProspectingLocationId } from './location';
import { extractionLabel, frequencyLabel, platformLabel, syncStatusLabel } from './_components/labels';

export const metadata = { title: 'Prospecting settings' };

export default async function ProspectingSettingsPage() {
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    const [connections, tasks, runOverview, deepRunOverview, deepRuns, deepQueueDiagnostics] = await Promise.all([
        getScrapingConnections(locationId),
        getScrapingTasks(locationId),
        getScrapingRunOverview(locationId, 24),
        getDeepScrapeRunOverview(locationId, 24),
        getDeepScrapeRuns(locationId, 20),
        getDeepScrapeQueueDiagnostics(locationId),
    ]);

    // Run history for every task, and the accounts on every connection (counts only).
    const runsByTask: Record<string, any[]> = {};
    const accountsByConnection: Record<string, { total: number; ready: number; needsSignIn: number }> = {};
    await Promise.all([
        ...tasks.map(async (task: any) => {
            runsByTask[task.id] = await getScrapingRuns(task.id, locationId, 15);
        }),
        ...connections.map(async (conn: any) => {
            const accounts = await getScrapingCredentials(conn.id, locationId);
            accountsByConnection[conn.id] = {
                total: accounts.length,
                ready: accounts.filter((a: any) => a.status === 'active').length,
                needsSignIn: accounts.filter((a: any) => a.status === 'needs_auth').length,
            };
        }),
    ]);
    const overviewMetrics = [
        { label: 'Runs in 24 hours', value: runOverview.totalRuns },
        { label: 'Success rate', value: `${runOverview.successRate}%`, detail: `${runOverview.completedRuns} finished well` },
        { label: 'Failed or partial', value: runOverview.failedRuns + runOverview.partialRuns, detail: `${runOverview.failedRuns} failed, ${runOverview.partialRuns} partial` },
        { label: 'Running now', value: runOverview.runningRuns },
        {
            label: 'Typical run time',
            value: runOverview.avgDurationSeconds !== null ? `${runOverview.avgDurationSeconds}s` : 'None yet',
            detail: runOverview.p95DurationSeconds !== null ? `Slowest 5%: ${runOverview.p95DurationSeconds}s` : undefined,
        },
    ];
    const hasRuns = runOverview.totalRuns > 0;

    return (
        <SettingsPage
            title="Prospecting"
            lead="Find private sellers on listing sites and add them to your Lead inbox. Estio CRM only."
            width="page"
            actions={<RunDeepScraperButton
                locationId={locationId}
                workerReady={deepQueueDiagnostics.workerReady}
                workerHeartbeatAgeSeconds={deepQueueDiagnostics.workerHeartbeatAgeSeconds}
            />}
        >
            {hasRuns ? (
                <SettingsCard id="activity" title="Last 24 hours">
                    <dl className="fm-set-grid" style={{ margin: 0 }}>
                        {overviewMetrics.map((metric) => (
                            <div key={metric.label} className="fm-set-stat">
                                <dt>{metric.label}</dt>
                                <dd>{metric.value}</dd>
                                {metric.detail ? <p className="fm-meta">{metric.detail}</p> : null}
                            </div>
                        ))}
                    </dl>
                    {runOverview.topFailingTasks.length > 0 && (
                        <div>
                            <p className="fm-h4">Tasks that failed most</p>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.35rem' }}>
                                {runOverview.topFailingTasks.map((task) => (
                                    <span key={task.taskId} className="fm-tag fm-tag--warn">{task.taskName}: {task.failures}</span>
                                ))}
                            </div>
                        </div>
                    )}
                </SettingsCard>
            ) : null}

            <DeepRunsPanel
                locationId={locationId}
                overview={deepRunOverview}
                initialRuns={deepRuns as any}
                initialDiagnostics={deepQueueDiagnostics}
            />

            <SettingsCard
                id="connections"
                title="Lead sources"
                help="The sites Estio signs in to. Each connection has its own accounts and limits."
                actions={<FormButtonLink href="/settings/prospecting/connections/new" variant="secondary">Add connection</FormButtonLink>}
            >
                {connections.length === 0 ? (
                    <EmptyState title="No connections yet" action={<FormButtonLink href="/settings/prospecting/connections/new" variant="primary">Add connection</FormButtonLink>}>
                        Add a connection for the site you want to watch. You need one before you can schedule a task.
                    </EmptyState>
                ) : (
                    <ul className="fm-set-list">
                        {connections.map((conn: any) => {
                            const accounts = accountsByConnection[conn.id] ?? { total: 0, ready: 0, needsSignIn: 0 };
                            return (
                                <li key={conn.id} className="fm-set-item">
                                    <div style={{ minWidth: 0, display: 'grid', gap: '0.25rem' }}>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
                                            <h3 className="fm-h4">{conn.name}</h3>
                                            <span className={conn.enabled ? 'fm-tag fm-tag--ok' : 'fm-tag'}>{conn.enabled ? 'Active' : 'Paused'}</span>
                                            {accounts.needsSignIn > 0 ? <span className="fm-tag fm-tag--warn">Needs sign-in</span> : null}
                                        </div>
                                        <p className="fm-meta">
                                            {platformLabel(conn.platform)} ·{' '}
                                            {accounts.total === 0 ? 'No accounts yet. Tasks fail until one is added.' : `${accounts.ready} of ${accounts.total} account${accounts.total === 1 ? '' : 's'} ready`}
                                        </p>
                                    </div>
                                    <FormButtonLink href={`/settings/prospecting/connections/${conn.id}`} size="sm">Open</FormButtonLink>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </SettingsCard>

            <SettingsCard
                id="tasks"
                title="Scheduled tasks"
                help="What to scrape and how often."
                actions={connections.length > 0 ? <FormButtonLink href="/settings/prospecting/tasks/new" variant="secondary">Add task</FormButtonLink> : undefined}
            >
                {tasks.length === 0 ? (
                    <EmptyState title="No tasks yet">
                        {connections.length === 0 ? 'Add a connection first, then schedule what to scrape.' : 'Schedule a task to start finding listings.'}
                    </EmptyState>
                ) : (
                    <ul className="fm-set-list">
                        {tasks.map((task: any) => (
                            <li key={task.id} className="fm-set-item" style={{ display: 'grid' }}>
                                <div className="fm-split">
                                    <div style={{ minWidth: 0, display: 'grid', gap: '0.25rem' }}>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
                                            <h3 className="fm-h4">{task.name}</h3>
                                            <span className={task.enabled ? 'fm-tag fm-tag--ok' : 'fm-tag'}>{task.enabled ? 'Active' : 'Paused'}</span>
                                        </div>
                                        <p className="fm-meta">
                                            {task.connection?.name || 'Connection removed'} · {frequencyLabel(task.scrapeFrequency)} · {extractionLabel(task.extractionMode)}
                                        </p>
                                        <p className="fm-meta">
                                            {task.lastSyncAt ? <>Last run <StudioTime value={task.lastSyncAt} /> ({syncStatusLabel(task.lastSyncStatus)})</> : 'Has not run yet'}
                                        </p>
                                    </div>
                                    <div className="fm-set-control">
                                        <RunScraperButton taskId={task.id} locationId={locationId} />
                                        <FormButtonLink href={`/settings/prospecting/tasks/${task.id}`} size="sm">Edit</FormButtonLink>
                                    </div>
                                </div>
                                <RunHistoryPanel taskId={task.id} locationId={locationId} initialRuns={runsByTask[task.id] || []} />
                            </li>
                        ))}
                    </ul>
                )}
            </SettingsCard>
        </SettingsPage>
    );
}
