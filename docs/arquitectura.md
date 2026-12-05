# Arquitectura distribuida

Arquitectura **híbrida**: identidad y documentos *off-chain*; garantías, certificaciones y transacciones *on-chain*
(sección 8). Los diagramas están en Mermaid (se ven en GitHub/VS Code). La máquina de estados está en
[`maquina-estados.md`](maquina-estados.md).

## 1. Casos de uso

```mermaid
flowchart LR
  P([Postulante]) --- UC1[Autenticarse con Ciudadanía Digital]
  P --- UC2[Vincular wallet por firma]
  P --- UC3[Publicar CV y registrar hash]
  P --- UC4[Depositar X]
  P --- UC5[Invitar / reemplazar garantes]
  P --- UC6[Retirar fondos]
  G([Garante ×3]) --- UC1
  G --- UC2
  G --- UC7[Aprobar declaración en Ciudadanía Digital]
  G --- UC8[Firmar aval EIP-712]
  G --- UC9[Depositar X/3]
  G --- UC10[Impugnar evaluación]
  C([Contratante]) --- UC11[Buscar profesionales]
  C --- UC12[Contratar con periodo de evaluación]
  C --- UC13[Evaluar con evidencia / denunciar con fianza]
  A([Panel arbitral]) --- UC14[Votar controversia]
  X([Cualquiera]) --- UC15[Liquidar / aplicar vencimiento]
  X --- UC16[Verificar autenticidad de un documento]
  SC[[Smart Contract]] -.custodia y reglas.- UC4 & UC9 & UC12 & UC14 & UC15
  CD[[Ciudadanía Digital]] -.autenticación, aprobación, avisos.- UC1 & UC7
```

## 2. Componentes

```mermaid
flowchart TB
  subgraph Navegador
    FE[Frontend React + Ethers.js<br/>«Expediente»]
    MM[MetaMask]
  end
  subgraph Plataforma[Backend Node.js]
    API[API Express<br/>auth · wallet · cv · aprobación · verificador]
    IDX[Indexador de eventos<br/>confirmaciones · reorgs · idempotencia]
    OUT[Worker outbox → Avisos]
    TX[Rastreador de transacciones]
    RPC[RpcPool con failover]
  end
  DB[(PostgreSQL<br/>datos personales, CV, proyecciones)]
  subgraph CD[Ciudadanía Digital · AGETIC o simulador fiel]
    OIDC[Autenticación OIDC<br/>/auth /token /me /certs]
    APR[Aprobador<br/>/api/solicitudes · /api/documentos/verificar]
    BUZ[Avisos<br/>/ciudadanos/avisos]
  end
  subgraph Ethereum[Ethereum · Hardhat / Sepolia]
    HV[HojasDeVida.sol]
    SBT[CertificadoCompetencias.sol<br/>Soulbound ERC-5192]
  end
  FE -->|REST /api| API
  FE --> MM -->|firma tx y EIP-712| HV
  API --> DB
  IDX --> DB
  OUT --> DB
  API -->|OIDC + PKCE| OIDC
  API --> APR
  APR -.notificación (Bearer).-> API
  OUT -->|client_credentials + plantilla| BUZ
  IDX --> RPC
  TX --> RPC
  API --> RPC
  RPC -->|JSON-RPC| HV
  HV -->|emitir| SBT
```

## 3. Secuencias

### 3.1 Registro, autenticación y vinculación de la wallet (RF01–RF02)

