import type { CircuitJson, PcbTrace } from "circuit-json"
import type {
  NormalizationTransform,
  NormalizedAutoroutingTrace,
  NormalizedRoutePoint,
} from "./types"
import { getFullConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import { LAYER_NAME_TO_NUMBER } from "./constants"

export const normalizePcbTraces = ({
  normalizationTransform,
  circuitJson,
  pcbTraceIds,
}: {
  normalizationTransform: NormalizationTransform
  circuitJson: CircuitJson
  pcbTraceIds: string[]
}): NormalizedAutoroutingTrace[] => {
  const connectivityMap = getFullConnectivityMapFromCircuitJson(circuitJson)
  const sourceIdToNormalizedNet: Record<string, number> = {}
  const connNetToNormalizedNet: Record<string, number> = {}

  for (const [netKey, info] of Object.entries(normalizationTransform.netInfo)) {
    const normalizedNet = Number.parseInt(netKey, 10)
    if (Number.isNaN(normalizedNet)) continue

    for (const sourceTraceId of info.sourceTraceIds) {
      sourceIdToNormalizedNet[sourceTraceId] = normalizedNet
      const connNet = connectivityMap.getNetConnectedToId(sourceTraceId)
      if (
        connNet !== undefined &&
        connNetToNormalizedNet[connNet] === undefined
      ) {
        connNetToNormalizedNet[connNet] = normalizedNet
      }
    }

    for (const sourceNetId of info.sourceNetIds) {
      sourceIdToNormalizedNet[sourceNetId] = normalizedNet
      const connNet = connectivityMap.getNetConnectedToId(sourceNetId)
      if (
        connNet !== undefined &&
        connNetToNormalizedNet[connNet] === undefined
      ) {
        connNetToNormalizedNet[connNet] = normalizedNet
      }
    }
  }

  const pcbTraceById: Record<string, PcbTrace> = {}
  for (const element of circuitJson) {
    if (element.type === "pcb_trace") {
      pcbTraceById[element.pcb_trace_id] = element
    }
  }

  const normalizedTraces: NormalizedAutoroutingTrace[] = []

  for (const pcbTraceId of pcbTraceIds) {
    const pcbTrace = pcbTraceById[pcbTraceId]
    if (!pcbTrace?.route) continue

    let resolvedNet =
      pcbTrace.source_trace_id !== undefined
        ? sourceIdToNormalizedNet[pcbTrace.source_trace_id]
        : undefined

    if (resolvedNet === undefined) {
      const candidateIds: string[] = []
      if (pcbTrace.source_trace_id) {
        candidateIds.push(pcbTrace.source_trace_id)
      }
      if (pcbTrace.pcb_trace_id) {
        candidateIds.push(pcbTrace.pcb_trace_id)
      }
      for (const routePoint of pcbTrace.route) {
        if (routePoint.route_type === "wire") {
          if (routePoint.start_pcb_port_id) {
            candidateIds.push(routePoint.start_pcb_port_id)
          }
          if (routePoint.end_pcb_port_id) {
            candidateIds.push(routePoint.end_pcb_port_id)
          }
        }
      }

      for (const candidateId of candidateIds) {
        const connNet = connectivityMap.getNetConnectedToId(candidateId)
        if (
          connNet !== undefined &&
          connNetToNormalizedNet[connNet] !== undefined
        ) {
          resolvedNet = connNetToNormalizedNet[connNet]
          break
        }
      }
    }

    if (resolvedNet === undefined) continue

    const normalizedRoute: NormalizedRoutePoint[] = []
    for (const routePoint of pcbTrace.route) {
      if (routePoint.route_type === "through_pad") {
        normalizedRoute.push({
          route_type: "through_pad",
          start: {
            x: routePoint.start.x - normalizationTransform.offsetX,
            y: routePoint.start.y - normalizationTransform.offsetY,
          },
          end: {
            x: routePoint.end.x - normalizationTransform.offsetX,
            y: routePoint.end.y - normalizationTransform.offsetY,
          },
          width: routePoint.width,
          start_layer: LAYER_NAME_TO_NUMBER[routePoint.start_layer],
          end_layer: LAYER_NAME_TO_NUMBER[routePoint.end_layer],
        })
        continue
      }

      const position = {
        x: routePoint.x - normalizationTransform.offsetX,
        y: routePoint.y - normalizationTransform.offsetY,
      }

      if (routePoint.route_type === "wire") {
        normalizedRoute.push({
          ...position,
          route_type: "wire",
          width: routePoint.width,
          layer: LAYER_NAME_TO_NUMBER[routePoint.layer],
        })
        continue
      }

      normalizedRoute.push({
        ...position,
        route_type: "via",
        from_layer: LAYER_NAME_TO_NUMBER[routePoint.from_layer],
        to_layer: LAYER_NAME_TO_NUMBER[routePoint.to_layer],
      })
    }

    normalizedTraces.push({
      net: resolvedNet,
      route: normalizedRoute,
    })
  }

  return normalizedTraces
}
