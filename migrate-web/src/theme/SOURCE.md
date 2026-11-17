# Where the theme comes from (M1.9, EE1)

M approved copying Argus's look from the live Argus site for now (2026-11-17). Potato owns the branding and may replace any of this.

## The live site

- **URL found in this repo:** `ARGUS_INTEGRATION.md:5` ("Site: https://arguspad.io"). On 2026-11-17, `https://arguspad.io/` answered `307` with `location: https://argus.world`, and `https://argus.world/` answered `200`.
- **Read on 2026-11-17** from its three stylesheets (`/_next/static/chunks/01dpawzo4vf6c.css`, `1bkfo3g5_nii9.css`, `2q2wqme8rgvvr.css`) and its HTML:
  - colours: the `:root` block (light, the default) and the `.dark` block, hex values, copied into `theme.css` token for token where the page has a use for them (`--background`, `--foreground`, `--card`, `--surface-raised`, `--primary` and its hover and edge, `--muted`, `--muted-foreground`, `--destructive`, `--success`, `--warning`, `--border`, `--input`, `--ring`, `--panel-shadow`, `--button-shadow`). `--surface`, the `*-bg` tints and `--code-*` are this page's own, derived from those.
  - font: Inter, for headings, body and mono alike (`--font-heading`, `--font-sans` and `--font-mono` all resolve to `var(--font-inter)`); `body { line-height: 1.6 }`.
  - spacing and shape: `--radius: .75rem`, `--page-inline: clamp(1rem, 4vw, 2.5rem)`, a `max-w-7xl` page column, a bordered header and footer.

## Files copied

| File | Source | sha256 |
|---|---|---|
| `brand/argus-mark.svg` (8,968 bytes) | `https://argus.world/icon.svg` (the site's icon: the eye mark on its black disc, the same mark as the header's wordmark) | `96b2f9886c26ee7753efb481ff0630a5d887fc1455dc33d617a1c91b7db279fd` |
| `fonts/inter-variable.woff2` (345,588 bytes) | `https://argus.world/_next/static/media/inter_variable-s.p.1m0tgkv8un49s.woff2` (the face the live site serves) | `8af7bd5b545567adffb3dfceb5bedb353a522d7bf1b3a2b8af7b6064156babc0` |
| `fonts/OFL.txt` | Inter's licence, SIL Open Font License 1.1, from `rsms/inter` `LICENSE.txt` | |

The SVG was checked before copying: no `<script>`, no `href`, no event attributes.

## Cross-check against `ark-web/`

`ark-web/` is **not** what the live site runs today. Its theme (`ark-web/app/globals.css:118-202` light, `:259-411` dark; `ark-web/tailwind.config.ts`) uses a different token set (`--page-rgb`, `--gold-rgb` as the violet accent `138 36 178` in light, `206 132 235` in dark) and three faces (Geist, Inter and Geist Mono, `ark-web/app/layout.tsx:29-71`), with light as the bare `:root` (`ark-web/THEME-CONTRACT.md`). The live site uses Inter only and a violet primary of `#7933e0` light, `#8347e9` dark. Both agree on the violet accent, a light default and an 8 to 12 px card radius. Where they differ, this page follows the live site, as EE1 says.
