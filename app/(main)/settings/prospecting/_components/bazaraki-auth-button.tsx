'use client';

import { useState } from 'react';
import { FormButton } from '@/components/form/button';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

interface BazarakiAuthButtonProps {
    credentialId: string;
    phone: string;
    onSuccess?: () => void;
}

export function BazarakiAuthButton({ credentialId, phone, onSuccess }: BazarakiAuthButtonProps) {
    const [loading, setLoading] = useState(false);
    const [statusMessage, setStatusMessage] = useState('');
    const [qrCodeData, setQrCodeData] = useState<string | null>(null);
    const [errorDetails, setErrorDetails] = useState<string | null>(null);
    const router = useRouter();

    const handleAuth = async () => {
        if (!phone) {
            setErrorDetails('A phone number is required. Save the account first.');
            return;
        }

        try {
            setLoading(true);
            setQrCodeData(null);
            setErrorDetails(null);
            setStatusMessage('Connecting to server...');

            const res = await fetch('/api/admin/bazaraki-auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credentialId, phone }),
            });

            if (!res.body) throw new Error('ReadableStream not supported by browser.');

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            
            let done = false;
            while (!done) {
                const { value, done: readerDone } = await reader.read();
                done = readerDone;
                if (value) {
                    const chunk = decoder.decode(value);
                    const lines = chunk.split('\n');
                    
                    for (const line of lines) {
                        if (line.startsWith('data: ')) {
                            try {
                                const data = JSON.parse(line.replace('data: ', ''));
                                
                                if (data.message) setStatusMessage(data.message);
                                
                                if (data.status === 'qr_ready' && data.qrCode) {
                                    setQrCodeData(data.qrCode);
                                } else if (data.status === 'error') {
                                    const errMsg = data.error || 'Unknown error';
                                    const debugHtml = data.debugHtml || '';
                                    setErrorDetails(`${errMsg}\n\n--- Debug HTML ---\n${debugHtml}`);
                                    setLoading(false);
                                } else if (data.status === 'success') {
                                    toast.success('Successfully authenticated with Bazaraki! Session state saved.');
                                    if (onSuccess) {
                                        onSuccess();
                                    } else {
                                        setLoading(false);
                                        router.refresh();
                                    }
                                    return; // exit loop cleanly before unmount
                                }
                            } catch (e) {
                                console.error('Failed to parse stream chunk', line);
                            }
                        }
                    }
                }
            }
        } catch (e: any) {
            setErrorDetails(`Client error: ${e.message}`);
            setLoading(false);
        }
    };

    return (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
            {!qrCodeData ? (
                <div className="fm-set-row">
                    <p className="fm-meta fm-set-text">Starts a background browser. Bazaraki then shows a QR code here for you to scan with your phone.</p>
                    <FormButton variant="primary" onClick={handleAuth} loading={loading} disabled={!phone}>
                        {loading ? 'Connecting…' : 'Make a WhatsApp QR code'}
                    </FormButton>
                </div>
            ) : (
                <div className="fm-panel" style={{ justifyItems: 'center' }}>
                    <p className="fm-h4">Scan the QR code with your phone camera</p>
                    {/* The code must stay black on white in both themes, or phones cannot read it. */}
                    <img src={qrCodeData} alt="QR code to sign in to Bazaraki" className="h-64 w-64 rounded bg-white p-2" />
                    <p className="fm-meta" style={{ textAlign: 'center', maxWidth: '24rem' }}>
                        Tap the link on your phone, then press Send in WhatsApp. Keep this page open. It waits up to 90 seconds for approval.
                    </p>
                </div>
            )}

            {statusMessage && <p role="status" className="fm-set-status">{statusMessage}</p>}

            {errorDetails && (
                <div role="alert" className="fm-panel fm-panel--danger">
                    <p className="fm-h4">Sign-in failed</p>
                    <pre className="fm-meta" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '16rem', overflowY: 'auto', color: 'inherit' }}>{errorDetails}</pre>
                </div>
            )}
        </div>
    );
}
