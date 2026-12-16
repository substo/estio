"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { getUserLocation } from "./actions";
import { useRouter } from "next/navigation";
import { GEMINI_FLASH_LATEST_ALIAS, GOOGLE_AI_MODELS } from "@/lib/ai/models";
import { CheckCircle2, Circle, Loader2 } from "lucide-react";
import { CloudflareImageUploader } from "@/components/media/CloudflareImageUploader";
import { getImageDeliveryUrl } from "@/lib/cloudflareImages";
import { usePersistentAiModelSelection } from "@/components/ai/use-persistent-ai-model-selection";
import type { AiModelOption } from "@/components/ai/use-ai-model-catalog";
import { Crumbs, EmptyState, Field, FormPage } from "@/components/form/content";
import { FormButton } from "@/components/form/button";
import { SegmentedControl } from "@/components/form/controls";
import { FormDialog } from "@/components/form/overlays";
import { humanFieldName } from "@/lib/properties/property-labels";

type ImportStep = 'INIT' | 'SCRAPING' | 'AI_ANALYSIS' | 'MAP_RESOLUTION' | 'IMAGE_PROCESSING' | 'SAVING' | 'DONE';

interface ProgressStep {
    id: ImportStep;
    label: string;
}

const STEPS: ProgressStep[] = [
    { id: 'SCRAPING', label: 'Read the page' },
    { id: 'AI_ANALYSIS', label: 'AI analysis' },
    { id: 'MAP_RESOLUTION', label: 'Find the map location' },
    { id: 'IMAGE_PROCESSING', label: 'Process photos' },
    { id: 'SAVING', label: 'Save the draft' },
];

