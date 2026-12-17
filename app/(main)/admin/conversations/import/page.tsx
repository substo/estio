'use client';

import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, FileText, CheckCircle, ArrowRight, ArrowLeft, X, UserCircle } from 'lucide-react';
import { FormButton } from '@/components/form/button';
import { Crumbs, FormPage } from '@/components/form/content';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';
import { createImportSession, getContactsForMapping, saveContactMappings, executeImport } from './actions';
import { ContactSearchSelect, ContactOption } from './_components/contact-search-select';

type Step = 'upload' | 'mapping' | 'review' | 'complete';

interface PreviewMessage {
    date: Date;
    author: string | null;
    message: string;
}

export default function ImportPage() {
    const router = useRouter();
    const [step, setStep] = useState<Step>('upload');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Upload state
    const [fileName, setFileName] = useState<string>('');
    const [fileContent, setFileContent] = useState<string>('');

    // Session state
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [uniqueAuthors, setUniqueAuthors] = useState<string[]>([]);
    const [messageCount, setMessageCount] = useState(0);
    const [preview, setPreview] = useState<PreviewMessage[]>([]);

    // Mapping state
    const [contacts, setContacts] = useState<ContactOption[]>([]);
    const [mappings, setMappings] = useState<Record<string, string | null>>({});
    const [ownerAuthor, setOwnerAuthor] = useState<string | null>(null); // Which author is "me" (the business)

    // Import result
    const [importResult, setImportResult] = useState<{ importedCount: number; conversationsCreated: number } | null>(null);

    const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!file.name.toLowerCase().endsWith('.txt')) {
            setError('Please upload a .txt file exported from WhatsApp');
            return;
        }

        const reader = new FileReader();
        reader.onload = (event) => {
            const content = event.target?.result as string;
            setFileName(file.name);
            setFileContent(content);
            setError(null);
        };
        reader.onerror = () => {
            setError('Failed to read file');
        };
        reader.readAsText(file);
    }, []);

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        const file = e.dataTransfer.files?.[0];
        if (!file) return;

        if (!file.name.toLowerCase().endsWith('.txt')) {
            setError('Please upload a .txt file exported from WhatsApp');
            return;
        }

        const reader = new FileReader();
        reader.onload = (event) => {
            const content = event.target?.result as string;
            setFileName(file.name);
            setFileContent(content);
            setError(null);
        };
        reader.onerror = () => {
            setError('Failed to read file');
        };
        reader.readAsText(file);
    }, []);

    const handleParse = async () => {
        if (!fileContent) return;

        setLoading(true);
        setError(null);

        try {
            const result = await createImportSession(fileName, fileContent);

            if (!result.success) {
                setError(result.error || 'Failed to parse file');
                return;
            }

            setSessionId(result.sessionId!);
            setUniqueAuthors(result.uniqueAuthors || []);
            setMessageCount(result.messageCount || 0);
            setPreview(result.preview || []);

            // Initialize empty mappings
            const initialMappings: Record<string, string | null> = {};
            for (const author of result.uniqueAuthors || []) {
                initialMappings[author] = null;
            }
            setMappings(initialMappings);

            // Fetch contacts for mapping
            const contactList = await getContactsForMapping();
            setContacts(contactList);

            setStep('mapping');
        } catch (err: any) {
            setError(err.message || 'An error occurred');
        } finally {
            setLoading(false);
        }
    };

    const handleMapping = (author: string, contactId: string | null) => {
        setMappings(prev => ({
            ...prev,
            [author]: contactId
        }));
    };

    const handleSaveMappings = async () => {
        if (!sessionId) return;

        setLoading(true);
        try {
            const result = await saveContactMappings(sessionId, mappings, ownerAuthor);
            if (result.success) {
                setStep('review');
            } else {
                setError(result.error || 'Failed to save mappings');
            }
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleExecuteImport = async () => {
        if (!sessionId) return;

        setLoading(true);
        try {
            const result = await executeImport(sessionId);
            if (result.success) {
                setImportResult({
                    importedCount: result.importedCount!,
                    conversationsCreated: result.conversationsCreated!
                });
                setStep('complete');
            } else {
                setError(result.error || 'Import failed');
            }
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const mappedCount = Object.values(mappings).filter(v => v !== null).length;
    const canProceed = ownerAuthor !== null && mappedCount > 0;
    const steps: { id: Step; label: string }[] = [
        { id: 'upload', label: 'Upload' },
        { id: 'mapping', label: 'Match senders' },
        { id: 'review', label: 'Review' },
        { id: 'complete', label: 'Done' },
    ];
    const stepIndex = steps.findIndex(s => s.id === step);

    return (
        <FormPage width="form">
            <Crumbs items={[{ label: 'Conversations', href: '/admin/conversations' }, { label: 'Import WhatsApp chat' }]} />
            <h1 className="fm-title fm-title--compact">Import a WhatsApp chat</h1>

            <ol aria-label="Import steps" className="fm-chips" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {steps.map((s, i) => (
                    <li key={s.id} className="fm-tag" aria-current={step === s.id ? 'step' : undefined}
                        style={step === s.id ? { background: 'var(--form-ink)', color: 'var(--form-canvas)' } : undefined}>
                        {i < stepIndex ? <CheckCircle className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> : null}
                        {i + 1}. {s.label}
                    </li>
                ))}
            </ol>

            {error && (
                <div role="alert" className="fm-panel fm-panel--danger" style={{ gridTemplateColumns: '1fr auto', alignItems: 'center' }}>
                    <span>{error}</span>
                    <FormButton variant="ghost" size="icon-sm" aria-label="Dismiss error" icon={<X aria-hidden="true" />} onClick={() => setError(null)} />
                </div>
            )}

            {step === 'upload' && (
                <section className="fm-panel" style={{ gap: '1rem', padding: '1.25rem' }}>
                    <h2 className="fm-h3">Choose the exported chat</h2>
                    <p className="fm-meta">In WhatsApp open the chat, tap More, then Export chat, then Without media. Upload the .txt file here.</p>
                    <input id="file-input" type="file" accept=".txt,text/plain" className="fm-sr peer" onChange={handleFileUpload} />
                    <label
                        htmlFor="file-input"
                        className="fm-panel peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-[3px] peer-focus-visible:outline-[color:var(--form-focus)]"
                        style={{ textAlign: 'center', justifyItems: 'center', padding: '2.5rem 1rem', cursor: 'pointer', boxShadow: 'inset 0 0 0 1px var(--form-line)', background: 'var(--form-surface)' }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                    >
                        {fileContent ? (
                            <>
                                <FileText className="h-10 w-10" aria-hidden="true" />
                                <span className="fm-row-title">{fileName}</span>
                                <span className="fm-meta">Click or drop another file to replace it</span>
                            </>
                        ) : (
                            <>
                                <Upload className="h-10 w-10" aria-hidden="true" />
                                <span className="fm-row-title">Drop a .txt file here</span>
                                <span className="fm-meta">or click to choose one</span>
                            </>
                        )}
                    </label>
                    <div className="fm-split">
                        <FormButton variant="ghost" onClick={() => router.push('/admin/conversations')}>Cancel</FormButton>
                        <FormButton variant="primary" onClick={handleParse} disabled={!fileContent} loading={loading} icon={<ArrowRight aria-hidden="true" />}>Read the chat</FormButton>
                    </div>
                </section>
            )}

            {step === 'mapping' && (
                <section className="fm-panel" style={{ gap: '1rem', padding: '1.25rem' }}>
                    <h2 className="fm-h3">Match senders to contacts</h2>
                    <p className="fm-meta">Found {messageCount} messages from {uniqueAuthors.length} sender{uniqueAuthors.length === 1 ? '' : 's'}. First mark which sender is you. Then match the others to contacts. Unmatched senders are skipped.</p>

                    {preview.length > 0 && (
                        <details className="fm-details" open>
                            <summary>Message preview</summary>
                            <div className="grid max-h-40 gap-1 overflow-y-auto text-sm">
                                {preview.map((msg, i) => (
                                    <div key={i} className="flex gap-2">
                                        <span className="fm-meta shrink-0"><StudioTime value={msg.date} style="date" /></span>
                                        <span className="shrink-0 font-medium">{msg.author}:</span>
                                        <span className="truncate">{msg.message}</span>
                                    </div>
                                ))}
                            </div>
                        </details>
                    )}

                    <div className="grid gap-2">
                        {uniqueAuthors.map(author => {
                            const isOwner = ownerAuthor === author;
                            const isMapped = mappings[author] !== null && mappings[author] !== undefined;
                            return (
                                <div key={author} className="flex flex-wrap items-center gap-3 p-3" style={{ borderRadius: 'var(--form-radius-field)', background: isOwner ? 'var(--form-soft-hover)' : 'var(--form-surface)' }}>
                                    <p className="fm-row-title min-w-0 flex-1 truncate">{author}</p>
                                    {isOwner ? (
                                        <>
                                            <span className="fm-tag fm-tag--ok"><UserCircle className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> This is me</span>
                                            <FormButton variant="ghost" size="sm" onClick={() => setOwnerAuthor(null)}>Change</FormButton>
                                        </>
                                    ) : ownerAuthor === null ? (
                                        <>
                                            <FormButton variant="surface" size="sm" icon={<UserCircle aria-hidden="true" />} onClick={() => setOwnerAuthor(author)}>This is me</FormButton>
                                            <span className="fm-meta">or</span>
                                            <div className="w-full sm:w-64">
                                                <ContactSearchSelect contacts={contacts} value={mappings[author]} onChange={(contactId) => handleMapping(author, contactId)} placeholder="Match to a contact…" />
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="w-full sm:w-72">
                                                <ContactSearchSelect contacts={contacts} value={mappings[author]} onChange={(contactId) => handleMapping(author, contactId)} placeholder="Search and choose a contact…" />
                                            </div>
                                            {isMapped && <span className="fm-tag fm-tag--ok">Matched</span>}
                                        </>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    <div className="fm-split">
                        <FormButton variant="surface" icon={<ArrowLeft aria-hidden="true" />} onClick={() => setStep('upload')}>Back</FormButton>
                        <FormButton variant="primary" onClick={handleSaveMappings} disabled={!canProceed} loading={loading} icon={<ArrowRight aria-hidden="true" />}>
                            {!ownerAuthor ? 'Mark yourself first' : mappedCount === 0 ? 'Match at least one contact' : `Continue with ${mappedCount} contact${mappedCount !== 1 ? 's' : ''}`}
                        </FormButton>
                    </div>
                </section>
            )}

            {step === 'review' && (
                <section className="fm-panel" style={{ gap: '1rem', padding: '1.25rem' }}>
                    <h2 className="fm-h3">Review and import</h2>
                    <dl className="fm-kv-grid">
                        <div className="fm-kv"><dt>Messages</dt><dd>{messageCount}</dd></div>
                        <div className="fm-kv"><dt>Matched senders</dt><dd>{mappedCount}</dd></div>
                        <div className="fm-kv"><dt>Skipped senders</dt><dd>{Math.max(0, uniqueAuthors.length - mappedCount - (ownerAuthor ? 1 : 0))}</dd></div>
                    </dl>
                    <p className="fm-meta">Imported messages are marked as inbound WhatsApp messages. Duplicates are skipped.</p>
                    <div className="fm-split">
                        <FormButton variant="surface" icon={<ArrowLeft aria-hidden="true" />} onClick={() => setStep('mapping')}>Back</FormButton>
                        <FormButton variant="primary" onClick={handleExecuteImport} loading={loading}>Import messages</FormButton>
                    </div>
                </section>
            )}

            {step === 'complete' && importResult && (
                <section className="fm-panel" style={{ gap: '1rem', padding: '1.5rem', justifyItems: 'center', textAlign: 'center' }} role="status">
                    <CheckCircle className="h-10 w-10" aria-hidden="true" />
                    <h2 className="fm-h3">Import complete</h2>
                    <p className="fm-meta">Imported {importResult.importedCount} message{importResult.importedCount === 1 ? '' : 's'} into {importResult.conversationsCreated} new conversation{importResult.conversationsCreated === 1 ? '' : 's'}.</p>
                    <FormButton variant="primary" onClick={() => router.push('/admin/conversations')} icon={<ArrowRight aria-hidden="true" />}>View conversations</FormButton>
                </section>
            )}
        </FormPage>
    );
}
