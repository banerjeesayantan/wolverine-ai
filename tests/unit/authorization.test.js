import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Static guard rails: these fail if someone adds a server action without authentication,
// or exposes a "use server" function from outside actions/ (every export is a public endpoint).

const root = path.resolve(__dirname, "../..");
const actionsDir = path.join(root, "actions");
const files = fs.readdirSync(actionsDir).filter((f) => f.endsWith(".js"));

function exportedFunctions(src) {
  const out = [];
  const re = /export\s+(async\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 1, i = re.lastIndex;
    while (depth && i < src.length) { if (src[i] === "{") depth++; else if (src[i] === "}") depth--; i++; }
    out.push({ name: m[2], isAsync: !!m[1], body: src.slice(re.lastIndex, i) });
  }
  return out;
}

describe("server action authorization guard", () => {
  it("found the action files", () => expect(files.length).toBeGreaterThanOrEqual(4));

  for (const file of files) {
    const src = fs.readFileSync(path.join(actionsDir, file), "utf8");
    describe(file, () => {
      it("is a 'use server' module with only async function exports", () => {
        expect(src.startsWith('"use server"')).toBe(true);
        expect(/export\s+(const|let|var|default|class)\b/.test(src)).toBe(false);
        for (const fn of exportedFunctions(src)) expect(fn.isAsync, `${fn.name} must be async`).toBe(true);
      });
      for (const fn of exportedFunctions(src)) {
        it(`${fn.name}() authenticates via requireUser() before doing anything`, () => {
          const idx = fn.body.indexOf("requireUser(");
          expect(idx, `${fn.name} never calls requireUser()`).toBeGreaterThanOrEqual(0);
          // nothing touching the database may appear before the auth call
          expect(fn.body.slice(0, idx)).not.toMatch(/\bdb\./);
        });
      }
    });
  }

  it("no 'use server' directive exists outside actions/ (it would publish every export as an endpoint)", () => {
    const offenders = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".next", ".git", "actions", "tests"].includes(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(js|jsx|mjs)$/.test(e.name) && /^\s*["']use server["']/.test(fs.readFileSync(p, "utf8"))) offenders.push(path.relative(root, p));
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });

  it("the old public seed route and email action are gone", () => {
    expect(fs.existsSync(path.join(root, "app/api/seed"))).toBe(false);
    expect(fs.existsSync(path.join(actionsDir, "seed.js"))).toBe(false);
    expect(fs.existsSync(path.join(actionsDir, "send-email.js"))).toBe(false);
  });
});
