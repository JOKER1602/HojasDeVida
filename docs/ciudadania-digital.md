# Parte 1 — Investigación e integración: Ciudadanía Digital

> **Fuente:** portal oficial de desarrolladores de AGETIC, <https://developer.ciudadaniadigital.bo/docs/empezar>
> (secciones Empezar, Mecanismos y Servicios), revisado en diciembre de 2026.
> La plataforma implementa **los protocolos oficiales tal como los documenta el portal**. Para desarrollar sin
> credenciales, `idp-mock/` imita esas mismas APIs (endpoints, parámetros y respuestas). Para pasar al proveedor
> real **no se toca el código**: solo se copian en `backend/.env` los datos que el portal entrega (§6).

## 1. Qué ofrece Ciudadanía Digital

El portal organiza la integración en **proyectos**. A cada proyecto se le agregan:

| Tipo | Elemento | Qué es | ¿Lo usa la plataforma? |
|---|---|---|---|
| Mecanismo | **Autenticación** | OpenID Connect. Identifica al ciudadano (usuario + contraseña únicos y doble factor) | ✅ RF01 |
| Mecanismo | **Aprobaciones** | El ciudadano da su consentimiento sobre un documento **PDF o JSON**; queda en el *Registro de Orden Cronológico e Integridad de Datos* (blockchain de AGETIC) | ✅ declaración del garante |
| Mecanismo | **Notificaciones** | Notificaciones electrónicas **con validez legal** al buzón del ciudadano | ❌ ver §4 |
| Mecanismo | Autorizaciones | Autorización de accesos | — |
| Servicio | **Avisos** | Avisos push o por correo, **sin validez legal**, con plantillas | ✅ RF16 |
| Servicio | QR - Seguro | Códigos QR seguros | — (posible mejora para el verificador) |
| Servicio | Documentos digitales | Documentos digitales del ciudadano | — |

## 2. Mecanismo de Autenticación (OpenID Connect)

| Concepto | Oficial | Implementación |
|---|---|---|
| Discovery | `/.well-known/openid-configuration` | `lib/oidc.ts` no codifica URLs: lee todo del discovery |
| Autorización | `/auth?response_type=code&client_id&redirect_uri&scope&state&nonce[&prompt][&code_challenge]` | `state` y `nonce` de 43 caracteres (la guía pide ≥ 30). **PKCE S256** activado (la guía lo exige solo a apps móviles, pero el proveedor lo admite y protege el código) |
| Retorno | `?code&state&nonce&iss` | se verifica `state` (cookie firmada) e `iss` (RFC 9207, evita *mix-up*) |
| Token | `POST /token`, cliente por **Basic** (secret con *urlEncode*) o **Post** | `OIDC_TOKEN_AUTH` elige el método registrado en el portal |
| id_token | JWT firmado (RS256/PS256/ES256), claves en **`/certs`** | se valida firma, `iss`, `aud`, `exp` y `nonce` |
| Datos | `GET /me` con Bearer | el `sub` de `/me` debe ser el del id_token |
| Cierre | `GET /session/end?id_token_hint&post_logout_redirect_uri` | el id_token se guarda cifrado en el servidor para poder cerrar la sesión en el proveedor |
| b2b | `POST /token` con `grant_type=client_credentials` (solo clientes con Avisos/QR) | token de la aplicación para enviar avisos (`tokenAplicacion()`, con caché hasta su expiración) |

**Scopes públicos:** `openid`, `profile` (CI + nombre completo), `email`, `celular`, `fecha_nacimiento`,
`offline_access`. `nombre` y `documento_identidad` están **deprecados**; se piden `openid profile email celular fecha_nacimiento`.

**Respuesta oficial de `/me`** (la fecha llega como DD/MM/AAAA y se normaliza a ISO):

```json
{
  "sub": "748d0f6f-90ff-4ab7-835f-107036399176",
  "profile": {
    "documento_identidad": { "numero_documento": "0000000", "tipo_documento": "CI" },
    "nombre": { "nombres": "NOMBRE", "primer_apellido": "PRIMER_APELLIDO", "segundo_apellido": "SEGUNDO_APELLIDO" }
  },
  "email": "email@correo.com", "celular": "7000000", "fecha_nacimiento": "09/02/2002"
}
```

`normalizarClaims()` acepta este formato y el antiguo (claims sueltos), con prueba unitaria.

## 3. Mecanismo de Aprobación de documentos

