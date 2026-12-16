import { cn } from "@/lib/utils";

/** The lead score as a round chip. Higher scores are darker; the number is always shown, so colour is never the only signal. */
export function LeadScoreBadge({ score }: { score: number }) {
    const tone =
        score >= 80 ? 'bg-[var(--form-accent)] text-[var(--form-on-accent)]' :
        score >= 60 ? 'bg-[color-mix(in_srgb,var(--form-accent)_70%,var(--form-surface))] text-[var(--form-on-accent)]' :
        score >= 30 ? 'bg-[color-mix(in_srgb,var(--form-accent)_30%,var(--form-surface))] text-[var(--form-ink)]' :
                      'bg-[var(--form-soft)] text-[var(--form-muted)]';

    return (
        <span
            className={cn("inline-flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold", tone)}
            title={`Lead score: ${score}`}
            aria-label={`Lead score ${score}`}
        >
            {score}
        </span>
    );
}
