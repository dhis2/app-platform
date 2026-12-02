# d2 app scripts test

Runs all unit tests found in `/src` with `jest`.

Tests are transpiled with `babel-jest`, so it's fine to write modern javascript there.

```sh
> d2 app scripts test --help
d2-app-scripts test [testRegex]

Run application unit tests

Global Options:
  -h, --help     Show help                                             [boolean]
  -v, --version  Show version number                                   [boolean]
  --verbose      Enable verbose messages                               [boolean]
  --debug        Enable debug messages                                 [boolean]
  --quiet        Enable quiet mode                                     [boolean]
  --config       Path to JSON config file

Options:
  --cwd             working directory to use (defaults to cwd)
  --updateSnapshot  Update jest snapshots             [boolean] [default: false]
  --coverage        Collect test coverage             [boolean] [default: false]
  --watch, -w       Watch modified source files for changes
                                                      [boolean] [default: false]
  --watchAll        Watch all source files for changes[boolean] [default: false]
  --jestConfig      Path to a jest config file
```

## Jest configuration

The test command combines, in order:

1. The platform's default Jest config (transforms, and mocks for CSS, images and `styled-jsx`)
2. Module mappings generated for the app:
    - every alias in `compilerOptions.paths` of the app's `tsconfig.json` (for example the `@/*` → `src/*` alias set up by `create-app`), so imports that work in the build also work in tests
    - package subpath entry points that Jest can't resolve on its own, such as `@dhis2/app-runtime/experimental`
3. The app's `jest.config.js` (or the file passed with `--jestConfig`)
4. The `jest` field of the app's `package.json`

Later sources override earlier ones key by key, except `moduleNameMapper` and `transform`, whose entries are merged. An app can add its own mappings without losing the platform's mocks, and can override a generated alias by mapping the same pattern.

Jest uses the first `moduleNameMapper` or `transform` pattern that matches a path, so merged entries are checked in this order:

1. The `jest` field of the app's `package.json`
2. The app's `jest.config.js`
3. The platform's defaults
4. The generated module mappings

This means an app's own transform (for example `ts-jest` for `.tsx?` files) or mapping (for example `\.module\.css$`) is used in place of a broader platform pattern. The platform's CSS and file mocks still apply to aliased imports such as `@/App.module.css`.
