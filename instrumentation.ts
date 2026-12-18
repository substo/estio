function resolveProcessRole(): 'web' | 'scrape-worker' | 'all' {
    const explicitRole = process.env.PROCESS_ROLE?.trim();
    if (explicitRole === 'web' || explicitRole === 'scrape-worker' || explicitRole === 'all') {
        return explicitRole;
    }
    return process.env.NODE_ENV === 'production' ? 'web' : 'all';
}

export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs') {
        const { installProcessDiagnostics } = await import('@/lib/ops/process-diagnostics');
        installProcessDiagnostics();
        const processRole = resolveProcessRole();
        console.log(`[QueueBootstrap] Initializing workers for role=${processRole}`);

        if (processRole !== 'scrape-worker') {
            try {
                const { initWhatsAppLidResolveWorker } = await import('@/lib/queue/whatsapp-lid-resolve');
                await initWhatsAppLidResolveWorker();
            } catch (err) {
                console.error('[QueueBootstrap] Failed to initialize WhatsApp LID worker:', err);
            }

            try {
                const { initWhatsAppOutboundWorker } = await import('@/lib/queue/whatsapp-outbound');
                await initWhatsAppOutboundWorker();
            } catch (err) {
                console.error('[QueueBootstrap] Failed to initialize WhatsApp outbound worker:', err);
            }

            try {
                const { initSmsRelayOutboxWorker } = await import('@/lib/queue/sms-relay-outbox');
                await initSmsRelayOutboxWorker();
            } catch (err) {
                console.error('[QueueBootstrap] Failed to initialize SMS Relay worker:', err);
            }

            try {
                const { initPasteLeadPropertyImportWorker } = await import('@/lib/queue/paste-lead-property-import');
                await initPasteLeadPropertyImportWorker();
            } catch (err) {
                console.error('[QueueBootstrap] Failed to initialize Paste Lead property import worker:', err);
            }

            try {
                const { initContactClassificationWorker } = await import('@/lib/queue/contact-classification');
                await initContactClassificationWorker();
            } catch (err) {
                console.error('[QueueBootstrap] Failed to initialize contact classification worker:', err);
            }
        }

        if (processRole === 'scrape-worker' || processRole === 'all') {
            try {
                const { initScrapingWorker } = await import('@/lib/queue/scraping-queue');
                await initScrapingWorker();
            } catch (err) {
                console.error('[QueueBootstrap] Failed to initialize scraping worker:', err);
            }
        } else {
            console.log('[QueueBootstrap] Scraping worker disabled for this process role');
        }
    }
}

// Keep error evidence independent of request paths, headers, payloads and messages.
export const onRequestError: import("next").Instrumentation.onRequestError = (_error, request, context) => {
    const host = String(request.headers.host || "").toLowerCase().split(":")[0];
    const site = /^(www\.)?estio\.co$/.test(host) ? "estio" : /^(www\.)?substo\.com$/.test(host) ? "substo" : "other";
    console.error("[health-error]", site, context.routeType);
};
