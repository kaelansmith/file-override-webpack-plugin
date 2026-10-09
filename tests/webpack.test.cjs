const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { packageFixture } = require("./package-fixture.cjs");

const pluginModule = import("../dist/index.js");
const engines = [
  ["Webpack 4", require("enhanced-resolve-webpack4")],
  ["Webpack 5", require("enhanced-resolve")],
];

function fixture(t, sourcePath = path.join("shared", "ui-kit")) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "file-overrides-webpack-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, sourcePath);
  const overrideDir = path.join(root, "project");
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.mkdirSync(overrideDir);
  const write = (directory, name) => {
    const filename = path.join(directory, name);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, "export default 'fixture';");
    return filename;
  };
  return {
    root,
    sourceDir,
    overrideDir,
    options: { sourcePath, overridePath: overrideDir },
    source: (name) => write(sourceDir, name),
    override: (name) => write(overrideDir, name),
    file: (name) => write(root, name),
  };
}

function resolve(resolver, issuer, request, context = {}, lookupPath) {
  return new Promise((accept, reject) => {
    resolver.resolve(
      issuer ? { issuer } : {},
      lookupPath ?? path.dirname(issuer),
      request,
      context,
      (error, filename) => (error ? reject(error) : accept(filename)),
    );
  });
}

