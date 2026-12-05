# Auditoría de seguridad y vulnerabilidades

Revisión de las cuatro capas: contrato inteligente, modelo económico, backend/IdP y frontend.
Cada hallazgo indica **severidad**, **estado** y **dónde está la defensa** (código y prueba que la demuestra).

Leyenda de estado: ✅ mitigado · 🟡 mitigado parcialmente / riesgo residual aceptado · ⚠️ pendiente (fuera del alcance académico).

---

## 1. Contrato inteligente (`contracts/contracts/HojasDeVida.sol`)

| # | Vulnerabilidad | Severidad | Estado | Defensa | Prueba |
|---|---|---|---|---|---|
| C1 | **Reentrancy** en retiros | Crítica | ✅ | `ReentrancyGuard` + checks-effects-interactions: el saldo se pone a 0 **antes** del `call` | escenario 12 (contrato `Atacante.sol`) |
| C2 | **Doble retiro / doble liquidación** | Crítica | ✅ | pull payments (`saldos[]`), estado terminal `Liquidada`, `require` de estado en cada liquidación | escenario 12 · «No se puede … liquidar dos veces» |
| C3 | **Apropiación por el administrador** (rug pull) | Crítica | ✅ | no hay `owner`, ni `selfdestruct`, ni proxy actualizable; todos los parámetros son `immutable` | revisión de código |
| C4 | **Retiro no autorizado** de fondos ajenos | Crítica | ✅ | solo existe `retirarFondos()` sobre el saldo propio | escenario 11 |
| C5 | **Sybil**: una persona con varias wallets para avalarse a sí misma | Alta | ✅ | `walletDe[idCiudadano]` e `identidadDe[wallet]` únicos; el backend tiene `UNIQUE(ci)`; no se puede ser garante de uno mismo | escenarios 1b, 2b · reglas de invitación |
| C6 | **Vinculación de wallet ajena / replay de la atestación** | Alta | ✅ | atestación EIP-712 que liga `wallet = msg.sender`, `idCiudadano` y `expira`; dominio con `chainId` y dirección del contrato (no se reutiliza en otra red/contrato) | escenarios 2, 2b |
| C7 | **Avales sobre una versión vieja** del CV | Alta | ✅ | la firma EIP-712 del garante incluye `version` y `hashDocumento`; al actualizar se liberan los depósitos y se invalidan los avales | escenarios 6b, 7 |
| C8 | **Árbitro único corrupto o ausente** | Alta | ✅ (mejora) | **panel de N árbitros con quórum**: se necesitan `quorum` votos *idénticos* (veredicto + culpables); un árbitro no vota dos veces; si no hay quórum en `plazoArbitraje` se devuelve todo | «Panel arbitral…», 17b |
| C9 | **Colusión contratante–postulante para vaciar el fondo** con recompensas falsas | Alta | ✅ (mejora) | regla anti-colusión: el fondo subsidia como máximo la **tarifa** que el contratante acaba de pagar; el resto de la recompensa lo **aporta el propio contratante** (`msg.value − tarifa`) y se le devuelve si no es satisfactoria. Ganancia de la colusión = 0 | «Anti-colusión…», 8b, 9 |
| C10 | **Fábrica de avales**: un garante avala cientos de CV con poco riesgo | Media | ✅ (mejora) | `maxAvalesActivos` por garante (5 por defecto); se libera al liquidar/cancelar | «Límite de avales activos…» |
| C11 | **Garante que nunca responde** bloquea la certificación | Media | ✅ (mejora) | `reemplazarGarante()` devuelve su depósito; además `aplicarVencimiento()` tras `plazoCertificacion` | «Reemplazo de garante…», 17b |
| C12 | **Denuncia falsa / extorsión del contratante** | Alta | ✅ | el contratante no decide: debe presentar evidencia y **fianza**; si el panel la declara infundada la fianza va al fondo (nunca al acusado ni al evaluador) | escenario 13 |
| C13 | **Evaluador que gana con la penalización** | Alta | ✅ | lo penalizado va a `fondoCompensacion`; el contratante solo recupera su fianza | escenario 10 |
| C14 | **Fondos bloqueados para siempre** (abandono) | Media | ✅ | `aplicarVencimiento()` invocable por cualquiera en cada estado con plazo | escenarios 17, 17b |
| C15 | **Recompensa sin respaldo** (crear Ether de la nada) | Alta | ✅ | la recompensa se **reserva** al contratar (`totalReservado`); si no hay fondos se revierte. Invariante `balance = saldos + fondo + reservado + custodias` | escenario 14 · «Solvencia» |
| C16 | **Conflicto de interés**: postulante, garantes, árbitros o registrador contratan/evalúan | Media | ✅ | `_rolNeutral()` y `esGarante` en `contratarProfesional` | «Conflicto de interés» |
| C17 | **Redondeo de X/3** deja wei huérfanos | Baja | ✅ | `X` debe ser múltiplo de 3 wei y el aval es exactamente `X/3` | «Montos» |
| C18 | **Maleabilidad de firmas** ECDSA | Baja | ✅ | `ECDSA.recover` de OpenZeppelin (rechaza `s` alto) | — |
| C19 | **DoS por pagos push** (un receptor que revierte bloquea a todos) | Media | ✅ | ningún pago se empuja: cada uno retira lo suyo | — |
| C20 | **Gas ilimitado** por arrays crecientes | Media | ✅ | máximo 3 garantes, 1–7 árbitros; historial por hoja (no global) | — |
| C21 | **Atomicidad**: transacción fallida deja estado a medias | Media | ✅ | la EVM revierte todo el estado de la transacción | escenario 16 |
| C22 | **Venta de reputación** (certificados transferibles) | Baja | ✅ (mejora) | certificado **Soulbound** (ERC‑5192): `_update` bloquea toda transferencia; solo el contrato emite, y el emisor se fija una sola vez | «Certificado Soulbound» |
| C23 | **Manipulación de `block.timestamp`** | Baja | 🟡 | los plazos son de días; la deriva posible (segundos) es irrelevante | — |
| C24 | **Compromiso de la clave del registrador** | Alta | 🟡 residual | quien la robe podría vincular wallets a identidades inventadas. Mitigación operativa: clave en HSM/KMS, solo firma tras OIDC válido, atestaciones de 1 h. Como el registrador es `immutable`, rotarla exige redesplegar (decisión consciente: preferimos «sin admin» a «admin que puede cambiar reglas») | — |
| C25 | **Colusión de una mayoría del panel arbitral** | Alta | 🟡 residual | se reduce con más árbitros independientes y quórum mayor (configurable: hasta 7). Extensión: árbitros con depósito propio y sorteo por caso | — |
| C26 | **Privacidad on-chain** | Media | 🟡 | en la cadena solo hay hashes, direcciones y montos; `idCiudadano = HMAC(secreto, CI)` no se revierte sin el secreto. Residual: las direcciones son públicas y su actividad es enlazable | — |

