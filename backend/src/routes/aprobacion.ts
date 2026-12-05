import crypto from "node:crypto";
import { Router, type Request } from "express";
import { ethers } from "ethers";
import { z } from "zod";
import { config } from "../config.js";
import { q } from "../db/index.js";
import { cargarDespliegue } from "../lib/contrato.js";
import { hashCompetencias } from "../lib/hash.js";
import { requiereWallet } from "../lib/sesion.js";
import { accessTokenVigente } from "../lib/tokensCd.js";

/**
 * Mecanismo «APROBACIÓN DE DOCUMENTOS» de Ciudadanía Digital (developer.ciudadaniadigital.bo →
 * Mecanismos → Aprobaciones → Aprobación individual).
 *
 * Antes de firmar su aval con la wallet, el garante aprueba con su identidad digital un documento
 * JSON (su declaración de aval). Flujo oficial:
 *   1. POST <url-aprobador>/api/solicitudes  {tipoDocumento:"JSON", hashDocumento, descripcion, idTramite, accessToken, documento}
 *   2. el ciudadano abre el `link` devuelto y acepta o rechaza;
 *   3. el aprobador NOTIFICA al backend (POST, Bearer = token de notificación registrado) con
 *      {aceptado, introducido, requestUuid, hashDatos, ci, transaction_id, ...};
 *   4. y REDIRIGE el navegador a la URL de redirección con estado, requestUuid, transactionCode...
 * Los parámetros de la redirección no son confiables (los controla el navegador): solo la
 * notificación autenticada o la consulta a /api/documentos/verificar cambian el estado.
 */
export const aprobacion = Router();

const texto = z.string().trim().min(1).max(500);

/** Hash que el ciudadano aprueba: liga hoja, versión, contenido del CV y competencias. */
export const hashDeclaracion = (hojaOnchainId: string | number, version: number, hashCv: string, compHash: string) =>
  ethers.solidityPackedKeccak256(["string", "uint256", "uint32", "bytes32", "bytes32"],
    ["AVAL-HDV", BigInt(hojaOnchainId), version, hashCv, compHash]);

/** Documento JSON de la declaración de aval (sin datos personales: el CI lo agrega el aprobador). */
export function documentoDeclaracion(p: {
  hojaOnchainId: string | number; version: number; hashCv: string; competencias: string[]; garante: string;
}) {
  const d = cargarDespliegue();
  const compHash = hashCompetencias(p.competencias);
  const doc = {
    documento: "Declaración de aval de hoja de vida",
    plataforma: "Hojas de Vida — Práctica 6",
    red: { chainId: Number(d.chainId), contrato: d.address },
    hojaVida: { id: String(p.hojaOnchainId), version: p.version, sha256: p.hashCv },
    garante: { wallet: p.garante },
    competenciasAvaladas: p.competencias,
    hashCompetencias: compHash,
    hashDeclaracion: hashDeclaracion(p.hojaOnchainId, p.version, p.hashCv, compHash),
    contenido: `Declaro conocer al titular de la hoja de vida ${p.hojaOnchainId} (versión ${p.version}) y avalo las competencias indicadas. ` +
      "Acepto depositar X/3 como garantía y que puedo ser penalizado si se demuestra fraude.",
    fecha: new Date().toISOString(),
  };
  const bytes = Buffer.from(JSON.stringify(doc), "utf8");
  return {
    doc, compHash, hashAprobado: doc.hashDeclaracion,
    base64: bytes.toString("base64"),
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  };
}

const soloNumero = (ci: string) => String(ci).split("-")[0].trim();

