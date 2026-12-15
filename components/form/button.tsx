import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type FormButtonVariant = "primary" | "secondary" | "surface" | "ghost" | "link" | "danger";
export type FormButtonSize = "md" | "sm" | "icon" | "icon-sm";
/** Shows a state without the pointer, for specimens. Never use it in product screens. */
export type ForcedState = "hover" | "active" | "focus";

export function formButtonClass({ variant = "secondary", size = "md", className }: { variant?: FormButtonVariant; size?: FormButtonSize; className?: string } = {}) {
  return cn("fm-btn", variant !== "secondary" && `fm-btn--${variant}`, (size === "sm" || size === "icon-sm") && "fm-btn--sm",
    (size === "icon" || size === "icon-sm") && "fm-btn--icon", className);
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cn("fm-kbd", className)}>{children}</kbd>;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: FormButtonVariant; size?: FormButtonSize; loading?: boolean; icon?: ReactNode; shortcut?: string; forceState?: ForcedState;
};

/**
 * Form's pill button. One `primary` per view. `loading` keeps the label width, sets aria-busy and blocks presses;
 * `shortcut` shows a key hint (and is announced through aria-keyshortcuts).
 */
export const FormButton = forwardRef<HTMLButtonElement, ButtonProps>(function FormButton(
  { variant = "secondary", size = "md", loading = false, icon, shortcut, forceState, className, children, disabled, type = "button", ...props }, ref) {
  return <button ref={ref} type={type} {...props} disabled={disabled || loading} aria-busy={loading || undefined}
    aria-keyshortcuts={shortcut ?? props["aria-keyshortcuts"]} data-force={forceState} className={formButtonClass({ variant, size, className })}>
    {loading ? <span className="fm-spinner" aria-hidden="true" /> : icon}
    {children}
    {loading && <span className="fm-sr">Working</span>}
    {shortcut && !loading && <Kbd>{shortcut}</Kbd>}
  </button>;
});

/** A link that looks like a Form button (navigation, not an action). */
export function FormButtonLink({ variant = "secondary", size = "md", icon, className, children, ...props }:
  AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: FormButtonVariant; size?: FormButtonSize; icon?: ReactNode }) {
  return <a {...props} className={formButtonClass({ variant, size, className })}>{icon}{children}</a>;
}