Uso en la plataforma: antes de firmar su aval con la wallet, **el garante aprueba con su identidad digital un
documento JSON** con su declaración (hoja, versión, SHA-256 del CV, competencias, `hashDeclaracion` keccak que liga con
la firma EIP-712, contrato y red). Así el aval tiene **doble no repudio**: legal (Ciudadanía Digital) y criptográfico (wallet).

```mermaid
sequenceDiagram
  actor G as Garante
  participant BE as Backend
  participant AP as Aprobador de Ciudadanía Digital
  G->>BE: POST /api/aprobacion/solicitar {competencias}
  BE->>AP: POST /api/solicitudes (Bearer token de aprobador)<br/>{tipoDocumento: JSON, hashDocumento: SHA-256,<br/>descripcion, idTramite: uuid, accessToken del garante, documento: base64}
  AP-->>BE: {finalizado: true, datos: {link}}
  BE-->>G: link
  G->>AP: revisa el JSON y aprueba (o rechaza)
  AP->>BE: POST /api/aprobacion/notificacion (Bearer token de notificación)<br/>{aceptado, introducido, requestUuid, hashDatos, ci, transaction_id}
  AP-->>G: 302 a /api/aprobacion/retorno?estado&requestUuid&transactionCode…
  opt la notificación no llegó (p. ej. backend en localhost)
    BE->>AP: POST /api/documentos/verificar {archivo: base64}
    AP-->>BE: {verificacionExitosa, registros: [{hashDatos, nroDocumento, …}]}
  end
  BE-->>G: /hojas/:id?aprobacion=ok → firma EIP-712 con la wallet
```

Controles de seguridad (`routes/aprobacion.ts`):

- El webhook exige el **token de notificación** (comparación en tiempo constante); sin él → 401.
- `hashDatos` debe ser el SHA-256 del JSON enviado y `ci` el del garante; si no → 409. Es idempotente.
- `introducido=false` (no se registró en la blockchain de AGETIC) → estado `error`: se debe pedir de nuevo con otro `idTramite`.
- Los parámetros de la **redirección no se creen** (los controla el navegador): solo la notificación autenticada o la
  consulta a `/api/documentos/verificar` aprueban. Un `estado=false` solo puede cancelar una solicitud **propia**.
- El JSON exacto (base64) se guarda para poder verificarlo después; no contiene CI ni datos personales.
- `POST /cv/:id/avales` exige una aprobación `aprobada` con la misma versión, hash del CV y competencias (si no → 428).

## 4. Notificaciones: Avisos (sí) y Notificaciones electrónicas (no)

| | Notificaciones electrónicas | **Avisos** (usado) |
|---|---|---|
| Validez | legal (desde la entrega en el buzón) | informativo, sin validez legal |
| Emisor | entidad pública con notificador y autoridad (ciudadanos digitales) | sistema cliente con plantilla |
| Contenido | PDF firmado digitalmente o aprobado, con hash, cifrado AES + RSA | mensaje con variables y botón de redirección |
| Endpoint | `POST <ISSUER_NOTIFICADOR>/api/notificacion/natural` | `POST <URL_BASE_AVISOS>/ciudadanos/avisos` |

Los mensajes de la plataforma (invitación a avalar, evaluación, fondos disponibles…) son informativos y la plataforma no
es una entidad pública, por eso se usa **Avisos**. Implementación (`lib/notificaciones.ts`, patrón *outbox*):

```json
POST <URL_BASE_AVISOS>/ciudadanos/avisos        Authorization: Bearer <token de la plantilla>
{
  "codigoPlantilla": "<código>",
  "accessToken": "<token client_credentials>",
  "envios": [{ "uuidCiudadano": "<sub>", "parametros": ["Nuevo aval recibido", "María avaló tu hoja #1"], "parametroRedireccion": "hojas/1" }]
}
```

Plantilla a registrar: mensaje **`Aviso de Hojas de Vida {{1}} sobre {{2}} revisa la plataforma`** (el portal no deja empezar ni terminar con una variable y limita cada una a 30 caracteres), URL base de redirección **pública** (el portal rechaza `localhost` con un 412; con una URL que no es el frontend se usa `AVISOS_REDIRECCION_FIJA`), acción sugerida «Ver en la
plataforma». Si la respuesta trae al ciudadano en `observados` (p. ej. «no es un ciudadano activo») el aviso se marca
`fallida` sin reintentos; ante errores de red se reintenta hasta 6 veces.

## 5. Vinculación de identidades (Ciudadanía Digital ↔ Ethereum)

1. El ciudadano se autentica por OIDC → el backend conoce su CI verificado (`profile`).
2. El backend emite un **desafío** (nonce aleatorio, chainId, dirección, vencimiento de 5 min) y el ciudadano lo firma
   con MetaMask (`personal_sign`): demuestra que **controla** la clave (escenario 2).
