"use strict";
const path = require("node:path");
const { parse } = require("@babel/parser");
const MagicString = require("magic-string");
const remapping = require("@jridgewell/remapping");
const { resolvedTargetBase } = require("./resolved-target.cjs");
function isWithin(directory, filename) {
    const relative = path.relative(directory, filename);
    return (relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative));
}
// Only module specifiers are rewritten; comments, strings and import bindings stay intact.
function specifiers(node, result = []) {
    if (!node || typeof node !== "object")
        return result;
    if ([
        "ImportDeclaration",
        "ExportNamedDeclaration",
        "ExportAllDeclaration",
    ].includes(node.type)) {
        if (node.source)
            result.push(node.source);
    }
    else if (node.type === "ImportExpression") {
        if (node.source.type === "StringLiteral")
            result.push(node.source);
    }
    else if (node.type === "CallExpression" &&
        (node.callee.type === "Import" ||
            (node.callee.type === "Identifier" && node.callee.name === "require"))) {
        if (node.arguments[0]?.type === "StringLiteral")
            result.push(node.arguments[0]);
    }
    for (const value of Object.values(node)) {
        if (Array.isArray(value))
            value.forEach((child) => specifiers(child, result));
        else if (value && typeof value === "object" && "type" in value)
            specifiers(value, result);
    }
    return result;
}
function fileOverrideLoader(source, inputMap) {
    const callback = this.async();
    const options = this.getOptions();
    const filename = this.resourcePath;
    if (!isWithin(options.sourcePath, filename) ||
        path.basename(filename).includes("_internal.")) {
        callback(null, source, inputMap);
        return;
    }
    const resolver = this.getResolve({
        extensions: [],
        mainFiles: [],
    });
    const resolveSource = this.getResolve({});
    const run = async () => {
        const ast = parse(source, {
            sourceType: "unambiguous",
            plugins: ["typescript", "jsx"],
            createImportExpressions: true,
        });
        const output = new MagicString(source);
        let changed = false;
        for (const node of specifiers(ast)) {
            const request = node.value;
            let target;
            if (request.startsWith(".") || path.isAbsolute(request)) {
                target = path.resolve(path.dirname(filename), request);
            }
            else {
                // Self imports and aliases must use the bundler's active export
                // conditions. Project wrappers are excluded by the issuer check above.
                let resolved;
                try {
                    resolved = await resolveSource(path.dirname(filename), request);
                }
                catch {
                    continue;
                }
                if (typeof resolved !== "string" ||
                    !isWithin(options.sourcePath, resolved))
                    continue;
                target = resolvedTargetBase(resolved, request, options.fileExtensions ?? ["tsx", "ts", "js", "jsx"]);
            }
            if (!isWithin(options.sourcePath, target))
                continue;
            const relative = path.relative(options.sourcePath, target);
            const candidate = path.resolve(options.overridePath, relative);
            // getResolve tracks both existing files and missing candidates in Turbopack's
            // graph. Do not use Node fs.existsSync: additions would never invalidate it.
            let replacement;
            for (const extension of options.fileExtensions ?? [
                "tsx",
                "ts",
                "js",
                "jsx",
            ]) {
                const ext = extension.replace(/^\./, "");
                for (const file of [
                    `${candidate}.${ext}`,
                    path.join(candidate, `index.${ext}`),
                ]) {
                    try {
                        replacement = await resolver(path.dirname(file), `./${path.basename(file)}`);
                    }
                    catch {
                        continue;
                    }
                    if (replacement)
                        break;
                }
                if (replacement)
                    break;
            }
            if (!replacement || !isWithin(options.overridePath, replacement))
                continue;
            let replacementRequest = path
                .relative(path.dirname(filename), replacement)
                .split(path.sep)
                .join("/");
            if (!replacementRequest.startsWith("."))
                replacementRequest = `./${replacementRequest}`;
            output.overwrite(node.start, node.end, JSON.stringify(replacementRequest));
            changed = true;
            if (options.log)
                console.log(`[FileOverrideLoader] ${target} -> ${replacement}`);
        }
        if (!changed)
            return callback(null, source, inputMap);
        const map = output.generateMap({
            source: filename,
            includeContent: true,
            hires: true,
        });
        const generatedMap = JSON.parse(map.toString());
        const composedMap = inputMap
            ? remapping([
                generatedMap,
                typeof inputMap === "string" ? JSON.parse(inputMap) : inputMap,
            ], () => null)
            : generatedMap;
        callback(null, output.toString(), composedMap);
    };
    run().catch(callback);
}
module.exports = fileOverrideLoader;
