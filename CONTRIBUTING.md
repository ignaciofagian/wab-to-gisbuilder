# Contributing to wab-to-gisbuilder

Thank you for helping. This guide explains how changes reach the converter. It follows the same workflow as [GisBuilder](https://github.com/ignaciofagian/gisbuilder/blob/main/CONTRIBUTING.md).

## Reporting problems

The most useful report is a Web AppBuilder app that does not convert well. Try it in the [online migration tool](https://gisbuilder-landing.gisbuilder-landing.workers.dev/migrate/), then [open an issue in GisBuilder](https://github.com/ignaciofagian/gisbuilder/issues/new?template=wab_conversion.yml) with the app link, when it is public, and the migration report. Issues for the viewer, the builder and the converter are kept together there. Security problems go through [private advisories](SECURITY.md), never public issues.

## Proposing changes

1. Clone [GisBuilder](https://github.com/ignaciofagian/gisbuilder) next to this repository and build its configuration package (`pnpm --filter @ignaciofagian/gisbuilder-config build`). The converter validates its output against that package.
2. Fork this repository, or create a branch if you have write access, from an up-to-date `main`.
3. Make a focused change: one converter, widget or fix per pull request. Add a test next to the converter you change, with a trimmed fixture of the Web AppBuilder configuration it reads.
4. Run `pnpm verify`. It runs type checking, linting, the formatting check and the tests, and builds the package and the browser worker: the same checks a maintainer runs before merging.
5. Open a pull request with the template filled in.

For larger changes, open an issue first so the approach can be agreed before the work starts.

## Conventions

- **Language.** Code, comments, documentation and commit messages are in English.
- **The migration report.** Anything the converter drops or changes is reported as not migrated, migrated with differences, or a note. A silent difference is a bug.
- **Secured content.** Tokens never reach the output or the report, and are sent only to the hosts they belong to.
- **The configuration contract.** The converter writes what `@ignaciofagian/gisbuilder-config` accepts. A new widget or setting is added to GisBuilder first.
- **Changelog.** Changes users notice get a line under _Unreleased_ in the [changelog](CHANGELOG.md), in the same pull request.

## Branches

`main` is always releasable. It is protected: changes reach it only through a pull request, and it cannot be force-pushed or deleted. Its history is linear, one commit per pull request.

Work happens on short-lived branches named `<type>/<short-description>`, in lowercase with hyphens, where the type is the one the change will have in its Conventional Commit title: `feat/`, `fix/`, `perf/`, `refactor/`, `docs/`, `test/` or `chore/`. For example `feat/near-me-widget` or `fix/legacy-label-expressions`.

- Keep a branch alive for days, not weeks. Open a draft pull request early if the work takes longer.
- To bring in new work from `main`, rebase onto it (`git fetch && git rebase origin/main`) instead of merging `main` into the branch.
- Branches are deleted on GitHub when their pull request is merged. Clean up local copies with `git fetch --prune` and `git branch -D <branch>`.

## Pull requests

- **One concern per pull request.** A refactor that prepares a feature goes in its own commit, or its own pull request, before the feature. Aim for a diff a reviewer can read in one sitting, about 400 changed lines without fixtures and lock files.
- **The title is the commit message.** Use a [Conventional Commit](https://www.conventionalcommits.org/): `type: summary` or `type(scope): summary`, in the imperative, lowercase after the colon, no final period, at most 72 characters. Useful scopes are `widgets`, `layers`, `labels`, `cli` and `worker`. Mark breaking changes to the CLI or the library API with `!` and explain them in the description.
- **The description says why.** Fill in the template: what changes, why, and which apps were used to check it.
- **Draft until ready.** Review your own diff before marking it ready for review.
- **Changes that need GisBuilder.** When a change needs a new widget or setting in the configuration contract, the GisBuilder pull request comes first. This one says `Depends on ignaciofagian/gisbuilder#<number>` and is merged after it.

## Review and merging

Pull requests are reviewed and merged by the maintainer. There is no automated CI yet, so before merging the maintainer:

1. Checks that the branch is up to date with `main` and has no conflicts.
2. Checks out the pull request and runs `pnpm verify`.
3. Checks that every review conversation is resolved. GitHub requires this.
4. Merges with **Squash and merge**, the only method allowed, keeping the pull request title and summarizing the description as the commit body.

## Releases

Versions follow [Semantic Versioning](https://semver.org/).

1. Open a `chore(release): vX.Y.Z` pull request that moves the [changelog](CHANGELOG.md) entries from _Unreleased_ to the new version and updates the version in `package.json`.
2. After it is merged, tag that commit on `main`, build the browser worker and publish the GitHub release with the changelog section as its notes and `dist/worker/converter-worker.js` attached:

   ```sh
   git switch main && git pull --ff-only
   pnpm build:browser
   git tag -a vX.Y.Z -m "wab-to-gisbuilder X.Y.Z"
   git push origin vX.Y.Z
   gh release create vX.Y.Z dist/worker/converter-worker.js --title "wab-to-gisbuilder X.Y.Z" --notes-file <changelog-section>
   ```

Release tags (`v*`) are protected: they cannot be moved or deleted. A mistake in a release is fixed with a new patch release.

By contributing, you agree that your contributions are licensed under the [GNU Affero General Public License v3.0](LICENSE).
