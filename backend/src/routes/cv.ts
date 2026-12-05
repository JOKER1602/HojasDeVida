import { Router } from "express";
import { ethers } from "ethers";
import { z } from "zod";
import { q } from "../db/index.js";
import { hashCompetencias, hashDocumento } from "../lib/hash.js";
import { esArbitro, verificarFirmaAval } from "../lib/contrato.js";
import { config } from "../config.js";
import { requiereSesion, requiereWallet } from "../lib/sesion.js";
import { notificar } from "../lib/notificaciones.js";

export const cv = Router();
cv.use(requiereSesion);

const texto = z.string().trim().min(1).max(500);
/** Contenido mínimo de una hoja de vida (sección 6.2 de la práctica). */
export const esquemaCV = z.object({
  personal: z.object({
    nombres: texto, apellidos: texto, profesion: texto, especialidad: z.string().max(200).optional().default(""),
    ciudad: z.string().max(100).optional().default(""), email: z.string().email().optional(),
    telefono: z.string().max(30).optional(), resumen: z.string().max(2000).optional().default(""),
  }),
  formacion: z.array(z.object({ titulo: texto, institucion: texto, anio: z.number().int().min(1950).max(2100) })).min(1),
  experiencia: z.array(z.object({
    empresa: texto, cargo: texto, anios: z.number().min(0).max(60), descripcion: z.string().max(2000).optional().default(""),
  })).default([]),
  tecnologias: z.array(texto).default([]),
  lenguajes: z.array(texto).default([]),
  habilidades: z.array(texto).min(1),
  certificaciones: z.array(z.object({ nombre: texto, emisor: texto, anio: z.number().int() })).default([]),
  documentos: z.array(z.object({ nombre: texto, hash: z.string().regex(/^0x[0-9a-f]{64}$/i) })).default([]),
  pretensionSalarial: z.object({ monto: z.number().min(0), moneda: z.enum(["BOB", "USD"]) }),
});

const ESTADOS_EDITABLES = ["Borrador", "Registrada", "GarantiaDepositada", "PendienteAvales", "Certificada"];

async function hojaDe(id: number) {
  const [h] = await q(
    `SELECT h.*, u.wallet AS postulante_wallet, u.nombres, u.apellidos, u.id AS postulante_id
     FROM hojas_vida h JOIN usuarios u ON u.id = h.usuario_id WHERE h.id = $1`, [id]);
  return h;
}

/** RF03/RF04: crea el CV off-chain y devuelve el SHA-256 que el postulante registra on-chain. */
cv.post("/", requiereWallet, async (req, res) => {
  const [{ n }] = await q("SELECT COUNT(*)::int AS n FROM hojas_vida WHERE usuario_id = $1 AND estado NOT IN ('Cancelada','Liquidada')", [req.usuario!.id]);
  if (n >= config.maxHojasPorUsuario) return res.status(429).json({ error: `Máximo ${config.maxHojasPorUsuario} hojas de vida activas por persona` });
  const datos = esquemaCV.parse(req.body.datos);
  const hash = hashDocumento(datos);
  const [h] = await q(
    "INSERT INTO hojas_vida (usuario_id, datos, hash) VALUES ($1,$2,$3) RETURNING id, hash, version",
    [req.usuario!.id, datos, hash]);
  await q("INSERT INTO versiones_hoja_vida (hoja_vida_id, version, datos, hash) VALUES ($1,1,$2,$3)", [h.id, datos, hash]);
  res.status(201).json(h);
});

