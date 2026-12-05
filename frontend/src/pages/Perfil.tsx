import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { mensajeError, reautorizar, sinPermiso, useApp } from "../app-context";
import { Boton, Card, Hash, Vacio, corto, eth, fecha } from "../ui";
import { Sello } from "../iconos";

interface Saldo { saldo: string; fondoCompensacion: string; totalReservado: string; balanceContrato: string }

export default function Perfil({ resumen = false }: { resumen?: boolean }) {
  const { usuario, config, cuenta, conectar, firmante, enviarTx, recargarUsuario, notificar, version, refrescar } = useApp();
  const [saldo, setSaldo] = useState<Saldo | null>(null);
  const [paso, setPaso] = useState<string | null>(null);
  const [certs, setCerts] = useState<any[]>([]);
  const u = usuario!;

  useEffect(() => {
    const w = u.wallet ?? cuenta;
    if (w) api<Saldo>(`/onchain/saldo/${w}`).then(setSaldo).catch(() => setSaldo(null));
    if (u.wallet) api<any[]>(`/certificados/${u.wallet}`).then(setCerts).catch(() => setCerts([]));
  }, [u.wallet, cuenta, version]);

  /** RF02: conectar → firmar desafío → atestación del backend → vincularWallet() on-chain. */
  async function vincular() {
    try {
      const address = cuenta ?? (await conectar());
      if (!address) return;
      setPaso("Firmando el desafío en MetaMask…");
      const { nonce, mensaje } = await api<{ nonce: string; mensaje: string }>("/wallet/desafio", { body: { address } });
      const firmar = async () => (await firmante()).signMessage(mensaje);
      const firma = await firmar().catch(async (e) => {
        if (!sinPermiso(e)) throw e;
        await reautorizar(); // permiso de MetaMask concedido en otra red: reconectar y reintentar
        return firmar();
      });
      setPaso("Verificando la firma en el servidor…");
      const at = await api<{ idCiudadano: string; expira: number; firma: string }>("/wallet/vincular", { body: { address, nonce, firma } });
      setPaso("Registrando el vínculo en la blockchain…");
      const ok = await enviarTx("Vincular wallet", (c) => c.vincularWallet(at.idCiudadano, at.expira, at.firma));
      if (ok) {
        for (let i = 0; i < 8; i++) { await new Promise((r) => setTimeout(r, 1000)); await recargarUsuario(); }
        notificar("ok", "Wallet vinculada a tu identidad");
      }
    } catch (e) {
      notificar("error", mensajeError(e));
    } finally {
      setPaso(null);
      await recargarUsuario();
    }
  }

  const listo = u.wallet && u.walletOnchain;

  return (
    <>
      <h1>{resumen ? `Hola, ${u.nombres}` : "Identidad y wallet"}</h1>
      <p className="muted" style={{ marginBottom: 20 }}>
        {resumen ? "Resumen de tu cuenta en la plataforma." : "Tu identidad de Ciudadanía Digital y la billetera Ethereum vinculada."}
      </p>

      {!listo && (
        <div className="aviso aviso-info">
          <b>Paso pendiente:</b> vincula tu billetera MetaMask para publicar, avalar o contratar.
        </div>
      )}

      <div className="grid-2">
        <Card titulo="Identidad (Ciudadanía Digital)">
          <table className="tabla"><tbody>
            <tr><td className="muted">Nombre</td><td>{u.nombres} {u.apellidos}</td></tr>
            <tr><td className="muted">Documento</td><td>CI {u.ci}</td></tr>
            <tr><td className="muted">Correo</td><td>{u.email ?? "—"}</td></tr>
            <tr><td className="muted">Celular</td><td>{u.celular ?? "—"}</td></tr>
            <tr><td className="muted">ID on-chain</td><td><Hash valor={u.idCiudadano} /> <div className="muted">HMAC del CI: el número real nunca se publica.</div></td></tr>
          </tbody></table>
        </Card>

        <Card titulo="Billetera Ethereum">
          {listo ? (
            <>
              <div className="aviso aviso-ok">Wallet vinculada y confirmada en el contrato.</div>
              <p><span className="muted">Dirección:</span> <Hash valor={u.wallet!} /></p>
              {saldo && (
                <div className="grid-2" style={{ marginTop: 12 }}>
                  <div className="stat"><b>{eth(saldo.saldo)} ETH</b><span>Saldo retirable</span></div>
                  <div className="stat"><b>{eth(saldo.balanceContrato)} ETH</b><span>En custodia del contrato</span></div>
                </div>
              )}
              {saldo && BigInt(saldo.saldo) > 0n && (
                <Boton style={{ marginTop: 12 }} onClick={() => enviarTx("Retirar fondos", (c) => c.retirarFondos()).then(refrescar)}>
                  Retirar {eth(saldo.saldo)} ETH
                </Boton>
              )}
            </>
          ) : (
            <>
              <ol className="muted" style={{ paddingLeft: 18 }}>
                <li>Conecta MetaMask (red {config?.network}, chainId {config?.chainId}).</li>
                <li>Firma un desafío único: demuestra que controlas la wallet (sin costo).</li>
                <li>El servidor emite una atestación y la registras en el contrato.</li>
              </ol>
              {u.wallet && !u.walletOnchain && <p className="muted">Wallet registrada en el servidor ({corto(u.wallet)}), falta confirmarla on-chain.</p>}
              {paso ? <div className="aviso aviso-info"><span className="spinner" /> {paso}</div> : (
                <Boton onClick={vincular}>{cuenta ? `Vincular ${corto(cuenta)}` : "Conectar y vincular MetaMask"}</Boton>
              )}
            </>
          )}
        </Card>
      </div>

      {resumen && listo && (
        <div className="grid-3">
          <Link to="/hojas" className="card"><h3>Postulante</h3><h2>Publicar mi hoja de vida</h2><p className="muted">Registra tu CV, deposita la garantía e invita a tres garantes.</p></Link>
          <Link to="/invitaciones" className="card"><h3>Garante</h3><h2>Avalar a alguien</h2><p className="muted">Revisa las hojas de vida en las que fuiste invitado como garante.</p></Link>
          <Link to="/buscar" className="card"><h3>Empresa</h3><h2>Contratar profesionales</h2><p className="muted">Busca perfiles certificados con avales y garantías.</p></Link>
        </div>
      )}

      {listo && (
        <Card titulo={<>Certificados de competencias <span className="muted" style={{ fontFamily: "var(--f-mono)", fontSize: "0.7rem" }}>ERC-5192 · NO TRANSFERIBLES</span></>}>
          {certs.length === 0 ? <Vacio>Cada contratación satisfactoria te otorga un certificado Soulbound que nadie puede comprar ni transferir.</Vacio> : (
            <div className="grid-2">
              {certs.map((c) => (
                <div key={c.token_id} className="ficha-cert">
                  <Sello centro={`#${c.token_id}`} color="var(--magenta)" texto="CERTIFICADO · SOULBOUND · " />
                  <b>Certificado #{c.token_id}</b>
                  <div className="muted">{c.profesion ?? "Hoja de vida"} · hoja on-chain #{c.hoja_onchain_id}</div>
                  <div className="mono muted">emitido {fecha(c.creado_en)}</div>
                </div>
              ))}
            </div>
          )}
          <p className="muted" style={{ marginTop: 10 }}>
            Cada notificación te llega también como <b>aviso</b> de Ciudadanía Digital (push o correo, en su portal y su app)
            {config?.ciudadania?.avisosUrl && <> — en el entorno simulado, revísalos en <a href={config.ciudadania.avisosUrl} target="_blank" rel="noreferrer">Mis avisos</a></>}.
          </p>
        </Card>
      )}

      {saldo && (
        <Card titulo="Contrato inteligente">
          <div className="grid-3">
            <div className="stat"><b>{eth(saldo.fondoCompensacion)} ETH</b><span>Fondo de compensación disponible</span></div>
            <div className="stat"><b>{eth(saldo.totalReservado)} ETH</b><span>Reservado para recompensas</span></div>
            <div className="stat"><b className="mono" style={{ fontSize: "0.95rem" }}>{corto(config?.address, 6)}</b><span>Dirección del contrato</span></div>
          </div>
        </Card>
      )}
    </>
  );
}
