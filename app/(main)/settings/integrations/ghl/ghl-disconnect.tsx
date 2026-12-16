"use client";

import { useActionState } from "react";
import { ConfirmFormAction, SaveNote } from "../../_components/settings-controls";
import { disconnectGhlIntegration } from "./actions";

type State = { done?: boolean; error?: string };

/** Disconnect (or clear saved ids) asks first, names what stays, and reports a failure next to the button. */
export function GhlDisconnect({ mode, triggerLabel, title, description, confirmLabel }: {
    mode?: "full_unlink";
    triggerLabel: string;
    title: string;
    description: string;
    confirmLabel: string;
}) {
    const [state, action, pending] = useActionState<State, FormData>(async (_previous, formData) => {
        try {
            await disconnectGhlIntegration(formData);
            return { done: true };
        } catch {
            return { error: "Could not disconnect. Try again, or ask an admin to check the server log." };
        }
    }, {});
    return <>
        <ConfirmFormAction action={action} pending={pending} triggerLabel={triggerLabel} title={title} description={description} confirmLabel={confirmLabel} triggerVariant="secondary" size="md">
            {mode ? <input type="hidden" name="mode" value={mode} /> : null}
        </ConfirmFormAction>
        <SaveNote error={state.error} saved={state.done} savedText="Done." />
    </>;
}
