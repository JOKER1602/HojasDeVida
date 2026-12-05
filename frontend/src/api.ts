export interface DetalleValidacion { campo: string; message: string }

export class ApiError extends Error {
  constructor(message: string, public status: number, public detalles?: DetalleValidacion[]) {
    super(message);
  }
}

export async function api<T = any>(ruta: string, opciones: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api${ruta}`, {
    method: opciones.method ?? (opciones.body ? "POST" : "GET"),
    headers: opciones.body ? { "Content-Type": "application/json" } : undefined,
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
    credentials: "include",
  });
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detalle = Array.isArray(datos.detalles)
      ? ": " + [...new Set(datos.detalles.map((d: any) => d.message))].join("; ")
      : "";
    throw new ApiError((datos.error ?? `Error ${r.status}`) + detalle, r.status, datos.detalles);
  }
  return datos as T;
}

export interface Usuario {
  id: number;
  nombres: string;
  apellidos: string;
  email: string | null;
  celular: string | null;
  ci: string;
  idCiudadano: string;
  wallet: string | null;
  walletOnchain: boolean;
  sub?: string;
}

export interface ConfigRed {
  chainId: number;
  network: string;
  address: string;
  params: Record<string, string> & { arbitros?: string[]; certificado?: string; quorum?: string };
  abi: any[];
  certificadoAbi?: any[] | null;
  rpcActual: string;
  ciudadania?: { simulado: boolean; issuer: string; avisosUrl: string | null };
}

export interface DatosCV {
  personal: {
    nombres: string; apellidos: string; profesion: string; especialidad?: string; ciudad?: string;
    email?: string; telefono?: string; resumen?: string;
  };
  formacion: { titulo: string; institucion: string; anio: number }[];
  experiencia: { empresa: string; cargo: string; anios: number; descripcion?: string }[];
  tecnologias: string[];
  lenguajes: string[];
  habilidades: string[];
  certificaciones: { nombre: string; emisor: string; anio: number }[];
  documentos: { nombre: string; hash: string }[];
  pretensionSalarial: { monto: number; moneda: "BOB" | "USD" };
}

export interface Aval {
  garante: string;
  version: number | null;
  competencias: string[] | null;
  competencias_hash: string | null;
  certificado: boolean;
  monto_wei: string;
  vigente: boolean;
  nombres: string | null;
  apellidos: string | null;
}

export interface HojaVida {
  id: number;
  onchainId: string | null;
  version: number;
  estado: string;
  hash: string;
  integridadOk: boolean;
  contactoOculto?: boolean;
  datos: DatosCV;
  depositoWei: string;
  contratante: string | null;
  postulante: { wallet: string | null; nombres: string; apellidos: string };
  avales: Aval[];
  esDueno: boolean;
  versionPendiente: { version: number; hash: string; datos: DatosCV } | null;
}

export interface HojaOnchain {
  postulante: string; hashDocumento: string; version: number; estado: string; deposito: string;
  custodiaPostulante: string; garantes: string[]; numGarantes: number; avalesCompletos: number;
  limiteCertificacion: number; contratante: string; finEvaluacion: number; finImpugnacion: number;
  finArbitraje: number; resultado: string; evidencia: string; bonoBps: number; bonoReservado: string; aporteBono: string;
  fianza: string; fianzaDe: string; culpables: boolean[];
}
