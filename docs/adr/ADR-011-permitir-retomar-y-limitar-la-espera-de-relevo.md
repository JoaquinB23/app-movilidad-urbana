# ADR-011 · Permitir al chofer original confirmar que continúa y limitar la búsqueda del relevo

**Estado** Implementada. Actualiza la espera indefinida de ADR-010.

**Fecha y participantes** 04/12/2026. Decisión acordada con Joaquin Bordon.

## Contexto

Un chofer puede perder la conexión antes de recoger al pasajero. Mientras la búsqueda de reemplazo está abierta, todavía conserva su asignación. El reporte de GPS por sí solo no indica que pueda conducir.

## Opciones consideradas

- Esperar al reemplazo conserva el vínculo original, pero puede dejar al pasajero esperando aunque su chofer se haya recuperado.
- Reanudar al recibir una posición evita un paso manual, pero un vehículo averiado también puede enviar ubicaciones.
- Pedir confirmación al original permite distinguir ambas situaciones. Requiere resolver dos confirmaciones concurrentes.

## Decisión

El original puede confirmar su continuidad tras una inactividad si volvió a reportar. Un rechazo explícito excluye esta acción. La confirmación y la aceptación del reemplazo bloquean la misma fila del viaje y revalidan el estado y el dueño. Si gana el original, se restauran el estado previo y la misma asignación. Las ofertas pendientes se cancelan.

El plazo usa el parámetro de búsqueda de viajes y se mide desde el evento de inicio del relevo. Con cero se recorren los candidatos disponibles. Cuando se agota la búsqueda, el sistema cierra la asignación, registra el motivo y avisa al pasajero que el viaje terminó sin chofer.

## Consecuencias

Una búsqueda activa conserva una asignación. Un viaje terminal sin chofer conserva el historial y libera al original. La ventana de aceptación de una oferta de reemplazo queda limitada por el tiempo restante al emitirla.

## Qué nos haría cambiar de decisión

Si se permitiera el relevo con el pasajero a bordo, habría que definir el punto de encuentro y el consentimiento del pasajero antes de extender estos estados.
