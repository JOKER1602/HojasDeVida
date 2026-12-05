import { config } from "../config.js";
import { Router } from "express";
import { ethers } from "ethers";
import { z } from "zod";
import { q } from "../db/index.js";
import { arbitros, cargarDespliegue, contratoLectura, esArbitro, rpcPool, ESTADOS, RESULTADOS } from "../lib/contrato.js";
import { hashDocumento, jsonCanonico, sha256Hex } from "../lib/hash.js";
import { requiereSesion } from "../lib/sesion.js";

export const varios = Router();

/** Datos públicos para el frontend: contrato, red y parámetros económicos. */
varios.get("/config", (_req, res) => {
  const d = cargarDespliegue();
  res.json({ chainId: d.chainId, network: d.network, address: d.address, params: { ...d.params, arbitros: arbitros() },
    abi: d.abi, certificadoAbi: d.certificadoAbi ?? null, rpcActual: rpcPool().urlActual,
    ciudadania: {
      simulado: /localhost|127\.0\.0\.1/.test(config.oidc.issuer),
      issuer: config.oidc.issuer,
      // con el proveedor simulado los avisos se ven en su página /buzon; con el oficial, en el portal y la app de Ciudadanía Digital
      avisosUrl: /localhost|127\.0\.0\.1/.test(config.oidc.issuer) ? `${config.oidc.issuer}/buzon` : null,
    } });
});

/** Lectura on-chain del estado completo de una hoja de vida (vía el pool RPC con respaldo). */
varios.get("/onchain/hoja/:id", async (req, res) => {
  const id = BigInt(String(req.params.id));
  const h = await rpcPool().ejecutar(() => contratoLectura().obtenerHojaVida(id));
  res.json({
    postulante: h.postulante, hashDocumento: h.hashDocumento, version: Number(h.version),
    estado: ESTADOS[Number(h.estado)], deposito: h.deposito.toString(), custodiaPostulante: h.custodiaPostulante.toString(),
    garantes: [...h.garantes], numGarantes: Number(h.numGarantes), avalesCompletos: Number(h.avalesCompletos),
    limiteCertificacion: Number(h.limiteCertificacion), contratante: h.contratante,
    finEvaluacion: Number(h.finEvaluacion), finImpugnacion: Number(h.finImpugnacion), finArbitraje: Number(h.finArbitraje),
    resultado: RESULTADOS[Number(h.resultado)], evidencia: h.evidencia, bonoBps: Number(h.bonoBps),
    bonoReservado: h.bonoReservado.toString(), aporteBono: h.aporteBono.toString(), fianza: h.fianza.toString(), fianzaDe: h.fianzaDe, culpables: [...h.culpables],
  });
});

/** Saldo retirable de una wallet y estado del fondo de compensación. */
varios.get("/onchain/saldo/:address", async (req, res) => {
  const a = String(req.params.address);
  if (!ethers.isAddress(a)) return res.status(400).json({ error: "Dirección inválida" });
  const c = contratoLectura();
  const [saldo, fondo, reservado, balance, bloque] = await rpcPool().ejecutar(async (p) => Promise.all([
    c.saldos(a), c.fondoCompensacion(), c.totalReservado(), p.getBalance(cargarDespliegue().address), p.getBlock("latest"),
  ]));
  res.json({ saldo: saldo.toString(), fondoCompensacion: fondo.toString(), totalReservado: reservado.toString(),
    balanceContrato: balance.toString(), timestamp: bloque?.timestamp ?? Math.floor(Date.now() / 1000) });
});

varios.get("/salud", async (_req, res) => {
  const [ultimo] = await q("SELECT valor FROM indexador_estado WHERE clave = 'ultimo_bloque'");
  let head: number | null = null;
  try { head = await rpcPool().ejecutar((p) => p.getBlockNumber()); } catch { /* sin RPC */ }
  res.json({ ok: true, rpc: rpcPool().urlActual, bloqueCadena: head, bloqueIndexado: ultimo ? Number(ultimo.valor) : null });
});

