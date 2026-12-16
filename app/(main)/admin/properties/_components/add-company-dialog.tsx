'use client';

import { useState, useEffect, useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Plus } from 'lucide-react';
import { FormButton, FormDialog, FormScope } from '@/components/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createCompany } from '../../contacts/actions';
import { useToast } from '@/components/ui/use-toast';

function SubmitButton() {
    const { pending } = useFormStatus();

    return (
        <FormButton type="submit" variant="primary" loading={pending}>
            Add company
        </FormButton>
    );
}

interface AddCompanyDialogProps {
    locationId: string;
    type?: string;
    onSuccess?: (company: { id: string; name: string }) => void;
}

export function AddCompanyDialog({ locationId, type = 'Management', onSuccess }: AddCompanyDialogProps) {
    const [open, setOpen] = useState(false);
    const [state, formAction] = useActionState(createCompany, {
        message: '',
        errors: {},
        success: false,
    });
    const { toast } = useToast();

    useEffect(() => {
        if (state.success && state.company && open) {
            setOpen(false);
            toast({
                title: 'Success',
                description: 'Company created successfully.',
            });
            if (onSuccess) {
                onSuccess(state.company);
            }
        } else if (state.message && !state.success && open) {
            toast({
                title: 'Error',
                description: state.message,
                variant: 'destructive',
            });
        }
    }, [state, toast, open, onSuccess]);

    return (
        <>
            <FormButton variant="secondary" size="icon" type="button" aria-label={`Add ${type.toLowerCase()} company`} onClick={() => setOpen(true)} icon={<Plus className="h-4 w-4" aria-hidden="true" />} />
            <FormDialog open={open} onOpenChange={setOpen} title={`Add ${type.toLowerCase()} company`} description="Create a new company record.">
                <FormScope>
                    <form action={formAction} onSubmit={(e) => e.stopPropagation()} className="grid gap-4">
                        <input type="hidden" name="locationId" value={locationId} />
                        <input type="hidden" name="type" value={type} />

                            <div className="grid gap-1.5">
                                <Label htmlFor="name">Name</Label>
                                <div>
                                    <Input id="name" name="name" required />
                                    {state.errors?.name && <p className="text-form-danger text-xs mt-1">{state.errors.name.join(', ')}</p>}
                                </div>
                            </div>

                            <div className="grid gap-1.5">
                                <Label htmlFor="email">Email</Label>
                                <div>
                                    <Input id="email" name="email" type="email" />
                                    {state.errors?.email && <p className="text-form-danger text-xs mt-1">{state.errors.email.join(', ')}</p>}
                                </div>
                            </div>

                            <div className="grid gap-1.5">
                                <Label htmlFor="phone">Phone</Label>
                                <div>
                                    <Input id="phone" name="phone" type="tel" />
                                    {state.errors?.phone && <p className="text-form-danger text-xs mt-1">{state.errors.phone.join(', ')}</p>}
                                </div>
                            </div>

                            <div className="grid gap-1.5">
                                <Label htmlFor="website">Website</Label>
                                <div>
                                    <Input id="website" name="website" type="url" placeholder="https://" />
                                    {state.errors?.website && <p className="text-form-danger text-xs mt-1">{state.errors.website.join(', ')}</p>}
                                </div>
                            </div>

                        <div className="fm-dialog-actions">
                            <FormButton variant="ghost" onClick={() => setOpen(false)}>Cancel</FormButton>
                            <SubmitButton />
                        </div>
                    </form>
                </FormScope>
            </FormDialog>
        </>
    );
}
