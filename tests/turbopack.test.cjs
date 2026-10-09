const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const loader = require("../dist/turbopack-loader.cjs");
const { ResolverFactory } = require("enhanced-resolve");
const { packageFixture } = require("./package-fixture.cjs");

function nativeResolve(extra = {}) {
  const resolvers = new Map();
  return (context, request, options = {}) => {
    const key = JSON.stringify(options);
    if (!resolvers.has(key))
      resolvers.set(
        key,
        ResolverFactory.createResolver({
          fileSystem: fs,
          extensions: [".js", ".jsx", ".ts", ".tsx"],
          conditionNames: ["import", "react-server", "default"],
          ...extra,
          ...options,
        }),
      );
    return new Promise((accept, reject) =>
      resolvers
        .get(key)
        .resolve({}, context, request, {}, (error, file) =>
          error ? reject(error) : accept(file),
        ),
    );
  };
}

function fixture(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "file-overrides-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, "kit");
  const overridePath = path.join(root, "project");
  fs.mkdirSync(sourcePath);
  fs.mkdirSync(overridePath);
  return { root, sourcePath, overridePath };
}

function transform(source, filename, options, inputMap, resolveRequest) {
  const requests = [];
  return new Promise((resolve, reject) => {
    loader.call(
      {
        resourcePath: filename,
        getOptions: () => options,
        getResolve: (resolverOptions) => async (context, request) => {
          assert.equal(typeof resolverOptions, "object");
          const file = path.resolve(context, request);
          requests.push(file);
          if (resolveRequest)
            return resolveRequest(context, request, resolverOptions);
          if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
          throw new Error("Module not found");
        },
        async: () => (error, code, map) =>
          error ? reject(error) : resolve({ code, map, requests }),
      },
      source,
      inputMap,
    );
  });
}

test("rewrites nested module specifiers, leaves comments and arbitrary strings alone", async (t) => {
  const options = fixture(t);
  fs.mkdirSync(path.join(options.overridePath, "parts"));
  fs.writeFileSync(path.join(options.overridePath, "parts/Button.tsx"), "");
  const source = `'use client';
// import { Button } from './parts/Button';
const description = "import './parts/Button'";
import { Button } from './parts/Button';
export { Button as default } from './parts/Button';
export * from './parts/Button';
const lazy = () => import('./parts/Button');
const cjs = require('./parts/Button');`;
  const result = await transform(
    source,
    path.join(options.sourcePath, "Card.js"),
    options,
  );
  assert.equal(
    (result.code.match(/\.\.\/project\/parts\/Button\.tsx/g) ?? []).length,
    5,
  );
  assert.ok(result.code.startsWith("'use client';"));
  assert.ok(result.code.includes("// import { Button } from './parts/Button'"));
  assert.ok(
    result.code.includes("const description = \"import './parts/Button'\""),
  );
  assert.equal(result.map.sourcesContent[0], source);
});

test("overrides can import the original without recursing, _internal bypasses overrides", async (t) => {
  const options = fixture(t);
  fs.writeFileSync(path.join(options.overridePath, "Button.tsx"), "");
  const source = "export { Button } from './Button';";
  for (const filename of [
    path.join(options.overridePath, "Button.tsx"),
    path.join(options.sourcePath, "_internal.js"),
    path.join(options.root, "kit-other/Card.js"),
  ]) {
    const result = await transform(source, filename, options);
    assert.equal(result.code, source);
    assert.deepEqual(result.requests, []);
  }
});

test("falls back to shared modules and tracks missing candidates", async (t) => {
  const options = fixture(t);
  const source =
    "import { Button } from './Button'; import React from 'react'; import outside from '../other';";
  const first = await transform(
    source,
    path.join(options.sourcePath, "Card.js"),
    options,
  );
  assert.equal(first.code, source);
  assert.equal(
    first.requests.filter((file) =>
      file.startsWith(`${options.overridePath}${path.sep}`),
    ).length,
    8,
  );
  fs.writeFileSync(path.join(options.overridePath, "Button.tsx"), "");
  const second = await transform(
    source,
    path.join(options.sourcePath, "Card.js"),
    options,
  );
  assert.ok(second.code.includes("../project/Button.tsx"));
  fs.unlinkSync(path.join(options.overridePath, "Button.tsx"));
  assert.equal(
    (await transform(source, path.join(options.sourcePath, "Card.js"), options))
      .code,
    source,
  );
});

