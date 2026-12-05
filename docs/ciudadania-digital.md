# Parte 1 — Investigación: Ciudadanía Digital e identidad

> Alcance: lo que sigue resume los estándares (OAuth 2.0, OpenID Connect) y cómo los aplica Ciudadanía Digital
> de AGETIC según su documentación para integradores. La integración oficial exige que AGETIC habilite un ambiente
> y entregue credenciales (`client_id`, `client_secret`, URIs registradas); como la práctica no dispone de ellas,
> se implementó un **proveedor simulado** (`idp-mock/`) que respeta la misma forma de endpoints, scopes y claims
> (lo permite la sección 6.1 del enunciado). Antes de pasar a producción hay que contrastar cada detalle con el
> portal oficial de desarrolladores, porque los nombres exactos pueden cambiar entre versiones.

## 1. Conceptos

| Concepto | Qué es | Uso en el proyecto |
|---|---|---|
| **OAuth 2.0** (RFC 6749) | Marco de **autorización**: un cliente obtiene un *access token* para llamar a una API en nombre del usuario | el backend obtiene un token para leer `/me` |
| **OpenID Connect** | Capa de **autenticación** sobre OAuth 2.0: agrega el `id_token` (JWT firmado) que dice *quién* es el usuario | identidad del ciudadano |
| **Authorization Code + PKCE** (RFC 7636) | El navegador solo ve un código de un solo uso; el canje se hace en el servidor con `code_verifier` | flujo usado (`S256` obligatorio) |
| **id_token** | JWT con `iss`, `sub`, `aud`, `exp`, `iat`, `nonce` y claims de identidad, firmado por el IdP (RS256) | se valida firma (JWKS), emisor, audiencia, expiración y `nonce` |
| **access_token** | Credencial para llamar a `/me` (userinfo) | se usa una vez durante el login |
| **JWKS** | Claves públicas del IdP en `/jwks` | verificación sin compartir secretos |
| **Discovery** | `/.well-known/openid-configuration` publica todos los endpoints | el backend no codifica URLs |
| **state / nonce** | Anti-CSRF del login / anti-replay del id_token | ambos generados por login y verificados |
| **Logout (RP-initiated)** | `end_session_endpoint` con `post_logout_redirect_uri` registrado | botón «Salir» |

## 2. Endpoints y datos (forma usada por Ciudadanía Digital)

| Endpoint | Función |
|---|---|
| `/auth` | pantalla de inicio de sesión y consentimiento |
| `/token` | canje del código por tokens (`client_secret_post` o `client_secret_basic`) |
| `/me` | atributos autorizados del ciudadano |
| `/jwks` | claves públicas |
| `/session/end` | cierre de sesión |

**Scopes** solicitados: `openid nombre documento_identidad email celular fecha_nacimiento`. Cada scope habilita un
grupo de claims; el ciudadano ve en la pantalla de consentimiento qué datos se comparten.

**Claims** recibidos (ejemplo del IdP simulado):

```json
{
  "sub": "cd-0001",
  "documento_identidad": { "tipo_documento": "CI", "numero_documento": "4567891" },
  "nombre": { "nombres": "Juan Carlos", "primer_apellido": "Mamani", "segundo_apellido": "Quispe" },
  "email": "juan.mamani@example.bo", "celular": "70000001", "fecha_nacimiento": "1996-04-12"
}
```

## 3. Servicios complementarios investigados (sección 6.1)

| Servicio de AGETIC | Para qué sirve | Cómo se integró |
|---|---|---|
| **Autenticación** | identidad verificada del ciudadano | OIDC completo (`backend/src/lib/oidc.ts`, `routes/auth.ts`) |
| **Aprobación de documentos** | el ciudadano aprueba un documento con su identidad digital, con valor legal | el garante aprueba su declaración de aval antes de firmarla con su wallet. Se aprueba el hash `keccak("AVAL-HDV", hoja, versión, hashCV, hashCompetencias)`; vuelve un JWT RS256 con `sub`, `hash`, `aprobado`, `jti` (`routes/aprobacion.ts`, `idp-mock /aprobacion`) |
| **Notificaciones electrónicas (buzón ciudadano)** | comunicación oficial al ciudadano | patrón *outbox*: cada notificación se envía al buzón con reintentos (`lib/notificaciones.ts`, `idp-mock /api/buzon`, página `/buzon`) |

## 4. Vinculación de identidades (Ciudadanía Digital ↔ Ethereum)

1. El ciudadano se autentica por OIDC → el backend conoce su CI verificado.
2. El backend emite un **desafío** (nonce aleatorio, chainId, dirección, vencimiento de 5 min) y el ciudadano lo firma
   con MetaMask (`personal_sign`). Así demuestra que **controla** la clave privada; una wallet ajena no puede firmar
   (escenario 2).
3. El backend (rol *registrador*) emite una **atestación EIP-712** `VinculoIdentidad(wallet, idCiudadano, expira)`,
   donde `idCiudadano = HMAC-SHA256(secreto, "CI:" + CI)`. El CI no se publica ni puede obtenerse por fuerza bruta
   (un hash sin secreto sí sería reversible: los CI tienen poca entropía).
4. El ciudadano envía `vincularWallet()`: el contrato verifica la firma del registrador, que `wallet == msg.sender`,
   la caducidad y que ni la identidad ni la wallet estén ya vinculadas (**una persona = una wallet**, anti-Sybil).

## 5. Del simulador a la integración oficial

| Variable (`backend/.env`) | Simulado | Oficial |
|---|---|---|
| `OIDC_ISSUER` | `http://localhost:4000` | URL del proveedor de AGETIC (ambiente de pruebas o producción) |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | `hojas-de-vida` / `secreto-dev` | credenciales entregadas por AGETIC |
| `OIDC_REDIRECT_URI` | `http://localhost:3000/api/auth/callback` | URI registrada ante AGETIC (HTTPS) |
| Aprobación de documentos / buzón | endpoints del simulador | endpoints y formato oficiales (adaptar `routes/aprobacion.ts` y `lib/notificaciones.ts`) |

El resto del código (validaciones de tokens, PKCE, discovery, JWKS) no cambia: es estándar OpenID Connect.
