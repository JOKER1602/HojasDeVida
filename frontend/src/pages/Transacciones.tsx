import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../app-context";
import { Card, Hash, Vacio, fecha } from "../ui";

const COLOR: Record<string, string> = { pendiente: "ambar", confirmada: "verde", fallida: "rojo", descartada: "gris" };

export default function Transacciones() {
  const { version, refrescar } = useApp();
  const [txs, setTxs] = useState<any[]>([]);
  const [salud, setSalud] = useState<any>(null);
  useEffect(() => {
    api<any[]>("/tx").then(setTxs);
    api("/salud").then(setSalud).catch(() => null);
  }, [version]);
  // Mientras haya pendientes, refrescar periódicamente
  useEffect(() => {
    if (!txs.some((t) => t.estado === "pendiente")) return;
    const t = setTimeout(refrescar, 2500);
    return () => clearTimeout(t);
  }, [txs, refrescar]);

  return (
    <>
      <h1>Transacciones</h1>
      <p className="muted" style={{ marginBottom: 20 }}>Estado de las transacciones que enviaste, sincronizado con la blockchain (escenario 16).</p>
      {salud && (
        <div className="grid-3" style={{ marginBottom: 18 }}>
          <div className="stat"><b>{salud.bloqueCadena ?? "—"}</b><span>Último bloque de la red</span></div>
          <div className="stat"><b>{salud.bloqueIndexado ?? "—"}</b><span>Último bloque indexado</span></div>
          <div className="stat"><b className="mono" style={{ fontSize: "0.9rem" }}>{salud.rpc}</b><span>Proveedor RPC activo</span></div>
        </div>
      )}
      <Card>
        {txs.length === 0 ? <Vacio>Aún no enviaste transacciones.</Vacio> : (
          <div className="tabla-scroll"><table className="tabla">
            <thead><tr><th>Operación</th><th>Hash</th><th>Estado</th><th>Bloque</th><th>Fecha</th></tr></thead>
            <tbody>{txs.map((t) => (
              <tr key={t.hash}>
                <td>{t.tipo}</td><td><Hash valor={t.hash} /></td>
                <td><span className={`badge badge-${COLOR[t.estado]}`}>{t.estado}</span>{t.error && <div className="muted">{t.error}</div>}</td>
                <td>{t.block_number ?? "—"}</td><td className="muted">{fecha(t.creado_en)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
