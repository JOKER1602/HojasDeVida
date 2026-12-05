import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../app-context";
import { Boton, Card, Vacio, fecha } from "../ui";

export default function Notificaciones() {
  const { version, refrescar } = useApp();
  const [lista, setLista] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/notificaciones").then(setLista); }, [version]);
  return (
    <>
      <h1>Notificaciones</h1>
      <p className="muted" style={{ marginBottom: 20 }}>Invitaciones, contrataciones, evaluaciones y movimientos de fondos (RF16).</p>
      <Card acciones={lista.some((n) => !n.leida) && <Boton variante="secundario" onClick={async () => { await api("/notificaciones/leidas", { method: "POST" }); refrescar(); }}>Marcar todo como leído</Boton>}>
        {lista.length === 0 ? <Vacio>No tienes notificaciones.</Vacio> : (
          <ul className="timeline">
            {lista.map((n) => (
              <li key={n.id} style={{ fontWeight: n.leida ? 400 : 600 }}>
                {n.mensaje}{" "}
                {n.hoja_vida_id && <Link to={`/hojas/${n.hoja_vida_id}`}>Ver hoja</Link>}
                <div className="muted">{fecha(n.creado_en)}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
