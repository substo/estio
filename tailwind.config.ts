import type { Config } from "tailwindcss";

import svgToDataUri from "mini-svg-data-uri";
import colors from "tailwindcss/colors";
import flattenColorPalette from "tailwindcss/lib/util/flattenColorPalette";

const config: Config = {
  // Merging the content arrays and removing duplicates
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/**/*.{ts,tsx}",
  ],
  // Enabling dark mode
  darkMode: "class", // Assuming you want to enable dark mode based on the class strategy
  theme: {
    // Merging container configuration from the second file
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      // Merging backgroundImage from the first file
      backgroundImage: {
        "gradient-radial": "radial-gradient(var(--tw-gradient-stops))",
        "gradient-conic":
          "conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "sans-serif"],
        heading: ["var(--font-heading)", "sans-serif"],
        form: "var(--form-font)",
      },
      // Merging colors, borderRadius, keyframes, and animation from the second file
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // Form design system colours; light and dark values live in components/form/tokens.css.
        form: {
          canvas: "var(--form-canvas)",
          surface: "var(--form-surface)",
          soft: "var(--form-soft)",
          "soft-hover": "var(--form-soft-hover)",
          line: "var(--form-line)",
          ink: "var(--form-ink)",
          body: "var(--form-body)",
          muted: "var(--form-muted)",
          accent: "var(--form-accent)",
          "on-accent": "var(--form-on-accent)",
          removed: "var(--form-removed)",
          "removed-bg": "var(--form-removed-bg)",
          "removed-text": "var(--form-removed-text)",
          added: "var(--form-added)",
          "added-bg": "var(--form-added-bg)",
          "added-text": "var(--form-added-text)",
          notice: "var(--form-notice)",
          "notice-bg": "var(--form-notice-bg)",
          danger: "var(--form-danger)",
          "tile-blue": "var(--form-tile-blue)",
          "tile-warm": "var(--form-tile-warm)",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        // Form radii (components/form/tokens.css).
        "form-pill": "var(--form-radius-pill, 100px)",
        "form-tile": "var(--form-radius-tile, 28px)",
        "form-dialog": "var(--form-radius-dialog, 28px)",
        "form-block": "var(--form-radius-block, 19px)",
        "form-field": "var(--form-radius-field, 14px)",
        "form-chip": "var(--form-radius-chip, 9px)",
        "form-cite": "var(--form-radius-cite, 7px)",
      },
      fontSize: {
        "form-caption": "var(--form-text-caption)",
        "form-small": "var(--form-text-small)",
        "form-control": "var(--form-text-control)",
        "form-body": "var(--form-text-body)",
        "form-row": "var(--form-text-row)",
        "form-lead": "var(--form-text-lead)",
        "form-h3": "var(--form-text-h3)",
        "form-h2": "var(--form-text-h2)",
        "form-tile": "var(--form-text-tile)",
        "form-h1": "var(--form-text-h1)",
      },
      spacing: {
        "form-0": "var(--form-space-0)",
        "form-1": "var(--form-space-1)",
        "form-2": "var(--form-space-2)",
        "form-3": "var(--form-space-3)",
        "form-4": "var(--form-space-4)",
        "form-5": "var(--form-space-5)",
        "form-6": "var(--form-space-6)",
      },
      boxShadow: {
        "form-raised": "var(--form-shadow-raised)",
        "form-floating": "var(--form-shadow-floating)",
        "form-dialog": "var(--form-shadow-dialog)",
        "form-toast": "var(--form-shadow-toast)",
      },
      transitionDuration: {
        "form-instant": "var(--form-duration-instant)",
        "form-fast": "var(--form-duration-fast)",
        form: "var(--form-duration)",
        "form-slow": "var(--form-duration-slow)",
      },
      transitionTimingFunction: { form: "var(--form-ease, cubic-bezier(0.22, 0.75, 0.19, 1))" },
      keyframes: {
        "background-shine": {
          from: {
            backgroundPosition: "0 0",
          },
          to: {
            backgroundPosition: "-200% 0",
          },
        },
        "border-beam": {
          "100%": {
            "offset-distance": "100%",
          },
        },
        "logo-cloud": {
          from: { transform: "translateX(0)" },
          to: { transform: "translateX(calc(-100% - 4rem))" },
        },

        orbit: {
          "0%": {
            transform:
              "rotate(0deg) translateY(calc(var(--radius) * 1px)) rotate(0deg)",
          },
          "100%": {
            transform:
              "rotate(360deg) translateY(calc(var(--radius) * 1px)) rotate(-360deg)",
          },
        },
        gradient: {
          to: {
            backgroundPosition: "var(--bg-size) 0",
          },
        },
        shimmer: {
          "0%, 90%, 100%": {
            "background-position": "calc(-100% - var(--shimmer-width)) 0",
          },
          "30%, 60%": {
            "background-position": "calc(100% + var(--shimmer-width)) 0",
          },
        },
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "collapsible-down": {
          from: { height: "0" },
          to: { height: "var(--radix-collapsible-content-height)" },
        },
        "collapsible-up": {
          from: { height: "var(--radix-collapsible-content-height)" },
          to: { height: "0" },
        },
        buttonheartbeat: {
          "0%": {
            "box-shadow": '0 0 0 0 theme("colors.blue.500")',
            transform: "scale(1)",
          },
          "50%": {
            "box-shadow": '0 0 0 7px theme("colors.blue.500/0")',
            transform: "scale(1.05)",
          },
          "100%": {
            "box-shadow": '0 0 0 0 theme("colors.blue.500/0")',
            transform: "scale(1)",
          },
        },
      },
      animation: {
        "logo-cloud": "logo-cloud 30s linear infinite", // Adjust duration and timing as needed for your design.
        orbit: "orbit calc(var(--duration)*1s) linear infinite",
        gradient: "gradient 8s linear infinite",
        shimmer: "shimmer 8s infinite",
        buttonheartbeat: "buttonheartbeat 2s infinite ease-in-out",
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "collapsible-down": "collapsible-down 0.2s ease-out",
        "collapsible-up": "collapsible-up 0.2s ease-out",
        "border-beam": "border-beam calc(var(--duration)*1s) infinite linear",
        "background-shine": "background-shine 2s linear infinite",
      },
    },
  },
  // Merging plugins, adding any unique plugins from both files
  plugins: [
    require("tailwindcss-animate"),
    require("@tailwindcss/typography"),
    // Add other unique plugins here
    function ({ matchUtilities, theme }: any) {
      matchUtilities(
        {
          "bg-grid": (value: any) => ({
            backgroundImage: `url("${svgToDataUri(
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="${value}"><path d="M0 .5H31.5V32"/></svg>`
            )}")`,
          }),
          "bg-grid-small": (value: any) => ({
            backgroundImage: `url("${svgToDataUri(
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="8" height="8" fill="none" stroke="${value}"><path d="M0 .5H31.5V32"/></svg>`
            )}")`,
          }),
          "bg-dot": (value: any) => ({
            backgroundImage: `url("${svgToDataUri(
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="16" height="16" fill="none"><circle fill="${value}" id="pattern-circle" cx="10" cy="10" r="1.6257413380501518"></circle></svg>`
            )}")`,
          }),
        },
        { values: flattenColorPalette(theme("backgroundColor")), type: "color" }
      );
    },
  ],
};

export default config;
