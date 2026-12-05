// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IHojasDeVida {
    function vincularWallet(bytes32 idCiudadano, uint256 expira, bytes calldata firma) external;
    function registrarHojaVida(bytes32 hashDocumento) external returns (uint256);
    function depositarGarantia(uint256 id) external payable;
    function cancelarHojaVida(uint256 id) external;
    function retirarFondos() external;
}

/// @dev Solo para pruebas: intenta reentrar en retirarFondos() al recibir ETH.
contract Atacante {
    IHojasDeVida public immutable objetivo;
    uint256 public reentradas;
    bool public reentradaExitosa;

    constructor(address _objetivo) {
        objetivo = IHojasDeVida(_objetivo);
    }

    function vincular(bytes32 idCiudadano, uint256 expira, bytes calldata firma) external {
        objetivo.vincularWallet(idCiudadano, expira, firma);
    }

    function prepararSaldo(bytes32 hash) external payable {
        uint256 id = objetivo.registrarHojaVida(hash);
        objetivo.depositarGarantia{value: msg.value}(id);
        objetivo.cancelarHojaVida(id);
    }

    function atacar() external {
        objetivo.retirarFondos();
    }

    receive() external payable {
        if (reentradas < 3) {
            reentradas++;
            try objetivo.retirarFondos() {
                reentradaExitosa = true;
            } catch {}
        }
    }
}
