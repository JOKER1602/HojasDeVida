-- Esquema Off-Chain de la plataforma (datos personales NUNCA van a la blockchain)
CREATE TABLE IF NOT EXISTS usuarios (
  id             SERIAL PRIMARY KEY,
  sub            TEXT UNIQUE NOT NULL,          -- "sub" emitido por Ciudadanía Digital
  ci             TEXT UNIQUE NOT NULL,          -- documento de identidad (único → anti-Sybil)
  id_ciudadano   TEXT UNIQUE NOT NULL,          -- HMAC(CI) en bytes32: lo único que va on-chain
  nombres        TEXT NOT NULL,
  apellidos      TEXT NOT NULL,
  email          TEXT,
  celular        TEXT,
  fecha_nacimiento DATE,
  wallet         TEXT UNIQUE,                   -- dirección verificada por firma (minúsculas)
  wallet_onchain BOOLEAN NOT NULL DEFAULT FALSE,-- confirmada por el evento WalletVinculada
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS desafios_wallet (
  nonce       TEXT PRIMARY KEY,
  usuario_id  INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mensaje     TEXT NOT NULL,
  expira_en   TIMESTAMPTZ NOT NULL,
  usado       BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS hojas_vida (
  id            SERIAL PRIMARY KEY,
  usuario_id    INT NOT NULL REFERENCES usuarios(id),
  onchain_id    BIGINT UNIQUE,                  -- id en el contrato (se llena con el evento)
  version       INT NOT NULL DEFAULT 1,
  datos         JSONB NOT NULL,                 -- contenido completo del CV (off-chain)
  hash          TEXT NOT NULL,                  -- SHA-256 del JSON canónico
  estado        TEXT NOT NULL DEFAULT 'Borrador', -- espejo del estado on-chain
  deposito_wei  NUMERIC(78,0) NOT NULL DEFAULT 0,
  contratante   TEXT,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hojas_vida_hash_idx ON hojas_vida(hash);
CREATE INDEX IF NOT EXISTS hojas_vida_datos_idx ON hojas_vida USING GIN (datos);

CREATE TABLE IF NOT EXISTS versiones_hoja_vida (
  hoja_vida_id INT NOT NULL REFERENCES hojas_vida(id) ON DELETE CASCADE,
  version      INT NOT NULL,
  datos        JSONB NOT NULL,
  hash         TEXT NOT NULL,
  creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (hoja_vida_id, version)
);

CREATE TABLE IF NOT EXISTS avales (
  hoja_vida_id INT NOT NULL REFERENCES hojas_vida(id) ON DELETE CASCADE,
  garante      TEXT NOT NULL,                   -- wallet del garante
  version      INT,
  competencias_hash TEXT,
  certificado  BOOLEAN NOT NULL DEFAULT FALSE,
  monto_wei    NUMERIC(78,0) NOT NULL DEFAULT 0,
  PRIMARY KEY (hoja_vida_id, garante)
);

-- Declaración firmada por el garante (off-chain). La tabla avales es una proyección de la cadena.
CREATE TABLE IF NOT EXISTS declaraciones_aval (
  hoja_vida_id INT NOT NULL REFERENCES hojas_vida(id) ON DELETE CASCADE,
  garante      TEXT NOT NULL,
  version      INT NOT NULL,
  competencias JSONB NOT NULL,                  -- lista legible de competencias avaladas
  competencias_hash TEXT NOT NULL,
  firma        TEXT NOT NULL,                   -- firma EIP-712 del garante
  creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (hoja_vida_id, garante, competencias_hash)
);

CREATE TABLE IF NOT EXISTS evidencias (
  id          SERIAL PRIMARY KEY,
  hash        TEXT UNIQUE NOT NULL,             -- se registra on-chain como bytes32
  autor_id    INT NOT NULL REFERENCES usuarios(id),
  hoja_vida_id INT REFERENCES hojas_vida(id),
  descripcion TEXT NOT NULL,
  archivo_nombre TEXT,
  archivo_base64 TEXT,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Eventos de la blockchain indexados. UNIQUE(tx_hash, log_index) → procesamiento idempotente
CREATE TABLE IF NOT EXISTS eventos (
  id           BIGSERIAL PRIMARY KEY,
  block_number BIGINT NOT NULL,
  block_hash   TEXT NOT NULL,
  tx_hash      TEXT NOT NULL,
  log_index    INT NOT NULL,
  nombre       TEXT NOT NULL,
  hoja_id      BIGINT,
  args         JSONB NOT NULL,
  creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS eventos_hoja_idx ON eventos(hoja_id);
CREATE INDEX IF NOT EXISTS eventos_block_idx ON eventos(block_number);

-- Bloques procesados (para detectar reorganizaciones comparando hashes)
CREATE TABLE IF NOT EXISTS bloques_procesados (
  block_number BIGINT PRIMARY KEY,
  block_hash   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS indexador_estado (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

-- Transacciones enviadas desde el frontend: pendiente → confirmada / fallida
CREATE TABLE IF NOT EXISTS transacciones (
  hash        TEXT PRIMARY KEY,
  usuario_id  INT REFERENCES usuarios(id),
  tipo        TEXT NOT NULL,
  hoja_vida_id INT REFERENCES hojas_vida(id),
  estado      TEXT NOT NULL DEFAULT 'pendiente',
  error       TEXT,
  block_number BIGINT,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notificaciones (
  id          SERIAL PRIMARY KEY,
  usuario_id  INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL,
  mensaje     TEXT NOT NULL,
  hoja_vida_id INT REFERENCES hojas_vida(id),
  leida       BOOLEAN NOT NULL DEFAULT FALSE,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Mejoras (auditoría de seguridad y cumplimiento) ──

-- Outbox transaccional: la notificación se inserta en la MISMA transacción que la proyección
-- del evento; un worker la entrega al Buzón Ciudadano con reintentos (entrega al menos una vez).
ALTER TABLE notificaciones ADD COLUMN IF NOT EXISTS buzon_estado TEXT NOT NULL DEFAULT 'pendiente';
ALTER TABLE notificaciones ADD COLUMN IF NOT EXISTS buzon_intentos INT NOT NULL DEFAULT 0;
ALTER TABLE notificaciones ADD COLUMN IF NOT EXISTS buzon_id TEXT;
CREATE INDEX IF NOT EXISTS notificaciones_buzon_idx ON notificaciones(buzon_estado) WHERE buzon_estado = 'pendiente';

-- Aprobación de documentos de Ciudadanía Digital: el garante aprueba su declaración de aval
-- con su identidad digital antes de firmarla con su wallet (doble no repudio: legal + criptográfico).
CREATE TABLE IF NOT EXISTS aprobaciones (
  id            SERIAL PRIMARY KEY,
  usuario_id    INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  hoja_vida_id  INT NOT NULL REFERENCES hojas_vida(id) ON DELETE CASCADE,
  version       INT NOT NULL,
  hash_documento TEXT NOT NULL,                -- hash SHA-256 de la hoja de vida aprobada
  competencias  JSONB NOT NULL,
  competencias_hash TEXT NOT NULL,
  hash_aprobado TEXT NOT NULL,                 -- keccak(hoja, versión, hash CV, competencias): liga con el aval EIP-712
  -- Protocolo oficial del Aprobador (POST /api/solicitudes + notificación al backend)
  id_tramite    UUID UNIQUE NOT NULL,          -- idTramite enviado = requestUuid recibido
  documento     TEXT NOT NULL,                 -- JSON exacto enviado (base64) para poder verificarlo después
  sha256_documento TEXT NOT NULL,              -- hashDocumento / hashDatos
  link          TEXT,                          -- enlace del aprobador donde el ciudadano decide
  estado        TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada | error
  transaction_id TEXT,                         -- registro en la cadena de bloques de Ciudadanía Digital
  codigo_operacion TEXT,
  mensaje       TEXT,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  resuelto_en   TIMESTAMPTZ
);

-- Tokens de Ciudadanía Digital (cifrados AES-256-GCM). Solo en el servidor.
CREATE TABLE IF NOT EXISTS tokens_cd (
  usuario_id   INT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  id_token     TEXT NOT NULL,
  expira       TIMESTAMPTZ NOT NULL
);

-- Certificados Soulbound emitidos (proyección del evento CertificadoEmitido)
CREATE TABLE IF NOT EXISTS certificados (
  token_id      BIGINT PRIMARY KEY,
  hoja_onchain_id BIGINT NOT NULL,
  profesional   TEXT NOT NULL,
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Votos del panel arbitral (proyección de VotoArbitral)
CREATE TABLE IF NOT EXISTS votos_arbitrales (
  hoja_onchain_id BIGINT NOT NULL,
  arbitro       TEXT NOT NULL,
  veredicto     TEXT NOT NULL,
  votos         INT NOT NULL,
  PRIMARY KEY (hoja_onchain_id, arbitro)
);