export default function ImportPropertyPage() {
    const [isLoading, setIsLoading] = useState(false);
    const [currentStep, setCurrentStep] = useState<ImportStep>('INIT');
    const [statusMessage, setStatusMessage] = useState("");
    const [importError, setImportError] = useState<string | null>(null);
    const [previewData, setPreviewData] = useState<any>(null);
    const [draftId, setDraftId] = useState<string | null>(null);
    const [defaultExtractionModel, setDefaultExtractionModel] = useState(GEMINI_FLASH_LATEST_ALIAS);
    const [availableModels, setAvailableModels] = useState<AiModelOption[]>([]);
    const selectableModels = availableModels.length > 0 ? availableModels : GOOGLE_AI_MODELS;
    const { selectedModel, handleModelChange } = usePersistentAiModelSelection({
        usageKey: "property.import.extraction",
        models: selectableModels,
        defaultModel: defaultExtractionModel,
    });

    useEffect(() => {
        let mounted = true;
        // Import dynamically to avoid circular deps if any, or just standard import
        import("@/app/(main)/admin/conversations/actions").then(mod => {
            mod.getAiModelPickerDefaultsAction().then(({ models, defaults }: any) => {
                if (mounted && models && models.length > 0) {
                    setAvailableModels(models);
                    if (defaults?.extraction) {
                        setDefaultExtractionModel(defaults.extraction);
                    }
                }
            });
        });
        return () => { mounted = false; };
    }, []);

    const [maxImages, setMaxImages] = useState(50);
    const [activeTab, setActiveTab] = useState<"link" | "paste">("link");

    // Paste Mode State
    const [pasteText, setPasteText] = useState("");

    // Split Image State
    const [analysisImages, setAnalysisImages] = useState<string[]>([]);
    const [galleryImages, setGalleryImages] = useState<string[]>([]);

    const [userLocationId, setUserLocationId] = useState<string>("");
    const [cleanWhatsApp, setCleanWhatsApp] = useState(true);

    const [showCredsAlert, setShowCredsAlert] = useState(false);
    const [isRefineOpen, setIsRefineOpen] = useState(false);
    const [refineInstructions, setRefineInstructions] = useState("");
    const [interactionSelector, setInteractionSelector] = useState("");
    const [saveAsRule, setSaveAsRule] = useState(false);
    const router = useRouter();

    useEffect(() => {
        // Fetch location for uploader
        getUserLocation().then(id => {
            if (id) setUserLocationId(id);
        });
    }, []);

    // Handlers for both uploaders
    async function onAnalysisImageUploaded(imageId: string) {
        setAnalysisImages(prev => [...prev, imageId]);
        toast.success("Source file added");
    }

    async function onGalleryImageUploaded(imageId: string) {
        setGalleryImages(prev => [...prev, imageId]);
        toast.success("Photo added");
    }

    async function onRefine() {
        const notionUrlInput = document.getElementById("notionUrl") as HTMLInputElement;
        const url = notionUrlInput?.value;

        // If we are in Paste mode, URL is not required for refine necessarily, but Refine is mostly for URL mode re-runs.
        // For paste mode, users can just edit text and re-submit.
        // We will assume Refine is only for URL mode for now.
        if (activeTab === 'link' && !url) return toast.error("Enter the page address first.");

        setIsRefineOpen(false);

        if (saveAsRule && refineInstructions && activeTab === 'link') {
            try {
                const { saveScrapeRule } = await import("@/app/actions/scrape-rules");

                const urlObj = new URL(url);
                const domain = urlObj.hostname;
                const pattern = `${urlObj.protocol}//${domain}/*`;

                const res = await saveScrapeRule(domain, pattern, refineInstructions, interactionSelector || undefined);
                if (res.success) {
                    toast.success("Rule saved for future imports");
                } else {
                    toast.error("The rule was not saved: " + res.error);
                }
            } catch (e) {
                console.error(e);
                toast.error("The rule was not saved. Try again.");
            }
        }

        if (activeTab === 'link') {
            await startScrape(url, selectedModel, refineInstructions, maxImages);
        } else {
            // Re-run paste import
            await startPasteImport(pasteText, analysisImages, galleryImages, selectedModel, refineInstructions);
        }
        setSaveAsRule(false);
    }


    async function startPasteImport(text: string, analysisImages: string[], galleryImages: string[], model: string, hints?: string) {
        setIsLoading(true);
        setPreviewData(null);
        setDraftId(null);
        setCurrentStep('INIT');
        setImportError(null);
        setStatusMessage("Uploading and analyzing...");

        try {
            const response = await fetch("/api/import-stream", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type: "paste",
                    text,
                    analysisImages,
                    galleryImages,
                    model,
                    hints
                })
            });

            await handleStreamResponse(response);

        } catch (error: any) {
            console.error("Paste Import Failed:", error);
            setImportError(error?.message === "Unauthorized" ? "Your session has expired. Sign in again, then retry." : "The import could not start. Check your connection and try again.");
            setIsLoading(false);
        }
    }

    async function startScrape(notionUrl: string, model: string, hints?: string, maxImg: number = 50) {
        setIsLoading(true);
        setPreviewData(null);
        setDraftId(null);
        setCurrentStep('INIT');
        setImportError(null);
        setStatusMessage(hints ? "Refining with your instructions..." : "Initializing...");

        try {
            const response = await fetch("/api/import-stream", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type: "url",
                    notionUrl,
                    model,
                    maxImages: maxImg,
                    hints,
                }),
            });
            await handleStreamResponse(response);

        } catch (error: any) {
            console.error("Stream failed:", error);
            setImportError(error?.message === "Unauthorized" ? "Your session has expired. Sign in again, then retry." : "The import could not start. Check your connection and try again.");
            setIsLoading(false);
        }
    }

    async function handleStreamResponse(response: Response) {
        if (!response.ok) {
            if (response.status === 401) throw new Error("Unauthorized");
            throw new Error("Failed to start import stream");
        }

        if (!response.body) throw new Error("No response body");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finished = false;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");

            // Process all complete lines
            buffer = lines.pop() || "";

            for (const line of lines) {
                if (!line.trim()) continue;
                try {
                    const event = JSON.parse(line);

                    if (event.type === 'status') {
                        setCurrentStep(event.step);
                        setStatusMessage(event.message);
                    } else if (event.type === 'result') {
                        finished = true;
                        setPreviewData(event.data);
                        setDraftId(event.propertyId);
                        setCurrentStep('DONE');
                        const skippedImages = Array.isArray(event.warnings) ? event.warnings.length : 0;
                        setStatusMessage(skippedImages > 0
                            ? `Import complete. ${skippedImages} ${skippedImages === 1 ? 'photo was' : 'photos were'} skipped because ${skippedImages === 1 ? 'it' : 'they'} could not be imported.`
                            : "Import complete. Review the draft below.");
                        if (skippedImages > 0) {
                            toast.warning(`${skippedImages} ${skippedImages === 1 ? 'photo was' : 'photos were'} skipped during import.`);
                        }
                    } else if (event.type === 'error') {
                        if (event.code === "MISSING_CREDENTIALS") {
                            setShowCredsAlert(true);
                        } else {
                            setImportError(event.message || "The import failed. Try again, or add the property by hand.");
                        }
                        setIsLoading(false);
                        return; // Stop processing
                    }
                } catch (e) {
                    console.error("Error parsing stream line:", line, e);
                }
            }
        }
        setIsLoading(false);
        // The stream closed without a result or an error (a dropped connection, a timeout). Say so instead of waiting for ever.
        if (!finished) setImportError("The import stopped before it finished. Nothing was saved. Try again.");
    }

    async function onScrape(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const notionUrl = formData.get("notionUrl") as string;
        const model = formData.get("aiModel") as string || selectedModel;
        await startScrape(notionUrl, model, undefined, maxImages);
    }

    async function onPasteSubmit(e: React.FormEvent) {
        e.preventDefault();
        if (!pasteText && analysisImages.length === 0 && galleryImages.length === 0) return toast.error("Paste some text or add a file first.");

        // Clean WhatsApp headers if enabled
        let finalText = pasteText;
        if (cleanWhatsApp) {
            // Regex to remove "[HH:MM, DD/MM/YYYY] Name: "
            finalText = finalText.replace(/^\[\d{2}:\d{2}, \d{2}\/\d{2}\/\d{4}\] .*?: /gm, '');
        }

        await startPasteImport(finalText, analysisImages, galleryImages, selectedModel);
    }


    const getStepStatus = (stepId: ImportStep) => {
        if (currentStep === 'DONE') return 'done';

        const stepsOrder: ImportStep[] = ['INIT', 'SCRAPING', 'AI_ANALYSIS', 'MAP_RESOLUTION', 'IMAGE_PROCESSING', 'SAVING'];
        const currentIndex = stepsOrder.indexOf(currentStep);
        const stepIndex = stepsOrder.indexOf(stepId);

        if (stepIndex < currentIndex) return 'done';
        if (stepIndex === currentIndex) return 'doing';
        return 'todo';
    };

    const findSourceOf = (key: string, raw: any) => {
        if (!raw) return null;
        const sources = ['details', 'pricing', 'location', 'vision', 'specs', 'publish', 'category'];
        for (const source of sources) {
            if (raw[source] && raw[source][key] !== undefined) return `Found in the ${source} analysis`;
        }
        return null;
    };

    const showProgress = isLoading || currentStep !== 'INIT' || Boolean(importError);
    const hiddenKeys = ['rawExtracted', 'images', 'features', 'mapUrl', 'latitude', 'longitude', 'shortMapLink', 'appliedRules', 'metadata'];

    return (
        <FormPage width="form">
            <Crumbs items={[{ label: "Properties", href: "/admin/properties" }, { label: "Import" }]} />
            <header style={{ display: "grid", gap: "0.25rem" }}>
                <h1 className="fm-title fm-title--compact">Import a property</h1>
                <p className="fm-meta">Read a listing from a web page, or from pasted text and photos. The AI fills in a draft. You review it and edit it before it goes live.</p>
            </header>

            <FormDialog
                open={showCredsAlert}
                onOpenChange={setShowCredsAlert}
                title="Old CRM sign-in is missing"
                description="To import from the old CRM, first save its address, user name and password in the integration settings."
                actions={
                    <>
                        <FormButton variant="surface" onClick={() => setShowCredsAlert(false)}>Cancel</FormButton>
                        <FormButton variant="primary" onClick={() => router.push("/settings/integrations/old-crm")}>Open settings</FormButton>
                    </>
                }
            />

            <section className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} aria-label="Input">
                <div className="fm-split">
                    <h2 className="fm-h3">1. Add the listing</h2>
                    <SegmentedControl
                        label="Where the listing comes from"
                        value={activeTab}
                        onChange={setActiveTab}
                        options={[{ value: "link", label: "Web page" }, { value: "paste", label: "Pasted text or files" }]}
                    />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="AI model for reading the listing">
                        <select id="aiModel" className="fm-field" value={selectedModel} onChange={(e) => handleModelChange(e.target.value)}>
                            {selectableModels.map((model) => <option key={model.value} value={model.value}>{model.label}</option>)}
                        </select>
                    </Field>
                    <Field label="Most photos to import" hint="Between 1 and 50.">
                        <input id="maxImages" type="number" min={1} max={50} className="fm-field" value={maxImages}
                            onChange={(e) => setMaxImages(Math.min(50, Math.max(1, Number.parseInt(e.target.value, 10) || 50)))} />
                    </Field>
                </div>

                {activeTab === "link" ? (
                    <form onSubmit={onScrape} className="grid gap-3">
                        <Field label="Page address" hint="Works with Notion pages and most listing sites.">
                            <input id="notionUrl" name="notionUrl" type="url" required className="fm-field" placeholder="https://example.com/property/..." />
                        </Field>
                        <div><FormButton type="submit" variant={previewData ? "surface" : "primary"} loading={isLoading}>Read the page</FormButton></div>
                    </form>
                ) : (
                    <div className="grid gap-4">
                        <div className="grid gap-2">
                            <div className="fm-split">
                                <label className="fm-label" htmlFor="pasteText"><span>Pasted text</span></label>
                                <label className="fm-check" style={{ alignItems: "center" }}>
                                    <input type="checkbox" checked={cleanWhatsApp} onChange={(e) => setCleanWhatsApp(e.target.checked)} />
                                    <span>Remove WhatsApp times and names</span>
                                </label>
                            </div>
                            <textarea id="pasteText" className="fm-field" style={{ minHeight: "11rem" }} value={pasteText} onChange={(e) => setPasteText(e.target.value)}
                                placeholder="Paste WhatsApp messages, an email or a description of the property." />
                        </div>

                        <div className="grid gap-3 md:grid-cols-2">
                            <div className="fm-panel" style={{ background: "var(--form-surface)" }}>
                                <h3 className="fm-h4">Files for the AI to read</h3>
                                <p className="fm-meta">Screenshots of chats, text or PDFs. The AI reads them for details. They are not published.</p>
                                {userLocationId ? (
                                    <CloudflareImageUploader locationId={userLocationId} buttonLabel="Add a source file" onUploaded={onAnalysisImageUploaded} />
                                ) : <p className="fm-meta" role="status">Getting the uploader ready</p>}
                                {analysisImages.length > 0 && (
                                    <ul className="flex flex-wrap gap-2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                                        {analysisImages.map((id, idx) => (
                                            <li key={id + idx} className="fm-thumb" style={{ width: "3rem", height: "3rem" }}>
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={getImageDeliveryUrl(id, "avatar")} alt={`Source file ${idx + 1}`} />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                            <div className="fm-panel" style={{ background: "var(--form-surface)" }}>
                                <h3 className="fm-h4">Photos for the listing</h3>
                                <p className="fm-meta">Good photos of the property. They go on the website. The AI does not read them.</p>
                                {userLocationId ? (
                                    <CloudflareImageUploader locationId={userLocationId} buttonLabel="Add a photo" onUploaded={onGalleryImageUploaded} />
                                ) : <p className="fm-meta" role="status">Getting the uploader ready</p>}
                                {galleryImages.length > 0 && (
                                    <ul className="flex flex-wrap gap-2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                                        {galleryImages.map((id, idx) => (
                                            <li key={id + idx} className="fm-thumb" style={{ width: "4rem", height: "3rem" }}>
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={getImageDeliveryUrl(id, "avatar")} alt={`Photo ${idx + 1}`} />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </div>

                        <div><FormButton variant={previewData ? "surface" : "primary"} loading={isLoading} onClick={onPasteSubmit}>Analyse text and files</FormButton></div>
                        <p className="fm-meta">The AI combines the text with the details it finds in your source files to build one listing.</p>
                    </div>
                )}
            </section>

            {showProgress && (
                <section className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} aria-label="Import progress">
                    <h2 className="fm-h3">2. Progress</h2>
                    <ol className="grid gap-2 sm:grid-cols-5" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                        {STEPS.map((step) => {
                            const status = importError && getStepStatus(step.id) === 'doing' ? 'failed' : getStepStatus(step.id);
                            return (
                                <li key={step.id} className="flex items-center gap-2 sm:flex-col sm:text-center" aria-current={status === 'doing' ? 'step' : undefined}>
                                    <span aria-hidden="true">
                                        {status === 'done' ? <CheckCircle2 className="h-5 w-5" />
                                            : status === 'doing' ? <Loader2 className="h-5 w-5 animate-spin" />
                                                : <Circle className="h-5 w-5" style={{ opacity: status === 'failed' ? 1 : 0.4 }} />}
                                    </span>
                                    <span className="fm-meta">
                                        {step.label}
                                        <span className="fm-sr">{status === 'done' ? ' (done)' : status === 'doing' ? ' (in progress)' : status === 'failed' ? ' (stopped here)' : ' (waiting)'}</span>
                                    </span>
                                </li>
                            );
                        })}
                    </ol>
                    <div role="status" aria-live="polite" className="fm-body">{importError ? null : statusMessage}</div>
                    {importError && (
                        <div className="fm-panel fm-panel--danger" role="alert">
                            <p className="fm-body">{importError}</p>
                            <div className="flex flex-wrap gap-2">
                                {activeTab === "link" && <FormButton size="sm" variant="surface" onClick={() => setIsRefineOpen(true)}>Try again with instructions</FormButton>}
                                <FormButton size="sm" variant="ghost" onClick={() => { setImportError(null); setCurrentStep('INIT'); setStatusMessage(""); }}>Dismiss</FormButton>
                            </div>
                        </div>
                    )}
                </section>
            )}

            {previewData && (
                <section className="grid gap-4" aria-label="Review the draft">
                    <div className="fm-split">
                        <div style={{ display: "grid", gap: "0.2rem" }}>
                            <h2 className="fm-h3">3. Review the draft</h2>
                            <p className="fm-meta">The draft is already saved as a property that is not on your website. Check the details, then open it to edit and publish.</p>
                        </div>
                        <span className="fm-tag fm-tag--ok">Draft saved</span>
                    </div>

                    {previewData.appliedRules && previewData.appliedRules.length > 0 && (
                        <div className="fm-panel">
                            <h3 className="fm-h4">Saved rules used for this site</h3>
                            <ul className="grid gap-1" style={{ paddingLeft: "1.1rem", margin: 0 }}>
                                {previewData.appliedRules.map((rule: string, idx: number) => <li key={idx} className="fm-body">{rule}</li>)}
                            </ul>
                        </div>
                    )}

                    <div className="fm-table-wrap">
                        <table className="fm-table min-w-[560px]">
                            <caption className="fm-sr">Details the AI found, and where it found them</caption>
                            <thead><tr><th scope="col">Detail</th><th scope="col">What the AI found</th><th scope="col">Where from</th></tr></thead>
                            <tbody>
                                {Object.keys(previewData).filter(key => !hiddenKeys.includes(key)).sort().map((key) => {
                                    const val = previewData[key];
                                    const rawSource = previewData.rawExtracted ? findSourceOf(key, previewData.rawExtracted) : null;
                                    const empty = val === undefined || val === null || val === "";
                                    return (
                                        <tr key={key}>
                                            <th scope="row" style={{ color: "var(--form-ink)" }}>{humanFieldName(key)}</th>
                                            <td>
                                                {empty ? <span className="fm-meta">Nothing found</span>
                                                    : key === 'description' ? <div className="fm-prose" style={{ maxHeight: "18rem", overflowY: "auto" }}>{String(val)}</div>
                                                        : typeof val === 'boolean' ? (val ? "Yes" : "No")
                                                            : <span className="break-words">{typeof val === 'object' ? JSON.stringify(val) : String(val)}</span>}
                                            </td>
                                            <td className="fm-meta">{rawSource || "Worked out by the AI"}</td>
                                        </tr>
                                    );
                                })}
                                <tr>
                                    <th scope="row" style={{ color: "var(--form-ink)" }}>Features</th>
                                    <td colSpan={2}>
                                        {previewData.features && previewData.features.length > 0
                                            ? <div className="flex flex-wrap gap-1">{previewData.features.map((f: string) => <span key={f} className="fm-tag">{f}</span>)}</div>
                                            : <span className="fm-meta">No features found</span>}
                                    </td>
                                </tr>
                                <tr>
                                    <th scope="row" style={{ color: "var(--form-ink)" }}>Photos</th>
                                    <td colSpan={2}>
                                        {previewData.images?.length > 0 ? (
                                            <div className="grid gap-2">
                                                <span className="fm-meta">{previewData.images.length} {previewData.images.length === 1 ? "photo" : "photos"} found</span>
                                                <div className="flex flex-wrap gap-2">
                                                    {previewData.images.map((src: string, i: number) => (
                                                        <span key={src + i} className="fm-thumb" style={{ width: "4rem", height: "3rem" }}>
                                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                                            <img src={src} alt={`Imported photo ${i + 1}`} loading="lazy" />
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        ) : <span className="fm-tag fm-tag--warn">No photos found</span>}
                                    </td>
                                </tr>
                                <tr>
                                    <th scope="row" style={{ color: "var(--form-ink)" }}>Map position</th>
                                    <td>
                                        {previewData.latitude && previewData.longitude ? `${previewData.latitude}, ${previewData.longitude}` : <span className="fm-meta">Nothing found</span>}
                                        {previewData.mapUrl && <div className="fm-meta break-all">{previewData.mapUrl}</div>}
                                    </td>
                                    <td className="fm-meta">{previewData.mapUrl ? "From the map link" : "Worked out by the AI"}</td>
                                </tr>
                                {previewData.metadata && Object.keys(previewData.metadata).length > 0 && (
                                    <>
                                        <tr><th scope="colgroup" colSpan={3} style={{ color: "var(--form-ink)" }}>Extra details the AI found. These are saved with the property.</th></tr>
                                        {Object.entries(previewData.metadata).map(([key, value]) => (
                                            <tr key={`meta-${key}`}>
                                                <th scope="row" style={{ color: "var(--form-ink)" }}>{humanFieldName(key)}</th>
                                                <td className="break-words">{typeof value === 'object' ? JSON.stringify(value) : String(value)}</td>
                                                <td className="fm-meta">Found by the AI</td>
                                            </tr>
                                        ))}
                                    </>
                                )}
                            </tbody>
                        </table>
                    </div>

                    <details className="fm-panel fm-details">
                        <summary>Raw AI output (for checking)</summary>
                        <pre className="fm-prose" style={{ marginTop: "0.75rem", maxHeight: "30rem", overflow: "auto", fontSize: "var(--form-text-small)" }}>{JSON.stringify(previewData.rawExtracted, null, 2)}</pre>
                    </details>

                    <div className="flex flex-wrap gap-2">
                        <FormButton variant="primary" onClick={() => router.push(`/admin/properties?propertyId=${draftId}`)}>Review and edit the draft</FormButton>
                        <FormButton variant="surface" onClick={() => setIsRefineOpen(true)}>Fix something with AI instructions</FormButton>
                    </div>
                </section>
            )}

            {!showProgress && !previewData && (
                <EmptyState title="Nothing imported yet">
                    Add a web page address or paste text above. The result appears here as a draft you can check.
                </EmptyState>
            )}

            <FormDialog
                open={isRefineOpen}
                onOpenChange={setIsRefineOpen}
                title="Fix the result with instructions"
                description="Tell the AI what is missing or wrong. For example: the price is 500,000, or the bedrooms are in the description. The page is read again."
                actions={
                    <>
                        <FormButton variant="surface" onClick={() => setIsRefineOpen(false)}>Cancel</FormButton>
                        <FormButton variant="primary" onClick={onRefine}>Read again</FormButton>
                    </>
                }
            >
                <div className="grid gap-3">
                    <Field label="Instructions for the AI">
                        <textarea className="fm-field" value={refineInstructions} onChange={(e) => setRefineInstructions(e.target.value)} placeholder="What should it fix?" />
                    </Field>
                    {activeTab === "link" && (
                        <>
                            <Field label="Button to press first (optional)" hint="Type the text on the button, or a CSS selector. Use it to open a photo gallery.">
                                <input className="fm-field" value={interactionSelector} onChange={(e) => setInteractionSelector(e.target.value)} placeholder="View gallery" />
                            </Field>
                            <label className="fm-check">
                                <input type="checkbox" checked={saveAsRule} onChange={(e) => setSaveAsRule(e.target.checked)} />
                                <span>Remember these instructions for this website, so the next import uses them</span>
                            </label>
                        </>
                    )}
                </div>
            </FormDialog>
        </FormPage>
    );
}
