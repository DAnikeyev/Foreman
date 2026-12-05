import assert from "node:assert/strict";
import test from "node:test";

import { NAME } from "../src/index.ts";

test("the package exports its name", () => {
  assert.equal(NAME, "foreman");
});
