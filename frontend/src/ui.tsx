import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ethers } from "ethers";
import { useApp } from "./app-context";

export const eth = (wei: string | bigint | null | undefined, dec = 4) => {
  if (wei == null) return "0";
  const n = Number(ethers.formatEther(wei));
  return n.toLocaleString("es-BO", { maximumFractionDigits: dec });
};
export const corto = (a?: string | null, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : "—");
export const fecha = (ts: number | string) =>
  new Date(typeof ts === "number" ? ts * 1000 : ts).toLocaleString("es-BO", { dateStyle: "medium", timeStyle: "short" });

const ESTILO_ESTADO: Record<string, { color: string; etiqueta: string }> = {
  Borrador: { color: "gris", etiqueta: "Borrador (off-chain)" },
  Registrada: { color: "gris", etiqueta: "Registrada" },
  GarantiaDepositada: { color: "azul", etiqueta: "Garantía depositada" },
  PendienteAvales: { color: "ambar", etiqueta: "Pendiente de avales" },
  Certificada: { color: "verde", etiqueta: "Certificada" },
  Contratada: { color: "azul", etiqueta: "Contratada" },
  EnEvaluacion: { color: "ambar", etiqueta: "En evaluación" },
  EnControversia: { color: "rojo", etiqueta: "En controversia" },
  Aprobada: { color: "verde", etiqueta: "Aprobada" },
  NoApta: { color: "gris", etiqueta: "No apta" },
  Fraudulenta: { color: "rojo", etiqueta: "Fraudulenta" },
  Liquidada: { color: "violeta", etiqueta: "Liquidada" },
  Cancelada: { color: "gris", etiqueta: "Cancelada" },
};

export function Estado({ estado }: { estado: string }) {
  const e = ESTILO_ESTADO[estado] ?? { color: "gris", etiqueta: estado };
  return <span className={`badge badge-${e.color}`}>{e.etiqueta}</span>;
}

export function Card({ titulo, children, acciones, className = "" }: { titulo?: ReactNode; children: ReactNode; acciones?: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(titulo || acciones) && (
        <header className="card-header">
          {titulo && <h2>{titulo}</h2>}
          {acciones && <div className="card-acciones">{acciones}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Botón que muestra un estado de carga mientras su acción asíncrona se ejecuta. */
export function Boton({ onClick, children, variante = "primario", ...resto }:
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> & { onClick?: () => unknown; variante?: "primario" | "secundario" | "peligro" | "fantasma" }) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <button
      {...resto}
      className={`btn btn-${variante} ${resto.className ?? ""}`}
      disabled={resto.disabled || ocupado}
      onClick={async () => {
        if (!onClick) return;
        setOcupado(true);
        try { await onClick(); } finally { setOcupado(false); }
      }}
    >
      {ocupado && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

export function Campo({ etiqueta, children, ayuda, error }: { etiqueta: string; children: ReactNode; ayuda?: string; error?: string }) {
  return (
    <label className={`campo${error ? " campo-error" : ""}`}>
      <span>{etiqueta}</span>
      {children}
      {error ? <small className="mensaje-error" role="alert">{error}</small> : ayuda && <small>{ayuda}</small>}
    </label>
  );
}

export function Vacio({ children }: { children: ReactNode }) {
  return <div className="vacio">{children}</div>;
}

export function Hash({ valor, etiqueta }: { valor: string; etiqueta?: string }) {
  const { notificar } = useApp();
  return (
    <button type="button" className="hash" title={valor}
      onClick={() => { navigator.clipboard?.writeText(valor); notificar("info", "Copiado al portapapeles"); }}>
      {etiqueta && <b>{etiqueta} </b>}{corto(valor, 6)}
    </button>
  );
}

const TEXTO_TX: Record<string, string> = {
  firmando: "Confirma en MetaMask…", pendiente: "Esperando confirmación en la red…",
  confirmada: "Confirmada en la blockchain", fallida: "Falló",
};

export function Toasts() {
  const { toasts } = useApp();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tipo === "tx" ? (t.estadoTx === "fallida" ? "error" : t.estadoTx === "confirmada" ? "ok" : "info") : t.tipo}`}>
          {t.tipo === "tx" ? (
            <>
              <div className="toast-titulo">
                {(t.estadoTx === "firmando" || t.estadoTx === "pendiente") && <span className="spinner" aria-hidden />}
                {t.estadoTx === "fallida" ? t.texto : `${t.texto}: ${TEXTO_TX[t.estadoTx!]}`}
              </div>
              {t.hash && <div className="toast-sub mono">tx {corto(t.hash, 8)}</div>}
            </>
          ) : t.texto}
        </div>
      ))}
    </div>
  );
}

/** Aviso cuando MetaMask no está listo para operar con la identidad de la sesión. */
export function AvisoWallet() {
  const { usuario, cuenta, redCorrecta, cuentaCorrecta, conectar, cambiarRed, config } = useApp();
  if (!usuario) return null;
  if (!window.ethereum) return <div className="aviso aviso-error">Necesitas la extensión MetaMask para firmar transacciones.</div>;
  if (!cuenta) return <div className="aviso">MetaMask no está conectado. <Boton variante="secundario" onClick={conectar}>Conectar</Boton></div>;
  if (!redCorrecta) return <div className="aviso">MetaMask está en otra red. <Boton variante="secundario" onClick={cambiarRed}>Cambiar a {config?.network} (chainId {config?.chainId})</Boton></div>;
  if (usuario.wallet && !cuentaCorrecta) {
    return <div className="aviso aviso-error">La cuenta activa en MetaMask ({corto(cuenta)}) no es la vinculada a tu identidad ({corto(usuario.wallet)}). Cámbiala en MetaMask.</div>;
  }
  return null;
}
