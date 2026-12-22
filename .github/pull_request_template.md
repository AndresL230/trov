<!-- Trov does not take outside pull requests (CONTRIBUTING.md). Please open an issue instead. -->

## What and why

<!-- What this changes and why. Link the issue if there is one: "Closes #123". -->

## How I tested it

<!-- The test files you ran, and anything you checked by hand in `pnpm dev`. -->

## Checklist

- [ ] `pnpm run typecheck` passes, and the tests for the areas I touched pass
- [ ] Tests added or updated for the behavior I changed
- [ ] A user-visible change has ONE patch line in the top entry of `web/src/releases.ts`, ending `(#N)`
- [ ] The matching `docs/architecture/` file is updated if I changed how an area works
- [ ] Any new migration is a new file, additive, and says how to undo it. No existing migration is edited
- [ ] No secrets, `.dev.vars`, dumps or real people's data in the diff
