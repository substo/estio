"use client";

import { useActionState, useId, useState } from "react";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { FormDialog } from "@/components/form/overlays";
import { StateTag } from "../_components/settings-ui";
import { SaveNote } from "../_components/settings-controls";
import type { AiProviderActionState } from "./ai-provider-actions";

/** One key for the Location: "Saved" with Replace, Test and Disconnect when it exists; a key box when it does not. The saved key never reaches the browser. */
export function LocationAiKeyForm({
    provider,
    hasKey,
    action,
}: {
    provider: "Gemini" | "OpenAI API";
    hasKey: boolean;
    action: (state: AiProviderActionState, data: FormData) => Promise<AiProviderActionState>;
}) {
    const [state, formAction, pending] = useActionState(action, {});
    const [replacing, setReplacing] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const formId = useId();
    const showBox = !hasKey || replacing;
    return (
        <form id={formId} action={formAction} style={{ display: "grid", gap: "1rem" }}>
            <div className="fm-set-row">
                <div className="fm-set-text">
                    <p className="fm-h4">{provider} key</p>
                    <p className="fm-meta">{hasKey ? "Saved. It is encrypted and never shown again." : "Not connected yet."}</p>
                </div>
                <div className="fm-set-control">
                    <StateTag on={hasKey} onLabel="Connected" offLabel="Not connected" />
                    {hasKey && !replacing ? <>
                        <FormButton type="submit" name="operation" value="test" variant="secondary" size="sm" loading={pending}>Test connection</FormButton>
                        <FormButton variant="secondary" size="sm" onClick={() => setReplacing(true)}>Replace</FormButton>
                        <FormButton variant="ghost" size="sm" onClick={() => setConfirming(true)}>Disconnect</FormButton>
                    </> : null}
                </div>
            </div>
            {showBox ? <>
                <Field label={hasKey ? `New ${provider} key` : `${provider} key`}>
                    <input className="fm-field" name="apiKey" type="password" autoComplete="off" spellCheck={false} placeholder="Paste the key here" />
                </Field>
                <div className="fm-set-actions">
                    <FormButton type="submit" name="operation" value="save" variant="primary" loading={pending}>{pending ? "Testing…" : hasKey ? "Replace and test" : "Save and test"}</FormButton>
                    {replacing ? <FormButton variant="ghost" onClick={() => setReplacing(false)}>Cancel</FormButton> : null}
                </div>
            </> : null}
            <SaveNote error={state.error} saved={Boolean(state.message)} savedText={state.message} />
            <FormDialog open={confirming} onOpenChange={next => { if (!pending) setConfirming(next); }} title={`Disconnect ${provider}?`}
                description={`The saved key is deleted. Anything that uses ${provider} moves to the next connection in your AI order, or stops if nothing else can run it.`}
                actions={<>
                    <FormButton variant="secondary" disabled={pending} onClick={() => setConfirming(false)}>Keep it</FormButton>
                    <FormButton type="submit" form={formId} name="operation" value="remove" variant="danger" loading={pending} onClick={() => setTimeout(() => setConfirming(false), 0)}>Disconnect</FormButton>
                </>}>{null}</FormDialog>
        </form>
    );
}
