import { CredentialForm } from '../../../../_components/credential-form';
import { ProspectingUnauthorized } from '../../../../_components/prospecting-unauthorized';
import { SettingsPage } from '../../../../../_components/settings-ui';
import { notFound } from 'next/navigation';
import { getProspectingConnection, getProspectingLocationId } from '../../../../location';

export const metadata = { title: 'Add account' };

export default async function NewScrapingCredentialPage({ params }: { params: Promise<{ id: string }> }) {
    const { id: connectionId } = await params;
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    const connection = await getProspectingConnection(connectionId, locationId);
    if (!connection) return notFound();

    return (
        <SettingsPage title="Add account" lead={`This account joins the accounts that tasks on ${connection.name} take turns with.`}
            crumbs={[{ label: 'Prospecting', href: '/settings/prospecting' }, { label: connection.name, href: `/settings/prospecting/connections/${connectionId}` }, { label: 'Add account' }]}>
            <CredentialForm connectionId={connectionId} locationId={locationId} platform={connection.platform} />
        </SettingsPage>
    );
}
