'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormButton } from '@/components/form/button';
import { Field } from '@/components/form/content';
import { SettingsCard } from '../../_components/settings-ui';
import { SaveNote } from '../../_components/settings-controls';
import { createScrapingTask, updateScrapingTask } from '../actions';
import { EXTRACTION_OPTIONS, FREQUENCY_OPTIONS, SELLER_OPTIONS, STRATEGY_OPTIONS, platformLabel } from './labels';

type TaskData = {
    id: string; name: string; connectionId: string; targetUrls?: string[]; scrapeFrequency?: string; extractionMode?: string;
    scrapeStrategy?: string; targetSellerType?: string; delayBetweenPagesMs?: number; delayJitterMs?: number;
    maxInteractionsPerRun?: number | null; enabled: boolean;
};
type ConnectionOption = { id: string; name: string; platform: string };

const whole = (value: FormDataEntryValue | null) => {
    const text = String(value ?? '').trim();
    return text === '' ? null : /^\d+$/.test(text) ? Number(text) : NaN;
};

export function TaskForm({ locationId, connections, initialData = null }: { locationId: string; connections: ConnectionOption[]; initialData?: TaskData | null }) {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        const name = String(formData.get('name') ?? '').trim();
        const targetUrls = String(formData.get('targetUrls') ?? '').split(/[,\n]/).map((url) => url.trim()).filter(Boolean);
        const delay = whole(formData.get('delayBetweenPagesMs'));
        const jitter = whole(formData.get('delayJitterMs'));
        const cap = whole(formData.get('maxInteractionsPerRun'));
        if (!name) { setError('Give the task a name.'); return; }
        if (!formData.get('connectionId')) { setError('Choose a connection.'); return; }
        if (targetUrls.length === 0) { setError('Add at least one address to scrape.'); return; }
        const badUrl = targetUrls.find((url) => { try { return !/^https?:$/.test(new URL(url).protocol); } catch { return true; } });
        if (badUrl) { setError(`"${badUrl}" is not a web address. Start it with https://.`); return; }
        if (delay === null || Number.isNaN(delay) || jitter === null || Number.isNaN(jitter)) { setError('Delays are whole numbers of milliseconds, such as 3000.'); return; }
        if (cap !== null && (Number.isNaN(cap) || cap < 1)) { setError('The deep-action cap is a whole number of 1 or more, or empty for no cap.'); return; }
        setLoading(true);
        setError(null);
        const data = {
            name,
            connectionId: formData.get('connectionId'),
            targetUrls: targetUrls.join(', '),
            scrapeFrequency: formData.get('scrapeFrequency'),
            extractionMode: formData.get('extractionMode'),
            scrapeStrategy: formData.get('scrapeStrategy'),
            targetSellerType: formData.get('targetSellerType'),
            delayBetweenPagesMs: String(delay),
            delayJitterMs: String(jitter),
            maxInteractionsPerRun: cap === null ? '' : String(cap),
            enabled: formData.get('enabled') === 'on',
        };
        try {
            if (initialData?.id) await updateScrapingTask(initialData.id, locationId, data);
            else await createScrapingTask(locationId, data);
            router.push('/settings/prospecting');
            router.refresh();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'The task could not be saved. Try again.');
            setLoading(false);
        }
    }

    return (
        <form onSubmit={handleSubmit} className="fm-set" noValidate>
            <SettingsCard id="task" title="Task" help="What to scrape, with which connection, and how often.">
                <Field label="Name" hint="For example, Bazaraki Paphos rent.">
                    <input name="name" required maxLength={80} defaultValue={initialData?.name} className="fm-field" autoComplete="off" />
                </Field>
                <Field label="Connection" hint="Its sign-in and limits apply to this task.">
                    <select name="connectionId" required defaultValue={initialData?.connectionId ?? ''} className="fm-field">
                        <option value="" disabled>Choose a connection</option>
                        {connections.map((conn) => <option key={conn.id} value={conn.id}>{conn.name} ({platformLabel(conn.platform)})</option>)}
                    </select>
                </Field>
                <Field label="Addresses to scrape" hint="One web address per line, or separated by commas. They are scraped one after the other.">
                    <textarea name="targetUrls" required rows={3} className="fm-field" defaultValue={initialData?.targetUrls?.join('\n')} placeholder="https://www.bazaraki.com/real-estate/..." />
                </Field>
                <div className="fm-set-grid">
                    <Field label="How often">
                        <select name="scrapeFrequency" defaultValue={initialData?.scrapeFrequency || 'daily'} className="fm-field">
                            {FREQUENCY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                    </Field>
                    <Field label="Sellers to look for">
                        <select name="targetSellerType" defaultValue={initialData?.targetSellerType || 'individual'} className="fm-field">
                            {SELLER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                    </Field>
                </div>
                <label className="fm-check">
                    <input type="checkbox" name="enabled" defaultChecked={initialData ? initialData.enabled : true} />
                    <span><strong>Active.</strong> The task runs on its schedule. Clear this to pause it.</span>
                </label>
            </SettingsCard>

            <SettingsCard id="method" title="How it reads the pages" help="The defaults suit most sites.">
                <div className="fm-set-grid">
                    <Field label="Reading method">
                        <select name="extractionMode" defaultValue={initialData?.extractionMode || 'hybrid'} className="fm-field">
                            {EXTRACTION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                    </Field>
                    <Field label="Depth">
                        <select name="scrapeStrategy" defaultValue={initialData?.scrapeStrategy || 'shallow_duplication'} className="fm-field">
                            {STRATEGY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                    </Field>
                </div>
                <div className="fm-set-grid">
                    <Field label="Pause between pages (ms)" hint="Longer is gentler on the site.">
                        <input name="delayBetweenPagesMs" type="number" inputMode="numeric" min={0} step={100} defaultValue={initialData?.delayBetweenPagesMs ?? 3000} className="fm-field" />
                    </Field>
                    <Field label="Random extra pause (ms)" hint="Added to each pause so requests look less regular.">
                        <input name="delayJitterMs" type="number" inputMode="numeric" min={0} step={100} defaultValue={initialData?.delayJitterMs ?? 1500} className="fm-field" />
                    </Field>
                    <Field label="Deep actions per run" hint="Leave empty for no cap.">
                        <input name="maxInteractionsPerRun" type="number" inputMode="numeric" min={1} defaultValue={initialData?.maxInteractionsPerRun ?? ''} className="fm-field" />
                    </Field>
                </div>
            </SettingsCard>

            <div className="fm-set-actions">
                <SaveNote error={error} />
                <FormButton disabled={loading} onClick={() => router.back()}>Cancel</FormButton>
                <FormButton type="submit" variant="primary" loading={loading}>{initialData ? 'Save task' : 'Create task'}</FormButton>
            </div>
        </form>
    );
}
