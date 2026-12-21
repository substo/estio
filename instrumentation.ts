function resolveProcessRole() {
    const explicitRole = process.env.PROCESS_ROLE?.trim();
    if (explicitRole === 'crm-worker' || explicitRole === 'web' || explicitRole === 'scrape-worker' || explicitRole === 'all') {
        return explicitRole;
    }
    return process.env.NODE_ENV === 'production' ? 'web' : 'all';
}

export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs') {
        const { installProcessDiagnostics } = await import('@/lib/ops/process-diagnostics');
        installProcessDiagnostics();
        if (process.env.DEARBUILD_REPORTED_SELECTION_ENABLED === "1") {
            const { installReportedIngress } = await import("@/lib/build/reported-ingress");
            installReportedIngress();
        }
        const processRole = resolveProcessRole();
        console.log(`[QueueBootstrap] Initializing workers for role=${processRole}`);

        if (processRole === 'crm-worker' || (processRole === 'all' && process.env.NODE_ENV !== 'production')) {
            const { startCrmConsumers } = await import('@/lib/queue/crm-consumers');
            await startCrmConsumers(processRole === 'crm-worker');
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
