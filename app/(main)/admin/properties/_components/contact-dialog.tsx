'use client';

import { useState, useEffect, useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Plus, Pencil } from 'lucide-react';
import { FormButton, FormDialog, FormScope } from '@/components/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from "@/components/ui/textarea";
import { createContact, updateContact } from '../../contacts/actions';
import { useToast } from '@/components/ui/use-toast';

function SubmitButton({ isEditing }: { isEditing: boolean }) {
    const { pending } = useFormStatus();

    return (
        <FormButton type="submit" variant="primary" loading={pending}>
            {isEditing ? 'Save changes' : 'Add contact'}
        </FormButton>
    );
}

interface ContactDialogProps {
    locationId: string;
    roleName?: string;
    contactType?: string;
    roleType?: 'property' | 'company';
    roleValue?: string;
    entityId?: string | null;
    entityIds?: string[];
    disabled?: boolean;
    contact?: { id: string; name: string; email?: string | null; phone?: string | null; message?: string | null };
    onSuccess?: (contact: { id: string; name: string; email?: string | null; phone?: string | null; message?: string | null }) => void;
    trigger?: React.ReactNode;
}

export function ContactDialog({
    locationId,
    roleName = 'Contact',
    contactType,
    roleType,
    roleValue,
    entityId,
    entityIds,
    disabled = false,
    contact,
    onSuccess,
    trigger
}: ContactDialogProps) {
    const [open, setOpen] = useState(false);
    const isEditing = !!contact;
    const resolvedRoleValue = roleValue || (roleName ? roleName.toLowerCase() : undefined);

    const action = isEditing ? updateContact : createContact;

    // @ts-ignore
    const [state, formAction] = useActionState(action, {
        message: '',
        errors: {},
        success: false,
    });
    const { toast } = useToast();

    useEffect(() => {
        if (state.success && open) {
            // @ts-ignore
            if (state.contact) {
                setOpen(false);
                toast({
                    title: 'Success',
                    description: `${roleName} ${isEditing ? 'updated' : 'created'} successfully.`,
                });
                if (onSuccess) {
                    // @ts-ignore
                    onSuccess(state.contact);
                }
            }
        } else if (state.message && !state.success && open) {
            toast({
                title: 'Error',
                description: state.message,
                variant: 'destructive',
            });
        }
    }, [state, toast, open, onSuccess, roleName, isEditing]);

    const lowerRole = roleName.toLowerCase();
    const title = isEditing ? `Edit ${lowerRole}` : `Add ${lowerRole}`;

    return (
        <>
            {trigger ? (
                <span className="contents" onClick={() => { if (!disabled) setOpen(true); }}>{trigger}</span>
            ) : (
                <FormButton variant="secondary" size="icon" type="button" disabled={disabled} aria-label={title} onClick={() => setOpen(true)} icon={<Plus className="h-4 w-4" aria-hidden="true" />} />
            )}
            <FormDialog
                open={open}
                onOpenChange={setOpen}
                title={title}
                description={isEditing ? `Update details for this ${lowerRole}.` : `Create a new contact record for this ${lowerRole}.`}
            >
                <FormScope>
                    <form action={formAction} onSubmit={(e) => e.stopPropagation()} className="grid gap-4">
                            <input type="hidden" name="locationId" value={locationId} />
                            {isEditing && <input type="hidden" name="contactId" value={contact.id} />}
                            {contactType && <input type="hidden" name="contactType" value={contactType} />}
                            {roleType && <input type="hidden" name="roleType" value={roleType} />}
                            {resolvedRoleValue && <input type="hidden" name="roleName" value={resolvedRoleValue} />}
                            {entityId && <input type="hidden" name="entityId" value={entityId} />}
                            {entityIds && entityIds.length > 0 && (
                                <input type="hidden" name="entityIds" value={JSON.stringify(entityIds)} />
                            )}

                            <div className="grid gap-1.5">
                                <Label htmlFor="name">Name</Label>
                                <div>
                                    <Input id="name" name="name" required defaultValue={contact?.name} />
                                    {state.errors?.name && <p className="text-form-danger text-xs mt-1">{state.errors.name.join(', ')}</p>}
                                </div>
                            </div>

                            <div className="grid gap-1.5">
                                <Label htmlFor="email">Email</Label>
                                <div>
                                    <Input id="email" name="email" type="email" defaultValue={contact?.email || ''} />
                                    {state.errors?.email && <p className="text-form-danger text-xs mt-1">{state.errors.email.join(', ')}</p>}
                                </div>
                            </div>

                            <div className="grid gap-1.5">
                                <Label htmlFor="phone">Phone</Label>
                                <div>
                                    <Input id="phone" name="phone" type="tel" defaultValue={contact?.phone || ''} />
                                    {state.errors?.phone && <p className="text-form-danger text-xs mt-1">{state.errors.phone.join(', ')}</p>}
                                </div>
                            </div>

                            <div className="grid gap-1.5">
                                <Label htmlFor="message">Notes or company</Label>
                                <div>
                                    <Textarea
                                        id="message"
                                        name="message"
                                        defaultValue={contact?.message || ''}
                                        className="min-h-[100px]"
                                        placeholder="Add company details or general notes here..."
                                    />
                                </div>
                            </div>


                        <div className="fm-dialog-actions">
                            <FormButton variant="ghost" onClick={() => setOpen(false)}>Cancel</FormButton>
                            <SubmitButton isEditing={isEditing} />
                        </div>
                    </form>
                </FormScope>
            </FormDialog>
        </>
    );
}
