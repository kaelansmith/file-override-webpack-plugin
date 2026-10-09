import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
/** Rewrite imports only inside the source directory, preserving base imports in overrides. */
export function createFileOverrideRules(options) {
    const rootPath = fs.realpathSync(path.resolve(options.rootPath));
    const sourcePath = fs.realpathSync(path.resolve(options.sourcePath));
    const overridePath = fs.realpathSync(path.resolve(options.overridePath));
    for (const directory of [sourcePath, overridePath]) {
        const relative = path.relative(rootPath, directory);
        if (relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)) {
            throw new Error(`File override directory must be inside turbopack.root: ${directory}`);
        }
    }
    const sourceRelative = path
        .relative(rootPath, sourcePath)
        .split(path.sep)
        .join("/");
    const escapedSource = sourceRelative.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const implementationHash = createHash("sha256");
    for (const file of ["turbopack-loader.cjs", "resolved-target.cjs"]) {
        implementationHash.update(fs.readFileSync(new URL(file, import.meta.url)));
    }
    return {
        "*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}": {
            condition: {
                path: new RegExp(`^${escapedSource ? `${escapedSource}/` : ""}`),
            },
            loaders: [
                {
                    loader: fileURLToPath(new URL("./turbopack-loader.cjs", import.meta.url)),
                    options: {
                        implementationHash: implementationHash.digest("hex"),
                        sourcePath,
                        overridePath,
                        fileExtensions: options.fileExtensions ?? [
                            "tsx",
                            "ts",
                            "js",
                            "jsx",
                        ],
                        log: options.log ?? false,
                    },
                },
            ],
        },
    };
}
