const path = require('path')
const fs = require('fs-extra')

/**
 * Strips comments and trailing commas so a tsconfig.json (which allows both)
 * can be read with JSON.parse
 */
const parseJsonc = (text) => {
    let result = ''
    let inString = false
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        const next = text[i + 1]
        if (inString) {
            result += char
            if (char === '\\') {
                result += next
                i++
            } else if (char === '"') {
                inString = false
            }
        } else if (char === '"') {
            inString = true
            result += char
        } else if (char === '/' && next === '/') {
            while (i < text.length && text[i] !== '\n') {
                i++
            }
            result += '\n'
        } else if (char === '/' && next === '*') {
            i += 2
            while (
                i < text.length &&
                !(text[i] === '*' && text[i + 1] === '/')
            ) {
                i++
            }
            i++
        } else {
            result += char
        }
    }
    return JSON.parse(result.replace(/,(\s*[}\]])/g, '$1'))
}

const escapeRegex = (string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Turns `compilerOptions.paths` from the app's tsconfig.json (e.g. the
 * `"@/*": ["src/*"]` alias set up by create-app) into Jest moduleNameMapper
 * entries, so imports that work in the build also work in tests.
 *
 * Unlike TypeScript, Jest throws when a matched mapping doesn't resolve
 * instead of falling back to normal resolution, so some aliases are skipped:
 * - the bare `*` catch-all, which would capture every import
 * - targets ending in `.d.ts`, which only provide types and have no code
 * All remaining targets are kept, and Jest tries them in order.
 * `extends` is not followed.
 */
const getTsconfigPathsModuleNameMapper = (tsConfigPath) => {
    if (!fs.existsSync(tsConfigPath)) {
        return {}
    }

    let compilerOptions
    try {
        compilerOptions =
            parseJsonc(fs.readFileSync(tsConfigPath, 'utf8')).compilerOptions ||
            {}
    } catch {
        return {}
    }

    const { paths: tsPaths, baseUrl = '.' } = compilerOptions
    if (!tsPaths) {
        return {}
    }

    const baseDir = path.resolve(path.dirname(tsConfigPath), baseUrl)

    return Object.entries(tsPaths).reduce((mapper, [alias, targets]) => {
        if (alias === '*') {
            return mapper
        }
        const hasWildcard = alias.includes('*')
        const resolvedTargets = (targets || [])
            .filter((target) => target && !target.endsWith('.d.ts'))
            .map((target) =>
                path
                    .join(
                        baseDir,
                        hasWildcard ? target.replace('*', '$1') : target
                    )
                    .split(path.sep)
                    .join('/')
            )
        if (resolvedTargets.length === 0) {
            return mapper
        }
        const pattern = hasWildcard
            ? `^${alias.split('*').map(escapeRegex).join('(.*)')}$`
            : `^${escapeRegex(alias)}$`
        return {
            ...mapper,
            [pattern]:
                resolvedTargets.length === 1
                    ? resolvedTargets[0]
                    : resolvedTargets,
        }
    }, {})
}

/**
 * Jest 27 does not support package.json "exports", so subpath entry points
 * like `@dhis2/app-runtime/experimental` can't be resolved. Map the ones the
 * platform libraries expose to their CommonJS builds.
 * TODO: remove once the platform uses Jest 28+
 */
const exportsSubpathModules = ['@dhis2/app-runtime/experimental']

const getExportsSubpathModuleNameMapper = (baseDir) =>
    exportsSubpathModules.reduce((mapper, request) => {
        try {
            const resolved = require.resolve(request, { paths: [baseDir] })
            return { ...mapper, [`^${escapeRegex(request)}$`]: resolved }
        } catch {
            return mapper
        }
    }, {})

const mergedKeys = ['moduleNameMapper', 'transform']

/**
 * Returns `overrides` followed by the entries of `base` that it doesn't
 * redefine. Jest uses the first `moduleNameMapper` / `transform` pattern that
 * matches, so the entries placed first take priority.
 */
const prependEntries = (base = {}, overrides = {}) => ({
    ...overrides,
    ...Object.fromEntries(
        Object.entries(base).filter(([key]) => !(key in overrides))
    ),
})

/**
 * Merges Jest config objects left to right. Top-level keys are overridden as
 * before, except `moduleNameMapper` and `transform`, whose entries are merged
 * so an app can add mappings without dropping the platform defaults. Entries
 * from later configs are placed before earlier ones so they match first.
 */
const mergeJestConfigs = (...configs) =>
    configs.reduce((merged, config = {}) => {
        const result = { ...merged, ...config }
        mergedKeys.forEach((key) => {
            if (merged[key] || config[key]) {
                result[key] = prependEntries(merged[key], config[key])
            }
        })
        return result
    }, {})

const makeJestConfig = ({
    paths,
    defaultJestConfig,
    appJestConfig,
    pkgJestConfig,
}) =>
    mergeJestConfigs(
        { roots: ['./src'] },
        // Generated mappings go before the platform defaults in this list so
        // they end up last in priority: the platform's CSS and file mocks must
        // still match aliased imports like `@/App.module.css`
        {
            moduleNameMapper: {
                ...getExportsSubpathModuleNameMapper(paths.base),
                ...getTsconfigPathsModuleNameMapper(paths.tsConfig),
            },
        },
        defaultJestConfig,
        appJestConfig,
        pkgJestConfig
    )

module.exports = {
    makeJestConfig,
    mergeJestConfigs,
    getTsconfigPathsModuleNameMapper,
    getExportsSubpathModuleNameMapper,
    parseJsonc,
}
