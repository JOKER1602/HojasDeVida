/**
 * Proveedor de identidad SIMULADO de Ciudadanía Digital (AGETIC – Bolivia).
 *
 * Implementa OpenID Connect (Authorization Code + PKCE S256) con la misma forma de endpoints
 * y de claims que el proveedor oficial (/auth, /token, /me, /jwks, /session/end,
 * /.well-known/openid-configuration; scopes nombre, documento_identidad, email, celular,
 * fecha_nacimiento). Sirve para desarrollar sin credenciales oficiales: para pasar a producción
 * basta cambiar OIDC_ISSUER, CLIENT_ID, CLIENT_SECRET y REDIRECT_URI en el backend.
 */
import express from "express";
import crypto from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair, jwtVerify, type JWK } from "jose";
import { CIUDADANOS, PASSWORD_DEMO, type Ciudadano } from "./ciudadanos.js";

const PORT = Number(process.env.PORT ?? 4000);
const ISSUER = process.env.ISSUER ?? `http://localhost:${PORT}`;

const CLIENTES: Record<string, { secret: string; redirectUris: string[]; postLogout: string[]; aprobacionUris: string[] }> = {
  [process.env.CLIENT_ID ?? "hojas-de-vida"]: {
    secret: process.env.CLIENT_SECRET ?? "secreto-dev",
    redirectUris: (process.env.REDIRECT_URIS ?? "http://localhost:3000/api/auth/callback").split(","),
    aprobacionUris: (process.env.APROBACION_URIS ?? "http://localhost:3000/api/aprobacion/callback").split(","),
    postLogout: (process.env.POST_LOGOUT_URIS ?? "http://localhost:5173/,http://localhost:3000/").split(","),
  },
};

const SCOPES = ["openid", "profile", "nombre", "documento_identidad", "email", "celular", "fecha_nacimiento", "offline_access"];

interface CodigoAuth {
  sub: string;
  clientId: string;
  redirectUri: string;
  scope: string[];
  nonce?: string;
  codeChallenge: string;
  expira: number;
}
const codigos = new Map<string, CodigoAuth>();

const { publicKey, privateKey } = await generateKeyPair("RS256");
const kid = crypto.randomUUID();
const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };

function claimsPorScope(ci: Ciudadano, scope: string[]) {
  const out: Record<string, unknown> = {};
  if (scope.includes("documento_identidad")) out.documento_identidad = ci.documento_identidad;
  if (scope.includes("nombre") || scope.includes("profile")) out.nombre = ci.nombre;
  if (scope.includes("fecha_nacimiento")) out.fecha_nacimiento = ci.fecha_nacimiento;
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
    jwks_uri: `${ISSUER}/jwks`,
    end_session_endpoint: `${ISSUER}/session/end`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    scopes_supported: SCOPES,
    token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    claims_supported: ["sub", "documento_identidad", "nombre", "fecha_nacimiento", "email", "celular"],
  });
});

app.get("/jwks", (_req, res) => res.json({ keys: [jwk] }));

function validarSolicitud(q: Record<string, unknown>) {
  const clientId = String(q.client_id ?? "");
  const redirectUri = String(q.redirect_uri ?? "");
  const cliente = CLIENTES[clientId];
  if (!cliente) return "client_id desconocido";
  if (!cliente.redirectUris.includes(redirectUri)) return "redirect_uri no registrado";
  if (q.response_type !== "code") return "response_type debe ser 'code'";
  if (!String(q.scope ?? "").split(" ").includes("openid")) return "scope debe incluir 'openid'";
  if (!q.code_challenge || q.code_challenge_method !== "S256") return "PKCE S256 obligatorio";
  return null;
}

app.get("/auth", (req, res) => {
  const error = validarSolicitud(req.query);
  if (error) return res.status(400).send(`<h3>Solicitud inválida</h3><p>${escapar(error)}</p>`);
  const ocultos = ["client_id", "redirect_uri", "response_type", "scope", "state", "nonce", "code_challenge", "code_challenge_method"]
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
    codeChallenge: req.body.code_challenge,
    expira: Date.now() + 60_000,
  });
  const url = new URL(req.body.redirect_uri);
  url.searchParams.set("code", code);
  if (req.body.state) url.searchParams.set("state", req.body.state);
  res.redirect(302, url.toString());
});

