# Nova Dream releases

## Update names and dates

Starting with **Nova Dream 4.0**, use the full product name and a single decimal digit. Start a generation at .0 and advance the decimal for a distinct milestone. Maintenance updates keep that number and receive a new title. Technical version 2.32.0 opens the 4.0 line. Preserve earlier labels exactly.

One generation can cover several technical releases. **Nova 2.9 Connect** covers versions 2.30.0 through 2.30.2. **Nova 3 Focus** starts with 2.31.0. Use a new whole number for a major change in the product, a single decimal for a distinct milestone and an optional short word for a memorable theme. Fixes keep the same generation. Never add a second decimal or patch count to a display name.

Give **every** update a unique title of a few plain words. For example, the GitHub title **Nova 3 Focus — Plan My Day · Dec 13, 2026** uses the same name, title and record date shown in Settings. The date describes the update record. GitHub retains its own publication date and time. For same-day investigation, use the original timestamps and time zones from release evidence. Never convert a build counter to a date.

1. Bump the technical version with `npm run version:bump -- patch` or `npm run version:bump -- minor` as appropriate. For a new technical line, extend its milestone range or add a milestone in `apps/client/src/release-title.ts`. Keep earlier mappings stable.
2. Record the exact version and new title in `docs/update-titles.json`. Add a heading such as `## [2.31.0] - 2026-12-13` and the actual changes to `CHANGELOG.md`. Keep preview and unreleased status intact.
3. Run `npm run version:names -- --write` in each application root. Review the changelog, current update metadata, build mapping and [release history](RELEASE-HISTORY.md), then run `npm run version:names`. The same data drives the app and both GitHub titles. The publishing script leaves existing releases and tags intact.
4. Compare the two titles for the exact version before publication. Preserve each edition’s own source, notes, visibility, tags and assets. The GitHub title alone never proves an install.

The package build ID has an independent counter. In `1.0.428`, the fixed prefix is `1.0.` and the counter is `428`. Keep the exact ID for installers, signatures, recovery, and support. Show it under **Technical Details**. Do not shorten other numbering schemes without verifying their meaning.

Only record historical versions and builds from matching package and release metadata or explicit evidence. Keep unknown values blank in the mapping. Show every verified pairing when several exist. `docs/source-dates.json` supplies verified UTC source dates for historical gaps, identified as such in the index. Past names and titles are retrospective. Never backdate publication.

## Source publication

Every user-visible update gets a new application version and a concise entry in this repository's `CHANGELOG.md`. Keep public notes limited to reusable features and setup information. Personal deployment records belong only in the private repository.

The main-branch quality workflow publishes a GitHub Release after all required checks pass. `scripts/github-release.mjs` reads the version and its matching changelog entry, checks repository visibility, and tags the verified source commit. It does not upload workspace data, credentials, recovery files or unsigned installers. An existing release is left intact; tags are never moved. The private repository uses `nova-vX.Y.Z` so Nova releases do not trigger the predecessor application's `v*` installer workflow. The standalone public repository uses `vX.Y.Z`.

The workflow's built-in GitHub token has write permission only in the release job. No additional account, server or subscription is required. VPS deployment remains optional and independent of source release publication.

For an authorized manual retry after the same quality gate has passed, run from the application directory:

```sh
GITHUB_REPOSITORY=owner/repository node scripts/github-release.mjs --public
```

Use `--private` in the private repository. The script rejects a mismatched audience or a source commit outside `main`. It will not let an older completed workflow replace the latest release designation.

Historical releases use source commits whose package version matches the tag. Earlier numbered milestones that were never separately committed are listed as historical notes in the first source release containing them. This preserves the recorded history without labeling newer source archives as unavailable older builds. Development versions remain marked as prereleases. The original public source release starts at 1.1.3; it does not expose the private repository's earlier history.