/** RF10: buscador de profesionales con filtros (sección 6.5). */
varios.get("/profesionales", requiereSesion, async (req, res) => {
  const f = z.object({
    q: z.string().optional(), profesion: z.string().optional(), tecnologia: z.string().optional(),
    competencia: z.string().optional(), experienciaMin: z.coerce.number().optional(),
    avalesMin: z.coerce.number().optional(), garantiaMinEth: z.coerce.number().optional(),
    certificacionesMin: z.coerce.number().optional(), contratacionesMin: z.coerce.number().optional(),
    soloCertificadas: z.enum(["0", "1"]).optional(), orden: z.enum(["reciente", "reputacion", "garantia"]).optional(),
  }).parse(req.query);

  const filas = await q(
    `SELECT h.id, h.onchain_id, h.estado, h.datos, h.deposito_wei, u.nombres, u.apellidos, u.wallet,
       (SELECT COUNT(*) FROM avales a WHERE a.hoja_vida_id = h.id AND a.certificado AND a.version = h.version)::int AS avales,
       (SELECT COALESCE(jsonb_agg(DISTINCT c), '[]') FROM avales a
          JOIN declaraciones_aval d ON d.hoja_vida_id = a.hoja_vida_id AND d.garante = a.garante AND d.competencias_hash = a.competencias_hash
          CROSS JOIN jsonb_array_elements_text(d.competencias) c
          WHERE a.hoja_vida_id = h.id AND a.certificado AND a.version = h.version) AS competencias_avaladas,
       (SELECT COUNT(*) FROM eventos e JOIN hojas_vida h2 ON h2.onchain_id = e.hoja_id
          WHERE h2.usuario_id = h.usuario_id AND e.nombre = 'ProfesionalContratado')::int AS contrataciones,
       (SELECT COUNT(*) FROM certificados ce WHERE ce.profesional = u.wallet)::int AS certificados_sbt,
       (SELECT COUNT(*) FROM eventos e WHERE e.nombre = 'PenalizacionEjecutada' AND lower(e.args->>'participante') = u.wallet)::int AS penalizaciones,
       -- historial de los garantes: cuántas veces fueron penalizados al avalar a otros
       (SELECT COALESCE(SUM((SELECT COUNT(*) FROM eventos e WHERE e.nombre = 'PenalizacionEjecutada'
                AND lower(e.args->>'participante') = a.garante)), 0)
          FROM avales a WHERE a.hoja_vida_id = h.id)::int AS penalizaciones_garantes
     FROM hojas_vida h JOIN usuarios u ON u.id = h.usuario_id
     WHERE h.onchain_id IS NOT NULL AND h.estado NOT IN ('Cancelada')
     ORDER BY h.id DESC`);

  const has = (arr: string[] = [], term?: string) => !term || arr.some((x) => x.toLowerCase().includes(term.toLowerCase()));
  const resultado = filas.map((r) => {
    const d = r.datos;
    const anios = (d.experiencia ?? []).reduce((s: number, e: any) => s + Number(e.anios || 0), 0);
    const garantiaWei = BigInt(r.deposito_wei) * 2n; // T = 2X cuando los tres garantes depositaron
    return {
      id: r.id, onchainId: r.onchain_id, estado: r.estado, nombres: r.nombres, apellidos: r.apellidos,
      profesion: d.personal.profesion, especialidad: d.personal.especialidad, ciudad: d.personal.ciudad,
      aniosExperiencia: anios, tecnologias: d.tecnologias, lenguajes: d.lenguajes, habilidades: d.habilidades,
      certificaciones: d.certificaciones?.length ?? 0, avales: r.avales, competenciasAvaladas: r.competencias_avaladas,
      contrataciones: r.contrataciones, garantiaEth: r.avales === 3 ? ethers.formatEther(garantiaWei) : ethers.formatEther(r.deposito_wei),
      pretensionSalarial: d.pretensionSalarial, certificadosSbt: r.certificados_sbt,
      penalizaciones: r.penalizaciones, penalizacionesGarantes: r.penalizaciones_garantes,
      // Índice de reputación 0–100 (transparente y explicable)
      reputacion: Math.max(0, Math.min(100,
        r.avales * 15 + r.certificados_sbt * 20 + Math.min(r.contrataciones, 3) * 5 - r.penalizaciones * 50 - r.penalizaciones_garantes * 10)),
    };
  }).filter((p) =>
    (!f.soloCertificadas || f.soloCertificadas === "0" || p.estado === "Certificada") &&
    (!f.profesion || `${p.profesion} ${p.especialidad}`.toLowerCase().includes(f.profesion.toLowerCase())) &&
    has([...p.tecnologias, ...p.lenguajes], f.tecnologia) &&
    has([...p.competenciasAvaladas, ...p.habilidades], f.competencia) &&
    (f.experienciaMin == null || p.aniosExperiencia >= f.experienciaMin) &&
    (f.avalesMin == null || p.avales >= f.avalesMin) &&
    (f.garantiaMinEth == null || Number(p.garantiaEth) >= f.garantiaMinEth) &&
    (f.certificacionesMin == null || p.certificaciones >= f.certificacionesMin) &&
    (f.contratacionesMin == null || p.contrataciones >= f.contratacionesMin) &&
    (!f.q || JSON.stringify(p).toLowerCase().includes(f.q.toLowerCase()))
  );
  if (f.orden === "reputacion") resultado.sort((a, b) => b.reputacion - a.reputacion);
  if (f.orden === "garantia") resultado.sort((a, b) => Number(b.garantiaEth) - Number(a.garantiaEth));
  res.json(resultado);
});

