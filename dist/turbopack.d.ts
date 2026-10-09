export type TurbopackFileOverrideOptions = {
    /** The same absolute filesystem root as nextConfig.turbopack.root. */
    rootPath: string;
    /** Actual source directory (not the substring used by the Webpack plugin). */
    sourcePath: string;
    /** Override directory, resolved relative to process.cwd(). */
    overridePath: string;
    fileExtensions?: string[];
    log?: boolean;
};
/** Rewrite imports only inside the source directory, preserving base imports in overrides. */
export declare function createFileOverrideRules(options: TurbopackFileOverrideOptions): {
    "*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}": {
        condition: {
            path: RegExp;
        };
        loaders: {
            loader: string;
            options: {
                implementationHash: string;
                sourcePath: string;
                overridePath: string;
                fileExtensions: string[];
                log: boolean;
            };
        }[];
    };
};
//# sourceMappingURL=turbopack.d.ts.map