/** Nueva versión: se guarda como propuesta; pasa a vigente cuando llega el evento HojaVidaActualizada. */
cv.put("/:id", requiereWallet, async (req, res) => {
  const h = await hojaDe(Number(req.params.id));
  if (!h || h.usuario_id !== req.usuario!.id) return res.status(404).json({ error: "No encontrada" });
  if (!ESTADOS_EDITABLES.includes(h.estado)) return res.status(409).json({ error: `No editable en estado ${h.estado}` });
  const datos = esquemaCV.parse(req.body.datos);
  const hash = hashDocumento(datos);
  if (hash === h.hash) return res.status(400).json({ error: "No hay cambios" });
  if (h.estado === "Borrador") {
    // Aún no está en la blockchain: se reemplaza directamente
    await q("UPDATE hojas_vida SET datos=$1, hash=$2, actualizado_en=now() WHERE id=$3", [datos, hash, h.id]);
    await q("UPDATE versiones_hoja_vida SET datos=$1, hash=$2 WHERE hoja_vida_id=$3 AND version=1", [datos, hash, h.id]);
    return res.json({ id: h.id, hash, version: 1, requiereTx: false });
  }
  const version = h.version + 1;
  await q(
    `INSERT INTO versiones_hoja_vida (hoja_vida_id, version, datos, hash) VALUES ($1,$2,$3,$4)
     ON CONFLICT (hoja_vida_id, version) DO UPDATE SET datos = EXCLUDED.datos, hash = EXCLUDED.hash, creado_en = now()`,
    [h.id, version, datos, hash]);
  res.json({ id: h.id, onchainId: h.onchain_id, hash, version, requiereTx: true });
});

cv.get("/mias", async (req, res) => {
  res.json(await q(
    `SELECT id, onchain_id, version, estado, hash, deposito_wei, datos->'personal'->>'profesion' AS profesion, actualizado_en
     FROM hojas_vida WHERE usuario_id = $1 ORDER BY id DESC`, [req.usuario!.id]));
});

/** Hojas de vida en las que el usuario fue invitado como garante. */
cv.get("/invitaciones", async (req, res) => {
  if (!req.usuario!.wallet) return res.json([]);
  res.json(await q(
    `SELECT h.id, h.onchain_id, h.version, h.estado, h.hash, h.deposito_wei, u.nombres, u.apellidos,
            h.datos->'personal'->>'profesion' AS profesion, a.certificado, a.version AS version_aval, a.monto_wei
     FROM avales a JOIN hojas_vida h ON h.id = a.hoja_vida_id JOIN usuarios u ON u.id = h.usuario_id
     WHERE a.garante = $1 ORDER BY h.id DESC`, [req.usuario!.wallet]));
});

cv.get("/:id", async (req, res) => {
  const h = await hojaDe(Number(req.params.id));
  if (!h) return res.status(404).json({ error: "No encontrada" });
  const avales = await q(
    `SELECT a.garante, a.version, d.competencias, a.competencias_hash, a.certificado, a.monto_wei,
            (a.certificado AND a.version = $2) AS vigente, u.nombres, u.apellidos
     FROM avales a
     LEFT JOIN declaraciones_aval d ON d.hoja_vida_id = a.hoja_vida_id AND d.garante = a.garante
                                   AND d.competencias_hash = a.competencias_hash
     LEFT JOIN usuarios u ON u.wallet = a.garante WHERE a.hoja_vida_id = $1`, [h.id, h.version]);
  const [pendiente] = await q(
    "SELECT version, hash, datos FROM versiones_hoja_vida WHERE hoja_vida_id = $1 AND version > $2 ORDER BY version DESC LIMIT 1",
    [h.id, h.version]);
  const esDueno = h.usuario_id === req.usuario!.id;
  const w = req.usuario!.wallet;
  // Minimización de datos: el contacto solo lo ven el titular, sus garantes, su contratante y el panel arbitral
  const participante = esDueno || (!!w && (avales.some((a) => a.garante === w) || h.contratante === w || esArbitro(w)));
  const integridadOk = hashDocumento(h.datos) === h.hash; // RF04: el contenido off-chain coincide con su hash
  const datos = participante ? h.datos : { ...h.datos, personal: { ...h.datos.personal, email: undefined, telefono: undefined } };
  res.json({
    id: h.id, onchainId: h.onchain_id, version: h.version, estado: h.estado, hash: h.hash,
    integridadOk, contactoOculto: !participante,
    datos, depositoWei: h.deposito_wei, contratante: h.contratante,
    postulante: { wallet: h.postulante_wallet, nombres: h.nombres, apellidos: h.apellidos },
    avales, esDueno, versionPendiente: esDueno ? pendiente ?? null : null,
  });
});

