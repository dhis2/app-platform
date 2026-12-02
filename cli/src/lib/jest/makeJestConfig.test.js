const os = require('os')
const path = require('path')
const fs = require('fs-extra')
const {
    makeJestConfig,
    mergeJestConfigs,
    getTsconfigPathsModuleNameMapper,
    parseJsonc,
} = require('./makeJestConfig.js')

const makeTmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'd2-jest-'))

describe('parseJsonc', () => {
    it('handles comments and trailing commas but keeps strings intact', () => {
        expect(
            parseJsonc(`{
                // a comment
                "a": "http://not-a-comment", /* block */
                "b": [1, 2,],
            }`)
        ).toEqual({ a: 'http://not-a-comment', b: [1, 2] })
    })
})

describe('getTsconfigPathsModuleNameMapper', () => {
    it('maps the create-app "@/*" alias to src', () => {
        const dir = makeTmpDir()
        const tsConfig = path.join(dir, 'tsconfig.json')
        fs.writeFileSync(
            tsConfig,
            `{
                "compilerOptions": {
                    "baseUrl": ".",
                    // create-app default
                    "paths": { "@/*": ["src/*"], "config": ["src/config.ts"] },
                },
            }`
        )
        expect(getTsconfigPathsModuleNameMapper(tsConfig)).toEqual({
            '^@/(.*)$': `${dir.split(path.sep).join('/')}/src/$1`,
            '^config$': `${dir.split(path.sep).join('/')}/src/config.ts`,
        })
    })

    it('keeps every target, and skips the "*" catch-all and .d.ts targets', () => {
        const dir = makeTmpDir()
        const base = dir.split(path.sep).join('/')
        const tsConfig = path.join(dir, 'tsconfig.json')
        fs.writeFileSync(
            tsConfig,
            JSON.stringify({
                compilerOptions: {
                    paths: {
                        '*': ['types/*', 'node_modules/*'],
                        '@/*': ['src/*', 'generated/*'],
                        'some-lib': ['types/some-lib.d.ts'],
                        'other-lib': ['types/other-lib.d.ts', 'vendor/other'],
                    },
                },
            })
        )
        expect(getTsconfigPathsModuleNameMapper(tsConfig)).toEqual({
            '^@/(.*)$': [`${base}/src/$1`, `${base}/generated/$1`],
            '^other-lib$': `${base}/vendor/other`,
        })
    })

    it('returns nothing without a tsconfig or paths', () => {
        const dir = makeTmpDir()
        expect(
            getTsconfigPathsModuleNameMapper(path.join(dir, 'tsconfig.json'))
        ).toEqual({})
        fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}')
        expect(
            getTsconfigPathsModuleNameMapper(path.join(dir, 'tsconfig.json'))
        ).toEqual({})
    })
})

describe('mergeJestConfigs', () => {
    it('merges moduleNameMapper and transform instead of replacing them', () => {
        const merged = mergeJestConfigs(
            {
                verbose: true,
                moduleNameMapper: { css: 'css-mock' },
                transform: { js: 'babel' },
            },
            { verbose: false, moduleNameMapper: { '^@/(.*)$': 'src/$1' } }
        )
        expect(merged).toEqual({
            verbose: false,
            moduleNameMapper: { css: 'css-mock', '^@/(.*)$': 'src/$1' },
            transform: { js: 'babel' },
        })
    })

    it('puts later entries first so they match before earlier ones', () => {
        const merged = mergeJestConfigs(
            {
                moduleNameMapper: { '\\.(css|less)$': 'css-mock', a: 'a' },
                transform: { '^.+\\.[t|j]sx?$': 'babel' },
            },
            {
                moduleNameMapper: {
                    '\\.module\\.css$': 'identity-obj-proxy',
                    a: 'a2',
                },
                transform: { '^.+\\.tsx?$': 'ts-jest' },
            }
        )
        expect(Object.entries(merged.moduleNameMapper)).toEqual([
            ['\\.module\\.css$', 'identity-obj-proxy'],
            ['a', 'a2'],
            ['\\.(css|less)$', 'css-mock'],
        ])
        expect(Object.keys(merged.transform)).toEqual([
            '^.+\\.tsx?$',
            '^.+\\.[t|j]sx?$',
        ])
    })
})

describe('makeJestConfig', () => {
    it('keeps platform mappers when the app adds its own, and adds tsconfig aliases', () => {
        const dir = makeTmpDir()
        fs.writeFileSync(
            path.join(dir, 'tsconfig.json'),
            '{ "compilerOptions": { "paths": { "@/*": ["src/*"] } } }'
        )
        const config = makeJestConfig({
            paths: { base: dir, tsConfig: path.join(dir, 'tsconfig.json') },
            defaultJestConfig: { moduleNameMapper: { '\\.css$': 'css-mock' } },
            appJestConfig: { moduleNameMapper: { '^foo$': 'bar' } },
            pkgJestConfig: undefined,
        })
        expect(config.roots).toEqual(['./src'])
        expect(config.moduleNameMapper).toEqual({
            '\\.css$': 'css-mock',
            '^@/(.*)$': `${dir.split(path.sep).join('/')}/src/$1`,
            '^foo$': 'bar',
        })
    })

    it('orders mappers: package.json, app config, platform defaults, generated', () => {
        const dir = makeTmpDir()
        fs.writeFileSync(
            path.join(dir, 'tsconfig.json'),
            '{ "compilerOptions": { "paths": { "@/*": ["src/*"] } } }'
        )
        const config = makeJestConfig({
            paths: { base: dir, tsConfig: path.join(dir, 'tsconfig.json') },
            defaultJestConfig: {
                moduleNameMapper: { '\\.css$': 'css-mock' },
                transform: { '^.+\\.[t|j]sx?$': 'babel' },
            },
            appJestConfig: {
                moduleNameMapper: { '^@/mocks/(.*)$': 'test/mocks/$1' },
                transform: { '^.+\\.tsx?$': 'ts-jest' },
            },
            pkgJestConfig: { moduleNameMapper: { '^pkg$': 'pkg-mock' } },
        })
        expect(Object.keys(config.moduleNameMapper)).toEqual([
            '^pkg$',
            '^@/mocks/(.*)$',
            '\\.css$',
            '^@/(.*)$',
        ])
        expect(Object.keys(config.transform)).toEqual([
            '^.+\\.tsx?$',
            '^.+\\.[t|j]sx?$',
        ])
    })

    it('lets the app override a generated alias', () => {
        const dir = makeTmpDir()
        fs.writeFileSync(
            path.join(dir, 'tsconfig.json'),
            '{ "compilerOptions": { "paths": { "@/*": ["src/*"] } } }'
        )
        const config = makeJestConfig({
            paths: { base: dir, tsConfig: path.join(dir, 'tsconfig.json') },
            defaultJestConfig: {},
            appJestConfig: {},
            pkgJestConfig: { moduleNameMapper: { '^@/(.*)$': 'custom/$1' } },
        })
        expect(config.moduleNameMapper['^@/(.*)$']).toBe('custom/$1')
    })
})
