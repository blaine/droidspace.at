# Droidspace console design

The public page introduces a Space through the conversations, decisions and commits a team shares. The adjacent form handles account and project choices. “New to Spaces?” expands in place so someone opening an invitation can read the instructions without losing the Space address or role in the URL fragment.

## Visual system

The ringed planet repeats the shape of the wordmark icon. A dotted field frames the illustration on wide screens. Below 831 CSS pixels the planet sits beside the introduction and the form follows in one column. The artwork uses inline SVG, and text uses system fonts. Keep decorative graphics hidden from assistive technology.

Use the paper and surface colors for the page and cards, ink for primary actions, and violet for emphasis and focus. Keep control edges stronger than decorative separators. The selected mode has a heavier lower edge and a forced-colors underline. Preserve the application’s pressed states, focusable project region, native review dialog and separate alert and status regions.

## Checks

Run `node --test test/design.test.mjs` from the package root. The tests cover shell hooks, welcome guidance, asset references and contrast of the main palette pairs. They cannot verify rendered focus, wrapping or announcements.

For browser checks, use disposable fixtures and intercept requests before navigation. Keep public handle lookup offline.

- Check the welcome page, demo, invitation and project review dialog at 320, 390, 768, 831 and 1280 CSS pixels. Use long synthetic handles and project keys. Check for horizontal scrolling and unreachable dialog actions.
- Tab to the welcome disclosure and press Space. Verify the focus ring, expanded instructions and unchanged invitation fragment. Continue through all modes and verify the pressed state.
- Check light, dark and forced colors. At high zoom verify that text wraps, feedback stays legible and controls remain reachable.
- With a screen reader, check the project region name, dialog title, progress updates and error announcements.
