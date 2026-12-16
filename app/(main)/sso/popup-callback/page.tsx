'use client';

import { useEffect } from 'react';
import { SsoStatus } from '../_components/sso-status';

export default function PopupCallbackPage() {
    useEffect(() => {
        // Notify the opener that authentication is complete
        if (window.opener) {
            window.opener.postMessage('auth-success', '*');
            window.close();
        } else {
            // Fallback if not in a popup (e.g. user refreshed the popup manually)
            // Redirect to admin or show a message
            window.location.href = '/admin';
        }
    }, []);

    return (
        <SsoStatus tone="success" title="Authentication successful" body="Closing window..." />
    );
}