3. El backend (rol *registrador*) emite una **atestación EIP-712** `VinculoIdentidad(wallet, idCiudadano, expira)`,
   con `idCiudadano = HMAC-SHA256(secreto, "CI:" + CI)`: el CI no se publica ni puede obtenerse por fuerza bruta.
4. `vincularWallet()` verifica la firma del registrador, `wallet == msg.sender`, la caducidad y la unicidad en ambos
   sentidos (**una persona = una wallet**, anti-Sybil).

## 6. Guía: conectar el proveedor OFICIAL

Requisito: ser **Ciudadano Digital** (cuenta activa) para ingresar al portal. Todo se hace en la bandeja **Test**.

1. **Crear proyecto** en <https://developer.ciudadaniadigital.bo> → «Inicia sesión» → crear proyecto «Hojas de Vida».
2. **Adicionar mecanismo → Autenticación** (aplicación web):
   - URI de redirección al iniciar sesión: `https://<tu-backend>/api/auth/callback`
   - URI de redirección al cerrar sesión: `https://<tu-frontend>/`
   - Concesiones: **Authorization Code** y **Client credentials** (este último lo necesita Avisos).
   - Endpoint de token: **Post** (o Basic, y pon `OIDC_TOKEN_AUTH=client_secret_basic`).
   - Scopes: *Nombre completo y documento de identidad* (requerido), correo, celular y fecha de nacimiento (opcionales).
   - El portal muestra los «Datos de la configuración» (issuer, client_id, client_secret) y permite **descargar usuarios de prueba**.
3. **Adicionar mecanismo → Aprobador** (requiere el de autenticación):
   - URL de redirección (frontend): `https://<tu-backend>/api/aprobacion/retorno`
   - URL de notificación (backend): `https://<tu-backend>/api/aprobacion/notificacion`
   - Token de notificación: genera uno largo, p. ej. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   - El portal muestra **URL de servidor** y **Token de aprobador**.
4. **Adicionar servicio → Avisos** → «Registrar proyecto» → «Agregar plantilla»: mensaje `Aviso de Hojas de Vida {{1}} sobre {{2}} revisa la plataforma`, URL pública (no `localhost`) de
   redirección activada con URL base `https://<tu-frontend>`. El portal muestra **URL**, **Token** y el **Código** de la plantilla.
5. Copia los valores en `backend/.env`:

| Variable | Valor del portal |
|---|---|
| `OIDC_ISSUER` | issuer del mecanismo de autenticación (base del proveedor de identidad) |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | client_id / client_secret |
| `OIDC_REDIRECT_URI` / `OIDC_POST_LOGOUT_URI` | las URIs que registraste |
| `OIDC_TOKEN_AUTH` | `client_secret_post` o `client_secret_basic` |
| `OIDC_SCOPES` | la lista «Scopes» **exacta** del portal (p. ej. `openid profile offline_access fecha_nacimiento email celular`); si difiere, el proveedor responde «Condición previa fallida» |
| `APROBADOR_URL` / `APROBADOR_TOKEN` | URL de servidor / Token de aprobador |
| `APROBADOR_TOKEN_NOTIFICACION` | el token que generaste en el paso 3 |
| `AVISOS_URL` / `AVISOS_TOKEN` / `AVISOS_PLANTILLA` | «URL» **+ `/api`** (el endpoint real es `<URL>/api/ciudadanos/avisos`) / Token / Código de la plantilla. Los avisos PUSH solo llegan si el ciudadano tiene la app de Ciudadanía Digital (APK de prueba del portal) con sesión iniciada; si no, el servicio los devuelve como «observados» («No se pudo obtener el sistema») y la plataforma los marca `fallida` |

6. Reinicia el backend e ingresa con un **usuario de prueba** descargado del portal.

**Sobre localhost:** el login y la redirección del aprobador funcionan con `http://localhost` porque los hace el
navegador; la **notificación** del aprobador es servidor a servidor y no alcanza tu PC. No hace falta: la plataforma
confirma la aprobación consultando `/api/documentos/verificar` (probado con `APROBADOR_NOTIFICAR=0` en el simulador).
Si quieres recibir la notificación, expón el backend con un túnel HTTPS (p. ej. `cloudflared tunnel --url http://localhost:3000`)
y registra esa URL. Si el portal no acepta URIs `http://`, usa también el túnel para el callback.

Soporte de AGETIC: soporte@agetic.gob.bo · (+591 2) 2184026.
