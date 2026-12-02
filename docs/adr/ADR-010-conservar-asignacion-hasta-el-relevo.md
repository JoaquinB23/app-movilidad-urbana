# ADR-010 · Conservar el chofer hasta que otro acepte el relevo

**Estado** Implementada. Revisa el momento del cierre definido en ADR-009.

**Fecha y participantes** 02/12/2026. Decisión aprobada por el solicitante del proyecto.

## Contexto

El punto 6.7 exige exactamente un chofer cuando compiten la detección de inactividad y un nuevo reporte. El reemplazo debe aceptar la oferta y el pasajero conserva su pedido.

## Opciones consideradas

Cerrar la asignación al detectar la falla libera al saliente enseguida, pero deja cero asignaciones mientras se espera al candidato. Asignar directamente al siguiente evita esa espera, pero omite su aceptación. Diferir el cierre conserva una asignación durante la búsqueda, a costa de mantener ocupado al saliente.

## Decisión

Reabrimos la búsqueda sobre el mismo viaje. Un viaje solicitado con una asignación abierta espera relevo. El saliente queda reservado y no puede avanzar el recorrido. Al aceptar, la transacción bloquea el viaje, valida el candidato y la oferta, cierra la asignación anterior con el motivo registrado y abre la nueva en el mismo instante. El aviso de cambio se publica después del commit.

## Consecuencias

Un reporte que gana la revalidación conserva la asignación y evita la búsqueda. Si gana el inicio de la búsqueda, el chofer sigue asignado hasta la aceptación. Si nadie acepta, la búsqueda de relevo continúa incluso después del plazo normal para un pedido inicial. El pasajero puede cancelar y liberar la asignación. Los índices únicos siguen impidiendo dos asignaciones abiertas por viaje o por chofer.

## Qué nos haría cambiar de decisión

Si se exigiera liberar inmediatamente a un chofer que declara una falla, el equipo tendría que acordar cómo representar la espera sin chofer y revisar esa condición con el requisito 6.7.
