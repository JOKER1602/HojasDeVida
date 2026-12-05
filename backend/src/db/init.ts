import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./index.js";

export async function inicializarEsquema() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  await pool.query(fs.readFileSync(path.join(dir, "schema.sql"), "utf8"));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  inicializarEsquema()
    .then(() => { console.log("Esquema aplicado"); return pool.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
