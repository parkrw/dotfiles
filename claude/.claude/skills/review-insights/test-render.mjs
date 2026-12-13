#!/usr/bin/env node
// Test for render.mjs: the page it writes is a whole HTML document the
// artifacts server accepts, with the ledger embedded.
//
//   node claude/.claude/skills/review-insights/test-render.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-insights-"));
try {
  const ledger = {
    taxonomy: {
      areas: { docs: { meaning: "a doc is wrong" } },
      causes: { "edge-case": { meaning: "an input nobody named", remedy: "name the edge cases" } },
    },
    runs: [{ id: "r1", ts: "2026-12-01T10:00:00Z", repo: "/work/shop", branch: "feat-x", verdict: "FAIL", round: 1,
             rounds: 1, cost: 0.5, ms: 60000 }],
    findings: [{ run: "r1", path: "src/a.js", line: 3, severity: "minor", text: "breaks on </script> in a name",
                 area: "docs", cause: "edge-case", outcome: "fixed" }],
  };
  const ledgerPath = path.join(dir, "ledger.json");
  const out = path.join(dir, "page.html");
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger));
  const digest = execFileSync("node", [path.join(here, "render.mjs"), ledgerPath, "--out", out],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const page = fs.readFileSync(out, "utf8");

  assert.match(page, /^<!DOCTYPE html>\n<title>[^<]+<\/title>\n<meta name="claude:search" content="[^"]{40,600}">\n/);
  const embedded = /<script id="data" type="application\/json">(.*?)<\/script>/s.exec(page);
  assert.ok(embedded, "the page embeds its data");
  assert.equal(JSON.parse(embedded[1]).explorer[0].t, "breaks on </script> in a name");
  assert.match(digest, /findings 1 /);
  console.log("PASS: the page is a whole document with a search description and its data");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