aprobacion.post("/solicitar", requiereWallet, async (req, res) => {
  const { hojaVidaId, competencias } = z.object({ hojaVidaId: z.number().int(), competencias: z.array(texto).min(1).max(30) }).parse(req.body);
  const [h] = await q("SELECT id, onchain_id, version, hash FROM hojas_vida WHERE id = $1", [hojaVidaId]);
  if (!h || h.onchain_id == null) return res.status(404).json({ error: "Hoja de vida no registrada on-chain" });
  const [a] = await q("SELECT 1 FROM avales WHERE hoja_vida_id = $1 AND garante = $2", [h.id, req.usuario!.wallet]);
  if (!a) return res.status(403).json({ error: "No fuiste invitado como garante" });

  // El aprobador exige el access_token del ciudadano obtenido al iniciar sesión con Ciudadanía Digital
  const accessToken = await accessTokenVigente(req.usuario!.id);
  if (!accessToken) return res.status(401).json({ error: "Tu sesión de Ciudadanía Digital expiró: vuelve a ingresar" });

  const dec = documentoDeclaracion({ hojaOnchainId: h.onchain_id, version: h.version, hashCv: h.hash, competencias, garante: req.usuario!.wallet! });
  const idTramite = crypto.randomUUID();
  const r = await fetch(`${config.aprobador.url}/api/solicitudes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.aprobador.token}` },
    body: JSON.stringify({
      tipoDocumento: "JSON",
      hashDocumento: dec.sha256,
      descripcion: `Aval de competencias — hoja de vida ${h.onchain_id} v${h.version}`,
      idTramite,
      accessToken,
      documento: dec.base64,
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch((e) => { throw Object.assign(new Error(`Aprobador no disponible: ${e.message}`), { status: 502 }); });
  const resp = (await r.json().catch(() => ({}))) as { finalizado?: boolean; mensaje?: string; datos?: { link?: string } };
  if (!r.ok || !resp.finalizado || !resp.datos?.link) {
    return res.status(r.status === 412 ? 401 : 502).json({ error: `Ciudadanía Digital rechazó la solicitud: ${resp.mensaje ?? r.status}` });
  }
  await q(
    `INSERT INTO aprobaciones (usuario_id, hoja_vida_id, version, hash_documento, competencias, competencias_hash, hash_aprobado,
       id_tramite, documento, sha256_documento, link)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [req.usuario!.id, h.id, h.version, h.hash, JSON.stringify(competencias), dec.compHash, dec.hashAprobado,
     idTramite, dec.base64, dec.sha256, resp.datos.link]);
  res.json({ url: resp.datos.link, idTramite, sha256: dec.sha256, hashAprobado: dec.hashAprobado });
});

/** Compara en tiempo constante el Bearer recibido con el token de notificación registrado. */
function bearerValido(req: Request) {
  const recibido = Buffer.from(req.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const esperado = Buffer.from(config.aprobador.tokenNotificacion);
  return recibido.length === esperado.length && crypto.timingSafeEqual(recibido, esperado);
}

const esquemaNotificacion = z.object({
  aceptado: z.boolean(),
  introducido: z.boolean(),
  requestUuid: z.string().uuid(),
  codigoOperacion: z.string().optional().default(""),
  mensaje: z.string().optional().default(""),
  transaction_id: z.string().optional().default(""),
  fechaHoraSolicitud: z.string().optional(),
  hashDatos: z.string(),
  ci: z.string(),
});

/** Paso 3 — «URL de notificación (backend)»: la llama el servicio de aprobación de Ciudadanía Digital. */
aprobacion.post("/notificacion", async (req, res) => {
  if (!bearerValido(req)) return res.status(401).json({ finalizado: false, mensaje: "Token de notificación inválido" });
  const n = esquemaNotificacion.parse(req.body);
  const [ap] = await q(
    `SELECT a.id, a.estado, a.sha256_documento, u.ci FROM aprobaciones a JOIN usuarios u ON u.id = a.usuario_id WHERE a.id_tramite = $1`,
    [n.requestUuid]);
  if (!ap) return res.status(404).json({ finalizado: false, mensaje: "Trámite desconocido" });
  if (ap.estado !== "pendiente") return res.json({ finalizado: true, mensaje: "Ya procesado" }); // idempotente
  if (n.hashDatos.toLowerCase() !== ap.sha256_documento) return res.status(409).json({ finalizado: false, mensaje: "El hash no coincide" });
  if (soloNumero(n.ci) !== soloNumero(ap.ci)) return res.status(409).json({ finalizado: false, mensaje: "Lo aprobó otro ciudadano" });
  const estado = !n.aceptado ? "rechazada" : n.introducido ? "aprobada" : "error"; // introducido=false → reintentar con otro idTramite
  await q(
    `UPDATE aprobaciones SET estado = $2, transaction_id = NULLIF($3,''), codigo_operacion = NULLIF($4,''), mensaje = $5, resuelto_en = now()
     WHERE id = $1 AND estado = 'pendiente'`,
    [ap.id, estado, n.transaction_id, n.codigoOperacion, n.mensaje]);
  res.json({ finalizado: true, mensaje: "Notificación recibida" });
});

/**
 * Respaldo cuando la notificación no llega (p. ej. el backend corre en localhost y el aprobador no lo
 * alcanza): POST <url-aprobador>/api/documentos/verificar con el mismo JSON y se busca un registro con
 * el mismo hash aprobado por el CI del garante.
 */
export async function conciliar(ap: { id: number; documento: string; sha256_documento: string; ci: string }) {
  const r = await fetch(`${config.aprobador.url}/api/documentos/verificar`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.aprobador.token}` },
    body: JSON.stringify({ archivo: ap.documento }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) return false;
  const v = (await r.json()) as { verificacionExitosa?: boolean; registros?: { hashDatos: string; nroDocumento: string; codigoOperacion?: string; uuidBlockchain?: string }[] };
  const reg = v.registros?.find((x) => x.hashDatos?.toLowerCase() === ap.sha256_documento && soloNumero(x.nroDocumento) === soloNumero(ap.ci));
  if (!v.verificacionExitosa || !reg) return false;
  await q(
    `UPDATE aprobaciones SET estado = 'aprobada', codigo_operacion = $2, transaction_id = COALESCE(transaction_id, $3),
       mensaje = 'Confirmada por verificación', resuelto_en = now() WHERE id = $1 AND estado = 'pendiente'`,
    [ap.id, reg.codigoOperacion ?? null, reg.uuidBlockchain ?? null]);
  return true;
}

async function pendienteDe(where: string, params: unknown[]) {
  const [ap] = await q(
    `SELECT a.id, a.usuario_id, a.hoja_vida_id, a.estado, a.documento, a.sha256_documento, u.ci
     FROM aprobaciones a JOIN usuarios u ON u.id = a.usuario_id WHERE ${where}`, params);
  return ap;
}

/** Paso 4 — «URL de redirección (frontend)»: el aprobador envía aquí al navegador del ciudadano. */
aprobacion.get("/retorno", async (req, res) => {
  const volver = (p: string, hoja?: number) => res.redirect(`${config.frontendUrl}${hoja ? `/hojas/${hoja}` : "/invitaciones"}?${p}`);
  const uuid = z.string().uuid().safeParse(req.query.requestUuid);
  if (!uuid.success) return volver("aprobacion=error&mensaje=" + encodeURIComponent("Retorno sin requestUuid"));
  const ap = await pendienteDe("a.id_tramite = $1", [uuid.data]);
  if (!ap) return volver("aprobacion=error&mensaje=" + encodeURIComponent("Trámite desconocido"));
  let estado = ap.estado;
  if (estado === "pendiente") estado = (await conciliar(ap).catch(() => false)) ? "aprobada" : "pendiente";
  // Sin notificación y con estado=false en la redirección: se da por rechazada, pero solo si quien vuelve
  // es el dueño de la solicitud (un enlace forjado no puede cancelar trámites ajenos). Rechazar nunca habilita nada.
  if (estado === "pendiente" && req.query.estado === "false" && req.usuario?.id === ap.usuario_id) {
    await q("UPDATE aprobaciones SET estado = 'rechazada', mensaje = $2, resuelto_en = now() WHERE id = $1 AND estado = 'pendiente'",
      [ap.id, String(req.query.mensaje ?? "Rechazada").slice(0, 200)]);
    estado = "rechazada";
  }
  volver(`aprobacion=${estado === "aprobada" ? "ok" : estado}`, ap.hoja_vida_id);
});

/** Estado de la última aprobación del usuario para la versión vigente de una hoja (para la interfaz). */
aprobacion.get("/estado/:hojaId", requiereWallet, async (req, res) => {
  const sel = `a.usuario_id = $1 AND a.hoja_vida_id = $2 AND a.version = (SELECT version FROM hojas_vida WHERE id = $2)
    AND a.hash_documento = (SELECT hash FROM hojas_vida WHERE id = $2) ORDER BY a.id DESC LIMIT 1`;
  const params = [req.usuario!.id, Number(req.params.hojaId)];
  const ap = await pendienteDe(sel, params);
  if (ap?.estado === "pendiente") await conciliar(ap).catch(() => false);
  const [r] = await q(
    `SELECT a.id, a.estado, a.version, a.competencias, a.competencias_hash, a.hash_aprobado, a.sha256_documento,
       a.link, a.transaction_id, a.mensaje, a.resuelto_en FROM aprobaciones a WHERE ${sel}`, params);
  res.json(r ?? null);
});