```mermaid
sequenceDiagram
  actor U as Ciudadano
  participant FE as Frontend
  participant BE as Backend
  participant CD as Ciudadanía Digital
  participant MM as MetaMask
  participant SC as HojasDeVida
  U->>FE: Ingresar
  FE->>BE: GET /api/auth/login
  BE-->>U: 302 a /auth (state, nonce, PKCE S256)
  U->>CD: CI + contraseña, consentimiento de scopes
  CD-->>BE: 302 /callback?code&state
  BE->>CD: POST /token (code + code_verifier + secreto)
  CD-->>BE: id_token (RS256) + access_token
  BE->>BE: valida firma JWKS, iss, aud, exp, nonce
  BE->>CD: GET /me (claims autorizados)
  BE-->>FE: cookie de sesión HttpOnly
  FE->>BE: POST /wallet/desafio {address}
  BE-->>FE: mensaje con nonce, chainId, expiración
  FE->>MM: personal_sign(mensaje)
  FE->>BE: POST /wallet/vincular {firma}
  BE->>BE: recupera la dirección; una persona = una wallet
  BE-->>FE: atestación EIP-712 del registrador (wallet, HMAC(CI), expira)
  FE->>MM: vincularWallet(idCiudadano, expira, firma)
  MM->>SC: tx
  SC-->>BE: evento WalletVinculada (indexador)
```

### 3.2 Certificación con tres garantes (RF03–RF09)

```mermaid
sequenceDiagram
  actor P as Postulante
  actor G as Garante (×3)
  participant BE as Backend
  participant CD as Ciudadanía Digital
  participant SC as HojasDeVida
  P->>BE: POST /cv (JSON) → SHA-256 canónico
  P->>SC: registrarHojaVida(hash)
  P->>SC: depositarGarantia() {X}
  P->>BE: POST /cv/:id/garantes {CI}
  P->>SC: invitarGarante(wallet) ×3
  SC-->>BE: GaranteInvitado → notificación + aviso
  G->>BE: POST /aprobacion/solicitar {competencias}
  BE->>CD: POST /api/solicitudes (JSON de la declaración, SHA-256, accessToken)
  CD-->>G: link del aprobador
  G->>CD: aprueba el documento JSON
  CD->>BE: notificación {aceptado, requestUuid, hashDatos, ci} (o verificación de respaldo)
  G->>G: firma EIP-712 AvalCompetencias
  G->>BE: POST /cv/:id/avales (exige aprobación vigente)
  G->>SC: certificarCompetencias(hash, firma)
  G->>SC: depositarAval() {X/3}
  SC-->>BE: HojaVidaCertificada (3 avales y T = 2X)
```

### 3.3 Contratación, evaluación y controversia (RF11–RF14)

```mermaid
sequenceDiagram
  actor C as Contratante
  participant SC as HojasDeVida
  actor A1 as Árbitro 1
  actor A2 as Árbitro 2
  actor X as Cualquiera
  C->>SC: contratarProfesional(plazo, bonoBps) {tarifa + aporte}
  alt Satisfactoria
    C->>SC: evaluarProfesional(Satisfactoria, evidencia)
    X->>SC: liberarGarantias() → saldos + certificado SBT
  else Denuncia de fraude
    C->>SC: evaluarProfesional(Fraude, evidencia) {fianza}
    A1->>SC: resolverControversia(veredicto, culpables)
    A2->>SC: resolverControversia(mismo veredicto) → quórum
    X->>SC: ejecutarPenalizacion() → fondo de compensación
  else Sin evaluación
    X->>SC: aplicarVencimiento() → devolución automática
  end
  Note over SC: cada participante luego llama retirarFondos()
```

### 3.4 Sincronización por eventos (Parte 6)

```mermaid
sequenceDiagram
  participant IDX as Indexador
  participant RPC as RpcPool
  participant DB as PostgreSQL
  loop cada N ms
    IDX->>RPC: getBlockNumber (failover si cae un proveedor)
    IDX->>DB: ¿hash del último bloque procesado == hash en la cadena?
    alt reorganización detectada
      IDX->>DB: borra eventos desde el bloque divergente y reproyecta todo
    end
    IDX->>RPC: getLogs(desde, cabeza − confirmaciones)
    IDX->>DB: BEGIN · INSERT evento ON CONFLICT (tx_hash, log_index) DO NOTHING
    IDX->>DB: aplica proyección + notificación (outbox) · COMMIT
  end
```

