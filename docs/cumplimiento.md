# Matriz de cumplimiento — Práctica 6

✅ cumplido y probado · 🟡 cumplido con simulación documentada · ⏳ depende del estudiante (cuentas, video, defensa)

## Secciones 5 y 6 — Actores y funcionamiento

| Requisito | Estado | Implementación |
|---|---|---|
| Todos los actores con identidad autenticada y wallet vinculada | ✅ | `soloVerificado` en el contrato; `requiereWallet` en el backend |
| 6.1 Autenticar, recuperar atributos, crear perfil | ✅ / ⏳ | protocolo **oficial** de developer.ciudadaniadigital.bo (OIDC, scope `profile`); probado contra el simulador fiel; con el proveedor real solo faltan las credenciales del portal |
| 6.1 Vincular wallet por desafío criptográfico | ✅ | `routes/wallet.ts` + `vincularWallet()` (escenario 2) |
| 6.1 Impedir identidades múltiples | ✅ | unicidad CI↔wallet on-chain y off-chain (escenario 2b) |
| 6.1 Investigar autenticación, aprobación de documentos y notificaciones | ✅ | `docs/ciudadania-digital.md` (portal oficial); **Aprobación de documentos** (`/api/solicitudes` + notificación + verificación) y **Avisos** implementados con el formato oficial |
| 6.2 Información personal, formación, experiencia, conocimientos, habilidades, certificaciones, respaldo, pretensión salarial | ✅ | `esquemaCV` (zod) + `EditorCV.tsx` |
| 6.2 JSON → SHA-256 → registro en Ethereum | ✅ | JSON canónico + `registrarHojaVida()` |
| 6.2 Depósito X | ✅ | `depositarGarantia()` (escenario 3) |
| 6.3 Garante: autenticarse, vincular, revisar, seleccionar competencias, firmar, depositar X/3 | ✅ | aprobación CD + EIP-712 + `depositarAval()` (escenarios 4, 6) |
| 6.3 Avalada solo con 3 certificaciones y depósitos | ✅ | `validarCertificacion()` (escenario 5) |
| 6.4 T = 2X bloqueado; nadie retira unilateralmente | ✅ | escenarios 4 y 11 |
| 6.5 Búsqueda por profesión, experiencia, lenguajes, tecnologías, competencias avaladas, nº de certificaciones, historial de contrataciones, garantías | ✅ | `GET /api/profesionales` + `Buscar.tsx` (más orden por reputación) |
| 6.5 Registrar contratación y periodo de evaluación | ✅ | `contratarProfesional()` |
| 6.6 Seis escenarios de liquidación | ✅ | satisfactoria (8), no apta (9), fraude (10), impugnada (13b), cancelada, ausencia (17) |
| 6.6 El contratante no decide solo; evidencias e impugnación | ✅ | fianza + evidencia + panel arbitral |
| 6.6 Fondo de compensación que no beneficia al evaluador | ✅ | escenario 10 |

## Sección 7 — Modelo económico

| Requisito | Estado | Implementación |
|---|---|---|
| Mecanismo parametrizable de garantías | ✅ | parámetros `immutable` del constructor |
| Simulador de garantías económicas | ✅ | página **Simulador** (pública), incluye «evaluación en controversia» |
| Ejemplos 7.1 y 7.2 | ✅ | pruebas 8 y 10b |
| 7.3 Recompensas / devolución del doble y sus 4 preguntas | ✅ | `docs/modelo-economico.md` §3; aporte del contratante + subsidio ≤ tarifa |

## Sección 8 — Arquitectura

| Requisito | Estado | Implementación |
|---|---|---|
| Híbrida on-chain / off-chain según la tabla 8.1 | ✅ | `docs/arquitectura.md` §6 |
| Sin datos personales en la cadena | ✅ | solo hashes, HMAC y direcciones |

## Sección 10 — Requerimientos funcionales

