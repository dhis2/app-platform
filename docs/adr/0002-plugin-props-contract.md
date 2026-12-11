# ADR 0002: A stable, versioned props contract for plugins

-   **Status:** Proposed
-   **Date:** 2026-12-10
-   **Scope:** a new `@dhis2/plugin-types` package, `@dhis2/app-runtime` (`<Plugin>`), `@dhis2/app-platform` (shell, cli), and the plugin hosts (Capture, Dashboard)
-   **Related:** [dhis2/ai-devtools#6](https://github.com/dhis2/ai-devtools/issues/6) (plugin tooling)

## Summary

Each plugin host (Capture, Dashboard) defines the props it passes to plugins in its own internal types. So nothing stops a host from changing that contract in a routine change, and nothing tells a plugin when it happens. Capture 107.10.1 did exactly that: it removed the `orgUnitId` prop in a patch release.

This ADR proposes:

1. **A single shared package, `@dhis2/plugin-types`**, in a new `dhis2/plugin-types` repo. It holds the props of every plugin type, and both hosts and plugins compile against it.
2. **Gated, versioned changes to that contract:** an API report check in CI, semver for breaking changes, CODEOWNERS for each host team, and a deprecate-then-remove policy.
3. **A runtime compatibility check**, so that a host warns when it runs a plugin built for a different version of the contract. The mechanism described here is a **starting point for discussion**. [Alternative solutions](#alternative-solutions) compares it with the other options we looked at.

## Background: how props reach a plugin

```
Host app (Capture, Dashboard)                     Plugin (an app built with pluginType)
───────────────────────────────                   ─────────────────────────────────────
<Plugin pluginSource=… {...props} />   iframe     .d2/shell/src/PluginLoader.jsx
  app-runtime/services/plugin/       ─────────►     postRobot.send(parent, 'getPropsFromParent')
  src/Plugin.tsx                     ◄─────────     ◄ receives props, then 'updated' messages
    postRobot.on('getPropsFromParent')               renders the plugin's entry point with them
```

-   A host renders `<Plugin>` from `@dhis2/app-runtime/experimental`. Since dhis2/app-runtime#1448 it accepts a type argument, `<Plugin<Props>>`, which type-checks the custom props.
-   The plugin runs in an iframe. Its shell ([shell/src/PluginLoader.jsx](../../shell/src/PluginLoader.jsx)) asks the parent for props over post-robot (`getPropsFromParent`) and then listens for `updated` messages.
-   `<Plugin>` adds its own props (`setPluginHeight`, `setPluginWidth`, `setInErrorState`, `alertsAdd`, `clientWidth`) to the host's props.
-   A plugin declares its kind with `pluginType` in `d2.config.js`. [generateManifests.js](../../cli/src/lib/generateManifests.js) writes it to `manifest.webapp` as `plugin_type`. The names in use are `CAPTURE_FORM_FIELD`, `CAPTURE_ENROLLMENT`, `TRACKER_BULK_DATA_ENTRY` and `DASHBOARD`.

Props are plain data sent over `postMessage`. The plugin and the host are built, released and installed separately, so the host's types and the plugin's types are never checked against each other.

## Problem

In Capture 107.10.1, dhis2/capture-app#4745 (`fix: [DHIS2-20068] Values missing in Form Field Plugins`):

-   removed the `orgUnitId` prop from form field and enrollment plugins;
-   added `ownerOrgUnitId`, the record ids, `values.orgUnit` and typed field metadata.

Plugins that read `orgUnitId` silently got `undefined`. For example, the enrollment plugin starter in `@dhis2/create-app` built its working-list link from it. Nothing warned the plugin authors, and we only found out by reading the Capture source.

Two days later, Capture 107.10.2 (dhis2/capture-app#4875) brought `orgUnitId` back as a deprecated prop, to be removed in a future major version. That is the policy this ADR proposes, applied after the fact. Nothing in the process made it happen before the release.

The root causes:

| Cause                                     | Where                                                                                                                                             | Effect                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| The contract lives in internal host types | Capture: `EnrollmentPluginProps` (`EnrollmentPlugin.tsx`) and the types in `FormFieldPlugin.types.ts`. Dashboard: the props in `IframePlugin.jsx` | Changing them looks like an internal refactor. Reviewers have no signal that a public API is changing.                      |
| The contract has no version of its own    | Host release process                                                                                                                              | A contract break shipped as a `fix:` commit, so semantic-release cut a **patch** version.                                   |
| Types are copied by hand                  | `@dhis2/create-app` plugin templates, `reference-form-field-plugin`, the `dhis2-plugins` agent skill                                              | Every copy drifted. They were fixed by hand in dhis2/cli#647, dhis2/reference-form-field-plugin#12 and dhis2/ai-devtools#5. |
| Nothing checks compatibility at runtime   | `<Plugin>` and `PluginLoader`                                                                                                                     | A plugin installed on a server keeps running against whatever host version is deployed, with no warning when they disagree. |

Dashboard has the same exposure: `dashboardMode`, `cacheId` and `isParentCached` are documented, but not published anywhere.

## Decision

### 1. One shared package with a subpath per plugin type

Create the `dhis2/plugin-types` repo, published as `@dhis2/plugin-types`:

| Subpath                                       | Contents                                                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `@dhis2/plugin-types/capture-form-field`      | `CaptureFormFieldPluginProps`, plus the field metadata types (option sets, icons, unique, …)                      |
| `@dhis2/plugin-types/capture-enrollment`      | `CaptureEnrollmentPluginProps`                                                                                    |
| `@dhis2/plugin-types/tracker-bulk-data-entry` | `TrackerBulkDataEntryPluginProps`                                                                                 |
| `@dhis2/plugin-types/dashboard`               | `DashboardPluginProps` (`dashboardMode`, `cacheId`, `isParentCached`, …)                                          |
| `@dhis2/plugin-types/common`                  | The props `<Plugin>` injects for every host (`setPluginHeight`, `setPluginWidth`, `alertsAdd`, `setInErrorState`) |

-   It is almost entirely types. The only runtime code is what the runtime check in [§5](#5-runtime-compatibility-check-proposed) needs.
-   It has no React dependency, so it is cheap for any app to depend on.
-   It uses the same toolchain as other DHIS2 libraries: semantic-release and commitlint.

### 2. Hosts compile against the package

-   capture-app and dashboard-app depend on `@dhis2/plugin-types`. They render `<Plugin<CaptureEnrollmentPluginProps> …>`, and so on.
-   The hosts delete their internal prop types and import the shared ones instead.
-   Props that the host always passes are **required** in the contract. A host that stops passing one fails its own type check. Only props that really are conditional are optional.
-   To drop or rename a prop, a host developer has to change `@dhis2/plugin-types` first. A break can no longer slip in as a side effect of an app PR.

### 3. Every contract change is gated in the shared repo

-   **API report:** `@microsoft/api-extractor` generates a committed `.api.md` report for each subpath. CI fails when a report changes without being committed. Every change to the contract then shows up as a diff in review, including changes the compiler doesn't catch, such as removing or narrowing an optional prop.
-   **Breaking-change check:** CI compares the reports with the last release. If a prop was removed or narrowed, the PR must carry a breaking-change commit (`feat!` or `BREAKING CHANGE:`), so semantic-release cuts a major version.
-   **CODEOWNERS:** each subpath is owned by its host team plus a platform reviewer.

### 4. Deprecation policy

-   Removing or narrowing a prop is a **major** version. Adding a prop is a **minor** version.
-   A prop is removed in two steps:
    1. It is marked `@deprecated` in a minor release, and the host **keeps passing it**.
    2. It is removed in the next major release. The host adopts that major in a release whose notes list the change.
-   For `orgUnitId`, this would have meant a minor release that added `ownerOrgUnitId` and deprecated `orgUnitId` but kept passing it. `orgUnitId` would then have been removed in a later major release. Capture 107.10.2 (dhis2/capture-app#4875) now does exactly this. The `@dhis2/create-app` templates already handle the transition this way (`ownerOrgUnitId ?? orgUnitId`, dhis2/cli#647).

### 5. Runtime compatibility check (proposed)

> **Open for discussion.** Sections 1 to 4 catch breaks at build time. This section proposes a way to catch them at runtime. We describe one mechanism so there is something concrete to discuss, but we are not committing to it yet. [Alternative solutions](#alternative-solutions) compares it with the other options we looked at. The most likely final design combines options A and D.

A plugin is built against one version of the contract and then runs inside whatever Capture or Dashboard version the server has. So the host should be able to tell when the two disagree, and warn about it.

**A contract version per plugin type.** Each subpath exports a hardcoded integer:

```ts
// @dhis2/plugin-types/capture-form-field
export const CONTRACT_VERSION = 2
```

-   **One integer per plugin type, not the package's semver.** All plugin types share one package, so a breaking change to the Dashboard props would otherwise falsely warn every Capture plugin.
-   **It is bumped by hand, only on a breaking change** to that subpath. CI enforces this: if the API report shows a removal or narrowing and `CONTRACT_VERSION` didn't change, the build fails.
-   **Hosts and plugins import the constant; nobody types the number.** Each side picks it up from the package version it installed, so the number can't drift from the types that side compiled against.

**How the version is exchanged.** It travels through the existing post-robot handshake:

-   **Plugin side (app-platform).**
    -   The plugin declares the version in `d2.config.js`:
        ```js
        import { CONTRACT_VERSION } from '@dhis2/plugin-types/capture-form-field'
        // …
        pluginContractVersion: CONTRACT_VERSION,
        ```
    -   `d2 app scripts` injects it into the shell. [PluginLoader.jsx](../../shell/src/PluginLoader.jsx) sends it as the payload of `getPropsFromParent`.
    -   [generateManifests.js](../../cli/src/lib/generateManifests.js) also writes it to `manifest.webapp`, next to `plugin_type`.
-   **Host side (app-runtime).**
    -   The host passes `<Plugin contractVersion={CONTRACT_VERSION} …>`.
    -   The `getPropsFromParent` listener in `Plugin.tsx` compares the two integers:
        -   **equal:** compatible;
        -   **plugin lower:** the host has removed or changed props the plugin may still use;
        -   **plugin higher:** the plugin expects props this host does not pass yet.
    -   On a mismatch, `<Plugin>` calls a new callback, `onContractMismatch({ hostVersion, pluginVersion, pluginSource })`.
    -   If the host doesn't give a callback, `<Plugin>` logs a `console.warn` and raises a warning alert.
    -   Hosts can show a message next to the plugin, for example: "This plugin was built for an older version of Capture and may not work correctly."
-   **Warn, don't block.** The plugin still renders. Blocking would turn a recoverable mismatch into a guaranteed outage.
-   **Plugins built before this change** send no version. The host treats them as "unknown": it shows no warning, and logs the case in development builds only.

**A prop-level check in development builds.** This is a possible addition to the version check.

-   Next to each props type, the package exports a small descriptor of the props: their names, and whether each is required or deprecated. Writing it with `satisfies Record<keyof Props, PropInfo>` keeps it in sync with the type at compile time.
-   In development builds, `<Plugin>` checks the props the host actually passes against the descriptor. It warns about missing required props and about deprecated props that are still in use.

### 6. Downstream tools use the package instead of copies

-   **`@dhis2/create-app` plugin templates** (`templates/plugin-types/*/src/types/plugin.ts`): import from the matching subpath, and keep only their harness-specific extras.
-   **`dhis2/reference-form-field-plugin`:** import from `@dhis2/plugin-types/capture-form-field`.
-   **`dhis2-plugins` agent skill** (dhis2/ai-devtools): show `import type { … } from '@dhis2/plugin-types/…'` instead of pasting the type definitions.
-   Dependency bots then surface contract changes as dependency PRs that fail the type check, instead of as silent breakage at runtime.

## Consequences

### Positive

-   There is one source of truth for every plugin type's props, and hosts can't diverge from it without a reviewed change.
-   A breaking change is visible in review, versioned as a major release, and announced through deprecation before removal.
-   The template, the reference plugin and the skill stop drifting, because they import the types instead of copying them.
-   With §5, plugin authors and users learn about a mismatch from the host, not from broken behaviour.

### Negative and trade-offs

-   There is a new repo to own, release and keep healthy, and the owners need to be agreed with the Capture and Dashboard teams.
-   Hosts take on a dependency and an extra step: changing the contract means a PR in `plugin-types`, a release, and a dependency bump.
-   §5 adds a hand-bumped integer per plugin type (enforced by CI), and small changes to app-runtime and app-platform.
-   Plugins built before this change get no runtime protection until they are rebuilt.

## Implementation checklist

**plugin-types (new repo)**

-   [ ] Create `dhis2/plugin-types`, seeded from Capture 107.10.2 (including `ownerOrgUnitId`, with `orgUnitId` deprecated) and from the Dashboard props
-   [ ] Add the api-extractor reports per subpath, the breaking-change CI check, CODEOWNERS, and the deprecation policy in the README
-   [ ] If §5 is accepted: add `CONTRACT_VERSION = 1` per subpath and the prop descriptors
-   [ ] Release 1.0.0

**capture-app, dashboard-app**

-   [ ] Depend on `@dhis2/plugin-types`, replace the internal prop types, and type the `<Plugin>` generic
-   [ ] Link the deprecation policy from the plugin developer docs

**app-runtime (if §5 is accepted)**

-   [ ] `<Plugin>`: add the `contractVersion` prop, read the plugin's version from `getPropsFromParent`, add `onContractMismatch` with a default warning, and add the development-build prop check

**app-platform (if §5 is accepted)**

-   [ ] `cli`: read `pluginContractVersion` from `d2.config.js`, inject it into the shell, and write it to `manifest.webapp`
-   [ ] `shell/src/PluginLoader.jsx`: send the version with `getPropsFromParent`
-   [ ] Docs: describe `pluginContractVersion`

**Downstream**

-   [ ] `@dhis2/create-app` plugin templates, `reference-form-field-plugin` and the `dhis2-plugins` skill: import from `@dhis2/plugin-types`

## Verification

-   A host that stops passing a required prop fails its type check.
-   Removing an optional prop in `@dhis2/plugin-types` fails the api-extractor check, and the breaking-change check requires a `feat!` commit.
-   An app scaffolded with `pnpm create @dhis2/app x --template plugin --pluginType form-field` type-checks against the package.
-   **Runtime (§5):**
    -   A plugin built with `CONTRACT_VERSION` 1, loaded in a host built with 2, shows the mismatch warning and still renders.
    -   A plugin built before this change shows no warning.
    -   Removing a required prop from a host's `<Plugin>` call logs a development warning that names the prop.

## Alternative solutions

### Where the shared types live

| Alternative                                                                                                | Why we didn't choose it                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A types package published from each host repo (Capture already publishes `@dhis2/rules-engine-javascript`) | Keeps ownership with each host, but splits the contract across repos with different release processes. A plugin platform change, such as `common` props, would need coordinated releases in several repos. |
| Put the types in `@dhis2/app-runtime`                                                                      | The types would version with the runtime library, and host-specific props would be owned by the platform team instead of the host teams. A Capture change would need an app-runtime release.               |
| One package per plugin type (`@dhis2/capture-form-field-plugin-types`, …)                                  | Semver would map cleanly to each contract (see option B below), but there would be four or more packages to release and keep consistent. Kept as an option if the single package proves too coarse.        |
| Documentation only                                                                                         | This is today's situation. Docs drifted from the Capture source and nothing enforced them.                                                                                                                 |

### How to detect a mismatch at runtime

These are the options we compared for §5. They are not mutually exclusive.

| Option                                                                  | How it works                                                                                                                                                                                         | Pros                                                                                                                  | Cons                                                                                                                                                                                        |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Exported `CONTRACT_VERSION` per plugin type** (what §5 describes)  | Both sides import a hardcoded integer and compare it in the handshake.                                                                                                                               | Simple, one number per type. Shows the direction (plugin older or newer). Catches shape changes.                      | The bump is manual (CI can enforce it). The types package gains a little runtime code.                                                                                                      |
| **B. One package per plugin type, versioned with semver**               | `d2 app scripts` reads the installed package's major version for the plugin, and the bundler injects it for the host.                                                                                | No hand-maintained number: the semantic-release major _is_ the signal. A Dashboard change can't warn Capture plugins. | Several packages to release. Both sides need build plumbing to read the version from `node_modules`.                                                                                        |
| **C. A hash of the API shape**                                          | Hash each props type (for example the api-extractor report) at build time, and compare the hashes at runtime.                                                                                        | Fully automatic: nothing to bump.                                                                                     | Every change alters the hash, even adding an optional prop, so it gives many false warnings. It can't tell older from newer, or breaking from additive changes.                             |
| **D. A runtime prop descriptor, with no version**                       | The package exports the prop names, with required and deprecated flags. The plugin's build embeds the descriptor it was built with, and the plugin-side shell checks the props it actually receives. | Precise and automatic. It would have reported "required prop `orgUnitId` missing" in the Capture case.                | It only checks that props are present, not their shape, and it can't see optional props disappearing. The warning appears inside the plugin, so it has to be sent back to the host to show. |
| **E. Plugins declare the host versions they support**                   | `d2.config.js` declares something like `compatibleWith: { capture: '>=107.10' }`, and the host or App Management checks it.                                                                          | A familiar model. It can be checked at install time.                                                                  | It depends on host versions meaning something, and #4745 broke the contract in a patch release. It is only as accurate as each plugin author's guess.                                       |
| **F. An install-time check in App Management** (an add-on to A, B or D) | Both the plugin's and the host's manifests carry contract versions. App Management warns when either is installed or upgraded into a mismatch.                                                       | Catches problems before users see them.                                                                               | Needs changes to App Management and the manifest format. It doesn't replace a runtime check, because hosts are upgraded with the server too.                                                |

**Current leaning:** A and D together.

-   D gives a precise, automatic "prop X is missing" message, which is exactly the failure #4745 caused.
-   A covers what D can't see, such as a prop changing shape.
-   F can come later, once the version is in the manifest.
-   B replaces A if we decide to publish one package per plugin type.

## References

-   [dhis2/capture-app#4745](https://github.com/dhis2/capture-app/pull/4745): removed `orgUnitId` (Capture 107.10.1)
-   [dhis2/capture-app#4875](https://github.com/dhis2/capture-app/pull/4875): reinstated `orgUnitId` as deprecated (Capture 107.10.2)
-   [dhis2/app-runtime#1448](https://github.com/dhis2/app-runtime/pull/1448): `<Plugin<Props>>` type checks custom props
-   [dhis2/app-platform#971](https://github.com/dhis2/app-platform/pull/971): Jest support for plugin apps
-   [dhis2/cli#644](https://github.com/dhis2/cli/pull/644) and [dhis2/cli#647](https://github.com/dhis2/cli/pull/647): the `create-app` plugin template, and its follow-up for Capture 107.10.1
-   [dhis2/ai-devtools#6](https://github.com/dhis2/ai-devtools/issues/6): plugin tooling tracking issue
-   [API Extractor](https://api-extractor.com/)
