'use client';

import { useEffect } from 'react';
import { ShieldCheck } from 'lucide-react';
import { SsoStatus } from '../_components/sso-status';

export default function SSOBridgePage() {
    useEffect(() => {
        // Notify the opener that we have established top-level context
        const notifyAndClose = async () => {
            if (window.opener) {
                // Small delay to ensure the human sees something (psychological) and browser registers interaction
                await new Promise(resolve => setTimeout(resolve, 800));
                window.opener.postMessage('bridge-ready', '*');
                window.close();
            } else {
                // Fallback
                window.location.href = '/';
            }
        };

        notifyAndClose();
    }, []);

    return (
        <SsoStatus
            tone="waiting"
            icon={<ShieldCheck className="h-8 w-8 animate-pulse text-form-muted" aria-hidden="true" />}
            title="Securing connection"
            body="Establishing a secure handshake with the application..."
        />
    );
}