| RF | Estado | Dónde |
|---|---|---|
| RF01 Autenticación | ✅ | `routes/auth.ts` + `lib/oidc.ts` (protocolo oficial; simulador o AGETIC según `.env`) |
| RF02 Vinculación de wallet | ✅ | `routes/wallet.ts`, `vincularWallet()` |
| RF03 Gestión de hoja de vida | ✅ | `routes/cv.ts`, `actualizarHojaVida()` |
| RF04 Integridad documental | ✅ | SHA-256 canónico; verificación de integridad en el detalle y **verificador público** |
| RF05 Depósito inicial | ✅ | `depositarGarantia()` |
| RF06 Exactamente tres garantes | ✅ | `invitarGarante()` («Ya hay tres garantes») + `reemplazarGarante()` |
| RF07 Certificación con firma | ✅ | EIP-712 + aprobación de Ciudadanía Digital |
| RF08 Depósito X/3 | ✅ | `depositarAval()` |
| RF09 Publicación certificada | ✅ | estado `Certificada` |
| RF10 Buscador | ✅ | `Buscar.tsx` |
| RF11 Contratación | ✅ | `contratarProfesional()` |
| RF12 Evaluación con evidencias | ✅ | `evaluarProfesional()` + `/api/evidencias` (hash on-chain) |
| RF13 Controversias | ✅ | `impugnarEvaluacion()`, `resolverControversia()` con panel y quórum |
| RF14 Liquidación | ✅ | `liberarGarantias()`, `ejecutarPenalizacion()`, `retirarFondos()` |
| RF15 Auditoría | ✅ | `consultarHistorial()`, eventos indexados, página Transacciones |
| RF16 Notificaciones | ✅ | notificaciones internas + **Avisos de Ciudadanía Digital** (outbox + client_credentials) |
| RF17 Vencimiento | ✅ | `aplicarVencimiento()` |

## Sección 11 — Requerimientos no funcionales

| RNF | Estado | Evidencia |
|---|---|---|
| Seguridad (firmas, autenticación, roles) | ✅ | `docs/auditoria-seguridad.md` |
| Integridad | ✅ | SHA-256 + verificador contra la cadena |
| Disponibilidad (varios RPC) | ✅ | `RpcPool` (escenario 15) |
| Escalabilidad / gas | ✅ | estructuras acotadas, sin bucles sobre colecciones globales, indexación off-chain |
| Auditabilidad | ✅ | historial on-chain por hoja + eventos |
| Privacidad | ✅ | datos off-chain, contacto oculto a terceros, HMAC del CI |
| Interoperabilidad | ✅ | OIDC estándar, EIP-712, ERC-721/5192 |
| Consistencia | ✅ | indexador con reorgs e idempotencia (e2e) |
| Tolerancia a fallos | ✅ | failover RPC, outbox, vencimientos |
| Seguridad financiera | ✅ | reentrancy, doble retiro, invariante de solvencia (pruebas) |

## Sección 12 — Smart Contract

| Requisito | Estado |
|---|---|
| 15 funciones mínimas (`registrarHojaVida` … `consultarHistorial`) | ✅ todas con esos nombres |
| Máquina de estados con los 12 estados exactos | ✅ `enum EstadoHojaVida` + `docs/maquina-estados.md` |
| Impedir transiciones inconsistentes | ✅ |
| 5 eventos con la firma exacta del enunciado | ✅ (+ eventos adicionales) |
| Consumir eventos con Ethers.js | ✅ `backend/src/indexer/indexador.ts` |

## Sección 13 — Actividades

