/**
 * Which socket each end of an edge uses: `true` for the port's twin socket (on the node's top or
 * bottom edge), absent for its side one. It's only where the line is drawn; the ports are the
 * same.
 */
export interface EdgeSockets {
  fromTwin?: true;
  toTwin?: true;
}

/** An edge's sockets with the twins only (`{}` for two side sockets); any value but `true` is none */
export function edgeSockets(edge: { fromTwin?: unknown; toTwin?: unknown }): EdgeSockets {
  return {
    ...(edge.fromTwin === true ? { fromTwin: true as const } : {}),
    ...(edge.toTwin === true ? { toTwin: true as const } : {}),
  };
}
