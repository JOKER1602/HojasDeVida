# Sistemas distribuidos en la práctica y preguntas teóricas

## 1. Relación con los conceptos (sección 15)

| Concepto | Dónde se aplica en este proyecto |
|---|---|
| Descentralización | Las garantías las custodia `HojasDeVida.sol`; no hay cuenta bancaria ni administrador con poder sobre los fondos |
| Replicación | Cada nodo Ethereum guarda una copia del estado del contrato; el backend replica una **proyección** en PostgreSQL |
| Consenso | En Sepolia/mainnet, Proof of Stake ordena y valida las transacciones; en Hardhat un único nodo simula la red |
| Inmutabilidad | El historial (`consultarHistorial`, eventos) no se puede reescribir una vez confirmado; el SHA-256 ancla cada versión del CV |
| Tolerancia a fallos | `RpcPool` conmuta entre proveedores RPC (escenario 15); outbox con reintentos para los Avisos de Ciudadanía Digital; vencimientos que liberan fondos si un actor desaparece |
| Consistencia eventual | La BD converge al estado de la cadena por el indexador (confirmaciones, detección de reorgs, reproyección) |
| Comunicación asíncrona | Eventos del contrato → indexador → notificaciones; el frontend sigue cada tx de pendiente a confirmada |
| Identidad federada | Ciudadanía Digital (OIDC) es la autoridad de identidad; la plataforma confía en sus tokens firmados |
| Seguridad distribuida | ECDSA/EIP-712 para wallets y avales, JWT RS256 para identidad, aprobaciones ancladas en el Registro de Orden Cronológico de AGETIC, HMAC para el identificador on-chain |
| Transacciones atómicas | Cada llamada al contrato se ejecuta completa o se revierte (escenario 16); en la BD cada evento se proyecta en una transacción SQL |
| Teoría de juegos | Depósitos, fianzas, tope de subsidio, panel con quórum, reputación (ver `modelo-economico.md`) |
| Oráculos | La evaluación del contratante y el veredicto del panel arbitral son el puente entre el mundo real y la cadena |
| Idempotencia | `UNIQUE(tx_hash, log_index)` en eventos, `ON CONFLICT` en proyecciones, nonces y `jti` de un solo uso |

## 2. Preguntas teóricas (sección 19)

### 1. Ciudadanía Digital vs. billetera Ethereum, y cómo vincularlas

- **Ciudadanía Digital** autentica a una **persona real**: un tercero confiable (AGETIC) verificó su documento y
  emite un `id_token` firmado. Es identidad *federada* y *centralizada*: depende de la disponibilidad y de la
  palabra del IdP, sirve para responsabilidad legal y entrega atributos (nombre, CI).
- **Una wallet** autentica el **control de una clave privada**: es seudónima, cualquiera crea infinitas, no dice
  quién eres, pero sus firmas son verificables por cualquiera sin intermediarios y son las únicas que el contrato entiende.
- **Vinculación segura** (implementada): login OIDC → desafío con nonce, chainId y vencimiento firmado por la wallet
  (prueba de posesión) → atestación EIP-712 del registrador `(wallet, HMAC(CI), expira)` → `vincularWallet()`, donde
  el contrato exige `wallet == msg.sender`, firma válida, no caducada y unicidad en ambos sentidos. Así no se puede
  vincular una wallet ajena, ni reutilizar la atestación en otra red o contrato, ni que una persona tenga dos wallets.

### 2. ¿Por qué un Smart Contract puede custodiar garantías sin intermediario? ¿Límites?

- **Por qué:** su código y su estado están replicados en miles de nodos y su ejecución la valida el consenso; las
  reglas (quién recibe qué y cuándo) son públicas, deterministas e inmutables. Si no hay funciones administrativas,
  ni siquiera quien lo desplegó puede mover los fondos: la confianza pasa de una institución al código verificable.
- **Límites:** (a) los *bugs* son permanentes y explotables (de ahí la auditoría y las 35 pruebas); (b) no conoce el
  mundo exterior (problema del oráculo); (c) el gas encarece la lógica y el almacenamiento; (d) todo es público:
  no se pueden guardar datos personales; (e) el valor del ETH es volátil; (f) no hay recurso legal automático ni
  «botón de deshacer»; (g) la seguridad depende de la gestión de claves de los usuarios.

### 3. Consistencia, sincronización y tolerancia a fallos entre la BD y Ethereum

| Problema | Ejemplo | Solución implementada |
|---|---|---|
| Escritura dual | se guarda el CV pero la tx de registro falla | el estado on-chain manda; la BD solo cambia cuando llega el **evento** (`Borrador` → `Registrada`) |
| Transacciones pendientes / descartadas | el usuario cierra la pestaña | tabla `transacciones` y rastreador: `pendiente → confirmada / fallida / descartada` |
| Reorganizaciones | un bloque indexado desaparece | se guardan los hashes de bloque; ante divergencia se borran eventos y se **reproyecta** |
| Eventos duplicados | el indexador se reinicia a mitad de lote | `UNIQUE(tx_hash, log_index)` + proyección dentro de la misma transacción SQL |
| Retraso de lectura | la UI muestra datos viejos | la UI lee también el estado on-chain y refresca tras cada confirmación; el membrete muestra cuántos bloques va atrás el indexador |
| Caída de RPC | el proveedor no responde | `RpcPool` con failover y reintentos |
| Caída de servicios externos | servicio de Avisos o aprobador caído | outbox con reintentos y estado `fallida` tras 6 intentos |

### 4. ¿Por qué el contrato no puede saber si alguien tiene las competencias? El problema del oráculo

La EVM es determinista: todos los nodos deben llegar al mismo resultado, así que un contrato solo puede leer datos
que ya están en la cadena; no puede consultar internet, una universidad ni observar el trabajo de una persona.
Además «ser competente» es un juicio humano, no un dato verificable criptográficamente. Cualquier información del
mundo real entra a través de un **oráculo**, que vuelve a introducir confianza: si el oráculo miente, el contrato
ejecuta fielmente una mentira. Mitigaciones usadas: el contratante no es un oráculo absoluto (debe aportar evidencia
y fianza), los afectados pueden impugnar, decide un **panel** de árbitros con quórum (oráculo descentralizado y
multifirma), hay plazos y devolución automática si el oráculo no responde, y los incentivos castigan mentir.

### 5. Mecanismo sostenible con X y X/3

1. **Custodia 2X** bloqueada; liquidación solo por reglas; *pull payments*.
2. **Devolución** íntegra si no hay fraude (satisfactoria, no apta, cancelación, vencimiento).
3. **Penalización** solo con veredicto del panel y solo a los culpables señalados; lo penalizado va a un **fondo de
   compensación** que nunca beneficia al evaluador.
4. **Recompensas** (hasta el doble) **prefinanciadas**: las aporta el contratante; el fondo subsidia como máximo la
   tarifa recién pagada; se **reservan** al contratar; si no hay saldo, la operación revierte (escenario 14).
5. **Anti-fraude:** una identidad = una wallet, sin conflicto de interés, fianza para denunciar e impugnar, tope de
   avales activos por garante, reputación pública (certificados Soulbound y penalizaciones de los garantes).
6. **Solvencia demostrable:** invariante `balance = saldos + fondo + reservado + custodias`, probado en las pruebas.