## 2. Modelo económico (ver también `modelo-economico.md`)

| # | Ataque | Estado | Defensa |
|---|---|---|---|
| E1 | Postulante + garantes mienten «porque el depósito es pequeño» | 🟡 | `depositoMinimo` y X lo fija el mercado: las empresas filtran por garantía constituida (buscador «Garantía mínima») y por reputación |
| E2 | Garante presta su nombre a cambio de dinero | 🟡 | riesgo propio de cualquier aval; se encarece con el límite de avales activos y la reputación (penalizaciones visibles en el buscador) |
| E3 | Contratante colusivo pide «devolución del doble» pagada por el fondo | ✅ | C9: el subsidio nunca supera la tarifa → beneficio neto nulo |
| E4 | Vaciado del fondo por bonos pendientes | ✅ | reserva previa (`totalReservado`) |
| E5 | Denuncias masivas para bloquear fondos | ✅ | fianza por denuncia + plazo de arbitraje con devolución automática |

## 3. Backend, IdP e integración (`backend/`, `idp-mock/`)

| # | Vulnerabilidad | Severidad | Estado | Defensa |
|---|---|---|---|---|
| B1 | **Open redirect** en `/api/auth/login?volver=//sitio-malicioso` (encontrado en la revisión: solo se comprobaba `startsWith("/")`) | Media | ✅ corregido | `rutaInternaSegura()` rechaza `//`, `/\`, esquemas y caracteres raros (`lib/seguridad.ts`) · prueba unitaria «Open redirect» |
| B2 | **CSRF** en endpoints que cambian estado | Media | ✅ | cookie `SameSite=Lax` + `verificarOrigen` (exige el Origin del frontend en POST/PUT/DELETE) |
| B3 | **Fuerza bruta / spam** (login, desafíos de wallet, aprobaciones) | Media | ✅ | limitador por IP (`limitar()`): 30/min login, 20/min desafíos y aprobaciones, 600/min API |
| B4 | **IDOR** (acceso a recursos ajenos) | Alta | ✅ corregido | `/tx/:hash` solo del dueño; `/evidencias/:hash` solo autor, titular, garantes, contratante o panel; `/controversias` filtrado por participación (los árbitros ven todas) |
| B5 | **Exposición de datos de contacto** del CV a cualquier usuario | Media | ✅ corregido | `GET /cv/:id` oculta correo y teléfono salvo a titular, garantes, contratante y panel (minimización de datos) · e2e «privacidad del contacto» |
| B6 | **Secretos de desarrollo en producción** | Alta | ✅ | `validarSecretosProduccion()` impide arrancar con `SESSION_SECRET`/`IDENTIDAD_SECRET` < 32 caracteres o sin clave del registrador |
| B7 | **Cookie sin `Secure`** en HTTPS | Media | ✅ | `secure: true` cuando `NODE_ENV=production`; `HttpOnly` siempre |
| B8 | **Fuga de detalles internos** en errores 500 | Baja | ✅ | en producción el mensaje es genérico; detalles solo en el log |
| B9 | **Clickjacking / MIME sniffing** | Baja | ✅ | `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, HSTS en producción |
| B10 | **Ataques al flujo OIDC** (CSRF de login, inyección de código, replay, *mix-up*) | Alta | ✅ | `state` + `nonce` + PKCE S256; parámetro `iss` del retorno verificado (RFC 9207); firma (`/certs`), `iss`, `aud`, `exp`; el `sub` de `/me` debe coincidir con el `id_token` |
| B11 | **Aprobación de documentos falsificada** (webhook forjado, redirección manipulada, aprobación de otro ciudadano) | Alta | ✅ | el webhook exige el token de notificación (tiempo constante); `hashDatos` = SHA-256 del JSON enviado y `ci` del garante (409 si no); la redirección del navegador no aprueba nada; respaldo por `/api/documentos/verificar` · e2e |
| B11b | **Robo de tokens de Ciudadanía Digital** | Alta | ✅ | `access_token` e `id_token` solo en el servidor, cifrados con AES-256-GCM (`tokens_cd`); nunca en la cookie ni en el navegador; se borran al cerrar sesión |
| B12 | **Replay del desafío de wallet** | Alta | ✅ | nonce de un solo uso, expira en 5 min, incluye `chainId` y la dirección |
| B13 | **Inyección SQL** | Alta | ✅ | consultas parametrizadas (`$1…`) en todo el backend |
| B14 | **XSS** | Media | ✅ | React escapa por defecto; el IdP escapa toda salida HTML (`escapar()`); CSP restrictiva en la API |
| B15 | **Spam de hojas de vida** | Baja | ✅ | máximo `MAX_HOJAS_POR_USUARIO` activas (5) |
| B16 | **Eventos duplicados o perdidos / reorgs** en el indexador | Alta | ✅ | `UNIQUE(tx_hash, log_index)` (idempotencia), confirmaciones configurables, detección de reorg por hash de bloque y reproyección completa · e2e «Reorganización» |
| B17 | **Aviso perdido** si el servicio de Avisos cae | Media | ✅ | patrón *outbox* transaccional con reintentos y `SKIP LOCKED`; ciudadano inactivo (`observados`) → `fallida` sin reintentos |
| B18 | **Caída del proveedor RPC** | Media | ✅ | `RpcPool` con conmutación por error · escenario 15 (prueba unitaria) |
| B19 | **Archivos de evidencia grandes en la BD** | Baja | 🟡 | límite de 8 MB por petición; extensión: IPFS cifrado (opcional en el enunciado) |
| B20 | **Limitador en memoria** con varias réplicas | Baja | 🟡 | válido para un proceso; con réplicas usar Redis |

## 4. Frontend (`frontend/`)

| # | Riesgo | Estado | Defensa |
|---|---|---|---|
| F1 | Firmar con la cuenta equivocada de MetaMask | ✅ | aviso si la cuenta activa ≠ wallet vinculada; bloqueo de red incorrecta con botón para cambiar |
| F2 | Billetera de desarrollo filtrada a producción | ✅ | `instalarBilleteraDev()` solo actúa con `import.meta.env.DEV` |
| F3 | Firmar datos que el usuario no entiende | ✅ | firmas EIP-712 tipadas (MetaMask muestra hoja, versión, hash y competencias) |
| F4 | Estado de la UI desincronizado de la cadena | ✅ | cada tx se registra y se sigue (`pendiente → confirmada/fallida/descartada`); la UI lee el estado on-chain además de la proyección |

## 5. Cómo reproducir las verificaciones

```bash
cd contracts && npm test        # 35 pruebas: 17 escenarios obligatorios + seguridad y mejoras
cd backend && npm test          # 8 pruebas unitarias (RPC failover, open redirect, hashes…)
cd backend && npm run e2e       # flujo completo: OIDC, aprobación CD, avales, verificador, SBT, tx fallida, reorg
```
