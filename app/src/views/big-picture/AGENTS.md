# src/views/big-picture/

The ten-foot UI. It runs inside the desktop app (`BigPictureShell`, `bp-shell.tsx`) and as the whole Android TV app (`BpTvApp`, `bp-tv-app.tsx`, booted by `src/main-tv.tsx`).

## Entry and mounting

- `bp-tv-app.tsx` calls `setBpTvShell(true)` before mount: on TV, Big Picture must always mount (a kid profile that declined would leave a black screen). Don't add a guard that skips it.
- The desktop entry must never import `bp-tv-app.tsx` or `main-tv.tsx`; that would change the desktop bundle. Desktop opens Big Picture through `bp-entry-button.tsx` and `src/chrome/sidebar/big-picture-entry.tsx`.
- The TV entry has no PiP, modal, HDR overlay or remote window; those are desktop windows.
- `index-tv.html` builds with a `chrome87` target (`vite build --mode android`), so code reachable from it can't use newer syntax.

## Focus

- Big Picture has its own focus engine (`use-bp-focus.ts`, `bp-focus-core.ts`); the shell's keyboard navigation (`src/lib/keyboard-navigation.ts`) is off while it is open. Move focus only through the `bp-focus-core` helpers (`applyBpFocus`, `currentBpFocus`, `bpFocusScope`, `bpRailStep`).
- Mark rows and grids with `data-bp-row` / `data-bp-grid` and the first focus target with `data-bp-autofocus`. A focus candidate that can't take focus is rejected before it is chosen; keep the guard order and the DOM-query fallback in `bp-focus-core.ts`, which portalled surfaces rely on.
- Rows (`data-bp-scroll-x`) glide through `glideBpTrack`, never `behavior: "smooth"`: the browser's smooth scroll has a fixed duration, so the row would still move under a ring that already landed (`centerScroll` in `bp-focus-core.ts`).
- Disable a focusable with `data-bp-disabled="true"` plus `aria-disabled`, never the native `disabled` attribute: the pool selector only honours `data-bp-disabled`; a natively disabled button stays a candidate the engine cannot focus (`onboarding/bp-step-parts.tsx`).

## First two pages of setup on a TV

`onboarding/welcome/bp-first-pages.tsx` draws hello with the language, and "How do you want to watch?", over the whole screen; `BpOnboarding` shows it instead of the frame for the steps `language` and `watch`. It must look like the computer app's `src/components/first-run/welcome/`.

- Shared with it: `src/lib/first-run/` (day or night, language order, layout, what gets saved), `welcome/word.ts`, `pierPath`, `cut` and the pictures in `src/assets/welcome/`. Don't import `engine.ts`, `water.ts` or the shaders: the sticks are too slow for live water. `reflection.ts` draws the word in the water once.
- It has its own arrow keys through `setBpOnboardKeyHandler`; the big list and the "Leave setup?" question take them over while they are open.
- `chrome87` has no `inert`, `:is()` with a forgiving list, `safe center`, or unprefixed `mask-image`, so `welcome.css` can't be reused.

## Settings storage

- `bp-safe-area.ts` duplicates `STORAGE_KEY` from `src/lib/settings/defaults.ts` on purpose, so it can read overscan before settings load; change both together.
