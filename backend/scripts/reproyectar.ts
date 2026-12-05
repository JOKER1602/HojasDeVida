// Reconstruye las tablas de proyección desde los eventos ya indexados (tras cambiar la lógica del indexador).
import { pool, transaccion } from "../src/db/index.js";
import { reproyectar } from "../src/indexer/proyecciones.js";

await transaccion((c) => reproyectar(c));
console.log("Proyecciones reconstruidas");
await pool.end();