app.post("/token", async (req, res) => {
  let clientId = req.body.client_id as string | undefined;
  let secret = req.body.client_secret as string | undefined;
  const basic = req.headers.authorization?.match(/^Basic (.+)$/);
  if (basic) [clientId, secret] = Buffer.from(basic[1], "base64").toString().split(":").map(decodeURIComponent);
  const cliente = clientId ? CLIENTES[clientId] : undefined;
  if (!cliente || cliente.secret !== secret) return res.status(401).json({ error: "invalid_client" });
  if (req.body.grant_type !== "authorization_code") return res.status(400).json({ error: "unsupported_grant_type" });

  const datos = codigos.get(req.body.code);
  codigos.delete(req.body.code); // un código solo se usa una vez
  if (!datos || datos.expira < Date.now() || datos.clientId !== clientId || datos.redirectUri !== req.body.redirect_uri) {
    return res.status(400).json({ error: "invalid_grant" });
  }
  const challenge = b64url(crypto.createHash("sha256").update(String(req.body.code_verifier ?? "")).digest());
  if (challenge !== datos.codeChallenge) return res.status(400).json({ error: "invalid_grant", error_description: "PKCE inválido" });

  const ci = CIUDADANOS.find((c) => c.sub === datos.sub)!;
  const claims = claimsPorScope(ci, datos.scope);
  const ahora = Math.floor(Date.now() / 1000);
  const idToken = await new SignJWT({ ...claims, nonce: datos.nonce, auth_time: ahora })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(ISSUER).setAudience(clientId!).setSubject(ci.sub)
    .setIssuedAt(ahora).setExpirationTime(ahora + 3600).sign(privateKey);
  const accessToken = await new SignJWT({ scope: datos.scope.join(" "), client_id: clientId })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(ISSUER).setAudience(`${ISSUER}/me`).setSubject(ci.sub)
    .setIssuedAt(ahora).setExpirationTime(ahora + 3600).sign(privateKey);
  res.json({ access_token: accessToken, id_token: idToken, token_type: "Bearer", expires_in: 3600, scope: datos.scope.join(" ") });
});

app.get("/me", async (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  if (!token) return res.status(401).json({ error: "invalid_token" });
  try {
    const { payload } = await jwtVerify(token, publicKey, { issuer: ISSUER, audience: `${ISSUER}/me` });
    const ci = CIUDADANOS.find((c) => c.sub === payload.sub);
    if (!ci) return res.status(401).json({ error: "invalid_token" });
    res.json({ sub: ci.sub, ...claimsPorScope(ci, String(payload.scope).split(" ")) });
  } catch {
    res.status(401).json({ error: "invalid_token" });
  }
});

app.get("/session/end", (req, res) => {
  const destino = String(req.query.post_logout_redirect_uri ?? "");
  const permitido = Object.values(CLIENTES).some((c) => c.postLogout.includes(destino));
  if (destino && permitido) return res.redirect(302, destino);
  res.send("<p>Sesión de Ciudadanía Digital cerrada.</p>");
});

// ───────────── Autenticación de cliente (Basic o client_secret_post) ─────────────
function clienteAutenticado(req: express.Request) {
  let clientId = req.body?.client_id as string | undefined;
  let secret = req.body?.client_secret as string | undefined;
  const basic = req.headers.authorization?.match(/^Basic (.+)$/);
  if (basic) [clientId, secret] = Buffer.from(basic[1], "base64").toString().split(":").map(decodeURIComponent);
  const cliente = clientId ? CLIENTES[clientId] : undefined;
  return cliente && cliente.secret === secret ? clientId! : null;
}

const pagina = (titulo: string, cuerpo: string) => `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>${titulo} — Ciudadanía Digital (simulado)</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;background:#f3f5f9;margin:0;color:#1b2430}
header{background:#0b3d91;color:#fff;padding:14px 24px;font-weight:600}header small{display:block;font-weight:400;opacity:.8}
main{max-width:640px;margin:24px auto;padding:0 16px}section{background:#fff;border-radius:10px;padding:20px;box-shadow:0 1px 3px #0002;margin-bottom:16px}
label{display:block;font-size:14px;margin-top:12px}input{width:100%;padding:9px;margin-top:4px;border:1px solid #c7ccd6;border-radius:6px;box-sizing:border-box}
button{margin-top:16px;padding:10px 16px;background:#0b3d91;color:#fff;border:0;border-radius:6px;font-size:15px;cursor:pointer}
button.no{background:#8a1c1c}code{word-break:break-all;background:#eef2fb;padding:2px 4px;border-radius:4px;font-size:12px}
.msg{border-left:4px solid #0b3d91;padding:8px 12px;margin:10px 0;background:#f8faff}.msg small{color:#667}</style></head>
<body><header>Ciudadanía Digital <small>${titulo} — proveedor SIMULADO, solo fines académicos</small></header><main>${cuerpo}</main></body></html>`;

function ciudadanoPorCredenciales(ci: unknown, password: unknown) {
  const c = CIUDADANOS.find((x) => x.documento_identidad.numero_documento === String(ci ?? "").trim());
  return c && password === PASSWORD_DEMO ? c : null;
}

