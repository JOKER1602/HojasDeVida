# Modelo económico del Smart Contract

## 1. Fondos en custodia

- Postulante: **X** (múltiplo de 3 wei, ≥ `depositoMinimo`).
- Cada garante: **X/3** → total **T = X + 3·(X/3) = 2X**.
- Nadie puede retirar fondos ajenos ni cambiar las reglas: no existe administrador, los parámetros son
  `immutable` y las liquidaciones solo **acreditan** `saldos[]`; cada participante retira lo suyo con
  `retirarFondos()` (patrón *pull payment*).

Parámetros del despliegue local (`contracts/scripts/deploy.ts`): depósito mínimo 0,003 ETH, tarifa de
contratación 0,001 ETH, fianza de denuncia 0,005 ETH, recompensa máxima 100 %, máximo 5 avales activos por
garante, panel de 3 árbitros con quórum 2.

## 2. Liquidación por escenario (sección 6.6)

| Escenario | Postulante | Garantes | Contratante | Fondo de compensación |
|---|---|---|---|---|
| Contratación satisfactoria | X (+ recompensa) | X/3 (+ recompensa) | paga tarifa + aporte | + tarifa − subsidio |
| No apto, sin fraude | X | X/3 | recupera su aporte | + tarifa |
| Fraude demostrado | 0 si es culpable | 0 si es culpable | recupera su fianza y su aporte | + depósitos de los culpables |
| Denuncia falsa | X (+ recompensa) | X/3 (+ recompensa) | **pierde la fianza** | + fianza |
| Impugnación infundada | X | X/3 | recupera su aporte | + fianza del impugnador |
| Evaluación en controversia | bloqueado | bloqueado | fianza bloqueada | — (hasta el quórum del panel o el vencimiento) |
| Contratación cancelada | X | X/3 | recupera su aporte; la tarifa no | + tarifa |
| Ausencia de evaluación | X | X/3 | recupera aporte (y fianza si la hubo) | + tarifa |

Ejemplos del enunciado con X = 0,30 ETH (verificados en las pruebas y en el **Simulador** de la app):

- Satisfactoria: devoluciones 0,30 + 0,10 + 0,10 + 0,10 = **0,60 ETH** (escenario 8).
- Fraude de todos: penalización 0,30 + 0,10 + 0,10 + 0,10 = **0,60 ETH** al fondo (prueba 10b).

## 3. Desafío de ingeniería económica (sección 7.3): «devolución del doble»

**Principio:** el contrato no puede crear Ether. Toda recompensa se **reserva antes** de que exista la obligación.

La recompensa total para un porcentaje `b` es `R = X·b + 3·(X/3)·b` (con b = 100 %, R = 2X: cada uno recibe el doble).

1. **¿De dónde provienen los fondos?**
   - **Del contratante** (fuente principal): envía `tarifa + aporte`; el aporte se guarda en `aporteBono`.
   - **Del fondo de compensación**, como subsidio limitado: alimentado por tarifas, depósitos penalizados,
     fianzas perdidas y aportes voluntarios (`financiarFondo()`, p. ej. patrocinadores o la propia empresa).
   - Regla: `subsidio = R − aporte` y **`subsidio ≤ tarifa`** y `subsidio ≤ fondo`.

2. **¿Qué pasa si el contrato no tiene suficiente Ether?**
   La contratación con recompensa **revierte** («Recompensa supera saldo disponible», escenario 14) y no
   cambia nada (atomicidad). Siempre se puede contratar sin recompensa o aportando más. Lo reservado queda en
   `totalReservado`, por lo que nunca se promete dos veces el mismo Ether. Invariante probado:
   `balance = saldos + fondo + reservado + custodias`.

3. **¿Cómo evitar acuerdos fraudulentos postulante–garantes–contratante?**
   - *Versión inicial* (detectada como vulnerable en la auditoría): el bono salía íntegro del fondo; un
     contratante cómplice podía pagar solo la tarifa y declarar «satisfactoria» para drenar el fondo.
   - *Versión actual:* el fondo subsidia como máximo la tarifa recién pagada ⇒ para el grupo colusivo
     `ganancia = R − (tarifa + aporte) = subsidio − tarifa ≤ 0`. La colusión deja de ser rentable.
   - Además: una identidad = una wallet (anti-Sybil), nadie con rol en la hoja puede contratarla, el
     contratante no decide el fraude (panel con quórum), las penalizaciones no van al evaluador,
     cada garante tiene un tope de avales activos y la reputación (certificados Soulbound, penalizaciones
     de los garantes) es pública en el buscador.

4. **¿Cómo garantizar la sostenibilidad?**
   El fondo solo crece (tarifas, penalizaciones, fianzas, aportes) y solo decrece por subsidios **acotados por
   la tarifa** y previamente reservados. Con cada contratación el fondo varía en `tarifa − subsidio ≥ 0`.
   Si no hay recompensa, toda la tarifa queda como colchón para compensaciones futuras.

## 4. Teoría de juegos (resumen)

| Jugador | Acción deshonesta | Coste esperado | Resultado |
|---|---|---|---|
| Postulante | inventar competencias | pierde X si el panel lo declara culpable | no compensa si X es relevante |
| Garante | avalar sin conocer | pierde X/3; reputación visible; tope de avales | incentivo a avalar solo lo que conoce |
| Contratante | denunciar en falso para no pagar | pierde la fianza; no gana lo penalizado | denuncia solo con evidencia |
| Contratante | colusión para cobrar recompensas | gana ≤ 0 (subsidio ≤ tarifa) | no rentable |
| Árbitro | voto sesgado | necesita a otro árbitro con el **mismo** veredicto y culpables | requiere colusión de una mayoría |
