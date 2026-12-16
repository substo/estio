/** Turns a stored code such as `not_required` or `assistantLiveTranslate` into plain words ("Not required", "Assistant live translate"). */
export function humanizeCode(value: string | null | undefined, empty = "Not set"): string {
    const text = String(value || "").trim();
    if (!text) return empty;
    const words = text.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim().toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}
