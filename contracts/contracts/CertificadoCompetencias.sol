// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/**
 * @title CertificadoCompetencias
 * @notice Token NO transferible (Soulbound, ERC-5192) que se emite al profesional cuando una
 *         contratación termina satisfactoriamente. Funciona como reputación verificable on-chain.
 *         Solo el contrato HojasDeVida puede emitir; el emisor se fija una única vez.
 */
contract CertificadoCompetencias is ERC721 {
    using Strings for uint256;
    using Strings for address;

    struct Datos {
        uint256 hojaId;
        bytes32 hashDocumento;
        address contratante;
        uint64 fecha;
    }

    address public immutable desplegador;
    address public emisor;
    uint256 public total;
    mapping(uint256 => Datos) public datos;

    /// ERC-5192: el token queda bloqueado (no transferible) desde su emisión.
    event Locked(uint256 tokenId);

    constructor() ERC721("Certificado de Competencias Profesionales", "CERT-HV") {
        desplegador = msg.sender;
    }

    /// @notice Se llama una sola vez tras desplegar HojasDeVida; luego nadie puede cambiarlo.
    function fijarEmisor(address _emisor) external {
        require(msg.sender == desplegador, "Solo el desplegador");
        require(emisor == address(0) && _emisor != address(0), "Emisor ya fijado");
        emisor = _emisor;
    }

    function emitir(address profesional, uint256 hojaId, bytes32 hashDocumento, address contratante)
        external
        returns (uint256 tokenId)
    {
        require(msg.sender == emisor, "Solo el contrato de hojas de vida");
        tokenId = ++total;
        datos[tokenId] = Datos(hojaId, hashDocumento, contratante, uint64(block.timestamp));
        _mint(profesional, tokenId); // _mint (no _safeMint): sin callbacks externos
        emit Locked(tokenId);
    }

    /// ERC-5192
    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    /// Bloquea toda transferencia: solo se permite la emisión (from == 0).
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        require(_ownerOf(tokenId) == address(0), "Certificado no transferible");
        return super._update(to, tokenId, auth);
    }

    function supportsInterface(bytes4 id) public view override returns (bool) {
        return id == 0xb45a3c0e || super.supportsInterface(id); // ERC-5192
    }

    /// Metadatos 100 % on-chain (no dependen de ningún servidor).
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        Datos memory d = datos[tokenId];
        string memory json = string.concat(
            '{"name":"Certificado #', tokenId.toString(),
            '","description":"Competencias profesionales avaladas por tres garantes y contratacion satisfactoria.",',
            '"attributes":[{"trait_type":"Hoja de vida","value":"', d.hojaId.toString(),
            '"},{"trait_type":"Hash SHA-256","value":"', uint256(d.hashDocumento).toHexString(32),
            '"},{"trait_type":"Contratante","value":"', d.contratante.toHexString(),
            '"},{"display_type":"date","trait_type":"Emitido","value":', uint256(d.fecha).toString(), "}]}"
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }
}
