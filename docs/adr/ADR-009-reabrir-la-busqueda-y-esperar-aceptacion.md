# ADR-009 · Reabrir el viaje y esperar la aceptación del reemplazo

**Estado** Revisada por ADR-010 en el momento del cierre de la asignación. **Fecha** 01/12/2026. **Participantes** Solicitud del equipo de la plataforma de viajes. Pendiente de revisión por el equipo.

## Contexto

El chofer asignado puede quedar incomunicado o pedir salir antes de iniciar el viaje. El pasajero necesita conservar su pedido y el reemplazo debe poder decidir si lo toma.

## Opciones consideradas

Asignar directamente al candidato más cercano evita otra espera, pero lo deja ocupado sin su consentimiento. Conservar la asignación anterior hasta conseguir un reemplazo mantiene un chofer en el registro, pero el pasajero seguiría viendo como asignada a una persona que ya salió del viaje. Reabrir la búsqueda permite representar esa espera y aprovechar las ofertas existentes.

## Decisión

Bloquear el viaje y verificar que la asignación observada todavía es la vigente. Ante inactividad se revalida el último reporte bajo bloqueo del chofer. Al confirmar la salida, se cierra la asignación con su motivo y se devuelve el viaje a solicitado. El pasajero recibe el cambio por SSE y deja de ver la ubicación anterior. El worker de búsqueda excluye a quienes ya tuvieron ese viaje. La aceptación del reemplazo abre la siguiente asignación mediante la misma transacción que la primera.

## Consecuencias

Mientras espera, el viaje tiene cero asignaciones abiertas y conserva su historial. Si un reporte vigente gana la carrera con el worker, se conserva la asignación anterior. Si no hay reemplazos, rige el tiempo de búsqueda configurado, contado desde la reapertura. El valor cero permite una búsqueda inmediata antes de pasar a sin choferes.

## Qué nos haría cambiar de decisión

Si la operación requiriera que el primer chofer siga prestando servicio hasta el relevo, necesitaríamos representar por separado al chofer en servicio y la búsqueda de reemplazo.
