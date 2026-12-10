# File Override Webpack Plugin

`FileOverridePlugin` is a Webpack plugin that allows you to override any files that are imported from a particular folder with files from another folder of your choosing. Simply place a file with the same name in your chosen override directory.

For example, let's say you're a web dev freelancer/agency with a monorepo that contains multiple websites for each of your clients, and you extract a bunch of commonly used React components into a standalone UI kit package for reusability. In this shared UI kit, you have a primitive `Button` component. If you wanted to customize/override this `Button` for a particular client project, you could import it and create your own "wrapper" component which applies some custom styling etc.. BUT, the `Button` from the UI kit is also imported into other larger components in your UI kit, such as a `CallToAction` component -- how do you ensure that `CallToAction` uses your project-specific `Button` instead of the shared `Button`? The short answer is: use this plugin.

Extending the above example, `FileOverridePlugin` allows you to say "when importing anything from `./ui-kit/**`, first check if there's a matching file in `./project-x/**`, and if so we import from that file instead (if not, import as usual). It works with nested files too (eg. to override `./ui-kit/primitives/button.tsx`, create a file at `./project-x/primitives/button.tsx`).

## Installation

```bash
npm install --save-dev file-override-webpack-plugin
```

## Usage

To use the `FileOverridePlugin`, add it to your Webpack configuration file (webpack.config.js or similar):

```javascript
import FileOverridePlugin from "file-override-webpack-plugin";

const webpackConfig = {
  // Other Webpack configurations...
  resolve: {
    plugins: [
      new FileOverridePlugin({
        sourcePath: "node_modules/ui-kit/src/components",
        overridePath: "./src/components",
        fileExtensions: ["tsx", "ts", "js", "jsx"],
        log: true,
      }),
    ],
  },
};
```

### Next.js Example

```javascript
const nextConfig = {
  // Other Next.js configurations...
  webpack: (config, context) => {
    config.resolve.plugins.push(
      new FileOverridePlugin({
        sourcePath: "node_modules/ui-kit/src/components",
        overridePath: "./src/components",
      }),
    );

    return config;
  },
};
```

## Configuration Options

| Option           | Type       | Description                                                                                                                                                         | Default                      |
| ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `sourcePath`     | `string`   | A unique sequence of directory names in the path to your source folder. Matched literally at directory boundaries. Example: `"node_modules/ui-kit/src/components"`. | **Required**                 |
| `overridePath`   | `string`   | The path to your override folder or directory, relative to the current working directory. Absolute paths are also supported. Example: `"./src/components"`.         | **Required**                 |
| `fileExtensions` | `string[]` | Array of file extensions to check for when resolving file paths. The plugin will look for files with these extensions in the override directory.                    | `['tsx', 'ts', 'js', 'jsx']` |
| `log`            | `boolean`  | Enable or disable logging to the console to see which files are being overridden during the build.                                                                  | `false`                      |

The plugin checks `name.ext`, then `name/index.ext`, for each configured extension
in order. The chosen file is passed to Webpack with its complete path, so Webpack's
own extension order cannot change that choice. Extensions may include a leading
dot. Imports issued from inside the source directory are eligible; the target
must be inside that same directory. Bare package imports and aliases use
Webpack's resolver to find the original file before checking for an override,
respecting its package exports and active conditions. Missing overrides fall
back to normal resolution, and multiple plugin instances can coexist.

## Turbopack (Next.js 16+)

Use the `file-override-webpack-plugin/turbopack` entry point for Turbopack. The
default export remains the existing Webpack resolver plugin. A separate package
is unnecessary: the Turbopack entry point has no runtime Webpack dependency.

Turbopack does not run Webpack resolver plugins. This adapter instead installs a
loader that rewrites module specifiers **inside the source directory** to matching
override files. It preserves import bindings and `use client` / `use server`
directives, and generates source maps. Project files can still import the original
source module to build wrappers without creating a circular import.

```js
import path from "node:path";
import { createFileOverrideRules } from "file-override-webpack-plugin/turbopack";

const root = path.resolve("../../.."); // common ancestor of app, source and overrides

export default {
  turbopack: {
    root,
    rules: createFileOverrideRules({
      rootPath: root,
      sourcePath: path.join(root, "shared/ui-kit/dist"),
      overridePath: "./src",
      log: false,
    }),
  },
};
```

`rootPath` must match `turbopack.root`. Unlike the Webpack adapter's path fragment
matcher, `sourcePath` is an actual existing directory, resolved relative to the
current working directory. `overridePath` must also exist. Both directories must
be inside the root. Extensions default to `tsx`, `ts`, `js`, `jsx`; for each
extension the adapter tries `name.ext`, then `name/index.ext`, matching the Webpack
plugin's priority.

Static imports, re-exports, string-literal dynamic imports and `require()` calls
are supported in JavaScript and TypeScript modules. Arbitrary strings and comments
are untouched. Imports issued by `_internal.*` files bypass overrides, as in the
Webpack plugin. Bare package imports and aliases are resolved through Turbopack's
`getResolve` API; they are eligible only when the resolved file is inside
`sourcePath`. This includes a shared package importing its own components as
`kit/components/...`. Imports from project wrappers still reach the original.
Matching preserves the existing extensionless-import convention: an explicit
`.js` request is not converted into a `.tsx` override. Computed dynamic imports
and non-JavaScript importers (such as CSS) are outside this loader's scope.

The loader uses Turbopack's `getResolve` API for candidate checks so existing and
missing overrides participate in dependency tracking. Editing, adding and removing
overrides should update the module graph during development. This adapter handles
file overrides only; migrate any other Webpack plugins separately. If combining
rules, append the generated rule rather than replacing other loaders that match
the same glob. Loader options use only serializable values.

The generated rules include a checksum of the loader implementation. Rebuild
this package and restart Next after changing the adapter itself; the checksum
invalidates older transformations retained in Turbopack's filesystem cache.
Editing project override files continues to use normal HMR.

Next.js integration was verified with 16.3.8 in the agency workspace's Hyland
frontend.

## Tests

Run `npm test` to build the package and run both adapters' tests using Node's
built-in test runner. The tests load the compiled entry points so they exercise
the code consumers receive. Node.js 18.19 or newer is required to run the tests.

`npm run test:webpack` runs the resolver-hook unit tests and filesystem fixture
tests against `enhanced-resolve` 4 and 5, the resolver engines used by Webpack 4
and 5. Coverage includes nested imports, extension/index priority, fallback,
directory boundaries, literal path matching, project wrappers, `_internal`
bypasses, package self imports, aliases, conditional exports, multiple instances,
missing dependency tracking, virtual filesystems, recursion prevention and
callback errors. These tests do not need a Next.js app or
a running development server.

`npm run test:turbopack` runs the loader and rule-helper tests, including module
specifier rewriting, source maps, override lookup and cache invalidation. Package
resolution regressions use real filesystem fixtures and `enhanced-resolve` in the
loader harness; actual Next.js runtime and HMR verification is separate.

## Contributing

Contributions are welcome! If you encounter any issues or have suggestions for improvements, feel free to open an issue or submit a pull request.

## Vite and Astro

Register the Vite adapter in `plugins` (or `vite.plugins` in Astro). Both directories must exist.

```js
import { fileOverrides } from "file-override-webpack-plugin/vite";

const plugin = fileOverrides({
  sourcePath: "/absolute/path/to/shared/dist",
  overridePath: "/absolute/path/to/project/src",
});
```

Imports originating inside the shared directory select a matching project file. Project wrappers can import the original shared component. Resolved package exports, directory indexes and explicit extensions follow the same conventions as the other adapters.
