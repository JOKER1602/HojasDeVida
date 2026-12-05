/**
 * Proveedor SIMULADO de Ciudadanía Digital (AGETIC – Bolivia), fiel a developer.ciudadaniadigital.bo.
 *
 * Imita las tres piezas que usa la plataforma, con los mismos endpoints, parámetros y respuestas:
 *  - Mecanismo AUTENTICACIÓN (OpenID Connect): /.well-known/openid-configuration, /auth, /token
 *    (authorization_code y client_credentials; Basic o Post), /me con el claim `profile`, /certs,
 *    /session/end con id_token_hint; retorno con `iss` (RFC 9207).
 *  - Mecanismo APROBACIÓN DE DOCUMENTOS: POST /aprobador/api/solicitudes, pantalla del ciudadano,
 *    notificación al backend (Bearer) + redirección al frontend, POST /aprobador/api/documentos/verificar.
 *  - Servicio AVISOS: POST /avisos/ciudadanos/avisos con plantilla y accessToken.
 * Para pasar al proveedor oficial solo se cambian URLs y credenciales en backend/.env.
 */
import express from "express";
import crypto from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair, jwtVerify, type JWK } from "jose";
import { CIUDADANOS, PASSWORD_DEMO, type Ciudadano } from "./ciudadanos.js";

const PORT = Number(process.env.PORT ?? 4000);
const ISSUER = process.env.ISSUER ?? `http://localhost:${PORT}`;

// «Datos de la configuración» que el portal developer entrega al registrar cada mecanismo/servicio
const CLIENTES: Record<string, { secret: string; redirectUris: string[]; postLogout: string[] }> = {
  [process.env.CLIENT_ID ?? "hojas-de-vida"]: {
    secret: process.env.CLIENT_SECRET ?? "secreto-dev",
    redirectUris: (process.env.REDIRECT_URIS ?? "http://localhost:3000/api/auth/callback").split(","),
    postLogout: (process.env.POST_LOGOUT_URIS ?? "http://localhost:5173/,http://localhost:3000/").split(","),
  },
};
const APROBADOR = {
  token: process.env.APROBADOR_TOKEN ?? "token-aprobador-dev",
  urlNotificacion: process.env.APROBADOR_URL_NOTIFICACION ?? "http://localhost:3000/api/aprobacion/notificacion",
  tokenNotificacion: process.env.APROBADOR_TOKEN_NOTIFICACION ?? "token-notificacion-dev",
  urlRedireccion: process.env.APROBADOR_URL_REDIRECCION ?? "http://localhost:3000/api/aprobacion/retorno",
  /** Solo pruebas: "0" simula que la notificación al backend no llega (se usa la verificación de respaldo). */
  notificar: process.env.APROBADOR_NOTIFICAR !== "0",
};
const AVISOS = {
  token: process.env.AVISOS_TOKEN ?? "token-avisos-dev",
  plantilla: process.env.AVISOS_PLANTILLA ?? "6f1c2b3a-0000-4000-8000-000000000001",
  mensaje: "Aviso de Hojas de Vida {{1}} sobre {{2}} revisa la plataforma",
  urlBaseRedireccion: process.env.AVISOS_URL_BASE ?? "http://localhost:5173",
  accion: "Ver en la plataforma",
};

const SCOPES = ["openid", "profile", "fecha_nacimiento", "email", "celular", "offline_access", "documento_identidad", "nombre"];

interface CodigoAuth {
  sub: string;
  clientId: string;
  redirectUri: string;
  scope: string[];
  nonce?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  expira: number;
}
const codigos = new Map<string, CodigoAuth>();

const { publicKey, privateKey } = await generateKeyPair("RS256");
const kid = crypto.randomUUID();
const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };

/** El oficial entrega la fecha como DD/MM/YYYY. */
const fechaDmy = (iso: string) => iso.split("-").reverse().join("/");

/** Claims de /me según scopes: `profile` agrupa documento y nombre (los scopes sueltos están deprecados). */
function claimsPorScope(ci: Ciudadano, scope: string[]) {
  const out: Record<string, unknown> = {};
  if (scope.includes("profile")) out.profile = { documento_identidad: ci.documento_identidad, nombre: ci.nombre };
  if (scope.includes("documento_identidad")) out.documento_identidad = ci.documento_identidad;
  if (scope.includes("nombre")) out.nombre = ci.nombre;
  if (scope.includes("fecha_nacimiento")) out.fecha_nacimiento = fechaDmy(ci.fecha_nacimiento);
  if (scope.includes("email")) out.email = ci.email;
  if (scope.includes("celular")) out.celular = ci.celular;
  return out;
}

