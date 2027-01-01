import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("footer links to the repository with an accessible new-tab notice", async () => {
  const [app, styles] = await Promise.all([
    readFile(new URL("../src/app.js", import.meta.url), "utf8"),
    readFile(new URL("../src/style.css", import.meta.url), "utf8"),
  ]);
  const footer = app.match(/<footer>([\s\S]*?)<\/footer>/)?.[1];

  assert.ok(footer, "the page should have a footer");
  assert.match(footer, /href="https:\/\/github\.com\/DevSecNinja\/flower-care-pwa"/);
  assert.match(footer, /target="_blank"/);
  assert.match(footer, /rel="noopener noreferrer"/);
  assert.match(footer, /View source on GitHub/);
  assert.match(footer, /opens in a new tab/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /\.repo-link\s*\{/);
});
