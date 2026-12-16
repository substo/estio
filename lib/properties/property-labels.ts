/** Plain words for property codes, so pages never show `ACTIVE`, `PENDING` or `FEED` to a person. */

function titleCase(value: string): string {
    const text = value.replace(/[_-]+/g, " ").trim().toLowerCase();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

/** Listing state. Accepts the database code (`ACTIVE`) or the display word (`Active`). */
export function propertyStatusLabel(status: string | null | undefined): string {
    switch ((status || "").toUpperCase()) {
        case "ACTIVE": return "Available";
        case "RESERVED": return "Under offer";
        case "SOLD": return "Sold";
        case "RENTED": return "Rented";
        case "WITHDRAWN": return "Withdrawn";
        default: return titleCase(status || "") || "Not set";
    }
}

/** Visual tone for a status tag. Only meaning is carried by the text. */
export function propertyStatusTone(status: string | null | undefined): "ok" | "warn" | "plain" {
    switch ((status || "").toUpperCase()) {
        case "ACTIVE": return "ok";
        case "WITHDRAWN": return "warn";
        default: return "plain";
    }
}

/** Whether a property is shown on the public website. */
export function propertyPublicationLabel(status: string | null | undefined): string {
    switch ((status || "PUBLISHED").toUpperCase()) {
        case "PUBLISHED": return "On website";
        case "PENDING": return "Needs review";
        case "DRAFT": return "Draft";
        case "UNLISTED": return "Hidden";
        default: return titleCase(status || "") || "Not set";
    }
}

export function propertyGoalLabel(goal: string | null | undefined): string {
    switch ((goal || "").toUpperCase().replace(/\s+/g, "_")) {
        case "SALE":
        case "FOR_SALE": return "For sale";
        case "RENT":
        case "FOR_RENT": return "For rent";
        default: return titleCase(goal || "");
    }
}

/** Where a listing came from. */
export function propertySourceLabel(source: string | null | undefined): string {
    const value = (source || "").trim();
    switch (value.toUpperCase()) {
        case "FEED": return "XML feed";
        case "IDX":
        case "ESTIO":
        case "MANUAL": return "Added by hand";
        case "GHL": return "Imported";
        case "": return "Unknown";
        default: return titleCase(value);
    }
}

/** Result of the last feed check for one listing. */
export function feedSyncLabel(status: string | null | undefined): string {
    switch ((status || "").toUpperCase()) {
        case "CREATED": return "New in feed";
        case "UPDATED": return "Changed in feed";
        case "UNCHANGED": return "No change";
        case "": return "Not checked";
        default: return titleCase(status || "");
    }
}

export function formatPropertyPrice(amount: number | null | undefined, currency: string | null | undefined, goal?: string | null): string {
    if (!amount) return "Price on request";
    const text = new Intl.NumberFormat("en-GB", { style: "currency", currency: currency || "EUR", maximumFractionDigits: 0 }).format(amount);
    const rent = (goal || "").toUpperCase().replace(/\s+/g, "_");
    return rent === "RENT" || rent === "FOR_RENT" ? `${text} / month` : text;
}

/** "3 beds · 2 baths" with missing counts left out. */
export function propertyRoomsLabel(bedrooms: number | null | undefined, bathrooms: number | null | undefined): string {
    const parts: string[] = [];
    if (bedrooms) parts.push(`${bedrooms} ${bedrooms === 1 ? "bed" : "beds"}`);
    if (bathrooms) parts.push(`${bathrooms} ${bathrooms === 1 ? "bath" : "baths"}`);
    return parts.join(" · ");
}

/** "total_price" or "propertyLocation" to "Total price" or "Property location" (import review rows). */
export function humanFieldName(key: string): string {
    return titleCase(key.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
}
