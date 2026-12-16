import { ConnectionForm } from '../../_components/connection-form';
import { ProspectingUnauthorized } from '../../_components/prospecting-unauthorized';
import { SettingsPage } from '../../../_components/settings-ui';
import { getProspectingLocationId } from '../../location';

export const metadata = { title: 'New connection' };

export default async function NewScrapingConnectionPage() {
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    return (
        <SettingsPage title="New connection" lead="Add the site you want to watch. You add its accounts next."
            crumbs={[{ label: 'Prospecting', href: '/settings/prospecting' }, { label: 'New connection' }]}>
            <ConnectionForm locationId={locationId} />
        </SettingsPage>
    );
}
