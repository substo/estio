import Link from 'next/link';
import { Settings } from 'lucide-react';
import { formButtonClass } from '@/components/form/button';

/** Prospecting is a split view that fills the shell's height on wide screens. On phones the page scrolls. */
export default function ProspectingLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="fm-frame flex h-full min-h-0 flex-col overflow-y-auto md:overflow-hidden">
            <header className="fm-page-head shrink-0 px-3 py-3 md:px-4">
                <div style={{ display: 'grid', gap: '0.15rem' }}>
                    <h1 className="fm-title fm-title--compact">Prospecting</h1>
                    <p className="fm-meta hidden lg:block">Find new sellers, check their listings and turn the good ones into contacts and properties.</p>
                </div>
                <Link href="/settings/prospecting" className={formButtonClass({ variant: 'surface', size: 'sm' })}>
                    <Settings className="h-4 w-4" aria-hidden="true" />
                    Settings
                </Link>
            </header>
            <div className="min-h-0 flex-1 md:overflow-hidden">{children}</div>
        </div>
    );
}