/** RF06: resuelve al garante por su CI (debe tener wallet vinculada on-chain) y le notifica. */
cv.post("/:id/garantes", requiereWallet, async (req, res) => {
  const { ci } = z.object({ ci: z.string().trim().min(3) }).parse(req.body);
  const h = await hojaDe(Number(req.params.id));
  if (!h || h.usuario_id !== req.usuario!.id) return res.status(404).json({ error: "No encontrada" });
  const [g] = await q("SELECT id, wallet, wallet_onchain, nombres, apellidos FROM usuarios WHERE ci = $1", [ci]);
  if (!g) return res.status(404).json({ error: "Esa persona aún no se registró con Ciudadanía Digital" });
  if (g.id === req.usuario!.id) return res.status(400).json({ error: "No puedes ser tu propio garante" });
  if (!g.wallet || !g.wallet_onchain) return res.status(409).json({ error: "El garante aún no vinculó su wallet" });
  await notificar(g.id, "invitacion",
    `${req.usuario!.nombres} ${req.usuario!.apellidos} te invitó a avalar su hoja de vida`, h.id);
  res.json({ garante: ethers.getAddress(g.wallet), nombres: g.nombres, apellidos: g.apellidos });
});

/**
 * RF07: el garante guarda su declaración firmada (EIP-712) antes de enviarla al contrato.
 * El backend verifica que la firma corresponda a su wallet, a la versión y al hash vigentes.
 */
cv.post("/:id/avales", requiereWallet, async (req, res) => {
  const { competencias, firma } = z.object({ competencias: z.array(texto).min(1), firma: z.string() }).parse(req.body);
  const h = await hojaDe(Number(req.params.id));
  if (!h || h.onchain_id == null) return res.status(404).json({ error: "Hoja de vida no registrada on-chain" });
  const wallet = req.usuario!.wallet!;
  const [a] = await q("SELECT * FROM avales WHERE hoja_vida_id = $1 AND garante = $2", [h.id, wallet]);
  if (!a) return res.status(403).json({ error: "No fuiste invitado como garante" });
  const compHash = hashCompetencias(competencias);
  if (config.exigirAprobacion) {
    // La declaración debe haber sido aprobada antes con Ciudadanía Digital (Aprobación de documentos)
    const [ap] = await q(
      `SELECT 1 FROM aprobaciones WHERE usuario_id = $1 AND hoja_vida_id = $2 AND version = $3
         AND hash_documento = $4 AND competencias_hash = $5 AND estado = 'aprobada'`,
      [req.usuario!.id, h.id, h.version, h.hash, compHash]);
    if (!ap) return res.status(428).json({ error: "Primero aprueba tu declaración con Ciudadanía Digital" });
  }
  const firmante = verificarFirmaAval(firma, BigInt(h.onchain_id), h.version, h.hash, compHash);
  if (firmante.toLowerCase() !== wallet) return res.status(400).json({ error: "Firma de aval inválida" });
  await q(
    `INSERT INTO declaraciones_aval (hoja_vida_id, garante, version, competencias, competencias_hash, firma)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (hoja_vida_id, garante, competencias_hash)
     DO UPDATE SET version = EXCLUDED.version, firma = EXCLUDED.firma, creado_en = now()`,
    [h.id, wallet, h.version, JSON.stringify(competencias), compHash, firma]);
  res.json({ competenciasHash: compHash, version: h.version, hashDocumento: h.hash });
});

/** RF15: historial de eventos indexados de la blockchain para esta hoja de vida. */
cv.get("/:id/historial", async (req, res) => {
  const h = await hojaDe(Number(req.params.id));
  if (!h) return res.status(404).json({ error: "No encontrada" });
  if (h.onchain_id == null) return res.json([]);
  res.json(await q(
    "SELECT block_number, tx_hash, log_index, nombre, args, creado_en FROM eventos WHERE hoja_id = $1 ORDER BY block_number, log_index",
    [h.onchain_id]));
});
