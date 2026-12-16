'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormButton } from '@/components/form/button';
import { Field } from '@/components/form/content';
import { SettingsCard } from '../../_components/settings-ui';
import { SaveNote } from '../../_components/settings-controls';
import { createScrapingCredential, updateScrapingCredential } from '../actions';
import { BazarakiAuthButton } from './bazaraki-auth-button';
import { CREDENTIAL_STATUS_OPTIONS } from './labels';

/** Only what the form needs. The stored password and session cookies never reach the browser. */
type CredentialData = { id: string; authUsername: string | null; status: string; hasPassword: boolean };

export function CredentialForm({ connectionId, locationId, initialData = null, platform }: { connectionId: string; locationId: string; initialData?: CredentialData | null; platform?: string }) {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [replacing, setReplacing] = useState(false);
    const isBazaraki = platform === 'bazaraki';
    const showPasswordInput = !isBazaraki && (!initialData?.hasPassword || replacing);

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        const authUsername = String(formData.get('authUsername') ?? '').trim();
        const authPassword = String(formData.get('authPassword') ?? '');
        if (!authUsername) { setError(isBazaraki ? 'Enter the phone number.' : 'Enter the username or email.'); return; }
        if (!isBazaraki && !initialData?.hasPassword && !authPassword) { setError('Enter the password.'); return; }
        setLoading(true);
        setError(null);
        const data = { authUsername, authPassword: authPassword || null, status: String(formData.get('status') || initialData?.status || 'active') };
        try {
            if (initialData?.id) await updateScrapingCredential(initialData.id, locationId, data);
            else await createScrapingCredential(connectionId, locationId, data);
            router.push(`/settings/prospecting/connections/${connectionId}`);
            router.refresh();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'The credential could not be saved. Try again.');
            setLoading(false);
        }
    }

    return (
        <form onSubmit={handleSubmit} className="fm-set" noValidate>
            <SettingsCard id="credential" title="Account" help="An account the scraper may sign in with. Tasks take turns across the accounts on a connection.">
                <Field label={isBazaraki ? 'Phone number (WhatsApp sign-in)' : 'Username or email'}>
                    <input name="authUsername" required defaultValue={initialData?.authUsername ?? ''} autoComplete="off" className="fm-field"
                        placeholder={isBazaraki ? '+35799123456' : 'crawler1@example.com'} />
                </Field>
                {!isBazaraki && (
                    <div className="fm-label">
                        <span>Password</span>
                        {showPasswordInput ? (
                            <input name="authPassword" type="password" autoComplete="new-password" className="fm-field" aria-label="Password" placeholder={initialData?.hasPassword ? 'New password' : undefined} />
                        ) : (
                            <div className="fm-set-control">
                                <span className="fm-tag fm-tag--ok">Saved</span>
                                <FormButton size="sm" onClick={() => setReplacing(true)}>Replace</FormButton>
                            </div>
                        )}
                        <span className="fm-meta">Passwords are encrypted. The saved password is never shown again.</span>
                    </div>
                )}
                {initialData?.id && (
                    <Field label="Status" hint="Set by the scraper as it runs. Change it only to put the account back in rotation or take it out.">
                        <select name="status" defaultValue={initialData.status || 'active'} className="fm-field">
                            {CREDENTIAL_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                    </Field>
                )}
            </SettingsCard>

            {initialData?.id && isBazaraki && (
                <SettingsCard id="sign-in" title="Sign in" help="Bazaraki signs in with a WhatsApp code. Scan the QR code to start a new session.">
                    {initialData.status === 'needs_auth' && (
                        <p role="status" className="fm-panel fm-panel--danger"><strong>The session has expired.</strong> Make a new QR code below and scan it to start scraping again.</p>
                    )}
                    <BazarakiAuthButton credentialId={initialData.id} phone={initialData.authUsername ?? ''} />
                </SettingsCard>
            )}

            <div className="fm-set-actions">
                <SaveNote error={error} />
                <FormButton disabled={loading} onClick={() => router.back()}>Cancel</FormButton>
                <FormButton type="submit" variant="primary" loading={loading}>{initialData ? 'Save account' : 'Add account'}</FormButton>
            </div>
        </form>
    );
}
