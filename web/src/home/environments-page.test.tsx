import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BackButton } from "../shell/BackButton";
import type { Bridge } from "./bridge";
import { Environments } from "./Environments";

test("Environments explains itself and leads with the shared Back button", () => {
  const html = renderToStaticMarkup(
    <Environments
      bridge={{} as Bridge}
      run={async () => undefined}
      onBack={() => undefined}
      onSettings={() => undefined}
    />,
  );
  assert.match(html, /An environment is another machine/);
  assert.match(html, /class="back-button"/);
  assert.equal(html.includes("Done"), false);
  assert.equal(html.includes("Server"), false);
});

test("BackButton reads Back", () => {
  assert.match(renderToStaticMarkup(<BackButton onBack={() => undefined} />), /Back/);
});