test("directory index and extension precedence match the resolver plugin", async (t) => {
  const options = fixture(t);
  fs.mkdirSync(path.join(options.overridePath, "Button"));
  fs.writeFileSync(path.join(options.overridePath, "Button/index.tsx"), "");
  fs.writeFileSync(path.join(options.overridePath, "Button.ts"), "");
  const result = await transform(
    "import { Button } from './Button';",
    path.join(options.sourcePath, "Card.js"),
    options,
  );
  assert.ok(result.code.includes("../project/Button/index.tsx"));
});

test("parses TSX, preserves source directives and reports invalid syntax", async (t) => {
  const options = fixture(t);
  fs.writeFileSync(path.join(options.overridePath, "Button.tsx"), "");
  const result = await transform(
    "'use client'; import { Button } from './Button'; const value: number = 1; export const Card = () => <Button />;",
    path.join(options.sourcePath, "Card.tsx"),
    options,
  );
  assert.ok(result.code.includes("../project/Button.tsx"));
  assert.ok(result.code.includes("const value: number = 1"));
  await assert.rejects(
    transform("import {", path.join(options.sourcePath, "Card.js"), options),
  );
});

test("composes maps from previous loaders", async (t) => {
  const options = fixture(t);
  fs.writeFileSync(path.join(options.overridePath, "Button.tsx"), "");
  const inputMap = {
    version: 3,
    names: [],
    sources: ["original.ts"],
    sourcesContent: ["original"],
    mappings: "AAAA",
  };
  const result = await transform(
    "import './Button';",
    path.join(options.sourcePath, "Card.js"),
    options,
    inputMap,
  );
  assert.deepEqual(result.map.sources, ["original.ts"]);
  assert.deepEqual(result.map.sourcesContent, ["original"]);
});

test("helper scopes its rule to the actual source path and validates root boundaries", async (t) => {
  const options = fixture(t);
  const { createFileOverrideRules } = await import("../dist/turbopack.js");
  const rule = Object.values(
    createFileOverrideRules({ ...options, rootPath: options.root }),
  )[0];
  assert.ok(rule.condition.path.test("kit/Card.js"));
  assert.ok(!rule.condition.path.test("kit-other/Card.js"));
  assert.ok(!rule.condition.path.test("project/Card.tsx"));
  assert.ok(fs.existsSync(rule.loaders[0].loader));
  assert.throws(
    () => createFileOverrideRules({ ...options, rootPath: options.sourcePath }),
    /inside turbopack.root/,
  );
});

test("resolves package self imports before overriding server and lazy module specifiers", async (t) => {
  const f = packageFixture(t);
  const issuer = f.source("lib/blocks/modules/grid-carousel.js");
  f.source("components/ProjectMultiImageCarousel.js");
  f.override("components/ProjectMultiImageCarousel.tsx");
  const source = `import { Carousel } from 'kit/components/ProjectMultiImageCarousel';
export { Carousel } from 'kit/components/ProjectMultiImageCarousel';
export * from 'kit/components/ProjectMultiImageCarousel';
const lazy = () => import('kit/components/ProjectMultiImageCarousel');
const cjs = require('kit/components/ProjectMultiImageCarousel');`;
  const result = await transform(source, issuer, f, undefined, nativeResolve());
  assert.equal(
    (
      result.code.match(
        /project\/src\/components\/ProjectMultiImageCarousel\.tsx/g,
      ) ?? []
    ).length,
    5,
  );
});

test("package overrides honor native conditions and aliases", async (t) => {
  const f = packageFixture(t);
  const issuer = f.source("lib/Card.js");
  f.source("components/ServerFrame.js");
  f.source("components/ClientFrame.js");
  f.override("components/ServerFrame.tsx");
  f.override("components/ClientFrame.tsx");
  f.source("components/Button.js");
  f.override("components/Button.tsx");
  const server = await transform(
    "import Frame from 'kit/frame'; import Button from '@parts/Button';",
    issuer,
    f,
    undefined,
    nativeResolve({
      alias: { "@parts": path.join(f.sourcePath, "components") },
    }),
  );
  assert.ok(server.code.includes("ServerFrame.tsx"));
  assert.ok(!server.code.includes("ClientFrame.tsx"));
  assert.ok(server.code.includes("Button.tsx"));
  const client = await transform(
    "import Frame from 'kit/frame';",
    issuer,
    f,
    undefined,
    nativeResolve({ conditionNames: ["import", "default"] }),
  );
  assert.ok(client.code.includes("ClientFrame.tsx"));
});

