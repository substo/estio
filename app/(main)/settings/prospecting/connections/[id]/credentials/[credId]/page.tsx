import { CredentialForm } from '../../../../_components/credential-form';
import { ProspectingUnauthorized } from '../../../../_components/prospecting-unauthorized';
import { DeleteRecordButton } from '../../../../_components/delete-record-button';
import { SettingsCard, SettingsPage } from '../../../../../_components/settings-ui';
import { deleteScrapingCredential } from '../../../../actions';
import { notFound } from 'next/navigation';
import {
    getProspectingConnection,
    getProspectingCredential,
    getProspectingLocationId,
} from '../../../../location';

export const metadata = { title: 'Edit account' };

export default async function EditScrapingCredentialPage({ params }: { params: Promise<{ id: string, credId: string }> }) {
    const { id: connectionId, credId } = await params;
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    const connection = await getProspectingConnection(connectionId, locationId);
    if (!connection) return notFound();

    const credential = await getProspectingCredential(credId, connectionId);
    if (!credential) return notFound();

    async function remove() {
        'use server';
        await deleteScrapingCredential(credId, locationId!);
    }

    // The stored password and session cookies stay on the server. The form only learns whether a password is saved.
    const safe = {
        id: credential.id,
        authUsername: credential.authUsername,
        status: credential.status,
        hasPassword: Boolean(credential.authPassword),
    };

    return (
        <SettingsPage title="Edit account" lead={credential.authUsername ?? undefined}
            crumbs={[{ label: 'Prospecting', href: '/settings/prospecting' }, { label: connection.name, href: `/settings/prospecting/connections/${connectionId}` }, { label: 'Edit account' }]}>
            <CredentialForm connectionId={connectionId} locationId={locationId} initialData={safe} platform={connection.platform} />
            <SettingsCard id="danger-zone" danger title="Danger zone"
                help="Deleting this account removes its saved password and sign-in session. Tasks stop using it."
                actions={<DeleteRecordButton label="Delete account" title="Delete this account?"
                    description={`This removes ${credential.authUsername ?? 'the account'} and its saved sign-in from ${connection.name}. It cannot be undone.`}
                    onDelete={remove} redirectTo={`/settings/prospecting/connections/${connectionId}`} />} />
        </SettingsPage>
    );
}
