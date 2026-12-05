import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../app-context";
import { Card, Estado, Vacio, eth } from "../ui";

export default function Invitaciones() {
  const { version } = useApp();
  const [lista, setLista] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/cv/invitaciones").then(setLista); }, [version]);
  return (
    <>
      <h1>Avales solicitados</h1>
      <p className="muted" style={{ marginBottom: 20 }}>Hojas de vida en las que fuiste invitado como garante. Cada aval exige tu firma y un depósito de X/3.</p>
      <Card>
        {lista.length === 0 ? <Vacio>Nadie te invitó como garante todavía.</Vacio> : (
          <table className="tabla">
            <thead><tr><th>Postulante</th><th>Estado</th><th>Tu aval</th><th>Tu garantía</th><th></th></tr></thead>
            <tbody>{lista.map((h) => {
              const vigente = h.certificado && h.version_aval === h.version;
              return (
                <tr key={h.id}>
                  <td><b>{h.nombres} {h.apellidos}</b><div className="muted">{h.profesion} · v{h.version}</div></td>
                  <td><Estado estado={h.estado} /></td>
                  <td>{vigente ? <span className="badge badge-verde">Firmado</span> : h.certificado ? <span className="badge badge-gris">Versión anterior</span> : <span className="badge badge-ambar">Pendiente</span>}</td>
                  <td>{BigInt(h.monto_wei) > 0n ? `${eth(h.monto_wei)} ETH` : <span className="muted">{eth(BigInt(h.deposito_wei) / 3n)} ETH por depositar</span>}</td>
                  <td><Link to={`/hojas/${h.id}`}>{vigente && BigInt(h.monto_wei) > 0n ? "Ver" : "Revisar y avalar"}</Link></td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
