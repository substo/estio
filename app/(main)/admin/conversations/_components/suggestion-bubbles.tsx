import { Sparkles } from "lucide-react";
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
    isMobileAiSuggestionDefaultCollapsed,
    usePersistentAiSuggestionsCollapsed,
} from "./use-persistent-ai-suggestions-collapsed";

interface SuggestionBubblesProps {
    suggestions: string[];
    onSelect: (text: string) => void;
    disabled?: boolean;
    className?: string;
}

export function SuggestionBubbles({ suggestions, onSelect, disabled, className }: SuggestionBubblesProps) {
    const [collapsed, setCollapsed] = usePersistentAiSuggestionsCollapsed(
        "idx.conversations.aiSuggestionBubblesCollapsed.v1",
        isMobileAiSuggestionDefaultCollapsed()
    );

    if (!suggestions || suggestions.length === 0) return null;

    return (
        <TooltipProvider delayDuration={200}>
            <div className={cn(
                "flex min-w-0 items-center gap-1.5 bg-gradient-to-r from-[color:color-mix(in_srgb,var(--form-soft)_60%,var(--form-surface))] to-transparent border-t border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] motion-safe:animate-in motion-safe:slide-in-from-bottom-1 motion-safe:fade-in motion-safe:duration-200",
                className || "px-2 py-1"
            )}>
                {/* Single sparkle icon with tooltip */}
                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            type="button"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[color:color-mix(in_srgb,var(--form-soft)_70%,var(--form-surface))] text-form-accent transition-colors hover:bg-[color:color-mix(in_srgb,var(--form-soft)_80%,var(--form-surface))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)]"
                            onClick={() => setCollapsed((current) => !current)}
                            aria-label={collapsed ? "Open AI quick replies" : "Hide AI quick replies"}
                            title={collapsed ? "Open AI quick replies" : "Hide AI quick replies"}
                        >
                            <Sparkles className="w-3 h-3 text-form-accent" />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" align="start" className="max-w-[200px]">
                        <p className="text-xs">
                            <span className="font-medium">AI Quick Replies</span>
                            {collapsed ? " - click to show suggestions" : " - click a suggestion to generate a response"}
                        </p>
                    </TooltipContent>
                </Tooltip>

                {/* Suggestion bubbles */}
                {!collapsed && (
                    <div className="flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto overflow-y-hidden whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        {suggestions.map((suggestion, index) => (
                            <button
                                key={index}
                                type="button"
                                onClick={() => onSelect(suggestion)}
                                disabled={disabled}
                                className="max-w-[180px] shrink-0 rounded-full border border-[color:color-mix(in_srgb,var(--form-accent)_60%,transparent)] bg-form-surface px-2.5 py-1 text-xs text-form-body transition-colors hover:border-[color:color-mix(in_srgb,var(--form-accent)_40%,transparent)] hover:bg-form-soft disabled:opacity-50"
                            >
                                <span className="block truncate">{suggestion}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </TooltipProvider>
    );
}
