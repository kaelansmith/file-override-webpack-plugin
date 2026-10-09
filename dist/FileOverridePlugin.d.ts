import type { Resolver } from "webpack";
export type FileOverridePluginOptions = {
    /** A unique sequence of directory names in the source path, matched literally at directory boundaries. eg. "node_modules/ui-kit/src/components". An absolute source path is also supported. */
    sourcePath: string;
    /** The path to your override folder/directory (relative to the current working directory). eg. "./src/components" */
    overridePath: string;
    /** Array of file extensions to check (optional). Default: ["tsx", "ts", "js", "jsx"] */
    fileExtensions?: string[];
    /** Enable console logging of files that get overridden. Default: false */
    log?: boolean;
};
export declare class FileOverridePlugin {
    private sourcePath;
    private overridePath;
    private fileExtensions;
    private log;
    private readonly processed;
    constructor(options: FileOverridePluginOptions);
    private overrideBase;
    private findOverride;
    apply(resolver: Resolver): void;
}
//# sourceMappingURL=FileOverridePlugin.d.ts.map