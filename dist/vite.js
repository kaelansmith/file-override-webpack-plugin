import fs from "node:fs";
import path from "node:path";
import { resolvedTargetBase } from "./resolved-target.cjs";
function isWithin(directory, filename) {
    const relative = path.relative(directory, filename);
    return (relative !== ".." &&
        !relative.startsWith(".." + path.sep) &&
        !path.isAbsolute(relative));
}
/** Only imports issued by the shared library can be overridden. Project wrappers can still import their base. */
export function fileOverrides(options) {
    const source = fs.realpathSync(options.sourcePath);
    const overrides = fs.realpathSync(options.overridePath);
    const extensions = options.fileExtensions ?? ["tsx", "ts", "js", "jsx"];
    return {
        name: "project-file-overrides",
        enforce: "pre",
        configureServer(server) {
            const refreshOverrides = (file) => {
                if (!isWithin(overrides, file) ||
                    !extensions.includes(path.extname(file).slice(1)))
                    return;
                // Adding or removing a wrapper changes where existing imports resolve.
                void server.restart();
            };
            server.watcher.on("add", refreshOverrides).on("unlink", refreshOverrides);
        },
        async resolveId(request, importer, resolveOptions) {
            if (!importer ||
                importer.includes("\0") ||
                request.includes("?") ||
                !isWithin(source, importer) ||
                isWithin(overrides, importer) ||
                path.basename(importer).includes("_internal."))
                return null;
            let target;
            if (request.startsWith(".") || path.isAbsolute(request)) {
                target = path.resolve(path.dirname(importer), request);
            }
            else {
                const resolved = await this.resolve(request, importer, {
                    ...resolveOptions,
                    skipSelf: true,
                });
                if (!resolved || !isWithin(source, resolved.id))
                    return null;
                target = resolvedTargetBase(resolved.id, request, extensions);
            }
            if (!isWithin(source, target))
                return null;
            const candidate = path.join(overrides, path.relative(source, target));
            for (const extension of extensions) {
                for (const file of [
                    candidate + "." + extension,
                    path.join(candidate, "index." + extension),
                ]) {
                    if (fs.statSync(file, { throwIfNoEntry: false })?.isFile())
                        return file;
                }
            }
            return null;
        },
    };
}
