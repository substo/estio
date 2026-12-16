'use client';

import { useActionState, useEffect, useState } from 'react';
import { FormButton } from '@/components/form/button';
import { FormDialog } from '@/components/form/overlays';
import { RESET_ANALYTICS_CONFIRMATION, type AnalyticsDeletedCounts, type ResetAnalyticsResult } from '@/lib/analytics/reset';
import { SettingsCard } from '../_components/settings-ui';
import { SaveNote } from '../_components/settings-controls';
import { resetAnalytics } from './actions';

const initialState: ResetAnalyticsResult = { success: false, message: '', deletedCounts: null };

/** The danger zone: one destructive action, a dialog that names what is lost, and a typed phrase. */
export function ResetAnalyticsCard({ counts }: { counts: AnalyticsDeletedCounts }) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [state, formAction, pending] = useActionState(resetAnalytics, initialState);
  const confirmed = confirmation === RESET_ANALYTICS_CONFIRMATION;

  useEffect(() => {
    if (state.success) {
      setOpen(false);
      setConfirmation('');
    }
  }, [state.success]);

  return (
    <SettingsCard id="danger-zone" danger title="Danger zone"
      help="Deletes visitor, session, event and reporting history for this location. Collection resumes at once, so new activity may appear after the reset."
      actions={<FormButton variant="danger" onClick={() => setOpen(true)}>Reset analytics history…</FormButton>}>
      <dl className="fm-set-grid" aria-label="Current analytics record counts" style={{ margin: 0 }}>
        {([
          ['Visitors', counts.visitors],
          ['Sessions', counts.sessions],
          ['Events', counts.events],
          ['Daily rollups', counts.dailyRollups],
        ] as const).map(([label, count]) => (
          <div key={label} className="fm-set-stat">
            <dt>{label}</dt>
            <dd>{count.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
      <SaveNote error={!state.success && state.message ? state.message : null} saved={state.success} savedText={state.message} />

      <FormDialog open={open} onOpenChange={(next) => { if (pending) return; setOpen(next); if (!next) setConfirmation(''); }}
        title="Permanently reset analytics?"
        description="This cannot be undone. It removes analytics visitors, sessions, events and daily reporting history for your active location only. Collection resumes at once."
        actions={<>
          <FormButton disabled={pending} onClick={() => { setOpen(false); setConfirmation(''); }}>Cancel</FormButton>
          <FormButton type="submit" form="reset-analytics-form" variant="danger" disabled={!confirmed} loading={pending}>{pending ? 'Resetting…' : 'Reset analytics'}</FormButton>
        </>}>
        <form id="reset-analytics-form" action={formAction} style={{ display: 'grid', gap: '0.5rem' }}>
          <label className="fm-label" htmlFor="reset-analytics-confirmation">
            <span>Type <span className="font-mono">{RESET_ANALYTICS_CONFIRMATION}</span> to confirm</span>
            <input id="reset-analytics-confirmation" name="confirmation" className="fm-field" value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" disabled={pending} aria-describedby="reset-analytics-help" />
          </label>
          <p id="reset-analytics-help" className="fm-meta">The phrase must match exactly.</p>
          {!state.success && state.message ? <p role="alert" className="fm-set-status fm-set-status--error">{state.message}</p> : null}
        </form>
      </FormDialog>
    </SettingsCard>
  );
}
