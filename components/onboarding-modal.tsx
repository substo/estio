'use client';

import { useState, useTransition } from 'react';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { completeUserProfile } from '@/app/(main)/admin/profile-actions';

interface OnboardingModalProps {
    existingData?: {
        firstName: string;
        lastName: string;
        timeZone: string;
    };
}

export function OnboardingModal({ existingData }: OnboardingModalProps) {
    const [open, setOpen] = useState(true);
    const [isPending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);

    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setError(null);

        const formData = new FormData(e.currentTarget);

        startTransition(async () => {
            const result = await completeUserProfile(formData);
            if (result.success) {
                setOpen(false);
            } else {
                setError(result.error || 'Failed to update profile');
            }
        });
    };

    return (
        <Dialog open={open} onOpenChange={() => { }}>
            <DialogContent className="sm:max-w-md" onPointerDownOutside={(e) => e.preventDefault()}>
                <DialogHeader>
                    <DialogTitle>Complete your profile</DialogTitle>
                    <DialogDescription>
                        Please provide your details to get started. This information helps your team identify you.
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="firstName">First name *</Label>
                            <Input
                                id="firstName"
                                name="firstName"
                                placeholder="John"
                                defaultValue={existingData?.firstName}
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="lastName">Last name *</Label>
                            <Input
                                id="lastName"
                                name="lastName"
                                placeholder="Doe"
                                defaultValue={existingData?.lastName}
                                required
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="timeZone">Time zone *</Label>
                        <Input
                            id="timeZone"
                            name="timeZone"
                            placeholder="For example, Europe/Nicosia"
                            defaultValue={existingData?.timeZone}
                            list="onboarding-common-timezones"
                            required
                        />
                        <datalist id="onboarding-common-timezones">
                            <option value="Europe/Nicosia" />
                            <option value="Europe/Athens" />
                            <option value="Europe/London" />
                            <option value="UTC" />
                            <option value="Asia/Dubai" />
                            <option value="America/New_York" />
                        </datalist>
                    </div>

                    {error && (
                        <p className="text-sm text-form-danger">{error}</p>
                    )}

                    <Button type="submit" className="w-full" disabled={isPending}>
                        {isPending ? 'Saving...' : 'Save & continue'}
                    </Button>
                </form>
            </DialogContent>
        </Dialog>
    );
}
