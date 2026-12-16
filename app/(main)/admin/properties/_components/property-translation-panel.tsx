"use client";

import { useState, useEffect } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { FormButton } from "@/components/form";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { Sparkles, Loader2, CheckCircle2 } from "lucide-react";
import { translatePropertyFields, savePropertyTranslation, getPropertyTranslations } from "../translation-actions";
import { toast } from "sonner";

interface PropertyTranslationPanelProps {
    propertyId: string;
    locationId: string;
    language: string;
    sourceTitle: string;
    sourceDescription: string;
    sourceMetaTitle?: string;
    sourceMetaDescription?: string;
}

export function PropertyTranslationPanel({
    propertyId,
    locationId,
    language,
    sourceTitle,
    sourceDescription,
    sourceMetaTitle,
    sourceMetaDescription
}: PropertyTranslationPanelProps) {
    const [isLoading, setIsLoading] = useState(true);
    const [isTranslating, setIsTranslating] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [metaTitle, setMetaTitle] = useState("");
    const [metaDescription, setMetaDescription] = useState("");
    
    // Tracking AI state
    const [isAiGenerated, setIsAiGenerated] = useState(false);
    const [hasTranslation, setHasTranslation] = useState(false);

    useEffect(() => {
        if (!propertyId || propertyId === "new") {
            setIsLoading(false);
            return;
        }
        
        setIsLoading(true);
        getPropertyTranslations(locationId, propertyId)
            .then((translations) => {
                const target = translations.find((t: any) => t.languageCode === language);
                if (target) {
                    setTitle(target.title || "");
                    setDescription(target.description || "");
                    setMetaTitle(target.metaTitle || "");
                    setMetaDescription(target.metaDescription || "");
                    setIsAiGenerated(target.isAiGenerated);
                    setHasTranslation(true);
                } else {
                    setTitle("");
                    setDescription("");
                    setMetaTitle("");
                    setMetaDescription("");
                    setIsAiGenerated(false);
                    setHasTranslation(false);
                }
            })
            .catch((err) => {
                console.error("Failed to load translation:", err);
            })
            .finally(() => {
                setIsLoading(false);
            });
    }, [propertyId, locationId, language]);

    const handleAITranslate = async () => {
        if (!propertyId || propertyId === "new") {
            toast.error("Save the property in English first before translating.");
            return;
        }

        setIsTranslating(true);
        try {
            const result = await translatePropertyFields(locationId, propertyId, language, {
                title: sourceTitle,
                description: sourceDescription,
                metaTitle: sourceMetaTitle,
                metaDescription: sourceMetaDescription
            });

            setTitle(result.title);
            setDescription(result.description);
            setMetaTitle(result.metaTitle);
            setMetaDescription(result.metaDescription);
            setIsAiGenerated(true);
            setHasTranslation(true);

            // Auto-save the AI generation
            await handleSave(result.title, result.description, result.metaTitle, result.metaDescription, true);
            toast.success(`Translated to ${language.toUpperCase()} successfully.`);
        } catch (err: any) {
            toast.error("Translation failed", { description: err.message });
        } finally {
            setIsTranslating(false);
        }
    };

    const handleSave = async (
        t: string = title, 
        d: string = description, 
        mt: string = metaTitle, 
        md: string = metaDescription, 
        aiGen: boolean = isAiGenerated
    ) => {
        if (!propertyId || propertyId === "new") return;
        
        setIsSaving(true);
        try {
            await savePropertyTranslation(locationId, propertyId, language, {
                title: t,
                description: d,
                metaTitle: mt,
                metaDescription: md,
                isAiGenerated: aiGen
            });
            setHasTranslation(true);
            if (!aiGen) {
                toast.success("Translation saved.");
            }
        } catch (err: any) {
            toast.error("Failed to save translation", { description: err.message });
        } finally {
            setIsSaving(false);
        }
    };

    // Mark as human-verified if a human types
    const markHumanEdit = () => {
        if (isAiGenerated) {
            setIsAiGenerated(false);
        }
    };

    const languageName = (() => {
        try {
            return new Intl.DisplayNames(["en"], { type: "language" }).of(language) || language.toUpperCase();
        } catch {
            return language.toUpperCase();
        }
    })();

    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center p-8 rounded-lg bg-form-soft col-span-2">
                <Loader2 className="h-6 w-6 animate-spin text-form-muted" />
                <p className="text-sm text-form-muted mt-2">Loading {language.toUpperCase()} translation...</p>
            </div>
        );
    }

    if (!hasTranslation && !isTranslating) {
        return (
            <div className="col-span-2 rounded-lg bg-form-soft p-8 text-center">
                <p className="text-sm text-form-muted mb-4">No {languageName} version yet.</p>
                <FormButton variant="primary" onClick={handleAITranslate} loading={isTranslating} icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}>
                    Translate with AI
                </FormButton>
            </div>
        );
    }

    return (
        <div className="col-span-2 space-y-4 rounded-lg bg-form-surface p-4 relative">
            {isTranslating && (
                <div className="absolute inset-0 bg-form-surface/60 flex items-center justify-center z-10 rounded-lg">
                    <div className="flex items-center gap-2 bg-form-surface px-4 py-2 rounded-full border border-form-line">
                        <Sparkles className="h-4 w-4 text-form-accent animate-pulse" />
                        <span className="text-sm font-medium">Translating to {language.toUpperCase()}...</span>
                    </div>
                </div>
            )}
            
            <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                    <h3 className="fm-h3">{languageName} version</h3>
                    {isAiGenerated ? (
                        <span className="fm-tag fm-tag--notice">AI generated, needs review</span>
                    ) : (
                         <span className="fm-tag fm-tag--ok gap-1"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Reviewed</span>
                    )}
                </div>
                <div className="flex gap-2">
                    {hasTranslation && (
                        <FormButton
                            onClick={handleAITranslate}
                            variant="secondary"
                            size="sm"
                            title="Re-translate from English"
                            icon={<Sparkles className="h-3 w-3" aria-hidden="true" />}
                        >
                            Re-translate
                        </FormButton>
                    )}
                    <FormButton
                        onClick={() => handleSave()}
                        disabled={isSaving || isTranslating}
                        size="sm"
                        variant="secondary"
                    >
                        {isSaving ? "Saving..." : "Save draft"}
                    </FormButton>
                </div>
            </div>

            <div className="space-y-2">
                <Label htmlFor={`trans-title-${language}`}>Title ({language.toUpperCase()})</Label>
                <Input 
                    id={`trans-title-${language}`}
                    value={title} 
                    onChange={(e) => { setTitle(e.target.value); markHumanEdit(); }} 
                    onBlur={() => handleSave()}
                    className={isAiGenerated ? "bg-form-notice-bg" : ""}
                />
            </div>

            <div className="space-y-2">
                <Label htmlFor={`trans-desc-${language}`}>Description ({language.toUpperCase()})</Label>
                <div className={isAiGenerated ? "rounded-md bg-form-notice-bg" : ""}>
                    <RichTextEditor
                        content={description}
                        onChange={(val) => { setDescription(val); markHumanEdit(); }}
                        placeholder={`Translated description in ${language.toUpperCase()}...`}
                        className="min-h-[150px]"
                    />
                </div>
            </div>
            
            <div className="grid grid-cols-2 gap-4 mt-6 pt-4 border-t border-form-line">
                <div className="space-y-2">
                    <Label htmlFor={`trans-meta-${language}`}>Meta title ({language.toUpperCase()})</Label>
                    <Input 
                        id={`trans-meta-${language}`}
                        value={metaTitle} 
                        onChange={(e) => { setMetaTitle(e.target.value); markHumanEdit(); }} 
                        onBlur={() => handleSave()}
                        className="bg-transparent"
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor={`trans-meta-desc-${language}`}>Meta description ({language.toUpperCase()})</Label>
                    <Input 
                        id={`trans-meta-desc-${language}`}
                        value={metaDescription} 
                        onChange={(e) => { setMetaDescription(e.target.value); markHumanEdit(); }} 
                        onBlur={() => handleSave()}
                        className="bg-transparent"
                    />
                </div>
            </div>
        </div>
    );
}
