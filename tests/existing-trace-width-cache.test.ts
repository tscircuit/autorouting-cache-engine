import { expect, test } from "bun:test"
import type { CircuitJson, PcbTrace } from "circuit-json"
import { generateCacheKey } from "../lib"
import { getRouteSegmentsFromTrace } from "../lib/circuit-json-utils/getRouteSegmentsFromTrace"
import routedCircuit from "./assets/testset2/circuit2-has-routes.json"

const withExistingTraceWidth = (width: number): CircuitJson => {
  const circuit = structuredClone(routedCircuit) as CircuitJson
  for (const element of circuit) {
    if (element.type !== "pcb_trace") continue
    for (const point of element.route) {
      if (point.route_type === "wire") point.width = width
    }
  }
  return circuit
}

const withTaperedTrace = (endWidth: number, interpolated: boolean) => {
  const circuit = withExistingTraceWidth(0.2)
  const trace = circuit.find((element) => element.type === "pcb_trace")!
  trace.route = [
    { route_type: "wire", x: 0, y: 0, width: 0.2, layer: "top" },
    { route_type: "wire", x: 1, y: 0, width: endWidth, layer: "top" },
  ]
  if (interpolated) trace.route_thickness_mode = "interpolated"
  return circuit
}

test("changing only the end width of an interpolated segment changes the key", () => {
  expect(generateCacheKey(withTaperedTrace(0.4, true)).cacheKey).not.toBe(
    generateCacheKey(withTaperedTrace(2, true)).cacheKey,
  )
})

test("tapered and constant segments with different endpoint widths have different keys", () => {
  const tapered = generateCacheKey(withTaperedTrace(2, true))
  expect(tapered.cacheKey).not.toBe(
    generateCacheKey(withTaperedTrace(2, false)).cacheKey,
  )
  const trace =
    tapered.normalizedAutoroutingJson.sorted_normalized_objects.find(
      (element) => element.type === "trace",
    )!
  expect(trace.route_segments[0]).toMatchObject({
    width: "0.20",
    end_width: "2.00",
  })
})

test("the unused last-point width does not affect a constant segment's key", () => {
  expect(generateCacheKey(withTaperedTrace(0.4, false)).cacheKey).toBe(
    generateCacheKey(withTaperedTrace(2, false)).cacheKey,
  )
})

test("widening existing copper changes the autorouting cache key", () => {
  const narrow = generateCacheKey(withExistingTraceWidth(0.2))
  const wide = generateCacheKey(withExistingTraceWidth(2))

  expect(narrow.cacheKey).not.toBe(wide.cacheKey)
  expect(narrow.normalizedAutoroutingJson.net_properties).toEqual(
    wide.normalizedAutoroutingJson.net_properties,
  )
})

test("each obstacle segment records its own rounded copper width", () => {
  const trace: PcbTrace = {
    type: "pcb_trace",
    pcb_trace_id: "pcb_trace_0",
    route: [
      { route_type: "wire", x: 10, y: 20, width: 0.304, layer: "top" },
      { route_type: "wire", x: 11, y: 20, width: 0.75, layer: "top" },
      { route_type: "wire", x: 12, y: 20, width: 0.75, layer: "top" },
    ],
  }
  expect(
    getRouteSegmentsFromTrace(trace, { offsetX: 10, offsetY: 20 }),
  ).toEqual([
    {
      x1: "0.00",
      y1: "0.00",
      x2: "1.00",
      y2: "0.00",
      layer: "top",
      width: "0.30",
    },
    {
      x1: "1.00",
      y1: "0.00",
      x2: "2.00",
      y2: "0.00",
      layer: "top",
      width: "0.75",
    },
  ])
})

test("widths within the existing two-decimal precision share a cache key", () => {
  expect(generateCacheKey(withExistingTraceWidth(0.301)).cacheKey).toBe(
    generateCacheKey(withExistingTraceWidth(0.304)).cacheKey,
  )
})

test("overlapping segments sort deterministically by width", () => {
  const segments = (firstWidth: number, secondWidth: number) =>
    getRouteSegmentsFromTrace(
      {
        type: "pcb_trace",
        pcb_trace_id: "pcb_trace_0",
        route: [firstWidth, 0.4, secondWidth, 0.4, 0.4].map((width, i) => ({
          route_type: "wire" as const,
          x: i % 2,
          y: 0,
          width,
          layer: "top" as const,
        })),
      },
      { offsetX: 0, offsetY: 0 },
    )
  expect(segments(0.2, 0.8)).toEqual(segments(0.8, 0.2))
})
