"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { updateSiteSettings } from "./actions";
import { Input } from "@/components/ui/input";

import { Button } from "@/components/ui/button";
import { FormButton } from "@/components/form/button";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { MediaUploader } from "@/components/ui/media-uploader";
import { X, Sparkles, Loader2, ChevronDown, ChevronUp, Plus, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from "@/components/ui/collapsible";
import Link from "next/link";

const initialState = {
    message: "",
    errors: {},
};

function SubmitButton() {
    const { pending } = useFormStatus();
    return <FormButton type="submit" variant="primary" loading={pending}>Save changes</FormButton>;
}

export function SiteSettingsForm({
    initialData,
    locationId,
    locationName,
    locationTimeZone,
    settingsVersion,
    realEstateEnabled = true,
}: {
    initialData: any,
    locationId: string,
    locationName: string,
    locationTimeZone: string,
    settingsVersion: number,
    realEstateEnabled?: boolean
}) {
    const [state, action] = useActionState(updateSiteSettings, initialState);
    const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

    // Safe access to JSON fields
    const theme = initialData?.theme as any || {};
    const hero = initialData?.heroContent as any || {};
    const marketProfile = initialData?.marketProfile as any || {};

    // --- STATE FOR CONTROLLED INPUTS (AI DESIGNER) ---
    const [brandName, setBrandName] = useState<string>(theme.logo?.textTop || "");
    const [brandTagline, setBrandTagline] = useState<string>(theme.logo?.textBottom || "");
    const [primaryColor, setPrimaryColor] = useState<string>(theme.primaryColor || initialData?.primaryColor || "#000000");
    // Advanced Colors
    const [secondaryColor, setSecondaryColor] = useState<string>(theme.secondaryColor || initialData?.secondaryColor || "#ffffff");
    const [accentColor, setAccentColor] = useState<string>(theme.accentColor || initialData?.accentColor || "#f5f5f5");
    const [backgroundColor, setBackgroundColor] = useState<string>(theme.backgroundColor || "#ffffff");
    const [textColor, setTextColor] = useState<string>(theme.textColor || "#000000");


    const [logoUrl, setLogoUrl] = useState<string>(theme.logo?.url || "");
    const [lightLogoUrl, setLightLogoUrl] = useState<string>(theme.logo?.lightUrl || "");
    const [iconUrl, setIconUrl] = useState<string>(theme.logo?.iconUrl || "");
    const [faviconUrl, setFaviconUrl] = useState<string>(theme.logo?.faviconUrl || "");

    // Removed duplicate navLinks state management
    const [headerStyle, setHeaderStyle] = useState<string>(theme.headerStyle || "transparent");

    // AI Designer State
    const [aiInstruction, setAiInstruction] = useState("");
    const [isGeneratingTheme, setIsGeneratingTheme] = useState(false);
    const [useResearchUrl, setUseResearchUrl] = useState(false);
    const [researchUrl, setResearchUrl] = useState("");
    const [isAdvancedColorsOpen, setIsAdvancedColorsOpen] = useState(false);

    const handleAiThemeGenerate = async () => {
        if (!aiInstruction && !useResearchUrl) {
            toast.error("Please enter instructions or enable URL research.");
            return;
        }

        setIsGeneratingTheme(true);
        try {
            const { generateSiteTheme } = await import("@/app/(main)/admin/content/ai-actions");
            const currentConfig = { brandName, brandTagline, primaryColor };

            // Determine research URL
            let targetResearchUrl = undefined;
            if (useResearchUrl) {
                // Use local researchUrl state
                targetResearchUrl = researchUrl || (initialData?.domain ? (initialData.domain.startsWith("/") ? new URL(initialData.domain, window.location.origin).href : `https://${initialData.domain}`) : undefined);

                if (!targetResearchUrl) {
                    toast.error("Enter an Existing Website URL to research.");
                    setIsGeneratingTheme(false);
                    return;
                }
            }

            const result = await generateSiteTheme(locationId, aiInstruction || "Generate a theme.", currentConfig, targetResearchUrl);

            if (result.success && result.theme) {
                // Auto-fill form
                if (result.theme.brandName) setBrandName(result.theme.brandName);
                if (result.theme.brandTagline) setBrandTagline(result.theme.brandTagline);
                if (result.theme.primaryColor) setPrimaryColor(result.theme.primaryColor);
                toast.success("Theme generated! Review changes below.");
            } else {
                toast.error(result.error || "Failed to generate theme.");
            }
        } catch (error) {
            console.error(error);
            toast.error("Something went wrong.");
        } finally {
            setIsGeneratingTheme(false);
        }
    };

    // --- PREVIEW COMPONENT ---
    const ThemePreview = () => (
        <div className="border rounded-xl overflow-hidden shadow-sm mt-6">
            <div className="bg-form-soft border-b px-4 py-2 text-xs font-medium text-form-muted flex justify-between items-center">
                <span>Theme preview</span>
                <span className="bg-form-surface px-2 py-0.5 rounded border text-xs">Live updates</span>
            </div>
            {/* Mock Header */}
            <div className="border-b px-6 py-4 flex justify-between items-center" style={{ backgroundColor: backgroundColor }}>
                <div>
                    <h4 className="font-bold text-lg leading-tight" style={{ color: primaryColor }}>{brandName || "Brand name"}</h4>
                    {brandTagline && <p className="text-xs" style={{ color: textColor }}>{brandTagline}</p>}
                </div>
                <nav className="hidden md:flex gap-4 text-sm font-medium" style={{ color: textColor }}>
                    <span>Home</span>
                    <span>About</span>
                    <span>Services</span>
                    <span className="px-3 py-1.5 rounded-full text-white text-xs" style={{ backgroundColor: primaryColor }}>Contact</span>
                </nav>
            </div>
            {/* Mock Hero */}
            <div className="relative h-64 flex flex-col items-center justify-center text-center px-4 overflow-hidden" style={{ backgroundColor: accentColor }}>
                {hero.backgroundImage && <img src={hero.backgroundImage} className="absolute inset-0 w-full h-full object-cover opacity-20" alt="Hero BG" />}
                <div className="relative z-10 max-w-lg space-y-3">
                    <h2 className="text-3xl font-extrabold tracking-tight" style={{ color: textColor }}>{hero.headline || "Your main headline"}</h2>
                    <p className="text-lg opacity-80" style={{ color: textColor }}>{hero.subheadline || "Subheadline goes here describing the value proposition."}</p>
                    <div className="pt-2">
                        <button className="px-6 py-2.5 rounded-lg text-white font-medium shadow-md hover:opacity-90 transition-opacity" style={{ backgroundColor: primaryColor }}>
                            Get Started
                        </button>
                    </div>
                </div>
            </div>
            {/* Mock Features (Demonstrating Secondary Color) */}
            <div className="grid grid-cols-2 gap-4 p-6" style={{ backgroundColor: secondaryColor }}>
                <div className="bg-form-surface/50 p-4 rounded-lg flex items-center justify-center text-sm font-medium" style={{ color: textColor }}>
                    Feature 1
                </div>
                <div className="bg-form-surface/50 p-4 rounded-lg flex items-center justify-center text-sm font-medium" style={{ color: textColor }}>
                    Feature 2
                </div>
            </div>
        </div>
    );

    return (
        <div className="space-y-8">
            {/* AI DESIGNER PANEL */}
            <div className="bg-gradient-to-r from-indigo-50 to-purple-50 border border-form-line rounded-xl p-6 relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-10">
                    <Sparkles className="w-24 h-24 text-form-accent" />
                </div>
                <div className="relative z-10">
                    <div className="flex items-center gap-2 mb-2 text-form-accent">
                        <Sparkles className="w-5 h-5" />
                        <h3 className="text-lg font-bold">AI theme designer</h3>
                    </div>

                    <div className="space-y-4">
                        <p className="text-sm text-form-accent max-w-lg">
                            Describe your style or provide a URL to extract branding from.
                        </p>

                        <div className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                id="useResearchUrl"
                                className="w-4 h-4 rounded border-form-line text-form-accent focus:ring-form-line"
                                checked={useResearchUrl}
                                onChange={(e) => setUseResearchUrl(e.target.checked)}
                            />
                            <label htmlFor="useResearchUrl" className="text-sm font-medium text-form-accent cursor-pointer select-none">
                                Research details from "Existing website URL"
                            </label>
                        </div>

                        {useResearchUrl && (
                            <Input
                                placeholder="https://example.com"
                                className="bg-form-surface border-form-line focus-visible:ring-form-line mb-2"
                                value={researchUrl}
                                onChange={(e) => setResearchUrl(e.target.value)}
                            />
                        )}

                        <div className="flex gap-3">
                            <Input
                                placeholder={useResearchUrl ? 'Additional context (e.g. "Focus on the blue tones")' : 'Describe your desired theme...'}
                                className="bg-form-surface border-form-line focus-visible:ring-form-line"
                                value={aiInstruction}
                                onChange={(e) => setAiInstruction(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAiThemeGenerate(); } }}
                            />
                            <Button
                                onClick={handleAiThemeGenerate}
                                disabled={isGeneratingTheme}
                                className="bg-form-accent hover:bg-form-accent text-white min-w-[140px]"
                            >
                                {isGeneratingTheme ? (
                                    <>
                                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                        Designing...
                                    </>
                                ) : (
                                    <>
                                        <Sparkles className="w-4 h-4 mr-2" />
                                        {useResearchUrl ? "Research & Apply" : "Auto-Fill"}
                                    </>
                                )}
                            </Button>
                        </div>
                    </div>
                </div>
            </div>

            {/* PREVIEW SECTION */}
            <ThemePreview />

            <form action={action} className="space-y-8">
                <input type="hidden" name="locationId" value={locationId} />
                <input type="hidden" name="settingsVersion" value={String(settingsVersion)} />


                {realEstateEnabled && <>
                {/* Domain Section */}
                <div className="space-y-4">
                    <h3 className="text-lg font-medium">Domain configuration</h3>
                    <div className="grid gap-2">
                        <Label htmlFor="locationName">Location name</Label>
                        <Input
                            id="locationName"
                            name="locationName"
                            placeholder="e.g. Downtown Cyprus"
                            defaultValue={locationName}
                        />
                        <p className="text-sm text-muted-foreground">
                            Internal location/business name stored on the Location record.
                        </p>
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="locationTimeZone">Default location timezone (IANA)</Label>
                        <Input
                            id="locationTimeZone"
                            name="locationTimeZone"
                            placeholder="e.g. Europe/Nicosia"
                            defaultValue={locationTimeZone || browserTimeZone}
                            list="location-timezone-options"
                        />
                        <datalist id="location-timezone-options">
                            <option value="Europe/Nicosia" />
                            <option value="Europe/Athens" />
                            <option value="Europe/London" />
                            <option value="UTC" />
                            <option value="Asia/Dubai" />
                            <option value="America/New_York" />
                        </datalist>
                        <p className="text-sm text-muted-foreground">
                            Organization-level fallback for scheduling when an agent profile has no timezone.
                        </p>
                        {state?.errors?.locationTimeZone && (
                            <p className="fm-note">{state.errors.locationTimeZone[0]}</p>
                        )}
                    </div>
                </div>

                <Separator />

                {/* Location Market Context */}
                <div className="space-y-4">
                    <div>
                        <h3 className="text-lg font-medium">Property market</h3>
                        <p className="text-sm text-muted-foreground">
                            Defines the geography, currency, and languages used when matching campaign properties for this location only.
                        </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="marketCountryCode">Country code</Label>
                            <Input
                                id="marketCountryCode"
                                name="marketCountryCode"
                                placeholder="e.g. ES"
                                defaultValue={marketProfile.countryCode || ""}
                                maxLength={2}
                            />
                            {state?.errors?.marketCountryCode && (
                                <p className="fm-note">{state.errors.marketCountryCode[0]}</p>
                            )}
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="marketCountryName">Country name</Label>
                            <Input
                                id="marketCountryName"
                                name="marketCountryName"
                                placeholder="e.g. Spain"
                                defaultValue={marketProfile.countryName || ""}
                            />
                            {state?.errors?.marketCountryName && (
                                <p className="fm-note">{state.errors.marketCountryName[0]}</p>
                            )}
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="marketLocale">Default locale</Label>
                            <Input
                                id="marketLocale"
                                name="marketLocale"
                                placeholder="e.g. es-ES or ar-AE"
                                defaultValue={marketProfile.locale || ""}
                            />
                            {state?.errors?.marketLocale && (
                                <p className="fm-note">{state.errors.marketLocale[0]}</p>
                            )}
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="marketCurrencyCode">Currency code</Label>
                            <Input
                                id="marketCurrencyCode"
                                name="marketCurrencyCode"
                                placeholder="e.g. EUR or AED"
                                defaultValue={marketProfile.currencyCode || ""}
                                maxLength={3}
                            />
                            {state?.errors?.marketCurrencyCode && (
                                <p className="fm-note">{state.errors.marketCurrencyCode[0]}</p>
                            )}
                        </div>
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="marketSupportedLanguages">Supported languages</Label>
                        <Input
                            id="marketSupportedLanguages"
                            name="marketSupportedLanguages"
                            placeholder="e.g. es, en, de"
                            defaultValue={Array.isArray(marketProfile.supportedLanguages) ? marketProfile.supportedLanguages.join(", ") : ""}
                        />
                        <p className="text-xs text-muted-foreground">Comma-separated language or locale codes used in this office&apos;s conversations.</p>
                        {state?.errors?.marketSupportedLanguages && (
                            <p className="fm-note">{state.errors.marketSupportedLanguages[0]}</p>
                        )}
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="marketServiceAreas">Service areas and aliases</Label>
                        <textarea
                            id="marketServiceAreas"
                            name="marketServiceAreas"
                            className="min-h-56 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            defaultValue={JSON.stringify(marketProfile.serviceAreas || [], null, 2)}
                            spellCheck={false}
                        />
                        <p className="text-xs text-muted-foreground">
                            JSON array using id, label, aliases, parentId, and kind. Kinds: country, region, city, district, locality, neighborhood.
                        </p>
                        {state?.errors?.marketServiceAreas && (
                            <p className="fm-note">{state.errors.marketServiceAreas[0]}</p>
                        )}
                    </div>
                </div>

                <Separator />

                {/* AI Settings Redirect */}
                <div className="flex items-center gap-2 p-4 bg-muted/30 rounded-lg">
                    <div className="p-2 bg-form-soft rounded text-form-accent">
                        <Sparkles className="w-5 h-5" />
                    </div>
                    <div>
                        <h4 className="font-semibold text-sm">AI Configuration</h4>
                        <p className="text-xs text-muted-foreground">
                            Manage AI connections, models and limits in the shared <Link href="/settings/ai?from=crm" className="text-form-accent hover:underline">AI Settings</Link> page.
                        </p>
                    </div>
                </div>

                <Separator />

                </>}

                {/* Theme & Branding Section */}
                <div className="space-y-4">
                    <h3 className="text-lg font-medium">Theme & Branding</h3>

                    <input type="hidden" name="logoUrl" value={logoUrl} />
                    <input type="hidden" name="lightLogoUrl" value={lightLogoUrl} />
                    <input type="hidden" name="iconUrl" value={iconUrl} />
                    <input type="hidden" name="faviconUrl" value={faviconUrl} />

                    {/* Brand Identity */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-4">
                            <Label>Brand logo</Label>
                            {logoUrl ? (
                                <div className="relative w-full h-32 rounded-lg overflow-hidden border bg-form-soft flex items-center justify-center">
                                    <img src={logoUrl} alt="Brand Logo" className="max-w-full max-h-full object-contain p-2" />
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        size="icon"
                                        className="absolute top-2 right-2 h-6 w-6"
                                        onClick={() => setLogoUrl("")}
                                    >
                                        <X className="h-3 w-3" />
                                    </Button>
                                </div>
                            ) : (
                                <MediaUploader
                                    locationId={locationId}
                                    onUploadComplete={(url) => setLogoUrl(url)}
                                    label="Upload logo"
                                    maxSizeMB={5}
                                />
                            )}
                            <p className="text-xs text-muted-foreground">Main logo (dark colour) - used on white header.</p>
                        </div>

                        <div className="space-y-4">
                            <Label>Alternative logo (light/white)</Label>
                            {lightLogoUrl ? (
                                <div className="relative w-full h-32 rounded-lg overflow-hidden border bg-form-ink flex items-center justify-center">
                                    <img src={lightLogoUrl} alt="Light Logo" className="max-w-full max-h-full object-contain p-2" />
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        size="icon"
                                        className="absolute top-2 right-2 h-6 w-6"
                                        onClick={() => setLightLogoUrl("")}
                                    >
                                        <X className="h-3 w-3" />
                                    </Button>
                                </div>
                            ) : (
                                <MediaUploader
                                    locationId={locationId}
                                    onUploadComplete={(url) => setLightLogoUrl(url)}
                                    label="Upload light logo"
                                    maxSizeMB={5}
                                />
                            )}
                            <p className="text-xs text-muted-foreground">Used on transparent header (dark backgrounds).</p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-4">
                                <Label>Brand icon (UI)</Label>
                                {iconUrl ? (
                                    <div className="relative w-full h-32 rounded-lg overflow-hidden border bg-form-soft flex items-center justify-center">
                                        <img src={iconUrl} alt="Brand Icon" className="max-w-full max-h-full object-contain p-2" />
                                        <Button
                                            type="button"
                                            variant="destructive"
                                            size="icon"
                                            className="absolute top-2 right-2 h-6 w-6"
                                            onClick={() => setIconUrl("")}
                                        >
                                            <X className="h-3 w-3" />
                                        </Button>
                                    </div>
                                ) : (
                                    <MediaUploader
                                        locationId={locationId}
                                        onUploadComplete={(url) => setIconUrl(url)}
                                        label="Upload icon"
                                        maxSizeMB={2}
                                    />
                                )}
                                <p className="text-xs text-muted-foreground">Displayed in Header/Footer next to text.</p>
                            </div>

                            <div className="space-y-4">
                                <Label>Favicon (browser tab)</Label>
                                {faviconUrl ? (
                                    <div className="relative w-full h-32 rounded-lg overflow-hidden border bg-form-soft flex items-center justify-center">
                                        <img src={faviconUrl} alt="Favicon" className="max-w-full max-h-full object-contain p-2" />
                                        <Button
                                            type="button"
                                            variant="destructive"
                                            size="icon"
                                            className="absolute top-2 right-2 h-6 w-6"
                                            onClick={() => setFaviconUrl("")}
                                        >
                                            <X className="h-3 w-3" />
                                        </Button>
                                    </div>
                                ) : (
                                    <MediaUploader
                                        locationId={locationId}
                                        onUploadComplete={(url) => setFaviconUrl(url)}
                                        label="Upload favicon"
                                        maxSizeMB={1}
                                    />
                                )}
                                <p className="text-xs text-muted-foreground">Displayed in the browser tab. (.ico, .png, .jpg)</p>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <div className="grid gap-2">
                                <Label htmlFor="brandName">Brand name (top line)</Label>
                                <Input
                                    id="brandName"
                                    name="brandName"
                                    placeholder="e.g. DOWN TOWN"
                                    value={brandName}
                                    onChange={(e) => setBrandName(e.target.value)}
                                />
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="brandTagline">Tagline (bottom line)</Label>
                                <Input
                                    id="brandTagline"
                                    name="brandTagline"
                                    placeholder="e.g. REAL ESTATE AGENCY"
                                    value={brandTagline}
                                    onChange={(e) => setBrandTagline(e.target.value)}
                                />
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4 pt-4">
                        <div className="grid gap-2">
                            <Label htmlFor="primaryColor">Primary brand colour</Label>
                            <div className="flex gap-2">
                                <Input
                                    id="primaryColor"
                                    name="primaryColor"
                                    type="color"
                                    className="w-12 h-10 p-1"
                                    value={primaryColor}
                                    onChange={(e) => setPrimaryColor(e.target.value)}
                                />
                                <Input
                                    disabled
                                    placeholder="#000000"
                                    value={primaryColor}
                                    className="flex-1"
                                />
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Main buttons, highlights, and active states.
                            </p>
                        </div>
                    </div>

                    <Collapsible
                        open={isAdvancedColorsOpen}
                        onOpenChange={setIsAdvancedColorsOpen}
                        className="border rounded-lg p-4 bg-muted/20"
                    >
                        <CollapsibleTrigger asChild>
                            <Button variant="ghost" size="sm" className="w-full justify-between p-0 hover:bg-transparent">
                                <span className="text-sm font-semibold text-form-ink">Advanced colour palette</span>
                                {isAdvancedColorsOpen ? (
                                    <ChevronUp className="h-4 w-4 text-form-muted" />
                                ) : (
                                    <ChevronDown className="h-4 w-4 text-form-muted" />
                                )}
                            </Button>
                        </CollapsibleTrigger>
                        <CollapsibleContent className="space-y-4 pt-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="grid gap-2">
                                    <Label htmlFor="secondaryColor">Secondary colour</Label>
                                    <div className="flex gap-2">
                                        <Input
                                            id="secondaryColor"
                                            name="secondaryColor"
                                            type="color"
                                            className="w-12 h-10 p-1"
                                            value={secondaryColor}
                                            onChange={(e) => setSecondaryColor(e.target.value)}
                                        />
                                        <Input
                                            disabled
                                            value={secondaryColor}
                                            className="flex-1"
                                        />
                                    </div>
                                    <p className="text-xs text-muted-foreground">Used for backgrounds, cards, and subtle elements.</p>
                                </div>

                                <div className="grid gap-2">
                                    <Label htmlFor="accentColor">Accent / hero background</Label>
                                    <div className="flex gap-2">
                                        <Input
                                            id="accentColor"
                                            name="accentColor"
                                            type="color"
                                            className="w-12 h-10 p-1"
                                            value={accentColor}
                                            onChange={(e) => setAccentColor(e.target.value)}
                                        />
                                        <Input
                                            disabled
                                            value={accentColor}
                                            className="flex-1"
                                        />
                                    </div>
                                    <p className="text-xs text-muted-foreground">Used for large hero areas or decorative accents.</p>
                                </div>

                                <div className="grid gap-2">
                                    <Label htmlFor="backgroundColor">Page background</Label>
                                    <div className="flex gap-2">
                                        <Input
                                            id="backgroundColor"
                                            name="backgroundColor"
                                            type="color"
                                            className="w-12 h-10 p-1"
                                            value={backgroundColor}
                                            onChange={(e) => setBackgroundColor(e.target.value)}
                                        />
                                        <Input
                                            disabled
                                            value={backgroundColor}
                                            className="flex-1"
                                        />
                                    </div>
                                </div>

                                <div className="grid gap-2">
                                    <Label htmlFor="textColor">Main text colour</Label>
                                    <div className="flex gap-2">
                                        <Input
                                            id="textColor"
                                            name="textColor"
                                            type="color"
                                            className="w-12 h-10 p-1"
                                            value={textColor}
                                            onChange={(e) => setTextColor(e.target.value)}
                                        />
                                        <Input
                                            disabled
                                            value={textColor}
                                            className="flex-1"
                                        />
                                    </div>
                                </div>
                            </div>
                        </CollapsibleContent>
                    </Collapsible>

                </div>

                <Separator />

                {/* Contact Information Section */}
                <div className="space-y-4">
                    <h3 className="text-lg font-medium">Contact information (footer)</h3>
                    <div className="grid gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="contactAddress">Address</Label>
                            <Input
                                id="contactAddress"
                                name="contactAddress"
                                placeholder="123 Makariou Avenue, Limassol"
                                defaultValue={initialData?.contactInfo?.address || ""}
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="contactMapsLink">Google Maps link</Label>
                            <Input
                                id="contactMapsLink"
                                name="contactMapsLink"
                                placeholder="https://maps.google.com/..."
                                defaultValue={initialData?.contactInfo?.mapsLink || ""}
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="contactMapsLinkTitle">Google Maps link title (SEO)</Label>
                            <Input
                                id="contactMapsLinkTitle"
                                name="contactMapsLinkTitle"
                                placeholder="e.g. My Agency - Real Estate in City"
                                defaultValue={initialData?.contactInfo?.mapsLinkTitle || ""}
                            />
                            <p className="text-sm text-muted-foreground">
                                Use your brand name + category + location (e.g. "Down Town Cyprus - Real Estate Agency in Paphos"). This will be the link text, with the address displayed below.
                            </p>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="grid gap-2">
                                <Label htmlFor="contactMobile">Mobile number</Label>
                                <Input
                                    id="contactMobile"
                                    name="contactMobile"
                                    placeholder="+357 99 123 456"
                                    defaultValue={initialData?.contactInfo?.mobile || initialData?.contactInfo?.phone || ""}
                                />
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="contactLandline">Landline number</Label>
                                <Input
                                    id="contactLandline"
                                    name="contactLandline"
                                    placeholder="+357 25 123 456"
                                    defaultValue={initialData?.contactInfo?.landline || ""}
                                />
                            </div>
                            <div className="grid gap-2 md:col-span-2">
                                <Label htmlFor="contactEmail">Email</Label>
                                <Input
                                    id="contactEmail"
                                    name="contactEmail"
                                    placeholder="info@example.com"
                                    defaultValue={initialData?.contactInfo?.email || ""}
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <Separator />

                {/* Header Style Section */}
                <div className="space-y-4">
                    <h3 className="text-lg font-medium">Header configuration</h3>
                    <div className="grid gap-4">
                        <div className="grid gap-2">
                            <Label htmlFor="headerStyle">Default header style</Label>
                            <select
                                id="headerStyle"
                                name="headerStyle"
                                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                value={headerStyle}
                                onChange={(e) => setHeaderStyle(e.target.value)}
                            >
                                <option value="transparent">Transparent (Overlay)</option>
                                <option value="solid">Solid colour (background)</option>
                            </select>
                            <p className="text-sm text-muted-foreground">
                                <strong>Transparent:</strong> Header background is clear, overlaying the hero image. Becomes solid on scroll.<br />
                                <strong>Solid:</strong> Header has a solid background color at all times.
                            </p>
                        </div>
                    </div>
                </div>

                <Separator />

                <div className="flex items-center gap-2 p-4 bg-muted/30 rounded-lg">
                    <div className="p-2 bg-form-soft rounded text-form-accent">
                        <ExternalLink className="w-5 h-5" />
                    </div>
                    <div>
                        <h4 className="font-semibold text-sm">Navigation menu</h4>
                        <p className="text-xs text-muted-foreground">
                            Manage your site&apos;s header and footer links in the dedicated <Link href="/admin/content/website/navigation" className="text-form-accent hover:underline">Navigation builder</Link>.
                        </p>
                    </div>
                </div>


                {state?.errors?._form && (
                    <div className="p-3 bg-form-removed-bg text-form-danger text-sm rounded-md">
                        {state.errors._form}
                    </div>
                )}
                {state?.errors?._version && (
                    <div className="p-3 bg-form-removed-bg text-form-danger text-sm rounded-md">
                        {state.errors._version}
                    </div>
                )}

                {state?.message && (
                    <div className="p-3 bg-form-added-bg text-form-added-text text-sm rounded-md">
                        {state.message}
                    </div>
                )}

                <div className="flex justify-end">
                    <SubmitButton />
                </div>
            </form>
        </div>
    );
}
