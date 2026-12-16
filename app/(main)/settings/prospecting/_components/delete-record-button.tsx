'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormButton } from '@/components/form/button';
import { FormDialog } from '@/components/form/overlays';

/** Delete with a dialog that names what goes with it. A failure shows in the dialog and nothing closes. */
export function DeleteRecordButton({ label, title, description, onDelete, redirectTo }: {
    label: string;
    title: string;
    description: string;
    onDelete: () => Promise<unknown>;
    redirectTo: string;
}) {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function confirm() {
        setBusy(true);
        setError(null);
        try {
            await onDelete();
            router.push(redirectTo);
            router.refresh();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'It could not be deleted. Nothing was removed.');
            setBusy(false);
        }
    }

    return <>
        <FormButton variant="danger" onClick={() => { setError(null); setOpen(true); }}>{label}</FormButton>
        <FormDialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }} title={title} description={description}
            actions={<>
                <FormButton disabled={busy} onClick={() => setOpen(false)}>Cancel</FormButton>
                <FormButton variant="danger" loading={busy} onClick={() => void confirm()}>{label}</FormButton>
            </>}>
            {error ? <p role="alert" className="fm-set-status fm-set-status--error">{error}</p> : null}
        </FormDialog>
    </>;
}
