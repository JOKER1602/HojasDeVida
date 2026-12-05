import { config } from "../config.js";
import { q, transaccion } from "../db/index.js";
import { tokenAplicacion } from "./oidc.js";

/**
 * RF16: notificación interna. Cada fila es además un mensaje del OUTBOX: el worker `entregarAvisos`
 * la envía como AVISO de Ciudadanía Digital (servicio «Avisos»: push o correo en el portal y la app del
 * ciudadano, sin validez legal). Las «Notificaciones electrónicas» con validez legal exigen una entidad
 * pública, un PDF firmado o aprobado y cifrado AES/RSA, y no corresponden a esta plataforma.
 */
export async function notificar(usuarioId: number, tipo: string, mensaje: string, hojaVidaId?: number | null) {
  await q("INSERT INTO notificaciones (usuario_id, tipo, mensaje, hoja_vida_id) VALUES ($1,$2,$3,$4)",
    [usuarioId, tipo, mensaje, hojaVidaId ?? null]);
}

const ASUNTOS: Record<string, string> = {
  invitacion: "Invitación para avalar una hoja de vida",
  aval: "Nuevo aval recibido",
  certificada: "Hoja de vida certificada",
  contratacion: "Contratación registrada",
  evaluacion: "Resultado de evaluación",
  impugnacion: "Evaluación impugnada",
  voto: "Voto del panel arbitral",
  resolucion: "Controversia resuelta",
  liberacion: "Fondos disponibles para retiro",
  penalizacion: "Penalización ejecutada",
  certificado: "Certificado de competencias emitido",
  reemplazo: "Cambio de garante",
  actualizacion: "Hoja de vida modificada",
};

const MAX_INTENTOS = 6;

/**
 * Worker del outbox: toma notificaciones pendientes (SKIP LOCKED → seguro con varias réplicas) y las
 * envía con el protocolo oficial de Avisos:
 *   POST <URL_BASE_AVISOS>/ciudadanos/avisos   (Authorization: Bearer <token de la plantilla>)
 *   { codigoPlantilla, accessToken (client_credentials), envios: [{ uuidCiudadano: sub, parametros, parametroRedireccion }] }
 * Plantilla registrada en el portal:  «{{1}}: {{2}}»  con URL base de redirección = URL del frontend.
 */
export async function entregarAvisos(lote = 20) {
  await transaccion(async (c) => {
    const { rows } = await c.query(
      `SELECT n.id, n.tipo, n.mensaje, n.hoja_vida_id, u.sub FROM notificaciones n JOIN usuarios u ON u.id = n.usuario_id
       WHERE n.buzon_estado = 'pendiente' ORDER BY n.id LIMIT $1 FOR UPDATE OF n SKIP LOCKED`, [lote]);
    if (!rows.length) return;
    const accessToken = await tokenAplicacion(); // si falla, la transacción se revierte y se reintenta luego
    for (const n of rows) {
      let permanente = false;
      try {
        const r = await fetch(`${config.avisos.url}/ciudadanos/avisos`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.avisos.token}` },
          body: JSON.stringify({
            codigoPlantilla: config.avisos.plantilla,
            accessToken,
            envios: [{
              uuidCiudadano: n.sub,
              parametros: [ASUNTOS[n.tipo] ?? "Notificación", String(n.mensaje).slice(0, 500)],
              parametroRedireccion: n.hoja_vida_id ? `hojas/${n.hoja_vida_id}` : "perfil",
            }],
          }),
          signal: AbortSignal.timeout(8000),
        });
        const resp = (await r.json().catch(() => ({}))) as {
          finalizado?: boolean; mensaje?: string; datos?: { enviados?: string[]; observados?: { uuidCiudadano: string; detalle: string }[] };
        };
        if (!r.ok || !resp.finalizado) throw new Error(`HTTP ${r.status} ${resp.mensaje ?? ""}`);
        const obs = resp.datos?.observados?.find((o) => o.uuidCiudadano === n.sub);
        if (obs) { permanente = true; throw new Error(obs.detalle); } // p. ej. «El usuario no es un ciudadano activo.»
        if (!resp.datos?.enviados?.includes(n.sub)) throw new Error("Aviso no confirmado");
        await c.query("UPDATE notificaciones SET buzon_estado = 'entregada', buzon_id = $2 WHERE id = $1", [n.id, `aviso:${config.avisos.plantilla}`]);
      } catch {
        await c.query(
          `UPDATE notificaciones SET buzon_intentos = buzon_intentos + 1,
             buzon_estado = CASE WHEN $3 OR buzon_intentos + 1 >= $2 THEN 'fallida' ELSE 'pendiente' END
           WHERE id = $1`, [n.id, MAX_INTENTOS, permanente]);
      }
    }
  });
}
