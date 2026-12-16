'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormButton } from '@/components/form/button';
import { Field } from '@/components/form/content';
import { SettingsCard } from '../../_components/settings-ui';
import { SaveNote } from '../../_components/settings-controls';
import { createScrapingConnection, updateScrapingConnection } from '../actions';
import { PLATFORM_OPTIONS } from './labels';

type ConnectionData = { id: string; name: string; platform: string; enabled: boolean };

export function ConnectionForm({ locationId, initialData = null }: { locationId: string; initialData?: ConnectionData | null }) {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        const name = String(formData.get('name') ?? '').trim();
        if (!name) { setError('Give the connection a name.'); return; }
        setLoading(true);
        setError(null);
        const data = { name, platform: String(formData.get('platform') ?? 'bazaraki'), enabled: formData.get('enabled') === 'on' };
        try {
            if (initialData?.id) await updateScrapingConnection(initialData.id, locationId, data);
            else await createScrapingConnection(locationId, data);
            router.push('/settings/prospecting');
            router.refresh();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'The connection could not be saved. Try again.');
            setLoading(false);
        }
    }

    return (
        <form onSubmit={handleSubmit} className="fm-set" noValidate>
            <SettingsCard id="connection" title="Connection" help="A site Estio signs in to, and the limits it keeps to there.">
                <Field label="Name" hint="For example, Primary Bazaraki account.">
                    <input name="name" required maxLength={80} defaultValue={initialData?.name} className="fm-field" autoComplete="off" />
                </Field>
                <Field label="Platform" hint="The platform sets the rate limits and how sign-in works.">
                    <select name="platform" defaultValue={initialData?.platform || 'bazaraki'} className="fm-field">
                        {PLATFORM_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                </Field>
                <label className="fm-check">
                    <input type="checkbox" name="enabled" defaultChecked={initialData ? initialData.enabled : true} />
                    <span><strong>Active.</strong> Tasks that use this connection run on their schedule. Clear this to pause them all.</span>
                </label>
            </SettingsCard>
            <div className="fm-set-actions">
                <SaveNote error={error} />
                <FormButton disabled={loading} onClick={() => router.back()}>Cancel</FormButton>
                <FormButton type="submit" variant="primary" loading={loading}>{initialData ? 'Save connection' : 'Create connection'}</FormButton>
            </div>
        </form>
    );
}