const b64url = (b: Buffer) => b.toString("base64url");
const escapar = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

app.get("/.well-known/openid-configuration", (_req, res) => {
  res.json({
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/auth`,
    token_endpoint: `${ISSUER}/token`,
    userinfo_endpoint: `${ISSUER}/me`,
    jwks_uri: `${ISSUER}/certs`,
    end_session_endpoint: `${ISSUER}/session/end`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    scopes_supported: SCOPES,
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    code_challenge_methods_supported: ["plain", "S256"],
    authorization_response_iss_parameter_supported: true,
    claims_supported: ["sub", "profile", "fecha_nacimiento", "email", "celular", "documento_identidad", "numero_documento",
      "tipo_documento", "nombre", "nombres", "primer_apellido", "segundo_apellido", "auth_time", "iss"],
  });
});

app.get(["/certs", "/jwks"], (_req, res) => res.json({ keys: [jwk] }));

function validarSolicitud(q: Record<string, unknown>) {
  const clientId = String(q.client_id ?? "");
  const redirectUri = String(q.redirect_uri ?? "");
  const cliente = CLIENTES[clientId];
  if (!cliente) return "client_id desconocido";
  if (!cliente.redirectUris.includes(redirectUri)) return "redirect_uri no registrado";
  if (q.response_type !== "code") return "response_type debe ser 'code'";
  if (!String(q.scope ?? "").split(" ").includes("openid")) return "scope debe incluir 'openid'";
  if (!q.state || !q.nonce) return "state y nonce son requeridos";
  // PKCE: obligatorio solo para apps móviles; si se envía, el método debe ser válido
  if (q.code_challenge && !["S256", "plain"].includes(String(q.code_challenge_method ?? "plain"))) return "code_challenge_method inválido";
  return null;
}

app.get("/auth", (req, res) => {
  const error = validarSolicitud(req.query);
  if (error) return res.status(400).send(`<h3>Solicitud inválida</h3><p>${escapar(error)}</p>`);
  const ocultos = ["client_id", "redirect_uri", "response_type", "scope", "state", "nonce", "code_challenge", "code_challenge_method", "prompt"]
    .map((k) => `<input type="hidden" name="${k}" value="${escapar(String(req.query[k] ?? ""))}">`).join("");
  const filas = CIUDADANOS.map((ci) =>
    `<tr><td>${escapar(ci.rol_demo)}</td><td>${escapar(ci.nombre.nombres)} ${escapar(ci.nombre.primer_apellido)}</td>` +
    `<td><button type="button" class="ci" onclick="document.getElementById('ci').value='${ci.documento_identidad.numero_documento}';document.getElementById('pw').value='${PASSWORD_DEMO}'">${ci.documento_identidad.numero_documento}</button></td></tr>`
  ).join("");
  const scopes = String(req.query.scope).split(" ").filter((s) => s !== "openid").map(escapar).join(", ");
  res.send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Ciudadanía Digital (simulado)</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 body{font-family:system-ui,sans-serif;background:#f3f5f9;margin:0;color:#1b2430}
 header{background:#0b3d91;color:#fff;padding:14px 24px;font-weight:600}
 header small{display:block;font-weight:400;opacity:.8}
 main{max-width:760px;margin:24px auto;display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:0 16px}
 section{background:#fff;border-radius:10px;padding:20px;box-shadow:0 1px 3px #0002}
 label{display:block;font-size:14px;margin-top:12px}
 input{width:100%;padding:9px;margin-top:4px;border:1px solid #c7ccd6;border-radius:6px;box-sizing:border-box}
 button[type=submit]{margin-top:16px;width:100%;padding:10px;background:#0b3d91;color:#fff;border:0;border-radius:6px;font-size:15px;cursor:pointer}
 table{width:100%;font-size:13px;border-collapse:collapse} td{padding:4px;border-bottom:1px solid #eee}
 .ci{font-family:monospace;background:#eef2fb;border:1px solid #c9d4ef;border-radius:4px;cursor:pointer}
 .aviso{font-size:12px;background:#fff7e0;border:1px solid #f0d88a;padding:8px;border-radius:6px;margin-top:12px}
 @media(max-width:700px){main{grid-template-columns:1fr}}
</style></head><body>
<header>Ciudadanía Digital <small>Proveedor de identidad SIMULADO — solo para fines académicos</small></header>
<main>
 <section>
  <h3>Iniciar sesión</h3>
  <form method="post" action="/auth/login">${ocultos}
   <label>Número de documento (CI)<input id="ci" name="ci" required autocomplete="off"></label>
   <label>Contraseña<input id="pw" name="password" type="password" required></label>
   <div class="aviso">La aplicación <b>${escapar(String(req.query.client_id))}</b> solicita acceso a: ${scopes}</div>
   <button type="submit">Autorizar e ingresar</button>
  </form>
 </section>
 <section>
  <h3>Ciudadanos de prueba</h3>
  <p style="font-size:13px">Haz clic en un CI para rellenar el formulario (contraseña: ${PASSWORD_DEMO}).</p>
  <table>${filas}</table>
 </section>
</main></body></html>`);
});

app.post("/auth/login", (req, res) => {
  const error = validarSolicitud(req.body);
  if (error) return res.status(400).send(escapar(error));
  const ci = CIUDADANOS.find((c) => c.documento_identidad.numero_documento === String(req.body.ci).trim());
  if (!ci || req.body.password !== PASSWORD_DEMO) {
    return res.status(401).send(`<p>Credenciales inválidas.</p><p><a href="javascript:history.back()">Volver</a></p>`);
  }
  const code = b64url(crypto.randomBytes(32));
  codigos.set(code, {
    sub: ci.sub,
    clientId: req.body.client_id,
    redirectUri: req.body.redirect_uri,
    scope: String(req.body.scope).split(" "),
    nonce: req.body.nonce || undefined,
    codeChallenge: req.body.code_challenge || undefined,
    codeChallengeMethod: req.body.code_challenge_method || "plain",
    expira: Date.now() + 60_000,
  });
  // Retorno oficial: code, state, nonce e iss
  const url = new URL(req.body.redirect_uri);
  url.searchParams.set("code", code);
  url.searchParams.set("state", req.body.state);
  url.searchParams.set("nonce", req.body.nonce);
  url.searchParams.set("iss", ISSUER);
  res.redirect(302, url.toString());
});

// Autenticación del cliente: Basic (secret con urlEncode) o Post (client_id + client_secret en el cuerpo)
function clienteAutenticado(req: express.Request) {
  let clientId = req.body?.client_id as string | undefined;
  let secret = req.body?.client_secret as string | undefined;
  const basic = req.headers.authorization?.match(/^Basic (.+)$/);
  if (basic) [clientId, secret] = Buffer.from(basic[1], "base64").toString().split(":").map(decodeURIComponent);
  const cliente = clientId ? CLIENTES[clientId] : undefined;
  return cliente && cliente.secret === secret ? clientId! : null;
}

const firmarAccess = (sub: string, clientId: string, scope: string, segundos: number, aud = `${ISSUER}/me`) => {
  const ahora = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: "RS256", kid }).setIssuer(ISSUER).setAudience(aud).setSubject(sub)
    .setIssuedAt(ahora).setExpirationTime(ahora + segundos).sign(privateKey);
};

