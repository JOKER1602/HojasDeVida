# Práctica 6 — DApp de Hojas de Vida (Ciudadanía Digital + Ethereum)

## 1. Lo que piden en concreto (resumen de la práctica)

| Bloque | Qué hay que entregar | Peso |
|---|---|---|
| Ciudadanía Digital | Login OAuth2/OIDC (real o **IdP simulado documentado**) + vincular wallet firmando un desafío. 1 persona = 1 identidad (anti-Sybil) | **20 %** |
| Smart Contracts | Solidity: 14 funciones mínimas, máquina de 12 estados, 5 eventos, escrow X + 3·(X/3) = 2X | **20 %** |
| Arquitectura distribuida | Diagramas: casos de uso, componentes, secuencia, despliegue, modelo de datos, máquina de estados | 15 % |
| Garantías ETH | Depósitos, devoluciones, penalizaciones, fondo de compensación, retiros (pull payments) | 15 % |
| Seguridad y pruebas | Tests Hardhat de los **17 escenarios obligatorios**, reentrancy, doble retiro, RPC fallback | 15 % |
| Frontend | Registro, perfil, CV, garantes, buscador, contratación, evaluación, historial de transacciones | 10 % |
| Documentación | Informe, análisis económico, respuestas a las 5 preguntas teóricas, video, defensa | 5 % |

## 2. Stack propuesto

| Capa | Elección | Por qué |
|---|---|---|
| Contratos | **Solidity 0.8.x + Hardhat** + OpenZeppelin (ReentrancyGuard) | Lo pide la práctica |
| Red | Hardhat local → **Sepolia** | Sin ETH real |
| Frontend | **React + Vite + TypeScript + Ethers.js v6** | El más común, rápido |
| Backend | **Node.js + Express + TypeScript** | Mismo lenguaje que el front |
| Base de datos | **PostgreSQL en Docker** (+ Prisma) | Ya tienes Docker; no hace falta instalar Postgres |
| Identidad | **IdP simulado de Ciudadanía Digital** (OIDC, Authorization Code + PKCE, mismos endpoints/claims que AGETIC) | Permitido explícitamente si no hay credenciales AGETIC |
| Sincronización | Indexador en el backend que escucha eventos, espera N confirmaciones, maneja reorgs e idempotencia | Parte 6 |
| Integridad | SHA-256 del JSON canónico del CV → `bytes32` on-chain | RF04 |

## 3. Estructura del repositorio

```
hojas-de-vida/
├─ contracts/        Hardhat: HojasDeVida.sol, tests (17 escenarios), scripts de deploy
├─ idp-mock/         Proveedor OIDC simulado "Ciudadanía Digital"
├─ backend/          API Express + Prisma + indexador de eventos + notificaciones
├─ frontend/         React + Ethers.js + MetaMask
├─ docs/             Informe, diagramas (Mermaid/PlantUML), modelo económico, preguntas teóricas
└─ docker-compose.yml  Postgres + (opcional) nodo Hardhat
```

## 4. Diseño del contrato (borrador)

- Estados: `Registrada → GarantiaDepositada → PendienteAvales → Certificada → Contratada → EnEvaluacion → {Aprobada | NoApta | EnControversia → Fraudulenta/Aprobada} → Liquidada`, y `Cancelada`.
- Cada CV tiene `version` + `hash`; los avales se atan a `(id, version, hash)` → si el CV cambia, los avales viejos dejan de valer (escenario 7).
- Garante firma EIP-712 `{cvId, hash, competencias}`; el contrato verifica con `ecrecover`.
- Roles: `admin` (solo registra wallets verificadas por el backend/IdP, **no puede tocar fondos**), `arbitro` (resuelve controversias), contratante, postulante, garantes.
- Fondos: patrón **pull payment** (`saldos[address]` + `retirarFondos()` con `nonReentrant`) → evita doble retiro y reentrancy.
- Plazos: `plazoEvaluacion`, `plazoImpugnacion`; `liberarPorVencimiento()` cualquiera puede llamarla (RF17).
- Penalizaciones van a `fondoCompensacion`, nunca al contratante que denunció.

### Desafío económico (devolución doble)
- Fondos extra provienen de: **tarifa de contratación** que paga la empresa al contratar + **fondo de compensación** (penalizaciones) + **depósito de fianza del contratante** al denunciar (lo pierde si la denuncia es falsa).
- `require(reservaRecompensas >= recompensa)` → si no hay saldo, se rechaza (escenario 14).
- Anti-colusión: identidad única por CI, un garante no puede avalar su propio CV ni dos veces el mismo, árbitro distinto de las partes, cooldown/límite de avales por garante.

## 5. Fases de trabajo

1. Contratos + tests (núcleo de la nota) — escenarios 2–14 y 17.
2. IdP simulado + backend (login, vinculación wallet firmando nonce, CRUD de CV, hash).
3. Frontend con MetaMask.
4. Indexador de eventos + fallback de RPC (escenarios 15–16).
5. Deploy a Sepolia, capturas de transacciones en Etherscan.
6. Documentación, diagramas, preguntas teóricas, video.

## 6. Checklist de lo que necesitas TÚ

- [ ] **MetaMask** instalado en el navegador, con **5–6 cuentas** (postulante, 3 garantes, contratante, árbitro).
- [ ] **ETH de prueba en Sepolia** (faucet: Google Cloud Web3, Alchemy o Infura; algunos piden 0.001 ETH real en mainnet). ~0.5 SepoliaETH alcanza.
- [ ] **Cuenta gratuita en Alchemy y/o Infura** → 2 URLs RPC de Sepolia (dos proveedores para el escenario 15).
- [ ] **Cuenta en Etherscan** → API key para verificar el contrato.
- [ ] **Clave privada de una cuenta SOLO de prueba** para desplegar (en `.env`, nunca en Git).
- [ ] Confirmar con el docente: ¿la universidad tiene credenciales de AGETIC? (si no → IdP simulado).
- [ ] Repositorio en **GitHub** (vacío) para el entregable.
- [ ] Docker Desktop encendido (Postgres).

Ya instalado en tu PC: Node 24, npm 11, Git, Python 3.12, Docker, VS Code.
