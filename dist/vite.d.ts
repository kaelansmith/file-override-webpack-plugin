import type { Plugin } from "vite";
/** Only imports issued by the shared library can be overridden. Project wrappers can still import their base. */
export declare function fileOverrides(options: {
    sourcePath: string;
    overridePath: string;
    fileExtensions?: string[];
}): Plugin;
//# sourceMappingURL=vite.d.ts.map