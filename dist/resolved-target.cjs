"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolvedTargetBase = resolvedTargetBase;
const path = require("node:path");
/** Remove extensions/index names added by resolution, preserving explicit requests. */
function resolvedTargetBase(filename, request, fileExtensions) {
    const extensions = new Set([
        ".js",
        ".jsx",
        ".ts",
        ".tsx",
        ".mjs",
        ".cjs",
        ".mts",
        ".cts",
        ...fileExtensions.map((extension) => `.${extension.replace(/^\./, "")}`),
    ]);
    // Match the existing convention: explicitly requesting Button.js does not
    // select Button.tsx. Only undo an extension added by the package resolver.
    if (extensions.has(path.extname(request)))
        return filename;
    const extension = path.extname(filename);
    const base = extensions.has(extension)
        ? filename.slice(0, -extension.length)
        : filename;
    if (path.basename(base) === "index" && path.basename(request) !== "index") {
        return path.dirname(base);
    }
    return base;
}
