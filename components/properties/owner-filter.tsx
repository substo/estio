'use client';

import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** Pick a property owner (a contact with the owner role). `selectedId` is the contact id in the URL. */
export function OwnerFilter({ owners, selectedId, onChange, className }: {
    owners: { id: string; name: string }[];
    selectedId: string | null;
    onChange: (ownerId: string | null) => void;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    const selected = owners.find((o) => o.id === selectedId);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={open}
                    aria-label="Owner"
                    className={cn('h-10 w-full justify-between text-xs font-normal', !selectedId && 'text-muted-foreground', className)}
                >
                    <span className="truncate">{selected ? selected.name : selectedId ? 'Owner not found' : 'Any owner'}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[14rem] p-0" align="start">
                <Command>
                    <CommandInput placeholder="Search owner" />
                    <CommandList>
                        <CommandEmpty>{owners.length === 0 ? 'No property has an owner yet.' : 'No owner found.'}</CommandEmpty>
                        <CommandGroup>
                            <CommandItem value="any owner" onSelect={() => { onChange(null); setOpen(false); }}>
                                <Check className={cn('mr-2 h-4 w-4', selectedId ? 'opacity-0' : 'opacity-100')} aria-hidden="true" />
                                Any owner
                            </CommandItem>
                            {owners.map((owner) => (
                                <CommandItem key={owner.id} value={`${owner.name} ${owner.id}`} onSelect={() => { onChange(owner.id === selectedId ? null : owner.id); setOpen(false); }}>
                                    <Check className={cn('mr-2 h-4 w-4', selectedId === owner.id ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                                    <span className="truncate">{owner.name}</span>
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
