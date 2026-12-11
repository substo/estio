# Self-hosted fonts

Inter and Montserrat (latin subset, variable weight) are SIL Open Font License 1.1 fonts, committed here so `next build` never contacts fonts.googleapis.com. Source: `@fontsource-variable/inter` and `@fontsource-variable/montserrat` 5.3.1. Licence texts sit alongside the files. Load them only through `next/font/local` (`lib/website/fonts.ts`, `app/sso/layout.tsx`).