app.post("/token", async (req, res) => {
  const clientId = clienteAutenticado(req);
  if (!clientId) return res.status(401).json({ error: "error", message: "client authentication failed" });

  // Autenticación b2b (Client Credentials): token de la APLICACIÓN, sin usuario (para Avisos / QR seguro)
  if (req.body.grant_type === "client_credentials") {
    const accessToken = await firmarAccess(`app:${clientId}`, clientId, "avisos", 600, `${ISSUER}/b2b`);
    return res.json({ access_token: accessToken, expires_in: 600, token_type: "Bearer" });
  }
  if (req.body.grant_type !== "authorization_code") return res.status(400).json({ error: "unsupported_grant_type" });

  const datos = codigos.get(req.body.code);
  codigos.delete(req.body.code); // un código solo se usa una vez
  if (!datos || datos.expira < Date.now() || datos.clientId !== clientId || datos.redirectUri !== req.body.redirect_uri) {
    return res.status(400).json({ error: "invalid_grant" });
  }
  if (datos.codeChallenge) {
    const v = String(req.body.code_verifier ?? "");
    const challenge = datos.codeChallengeMethod === "S256" ? b64url(crypto.createHash("sha256").update(v).digest()) : v;
    if (challenge !== datos.codeChallenge) return res.status(400).json({ error: "invalid_grant", error_description: "PKCE inválido" });
  }

  const ci = CIUDADANOS.find((c) => c.sub === datos.sub)!;
  const ahora = Math.floor(Date.now() / 1000);
  // El id_token oficial lleva datos de la autenticación; los datos personales se leen de /me
  const idToken = await new SignJWT({ nonce: datos.nonce, auth_time: ahora, amr: ["pwd"] })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(ISSUER).setAudience(clientId).setSubject(ci.sub)
    .setIssuedAt(ahora).setExpirationTime(ahora + 3600).sign(privateKey);
  const accessToken = await firmarAccess(ci.sub, clientId, datos.scope.join(" "), 3600);
  res.json({ access_token: accessToken, id_token: idToken, token_type: "Bearer", expires_in: 3600, scope: datos.scope.join(" ") });
});

