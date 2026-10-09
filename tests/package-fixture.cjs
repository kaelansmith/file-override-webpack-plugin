const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// A real self-referencing package with wildcard and conditional exports, like kit.
function packageFixture(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "override-package-")),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const kitPath = path.join(root, "kit");
  const sourcePath = path.join(kitPath, "dist");
  const overridePath = path.join(root, "project/src");
  const write = (file, content = "export default 'fixture';") => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  write(
    path.join(kitPath, "package.json"),
    JSON.stringify({
      name: "kit",
      type: "module",
      exports: {
        "./components/*": "./dist/components/*.js",
        "./directory": "./dist/components/Directory/index.js",
        "./frame": {
          "react-server": "./dist/components/ServerFrame.js",
          default: "./dist/components/ClientFrame.js",
        },
      },
    }),
  );
  fs.mkdirSync(sourcePath, { recursive: true });
  fs.mkdirSync(overridePath, { recursive: true });
  return {
    root,
    sourcePath,
    overridePath,
    kitPath,
    source: (name) => write(path.join(sourcePath, name)),
    override: (name) => write(path.join(overridePath, name)),
    file: (name, content) => write(path.join(root, name), content),
  };
}

module.exports = { packageFixture };
