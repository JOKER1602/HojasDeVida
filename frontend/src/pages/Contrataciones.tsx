import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../app-context";
import { Card, Estado, Vacio } from "../ui";

export default function Contrataciones() {
  const { version } = useApp();
  const [lista, setLista] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/contrataciones").then(setLista); }, [version]);
  return (
    <>
      <h1>Mis contrataciones</h1>
      <p className="muted" style={{ marginBottom: 20 }}>Profesionales que contrataste: evalúalos antes de que venza el periodo de evaluación.</p>
      <Card>
        {lista.length === 0 ? <Vacio>Aún no contrataste a nadie. <Link to="/buscar">Buscar profesionales</Link></Vacio> : (
          <table className="tabla">
            <thead><tr><th>Profesional</th><th>Profesión</th><th>Estado</th><th></th></tr></thead>
            <tbody>{lista.map((h) => (
              <tr key={h.id}>
                <td><b>{h.nombres} {h.apellidos}</b></td><td>{h.profesion}</td><td><Estado estado={h.estado} /></td>
                <td><Link to={`/hojas/${h.id}`}>{h.estado === "Contratada" ? "Evaluar" : "Ver"}</Link></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
