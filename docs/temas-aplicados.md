# Cómo aplicamos los temas de Programación IV

El trabajo del grupo 8 fue construir una plataforma donde un pasajero pide un viaje y un chofer cercano puede tomarlo. El problema que guió las decisiones fue mantener un único viaje coherente aunque dos personas actúen al mismo tiempo, alguien reintente un pedido o el chofer pierda conexión.

## Del pedido al cobro

1. **Elegir el recorrido.** El pasajero marca origen y destino en el mapa y ve una estimación en pesos. Para encontrar candidatos, la API consulta en PostgreSQL con PostGIS qué choferes habilitados y disponibles están cerca del origen. Registrar la última posición permite resolver esa consulta sin leer todo el historial.
2. **Asignar el viaje.** Las ofertas vencen aunque el chofer cierre la aplicación. Al aceptar, el servidor bloquea los registros en un orden común y vuelve a comprobar que la oferta siga vigente. Así, dos aceptaciones simultáneas no dejan al mismo viaje con dos choferes ni al mismo chofer con dos viajes.
3. **Seguir el recorrido.** El chofer avisa que está en camino, inicia el viaje y lo finaliza. La pantalla del pasajero recibe cambios de estado y ubicación mediante SSE, sin tener que recargar. El operador puede supervisar los viajes activos. El administrador configura parámetros, entre ellos la espera sin ubicación y la tarifa mínima.
4. **Pagar una sola vez.** Al finalizar se calcula la tarifa final y el pasajero puede registrar un cobro simulado. Los pedidos y los pagos llevan una clave de idempotencia. Si se corta la conexión después de guardar un cobro, repetir el intento con la misma clave recupera el resultado. También agregamos la recuperación de pagos pendientes al volver a entrar y el bloqueo de nuevos viajes hasta pagar.

## Nuestro tema específico · Variante H, reasignación ante fallas

Supongamos que el chofer ya aceptó y, antes de iniciar el recorrido, deja de enviar ubicaciones. Un proceso en segundo plano detecta la demora. Antes de buscar un reemplazo vuelve a consultar el último reporte con el viaje bloqueado. Si el chofer alcanzó a reportar a tiempo, conserva su viaje. El chofer también puede avisar desde su pantalla que necesita un relevo e indicar el motivo.

Si hace falta el cambio, el pasajero ve el aviso y conserva su pedido. Mientras se busca, sigue abierta la asignación anterior. Cuando otro chofer acepta, una sola transacción cierra la asignación original con su motivo y abre la nueva. Si esa operación falla, la base revierte el cambio completo. Esa fue la mejora principal del relevo: esperar la aceptación evita dejar el viaje sin chofer a mitad del cambio. [Decisión del equipo](adr/ADR-010-conservar-asignacion-hasta-el-relevo.md).

## Cómo organizamos y comprobamos la aplicación

| Tema | Cómo lo aplicamos |
|---|---|
| Arquitectura hexagonal | Las reglas de viajes, identidad y ubicaciones viven en el dominio. Los adaptadores conectan esas reglas con HTTP y PostgreSQL. Para probar reglas aisladas usamos adaptadores en memoria. |
| Identidad y seguridad | El inicio de sesión identifica al usuario mediante un token. Después, cada operación verifica el rol y la relación con el recurso. Por ejemplo, ser pasajero permite consultar el viaje propio, pero no el de otro pasajero. |
| Event loop y carga | Los choferes envían posiciones con frecuencia. Separamos la posición actual de la escritura histórica por lotes para reducir el trabajo de cada pedido. Comparamos las alternativas bajo carga y registramos tanto las mejoras como sus costos. [Informe de mediciones](mediciones.md). |
| Configuración, errores y observabilidad | Las variables de entorno configuran bases, credenciales y puertos. Cada pedido tiene un identificador para seguirlo en los logs. Las métricas permiten observar latencias y carga. Docker consulta la disponibilidad de la API y la reinicia si el proceso termina. |
| Pruebas y automatización | Las pruebas de dominio verifican reglas. Las de integración y concurrencia consultan el estado final en PostgreSQL. Las de seguridad prueban permisos y Playwright recorre la web con sesiones separadas. GitHub Actions ejecuta controles sobre los cambios del repositorio. |

Para la exposición elegimos tres situaciones que se pueden demostrar: dos aceptaciones que compiten, un pago que se reintenta y una API que se recupera después de una caída. Los comandos y la evidencia están en [Temas de exposiciones](temas-exposiciones.md). Para probar la aplicación por roles, seguí el [recorrido del README](../README.md).