for (const [name, engine] of engines) {
  test(`${name} resolver`, async (t) => {
    const { default: FileOverridePlugin } = await pluginModule;
    const resolverFor = (f, options = {}, plugins) =>
      engine.ResolverFactory.createResolver({
        fileSystem: fs,
        // Intentionally different from the plugin's extension priority.
        extensions: [".js", ".jsx", ".ts", ".tsx"],
        plugins: plugins ?? [new FileOverridePlugin(f.options)],
        ...options,
      });

    await t.test(
      "maps nested relative imports to project overrides",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("sections/Card.js");
        f.source("primitives/Button.js");
        const override = f.override("primitives/Button.tsx");
        assert.equal(
          await resolve(resolverFor(f), issuer, "../primitives/Button"),
          override,
        );
      },
    );

    await t.test("maps absolute source imports", async (t) => {
      const f = fixture(t);
      const issuer = f.source("Card.js");
      f.source("Button.js");
      const override = f.override("Button.tsx");
      assert.equal(
        await resolve(resolverFor(f), issuer, path.join(f.sourceDir, "Button")),
        override,
      );
    });

    await t.test(
      "honors extension priority independently of the resolver",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        f.override("Button.js");
        f.override("Button.ts");
        const override = f.override("Button.tsx");
        assert.equal(
          await resolve(resolverFor(f), issuer, "./Button"),
          override,
        );
      },
    );

    await t.test(
      "prefers an earlier extension's index over a later extension's file",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        f.override("Button.ts");
        const override = f.override("Button/index.tsx");
        assert.equal(
          await resolve(resolverFor(f), issuer, "./Button"),
          override,
        );
      },
    );

    await t.test(
      "prefers a file over an index with the same extension",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        f.override("Button/index.tsx");
        const override = f.override("Button.tsx");
        assert.equal(
          await resolve(resolverFor(f), issuer, "./Button"),
          override,
        );
      },
    );

    await t.test(
      "supports custom extensions and their configured order",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        f.override("Button.js");
        const override = f.override("Button.vue");
        for (const extensions of [
          ["vue", "js"],
          [".vue", ".js"],
        ]) {
          f.options.fileExtensions = extensions;
          assert.equal(
            await resolve(resolverFor(f), issuer, "./Button"),
            override,
          );
        }
      },
    );

    await t.test(
      "falls back when candidates are missing, directories or unsupported files",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.source("Button.js");
        f.override("Button"); // Index probes underneath a file return ENOTDIR.
        f.override("Button.md");
        fs.mkdirSync(path.join(f.overrideDir, "Button.tsx"));
        assert.equal(
          await resolve(resolverFor(f), issuer, "./Button"),
          original,
        );
      },
    );

    await t.test("an empty extension list disables overrides", async (t) => {
      const f = fixture(t);
      const issuer = f.source("Card.js");
      const original = f.source("Button.js");
      f.override("Button.tsx");
      f.options.fileExtensions = [];
      assert.equal(await resolve(resolverFor(f), issuer, "./Button"), original);
    });

    await t.test(
      "project wrappers can import the shared original",
      async (t) => {
        const f = fixture(t);
        const issuer = f.override("Button.tsx");
        const original = f.source("Button.js");
        assert.equal(
          await resolve(resolverFor(f), issuer, "../shared/ui-kit/Button"),
          original,
        );
      },
    );

    await t.test("_internal issuers bypass overrides", async (t) => {
      const f = fixture(t);
      const original = f.source("Button.js");
      f.override("Button.tsx");
      const resolver = resolverFor(f);
      for (const filename of ["_internal.js", "Button_internal.ts"]) {
        assert.equal(
          await resolve(resolver, f.source(filename), "./Button"),
          original,
        );
      }
    });

    await t.test(
      "requires the issuer to be inside the source directory",
      async (t) => {
        const f = fixture(t);
        const original = f.source("Button.js");
        f.override("Button.tsx");
        const resolver = resolverFor(f);
        for (const filename of [
          "project/Card.js",
          "shared/ui-kit-other/Card.js",
          "faux-shared/ui-kit/Card.js",
        ]) {
          assert.equal(
            await resolve(
              resolver,
              f.file(filename),
              path.join(f.sourceDir, "Button"),
            ),
            original,
          );
        }
      },
    );

    await t.test(
      "requires the target to be inside the same source directory",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.override("Button.tsx");
        const resolver = resolverFor(f);
        for (const filename of [
          "other/Button.js",
          "shared/ui-kit-other/Button.js",
          "faux-shared/ui-kit/Button.js",
        ]) {
          const original = f.file(filename);
          assert.equal(
            await resolve(resolver, issuer, original.slice(0, -3)),
            original,
          );
        }
      },
    );

    await t.test(
      "leaves bare package imports outside the source directory to the normal resolver",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.file("node_modules/shared/ui-kit/Button.js");
        f.override("Button.tsx");
        assert.equal(
          await resolve(resolverFor(f), issuer, "shared/ui-kit/Button"),
          original,
        );
      },
    );

    await t.test(
      "overrides bare aliases resolved inside the source directory",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("lib/Card.js");
        f.source("components/Button.js");
        const override = f.override("components/Button.tsx");
        assert.equal(
          await resolve(
            resolverFor(f, { alias: { kit: f.sourceDir } }),
            issuer,
            "kit/components/Button",
          ),
          override,
        );
      },
    );

    await t.test(
      "bare wrappers and _internal issuers still resolve the original",
      async (t) => {
        const f = fixture(t);
        const original = f.source("components/Button.js");
        const wrapper = f.override("components/Button.tsx");
        const internal = f.source("lib/_internal.js");
        const resolver = resolverFor(f, { alias: { kit: f.sourceDir } });
        for (const issuer of [wrapper, internal]) {
          assert.equal(
            await resolve(resolver, issuer, "kit/components/Button"),
            original,
          );
        }
      },
    );

    await t.test(
      "bare directory imports preserve index priority and explicit requests",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.source("components/Button/index.js");
        const index = f.override("components/Button/index.tsx");
        const file = f.override("components/Button.tsx");
        const resolver = resolverFor(f, { alias: { kit: f.sourceDir } });
        assert.equal(
          await resolve(resolver, issuer, "kit/components/Button"),
          file,
        );
        assert.equal(
          await resolve(resolver, issuer, "kit/components/Button/index"),
          index,
        );
        assert.equal(
          await resolve(resolver, issuer, "kit/components/Button/index.js"),
          original,
        );
      },
    );

    await t.test(
      "bare fallthrough allows later instances and tracks additions/removals",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.source("Button.js");
        const plugins = [
          new FileOverridePlugin({
            ...f.options,
            overridePath: path.join(f.root, "other-project"),
          }),
          new FileOverridePlugin(f.options),
        ];
        const resolver = resolverFor(
          f,
          { alias: { kit: f.sourceDir } },
          plugins,
        );
        const missing = new Set();
        assert.equal(
          await resolve(resolver, issuer, "kit/Button", {
            missing,
            missingDependencies: missing,
          }),
          original,
        );
        assert.ok(missing.has(path.join(f.overrideDir, "Button.tsx")));
        const override = f.override("Button.tsx");
        assert.equal(await resolve(resolver, issuer, "kit/Button"), override);
        fs.unlinkSync(override);
        assert.equal(await resolve(resolver, issuer, "kit/Button"), original);
      },
    );

    await t.test(
      "missing bare imports keep the normal resolver error",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        await assert.rejects(
          resolve(resolverFor(f), issuer, "missing-package"),
          /Can't resolve 'missing-package'/,
        );
      },
    );

    if (name === "Webpack 5")
      await t.test(
        "package self imports honor conditional exports",
        async (t) => {
          const f = packageFixture(t);
          f.options = {
            sourcePath: f.sourcePath,
            overridePath: f.overridePath,
          };
          const issuer = f.source("lib/blocks/grid-carousel.js");
          f.source("components/Button.js");
          const button = f.override("components/Button.tsx");
          f.source("components/ServerFrame.js");
          f.source("components/ClientFrame.js");
          const server = f.override("components/ServerFrame.tsx");
          const client = f.override("components/ClientFrame.tsx");
          assert.equal(
            await resolve(resolverFor(f), issuer, "kit/components/Button"),
            button,
          );
          assert.equal(
            await resolve(
              resolverFor(f, {
                conditionNames: ["react-server", "import", "default"],
              }),
              issuer,
              "kit/frame",
            ),
            server,
          );
          assert.equal(
            await resolve(
              resolverFor(f, { conditionNames: ["import", "default"] }),
              issuer,
              "kit/frame",
            ),
            client,
          );
        },
      );

    await t.test(
      "preserves the explicit-extension import convention",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.source("Button.js");
        f.override("Button.tsx");
        assert.equal(
          await resolve(resolverFor(f), issuer, "./Button.js"),
          original,
        );
      },
    );

    await t.test("leaves requests without an issuer alone", async (t) => {
      const f = fixture(t);
      const original = f.source("Button.js");
      f.override("Button.tsx");
      assert.equal(
        await resolve(resolverFor(f), undefined, "./Button", {}, f.sourceDir),
        original,
      );
    });

    await t.test(
      "matches source paths literally, including regexp characters",
      async (t) => {
        for (const directory of ["ui.kit[1]", "ui+kit", "ui(kit)"]) {
          const f = fixture(t, path.join("shared", directory));
          const issuer = f.source("sections/Card.js");
          f.source("Button.js");
          const override = f.override("Button.tsx");
          assert.equal(
            await resolve(resolverFor(f), issuer, "../Button"),
            override,
          );
        }
      },
    );

    await t.test(
      "accepts absolute sourcePath and optional boundary separators",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        const override = f.override("Button.tsx");
        for (const sourcePath of [
          `${path.sep}${f.options.sourcePath}${path.sep}`,
          f.sourceDir,
        ]) {
          f.options.sourcePath = sourcePath;
          assert.equal(
            await resolve(resolverFor(f), issuer, "./Button"),
            override,
          );
        }
      },
    );

    await t.test(
      "resolves relative overridePath from the current working directory",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        const override = f.override("Button.tsx");
        f.options.overridePath = path.relative(process.cwd(), f.overrideDir);
        assert.equal(
          await resolve(resolverFor(f), issuer, "./Button"),
          override,
        );
      },
    );

    await t.test(
      "supports multiple instances for different source directories",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        const override = f.override("Button.tsx");
        const plugins = [
          new FileOverridePlugin({ ...f.options, sourcePath: "other-kit" }),
          new FileOverridePlugin(f.options),
        ];
        assert.equal(
          await resolve(resolverFor(f, {}, plugins), issuer, "./Button"),
          override,
        );
      },
    );

    await t.test(
      "a missing override allows a later plugin instance to try",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        const override = f.override("Button.tsx");
        const plugins = [
          new FileOverridePlugin({
            ...f.options,
            overridePath: path.join(f.root, "other-project"),
          }),
          new FileOverridePlugin(f.options),
        ];
        assert.equal(
          await resolve(resolverFor(f, {}, plugins), issuer, "./Button"),
          override,
        );
      },
    );

    await t.test(
      "records missing overrides and sees files being added and removed",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.source("Button.js");
        const resolver = resolverFor(f);
        const missing = new Set();
        const context = { missing, missingDependencies: missing };
        assert.equal(
          await resolve(resolver, issuer, "./Button", context),
          original,
        );
        assert.ok(missing.has(path.join(f.overrideDir, "Button.tsx")));
        assert.ok(missing.has(path.join(f.overrideDir, "Button/index.jsx")));
        const override = f.override("Button.tsx");
        const files = new Set();
        assert.equal(
          await resolve(resolver, issuer, "./Button", {
            fileDependencies: files,
          }),
          override,
        );
        if (name === "Webpack 5") assert.ok(files.has(override));
        fs.unlinkSync(override);
        assert.equal(await resolve(resolver, issuer, "./Button"), original);
      },
    );

    await t.test(
      "uses the resolver's filesystem for override discovery",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        const original = f.source("Button.js");
        const override = path.join(f.overrideDir, "Button.tsx");
        const fileSystem = {
          ...fs,
          stat(filename, callback) {
            if (filename === override) {
              queueMicrotask(() => callback(null, fs.statSync(original)));
            } else fs.stat(filename, callback);
          },
        };
        assert.equal(
          await resolve(
            resolverFor(f, { fileSystem, symlinks: false }),
            issuer,
            "./Button",
          ),
          override,
        );
      },
    );

    await t.test(
      "reports filesystem errors through the resolver callback",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        f.source("Button.js");
        const error = Object.assign(new Error("permission denied"), {
          code: "EACCES",
        });
        const fileSystem = {
          ...fs,
          stat(filename, callback) {
            if (filename === path.join(f.overrideDir, "Button.tsx")) {
              queueMicrotask(() => callback(error));
            } else fs.stat(filename, callback);
          },
        };
        await assert.rejects(
          resolve(resolverFor(f, { fileSystem }), issuer, "./Button"),
          (actual) => actual === error,
        );
      },
    );

    await t.test(
      "unresolved imports still report the normal resolution error",
      async (t) => {
        const f = fixture(t);
        const issuer = f.source("Card.js");
        await assert.rejects(
          resolve(resolverFor(f), issuer, "./Missing"),
          /Can't resolve '\.\/Missing'/,
        );
      },
    );
  });
}

