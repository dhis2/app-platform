const path = require('path')
const { reporter } = require('@dhis2/cli-helpers-engine')
const fs = require('fs-extra')

/**
 * This is a suite of holdovers to support TS while using Jest 27.
 * Once the testing mechanism in the platform is modernized, this
 * should be removed
 */

/**
 * Strips comments and trailing commas so a tsconfig.json (which allows both)
 * can be read with JSON.parse. Text inside strings is left untouched.
 */
const parseJsonc = (text) => {
    let result = ''
    let inString = false
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        const next = text[i + 1]
        if (inString) {
            if (char === '\\') {
                // Copy the escaped character too, if there is one
                result += text.slice(i, i + 2)
                i++
                continue
            }
            result += char
            if (char === '"') {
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
    return JSON.parse(stripTrailingCommas(result))
}

/**
 * Removes commas that are followed only by whitespace and a closing bracket.
 * Expects comments to be removed already.
 */
const stripTrailingCommas = (text) => {
    let result = ''
    let inString = false
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        if (inString) {
            if (char === '\\') {
                result += text.slice(i, i + 2)
                i++
                continue
            }
            if (char === '"') {
                inString = false
            }
        } else if (char === '"') {
            inString = true
        } else if (char === ',') {
            let j = i + 1
            while (j < text.length && /\s/.test(text[j])) {
                j++
            }
            if (text[j] === '}' || text[j] === ']') {
                continue
            }
        }
        result += char
    }
    return result
}

const escapeRegex = (string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const isFile = (filePath) =>
    fs.existsSync(filePath) && fs.statSync(filePath).isFile()

/**
 * Finds the file an `extends` entry points to, close to how TypeScript does:
 * relative and absolute paths are resolved from the extending config (adding
 * `.json` if needed), and anything else is looked up as a package.
 */
const resolveTsconfigExtends = (extendsValue, fromDir) => {
    if (extendsValue.startsWith('.') || path.isAbsolute(extendsValue)) {
        const filePath = path.resolve(fromDir, extendsValue)
        return [filePath, `${filePath}.json`].find(isFile)
    }
    const requests = [
        ...(extendsValue.endsWith('.json') ? [extendsValue] : []),
        `${extendsValue}.json`,
        `${extendsValue}/tsconfig.json`,
    ]
    for (const request of requests) {
        try {
            return require.resolve(request, { paths: [fromDir] })
        } catch {
            // try the next candidate
        }
    }
    return undefined
}

/**
 * Reads `baseUrl` and `paths` from a tsconfig, following `extends`. As in
 * TypeScript, the nearest config that sets an option wins, later entries of an
 * `extends` array override earlier ones, `baseUrl` is relative to the config
 * that sets it, and without a `baseUrl`, `paths` are relative to the config
 * that sets them.
 */
const readTsconfigPathOptions = (tsConfigPath, ancestors = []) => {
    if (ancestors.includes(tsConfigPath)) {
        throw new Error(
            `circular "extends": ${[...ancestors, tsConfigPath].join(' -> ')}`
        )
    }
    const config = parseJsonc(fs.readFileSync(tsConfigPath, 'utf8'))
    const dir = path.dirname(tsConfigPath)

    const inherited = []
        .concat(config.extends || [])
        .reduce((options, extendsValue) => {
            const basePath = resolveTsconfigExtends(extendsValue, dir)
            if (!basePath) {
                reporter.warn(
                    `Could not find "${extendsValue}", extended by ${tsConfigPath}. Its path aliases won't be available in tests.`
                )
                return options
            }
            return {
                ...options,
                ...readTsconfigPathOptions(basePath, [
                    ...ancestors,
                    tsConfigPath,
                ]),
            }
        }, {})

    const { baseUrl, paths } = config.compilerOptions || {}
    return {
        ...inherited,
        ...(baseUrl !== undefined && { baseUrl: path.resolve(dir, baseUrl) }),
        ...(paths !== undefined && { paths, pathsDir: dir }),
    }
}

/**
 * Turns `compilerOptions.paths` from the app's tsconfig.json (e.g. the
 * `"@/*": ["src/*"]` alias set up by create-app) into Jest moduleNameMapper
 * entries, so imports using those aliases resolve in tests.
 *
 * Unlike TypeScript, Jest throws when a matched mapping doesn't resolve
 * instead of falling back to normal resolution, so some aliases are skipped:
 * - the bare `*` catch-all, which would capture every import
 * - targets ending in `.d.ts`, which only provide types and have no code
 * All remaining targets are kept, and Jest tries them in order.
 */
const getTsconfigPathsModuleNameMapper = (tsConfigPath) => {
    if (!fs.existsSync(tsConfigPath)) {
        return {}
    }

    let options
    try {
        options = readTsconfigPathOptions(tsConfigPath)
    } catch (e) {
        reporter.warn(
            `Could not read ${tsConfigPath}, so its path aliases won't be available in tests: ${e.message}`
        )
        return {}
    }

    const { paths: tsPaths, baseUrl, pathsDir } = options
    if (!tsPaths) {
        return {}
    }

    const baseDir = baseUrl ?? pathsDir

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
