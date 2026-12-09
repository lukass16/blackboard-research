import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../packages/artefact-viewer/package.json", import.meta.url));
const esbuild = require("esbuild");
const outfile = process.argv[2];
if (!outfile) {
  process.stderr.write("need an output path\n");
  process.exit(1);
}
const skill = readFileSync(new URL("../core/skills/artefacts/SKILL.md", import.meta.url), "utf8");

await esbuild.build({
  entryPoints: [fileURLToPath(new URL("./lambda.mjs", import.meta.url))],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile,
  // The Lambda runtime provides the AWS SDK. Bundling it needs a local install the proxy does not have.
  external: ["@aws-sdk/*"],
  plugins: [
    {
      name: "inline-skill",
      setup(build) {
        build.onLoad({ filter: /chat\.mjs$/ }, async (args) => {
          const contents = readFileSync(args.path, "utf8").replace(
            'const ARTEFACT_SKILL = ""; // inline-skill',
            `const ARTEFACT_SKILL = ${JSON.stringify(skill)};`,
          );
          return { contents, loader: "js" };
        });
      },
    },
  ],
});
