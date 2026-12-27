# DESIGN.md

Single source of truth for how WantNote looks. Read it before touching a screen; change values here, never in a page.

## 1. Project

- Kind: personal, phone-first web app
- Used by: one person, mostly on a phone, a minute a day
- Base system: Material 3 for spacing and breakpoints, Apple HIG for touch and hierarchy, because it is a phone app first
- Language: English
- In one line: a letter to Santa, kept by a very careful post office
- Signature: the airmail edge on the letter you write. Nothing else on the page competes with it

## 2. Tokens

`elf/public/tokens.css` is this block. Print it with:

    awk '/^```css tokens$/{f=1;next} /^```$/{f=0} f' DESIGN.md

```css tokens
:root {
  color-scheme: light dark;

  /* Spacing: number x 4px */
  --space-half: 0.125rem; /*  2 icon nudges only */
  --space-1: 0.25rem;     /*  4 icon and its label */
  --space-2: 0.5rem;      /*  8 inside one group */
  --space-3: 0.75rem;     /* 12 small padding */
  --space-4: 1rem;        /* 16 card padding, group to group */
  --space-6: 1.5rem;      /* 24 large card padding */
  --space-8: 2rem;        /* 32 between sections */
  --space-12: 3rem;       /* 48 between blocks (phone) */
  --space-16: 4rem;       /* 64 between blocks (desktop) */
  --space-24: 6rem;       /* 96 first screen only */

  /* Layout */
  --columns: 4;
  --page-margin: var(--space-4);
  --gutter: var(--space-4);
  --section-gap: var(--space-12);
  --page-max: 81rem;      /* 1296 */
  --measure: 36em;        /* about 36 CJK characters */

  /* Type: five sizes at most */
  --font: system-ui, -apple-system, "Segoe UI", Roboto, "PingFang TC", "Noto Sans TC", sans-serif;
  --font-letter: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Songti TC", serif; /* the letter and its title */
  --leading-body: 1.75;
  --text-small: 400 0.875rem/1.375rem var(--font);        /* 14/22 */
  --text-body: 400 1rem/var(--leading-body) var(--font);  /* 16/28 */
  --text-title: 600 1.25rem/1.75rem var(--font-letter);   /* 20/28 */
  --text-heading: 600 1.75rem/2.25rem var(--font-letter); /* 28/36 */
  --text-display: 600 2.5rem/3.25rem var(--font);         /* 40/52 */

  /* Touch */
  --target: 3rem;         /* 48 */

  /* Corners */
  --radius-control: 0.5rem;
  --radius-surface: 1rem;
  --radius-full: 999px;

  /* Color: named by use */
  --color-bg: light-dark(#EEF3F1, #0E1714);
  --color-surface: light-dark(#FFFFFF, #182420);
  --color-text: light-dark(#14231D, #EAF1ED);
  --color-muted: light-dark(#4F5F58, #A9B9B1);
  --color-border: light-dark(#748780, #728880);  /* control outlines */
  --color-line: light-dark(#D6E0DB, #2C3B35);    /* decorative lines */
  --color-accent: light-dark(#0F5B41, #86D9B2);  /* pine */
  --color-on-accent: light-dark(#FFFFFF, #06241A);
  --color-danger: light-dark(#A8202B, #FFB3AE);
  --color-ribbon: light-dark(#C2323C, #D9565C);  /* berry: the airmail edge, never a button */

  /* Motion */
  --motion-fast: 100ms;
  --motion-base: 200ms;
  --motion-slow: 300ms;
}
:root:lang(en) { --leading-body: 1.5; --measure: 60ch; }
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"] { color-scheme: dark; }
@media (min-width: 600px) {
  :root { --columns: 8; --page-margin: var(--space-6); --gutter: var(--space-6); }
}
@media (min-width: 840px) {
  :root { --columns: 12; --section-gap: var(--space-16); }
}
@media (prefers-reduced-motion: reduce) {
  :root { --motion-fast: 0ms; --motion-base: 0ms; --motion-slow: 0ms; }
}
```

## 3. Breakpoints

| Name | Width | Columns | Margin | What changes |
|---|---|---|---|---|
| Phone | 0 to 599 | 4 | 16 | one column |
| Tablet | 600 to 839 | 8 | 24 | one column, wider margins |
| Desktop | 840 and up | 12 | 24 | letter on the left, wall on the right |

## 4. Exceptions

- The airmail edge is 8px high and its stripes are 16px wide. It is a picture, not spacing.

## 5. Check log

| Date | Screen | Widths | Result |
|---|---|---|---|
| 2026-12-27 | all four | none in a browser | Flows run in a DOM simulator with no errors; contrast computed for light and dark, all pass. Nobody has looked at it yet, so the first person to open it should |
