import type { CircuitJson } from "circuit-json"
import { getFullConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import { getAncestorSubcircuitIds } from "./circuit-json-utils/getAncestorSubcircuitIds"
import { getRouteSegmentsFromTrace } from "./circuit-json-utils/getRouteSegmentsFromTrace"
import { getViasFromTrace } from "./circuit-json-utils/getViasFromTrace"
import { getBoundsOfRegionOfInterest } from "./getBoundsOfRegionOfInterest"
import type {
  NormalizationOptions,
  NormalizationTransform,
  NormalizedAutoroutingJson,
  NormalizedDirectConnection,
  NormalizedObject,
} from "./types"

export const DEFAULT_TRACE_THICKNESS = "0.15"

export const convertCircuitJsonToNormalizedAutoroutingJson = (
  circuitJson: CircuitJson,
  options: NormalizationOptions = {},
): {
  normalizedAutoroutingJson: NormalizedAutoroutingJson
  normalizationTransform: NormalizationTransform
} => {
  const defaultTraceThickness =
    options.defaultTraceThickness ?? DEFAULT_TRACE_THICKNESS

  // Layer count affects which routes are valid, so it must be part of the
  // normalized autorouting JSON (and therefore the cache key). Read it before
  // filtering to a subcircuit because pcb_board is not subcircuit-scoped.
  const allowedLayers =
    circuitJson.find((el) => el.type === "pcb_board")?.num_layers ?? 1

  const connectivityMap = getFullConnectivityMapFromCircuitJson(circuitJson)
  if (options.subcircuitId) {
    const includedSubcircuitIds = [
      options.subcircuitId,
      ...getAncestorSubcircuitIds(circuitJson, options.subcircuitId),
    ]

    circuitJson = circuitJson.filter(
      (el) =>
        "subcircuit_id" in el &&
        includedSubcircuitIds.includes(el.subcircuit_id!),
    )
  }

  // Get bounds and calculate offsets
  const regionOfInterest = getBoundsOfRegionOfInterest(circuitJson)

  const {
    minX,
    maxX,
    minY,
    maxY,
    centerX: offsetX,
    centerY: offsetY,
  } = regionOfInterest

  // Collect obstacles with translated positions
  const obstacles = circuitJson
    .filter(
      (el) =>
        el.type === "pcb_smtpad" ||
        el.type === "pcb_plated_hole" ||
        el.type === "pcb_trace",
    )
    .map((el: any): NormalizedObject => {
      const net = connectivityMap.getNetConnectedToId(
        el.pcb_port_id || el.pcb_plated_hole_id || el.pcb_trace_id,
      ) as any

      if (el.type === "pcb_trace") {
        // The route segments and vias must be sorted
        return {
          net,
          type: "trace" as const,
          route_segments: getRouteSegmentsFromTrace(el, {
            offsetX,
            offsetY,
          }),
          vias: getViasFromTrace(el, {
            offsetX,
            offsetY,
          }),
        }
      }

      const base = {
        x: (el.x - offsetX).toFixed(2),
        y: (el.y - offsetY).toFixed(2),
        layers: el.type === "pcb_smtpad" ? [el.layer] : el.layers,
        net,
      }

      if (el.type === "pcb_smtpad") {
        return {
          ...base,
          type: "rect_pad" as const,
          width: (el.shape === "rect" ? el.width : el.radius * 2).toFixed(2),
          height: (el.shape === "rect" ? el.height : el.radius * 2).toFixed(2),
        }
      }
      return {
        ...base,
        type: "hole" as const,
        radius: (el.shape === "circle"
          ? el.outer_diameter / 2
          : Math.max(el.outer_width, el.outer_height) / 2
        ).toFixed(2),
      }
    })

  // Collect traces to route
  const traces = circuitJson
    .filter((el) => el.type === "source_trace")
    .map((trace: any) => {
      const connNet = connectivityMap.getNetConnectedToId(trace.source_trace_id)
      const ports = trace.connected_source_port_ids.flatMap((portId: string) =>
        circuitJson.filter(
          (el) => el.type === "pcb_port" && el.source_port_id === portId,
        ),
      )

      return {
        net: connNet,
        trace_thickness:
          trace.min_trace_thickness?.toFixed(2) ?? defaultTraceThickness,
        route: ports.map((port: any) => ({
          x: (port.x - offsetX).toFixed(2),
          y: (port.y - offsetY).toFixed(2),
          layers: [...port.layers].sort(),
        })),
      }
    })

  // Sort objects by layers, x, y, width, height
  const sortedObstacles: NormalizedObject[] = [...obstacles].sort(
    (a: any, b: any) => {
      if (a.type !== b.type) return a.type.localeCompare(b.type)
      if (a.type === "trace" && b.type === "trace") {
        // TODO trace sorting mechanism
        return 0
      }
      const layerCompare = a.layers.join().localeCompare(b.layers.join())
      if (layerCompare !== 0) return layerCompare
      if (a.x !== b.x) return a.x.localeCompare(b.x)
      if (a.y !== b.y) return a.y.localeCompare(b.y)
      return (a.width || a.radius || "").localeCompare(
        b.width || b.radius || "",
      )
    },
  )

  // Convert net IDs to numeric indices based on first occurrence in sorted obstacles
  const connNetToNetNumber = new Map<string | number, number>()
  let netCounter = 1

  // Only include nets that are being routed (have traces)
  const routedNets = new Set(
    traces.map((t: any) => t.net).filter((n: any) => n !== null),
  ) as Set<string>

  // Process nets in sort order from obstacles then traces, but only those being routed
  const allConnNetNamesInOrder = [
    ...sortedObstacles
      .map((o) => o.net)
      .filter((n: any) => n !== null && routedNets.has(n)),
    ...traces.map((t) => t.net).filter((n) => n !== null),
  ] as string[]

  for (const connNetName of allConnNetNamesInOrder) {
    if (!connNetToNetNumber.has(connNetName)) {
      connNetToNetNumber.set(connNetName, netCounter++)
    }
  }

  // Convert nets to numeric indices in obstacles and traces
  const normalizedObstacles = sortedObstacles.map((o) => ({
    ...o,
    net: o.net ? (connNetToNetNumber.get(o.net) ?? null) : null,
  }))

  // Get unique numeric nets to route
  const netsToRoute = Array.from(
    new Set(
      normalizedObstacles
        .map((t) => t.net)
        .filter((n): n is number => n !== null),
    ),
  ).sort()

  const netProperties: Record<number, { trace_thickness: string }> = {}
  const explicitThicknessByNet = new Map<number, number>()

  for (const el of circuitJson) {
    if (el.type === "source_trace") {
      const connNet = connectivityMap.getNetConnectedToId(el.source_trace_id)
      const netNumber = connNetToNetNumber.get(connNet!)

      if (!netNumber) continue

      if (el.min_trace_thickness !== undefined) {
        explicitThicknessByNet.set(
          netNumber,
          Math.max(
            explicitThicknessByNet.get(netNumber) ?? el.min_trace_thickness,
            el.min_trace_thickness,
          ),
        )
      }

      netProperties[netNumber] = {
        trace_thickness:
          explicitThicknessByNet.get(netNumber)?.toFixed(2) ??
          defaultTraceThickness,
      }
    }
  }

  // Ensure all nets have properties
  for (const netNumber of netsToRoute) {
    if (!netProperties[netNumber]) {
      netProperties[netNumber] = {
        trace_thickness: defaultTraceThickness,
      }
    }
  }

  // Direct traces retain their own widths even when a named-net connection
  // uses the maximum. Include endpoint associations when one width cannot
  // describe every direct branch in a net.
  const directConnections: NormalizedDirectConnection[] = traces.flatMap(
    (trace) => {
      const net = connNetToNetNumber.get(trace.net!)
      if (net === undefined || trace.route.length < 2) return []
      return [
        {
          net,
          trace_thickness: trace.trace_thickness,
          points: [...trace.route].sort((a, b) =>
            JSON.stringify(a).localeCompare(JSON.stringify(b)),
          ),
        },
      ]
    },
  )
  const netsWithBranchWidths = new Set(
    directConnections
      .filter(
        (connection) =>
          Number(connection.trace_thickness) !==
          Number(netProperties[connection.net]!.trace_thickness),
      )
      .map((connection) => connection.net),
  )
  const normalizedDirectConnections = directConnections
    .filter((connection) => netsWithBranchWidths.has(connection.net))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))

  const normalizedAutoroutingJson: NormalizedAutoroutingJson = {
    allowed_layers: allowedLayers,
    nets_to_route: netsToRoute,
    net_properties: netProperties,
    sorted_normalized_objects: normalizedObstacles,
    ...(normalizedDirectConnections.length > 0 && {
      direct_connections: normalizedDirectConnections,
    }),
  }

  // Build netInfo by collecting source trace and net information
  const netInfo: Record<
    number,
    { sourceTraceIds: string[]; sourceNetIds: string[] }
  > = {}

  // Process all source traces to populate netInfo
  for (const el of circuitJson) {
    if (el.type === "source_trace") {
      const connNet = connectivityMap.getNetConnectedToId(el.source_trace_id)
      const netNumber = connNetToNetNumber.get(connNet!)

      if (!netNumber) continue

      netInfo[netNumber] ??= {
        sourceTraceIds: [],
        sourceNetIds: [],
      }
      netInfo[netNumber].sourceTraceIds.push(el.source_trace_id)
      netInfo[netNumber].sourceNetIds.push(
        ...(el.connected_source_net_ids || []),
      )
    }
  }

  // Deduplicate sourceNetIds
  for (const info of Object.values(netInfo)) {
    info.sourceNetIds = [...new Set(info.sourceNetIds)]
  }

  return {
    normalizedAutoroutingJson,
    normalizationTransform: {
      offsetX,
      offsetY,
      netInfo,
    },
  }
}