| Parte | Estado | Evidencia |
|---|---|---|
| 1. Investigación de Ciudadanía Digital | ✅ | `docs/ciudadania-digital.md` |
| 2. Diagramas: casos de uso, componentes, secuencia, despliegue, modelo de datos, máquina de estados | ✅ | `docs/arquitectura.md`, `docs/maquina-estados.md` |
| 3. Integración de identidad + vinculación criptográfica | ✅ / ⏳ | protocolo oficial en `lib/oidc.ts`, `routes/aprobacion.ts`, `lib/notificaciones.ts`; `idp-mock/` lo imita; **proveedor real: registrar el proyecto en el portal** (`docs/ciudadania-digital.md` §6) |
| 4. Red de desarrollo, billeteras, despliegue, depósitos, devoluciones, penalizaciones | ✅ | Hardhat + `scripts/deploy.ts` |
| 5. Interfaces (registro, perfil, publicación, garantes, buscador, contratación, evaluación, transacciones) | ✅ | `frontend/src/pages/*` (rediseño «Expediente») |
| 6. Integración distribuida con reorgs, pendientes y fallidas | ✅ | indexador + rastreador (e2e) |
| 7. Pruebas en Hardhat y despliegue en Sepolia | ✅ / ⏳ | 35 pruebas del contrato + 9 unitarias + e2e; **Sepolia necesita tus claves** (`contracts/.env`) |
| Sin Ether real | ✅ | solo Hardhat / Sepolia |

## Sección 14 — Escenarios obligatorios

| N.º | Escenario | Prueba |
|---|---|---|
| 1 | Registro de postulante | contrato «1.» y «1b.» + e2e login |
| 2 | Billetera ajena | contrato «2.» + e2e (rechazo en backend) |
| 3 | Depósito inicial | «3.» |
| 4 | Tres garantes | «4.» + e2e |
| 5 | Solo dos garantes | «5.» |
| 6 | Doble aval | «6.», «6b.» |
| 7 | Modificación posterior | «7.» |
| 8 | Satisfactoria | «8.», «8b.» + e2e |
| 9 | Negativa sin fraude | «9.» |
| 10 | Fraude demostrado | «10.», «10b.» |
| 11 | Retiro no autorizado | «11.» |
| 12 | Doble retiro | «12.» (incluye reentrancy) |
| 13 | Denuncia falsa | «13.», «13b.» |
| 14 | Recompensa > saldo | «14.» |
| 15 | Caída de RPC | `backend/test/unit.test.ts` |
| 16 | Tx pendiente o fallida | «16.» + e2e (tx fallida rastreada) |
| 17 | Vencimiento | «17.», «17b.» |

## Sección 16 — Extensiones opcionales

| Extensión | Estado |
|---|---|
| Certificados Soulbound | ✅ `CertificadoCompetencias.sol` (ERC-5192, metadatos on-chain) |
| Reputación descentralizada | ✅ índice en el buscador (avales, SBT, contrataciones, penalizaciones propias y de los garantes) |
| Arbitraje multifirma | ✅ panel de hasta 7 árbitros con quórum |
| Notificaciones mediante Ciudadanía Digital | ✅ servicio **Avisos** con plantilla `Aviso de Hojas de Vida {{1}} sobre {{2}} revisa la plataforma` y outbox |
| Certificación independiente por competencia | 🟡 cada garante firma su propia lista de competencias; el buscador muestra las avaladas |
| IPFS cifrado | ⏳ no implementado (opcional); evidencias en PostgreSQL con su hash on-chain |

## Sección 17 — Entregables

| Entregable | Estado |
|---|---|
| Informe técnico, arquitectura documentada | ✅ carpeta `docs/` |
| Código frontend y backend; integración con Ciudadanía Digital según el portal oficial | ✅ |
| Contratos en Solidity y pruebas automatizadas | ✅ |
| Análisis del modelo económico y vulnerabilidades | ✅ `modelo-economico.md`, `auditoria-seguridad.md` |
| Dirección del contrato desplegado y evidencias de transacciones | ⏳ tras desplegar en Sepolia (se guarda en `contracts/deployments/`) |
| Repositorio Git | ✅ https://github.com/JOKER1602/HojasDeVida |
| Video, presentación y defensa | ⏳ tuyo |
