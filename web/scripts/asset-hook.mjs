/** Let `import mark from "./chalk-laptop.png"` load under the web test runner. */
export async function load(url, context, nextLoad) {
  if (url.endsWith(".png")) {
    return {
      format: "module",
      source: `export default ${JSON.stringify(url)};\n`,
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