/** Evidencias de evaluación/impugnación: el archivo queda off-chain y solo su hash va on-chain. */
varios.post("/evidencias", requiereSesion, async (req, res) => {
  const b = z.object({
    descripcion: z.string().trim().min(5).max(5000), hojaVidaId: z.number().int().optional(),
    archivoNombre: z.string().max(200).optional(), archivoBase64: z.string().max(7_000_000).optional(),
  }).parse(req.body);
  const hash = sha256Hex(jsonCanonico({
    descripcion: b.descripcion, autor: req.usuario!.id_ciudadano, hojaVidaId: b.hojaVidaId ?? null,
    archivo: b.archivoBase64 ? sha256Hex(Buffer.from(b.archivoBase64, "base64")) : null, fecha: new Date().toISOString(),
  }));
  await q(
    `INSERT INTO evidencias (hash, autor_id, hoja_vida_id, descripcion, archivo_nombre, archivo_base64)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [hash, req.usuario!.id, b.hojaVidaId ?? null, b.descripcion, b.archivoNombre ?? null, b.archivoBase64 ?? null]);
  res.status(201).json({ hash });
});

varios.get("/evidencias/:hash", requiereSesion, async (req, res) => {
  const [e] = await q(
    `SELECT e.hash, e.descripcion, e.archivo_nombre, e.creado_en, e.hoja_vida_id, e.autor_id, u.nombres, u.apellidos,
            h.usuario_id AS titular_id, h.contratante,
            EXISTS (SELECT 1 FROM avales a WHERE a.hoja_vida_id = e.hoja_vida_id AND a.garante = $2) AS es_garante
     FROM evidencias e JOIN usuarios u ON u.id = e.autor_id LEFT JOIN hojas_vida h ON h.id = e.hoja_vida_id
     WHERE e.hash = $1`, [String(req.params.hash), req.usuario!.wallet ?? ""]);
  if (!e) return res.status(404).json({ error: "No encontrada" });
  const w = req.usuario!.wallet;
  // Control de acceso: autor, titular, garantes, contratante o panel arbitral
  const autorizado = e.autor_id === req.usuario!.id || e.titular_id === req.usuario!.id || e.es_garante ||
    (!!w && e.contratante === w) || esArbitro(w);
  if (!autorizado) return res.status(403).json({ error: "Sin permiso para ver esta evidencia" });
  const { autor_id, titular_id, contratante, es_garante, ...publico } = e;
  res.json(publico);
});

/** Panel del árbitro y del contratante: hojas de vida en controversia con sus evidencias. */
varios.get("/controversias", requiereSesion, async (req, res) => {
  const w = req.usuario!.wallet ?? "";
  res.json(await q(
    `SELECT h.id, h.onchain_id, h.estado, h.contratante, u.nombres, u.apellidos,
       (SELECT jsonb_agg(jsonb_build_object('nombre', e.nombre, 'args', e.args, 'tx', e.tx_hash) ORDER BY e.block_number, e.log_index)
          FROM eventos e WHERE e.hoja_id = h.onchain_id AND e.nombre IN ('ProfesionalEvaluado','EvaluacionImpugnada')) AS eventos,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object('arbitro', v.arbitro, 'veredicto', v.veredicto, 'votos', v.votos)), '[]')
          FROM votos_arbitrales v WHERE v.hoja_onchain_id = h.onchain_id) AS votos
     FROM hojas_vida h JOIN usuarios u ON u.id = h.usuario_id
     WHERE h.estado IN ('EnEvaluacion','EnControversia')
       AND ($1 OR h.usuario_id = $2 OR h.contratante = $3
            OR EXISTS (SELECT 1 FROM avales a WHERE a.hoja_vida_id = h.id AND a.garante = $3))
     ORDER BY h.id`, [esArbitro(w), req.usuario!.id, w]));
});

/** Certificados Soulbound (reputación on-chain) de una wallet. */
varios.get("/certificados/:wallet", async (req, res) => {
  res.json(await q(
    `SELECT c.token_id, c.hoja_onchain_id, c.creado_en, h.datos->'personal'->>'profesion' AS profesion
     FROM certificados c LEFT JOIN hojas_vida h ON h.onchain_id = c.hoja_onchain_id
     WHERE c.profesional = $1 ORDER BY c.token_id`, [String(req.params.wallet).toLowerCase()]));
});

/**
 * Verificador público de autenticidad: cualquiera (p. ej. un reclutador sin cuenta) comprueba
 * si un hash corresponde a una hoja de vida registrada, en qué versión y si sigue vigente.
 * La comparación final se hace contra la blockchain, no contra la base de datos.
 */
varios.get("/verificar/:hash", async (req, res) => {
  const hash = String(req.params.hash).toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(hash)) return res.status(400).json({ error: "Hash inválido (0x + 64 hex)" });
  const [v] = await q(
    `SELECT h.id, h.onchain_id, h.version AS version_vigente, h.estado, v.version, h.datos->'personal'->>'profesion' AS profesion,
            (SELECT COUNT(*) FROM avales a WHERE a.hoja_vida_id = h.id AND a.certificado AND a.version = h.version)::int AS avales
     FROM versiones_hoja_vida v JOIN hojas_vida h ON h.id = v.hoja_vida_id
     WHERE lower(v.hash) = $1 AND h.onchain_id IS NOT NULL ORDER BY v.version DESC LIMIT 1`, [hash]);
  const [ev] = await q("SELECT hash, creado_en, hoja_vida_id FROM evidencias WHERE lower(hash) = $1", [hash]);
  if (!v) return res.json({ encontrado: false, esEvidencia: !!ev, evidencia: ev ?? null });
  const onchain = await rpcPool().ejecutar(() => contratoLectura().obtenerHojaVida(BigInt(v.onchain_id))).catch(() => null);
  const hashCadena = onchain ? String(onchain.hashDocumento).toLowerCase() : null;
  res.json({
    encontrado: true, hojaOnchainId: v.onchain_id, version: v.version, versionVigente: v.version_vigente,
    vigente: hashCadena === hash, coincideBlockchain: hashCadena === hash, hashEnBlockchain: hashCadena,
    estado: onchain ? ESTADOS[Number(onchain.estado)] : v.estado, profesion: v.profesion, avalesVigentes: v.avales,
  });
});

/** Verifica un documento JSON completo: recalcula su SHA-256 canónico (sin enviarlo a la cadena). */
varios.post("/verificar/documento", async (req, res) => {
  res.json({ hash: hashDocumento(req.body?.datos ?? null) });
});

/** Contrataciones del usuario como empresa. */
varios.get("/contrataciones", requiereSesion, async (req, res) => {
  if (!req.usuario!.wallet) return res.json([]);
  res.json(await q(
    `SELECT h.id, h.onchain_id, h.estado, u.nombres, u.apellidos, h.datos->'personal'->>'profesion' AS profesion
     FROM hojas_vida h JOIN usuarios u ON u.id = h.usuario_id WHERE h.contratante = $1 ORDER BY h.id DESC`,
    [req.usuario!.wallet]));
});

/** RF16 */
varios.get("/notificaciones", requiereSesion, async (req, res) => {
  res.json(await q("SELECT * FROM notificaciones WHERE usuario_id = $1 ORDER BY id DESC LIMIT 100", [req.usuario!.id]));
});
varios.post("/notificaciones/leidas", requiereSesion, async (req, res) => {
  await q("UPDATE notificaciones SET leida = TRUE WHERE usuario_id = $1", [req.usuario!.id]);
  res.json({ ok: true });
});

/** Escenario 16: el frontend registra cada transacción enviada; el rastreador actualiza su estado. */
varios.post("/tx", requiereSesion, async (req, res) => {
  const b = z.object({
    hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/), tipo: z.string().max(60), hojaVidaId: z.number().int().optional(),
  }).parse(req.body);
  await q(
    `INSERT INTO transacciones (hash, usuario_id, tipo, hoja_vida_id) VALUES ($1,$2,$3,$4) ON CONFLICT (hash) DO NOTHING`,
    [b.hash.toLowerCase(), req.usuario!.id, b.tipo, b.hojaVidaId ?? null]);
  res.status(201).json({ ok: true });
});
varios.get("/tx", requiereSesion, async (req, res) => {
  res.json(await q("SELECT * FROM transacciones WHERE usuario_id = $1 ORDER BY creado_en DESC LIMIT 50", [req.usuario!.id]));
});
varios.get("/tx/:hash", requiereSesion, async (req, res) => {
  const [t] = await q("SELECT * FROM transacciones WHERE hash = $1 AND usuario_id = $2", [String(req.params.hash).toLowerCase(), req.usuario!.id]);
  if (!t) return res.status(404).json({ error: "No encontrada" });
  res.json(t);
});
