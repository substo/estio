'use client';

import { useCrmRealm } from "../../_components/crm-realm";
import { crmContactTypeLabel, crmGoalLabel } from "@/lib/branding/crm-vocabulary";

import { StudioTime } from '@/app/(main)/studio/_components/studio-time';
import { LeadSourceBadge } from './lead-source-badge';
import { LeadScoreBadge } from './lead-score-badge';
import { Building2, MessageCircle, MoreHorizontal } from 'lucide-react';
import { FormButton } from '@/components/form/button';
import { EditContactDialog } from './edit-contact-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CONTACT_TYPE_CONFIG, DEFAULT_CONTACT_TYPE, isKnownContactType } from './contact-types';

interface PipelineCardProps {
    contact: any;
    leadSources: string[];
    isGoogleConnected: boolean;
    isGhlConnected: boolean;
    stages?: { value: string; label: string }[];
    onMove?: (contactId: string, stage: string) => void;
}

export function PipelineCard({ contact, leadSources, isGoogleConnected, isGhlConnected, stages = [], onMove }: PipelineCardProps) {
    const unreadCount = contact.conversations?.[0]?.unreadCount || 0;
    const contactType = isKnownContactType(contact.contactType) ? contact.contactType : DEFAULT_CONTACT_TYPE;
    const realm = useCrmRealm();
    const contactTypeLabel = crmContactTypeLabel(realm, contactType);

    return (
        <div className="fm-item cursor-grab active:cursor-grabbing group">
            
            <div className="flex justify-between items-start mb-2">
                <div className="font-semibold text-sm truncate pr-2" title={contact.name || 'Unnamed contact'}>
                    {contact.name || 'Unnamed contact'}
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                    {contact.leadPriority === 'High' && (
                        <span className="fm-tag fm-tag--warn" title="High priority">High</span>
                    )}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <FormButton variant="ghost" size="icon-sm" aria-label={`Actions for ${contact.name || 'contact'}`}>
                                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </FormButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-[200px]">
                            {/* Render Edit Dialog cleanly from Dropdown without nesting issues */}
                            <EditContactDialog
                                contact={contact}
                                leadSources={leadSources}
                                isGoogleConnected={isGoogleConnected}
                                isGhlConnected={isGhlConnected}
                            />
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            <div className="text-xs text-muted-foreground flex flex-col gap-1.5 mb-3">
                {contact.phone && (
                    <div className="truncate">{contact.phone}</div>
                )}
                {contact.leadGoal && (
                    <div className="flex items-center gap-1 text-[11px] font-medium text-foreground/80">
                        <Building2 className="h-3 w-3" /> 
                        {crmGoalLabel(realm, contact.leadGoal)}
                        {realm === "estio" && contact.requirementStatus && <span className="text-muted-foreground font-normal">({contact.requirementStatus})</span>}
                    </div>
                )}
            </div>

            <div className="flex justify-between items-end mt-2 pt-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="fm-tag">{contactTypeLabel}</span>
                    {contact.leadSource && <LeadSourceBadge source={contact.leadSource} size="xs" />}
                    
                    {unreadCount > 0 && (
                        <div className="fm-tag" title={`${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}`}>
                            <MessageCircle className="h-2.5 w-2.5 mr-0.5" />
                            {unreadCount}
                        </div>
                    )}
                </div>

                <div className="flex flex-col items-end gap-1 flex-shrink-0">
                    <LeadScoreBadge score={contact.leadScore ?? 0} />
                    <span className="fm-meta">
                        {contact.updatedAt ? <StudioTime value={contact.updatedAt} style="date" /> : null}
                    </span>
                </div>
            </div>

            {onMove && stages.length > 0 ? (
                <label className="fm-label">
                    <span className="fm-sr">Move {contact.name || 'contact'} to stage</span>
                    <select
                        className="fm-field"
                        value={contact.leadStage || 'Unassigned'}
                        onChange={(e) => onMove(contact.id, e.target.value)}
                        aria-label={`Move ${contact.name || 'contact'} to stage`}
                    >
                        {stages.map((stage) => <option key={stage.value} value={stage.value}>Move to: {stage.label}</option>)}
                    </select>
                </label>
            ) : null}
        </div>
    );
}
