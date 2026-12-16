'use client';

import { useCrmRealm } from '../../_components/crm-realm';
import { crmStageLabel } from '@/lib/branding/crm-vocabulary';
import { useState, useOptimistic, useTransition, useEffect } from 'react';
import { LEAD_STAGES } from './contact-types';
import { PipelineCard } from './pipeline-card';
import { updateContactStage } from '../actions';
import { ContactData } from './contact-form';
import { useToast } from '@/components/ui/use-toast';

interface PipelineBoardProps {
    contacts: any[]; // Matches the shape passed down from page.tsx 
    stageCounts?: { leadStage: string | null; _count: number }[] | null;
    leadSources: string[];
    isGoogleConnected: boolean;
    isGhlConnected: boolean;
}

export function PipelineBoard({ contacts, stageCounts, leadSources, isGoogleConnected, isGhlConnected }: PipelineBoardProps) {
    const realm = useCrmRealm();
    const [isPending, startTransition] = useTransition();
    const { toast } = useToast();

    // Use optimistic state for instant UI feedback on drop 
    const [optimisticContacts, setOptimisticContacts] = useOptimistic(
        contacts,
        (state: any[], update: { id: string; newStage: string }) => {
            return state.map(contact => 
                contact.id === update.id 
                    ? { ...contact, leadStage: update.newStage } 
                    : contact
            );
        }
    );

    // Group contacts by stage
    const grouped = LEAD_STAGES.reduce((acc, stage) => {
        acc[stage] = optimisticContacts.filter((c: any) => (c.leadStage || 'Unassigned') === stage);
        return acc;
    }, {} as Record<string, any[]>);

    const stageTotal = (stage: string, shown: number) => {
        const total = stageCounts?.find((c) => (c.leadStage || 'Unassigned') === stage)?._count;
        return total !== undefined && total !== shown ? `${shown} of ${total}` : String(shown);
    };

    const handleDragStart = (e: React.DragEvent<HTMLDivElement>, contactId: string) => {
        e.dataTransfer.setData('contactId', contactId);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e: React.DragEvent<HTMLElement>) => {
        e.preventDefault(); // allow drop
        e.dataTransfer.dropEffect = 'move';
    };

    const moveContact = (contactId: string, targetStage: string) => {
        const draggedContact = optimisticContacts.find(c => c.id === contactId);
        // Skip if dropping in the same stage
        if (draggedContact && (draggedContact.leadStage || 'Unassigned') === targetStage) return;

        // The optimistic stage holds until the server answers; if the save fails it returns to the old stage.
        startTransition(async () => {
            setOptimisticContacts({ id: contactId, newStage: targetStage });
            try {
                const result = await updateContactStage(contactId, targetStage);
                if (!result.success) {
                    toast({ title: "Could not move contact", description: result.error || "Try again.", variant: "destructive" });
                }
            } catch (err) {
                console.error('Failed to update contact stage:', err);
                toast({ title: "Could not move contact", description: "The change was not saved. Try again.", variant: "destructive" });
            }
        });
    };

    const handleDrop = (e: React.DragEvent<HTMLElement>, targetStage: string) => {
        e.preventDefault();
        const contactId = e.dataTransfer.getData('contactId');
        if (!contactId) return;
        moveContact(contactId, targetStage);
    };

    return (
        <div className="flex gap-4 overflow-x-auto pb-4 min-h-[65vh]" aria-busy={isPending || undefined}>
            {LEAD_STAGES.map(stage => (
                <section
                    key={stage}
                    aria-label={`${crmStageLabel(realm, stage)}, ${grouped[stage].length} contacts`}
                    className="fm-column flex-shrink-0 w-[300px] content-start"
                    onDragOver={handleDragOver}
                    onDrop={(e) => handleDrop(e, stage)}
                >
                    <div className="fm-column-head">
                        <h2 className="fm-h4">{crmStageLabel(realm, stage)}</h2>
                        <span className="fm-tag">{stageTotal(stage, grouped[stage].length)}</span>
                    </div>

                    <div className="flex flex-col gap-3 overflow-y-auto max-h-[70vh]">
                        {grouped[stage].map(contact => (
                            <div
                                key={contact.id}
                                draggable
                                onDragStart={(e) => handleDragStart(e, contact.id)}
                            >
                                <PipelineCard
                                    contact={contact}
                                    leadSources={leadSources}
                                    isGoogleConnected={isGoogleConnected}
                                    isGhlConnected={isGhlConnected}
                                    stages={LEAD_STAGES.map((value) => ({ value, label: crmStageLabel(realm, value) }))}
                                    onMove={moveContact}
                                />
                            </div>
                        ))}
                        {grouped[stage].length === 0 && (
                            <p className="fm-meta p-2">No contacts in this stage. Drag a card here, or use Move to on a card.</p>
                        )}
                    </div>
                </section>
            ))}
        </div>
    );
}
