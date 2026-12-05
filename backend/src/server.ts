import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import { ZodError } from "zod";
import { config } from "./config.js";
import { inicializarEsquema } from "./db/init.js";
import { cargarDespliegue, interfaz, rpcPool } from "./lib/contrato.js";
import { cargarUsuario } from "./lib/sesion.js";
import { auth } from "./routes/auth.js";
import { wallet } from "./routes/wallet.js";
import { cv } from "./routes/cv.js";
import { varios } from "./routes/varios.js";
import { aprobacion } from "./routes/aprobacion.js";
import { Indexador, rastrearTransacciones } from "./indexer/indexador.js";
import { entregarAvisos } from "./lib/notificaciones.js";
import { cabecerasSeguridad, limitar, validarSecretosProduccion, verificarOrigen } from "./lib/seguridad.js";

export function crearApp() {
  const app = express();
  app.disable("x-powered-by");
  if (config.produccion) app.set("trust proxy", 1); // detrás de un proxy HTTPS
  app.use(cabecerasSeguridad);
  app.use(express.json({ limit: "8mb" }));
  app.use(cookieParser());
  app.use(verificarOrigen);
  app.use(cargarUsuario);
  // Límites de frecuencia: login/vinculación (fuerza bruta, spam de desafíos) y API en general
  const limiteLogin = limitar({ ventanaMs: 60_000, max: 30, nombre: "autenticación" });
  app.use(["/api/auth/login", "/api/auth/callback"], limiteLogin);
  app.use("/api/wallet/desafio", limitar({ ventanaMs: 60_000, max: 20, nombre: "billetera" }));
  app.use("/api/aprobacion", limitar({ ventanaMs: 60_000, max: 20, nombre: "aprobación" }));
  app.use("/api", limitar({ ventanaMs: 60_000, max: 600, nombre: "API" }));
  app.use("/api/auth", auth);
  app.use("/api/wallet", wallet);
  app.use("/api/aprobacion", aprobacion);
  app.use("/api/cv", cv);
  app.use("/api", varios);
  const manejarError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError) {
      // campo = ruta del dato (p. ej. «formacion.1.titulo») para que el frontend marque el campo exacto
      const detalles = err.issues.map((i) => ({ campo: i.path.join("."), path: i.path, message: i.message }));
      return res.status(400).json({ error: "Revisa los datos marcados", detalles });
    }
    if (err?.type === "entity.too.large") return res.status(413).json({ error: "Archivo demasiado grande" });
    if (typeof err?.status === "number" && err.status < 500 || err?.status === 502) return res.status(err.status).json({ error: err.message });
    console.error(err);
    // En producción no se filtran detalles internos (stack, SQL) al cliente
    res.status(500).json({ error: config.produccion ? "Error interno" : err.message ?? "Error interno" });
  };
  app.use(manejarError);
  return app;
}

async function main() {
  validarSecretosProduccion();
  await inicializarEsquema();
  const d = cargarDespliegue();
  const indexador = new Indexador({
    rpc: rpcPool(), interfaz: interfaz(), direccion: d.address,
    bloqueInicial: d.deployBlock, confirmaciones: config.confirmaciones,
  });
  indexador.iniciar(config.indexerIntervalMs);
  setInterval(() => entregarAvisos().catch((e) => console.warn("[avisos]", e.message)), 5000);
  setInterval(() => rastrearTransacciones(rpcPool()).catch((e) => console.warn("[tx]", e.message)), config.indexerIntervalMs);
  crearApp().listen(config.port, () =>
    console.log(`Backend en ${config.backendUrl} | contrato ${d.address} (${d.network}) | RPC ${config.rpcUrls.join(", ")}`));
}

if (process.argv[1]?.endsWith("server.ts")) main().catch((e) => { console.error(e); process.exit(1); });
