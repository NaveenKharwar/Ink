# Accessibility

Ink targets WCAG 2.2 Level AA. The conformance evaluation is in progress.

The web application uses semantic controls, keyboard interaction, reduced-motion preferences and three selectable colour schemes. Its accessibility evaluation covers signed-out and signed-in screens, responsive layouts and interactive states.

## Checks

- `pnpm --filter @ink/web lint` checks JSX accessibility rules. The tracked ESLint suppression list records existing findings for review.
- `pnpm --filter @ink/web e2e accessibility.spec.ts` exercises the accessibility matrix and a keyboard journey through sign-in, writing, saving, search and reopening at 320 CSS pixels. The test uses a running local app and the disposable writer credentials described in [development](./development.md).
- `pnpm --filter @ink/web accessibility:report` creates `apps/web/test-results/conformance-report.json` from the browser test evidence. Each applicable WCAG criterion requires an evaluation decision. A successful automated scan provides partial evidence.
- `pnpm --filter @ink/web lighthouse` evaluates the local built app's public entry page. Use `E2E_BASE_URL` if the build runs on a port other than 4173. The reports are written to `apps/web/test-results/lighthouse`.

For a manual evaluation, record the evaluated revision, date, scope, complete workflows, browsers and assistive technology in the assessment notes. Pass a JSON file keyed by success criterion ID to `pnpm --filter @ink/web accessibility:report test-results /path/to/manual-results.json`. Each entry has a `status` of `pass`, `fail` or `inapplicable` and an `evidence` string that points to the observations. The report keeps browser findings and missing checkpoints visible alongside those decisions.

Screen-reader workflows, meaningful accessible descriptions, content structure, real input devices and complete user journeys require further evaluation. The [WCAG 2.2 recommendation](https://www.w3.org/TR/WCAG22/) defines the conformance criteria. [WCAG-EM](https://www.w3.org/WAI/test-evaluate/conformance/wcag-em/) describes a methodology for evaluating them.

Report an accessibility problem through **Help improve Ink** in Profile or open a [GitHub issue](https://github.com/NaveenKharwar/Ink/issues). Please describe the screen, input method or assistive technology, and the difficulty you encounter.
