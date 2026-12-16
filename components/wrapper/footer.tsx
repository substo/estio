"use client"
import { useState } from 'react';
import Link from 'next/link';
import { APP_NAME } from '@/components/app-logo';
import { subscribe } from '@/app/actions/subscription';
import { useBrandExperience } from '@/components/wrapper/brand-experience';
import { FormButton } from '@/components/form/button';

/** The marketing site footer: a short pitch, an email sign-up for product news, and the legal links. */
export default function Footer() {
    const brand = useBrandExperience();
    const [email, setEmail] = useState('');
    const [pending, setPending] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

    const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!email.trim()) return;
        setPending(true);
        setResult(null);
        try {
            const formData = new FormData();
            formData.append('email', email.trim());
            const response = await subscribe(null, formData);
            setResult({ ok: response.success, text: response.message });
            if (response.success) setEmail('');
        } catch {
            setResult({ ok: false, text: 'The sign-up did not go through. Try again later.' });
        } finally {
            setPending(false);
        }
    };

    if (brand === 'substo') return null;

    return (
        <footer className="fm-page" style={{ paddingBottom: '2rem' }}>
            <div className="fm-panel" style={{ gap: '1rem', padding: '1.5rem' }}>
                <div style={{ display: 'grid', gap: '0.25rem' }}>
                    <h2 className="fm-h3">Product news from {APP_NAME}</h2>
                    <p className="fm-meta">Get an email when something new ships. No other mail.</p>
                </div>
                <form onSubmit={onSubmit} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <input className="fm-field" style={{ flex: '1 1 14rem', width: 'auto' }} type="email" required autoComplete="email"
                        aria-label="Your email address" placeholder="Your email address" value={email} onChange={(e) => setEmail(e.target.value)} />
                    <FormButton type="submit" variant="primary" loading={pending}>Sign up</FormButton>
                </form>
                {result ? <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'fm-meta' : 'fm-note'}>{result.text}</p> : null}
            </div>
            <nav aria-label="Legal" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem 1.5rem' }}>
                <p className="fm-meta">&copy; {new Date().getFullYear()} Substo Digital. All rights reserved.</p>
                <div style={{ display: 'flex', gap: '1.25rem' }}>
                    <Link href="/terms-of-service" className="fm-link fm-meta">Terms of Service</Link>
                    <Link href="/privacy-policy" className="fm-link fm-meta">Privacy Policy</Link>
                </div>
            </nav>
        </footer>
    );
}