/** Valida un access_token de usuario emitido por /token (lo usan /me y el aprobador). */
async function ciudadanoDelToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, publicKey, { issuer: ISSUER, audience: `${ISSUER}/me` });
    const ci = CIUDADANOS.find((c) => c.sub === payload.sub);
    return ci ? { ci, scope: String(payload.scope).split(" "), clientId: String(payload.client_id) } : null;
  } catch { return null; }
}

/** Valida un access_token b2b (client_credentials) o de usuario. */
async function tokenValido(token: string) {
  for (const aud of [`${ISSUER}/b2b`, `${ISSUER}/me`]) {
    const ok = await jwtVerify(token, publicKey, { issuer: ISSUER, audience: aud }).then(() => true, () => false);
    if (ok) return true;
  }
  return false;
}

app.get("/me", async (req, res) => {
  const t = await ciudadanoDelToken(req.headers.authorization?.replace(/^Bearer /, "") ?? "");
  if (!t) return res.status(401).json({ error: "invalid_token" });
  res.json({ sub: t.ci.sub, ...claimsPorScope(t.ci, t.scope) });
});

app.get("/session/end", async (req, res) => {
  // Oficial: id_token_hint y post_logout_redirect_uri son requeridos
  const hint = await jwtVerify(String(req.query.id_token_hint ?? ""), publicKey, { issuer: ISSUER }).catch(() => null);
  if (!hint) return res.status(400).send("<p>id_token_hint inválido</p>");
  const destino = String(req.query.post_logout_redirect_uri ?? "");
  const permitido = Object.values(CLIENTES).some((c) => c.postLogout.includes(destino));
  if (destino && permitido) return res.redirect(302, destino);
  res.send("<p>Sesión de Ciudadanía Digital cerrada.</p>");
});


const pagina = (titulo: string, cuerpo: string) => `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>${titulo} — Ciudadanía Digital (simulado)</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;background:#f3f5f9;margin:0;color:#1b2430}
header{background:#0b3d91;color:#fff;padding:14px 24px;font-weight:600}header small{display:block;font-weight:400;opacity:.8}
main{max-width:680px;margin:24px auto;padding:0 16px}section{background:#fff;border-radius:10px;padding:20px;box-shadow:0 1px 3px #0002;margin-bottom:16px}
label{display:block;font-size:14px;margin-top:12px}input{width:100%;padding:9px;margin-top:4px;border:1px solid #c7ccd6;border-radius:6px;box-sizing:border-box}
button{margin-top:16px;padding:10px 16px;background:#0b3d91;color:#fff;border:0;border-radius:6px;font-size:15px;cursor:pointer}
button.no{background:#8a1c1c}code{word-break:break-all;background:#eef2fb;padding:2px 4px;border-radius:4px;font-size:12px}
pre{background:#f6f8fc;border:1px solid #dde3ef;border-radius:6px;padding:10px;font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:280px;overflow:auto}
.msg{border-left:4px solid #0b3d91;padding:8px 12px;margin:10px 0;background:#f8faff}.msg small{color:#667}</style></head>
<body><header>Ciudadanía Digital <small>${titulo} — proveedor SIMULADO, solo fines académicos</small></header><main>${cuerpo}</main></body></html>`;

