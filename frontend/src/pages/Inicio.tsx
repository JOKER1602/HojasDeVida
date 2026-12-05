import { Sello } from "../iconos";

export default function Inicio({ error }: { error: string | null }) {
  return (
    <div className="portada">
      <div className="portada-izq">
        <Sello className="sello-portada" centro="HV" />
        <div className="sobre">Expediente público · Bolivia · Ethereum</div>
        <h1>Tu hoja de vida, <em>con fe pública.</em></h1>
        <p>
          Tres personas reales responden por tus competencias con su identidad digital y con Ether en garantía.
          Un contrato inteligente custodia los fondos: nadie —ni siquiera quien lo desplegó— puede moverlos fuera de sus reglas.
        </p>
        <div className="beneficios">
          <div className="beneficio"><span className="icono">i.</span><div><b>Identidad, no seudónimos</b>Ingresas con Ciudadanía Digital; tu wallet queda atada a tu CI por una firma. Una persona, una cuenta.</div></div>
          <div className="beneficio"><span className="icono">ii.</span><div><b>Tres avales con dinero en juego</b>Depositas X; cada garante X/3. En custodia: 2X. Si mienten, pierden; si cumples, recuperan.</div></div>
          <div className="beneficio"><span className="icono">iii.</span><div><b>Huella inmutable</b>Solo el SHA-256 de tu CV va a la cadena. Cualquier cambio invalida los avales anteriores.</div></div>
        </div>
        <p className="muted" style={{ fontSize: "0.86rem" }}>
          Sin cuenta: <a href="/verificar">verificar la autenticidad de un documento</a> · <a href="/simulador">simular garantías</a>
        </p>
      </div>
      <div className="portada-der">
        <div className="portada-caja">
          <h2>Ingresar al registro</h2>
          <p className="muted">Te autenticas en Ciudadanía Digital (OpenID Connect + PKCE). Después vinculas tu billetera MetaMask con una firma.</p>
          {error && <div className="aviso aviso-error" style={{ marginTop: 12 }}>{error}</div>}
          <a className="btn btn-cd" style={{ width: "100%", marginTop: 18 }} href="/api/auth/login">
            Ingresar con Ciudadanía Digital →
          </a>
          <p className="muted" style={{ marginTop: 16, fontSize: "0.78rem", borderTop: "1px dotted var(--tinta-3)", paddingTop: 10 }}>
            Entorno académico: proveedor de identidad simulado con el mismo protocolo que AGETIC. Usa solo Ether de prueba (Hardhat / Sepolia).
          </p>
        </div>
      </div>
    </div>
  );
}
