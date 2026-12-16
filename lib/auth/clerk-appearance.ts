/**
 * Clerk's `appearance`, themed with Form. Clerk reads the Form variables from the page, so sign-in and sign-up follow the
 * light and dark theme of the surrounding FormScope. The fallbacks are Form's light values, for Clerk parts that open in a
 * portal outside the scope (the profile dialog).
 */
const ink = "var(--form-ink, #101114)";
const canvas = "var(--form-canvas, #fff)";

/** Same images the app header uses (`AppLogo`): the dark-text logo on light, the white-text logo on dark. */
const LOGO_LIGHT = "/images/estio logo/estio logo light mode 1K.png";
const LOGO_DARK = "/images/estio logo/estio logo dark mode 1K.png";

/** Form appearance for the resolved theme. Clerk's card logo is an image, so it needs the matching variant. */
export function formClerkAppearanceFor(theme: string | undefined, brand: string = "estio") {
  return {
    ...formClerkAppearance,
    layout: brand === "substo" ? {} : { logoImageUrl: theme === "dark" ? LOGO_DARK : LOGO_LIGHT },
  } as const;
}

export const formClerkAppearance = {
  variables: {
    colorPrimary: ink,
    colorBackground: canvas,
    colorInputBackground: "var(--form-soft, #f4f5f7)",
    colorInputText: ink,
    colorText: ink,
    colorTextSecondary: "var(--form-muted, #63666e)",
    colorTextOnPrimaryBackground: canvas,
    colorDanger: "var(--form-danger, #b92e31)",
    colorNeutral: ink,
    fontFamily: "var(--form-font, system-ui, sans-serif)",
    fontFamilyButtons: "var(--form-font, system-ui, sans-serif)",
    borderRadius: "var(--form-radius-field, 14px)",
  },
  elements: {
    cardBox: { boxShadow: "none", border: "0", borderRadius: "var(--form-radius-block, 19px)", background: "var(--form-soft, #f4f5f7)" },
    card: { background: "var(--form-soft, #f4f5f7)", boxShadow: "none" },
    footer: { background: "transparent" },
    formButtonPrimary: { borderRadius: "var(--form-radius-pill, 100px)", boxShadow: "none", textTransform: "none", fontWeight: 560 },
    socialButtonsBlockButton: { borderRadius: "var(--form-radius-pill, 100px)", border: "0", background: "var(--form-surface, #fff)" },
    formFieldInput: { border: "0", boxShadow: "none", background: "var(--form-surface, #fff)" },
    footerActionLink: { color: "var(--form-accent, #075fe8)" },
  },
} as const;