// Small hook-level tests cover the callback contract without running a compiler.
function hookFor(plugin, doResolve) {
  let handler;
  const resolver = {
    fileSystem: fs,
    hooks: { resolve: { tapAsync: (_name, callback) => (handler = callback) } },
    doResolve,
  };
  plugin.apply(resolver);
  return (request, context = {}) =>
    new Promise((resolve, reject) => {
      handler(request, context, (error, result) =>
        error ? reject(error) : resolve(result),
      );
    });
}

test("hook safely skips incomplete requests without mutating them", async (t) => {
  const { default: FileOverridePlugin } = await pluginModule;
  const f = fixture(t);
  const issuer = f.source("Card.js");
  const hook = hookFor(new FileOverridePlugin(f.options), () => {
    assert.fail("incomplete requests must not be redirected");
  });
  for (const request of [
    { context: { issuer } },
    { request: "./Button" },
    { request: "./Button", context: {} },
  ]) {
    const before = { ...request };
    assert.equal(await hook(request), undefined);
    assert.deepEqual(request, before);
  }
});

test("hook clones redirected requests and forwards the resolve context", async (t) => {
  const { default: FileOverridePlugin } = await pluginModule;
  const f = fixture(t);
  const issuer = f.source("Card.js");
  const override = f.override("Button.tsx");
  const request = {
    request: "./Button",
    path: f.sourceDir,
    context: { issuer },
  };
  const before = { ...request };
  const messages = [];
  const context = {
    log: (message) => messages.push(message),
    fileDependencies: new Set(),
    missingDependencies: new Set(),
    stack: new Set(),
  };
  const result = { path: override };
  const hook = hookFor(
    new FileOverridePlugin(f.options),
    (_target, redirected, message, forwarded, callback) => {
      assert.notEqual(redirected, request);
      assert.equal(redirected.request, override);
      assert.equal(redirected.context, request.context);
      assert.equal(forwarded, context);
      assert.equal(typeof message, "string");
      callback(null, result);
    },
  );
  assert.equal(await hook(request, context), result);
  assert.ok(context.fileDependencies.has(override));
  assert.deepEqual(request, before);
});

