import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../app-context";
import { Card, Estado, Hash, Vacio, eth } from "../ui";

export default function MisHojas() {
  const { usuario, version } = useApp();
  const [lista, setLista] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/cv/mias").then(setLista); }, [version]);
  const puede = usuario?.wallet && usuario.walletOnchain;
  return (
    <>
      <div className="topbar" style={{ marginBottom: 12 }}>
        <div><h1>Mis hojas de vida</h1><p className="muted">Crea tu CV, regístralo en Ethereum y consigue tres avales.</p></div>
        {puede ? <Link className="btn btn-primario" to="/hojas/nueva" style={{ textDecoration: "none" }}>Nueva hoja de vida</Link>
          : <Link to="/perfil" className="btn btn-secundario" style={{ textDecoration: "none" }}>Primero vincula tu wallet</Link>}
      </div>
      <Card>
        {lista.length === 0 ? <Vacio>Todavía no creaste ninguna hoja de vida.</Vacio> : (
          <div className="tabla-scroll"><table className="tabla">
            <thead><tr><th>#</th><th>Profesión</th><th>Estado</th><th>Versión</th><th>Hash SHA-256</th><th>Garantía</th><th></th></tr></thead>
            <tbody>{lista.map((h) => (
              <tr key={h.id}>
                <td>{h.id}{h.onchain_id && <div className="muted">on-chain #{h.onchain_id}</div>}</td>
                <td>{h.profesion}</td><td><Estado estado={h.estado} /></td><td>v{h.version}</td>
                <td><Hash valor={h.hash} /></td><td>{eth(h.deposito_wei)} ETH</td>
                <td><Link to={`/hojas/${h.id}`}>Gestionar</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
