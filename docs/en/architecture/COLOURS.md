# Colours

Every colour of the app is a **role**: a name for what it's for, with its value in the dark and in the
light mode, in one table, [`src-shared/config/theme/colors.json`](../../../src-shared/config/theme/colors.json).
Nothing else says a colour: no `#1e293b` in a stylesheet or a component, and none of Joy's shades by
its number, which stays the same in both modes. Which mode is shown: [Appearance](SETTINGS.md#appearance).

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
two that only look alike today stay two. Give it both values.

**The light values** aren't the dark ones turned round. A category keeps its hue in both modes, so an
op is found by the colour the user knows. The sheet and the tools' ground are a light grey, nodes and
menus white on it, and a shadow or a line parts what a lighter ground parts in the dark mode.
- **A header and its line.** In the dark mode a category's bright colour is a node's header, its outline,
  its bar in the ops panel and its place on the minimap. In the light mode the header is a pale tone, for
  the dark words on it, which nothing thin can be drawn in. So each header colour has a line's colour
  beside it (`categories` and `categoryLines`, `colours` and `colourLines`), the same value in the dark
  mode, and `lineOfColour(ground)` (`src-shared/typescript/theme/node-lines.ts`) gives it.
- **What can be read.** `src-app/ui/contrast.test.ts` works out the contrast of the roles in the light
  mode: 4.5 : 1 for a text on the ground it's on, 3 : 1 for an outline or a wire that means something. A
  new role that is a text or such a line goes in its lists.

**The check.** `npm run check-colours` (`scripts/check-colours.mjs`, in `npm run check`) fails on a
colour written out, a shade by its number, a name the table doesn't have and a role nothing uses. In
TypeScript a name is of the type `ThemeRole`, the table's paths, so the type checker finds a missing one
also in a condition, in a table of names and in a composed one (`` `app.status.${kind}` ``). What
isn't the theme's (the colour tool's values, the exported images' and pages' own colours, the page of a
render error) is in the script's list, each with its reason.
