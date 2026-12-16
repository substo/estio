import { TaskForm } from '../../_components/task-form';
import { ProspectingUnauthorized } from '../../_components/prospecting-unauthorized';
import { DeleteRecordButton } from '../../_components/delete-record-button';
import { SettingsCard, SettingsPage } from '../../../_components/settings-ui';
import { deleteScrapingTask, getScrapingConnections } from '../../actions';
import { notFound } from 'next/navigation';
import {
    getProspectingLocationId,
    getProspectingTask,
} from '../../location';

export const metadata = { title: 'Edit task' };

export default async function EditScrapingTaskPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    const [task, connections] = await Promise.all([
        getProspectingTask(id, locationId),
        getScrapingConnections(locationId)
    ]);

    if (!task) return notFound();

    async function remove() {
        'use server';
        await deleteScrapingTask(id, locationId!);
    }

    return (
        <SettingsPage title={task.name} lead="Edit this scheduled task."
            crumbs={[{ label: 'Prospecting', href: '/settings/prospecting' }, { label: task.name }]}>
            <TaskForm
                locationId={locationId}
                connections={connections.map((c) => ({ id: c.id, name: c.name, platform: c.platform }))}
                initialData={{
                    id: task.id,
                    name: task.name,
                    connectionId: task.connectionId,
                    targetUrls: task.targetUrls ?? [],
                    scrapeFrequency: task.scrapeFrequency,
                    extractionMode: task.extractionMode,
                    scrapeStrategy: task.scrapeStrategy,
                    targetSellerType: task.targetSellerType,
                    delayBetweenPagesMs: task.delayBetweenPagesMs,
                    delayJitterMs: task.delayJitterMs,
                    maxInteractionsPerRun: task.maxInteractionsPerRun,
                    enabled: task.enabled,
                }}
            />
            <SettingsCard id="danger-zone" danger title="Danger zone"
                help="Deleting this task stops its schedule and deletes its run history. Listings already found stay in your Lead inbox."
                actions={<DeleteRecordButton label="Delete task" title={`Delete ${task.name}?`}
                    description={`This deletes ${task.name} and its run history. It cannot be undone.`}
                    onDelete={remove} redirectTo="/settings/prospecting" />} />
        </SettingsPage>
    );
}
