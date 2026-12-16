"use client";

import { FileDown, Printer, ZoomIn, ZoomOut } from "lucide-react";
import { FormScope } from "@/components/form";
import { FormButton, FormButtonLink } from "@/components/form/button";

/** The toolbar above the print preview. It is Form chrome; the paper below keeps the print design. */
export function PropertyPrintPreviewActions({
    pdfHref,
    isZoomed,
    onToggleZoom,
}: {
    pdfHref: string;
    isZoomed?: boolean;
    onToggleZoom?: () => void;
}) {
    return (
        <FormScope className="print:hidden sticky top-0 z-20 shrink-0">
            <div className="fm-toolbar flex-wrap items-center justify-end gap-2 px-4 py-3 sm:px-8">
                {onToggleZoom && (
                    <FormButton variant="ghost" onClick={onToggleZoom} className="mr-auto" aria-pressed={isZoomed}
                        icon={isZoomed ? <ZoomOut aria-hidden="true" /> : <ZoomIn aria-hidden="true" />}>
                        {isZoomed ? "Fit to screen" : "Zoom to 100%"}
                    </FormButton>
                )}
                <FormButtonLink href={pdfHref} target="_blank" rel="noopener noreferrer" icon={<FileDown aria-hidden="true" />}>
                    Download PDF
                </FormButtonLink>
                <FormButton variant="primary" onClick={() => window.print()} icon={<Printer aria-hidden="true" />}>
                    Print or save as PDF
                </FormButton>
            </div>
        </FormScope>
    );
}
