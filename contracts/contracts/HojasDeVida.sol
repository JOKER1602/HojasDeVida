// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

interface ICertificado {
    function emitir(address profesional, uint256 hojaId, bytes32 hashDocumento, address contratante)
        external
        returns (uint256);
}

/**
 * @title HojasDeVida
 * @notice Plataforma descentralizada de certificación de competencias profesionales.
 *         Un postulante deposita X ETH y tres garantes depositan X/3 ETH cada uno (total 2X).
 *         El contrato custodia los fondos y los liquida según el resultado de la contratación.
 *
 * Principios de diseño:
 *  - Identidad: solo wallets vinculadas a una identidad de Ciudadanía Digital (atestación EIP-712
 *    firmada por el "registrador" tras el login OIDC). 1 identidad = 1 wallet (anti-Sybil).
 *  - Nadie (registrador, árbitros, desplegador) puede retirar fondos ajenos: no existe función de
 *    administración de fondos y todos los parámetros son inmutables.
 *  - Pull payments: las liquidaciones solo acreditan saldos; cada uno retira con retirarFondos().
 *  - Controversias resueltas por un PANEL de árbitros con quórum (no un único árbitro).
 *  - Recompensas: las financia el contratante; el fondo de compensación solo subsidia hasta el valor
 *    de la tarifa pagada, por lo que una colusión contratante–postulante no puede obtener ganancia.
 *  - Un garante no puede tener más de `maxAvalesActivos` avales con fondos en custodia a la vez.
 */
