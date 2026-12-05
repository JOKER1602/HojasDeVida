# Plataforma Descentralizada de Hojas de Vida — Práctica 6

DApp de certificación de competencias profesionales con Ciudadanía Digital (protocolos oficiales de AGETIC), Ethereum y Smart Contracts.

| Carpeta | Contenido | Estado |
|---|---|---|
| `contracts/` | `HojasDeVida.sol` (panel arbitral, anti-colusión) + `CertificadoCompetencias.sol` (Soulbound) | ✅ 35 pruebas pasan |
| `idp-mock/` | Simulador fiel de Ciudadanía Digital: OIDC (`profile`, `/certs`, client credentials), **Aprobador** y **Avisos** con la API oficial | ✅ |
| `backend/` | API Express + PostgreSQL + indexador + outbox, con endurecimiento de seguridad | ✅ 8 pruebas unitarias + e2e |
| `frontend/` | React + Ethers.js + MetaMask, diseño «Expediente» (folios, sellos, aguayo) | ✅ probado en el navegador |
| `docs/` | Cumplimiento, auditoría de seguridad, arquitectura, modelo económico, investigación CD, teoría | ✅ |

### Documentación

- [Matriz de cumplimiento](docs/cumplimiento.md) — cada punto del enunciado y dónde se cumple
- [Auditoría de seguridad](docs/auditoria-seguridad.md) — vulnerabilidades, mitigaciones y riesgos residuales
- [Arquitectura](docs/arquitectura.md) — casos de uso, componentes, secuencias, despliegue, modelo de datos
- [Máquina de estados](docs/maquina-estados.md) · [Modelo económico](docs/modelo-economico.md)
- [Investigación de Ciudadanía Digital](docs/ciudadania-digital.md) · [Sistemas distribuidos y preguntas teóricas](docs/sistemas-distribuidos.md)

## Contratos

```bash
cd contracts
npm install
npm test                 # corre las pruebas de los escenarios obligatorios
npm run node             # nodo local en http://127.0.0.1:8545 (otra terminal)
npm run deploy:local     # despliega en el nodo local
npm run deploy:sepolia   # requiere contracts/.env (ver .env.example)
```

## Levantar todo en local (5 terminales)

```bash
docker compose up -d                              # PostgreSQL en el puerto 5434
cd contracts && npm run node                      # 1) nodo Ethereum local (Hardhat)
cd contracts && npm run deploy:local              # 2) despliega y copia ABI al backend
cd backend && npm run db:reset                    #    (solo si reiniciaste el nodo: borra los datos viejos)
cd idp-mock && npm start                          # 3) Ciudadanía Digital simulada → http://localhost:4000
cd backend && cp .env.example .env && npm start   # 4) API + indexador → http://localhost:3000
cd frontend && npm run dev                        # 5) Aplicación → http://localhost:5173
```

Pruebas: `cd contracts && npm test` · `cd backend && npm test && npm run e2e`.

Ciudadanos de prueba (contraseña `123456`):

| Rol | CI | Cuenta Hardhat |
|---|---|---|
| Postulante | 4567891 | #1 |
| Garante 1 / 2 / 3 | 5678912 / 6789123 / 7891234 | #2 / #3 / #4 |
| Contratante | 8912345 | #5 |
| Árbitros del panel (quórum 2) | 9123456 / 1234567 / 2345678 | #8 / #10 / #11 (fijados en el contrato) |
| Extra | 3456789 | #7 |

`cd backend && npm run demo:usuarios` inicia sesión y vincula las wallets de garantes, contratante y árbitro
de una vez (útil para grabar el video). El registrador del backend usa la cuenta #9.

Páginas públicas sin sesión: `/verificar` (autenticidad de un documento contra la cadena) y `/simulador`.
Avisos recibidos en el simulador: http://localhost:4000/buzon.

**Ciudadanía Digital real:** registra el proyecto en <https://developer.ciudadaniadigital.bo> (Autenticación, Aprobador y
Avisos) y copia los datos en `backend/.env`; el paso a paso está en [docs/ciudadania-digital.md §6](docs/ciudadania-digital.md#6-guía-conectar-el-proveedor-oficial).

## Usar MetaMask con la red local

1. MetaMask → Redes → Agregar red manualmente: nombre `Hardhat Local`, RPC `http://127.0.0.1:8545`,
   chainId `31337`, símbolo `ETH` (la app también ofrece agregarla con un botón).
2. Importa las cuentas de prueba de Hardhat (claves privadas públicas que imprime `npm run node`,
   cuentas #1 a #5, #8, #10 y #11). **Son claves conocidas por todo el mundo: úsalas solo en la red local.**
3. Si reinicias el nodo, en MetaMask → Configuración → Avanzado → "Borrar datos de actividad" para
   reiniciar los nonces.

**Billetera de desarrollo (sin MetaMask):** en `npm run dev`, ejecuta en la consola del navegador
`localStorage.hdvDevWallet = "1"` (índice de cuenta Hardhat) y recarga; la app firmará con las cuentas
desbloqueadas del nodo. `delete localStorage.hdvDevWallet` vuelve a MetaMask. No existe en el build de producción.

## Cobertura de los escenarios obligatorios

| N.º | Escenario | Dónde se prueba |
|---|---|---|
| 1 | Registro de postulante | contracts (1, 1b) + e2e (login OIDC) |
| 2 | Billetera ajena | contracts (2, 2b) + e2e (backend la rechaza) |
| 3–14, 17 | Depósitos, avales, fraude, retiros, vencimientos… | contracts/test |
| 15 | Caída de un proveedor RPC | backend/test/unit.test.ts |
| 16 | Transacción pendiente o fallida | contracts (16) + e2e (rastreador de transacciones) |
| — | Reorganización de bloques | e2e (evm_snapshot/evm_revert) |

Ver [PLAN.md](PLAN.md) para el plan completo y [docs/](docs/) para el diseño.
