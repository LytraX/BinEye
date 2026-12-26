# Colours

Every colour of the app is a **role**: a name for what it's for, with its value in the dark and in the
light mode, in one table, [`src-shared/config/theme/colors.json`](../../../src-shared/config/theme/colors.json).
Nothing else says a colour: no `#1e293b` in a stylesheet or a component, and none of Joy's shades by
its number, which stays the same in both modes. The app is dark; most roles have no light value yet
and show `#fff` in the light mode. `npm run check-colours -- --open` lists them.

`src-app/ui/app-theme.ts` gives the table to Joy's theme, and Joy writes each role as a CSS variable
for both modes: `app.text.soft` is `--joy-colour-app-text-soft`. The page's `data-joy-color-scheme`
says which one is shown, so the variables follow it by themselves, in the documentation's static
pages, popovers and a tool's own window too. CSS's `light-dark()` would do the same, but the older
web views BinEye runs in don't have it.

| Where | How |
| --- | --- |
| A stylesheet | `var(--joy-colour-app-text-soft)` |
| A component, a constant | `themeCssColor('app.text.soft')`, that variable |
| A canvas | `drawnColors(TABLE)` or `drawnColor(colour)` (`src-app/ui/theme-mode.ts`): the values in the mode shown |
| A page or a file that leaves the app | `themeColor('app.text.soft', 'light')`: a mode of its own |

Where one of Joy's own roles means the same (`text-primary`, `background-surface`,
`neutral-outlinedBorder`, `primary-solidBg`), it is used in place of a new one.

**Drawing on a canvas.** A canvas can't read a variable. Keep the roles in a constant with
`themeCssColor`, turn them into values as you draw, and draw again when the mode changes:
`useThemeMode()` in a component's effect, `useDrawnColors(TABLE)` where the drawing is given its
colours, `onThemeMode(listener)` outside React. A value kept from an earlier drawing is the old
mode's. `src-app/canvas-modes.test.tsx` changes the mode under each drawing: add yours there.

**A new role** goes in the table under what it belongs to (`app`, `nodeCanvas`, `tools.<tool>`), named
for its use, not its look (`row.hover`, not `lightGrey`). Look first for one that means the same;
two that only look alike today stay two.

**The check.** `npm run check-colours` (`scripts/check-colours.mjs`, in `npm run check`) fails on a
colour written out, a shade by its number, a name the table doesn't have and a role nothing uses. In
TypeScript a name is of the type `ThemeRole`, the table's paths, so the type checker finds a missing one
also in a condition, in a table of names and in a composed one (`` `app.status.${kind}` ``). What
isn't the theme's (the colour tool's values, the exported images' and pages' own colours, the page of a
render error) is in the script's list, each with its reason.