test("hook forwards resolver failures without changing the original request", async (t) => {
  const { default: FileOverridePlugin } = await pluginModule;
  const f = fixture(t);
  const issuer = f.source("Card.js");
  f.override("Button.tsx");
  const request = {
    request: "./Button",
    path: f.sourceDir,
    context: { issuer },
  };
  const before = { ...request };
  const error = new Error("resolver failed");
  const hook = hookFor(new FileOverridePlugin(f.options), (...args) => {
    args[4](error);
  });
  await assert.rejects(hook(request), (actual) => actual === error);
  assert.deepEqual(request, before);
});

test("hook prevents recursion even when overrides are inside the source directory", async (t) => {
  const { default: FileOverridePlugin } = await pluginModule;
  const f = fixture(t);
  const issuer = f.source("Card.js");
  const override = f.source("Button.tsx");
  f.source("Button.tsx.tsx"); // A second probe would find another override.
  f.options.overridePath = f.sourceDir;
  let redirects = 0;
  let hook;
  hook = hookFor(
    new FileOverridePlugin(f.options),
    (_target, request, _message, context, callback) => {
      redirects++;
      hook(request, context).then(
        () => callback(null, { path: request.request }),
        callback,
      );
    },
  );
  assert.deepEqual(
    await hook({ request: "./Button", path: f.sourceDir, context: { issuer } }),
    { path: override },
  );
  assert.equal(redirects, 1);
});

test("logging reports overrides and _internal bypasses only when enabled", async (t) => {
  const { default: FileOverridePlugin } = await pluginModule;
  const f = fixture(t);
  const issuer = f.source("Card.js");
  const override = f.override("Button.tsx");
  const internal = f.source("_internal.js");
  const logger = t.mock.method(console, "log", () => {});
  for (const log of [false, true]) {
    const hook = hookFor(
      new FileOverridePlugin({ ...f.options, log }),
      (_target, request, _message, _context, callback) =>
        callback(null, { path: request.request }),
    );
    await hook({ request: "./Button", path: f.sourceDir, context: { issuer } });
    await hook({
      request: "./Button",
      path: f.sourceDir,
      context: { issuer: internal },
    });
    assert.equal(logger.mock.callCount(), log ? 2 : 0);
  }
  assert.ok(logger.mock.calls[0].arguments[0].includes(override));
  assert.ok(logger.mock.calls[1].arguments.join(" ").includes(internal));
});
