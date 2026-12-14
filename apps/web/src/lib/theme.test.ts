import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { SCHEMES, schemeFromStored, systemScheme } from "./theme";

test("a stored scheme is used as it is", () => {
  assert.equal(schemeFromStored("paper", null), "paper");
  assert.equal(schemeFromStored("night", "light"), "night");
});

test("the earlier Light and Dark choices become Paper and Night", () => {
  assert.equal(schemeFromStored(null, "light"), "paper");
  assert.equal(schemeFromStored(null, "dark"), "night");
});

test("a stored Moss is Saffron", () => {
  assert.equal(schemeFromStored("moss", null), "saffron");
});

test("anything else follows the device", () => {
  assert.equal(schemeFromStored(null, null), "system");
  assert.equal(schemeFromStored("neon", "purple"), "system");
});

test("following the device gives Paper in light and Night in dark", () => {
  assert.equal(systemScheme(false), "paper");
  assert.equal(systemScheme(true), "night");
});

test("the stylesheet has a colour block for every scheme and keeps the theme mapping", () => {
  const css = readFileSync(new URL("../theme-tokens.css", import.meta.url), "utf8");
  for (const s of SCHEMES) assert.match(css, new RegExp(`\\[data-scheme="${s.value}"\\]\\s*[,{]`), s.value);
  assert.match(css, /@variant ink-night\s*\{[^}]*--ground: #14120f/);
  assert.match(css, /@theme inline \{/);
  assert.equal(css.split("{").length, css.split("}").length);
});


test("first paint matches runtime preferences, including legacy and unavailable storage", () => {
  const bootstrap = readFileSync(new URL("../../public/scheme.js", import.meta.url), "utf8");
  for (const scheme of [null, "moss", "paper", "night", "saffron", "unknown"]) {
    for (const legacy of [null, "light", "dark", "unknown"]) {
      const dataset: Record<string, string> = {};
      runInNewContext(bootstrap, {
        document: { documentElement: { dataset } },
        localStorage: { getItem: (key: string) => key === "ink-scheme" ? scheme : legacy }
      });
      assert.equal(dataset.scheme ?? "system", schemeFromStored(scheme, legacy), `${scheme}/${legacy}`);
    }
  }
  const dataset: Record<string, string> = {};
  runInNewContext(bootstrap, {
    document: { documentElement: { dataset } },
    localStorage: { getItem: () => { throw new Error("Storage unavailable"); } }
  });
  assert.equal(dataset.scheme, undefined);
});
