'use client';

import { useState, useEffect } from "react";
import { FormButton, FormDialog } from "@/components/form";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ContactData } from "./contact-form";

interface CrmMergeDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    localContact?: Partial<ContactData> | null; // Null if new contact
    remoteData: any;
    duplicateOf?: { id: string, name: string | null } | null;
    onConfirm: (mergedData: any, action: 'create' | 'update') => void;
}

// Field definitions for the UI
const MERGE_FIELDS = [
    { key: 'name', label: 'Name' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'leadGoal', label: 'Goal' },
    { key: 'leadPriority', label: 'Priority' },
    { key: 'leadStatus', label: 'Status' },
    { key: 'requirementStatus', label: 'Req. Status' },
    { key: 'requirementMinPrice', label: 'Min Price' },
    { key: 'requirementMaxPrice', label: 'Max Price' },
    { key: 'requirementBedrooms', label: 'Bedrooms' },
    { key: 'requirementDistrict', label: 'District' },
    { key: 'requirementCondition', label: 'Condition' },
    { key: 'requirementPropertyTypes', label: 'Property Types', isArray: true },
    { key: 'requirementOtherDetails', label: 'Notes' },
];

export function CrmMergeDialog({ open, onOpenChange, localContact, remoteData, duplicateOf, onConfirm }: CrmMergeDialogProps) {
    // State to track which source to use for each field: 'local' | 'remote'
    // For arrays, maybe we allow 'merge'? For now, strictly 'local' vs 'remote'
    const [selection, setSelection] = useState<Record<string, 'local' | 'remote'>>({});

    // Initialize selection
    useEffect(() => {
        if (!open) return;

        const initialSelection: Record<string, 'local' | 'remote'> = {};
        MERGE_FIELDS.forEach(field => {
            // Default to remote if local is empty/null, otherwise keep local (safe default)
            const localVal = localContact?.[field.key as keyof ContactData];
            const remoteVal = remoteData[field.key];

            // If we are creating new (no localContact), always remote
            if (!localContact) {
                initialSelection[field.key] = 'remote';
            } else {
                // If local is missing but remote exists, take remote
                if ((!localVal || (Array.isArray(localVal) && localVal.length === 0)) && remoteVal) {
                    initialSelection[field.key] = 'remote';
                } else {
                    initialSelection[field.key] = 'local';
                }
            }
        });
        setSelection(initialSelection);
    }, [open, localContact, remoteData]);

    const handleToggle = (key: string, source: 'local' | 'remote') => {
        setSelection(prev => ({ ...prev, [key]: source }));
    };

    const handleConfirm = () => {
        const finalData: any = { ...localContact }; // Start with local

        Object.entries(selection).forEach(([key, source]) => {
            if (source === 'remote') {
                finalData[key] = remoteData[key];
            }
            // If source is local, it's already in finalData (or we might need to be explicit if localContact was partial)
            else if (source === 'local' && localContact) {
                finalData[key] = localContact[key as keyof ContactData];
            }
        });

        // Always merge payload metadata if available
        if (remoteData.payload) {
            finalData.payload = { ...(localContact?.payload as object || {}), ...remoteData.payload };
        }

        onConfirm(finalData, duplicateOf ? 'update' : 'create');
    };

    return (
        <FormDialog
            open={open}
            onOpenChange={onOpenChange}
            wide
            title="Import from old CRM"
            description={duplicateOf ? "Select the fields to update." : "Review and select data to import."}
            actions={
                <>
                    <FormButton variant="ghost" onClick={() => onOpenChange(false)}>Cancel</FormButton>
                    <FormButton variant="primary" onClick={handleConfirm}>Import</FormButton>
                </>
            }
        >
                {duplicateOf && (
                    <div className="rounded-lg bg-form-notice-bg text-form-notice p-3 text-sm">
                        <div className="font-medium">Possible duplicate</div>
                        <div>This lead matches {duplicateOf.name || "an existing contact"} by email or phone. Confirming updates that contact.</div>
                    </div>
                )}

                <div className="grid grid-cols-3 gap-4 rounded-md bg-form-soft p-2 text-xs font-medium text-form-muted">
                    <div>Field</div>
                    <div>In this app</div>
                    <div>In old CRM</div>
                </div>

                <div className="max-h-[50vh] overflow-y-auto">
                    <div className="space-y-1 p-2">
                        {MERGE_FIELDS.map(field => {
                            const localVal = localContact?.[field.key as keyof ContactData];
                            const remoteVal = remoteData[field.key];
                            const isSelectedRemote = selection[field.key] === 'remote';

                            // Format values for display
                            const fmt = (v: any) => {
                                if (Array.isArray(v)) return v.join(', ');
                                if (typeof v === 'boolean') return v ? 'Yes' : 'No';
                                if (!v) return <span className="text-form-muted italic">Empty</span>;
                                return String(v);
                            };

                            const isDiff = JSON.stringify(localVal) !== JSON.stringify(remoteVal);
                            const rowClass = isDiff ? "bg-form-soft" : "";

                            return (
                                <div key={field.key} className={`grid grid-cols-3 gap-4 items-center p-2 rounded-md border-b border-form-line last:border-0 ${rowClass}`}>
                                    <div className="text-sm text-form-muted">{field.label}</div>

                                    {/* Local Option */}
                                    <div
                                        className={`p-2 rounded cursor-pointer border ${selection[field.key] === 'local' ? 'border-form-line bg-form-added-bg' : 'border-transparent'}`}
                                        onClick={() => handleToggle(field.key, 'local')}
                                    >
                                        <div className="flex items-center gap-2">
                                            <Checkbox checked={selection[field.key] === 'local'} id={`local-${field.key}`} />
                                            <Label htmlFor={`local-${field.key}`} className="cursor-pointer truncate block w-full">
                                                {fmt(localVal)}
                                            </Label>
                                        </div>
                                    </div>

                                    {/* Remote Option */}
                                    <div
                                        className={`p-2 rounded cursor-pointer border ${selection[field.key] === 'remote' ? 'border-form-line bg-form-added-bg' : 'border-transparent'}`}
                                        onClick={() => handleToggle(field.key, 'remote')}
                                    >
                                        <div className="flex items-center gap-2">
                                            <Checkbox checked={selection[field.key] === 'remote'} id={`remote-${field.key}`} />
                                            <Label htmlFor={`remote-${field.key}`} className="cursor-pointer truncate block w-full">
                                                {fmt(remoteVal)}
                                            </Label>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
        </FormDialog>
    );
}
