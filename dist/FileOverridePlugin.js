import * as path from "node:path";
import { resolvedTargetBase } from "./resolved-target.cjs";
// Native package resolution must bypass every instance until the original is
// known. Redirected overrides still use the per-instance marker below.
const resolvingOriginal = Symbol("FileOverridePlugin.original");
// Match complete directory names literally. A source fragment may include a
// leading/trailing separator, and must not match similarly named sibling folders.
function sourceDirectory(issuerDir, sourcePath) {
    const directories = issuerDir.split(path.sep);
    const sourceDirectories = path
        .normalize(sourcePath)
        .split(path.sep)
        .filter(Boolean);
    if (!sourceDirectories.length)
        return;
    for (let end = directories.length; end >= sourceDirectories.length; end--) {
        const start = end - sourceDirectories.length;
        if (sourceDirectories.every((directory, i) => directory === directories[start + i])) {
            return directories.slice(0, end).join(path.sep);
        }
    }
}
export class FileOverridePlugin {
    constructor(options) {
        this.processed = Symbol("FileOverridePlugin");
        this.sourcePath = options.sourcePath;
        this.overridePath = options.overridePath;
        this.fileExtensions = options.fileExtensions || ["tsx", "ts", "js", "jsx"];
        this.log = options.log ?? false;
    }
    overrideBase(importPath, issuerDir) {
        if (!importPath.startsWith(".") && !path.isAbsolute(importPath))
            return;
        const sourceDir = sourceDirectory(issuerDir, this.sourcePath);
        if (!sourceDir)
            return;
        const target = path.resolve(issuerDir, importPath);
        const relative = path.relative(sourceDir, target);
        if (!relative ||
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative))
            return;
        return path.resolve(process.cwd(), this.overridePath, relative);
    }
    findOverride(resolver, filePath, context, callback) {
        const candidates = this.fileExtensions.flatMap((extension) => {
            const ext = extension.replace(/^\./, "");
            return [`${filePath}.${ext}`, path.join(filePath, `index.${ext}`)];
        });
        const next = (index) => {
            const candidate = candidates[index];
            if (!candidate)
                return callback();
            // Use Webpack's filesystem, which may be cached or virtual, rather than
            // checking the host filesystem independently of the resolver.
            resolver.fileSystem.stat(candidate, (error, stats) => {
                if (error && error.code !== "ENOENT" && error.code !== "ENOTDIR") {
                    return callback(error);
                }
                if (!error && stats?.isFile()) {
                    context.fileDependencies?.add(candidate);
                    return callback(undefined, candidate);
                }
                // Webpack 4 uses `missing`; Webpack 5 uses `missingDependencies`.
                // Recording failed probes lets watch mode notice newly added overrides.
                context.missing?.add(candidate);
                context.missingDependencies?.add(candidate);
                next(index + 1);
            });
        };
        next(0);
    }
    apply(resolver) {
        resolver.hooks.resolve.tapAsync("FileOverridePlugin", (request, context, callback) => {
            if (request[this.processed] ||
                request[resolvingOriginal])
                return callback();
            const importPath = request.request;
            const issuerPath = request.context?.issuer;
            if (typeof importPath !== "string" ||
                typeof issuerPath !== "string" ||
                !issuerPath) {
                return callback();
            }
            const issuerDir = path.dirname(issuerPath);
            const issuerFileName = path.basename(issuerPath);
            /*
              If this import is from a file named `_internal.*`, skip the file override, even if there's a valid override file.
              This provides a mechanism to prevent circular dependency infinite loops when a file override exports a different component that
              itself imports the original component (creating a loop). The different component should import the original component from an
              _internal file, which simply re-exports the original component (i.e. _internal.* is a middleman that breaks the loop).
            */
            if (issuerFileName.includes("_internal.")) {
                if (this.log) {
                    console.log(`[FileOverridePlugin] Import from _internal file, skipping override:`, `\n  Issuer: ${issuerPath}`, `\n  Import: ${importPath}`);
                }
                return callback();
            }
            if (!sourceDirectory(issuerDir, this.sourcePath))
                return callback();
            const tryOverride = (target) => {
                const overrideBase = this.overrideBase(target, issuerDir);
                if (!overrideBase)
                    return callback();
                this.findOverride(resolver, overrideBase, context, (error, overrideFilePath) => {
                    if (error)
                        return callback(error);
                    if (!overrideFilePath)
                        return callback();
                    const absoluteSourcePath = path.resolve(issuerDir, target);
                    const message = `[FileOverridePlugin] Overriding "${absoluteSourcePath}" with "${overrideFilePath}"`;
                    if (this.log)
                        console.log(message);
                    // Only the redirected request is marked, and only for this instance.
                    // Fallthrough requests remain available to other resolver plugins.
                    const redirected = {
                        ...request,
                        request: overrideFilePath,
                        [this.processed]: true,
                    };
                    return resolver.doResolve(resolver.hooks.resolve, redirected, message, context, callback);
                });
            };
            if (importPath.startsWith(".") || path.isAbsolute(importPath)) {
                return tryOverride(importPath);
            }
            // Enter after ParsePlugin rather than recursively resolving the same
            // request on `resolve`. This delegates aliases/exports/conditions to
            // Webpack's resolver without triggering its recursion guard.
            const parsed = resolver.parse(importPath);
            if (!parsed)
                return callback();
            return resolver.doResolve(resolver.getHook("parsed-resolve"), {
                ...request,
                ...parsed,
                fullySpecified: resolver.options?.fullySpecified ??
                    request.fullySpecified,
                [resolvingOriginal]: true,
            }, "resolve original module before checking file overrides", context, (error, original) => {
                if (error)
                    return callback(error);
                if (typeof original?.path !== "string")
                    return callback();
                return tryOverride(resolvedTargetBase(original.path, importPath, this.fileExtensions));
            });
        });
    }
}
