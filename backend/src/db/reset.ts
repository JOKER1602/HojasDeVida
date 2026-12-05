// Borra TODOS los datos off-chain (úsalo al reiniciar el nodo Hardhat, que también empieza de cero).
import { pool } from "./index.js";
import { inicializarEsquema } from "./init.js";

await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await inicializarEsquema();
console.log("Base de datos reiniciada");
await pool.end();
