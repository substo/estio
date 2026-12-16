'use client';

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { FormButton } from '@/components/form';
import { SsoStatus } from '../_components/sso-status';

function CheckPermissionsContent() {
    const searchParams = useSearchParams();
    const locationId = searchParams.get('locationId');

    const [status, setStatus] = useState<'checking' | 'authorized' | 'denied'>('checking');
    const [debugInfo, setDebugInfo] = useState<string[]>([]);

    useEffect(() => {
        // Prevent running if we are already done or checking is complete
        if (status !== 'checking') return;

        if (!locationId) {
            setStatus('denied');
            setDebugInfo(prev => [...prev, 'Error: Missing locationId in URL']);
            return;
        }

        const isIframe = window.location !== window.parent.location;
        if (!isIframe) {
            setDebugInfo(prev => [...prev, 'Warning: Not running in an iframe']);
        } else {
            setDebugInfo(prev => [...prev, 'Status: Running in iframe']);
        }

        // Timeout to prevent infinite loading
        const timeoutId = setTimeout(() => {
            if (status === 'checking') {
                console.warn('GHL postMessage timeout');
                setStatus('denied');
                setDebugInfo(prev => [...prev, 'Error: Timeout waiting for GHL context']);
            }
        }, 10000); // Increased to 10s

        const handleMessage = (event: MessageEvent) => {
            console.log('Received message:', event.data);
            setDebugInfo(prev => [...prev, `Msg: ${JSON.stringify(event.data).slice(0, 100)}`]);

            const data = event.data;

            // Check for user data response
            // We accept any object that has role/type OR is a known GHL response wrapper
            if (data) {
                // Direct object (as per some docs)
                if (data.type === 'agency' || data.type === 'account' || data.role) {
                    processUserData(data);
                    return;
                }

                // Wrapped object (common pattern)
                if (data.data && (data.data.type === 'agency' || data.data.type === 'account' || data.data.role)) {
                    processUserData(data.data);
                    return;
                }

                // Another wrapper pattern
                if (data.message === 'USER_DATA' && data.payload) {
                    processUserData(data.payload);
                    return;
                }
            }
        };

        const processUserData = (data: any) => {
            const userRole = data.role?.toLowerCase();
            const userType = data.type?.toLowerCase();

            setDebugInfo(prev => [...prev, `Found User: Role=${userRole}, Type=${userType}`]);

            const isAgencyUser = userType === 'agency';
            const isAdmin = userRole === 'admin';

            if (isAgencyUser || isAdmin) {
                setStatus('authorized');
                const oauthUrl = `/api/oauth/start?locationId=${locationId}`;
                window.location.href = oauthUrl;
            } else {
                setStatus('denied');
            }
            clearTimeout(timeoutId);
        };

        window.addEventListener('message', handleMessage);

        // Request user data from GHL parent
        // Try multiple known message formats
        setDebugInfo(prev => [...prev, 'Sending REQUEST_USER_DATA...']);
        window.parent.postMessage({ message: "REQUEST_USER_DATA" }, "*");
        window.parent.postMessage("REQUEST_USER_DATA", "*");

        return () => {
            window.removeEventListener('message', handleMessage);
            clearTimeout(timeoutId);
        };
    }, [locationId, status]);

    if (status === 'checking') {
        return (
            <SsoStatus
                tone="waiting"
                title="Checking permissions…"
                body="Checking that you can install this app."
                debugInfo={debugInfo}
            />
        );
    }

    if (status === 'authorized') {
        return <SsoStatus tone="success" title="Authorised" body="Opening the installer…" />;
    }

    return (
        <SsoStatus
            tone="error"
            title="Access denied"
            body={
                <>
                    This application has not been installed for this location yet.
                    Only <strong>admins</strong> can perform the initial setup.
                </>
            }
            actions={
                <>
                    <FormButton variant="primary" onClick={() => window.location.reload()}>
                        Try again
                    </FormButton>
                    <FormButton
                        variant="ghost"
                        onClick={() => window.location.href = `/api/oauth/start?locationId=${locationId}`}
                    >
                        I am an admin (continue setup)
                    </FormButton>
                    <p className="fm-meta">
                        If you are not an admin, the setup will fail at the next step.
                    </p>
                </>
            }
            debugInfo={debugInfo}
        />
    );
}

export default function CheckPermissionsPage() {
    return (
        <Suspense fallback={<SsoStatus tone="waiting" title="Loading…" />}>
            <CheckPermissionsContent />
        </Suspense>
    );
}
