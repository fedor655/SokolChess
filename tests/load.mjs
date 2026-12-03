// Loads the plain-script engine files into Node's global scope and returns the Sokol namespace.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_FILES = ["board.js", "eval.js", "search.js", "notation.js", "book-data.js", "bot.js"];

export function loadScripts(files) {
  for (const f of files) vm.runInThisContext(fs.readFileSync(path.join(root, f), "utf8"), { filename: f });
  return globalThis.Sokol;
}
export function loadEngine() {
  return loadScripts(ENGINE_FILES.map(f => "engine/" + f));
}