test("package wrappers and _internal files still reach the original", async (t) => {
  const f = packageFixture(t);
  f.source("components/Button.js");
  const wrapper = f.override("components/Button.tsx");
  const internal = f.source("lib/_internal.js");
  for (const issuer of [wrapper, internal]) {
    const source = "import Button from 'kit/components/Button';";
    const result = await transform(
      source,
      issuer,
      f,
      undefined,
      nativeResolve(),
    );
    assert.equal(result.code, source);
    assert.deepEqual(result.requests, []);
  }
});

test("bare imports outside the source directory and unresolved packages stay untouched", async (t) => {
  const f = packageFixture(t);
  const issuer = f.source("lib/Card.js");
  const outside = f.file("kit/dist-other/components/Button.js");
  f.override("components/Button.tsx");
  const source =
    "import Button from '@other/Button'; import React from 'missing-package'; import fs from 'node:fs';";
  const result = await transform(
    source,
    issuer,
    f,
    undefined,
    nativeResolve({ alias: { "@other/Button": outside } }),
  );
  assert.equal(result.code, source);
  assert.equal(
    result.requests.filter((file) =>
      file.startsWith(`${f.overridePath}${path.sep}`),
    ).length,
    0,
  );
});

test("package directory imports preserve file/index precedence and explicit index requests", async (t) => {
  const f = packageFixture(t);
  const issuer = f.source("lib/Card.js");
  f.source("components/Directory/index.js");
  f.override("components/Directory/index.tsx");
  f.override("components/Directory.tsx");
  const result = await transform(
    "import A from 'kit/directory'; import B from 'kit/components/Directory/index';",
    issuer,
    f,
    undefined,
    nativeResolve(),
  );
  assert.ok(result.code.includes('project/src/components/Directory.tsx"'));
  assert.ok(
    result.code.includes('project/src/components/Directory/index.tsx"'),
  );
});

test("package fallback probes are tracked and rechecked after override additions/removals", async (t) => {
  const f = packageFixture(t);
  const issuer = f.source("lib/Card.js");
  f.source("components/Button.js");
  const source = "import Button from 'kit/components/Button';";
  const resolveRequest = nativeResolve();
  const first = await transform(source, issuer, f, undefined, resolveRequest);
  assert.equal(first.code, source);
  assert.ok(
    first.requests.includes(path.join(f.overridePath, "components/Button.tsx")),
  );
  const override = f.override("components/Button.tsx");
  assert.ok(
    (
      await transform(source, issuer, f, undefined, resolveRequest)
    ).code.includes("Button.tsx"),
  );
  fs.unlinkSync(override);
  assert.equal(
    (await transform(source, issuer, f, undefined, resolveRequest)).code,
    source,
  );
});

test("explicit package extensions retain the existing convention", async (t) => {
  const f = packageFixture(t);
  const issuer = f.source("lib/Card.js");
  f.source("components/Button.js");
  f.override("components/Button.tsx");
  const source = "import Button from '@parts/Button.js';";
  const result = await transform(
    source,
    issuer,
    f,
    undefined,
    nativeResolve({
      alias: { "@parts": path.join(f.sourcePath, "components") },
    }),
  );
  assert.equal(result.code, source);
});

test("loader implementation updates invalidate rules without clearing Turbopack's cache", async (t) => {
  const f = packageFixture(t);
  const directory = path.join(f.kitPath, "adapter");
  fs.mkdirSync(directory);
  for (const file of [
    "turbopack.js",
    "turbopack-loader.cjs",
    "resolved-target.cjs",
  ]) {
    fs.copyFileSync(
      path.join(__dirname, "../dist", file),
      path.join(directory, file),
    );
  }
  const { createFileOverrideRules } = await import(
    pathToFileURL(path.join(directory, "turbopack.js")).href
  );
  const options = { ...f, rootPath: f.root };
  const hash = () =>
    Object.values(createFileOverrideRules(options))[0].loaders[0].options
      .implementationHash;
  const first = hash();
  assert.equal(hash(), first);
  fs.appendFileSync(
    path.join(directory, "turbopack-loader.cjs"),
    "\n// new loader implementation\n",
  );
  const second = hash();
  assert.notEqual(second, first);
  fs.appendFileSync(
    path.join(directory, "resolved-target.cjs"),
    "\n// new request mapping\n",
  );
  assert.notEqual(hash(), second);
});
