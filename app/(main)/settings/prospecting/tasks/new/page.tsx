import { TaskForm } from '../../_components/task-form';
import { ProspectingUnauthorized } from '../../_components/prospecting-unauthorized';
import { SettingsPage } from '../../../_components/settings-ui';
import { EmptyState } from '@/components/form/content';
import { FormButtonLink } from '@/components/form/button';
import { getScrapingConnections } from '../../actions';
import { getProspectingLocationId } from '../../location';

export const metadata = { title: 'New task' };

export default async function NewScrapingTaskPage() {
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    const connections = await getScrapingConnections(locationId);

    return (
        <SettingsPage title="New task" lead="Choose what to scrape and how often."
            crumbs={[{ label: 'Prospecting', href: '/settings/prospecting' }, { label: 'New task' }]}>
            {connections.length === 0 ? (
                <EmptyState title="Add a connection first" action={<FormButtonLink href="/settings/prospecting/connections/new" variant="primary">Add connection</FormButtonLink>}>
                    A task signs in through a connection, so you need one before you can schedule it.
                </EmptyState>
            ) : (
                <TaskForm locationId={locationId} connections={connections.map((c) => ({ id: c.id, name: c.name, platform: c.platform }))} />
            )}
        </SettingsPage>
    );
}
