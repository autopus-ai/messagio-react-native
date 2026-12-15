// Bundles the SDK with the shared contract rules from @messagio/sdk-browser/core inlined, so an
// app installs one package. react-native stays external: Metro supplies the app's own copy.
import { build } from "esbuild";

export const options = {
  bundle: true,
  minify: false,
  target: "es2020",
  format: "esm",
  platform: "neutral",
  legalComments: "none",
  external: ["react-native"],
  absWorkingDir: new URL(".", import.meta.url).pathname,
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
};

if (import.meta.url === `file://${process.argv[1]}`) {
  await build(options);
}
