'use client';

import { useState, useCallback, useEffect } from 'react';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, CheckCircle2, AlertTriangle, RefreshCw, Bug, ChevronDown, ChevronUp, Save } from 'lucide-react';
import { BazarakiAuthButton } from '@/app/(main)/settings/prospecting/_components/bazaraki-auth-button';

interface ScrapeListingDialogProps {
    listingId: string;
    listingUrl: string;
    listingTitle: string | null;
    platform: string;
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    onSuccess?: (data?: any) => void;
}

interface ScrapeEvent {
    status: string;
    message?: string;
    error?: string;
    debugHtml?: string;
    data?: any;
    partialData?: any;
    credentialId?: string;
    phone?: string;
}

type ScrapePhase = 'idle' | 'running' | 'success' | 'error' | 'saving';

export function ScrapeListingDialog({
    listingId,
    listingUrl,
    listingTitle,
    platform,
    isOpen,
    onOpenChange,
    onSuccess,
}: ScrapeListingDialogProps) {
    const [phase, setPhase] = useState<ScrapePhase>('idle');
    const [logs, setLogs] = useState<ScrapeEvent[]>([]);
    const [extractedData, setExtractedData] = useState<any>(null);
    const [partialData, setPartialData] = useState<any>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [debugHtml, setDebugHtml] = useState<string | null>(null);
    const [showDebugHtml, setShowDebugHtml] = useState(false);
    const [needsAuth, setNeedsAuth] = useState<{credentialId: string, phone: string} | null>(null);

    const startScrape = useCallback(async () => {
        setPhase('running');
        setLogs([]);
        setExtractedData(null);
        setPartialData(null);
        setErrorMessage(null);
        setDebugHtml(null);
        setShowDebugHtml(false);
        setNeedsAuth(null);

        try {
            const res = await fetch('/api/admin/scrape-listing', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ listingId, url: listingUrl, platform }),
            });

            if (!res.body) throw new Error('Streaming not supported by browser.');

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
                                const event: ScrapeEvent = JSON.parse(line.replace('data: ', ''));
                                setLogs(prev => [...prev, event]);

                                if (event.status === 'success') {
                                    setPhase('success');
                                    if (event.data) setExtractedData(event.data);
                                    onSuccess?.(event.data);
                                } else if (event.status === 'error') {
                                    setPhase('error');
                                    setErrorMessage(event.error || 'Unknown error');
                                    if (event.debugHtml) setDebugHtml(event.debugHtml);
                                    if (event.partialData) setPartialData(event.partialData);
                                } else if (event.status === 'needs_auth') {
                                    if (event.credentialId && event.phone) {
                                        setNeedsAuth({ credentialId: event.credentialId, phone: event.phone });
                                    }
                                }
                            } catch (e) {
                                console.error('Failed to parse SSE chunk:', line);
                            }
                        }
                    }
                }
            }

            // If stream ended without success/error, mark as error
            setPhase(prev => prev === 'running' ? 'error' : prev);
            if (phase === 'running') setErrorMessage('Stream ended unexpectedly');
        } catch (e: any) {
            setPhase('error');
            setErrorMessage(`Client error: ${e.message}`);
        }
    }, [listingId, listingUrl, platform, onSuccess]);

    const handleSaveAnyway = useCallback(async () => {
        if (!partialData) return;
        setPhase('saving');

        try {
            const res = await fetch('/api/admin/save-listing', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    listingId,
                    platform,
                    url: listingUrl,
                    data: partialData,
                }),
            });

            const result = await res.json();
            if (result.success) {
                setPhase('success');
                setExtractedData(partialData);
                onSuccess?.(partialData);
            } else {
                setPhase('error');
                setErrorMessage(`Save failed: ${result.error || 'Unknown error'}`);
            }
        } catch (e: any) {
            setPhase('error');
            setErrorMessage(`Save failed: ${e.message}`);
        }
    }, [partialData, listingId, platform, listingUrl, onSuccess]);

    // Auto-start scrape when dialog opens
    useEffect(() => {
        if (isOpen && phase === 'idle') {
            const timer = setTimeout(startScrape, 100);
            return () => clearTimeout(timer);
        }
    }, [isOpen, phase, startScrape]);

    const handleOpenChange = (open: boolean) => {
        if (!open) {
            // Reset state when closing
            setPhase('idle');
            setLogs([]);
            setExtractedData(null);
            setPartialData(null);
            setErrorMessage(null);
            setDebugHtml(null);
            setNeedsAuth(null);
        }
        onOpenChange(open);
    };

    const latestMessage = logs.length > 0 ? logs[logs.length - 1]?.message : null;

    return (
        <Dialog open={isOpen} onOpenChange={handleOpenChange}>
            <DialogContent className="sm:max-w-[600px] max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        {phase === 'running' && <Loader2 className="w-5 h-5 animate-spin text-form-muted" />}
                        {phase === 'saving' && <Loader2 className="w-5 h-5 animate-spin text-form-ink" />}
                        {phase === 'success' && <CheckCircle2 className="w-5 h-5 text-form-added-text" />}
                        {phase === 'error' && <AlertTriangle className="w-5 h-5 text-form-danger" />}
                        Scrape Listing
                    </DialogTitle>
                    <DialogDescription className="text-xs truncate">
                        {listingTitle || listingUrl}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 mt-2">
                    {/* Live Status */}
                    {phase === 'running' && latestMessage && (
                        <div className="flex items-center gap-2 p-3 bg-form-soft border border-form-line rounded-lg">
                            <Loader2 className="w-4 h-4 animate-spin text-form-muted shrink-0" />
                            <span className="text-sm text-form-muted">{latestMessage}</span>
                        </div>
                    )}

                    {phase === 'saving' && (
                        <div className="flex items-center gap-2 p-3 bg-form-notice-bg border border-form-line rounded-lg">
                            <Loader2 className="w-4 h-4 animate-spin text-form-ink shrink-0" />
                            <span className="text-sm text-form-ink">Saving partial data to database...</span>
                        </div>
                    )}

                    {/* Log stream */}
                    <div className="bg-muted/40 border rounded-lg p-3 max-h-[300px] overflow-y-auto space-y-1">
                        <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Activity Log</div>
                        {logs.length === 0 ? (
                            <div className="text-xs text-muted-foreground italic">Waiting to start...</div>
                        ) : (
                            logs.map((log, i) => (
                                <div key={i} className={`flex items-start gap-2 text-xs ${log.status?.startsWith('phone_debug') ? 'bg-form-notice-bg rounded px-1 py-0.5' : ''}`}>
                                    <Badge
                                        variant={
                                            log.status === 'error' ? 'destructive' :
                                                log.status === 'success' ? 'default' :
                                                    log.status?.startsWith('phone_debug') ? 'secondary' :
                                                        'outline'
                                        }
                                        className={`text-[10px] shrink-0 mt-0.5 ${log.status?.startsWith('phone_debug') ? 'bg-amber-200 text-form-ink' : ''}`}
                                    >
                                        {log.status}
                                    </Badge>
                                    <span className="text-muted-foreground break-all">{log.message || log.error || ''}</span>
                                </div>
                            ))
                        )}
                    </div>

                    {/* Success: Extracted Data Card */}
                    {phase === 'success' && extractedData && (
                        <div className="border border-form-line bg-form-added-bg rounded-lg p-4 space-y-3">
                            <div className="flex items-center gap-2">
                                <CheckCircle2 className="w-4 h-4 text-form-added-text" />
                                <span className="font-semibold text-sm text-form-added-text">Data Extracted</span>
                            </div>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                                {extractedData.title && (
                                    <div className="col-span-2">
                                        <span className="text-muted-foreground">Title:</span>
                                        <span className="ml-1 font-medium">{extractedData.title}</span>
                                    </div>
                                )}
                                {extractedData.price != null && (
                                    <div>
                                        <span className="text-muted-foreground">Price:</span>
                                        <span className="ml-1 font-medium">€{extractedData.price?.toLocaleString()}</span>
                                    </div>
                                )}
                                {extractedData.location && (
                                    <div>
                                        <span className="text-muted-foreground">Location:</span>
                                        <span className="ml-1 font-medium">{extractedData.location}</span>
                                    </div>
                                )}
                                {extractedData.ownerName && (
                                    <div>
                                        <span className="text-muted-foreground">Owner:</span>
                                        <span className="ml-1 font-medium">{extractedData.ownerName}</span>
                                    </div>
                                )}
                                {extractedData.ownerPhone && (
                                    <div>
                                        <span className="text-muted-foreground">Phone:</span>
                                        <span className="ml-1 font-mono font-medium">{extractedData.ownerPhone}</span>
                                    </div>
                                )}
                                {extractedData.images?.length > 0 && (
                                    <div>
                                        <span className="text-muted-foreground">Images:</span>
                                        <span className="ml-1">{extractedData.images.length} found</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Error Panel */}
                    {phase === 'error' && errorMessage && (
                        <div className="border border-form-line bg-form-removed-bg rounded-lg p-4 space-y-3">
                            <div className="flex items-center gap-2">
                                <AlertTriangle className="w-4 h-4 text-form-danger" />
                                <span className="font-semibold text-sm text-form-danger">Scrape Failed</span>
                            </div>
                            <p className="text-xs text-form-danger break-all">{errorMessage}</p>

                            {/* Partial Data Preview */}
                            {partialData && (
                                <div className="border border-form-line bg-form-notice-bg rounded-lg p-3 space-y-2">
                                    <div className="flex items-center gap-2">
                                        <Save className="w-3.5 h-3.5 text-form-ink" />
                                        <span className="font-semibold text-xs text-form-ink">Partial Data Available</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-1 text-xs">
                                        {partialData.title && (
                                            <div className="col-span-2">
                                                <span className="text-muted-foreground">Title:</span>
                                                <span className="ml-1 font-medium">{partialData.title}</span>
                                            </div>
                                        )}
                                        {partialData.price != null && (
                                            <div>
                                                <span className="text-muted-foreground">Price:</span>
                                                <span className="ml-1">€{partialData.price?.toLocaleString()}</span>
                                            </div>
                                        )}
                                        {partialData.ownerName && (
                                            <div>
                                                <span className="text-muted-foreground">Owner:</span>
                                                <span className="ml-1">{partialData.ownerName}</span>
                                            </div>
                                        )}
                                        {partialData.ownerPhone && (
                                            <div>
                                                <span className="text-muted-foreground">Phone:</span>
                                                <span className="ml-1 font-mono">{partialData.ownerPhone}</span>
                                            </div>
                                        )}
                                        {partialData.images?.length > 0 && (
                                            <div>
                                                <span className="text-muted-foreground">Images:</span>
                                                <span className="ml-1">{partialData.images.length}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {debugHtml && (
                                <div className="space-y-2">
                                    <button
                                        onClick={() => setShowDebugHtml(!showDebugHtml)}
                                        className="flex items-center gap-1 text-xs text-form-danger hover:underline font-medium"
                                    >
                                        <Bug className="w-3 h-3" />
                                        Debug HTML
                                        {showDebugHtml ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                    </button>
                                    {showDebugHtml && (
                                        <pre className="whitespace-pre-wrap break-all max-h-[300px] overflow-y-auto text-[10px] text-form-danger bg-form-removed-bg p-3 rounded border border-form-line">
                                            {debugHtml}
                                        </pre>
                                    )}
                                </div>
                            )}

                            {needsAuth && (
                                <div className="mt-4 pt-4 border-t border-form-line">
                                    <p className="text-sm font-medium text-form-danger mb-2">Authentication Required to continue:</p>
                                    <BazarakiAuthButton 
                                        credentialId={needsAuth.credentialId} 
                                        phone={needsAuth.phone} 
                                        onSuccess={() => {
                                            startScrape();
                                        }}
                                    />
                                </div>
                            )}
                        </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex justify-end gap-2 pt-2">
                        {phase === 'error' && partialData && (
                            <Button variant="default" size="sm" onClick={handleSaveAnyway} className="gap-2 bg-form-ink text-form-canvas hover:bg-form-body">
                                <Save className="w-4 h-4" />
                                Save Anyway
                            </Button>
                        )}
                        {(phase === 'error' || phase === 'success') && (
                            <Button variant="outline" size="sm" onClick={startScrape} className="gap-2">
                                <RefreshCw className="w-4 h-4" />
                                Retry
                            </Button>
                        )}
                        <Button
                            variant={phase === 'success' ? 'default' : 'ghost'}
                            size="sm"
                            onClick={() => handleOpenChange(false)}
                            disabled={phase === 'saving'}
                        >
                            {phase === 'success' ? 'Done' : 'Close'}
                        </Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