function ciudadanoPorCredenciales(ci: unknown, password: unknown) {
  const c = CIUDADANOS.find((x) => x.documento_identidad.numero_documento === String(ci ?? "").trim());
  return c && password === PASSWORD_DEMO ? c : null;
}

const bearer = (req: express.Request) => req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
const errorOficial = (res: express.Response, codigo: number, mensaje: string) =>
  res.status(codigo).json({ finalizado: false, codigo, timestamp: Math.floor(Date.now() / 1000), mensaje });
const sha256 = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const fechaHora = (d = new Date()) => {
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

// ═════════════ Mecanismo APROBACIÓN DE DOCUMENTOS (Aprobador) ═════════════
interface Solicitud {
  id: string; idTramite: string; sub: string; tipoDocumento: "PDF" | "JSON"; hash: string; descripcion: string;
  documento: string; fecha: Date; estado: "pendiente" | "aceptada" | "rechazada";
}
interface Registro { // «Registro de Orden Cronológico e Integridad de Datos»
  descripcion: string; hashDatos: string; fechaSolicitud: string; nroDocumento: string; nombres: string;
  primerApellido: string; segundoApellido: string; codigoOperacion: string; uuidBlockchain: string; timestamp: string; transactionId: string;
}
const solicitudes = new Map<string, Solicitud>();
const tramites = new Set<string>();
const registros: Registro[] = [];

/** POST <url-aprobador>/api/solicitudes — Aprobación individual. */
app.post("/aprobador/api/solicitudes", async (req, res) => {
  if (bearer(req) !== APROBADOR.token) return errorOficial(res, 401, "Token de aprobador inválido");
  const { tipoDocumento, hashDocumento, descripcion, idTramite, accessToken, documento } = req.body ?? {};
  const t = await ciudadanoDelToken(String(accessToken ?? ""));
  if (!t) return errorOficial(res, 412, "Token inválido, ingrese con su cuenta de Ciudadanía Digital");
  if (!["PDF", "JSON"].includes(tipoDocumento)) return errorOficial(res, 400, "tipoDocumento debe ser PDF o JSON");
  if (!/^[0-9a-f-]{36}$/i.test(String(idTramite ?? "")) || tramites.has(idTramite)) return errorOficial(res, 400, "idTramite inválido o repetido");
  const bytes = Buffer.from(String(documento ?? ""), "base64");
  if (!bytes.length || sha256(bytes) !== String(hashDocumento ?? "").toLowerCase()) return errorOficial(res, 412, "El hashDocumento no corresponde al documento");
  if (tipoDocumento === "JSON") { try { JSON.parse(bytes.toString("utf8")); } catch { return errorOficial(res, 400, "Documento JSON inválido"); } }
  const s: Solicitud = {
    id: crypto.randomUUID(), idTramite, sub: t.ci.sub, tipoDocumento, hash: sha256(bytes),
    descripcion: String(descripcion ?? "").slice(0, 300), documento: bytes.toString("base64"), fecha: new Date(), estado: "pendiente",
  };
  solicitudes.set(s.id, s);
  tramites.add(idTramite);
  res.json({ finalizado: true, mensaje: "Registro creado con éxito.", datos: { link: `${ISSUER}/aprobador/solicitudes/${s.id}` } });
});

/** Pantalla donde el ciudadano revisa el documento y lo aprueba (re-autenticación como segundo factor). */
app.get("/aprobador/solicitudes/:id", (req, res) => {
  const s = solicitudes.get(req.params.id);
  if (!s) return res.status(404).send(pagina("Aprobación de documentos", "<section>Solicitud no encontrada</section>"));
  if (s.estado !== "pendiente") return res.send(pagina("Aprobación de documentos", `<section>Esta solicitud ya fue ${s.estado}.</section>`));
  const contenido = s.tipoDocumento === "JSON"
    ? `<pre>${escapar(JSON.stringify(JSON.parse(Buffer.from(s.documento, "base64").toString("utf8")), null, 2))}</pre>`
    : "<p>(documento PDF)</p>";
  res.send(pagina("Aprobación de documentos", `<section>
   <h3>Solicitud de aprobación</h3>
   <p><b>${escapar(s.descripcion)}</b></p>
   ${contenido}
   <p>SHA-256 del documento: <code>${s.hash}</code></p>
   <p style="font-size:13px">Al aprobar, usted da su consentimiento sobre el contenido con su identidad digital. La aprobación se
   registra en el Registro de Orden Cronológico e Integridad de Datos.</p>
   <form method="post">
    <label>Número de documento (CI)<input name="ci" required autocomplete="off"></label>
    <label>Contraseña<input name="password" type="password" required></label>
    <button name="decision" value="aprobar">Aprobar documento</button>
    <button name="decision" value="rechazar" class="no">Rechazar</button>
   </form></section>`));
});

app.post("/aprobador/solicitudes/:id", async (req, res) => {
  const s = solicitudes.get(req.params.id);
  if (!s || s.estado !== "pendiente") return res.status(404).send(pagina("Aprobación de documentos", "<section>Solicitud no disponible</section>"));
  const ci = ciudadanoPorCredenciales(req.body.ci, req.body.password);
  if (!ci) return res.status(401).send(pagina("Error", `<section>Credenciales inválidas. <a href="javascript:history.back()">Volver</a></section>`));
  if (ci.sub !== s.sub) return res.status(403).send(pagina("Error", "<section>Esta solicitud pertenece a otro ciudadano.</section>"));
  const aceptado = req.body.decision === "aprobar";
  s.estado = aceptado ? "aceptada" : "rechazada";
  const codigoOperacion = aceptado ? crypto.randomUUID() : "";
  const transactionId = aceptado ? sha256(crypto.randomBytes(32)) : "";
  if (aceptado) {
    registros.push({
      descripcion: s.descripcion, hashDatos: s.hash, fechaSolicitud: fechaHora(s.fecha),
      nroDocumento: ci.documento_identidad.numero_documento, nombres: ci.nombre.nombres.toUpperCase(),
      primerApellido: ci.nombre.primer_apellido.toUpperCase(), segundoApellido: ci.nombre.segundo_apellido.toUpperCase(),
      codigoOperacion: transactionId, uuidBlockchain: codigoOperacion, timestamp: new Date().toISOString(), transactionId,
    });
  }
  const mensaje = aceptado ? "Completado" : "Rechazado por el ciudadano";
  // 1) Notificación al backend del sistema cliente (Bearer = token de notificación registrado)
  if (APROBADOR.notificar) {
    await fetch(APROBADOR.urlNotificacion, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${APROBADOR.tokenNotificacion}` },
      body: JSON.stringify({
        aceptado, introducido: aceptado, requestUuid: s.idTramite, codigoOperacion, mensaje,
        transaction_id: transactionId, fechaHoraSolicitud: fechaHora(s.fecha), hashDatos: s.hash,
        ci: ci.documento_identidad.numero_documento,
      }),
      signal: AbortSignal.timeout(5000),
    }).catch((e) => console.warn("[aprobador] notificación fallida:", e.message));
  }
  // 2) Redirección al frontend del sistema cliente
  const url = new URL(APROBADOR.urlRedireccion);
  url.search = new URLSearchParams({
    estado: String(aceptado), finalizado: String(aceptado), mensaje, uuidBlockchain: codigoOperacion,
    linkVerificacion: `${ISSUER}/aprobador/home/verificacion-documentos`,
    linkVerificacionUnico: `${ISSUER}/aprobador/home/verificacion/${transactionId}`,
    transactionCode: transactionId, requestUuid: s.idTramite,
  }).toString();
  res.redirect(302, url.toString());
});

/** POST <url-aprobador>/api/documentos/verificar — ¿este archivo tiene aprobaciones? */
app.post("/aprobador/api/documentos/verificar", (req, res) => {
  if (bearer(req) !== APROBADOR.token) return errorOficial(res, 401, "Token de aprobador inválido");
  const bytes = Buffer.from(String(req.body?.archivo ?? ""), "base64");
  if (!bytes.length) return errorOficial(res, 400, "archivo requerido");
  const h = sha256(bytes);
  const encontrados = registros.filter((r) => r.hashDatos === h).map(({ transactionId: _t, ...r }) => r);
  res.json({ verificacionExitosa: encontrados.length > 0, registros: encontrados });
});

app.get("/aprobador/home/verificacion/:tx", (req, res) => {
  const r = registros.find((x) => x.transactionId === req.params.tx);
  res.send(pagina("Verificación de documentos", r
    ? `<section><h3>Documento aprobado ✔</h3><p>${escapar(r.descripcion)}</p><p>Aprobado por ${escapar(r.nombres)} ${escapar(r.primerApellido)}
       (CI ${escapar(r.nroDocumento.replace(/.(?=.{3})/g, "•"))}) el ${escapar(r.timestamp)}</p><p>SHA-256: <code>${r.hashDatos}</code></p></section>`
    : "<section>No existe una aprobación con ese código.</section>"));
});

// ═════════════ Servicio AVISOS (push / correo, sin validez legal) ═════════════
interface Aviso { id: string; sub: string; mensaje: string; enlace: string | null; fecha: string; cliente: string }
const avisos: Aviso[] = [];

/** POST <URL_BASE_AVISOS>/ciudadanos/avisos */
app.post("/avisos/ciudadanos/avisos", async (req, res) => {
  if (bearer(req) !== AVISOS.token) return errorOficial(res, 412, "Verifique que se cumpla con todas las condiciones requeridas para consumir este recurso");
  const { codigoPlantilla, accessToken, envios } = req.body ?? {};
  if (!(await tokenValido(String(accessToken ?? "")))) return errorOficial(res, 412, "accessToken inválido");
  if (codigoPlantilla !== AVISOS.plantilla) return errorOficial(res, 404, "Plantilla no encontrada");
  if (!Array.isArray(envios) || envios.length < 1 || envios.length > 100) return errorOficial(res, 400, "envios debe tener entre 1 y 100 elementos");
  const enviados: string[] = [];
  const observados: { uuidCiudadano: string; detalle: string }[] = [];
  for (const e of envios) {
    const ci = CIUDADANOS.find((c) => c.sub === e?.uuidCiudadano);
    if (!ci) { observados.push({ uuidCiudadano: String(e?.uuidCiudadano), detalle: "El usuario no es un ciudadano activo." }); continue; }
    const params: string[] = Array.isArray(e.parametros) ? e.parametros.map(String) : [];
    const mensaje = AVISOS.mensaje.replace(/\{\{(\d+)\}\}/g, (_m, i) => params[Number(i) - 1] ?? "");
    const enlace = e.parametroRedireccion ? `${AVISOS.urlBaseRedireccion}/${String(e.parametroRedireccion).replace(/^\//, "")}` : null;
    avisos.push({ id: crypto.randomUUID(), sub: ci.sub, mensaje: mensaje.slice(0, 1000), enlace, fecha: new Date().toISOString(), cliente: "hojas-de-vida" });
    enviados.push(ci.sub);
  }
  res.json({ finalizado: true, mensaje: "Proceso concluido satisfactoriamente.", datos: { enviados, observados } });
});

// Bandeja de avisos del ciudadano (en el oficial se ven en el portal y la app de Ciudadanía Digital)
app.get("/buzon", (_req, res) => {
  res.send(pagina("Mis avisos", `<section><h3>Mis avisos</h3>
   <form method="post" action="/buzon"><label>CI<input name="ci" required></label>
   <label>Contraseña<input name="password" type="password" required></label><button>Ver mis avisos</button></form></section>`));
});

app.post("/buzon", (req, res) => {
  const ci = ciudadanoPorCredenciales(req.body.ci, req.body.password);
  if (!ci) return res.status(401).send(pagina("Mis avisos", "<section>Credenciales inválidas</section>"));
  const mios = avisos.filter((m) => m.sub === ci.sub).reverse();
  res.send(pagina("Mis avisos", `<section><h3>Avisos de ${escapar(ci.nombre.nombres)} (${mios.length})</h3>${
    mios.map((m) => `<div class="msg">${escapar(m.mensaje)}${m.enlace ? `<br><a href="${escapar(m.enlace)}" target="_blank" rel="noreferrer">${AVISOS.accion}</a>` : ""}<br><small>${escapar(m.cliente)} · ${m.fecha}</small></div>`).join("") || "<p>Sin avisos.</p>"
  }</section>`));
});

app.get("/", (_req, res) => res.redirect("/.well-known/openid-configuration"));

app.listen(PORT, () => console.log(`Ciudadanía Digital SIMULADA en ${ISSUER} (OIDC, aprobador y avisos)`));
