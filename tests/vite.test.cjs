const assert = require("node:assert/strict");
const { test } = require("node:test");
const { packageFixture } = require("./package-fixture.cjs");

test("Vite overrides shared imports and lets a project wrapper import its original", async (t) => {
  const { createServer } = await import("vite");
  const { fileOverrides } = await import("../dist/vite.js");
  const fixture = packageFixture(t);
  const shared = fixture.source("consumer.js");
  const base = fixture.source("components/Button.js");
  const project = fixture.override("components/Button.tsx");
  fixture.source("components/Directory/index.js");
  const directory = fixture.override("components/Directory/index.tsx");
  const server = await createServer({
    root: fixture.kitPath,
    configFile: false,
    server: { middlewareMode: true, watch: null },
    plugins: [fileOverrides(fixture)],
  });
  t.after(() => server.close());
  const resolve = async (id, importer) =>
    (await server.environments.ssr.pluginContainer.resolveId(id, importer))?.id;
  assert.equal(await resolve("./components/Button", shared), project);
  assert.equal(await resolve("kit/components/Button", shared), project);
  assert.equal(await resolve("kit/directory", shared), directory);
  assert.equal(await resolve(base, project), base);
  assert.equal(await resolve("./components/Button.js", shared), base);
  const internal = fixture.source("consumer_internal.js");
  assert.equal(await resolve("./components/Button", internal), base);
});
