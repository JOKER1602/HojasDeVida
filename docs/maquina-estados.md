# Máquina de estados del contrato `HojasDeVida`

```mermaid
stateDiagram-v2
    [*] --> Registrada: registrarHojaVida()
    Registrada --> GarantiaDepositada: depositarGarantia() (X ETH)
    Registrada --> Registrada: invitarGarante()
    GarantiaDepositada --> PendienteAvales: invitarGarante() ×3
    PendienteAvales --> Certificada: certificarCompetencias() + depositarAval() ×3 (X/3 c/u)
    Certificada --> PendienteAvales: actualizarHojaVida() (avales invalidados)
    Certificada --> Contratada: contratarProfesional() (+ tarifa, reserva de bono)
    Contratada --> Aprobada: evaluarProfesional(Satisfactoria)
    Contratada --> EnEvaluacion: evaluarProfesional(NoApta)
    Contratada --> EnControversia: evaluarProfesional(Fraude) + fianza
    EnEvaluacion --> EnControversia: impugnarEvaluacion() + fianza
    EnControversia --> EnControversia: resolverControversia() voto sin quórum
    EnControversia --> Aprobada: quórum de árbitros (Satisfactoria)
    EnControversia --> NoApta: quórum de árbitros (NoApta)
    EnControversia --> Fraudulenta: quórum de árbitros (Fraude, culpables)
    GarantiaDepositada --> GarantiaDepositada: reemplazarGarante()
    PendienteAvales --> PendienteAvales: reemplazarGarante()
    Aprobada --> Liquidada: liberarGarantias() (+ recompensa + certificado SBT)
    NoApta --> Liquidada: liberarGarantias()
    Fraudulenta --> Liquidada: ejecutarPenalizacion()
    Contratada --> Liquidada: aplicarVencimiento() (sin evaluación)
    EnEvaluacion --> Liquidada: aplicarVencimiento() (sin impugnación)
    EnControversia --> Liquidada: aplicarVencimiento() (árbitro ausente)
    Registrada --> Cancelada: cancelarHojaVida()
    GarantiaDepositada --> Cancelada: cancelarHojaVida() / aplicarVencimiento()
    PendienteAvales --> Cancelada: cancelarHojaVida() / aplicarVencimiento()
    Certificada --> Cancelada: cancelarHojaVida()
    Contratada --> Cancelada: cancelarContratacion()
    Liquidada --> [*]
    Cancelada --> [*]
```

Las transiciones inconsistentes se rechazan con `require` (p. ej. contratar sin tres avales,
liquidar dos veces, penalizar sin veredicto de fraude del árbitro).
