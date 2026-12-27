# Accessibility

Ink targets WCAG 2.2 Level AA. The conformance evaluation is in progress.

The web application uses semantic controls, keyboard interaction, reduced-motion preferences and three selectable colour schemes. Its accessibility evaluation covers signed-out and signed-in screens, responsive layouts and interactive states.

## Checks

- `pnpm --filter @ink/web lint` checks JSX accessibility rules. The tracked ESLint suppression list records existing findings for review.
- `pnpm --filter @ink/web e2e accessibility.spec.ts` exercises the accessibility matrix and a keyboard journey through sign-in, writing, saving, search and reopening at 320 CSS pixels. The test uses a running local app and the disposable writer credentials described in [development](./development.md).
- `pnpm --filter @ink/web accessibility:report` creates `apps/web/test-results/conformance-report.json` from the browser test evidence. Each applicable WCAG criterion requires an evaluation decision. A successful automated scan provides partial evidence.
- `pnpm --filter @ink/web lighthouse` evaluates the local built app's public entry page. Use `E2E_BASE_URL` if the build runs on a port other than 4173. The reports are written to `apps/web/test-results/lighthouse`.

## Latest entry-page Lighthouse baseline

![Lighthouse entry-page baseline: Performance 96, Accessibility 100, Best Practices 100, FCP 0.9 to 1.0 s, LCP 2.7 to 2.8 s, TBT 20 to 30 ms, CLS 0.](/docs/images/lighthouse-baseline.svg)

Measured on 25 December 2026 against the built local entry page (`http://127.0.0.1:4173/`, emulated mobile, two runs via `pnpm --filter @ink/web lighthouse`). These figures reflect the signed-out entry page on localhost and vary across machines and runs. Update this graphic on minor releases or dedicated performance changes.

For a manual evaluation, record the evaluated revision, date, scope, complete workflows, browsers and assistive technology in the assessment notes. Pass a JSON file keyed by success criterion ID to `pnpm --filter @ink/web accessibility:report test-results /path/to/manual-results.json`. Each entry has a `status` of `pass`, `fail` or `inapplicable` and an `evidence` string that points to the observations. The report keeps browser findings and missing checkpoints visible alongside those decisions.

Screen-reader workflows, meaningful accessible descriptions, content structure, real input devices and complete user journeys require further evaluation. The [WCAG 2.2 recommendation](https://www.w3.org/TR/WCAG22/) defines the conformance criteria. [WCAG-EM](https://www.w3.org/WAI/test-evaluate/conformance/wcag-em/) describes a methodology for evaluating them.

Report an accessibility problem through **Help improve Ink** in Profile or open a [GitHub issue](https://github.com/NaveenKharwar/Ink/issues). Please describe the screen, input method or assistive technology, and the difficulty you encounter.
