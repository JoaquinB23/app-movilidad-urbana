// Repositorio transaccional de la reasignación (variante H). Se instancia
// DENTRO de transaccion-pg: todas sus consultas corren en la transacción del
// caso de uso reasignarViaje.

// Viajes cuyo chofer asignado no reporta hace más del umbral (o nunca reportó
// desde que se le asignó). FOR UPDATE SKIP LOCKED sobre el viaje: dos corridas
// del worker (o el worker y un rechazar-continuar) nunca procesan el mismo
// viaje, y nadie espera locks ajenos.
export const SQL_VIAJES_CON_CHOFER_INACTIVO = `
  SELECT v.id AS viaje_id, a.id AS asignacion_id, a.chofer_id,
         EXTRACT(EPOCH FROM (now() - COALESCE(ua.timestamp, a.desde))) AS segundos_sin_reportar
  FROM viajes v
  JOIN asignaciones_viaje a ON a.viaje_id = v.id AND a.hasta IS NULL
  LEFT JOIN ubicaciones_actuales ua ON ua.chofer_id = a.chofer_id
  WHERE v.estado IN ('asignado', 'chofer_en_camino')
    AND COALESCE(ua.timestamp, a.desde) < now() - make_interval(secs => $1)
  ORDER BY COALESCE(ua.timestamp, a.desde) ASC
  FOR UPDATE OF v SKIP LOCKED
  LIMIT $2
`;

export function crearRepositorioReasignacionPg({ consulta }) {
  return {
    // Segundos desde el último reporte del chofer, o null si nunca reportó.
    // Lo usa reasignarViaje para REVALIDAR el umbral dentro de la transacción.
    async segundosSinReportar(choferId, desde = null) {
      const { rows } = await consulta(
        `SELECT EXTRACT(EPOCH FROM (now() - timestamp)) AS segundos
         FROM ubicaciones_actuales WHERE chofer_id = $1
           AND ($2::timestamptz IS NULL OR timestamp >= $2)`,
        [choferId, desde]
      );
      return rows[0] ? Number(rows[0].segundos) : null;
    },

    async detectarViajesConChoferInactivo({ umbralS, limite = 20 }) {
      const { rows } = await consulta(SQL_VIAJES_CON_CHOFER_INACTIVO, [umbralS, limite]);
      return rows.map((fila) => ({
        viajeId: fila.viaje_id,
        asignacionId: fila.asignacion_id,
        choferId: fila.chofer_id,
        segundosSinReportar: Number(fila.segundos_sin_reportar),
      }));
    },
  };
}
