import { ConnectionForm } from '../../_components/connection-form';
import { getScrapingCredentials, deleteScrapingConnection } from '../../actions';
import { notFound } from 'next/navigation';
import { FormButtonLink } from '@/components/form/button';
import { EmptyState } from '@/components/form/content';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';
import { SettingsCard, SettingsPage } from '../../../_components/settings-ui';
import { DeleteRecordButton } from '../../_components/delete-record-button';
import { credentialStatus, platformLabel } from '../../_components/labels';
import { ProspectingUnauthorized } from '../../_components/prospecting-unauthorized';
import { getProspectingConnection, getProspectingLocationId } from '../../location';

export const metadata = { title: 'Connection' };

export default async function EditScrapingConnectionPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const locationId = await getProspectingLocationId();
    if (!locationId) return <ProspectingUnauthorized />;

    const connection = await getProspectingConnection(id, locationId);
    if (!connection) return notFound();

    const credentials = await getScrapingCredentials(connection.id, locationId);
    const needsSignIn = credentials.some((c: any) => c.status === 'needs_auth');
    const base = `/settings/prospecting/connections/${connection.id}`;

    async function remove() {
        'use server';
        await deleteScrapingConnection(id, locationId!);
    }

    return (
        <SettingsPage
            title={connection.name}
            lead={`${platformLabel(connection.platform)} connection.`}
            crumbs={[{ label: 'Prospecting', href: '/settings/prospecting' }, { label: connection.name }]}
        >
            <ConnectionForm locationId={locationId} initialData={{ id: connection.id, name: connection.name, platform: connection.platform, enabled: connection.enabled }} />

            <SettingsCard
                id="accounts"
                title="Accounts"
                help="The accounts tasks sign in with. Tasks take turns across them."
                actions={<FormButtonLink href={`${base}/credentials/new`} variant="secondary">Add account</FormButtonLink>}
            >
                {needsSignIn && (
                    <p role="status" className="fm-panel fm-panel--danger">
                        <strong>An account needs to sign in again.</strong> Open it and make a new QR code to start scraping again.
                    </p>
                )}
                {credentials.length === 0 ? (
                    <EmptyState title="No accounts yet">Tasks that use this connection fail until an account is added.</EmptyState>
                ) : (
                    <ul className="fm-set-list">
                        {credentials.map((cred: any) => {
                            const status = credentialStatus(cred.status);
                            return (
                                <li key={cred.id} className="fm-set-item">
                                    <div style={{ minWidth: 0, display: 'grid', gap: '0.25rem' }}>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
                                            <span className="fm-h4" style={{ overflowWrap: 'anywhere' }}>{cred.authUsername || 'No username'}</span>
                                            <span className={status.tone === 'ok' ? 'fm-tag fm-tag--ok' : status.tone === 'warn' ? 'fm-tag fm-tag--warn' : 'fm-tag'}>{status.label}</span>
                                        </div>
                                        <p className="fm-meta">
                                            Health {cred.healthScore}/100 · {cred.lastUsedAt ? <>last used <StudioTime value={cred.lastUsedAt} /></> : 'never used'} · {cred.sessionState ? 'signed in' : 'no saved session'}
                                        </p>
                                    </div>
                                    <FormButtonLink href={`${base}/credentials/${cred.id}`} size="sm" aria-label={`Edit account ${cred.authUsername ?? ''}`}>Edit</FormButtonLink>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </SettingsCard>

            <SettingsCard id="danger-zone" danger title="Danger zone"
                help="Deleting this connection also deletes its accounts, its scheduled tasks and their run history. Listings already found stay in your Lead inbox."
                actions={<DeleteRecordButton label="Delete connection" title={`Delete ${connection.name}?`}
                    description={`This deletes ${connection.name}, its ${credentials.length} account${credentials.length === 1 ? '' : 's'}, every task that uses it and their run history. It cannot be undone.`}
                    onDelete={remove} redirectTo="/settings/prospecting" />}
            />
        </SettingsPage>
    );
}