contract HojasDeVida is ReentrancyGuard, EIP712 {
    // ---------------------------------------------------------------------
    // Tipos
    // ---------------------------------------------------------------------

    enum EstadoHojaVida {
        Registrada,
        GarantiaDepositada,
        PendienteAvales,
        Certificada,
        Contratada,
        EnEvaluacion,
        EnControversia,
        Aprobada,
        NoApta,
        Fraudulenta,
        Liquidada,
        Cancelada
    }

    enum Resultado {
        Ninguno,
        Satisfactoria,
        NoApta,
        Fraude,
        SinEvaluacion
    }

    enum TipoMovimiento {
        Registro,
        Actualizacion,
        DepositoInicial,
        Invitacion,
        Certificacion,
        DepositoAval,
        PerfilCertificado,
        Contratacion,
        Evaluacion,
        Impugnacion,
        Resolucion,
        Liberacion,
        Penalizacion,
        Cancelacion,
        Vencimiento,
        VotoArbitral,
        Reemplazo,
        CertificadoEmitido
    }

    struct Aval {
        uint32 version; // versión de la hoja de vida que avaló
        bool certificado; // firmó la declaración para esa versión
        bytes32 competencias; // hash de la lista de competencias respaldadas
        uint256 monto; // ETH en custodia de este garante
    }

    struct HojaVida {
        address postulante;
        bytes32 hashDocumento; // SHA-256 del CV (JSON canónico)
        uint32 version;
        EstadoHojaVida estado;
        uint256 deposito; // X definido por el postulante
        uint256 custodiaPostulante; // ETH del postulante aún en custodia (0 o X)
        address[3] garantes;
        uint8 numGarantes;
        uint8 avalesCompletos;
        uint64 limiteCertificacion;
        address contratante;
        uint64 finEvaluacion;
        uint64 finImpugnacion;
        uint64 finArbitraje;
        Resultado resultado;
        bytes32 evidencia;
        uint16 bonoBps;
        uint256 bonoReservado; // recompensa total reservada (aporte + subsidio)
        uint256 aporteBono; // parte de la recompensa aportada por el contratante
        uint256 fianza;
        address fianzaDe;
        bool[4] culpables; // [postulante, garante1, garante2, garante3]
    }

    struct Movimiento {
        TipoMovimiento tipo;
        address actor;
        uint256 monto;
        uint64 fecha;
    }

    struct Parametros {
        address registrador;
        address[] arbitros;
        uint8 quorum;
        address certificado; // contrato Soulbound (address(0) = desactivado)
        uint256 depositoMinimo;
        uint256 tarifaContratacion;
        uint256 fianzaDenuncia;
        uint64 plazoCertificacion;
        uint64 plazoEvaluacionMin;
        uint64 plazoEvaluacionMax;
        uint64 plazoImpugnacion;
        uint64 plazoArbitraje;
        uint16 maxBonoBps;
        uint8 maxAvalesActivos;
    }

    // ---------------------------------------------------------------------
    // Constantes y parámetros inmutables
    // ---------------------------------------------------------------------

    bytes32 public constant VINCULO_TYPEHASH =
        keccak256("VinculoIdentidad(address wallet,bytes32 idCiudadano,uint256 expira)");
    bytes32 public constant AVAL_TYPEHASH =
        keccak256("AvalCompetencias(uint256 hojaId,uint32 version,bytes32 hashDocumento,bytes32 competencias)");
    uint16 public constant BPS = 10_000;

    address public immutable registrador; // backend que verifica Ciudadanía Digital
    uint8 public immutable quorum; // votos idénticos necesarios para resolver
    ICertificado public immutable certificado;
    uint256 public immutable depositoMinimo;
    uint256 public immutable tarifaContratacion; // la paga el contratante → fondo de compensación
    uint256 public immutable fianzaDenuncia; // fianza para denunciar fraude o impugnar
    uint64 public immutable plazoCertificacion;
    uint64 public immutable plazoEvaluacionMin;
    uint64 public immutable plazoEvaluacionMax;
    uint64 public immutable plazoImpugnacion;
    uint64 public immutable plazoArbitraje;
    uint16 public immutable maxBonoBps; // 10000 = devolución del doble
    uint8 public immutable maxAvalesActivos;

    address[] private _arbitros;
    mapping(address => bool) public esArbitro;

    // ---------------------------------------------------------------------
    // Estado
    // ---------------------------------------------------------------------

    mapping(address => bytes32) public identidadDe; // wallet → hash de identidad
    mapping(bytes32 => address) public walletDe; // hash de identidad → wallet

    uint256 public totalHojasVida;
    mapping(uint256 => HojaVida) private _hojas;
    mapping(uint256 => mapping(address => Aval)) public avales;
    mapping(uint256 => mapping(address => bool)) public esGarante;
    mapping(uint256 => Movimiento[]) private _historial;
    mapping(address => uint8) public avalesActivos; // avales con fondos en custodia por garante

    // Votación arbitral: hoja → árbitro → ya votó; hoja → hash del voto → conteo
    mapping(uint256 => mapping(address => bool)) public votoEmitido;
    mapping(uint256 => mapping(bytes32 => uint8)) public conteoVotos;

    mapping(address => uint256) public saldos; // pull payments
    uint256 public fondoCompensacion; // disponible
    uint256 public totalReservado; // recompensas reservadas por contrataciones activas

    // ---------------------------------------------------------------------
    // Eventos
    // ---------------------------------------------------------------------

    event WalletVinculada(address indexed wallet, bytes32 indexed idCiudadano);
    event HojaVidaRegistrada(uint256 indexed id, address indexed postulante, bytes32 hashDocumento);
    event HojaVidaActualizada(uint256 indexed id, uint32 version, bytes32 hashDocumento);
    event EstadoCambiado(uint256 indexed id, EstadoHojaVida anterior, EstadoHojaVida nuevo);
    event GarantiaDepositada(uint256 indexed id, address indexed postulante, uint256 monto);
    event GaranteInvitado(uint256 indexed id, address indexed garante);
    event GaranteReemplazado(uint256 indexed id, address indexed anterior, address indexed nuevo);
    event CompetenciasCertificadas(uint256 indexed id, address indexed garante, uint32 version, bytes32 competencias);
    event AvalRegistrado(uint256 indexed id, address indexed garante, uint256 monto);
    event HojaVidaCertificada(uint256 indexed id, uint32 version);
    event ProfesionalContratado(uint256 indexed id, address indexed contratante);
    event ProfesionalEvaluado(uint256 indexed id, Resultado resultado, bytes32 evidencia);
    event EvaluacionImpugnada(uint256 indexed id, address indexed impugnador, bytes32 evidencia);
    event VotoArbitral(uint256 indexed id, address indexed arbitro, Resultado veredicto, uint8 votos);
    event ControversiaResuelta(uint256 indexed id, Resultado veredicto);
    event GarantiaLiberada(uint256 indexed id, address indexed beneficiario, uint256 monto);
    event PenalizacionEjecutada(uint256 indexed id, address indexed participante, uint256 monto);
    event CertificadoEmitido(uint256 indexed id, address indexed profesional, uint256 tokenId);
    event FondoFinanciado(address indexed aportante, uint256 monto);
    event FondosRetirados(address indexed beneficiario, uint256 monto);

    // ---------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------

    constructor(Parametros memory p) EIP712("HojasDeVida", "1") {
        require(p.registrador != address(0), "Registrador invalido");
        require(p.arbitros.length > 0 && p.arbitros.length <= 7, "Panel de arbitros invalido");
        require(p.quorum > 0 && p.quorum <= p.arbitros.length, "Quorum invalido");
        require(p.depositoMinimo > 0 && p.depositoMinimo % 3 == 0, "Deposito minimo invalido");
        require(p.plazoEvaluacionMin > 0 && p.plazoEvaluacionMin <= p.plazoEvaluacionMax, "Plazos invalidos");
        require(p.maxBonoBps <= BPS && p.maxAvalesActivos > 0, "Parametros invalidos");
        for (uint256 i = 0; i < p.arbitros.length; i++) {
            address a = p.arbitros[i];
            require(a != address(0) && a != p.registrador && !esArbitro[a], "Arbitro invalido");
            esArbitro[a] = true;
        }
        _arbitros = p.arbitros;
        registrador = p.registrador;
        quorum = p.quorum;
        certificado = ICertificado(p.certificado);
        depositoMinimo = p.depositoMinimo;
        tarifaContratacion = p.tarifaContratacion;
        fianzaDenuncia = p.fianzaDenuncia;
        plazoCertificacion = p.plazoCertificacion;
        plazoEvaluacionMin = p.plazoEvaluacionMin;
        plazoEvaluacionMax = p.plazoEvaluacionMax;
        plazoImpugnacion = p.plazoImpugnacion;
        plazoArbitraje = p.plazoArbitraje;
        maxBonoBps = p.maxBonoBps;
        maxAvalesActivos = p.maxAvalesActivos;
    }

    // ---------------------------------------------------------------------
    // Modificadores
    // ---------------------------------------------------------------------

    modifier soloVerificado() {
        require(identidadDe[msg.sender] != bytes32(0), "Identidad no verificada");
        _;
    }

    modifier existe(uint256 id) {
        require(id > 0 && id <= totalHojasVida, "Hoja de vida inexistente");
        _;
    }

    modifier soloPostulante(uint256 id) {
        require(_hojas[id].postulante == msg.sender, "Solo el postulante");
        _;
    }

    function _rolNeutral(address a) private view returns (bool) {
        return a != registrador && !esArbitro[a];
    }

    // ---------------------------------------------------------------------
    // Identidad (RF01, RF02)
    // ---------------------------------------------------------------------

    /**
     * @notice Vincula msg.sender con una identidad verificada por Ciudadanía Digital.
     *         La atestación incluye la wallet: no sirve para vincular una billetera ajena.
     */
    function vincularWallet(bytes32 idCiudadano, uint256 expira, bytes calldata firmaRegistrador) external {
        require(idCiudadano != bytes32(0), "Identidad invalida");
        require(block.timestamp <= expira, "Atestacion expirada");
        require(identidadDe[msg.sender] == bytes32(0), "Wallet ya vinculada");
        require(walletDe[idCiudadano] == address(0), "Identidad ya vinculada a otra wallet");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(VINCULO_TYPEHASH, msg.sender, idCiudadano, expira)));
        require(ECDSA.recover(digest, firmaRegistrador) == registrador, "Atestacion invalida");
        identidadDe[msg.sender] = idCiudadano;
        walletDe[idCiudadano] = msg.sender;
        emit WalletVinculada(msg.sender, idCiudadano);
    }

    // ---------------------------------------------------------------------
    // Hoja de vida (RF03, RF04, RF05)
    // ---------------------------------------------------------------------

    function registrarHojaVida(bytes32 hashDocumento) external soloVerificado returns (uint256 id) {
        require(hashDocumento != bytes32(0), "Hash invalido");
        require(_rolNeutral(msg.sender), "Rol no permitido");
        id = ++totalHojasVida;
        HojaVida storage hv = _hojas[id];
        hv.postulante = msg.sender;
        hv.hashDocumento = hashDocumento;
        hv.version = 1;
        _registrar(id, TipoMovimiento.Registro, msg.sender, 0);
        emit HojaVidaRegistrada(id, msg.sender, hashDocumento);
    }

    /**
     * @notice Publica una nueva versión del CV. Los avales anteriores dejan de valer y los
     *         depósitos de los garantes se les devuelven (escenario 7).
     */
    function actualizarHojaVida(uint256 id, bytes32 nuevoHash) external existe(id) soloPostulante(id) {
        HojaVida storage hv = _hojas[id];
        require(nuevoHash != bytes32(0) && nuevoHash != hv.hashDocumento, "Hash invalido");
        require(uint8(hv.estado) <= uint8(EstadoHojaVida.Certificada), "No se puede modificar en este estado");
        hv.version += 1;
        hv.hashDocumento = nuevoHash;
        hv.avalesCompletos = 0;
        for (uint256 i = 0; i < hv.numGarantes; i++) {
            address g = hv.garantes[i];
            _acreditar(id, g, _liberarAval(id, g));
            avales[id][g].certificado = false;
        }
        _setEstado(id, _estadoPreCertificacion(hv));
        _registrar(id, TipoMovimiento.Actualizacion, msg.sender, 0);
        emit HojaVidaActualizada(id, hv.version, nuevoHash);
        emit HojaVidaRegistrada(id, msg.sender, nuevoHash);
    }

    /// @notice Depósito inicial X del postulante (múltiplo de 3 wei para que X/3 sea exacto).
    function depositarGarantia(uint256 id) external payable existe(id) soloPostulante(id) {
        HojaVida storage hv = _hojas[id];
        require(hv.estado == EstadoHojaVida.Registrada, "Estado invalido");
        require(msg.value >= depositoMinimo, "Deposito insuficiente");
        require(msg.value % 3 == 0, "El deposito debe ser multiplo de 3 wei");
        hv.deposito = msg.value;
        hv.custodiaPostulante = msg.value;
        hv.limiteCertificacion = uint64(block.timestamp) + plazoCertificacion;
        _setEstado(id, _estadoPreCertificacion(hv));
        _registrar(id, TipoMovimiento.DepositoInicial, msg.sender, msg.value);
        emit GarantiaDepositada(id, msg.sender, msg.value);
    }

    // ---------------------------------------------------------------------
    // Garantes (RF06, RF07, RF08, RF09)
    // ---------------------------------------------------------------------

    function _validarGarante(uint256 id, HojaVida storage hv, address garante) private view {
        require(identidadDe[garante] != bytes32(0), "Garante sin identidad verificada");
        require(garante != hv.postulante, "No puede avalarse a si mismo");
        require(_rolNeutral(garante), "Rol no permitido");
        require(!esGarante[id][garante], "Garante ya invitado");
    }

    function invitarGarante(uint256 id, address garante) external existe(id) soloPostulante(id) {
        HojaVida storage hv = _hojas[id];
        require(
            hv.estado == EstadoHojaVida.Registrada || hv.estado == EstadoHojaVida.GarantiaDepositada,
            "Estado invalido"
        );
        require(hv.numGarantes < 3, "Ya hay tres garantes");
        _validarGarante(id, hv, garante);
        esGarante[id][garante] = true;
        hv.garantes[hv.numGarantes] = garante;
        hv.numGarantes += 1;
        _setEstado(id, _estadoPreCertificacion(hv));
        _registrar(id, TipoMovimiento.Invitacion, garante, 0);
        emit GaranteInvitado(id, garante);
    }

    /**
     * @notice Reemplaza a un garante que no responde (o que el postulante ya no quiere) antes de la
     *         certificación. Si había depositado, su depósito se le devuelve.
     */
    function reemplazarGarante(uint256 id, address anterior, address nuevo) external existe(id) soloPostulante(id) {
        HojaVida storage hv = _hojas[id];
        require(uint8(hv.estado) <= uint8(EstadoHojaVida.PendienteAvales), "Estado invalido");
        require(esGarante[id][anterior], "No es garante");
        _validarGarante(id, hv, nuevo);
        uint256 i = 0;
        while (hv.garantes[i] != anterior) i++;
        uint256 monto = _liberarAval(id, anterior);
        if (monto > 0) {
            hv.avalesCompletos -= 1;
            _acreditar(id, anterior, monto);
        }
        delete avales[id][anterior];
        esGarante[id][anterior] = false;
        esGarante[id][nuevo] = true;
        hv.garantes[i] = nuevo;
        _registrar(id, TipoMovimiento.Reemplazo, nuevo, 0);
        emit GaranteReemplazado(id, anterior, nuevo);
        emit GaranteInvitado(id, nuevo);
    }

    /// @notice El garante registra su aval firmado (EIP-712) sobre la versión y el hash actuales.
    function certificarCompetencias(uint256 id, bytes32 competencias, bytes calldata firma) external existe(id) {
        HojaVida storage hv = _hojas[id];
        require(esGarante[id][msg.sender], "No es garante invitado");
        require(hv.estado == EstadoHojaVida.PendienteAvales, "Estado invalido");
        require(competencias != bytes32(0), "Competencias invalidas");
        Aval storage a = avales[id][msg.sender];
        require(!(a.certificado && a.version == hv.version), "Ya avalo esta version");
        bytes32 digest = _hashTypedDataV4(
            keccak256(abi.encode(AVAL_TYPEHASH, id, hv.version, hv.hashDocumento, competencias))
        );
        require(ECDSA.recover(digest, firma) == msg.sender, "Firma de aval invalida");
        a.version = hv.version;
        a.certificado = true;
        a.competencias = competencias;
        _registrar(id, TipoMovimiento.Certificacion, msg.sender, 0);
        emit CompetenciasCertificadas(id, msg.sender, hv.version, competencias);
    }

    /// @notice Depósito X/3 del garante. Con el tercero el perfil queda Certificado.
    function depositarAval(uint256 id) external payable existe(id) {
        HojaVida storage hv = _hojas[id];
        require(esGarante[id][msg.sender], "No es garante invitado");
        require(hv.estado == EstadoHojaVida.PendienteAvales, "Estado invalido");
        Aval storage a = avales[id][msg.sender];
        require(a.certificado && a.version == hv.version, "Debe certificar antes de depositar");
        require(a.monto == 0, "Aval ya depositado");
        require(msg.value == hv.deposito / 3, "Monto de aval incorrecto");
        require(avalesActivos[msg.sender] < maxAvalesActivos, "Limite de avales activos alcanzado");
        avalesActivos[msg.sender] += 1;
        a.monto = msg.value;
        hv.avalesCompletos += 1;
        _registrar(id, TipoMovimiento.DepositoAval, msg.sender, msg.value);
        emit AvalRegistrado(id, msg.sender, msg.value);
        if (hv.avalesCompletos == 3 && validarCertificacion(id)) {
            _setEstado(id, EstadoHojaVida.Certificada);
            _registrar(id, TipoMovimiento.PerfilCertificado, address(this), 0);
            emit HojaVidaCertificada(id, hv.version);
        }
    }

    /// @notice true si existen tres avales válidos (firmados y depositados) para la versión actual.
    function validarCertificacion(uint256 id) public view existe(id) returns (bool) {
        HojaVida storage hv = _hojas[id];
        if (hv.numGarantes != 3 || hv.custodiaPostulante == 0) return false;
        for (uint256 i = 0; i < 3; i++) {
            Aval storage a = avales[id][hv.garantes[i]];
            if (!a.certificado || a.version != hv.version || a.monto != hv.deposito / 3) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------------
    // Contratación y evaluación (RF11, RF12, RF13)
    // ---------------------------------------------------------------------

    /// @notice Aporte voluntario al fondo de compensación.
    function financiarFondo() public payable {
        require(msg.value > 0, "Monto invalido");
        fondoCompensacion += msg.value;
        emit FondoFinanciado(msg.sender, msg.value);
    }

    receive() external payable {
        financiarFondo();
    }

    /**
     * @param plazoEvaluacion segundos de periodo de evaluación.
     * @param bonoBps recompensa para los participantes si la contratación es satisfactoria
     *        (10000 = devolución del doble). msg.value = tarifa + aporte del contratante.
     *        El fondo de compensación cubre el resto, pero como máximo el valor de la tarifa:
     *        así una colusión no puede ganar dinero del fondo. Si el fondo no alcanza, se rechaza.
     */
    function contratarProfesional(uint256 id, uint64 plazoEvaluacion, uint16 bonoBps)
        external
        payable
        existe(id)
        soloVerificado
    {
        HojaVida storage hv = _hojas[id];
        require(hv.estado == EstadoHojaVida.Certificada, "Hoja de vida no certificada");
        require(validarCertificacion(id), "Avales incompletos");
        require(msg.sender != hv.postulante && !esGarante[id][msg.sender], "Conflicto de interes");
        require(_rolNeutral(msg.sender), "Rol no permitido");
        require(msg.value >= tarifaContratacion, "Tarifa de contratacion incorrecta");
        require(plazoEvaluacion >= plazoEvaluacionMin && plazoEvaluacion <= plazoEvaluacionMax, "Plazo invalido");
        require(bonoBps <= maxBonoBps, "Bono excede el maximo");

        uint256 bono = _bonoTotal(hv, bonoBps);
        uint256 aporte = msg.value - tarifaContratacion;
        require(aporte <= bono, "Aporte excede la recompensa");
        uint256 subsidio = bono - aporte;
        fondoCompensacion += tarifaContratacion;
        require(subsidio <= fondoCompensacion, "Recompensa supera saldo disponible");
        require(subsidio <= tarifaContratacion, "Subsidio del fondo excede la tarifa");
        fondoCompensacion -= subsidio;
        totalReservado += bono;

        hv.bonoBps = bonoBps;
        hv.bonoReservado = bono;
        hv.aporteBono = aporte;
        hv.contratante = msg.sender;
        hv.finEvaluacion = uint64(block.timestamp) + plazoEvaluacion;
        hv.resultado = Resultado.Ninguno;
        _setEstado(id, EstadoHojaVida.Contratada);
        _registrar(id, TipoMovimiento.Contratacion, msg.sender, msg.value);
        emit ProfesionalContratado(id, msg.sender);
    }

    /**
     * @notice Resultado de la evaluación.
     *  - Satisfactoria → Aprobada.
     *  - NoApta → EnEvaluacion: los participantes pueden impugnar durante plazoImpugnacion.
     *  - Fraude → EnControversia: el contratante NO decide solo; deposita fianza y evidencia.
     */
    function evaluarProfesional(uint256 id, Resultado resultado, bytes32 evidencia) external payable existe(id) {
        HojaVida storage hv = _hojas[id];
        require(msg.sender == hv.contratante, "Solo el contratante");
        require(hv.estado == EstadoHojaVida.Contratada, "Estado invalido");
        require(block.timestamp <= hv.finEvaluacion, "Periodo de evaluacion vencido");
        hv.resultado = resultado;
        hv.evidencia = evidencia;

        if (resultado == Resultado.Satisfactoria) {
            require(msg.value == 0, "No se requiere pago");
            _setEstado(id, EstadoHojaVida.Aprobada);
        } else if (resultado == Resultado.NoApta) {
            require(msg.value == 0, "No se requiere pago");
            hv.finImpugnacion = uint64(block.timestamp) + plazoImpugnacion;
            _setEstado(id, EstadoHojaVida.EnEvaluacion);
        } else if (resultado == Resultado.Fraude) {
            require(evidencia != bytes32(0), "Se requiere evidencia");
            require(msg.value == fianzaDenuncia, "Fianza de denuncia incorrecta");
            hv.fianza = msg.value;
            hv.fianzaDe = msg.sender;
            hv.finArbitraje = uint64(block.timestamp) + plazoArbitraje;
            _setEstado(id, EstadoHojaVida.EnControversia);
        } else {
            revert("Resultado invalido");
        }
        _registrar(id, TipoMovimiento.Evaluacion, msg.sender, msg.value);
        emit ProfesionalEvaluado(id, resultado, evidencia);
    }

    /// @notice El postulante o un garante impugnan una evaluación NoApta.
    function impugnarEvaluacion(uint256 id, bytes32 evidencia) external payable existe(id) {
        HojaVida storage hv = _hojas[id];
        require(msg.sender == hv.postulante || esGarante[id][msg.sender], "No es participante");
        require(hv.estado == EstadoHojaVida.EnEvaluacion, "Estado invalido");
        require(block.timestamp <= hv.finImpugnacion, "Plazo de impugnacion vencido");
        require(evidencia != bytes32(0), "Se requiere evidencia");
        require(msg.value == fianzaDenuncia, "Fianza de impugnacion incorrecta");
        hv.fianza = msg.value;
        hv.fianzaDe = msg.sender;
        hv.finArbitraje = uint64(block.timestamp) + plazoArbitraje;
        _setEstado(id, EstadoHojaVida.EnControversia);
        _registrar(id, TipoMovimiento.Impugnacion, msg.sender, msg.value);
        emit EvaluacionImpugnada(id, msg.sender, evidencia);
    }

    /**
     * @notice Voto de un árbitro del panel. Cuando `quorum` árbitros emiten el MISMO veredicto
     *         (incluida la lista de culpables), la controversia se resuelve.
     * @param culpables [postulante, garante1, garante2, garante3] (solo si veredicto = Fraude).
     */
    function resolverControversia(uint256 id, Resultado veredicto, bool[4] calldata culpables) external existe(id) {
        HojaVida storage hv = _hojas[id];
        require(esArbitro[msg.sender], "Solo un arbitro del panel");
        require(hv.estado == EstadoHojaVida.EnControversia, "Estado invalido");
        require(!votoEmitido[id][msg.sender], "Ya voto");
        require(
            veredicto == Resultado.Satisfactoria || veredicto == Resultado.NoApta || veredicto == Resultado.Fraude,
            "Veredicto invalido"
        );
        bool[4] memory c = culpables;
        if (veredicto == Resultado.Fraude) {
            require(c[0] || c[1] || c[2] || c[3], "Indique culpables");
        } else {
            c = [false, false, false, false];
        }
        votoEmitido[id][msg.sender] = true;
        bytes32 clave = keccak256(abi.encode(veredicto, c));
        uint8 votos = ++conteoVotos[id][clave];
        _registrar(id, TipoMovimiento.VotoArbitral, msg.sender, votos);
        emit VotoArbitral(id, msg.sender, veredicto, votos);
        if (votos >= quorum) _aplicarResolucion(id, hv, veredicto, c);
    }

    function _aplicarResolucion(uint256 id, HojaVida storage hv, Resultado veredicto, bool[4] memory c) private {
        // La fianza se devuelve si la denuncia/impugnación era fundada; si no, va al fondo
        // (nunca al evaluador, para no incentivar denuncias falsas).
        bool fundada = hv.fianzaDe == hv.contratante
            ? veredicto == Resultado.Fraude
            : veredicto == Resultado.Satisfactoria;
        uint256 fianza = hv.fianza;
        hv.fianza = 0;
        if (fianza > 0) {
            if (fundada) _acreditar(id, hv.fianzaDe, fianza);
            else fondoCompensacion += fianza;
        }
        if (veredicto != Resultado.Satisfactoria) _liberarBono(id, hv);

        if (veredicto == Resultado.Fraude) {
            hv.culpables = c;
            _setEstado(id, EstadoHojaVida.Fraudulenta);
        } else if (veredicto == Resultado.Satisfactoria) {
            _setEstado(id, EstadoHojaVida.Aprobada);
        } else {
            _setEstado(id, EstadoHojaVida.NoApta);
        }
        hv.resultado = veredicto;
        _registrar(id, TipoMovimiento.Resolucion, address(this), 0);
        emit ControversiaResuelta(id, veredicto);
    }

    // ---------------------------------------------------------------------
    // Liquidación (RF14, RF17)
    // ---------------------------------------------------------------------

    /// @notice Aprobada → devolución + recompensa + certificado. NoApta → devolución.
    function liberarGarantias(uint256 id) external existe(id) {
        HojaVida storage hv = _hojas[id];
        require(
            hv.estado == EstadoHojaVida.Aprobada || hv.estado == EstadoHojaVida.NoApta,
            "Estado invalido para liberar"
        );
        bool aprobada = hv.estado == EstadoHojaVida.Aprobada;
        if (!aprobada) _liberarBono(id, hv);
        _reembolsarTodos(id, aprobada);
        _setEstado(id, EstadoHojaVida.Liquidada);
        if (aprobada && address(certificado) != address(0)) {
            uint256 tokenId = certificado.emitir(hv.postulante, id, hv.hashDocumento, hv.contratante);
            _registrar(id, TipoMovimiento.CertificadoEmitido, hv.postulante, tokenId);
            emit CertificadoEmitido(id, hv.postulante, tokenId);
        }
    }

    /// @notice Fraude demostrado: culpables pierden su depósito (→ fondo), inocentes recuperan.
    function ejecutarPenalizacion(uint256 id) external existe(id) {
        HojaVida storage hv = _hojas[id];
        require(hv.estado == EstadoHojaVida.Fraudulenta, "No hay fraude declarado");
        uint256 m = hv.custodiaPostulante;
        hv.custodiaPostulante = 0;
        if (hv.culpables[0]) _penalizar(id, hv.postulante, m);
        else _acreditar(id, hv.postulante, m);
        for (uint256 i = 0; i < 3; i++) {
            address g = hv.garantes[i];
            uint256 mg = _liberarAval(id, g);
            if (hv.culpables[i + 1]) _penalizar(id, g, mg);
            else _acreditar(id, g, mg);
        }
        _setEstado(id, EstadoHojaVida.Liquidada);
    }

    /// @notice El postulante retira su CV antes de ser contratado: todos recuperan su depósito.
    function cancelarHojaVida(uint256 id) external existe(id) soloPostulante(id) {
        HojaVida storage hv = _hojas[id];
        require(uint8(hv.estado) <= uint8(EstadoHojaVida.Certificada), "No se puede cancelar en este estado");
        _reembolsarTodos(id, false);
        _setEstado(id, EstadoHojaVida.Cancelada);
        _registrar(id, TipoMovimiento.Cancelacion, msg.sender, 0);
    }

    /// @notice El contratante cancela la contratación: garantías y aporte devueltos; la tarifa no.
    function cancelarContratacion(uint256 id) external existe(id) {
        HojaVida storage hv = _hojas[id];
        require(msg.sender == hv.contratante, "Solo el contratante");
        require(hv.estado == EstadoHojaVida.Contratada, "Estado invalido");
        _liberarBono(id, hv);
        _reembolsarTodos(id, false);
        _setEstado(id, EstadoHojaVida.Cancelada);
        _registrar(id, TipoMovimiento.Cancelacion, msg.sender, 0);
    }

    /**
     * @notice Reglas de vencimiento, ejecutables por cualquiera (RF17):
     *  - Certificación abandonada → Cancelada + devolución.
     *  - Contratada sin evaluación al vencer el periodo → devolución sin recompensa.
     *  - NoApta sin impugnación al vencer el plazo → devolución.
     *  - Controversia sin quórum al vencer el plazo de arbitraje → devolución total + fianza.
     */
    function aplicarVencimiento(uint256 id) external existe(id) {
        HojaVida storage hv = _hojas[id];
        EstadoHojaVida e = hv.estado;
        uint256 ahora = block.timestamp;
        if (
            (e == EstadoHojaVida.GarantiaDepositada || e == EstadoHojaVida.PendienteAvales) &&
            ahora > hv.limiteCertificacion
        ) {
            _reembolsarTodos(id, false);
            _setEstado(id, EstadoHojaVida.Cancelada);
        } else if (
            (e == EstadoHojaVida.Contratada && ahora > hv.finEvaluacion) ||
            (e == EstadoHojaVida.EnEvaluacion && ahora > hv.finImpugnacion) ||
            (e == EstadoHojaVida.EnControversia && ahora > hv.finArbitraje)
        ) {
            if (e == EstadoHojaVida.Contratada) hv.resultado = Resultado.SinEvaluacion;
            uint256 fianza = hv.fianza;
            hv.fianza = 0;
            if (fianza > 0) _acreditar(id, hv.fianzaDe, fianza);
            _liberarBono(id, hv);
            _reembolsarTodos(id, false);
            _setEstado(id, EstadoHojaVida.Liquidada);
        } else {
            revert("Sin vencimiento aplicable");
        }
        _registrar(id, TipoMovimiento.Vencimiento, msg.sender, 0);
    }

    /// @notice Retiro de saldos acreditados (pull payment). Protegido contra reentrancy y doble retiro.
    function retirarFondos() external nonReentrant {
        uint256 monto = saldos[msg.sender];
        require(monto > 0, "Sin saldo disponible");
        saldos[msg.sender] = 0; // efectos antes de la interacción
        (bool ok, ) = payable(msg.sender).call{value: monto}("");
        require(ok, "Transferencia fallida");
        emit FondosRetirados(msg.sender, monto);
    }

    // ---------------------------------------------------------------------
    // Consultas (RF15)
    // ---------------------------------------------------------------------

    function consultarHistorial(uint256 id) external view existe(id) returns (Movimiento[] memory) {
        return _historial[id];
    }

    function obtenerHojaVida(uint256 id) external view existe(id) returns (HojaVida memory) {
        return _hojas[id];
    }

    function arbitros() external view returns (address[] memory) {
        return _arbitros;
    }

    // ---------------------------------------------------------------------
    // Internas
    // ---------------------------------------------------------------------

    function _estadoPreCertificacion(HojaVida storage hv) private view returns (EstadoHojaVida) {
        if (hv.custodiaPostulante == 0) return EstadoHojaVida.Registrada;
        if (hv.numGarantes < 3) return EstadoHojaVida.GarantiaDepositada;
        return EstadoHojaVida.PendienteAvales;
    }

    function _bonoTotal(HojaVida storage hv, uint16 bonoBps) private view returns (uint256) {
        return (hv.deposito * bonoBps) / BPS + 3 * (((hv.deposito / 3) * bonoBps) / BPS);
    }

    /// Saca de custodia el aval de un garante y libera su cupo de avales activos.
    function _liberarAval(uint256 id, address g) private returns (uint256 monto) {
        Aval storage a = avales[id][g];
        monto = a.monto;
        if (monto > 0) {
            a.monto = 0;
            avalesActivos[g] -= 1;
        }
    }

    /// Cancela la recompensa reservada: el aporte vuelve al contratante, el subsidio al fondo.
    function _liberarBono(uint256 id, HojaVida storage hv) private {
        uint256 bono = hv.bonoReservado;
        if (bono == 0) return;
        uint256 aporte = hv.aporteBono;
        hv.bonoReservado = 0;
        hv.aporteBono = 0;
        totalReservado -= bono;
        fondoCompensacion += bono - aporte;
        _acreditar(id, hv.contratante, aporte);
    }

    function _reembolsarTodos(uint256 id, bool conBono) private {
        HojaVida storage hv = _hojas[id];
        uint16 bps = conBono ? hv.bonoBps : 0;
        uint256 bonoPagado;
        uint256 m = hv.custodiaPostulante;
        if (m > 0) {
            hv.custodiaPostulante = 0;
            uint256 b = (m * bps) / BPS;
            bonoPagado += b;
            _acreditar(id, hv.postulante, m + b);
        }
        for (uint256 i = 0; i < hv.numGarantes; i++) {
            address g = hv.garantes[i];
            uint256 mg = _liberarAval(id, g);
            if (mg > 0) {
                uint256 b = (mg * bps) / BPS;
                bonoPagado += b;
                _acreditar(id, g, mg + b);
            }
        }
        if (conBono) {
            uint256 reservado = hv.bonoReservado;
            hv.bonoReservado = 0;
            hv.aporteBono = 0;
            totalReservado -= reservado;
            fondoCompensacion += reservado - bonoPagado; // sobrante por redondeo
        }
    }

    function _acreditar(uint256 id, address beneficiario, uint256 monto) private {
        if (monto == 0) return;
        saldos[beneficiario] += monto;
        _registrar(id, TipoMovimiento.Liberacion, beneficiario, monto);
        emit GarantiaLiberada(id, beneficiario, monto);
    }

    function _penalizar(uint256 id, address participante, uint256 monto) private {
        if (monto == 0) return;
        fondoCompensacion += monto;
        _registrar(id, TipoMovimiento.Penalizacion, participante, monto);
        emit PenalizacionEjecutada(id, participante, monto);
    }

    function _setEstado(uint256 id, EstadoHojaVida nuevo) private {
        EstadoHojaVida anterior = _hojas[id].estado;
        if (anterior != nuevo) {
            _hojas[id].estado = nuevo;
            emit EstadoCambiado(id, anterior, nuevo);
        }
    }

    function _registrar(uint256 id, TipoMovimiento tipo, address actor, uint256 monto) private {
        _historial[id].push(Movimiento(tipo, actor, monto, uint64(block.timestamp)));
    }
}
