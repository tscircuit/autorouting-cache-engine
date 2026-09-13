import { expect, test } from "bun:test"
import type { CircuitJson, PcbTrace } from "circuit-json"
import { denormalizeTraces } from "../lib/denormalizeTraces"
import type { NormalizedAutoroutingTrace } from "../lib/types"

const normalizedTrace: NormalizedAutoroutingTrace = {
  net: 1,
  route: [
    { route_type: "wire", x: 0, y: 0, width: 0.2, layer: 1 },
    { route_type: "wire", x: 1, y: 0, width: 0.2, layer: 1 },
  ],
}

const restore = (circuitJson: CircuitJson, subcircuitId?: string) =>
  denormalizeTraces({
    circuitJson,
    subcircuitId,
    normalizedTraces: [normalizedTrace, normalizedTrace],
    normalizationTransform: {
      offsetX: 0,
      offsetY: 0,
      netInfo: { 1: { sourceTraceIds: [], sourceNetIds: [] } },
    },
  })

test.each(["subcircuit_0", "power_stage", "subcircuit_7"])(
  "repeated cache restores keep trace IDs unique in %s",
  (subcircuitId) => {
    const circuitJson: CircuitJson = []
    for (let i = 0; i < 4; i++) {
      circuitJson.push(...restore(circuitJson, subcircuitId))
    }

    const ids = circuitJson.map((element) => (element as PcbTrace).pcb_trace_id)
    expect(new Set(ids).size).toBe(8)
    expect(ids).toEqual(
      Array.from({ length: 8 }, (_, i) => `pcb_trace_${i}_${subcircuitId}`),
    )
  },
)

test("trace numbering accounts for both scoped and unscoped cached traces", () => {
  const existing: CircuitJson = [
    { type: "pcb_trace", pcb_trace_id: "pcb_trace_12_subcircuit_0", route: [] },
    { type: "pcb_trace", pcb_trace_id: "pcb_trace_4", route: [] },
  ]
  const traces = restore(existing, "subcircuit_0")
  expect(traces.map((trace) => trace.pcb_trace_id)).toEqual([
    "pcb_trace_13_subcircuit_0",
    "pcb_trace_14_subcircuit_0",
  ])
  expect(existing[0]?.type).toBe("pcb_trace")
  expect((existing[0] as PcbTrace).pcb_trace_id).toBe(
    "pcb_trace_12_subcircuit_0",
  )
})

test("unscoped cached traces retain sequential IDs", () => {
  const initial = restore([])
  const next = restore(initial)
  expect([...initial, ...next].map((trace) => trace.pcb_trace_id)).toEqual([
    "pcb_trace_0",
    "pcb_trace_1",
    "pcb_trace_2",
    "pcb_trace_3",
  ])
})
