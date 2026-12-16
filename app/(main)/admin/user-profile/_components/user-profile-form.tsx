'use client';

import { useState, useTransition } from 'react';
import { useClerk } from '@clerk/nextjs';
import { Field, FormButton } from '@/components/form';
import { SettingsCard } from '@/app/(main)/settings/_components/settings-ui';
import { completeUserProfile } from '@/app/(main)/admin/profile-actions';
import { ShieldCheck } from 'lucide-react';

interface UserProfileFormProps {
    primaryEmail: string;
    initialData: {
        firstName: string;
        lastName: string;
        timeZone: string;
    };
}

export function UserProfileForm({ initialData, primaryEmail }: UserProfileFormProps) {
    const clerk = useClerk();
    const [isPending, startTransition] = useTransition();
    const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setStatus(null);
        const formData = new FormData(e.currentTarget);

        startTransition(async () => {
            const result = await completeUserProfile(formData);
            if (result.success) {
                setStatus({ type: 'success', message: 'Your personal details have been saved.' });
            } else {
                setStatus({ type: 'error', message: result.error || 'We could not save your changes. Please try again.' });
            }
        });
    };

    return (
        <SettingsCard id="personal-details" title="Personal details" help="Keep your name and local time accurate across Estio.">
            <form onSubmit={handleSubmit} className="grid gap-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <Field label="First name">
                        <input id="firstName" name="firstName" className="fm-field" defaultValue={initialData.firstName} required autoComplete="given-name" />
                    </Field>
                    <Field label="Last name">
                        <input id="lastName" name="lastName" className="fm-field" defaultValue={initialData.lastName} required autoComplete="family-name" />
                    </Field>
                </div>

                <Field label="Time zone" hint="Used to show appointments and schedules in your local time.">
                    <input id="timeZone" name="timeZone" className="fm-field" defaultValue={initialData.timeZone}
                        placeholder="For example, Europe/Nicosia" required list="common-timezones" />
                </Field>
                <datalist id="common-timezones">
                    <option value="Europe/Nicosia" />
                    <option value="Europe/Athens" />
                    <option value="Europe/London" />
                    <option value="UTC" />
                    <option value="Asia/Dubai" />
                    <option value="America/New_York" />
                </datalist>

                <div className="flex flex-wrap items-center justify-end gap-3">
                    <div role={status?.type === 'error' ? 'alert' : 'status'} aria-live="polite"
                        className={status?.type === 'error' ? 'fm-set-status fm-set-status--error' : 'fm-set-status'}>
                        {isPending ? 'Saving your changes…' : status?.message}
                    </div>
                    <FormButton type="submit" variant="primary" loading={isPending}>{isPending ? 'Saving changes…' : 'Save changes'}</FormButton>
                </div>

                <div id="account-security" className="fm-set-row scroll-mt-6">
                    <div className="fm-set-text">
                        <p className="fm-h4">Primary sign-in email</p>
                        <p className="fm-meta break-all">{primaryEmail || 'Not available'}</p>
                    </div>
                    <div className="fm-set-control">
                        <FormButton aria-label="Manage sign-in and security" icon={<ShieldCheck aria-hidden="true" />}
                            onClick={() => clerk.openUserProfile({ apiKeysProps: { hide: true } })}>
                            Manage sign-in and security
                        </FormButton>
                    </div>
                </div>
            </form>
        </SettingsCard>
    );
}