## 4. Despliegue

```mermaid
flowchart LR
  subgraph PC[Máquina del usuario]
    B[Navegador + MetaMask]
  end
  subgraph Servidor[Servidor de la plataforma · Docker]
    N[Nginx / HTTPS] --> FEs[Frontend estático]
    N --> BEs[Backend Node 20+]
    BEs --> PG[(PostgreSQL 16)]
  end
  subgraph Externo
    CDp[Ciudadanía Digital AGETIC<br/>o simulador :4000]
    R1[Alchemy RPC]
    R2[Infura RPC]
    ETH[(Ethereum Sepolia<br/>o Hardhat :8545)]
  end
  B --> N
  B -->|tx firmadas| R1
  BEs --> CDp
  BEs --> R1 & R2
  R1 & R2 --> ETH
```

Desarrollo local: Hardhat :8545, IdP :4000, backend :3000, Vite :5173 y PostgreSQL en Docker :5434.

## 5. Modelo de datos off-chain

```mermaid
erDiagram
  usuarios ||--o{ hojas_vida : publica
  usuarios ||--o{ notificaciones : recibe
  usuarios ||--o{ transacciones : envia
  usuarios ||--o{ aprobaciones : aprueba
  usuarios ||--o{ evidencias : sube
  hojas_vida ||--o{ versiones_hoja_vida : versiona
  hojas_vida ||--o{ avales : tiene
  hojas_vida ||--o{ declaraciones_aval : recibe
  hojas_vida ||--o{ aprobaciones : sobre
  usuarios ||--o| tokens_cd : "tokens cifrados"
  eventos }o--|| hojas_vida : "proyecta (hoja_id)"
  usuarios {
    int id PK
    text sub UK
    text ci UK
    text id_ciudadano UK
    text wallet UK
    bool wallet_onchain
  }
  hojas_vida {
    int id PK
    bigint onchain_id UK
    int version
    jsonb datos
    text hash
    text estado
    numeric deposito_wei
  }
  avales {
    int hoja_vida_id PK
    text garante PK
    int version
    text competencias_hash
    bool certificado
    numeric monto_wei
  }
  aprobaciones {
    int id PK
    text hash_aprobado
    uuid id_tramite UK
    text sha256_documento
    text estado
    text transaction_id
  }
  tokens_cd {
    int usuario_id PK
    text access_token
    text id_token
    timestamptz expira
  }
  eventos {
    bigint id PK
    bigint block_number
    text block_hash
    text tx_hash
    int log_index
    text nombre
    jsonb args
  }
  notificaciones {
    int id PK
    text tipo
    text mensaje
    bool leida
    text buzon_estado
    int buzon_intentos
  }
  certificados {
    bigint token_id PK
    bigint hoja_onchain_id
    text profesional
  }
  votos_arbitrales {
    bigint hoja_onchain_id PK
    text arbitro PK
    text veredicto
    int votos
  }
```

## 6. Qué se guarda dónde (sección 8.1)

| On-chain (Ethereum) | Off-chain (PostgreSQL) |
|---|---|
| Hash SHA-256 de cada versión de la hoja de vida | Datos personales, formación, experiencia, contacto |
| `idCiudadano` = HMAC(CI) (no reversible sin el secreto) | CI, nombres, correo, celular (desde Ciudadanía Digital) |
| Direcciones de postulante, garantes, contratante, árbitros | Contenido de las declaraciones de aval (lista legible de competencias) |
| Firmas/avales (hash de competencias), versión | Evidencias de evaluación (solo su hash va on-chain) |
| Depósitos, recompensas, saldos, fondo de compensación | Credenciales de sesión, desafíos, aprobaciones |
| Estados, resultados, votos y resoluciones | Proyecciones de eventos para búsquedas rápidas |
| Certificados Soulbound (metadatos on-chain sin datos personales) | Buzón (outbox) de notificaciones |