// ───────────── Servicio de APROBACIÓN DE DOCUMENTOS ─────────────
// El ciudadano revisa el resumen y el hash de un documento y lo aprueba con sus credenciales.
// El resultado vuelve firmado (JWT RS256) a la aplicación, que lo verifica con /jwks.
app.get("/aprobacion", (req, res) => {
  const cliente = CLIENTES[String(req.query.client_id ?? "")];
  const redirectUri = String(req.query.redirect_uri ?? "");
  if (!cliente || !cliente.aprobacionUris.includes(redirectUri)) return res.status(400).send(pagina("Error", "<section>Cliente o redirect_uri no registrados</section>"));
  const hash = String(req.query.hash ?? "");
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) return res.status(400).send(pagina("Error", "<section>Hash de documento inválido</section>"));
  const ocultos = ["client_id", "redirect_uri", "state", "hash", "descripcion", "sub"]
    .map((k) => `<input type="hidden" name="${k}" value="${escapar(String(req.query[k] ?? ""))}">`).join("");
  res.send(pagina("Aprobación de documentos", `<section>
   <h3>Solicitud de aprobación</h3>
   <p>La aplicación <b>${escapar(String(req.query.client_id))}</b> le pide aprobar el siguiente documento:</p>
   <p><b>${escapar(String(req.query.descripcion ?? ""))}</b></p>
   <p>Huella SHA-256 / keccak: <code>${escapar(hash)}</code></p>
   <p style="font-size:13px">Al aprobar, usted declara bajo su identidad digital que conoce y acepta el contenido. La aprobación queda registrada.</p>
   <form method="post" action="/aprobacion">${ocultos}
    <label>Número de documento (CI)<input name="ci" required autocomplete="off"></label>
    <label>Contraseña<input name="password" type="password" required></label>
    <button name="decision" value="aprobar">Aprobar documento</button>
    <button name="decision" value="rechazar" class="no">Rechazar</button>
   </form></section>`));
});

app.post("/aprobacion", async (req, res) => {
  const clientId = String(req.body.client_id ?? "");
  const cliente = CLIENTES[clientId];
  const redirectUri = String(req.body.redirect_uri ?? "");
  if (!cliente || !cliente.aprobacionUris.includes(redirectUri)) return res.status(400).send("redirect_uri no registrado");
  const ci = ciudadanoPorCredenciales(req.body.ci, req.body.password);
  if (!ci) return res.status(401).send(pagina("Error", `<section>Credenciales inválidas. <a href="javascript:history.back()">Volver</a></section>`));
  // La aprobación solo la puede dar el titular esperado (si la app lo indicó)
  if (req.body.sub && req.body.sub !== ci.sub) return res.status(403).send(pagina("Error", "<section>Este documento debe aprobarlo otro ciudadano.</section>"));
  const ahora = Math.floor(Date.now() / 1000);
  const resultado = await new SignJWT({
    typ: "aprobacion_documento", hash: String(req.body.hash), descripcion: String(req.body.descripcion ?? ""),
    aprobado: req.body.decision === "aprobar", state: String(req.body.state ?? ""),
  })
    .setProtectedHeader({ alg: "RS256", kid }).setIssuer(ISSUER).setAudience(clientId).setSubject(ci.sub)
    .setIssuedAt(ahora).setExpirationTime(ahora + 300).setJti(crypto.randomUUID()).sign(privateKey);
  const url = new URL(redirectUri);
  url.searchParams.set("resultado", resultado);
  res.redirect(302, url.toString());
});

// ───────────── BUZÓN CIUDADANO (notificaciones electrónicas) ─────────────
interface Mensaje { id: string; sub: string; asunto: string; mensaje: string; fecha: string; cliente: string }
const buzon: Mensaje[] = [];

app.post("/api/buzon", (req, res) => {
  const clientId = clienteAutenticado(req);
  if (!clientId) return res.status(401).json({ error: "invalid_client" });
  const { sub, asunto, mensaje } = req.body ?? {};
  if (!CIUDADANOS.some((c) => c.sub === sub) || !asunto || !mensaje) return res.status(400).json({ error: "Datos inválidos" });
  const m: Mensaje = { id: crypto.randomUUID(), sub, asunto: String(asunto).slice(0, 200), mensaje: String(mensaje).slice(0, 2000), fecha: new Date().toISOString(), cliente: clientId };
  buzon.push(m);
  res.status(201).json({ id: m.id });
});

app.get("/buzon", (_req, res) => {
  res.send(pagina("Buzón ciudadano", `<section><h3>Mi buzón</h3>
   <form method="post" action="/buzon"><label>CI<input name="ci" required></label>
   <label>Contraseña<input name="password" type="password" required></label><button>Ver mis notificaciones</button></form></section>`));
});

app.post("/buzon", (req, res) => {
  const ci = ciudadanoPorCredenciales(req.body.ci, req.body.password);
  if (!ci) return res.status(401).send(pagina("Buzón ciudadano", "<section>Credenciales inválidas</section>"));
  const mios = buzon.filter((m) => m.sub === ci.sub).reverse();
  res.send(pagina("Buzón ciudadano", `<section><h3>Buzón de ${escapar(ci.nombre.nombres)} (${mios.length})</h3>${
    mios.map((m) => `<div class="msg"><b>${escapar(m.asunto)}</b><br>${escapar(m.mensaje)}<br><small>${escapar(m.cliente)} · ${m.fecha}</small></div>`).join("") || "<p>Sin notificaciones.</p>"
  }</section>`));
});

app.get("/", (_req, res) => res.redirect("/.well-known/openid-configuration"));

app.listen(PORT, () => console.log(`IdP simulado de Ciudadanía Digital en ${ISSUER}`));
