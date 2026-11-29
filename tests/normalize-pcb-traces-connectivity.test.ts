import { expect, test } from "bun:test"
import type { CircuitJson } from "circuit-json"
import { convertCircuitJsonToNormalizedAutoroutingJson } from "../lib/convertCircuitJsonToNormalizedAutoroutingJson"
import { denormalizeTraces } from "../lib/denormalizeTraces"
import { normalizePcbTraces } from "../lib/normalizePcbTraces"

test("normalizePcbTraces resolves subcircuit-shared source_net traces and port-connected traces without source_trace_id", () => {
  const baseCircuit: CircuitJson = [
    {
      type: "source_group",
      source_group_id: "group_sub",
      subcircuit_id: "sub_0",
      is_subcircuit: true,
      name: "sub_0",
    },
    {
      type: "source_net",
      source_net_id: "net_vcc",
      name: "VCC",
      member_source_group_ids: [],
    },
    {
      type: "source_port",
      source_port_id: "sp_1",
      name: "pin1",
      subcircuit_id: "sub_0",
    },
    {
      type: "source_port",
      source_port_id: "sp_2",
      name: "pin2",
      subcircuit_id: "sub_0",
    },
    {
      type: "source_trace",
      source_trace_id: "st_sub_1",
      subcircuit_id: "sub_0",
      connected_source_port_ids: ["sp_1", "sp_2"],
      connected_source_net_ids: ["net_vcc"],
    },
    {
      type: "source_trace",
      source_trace_id: "st_root_vcc",
      connected_source_port_ids: [],
      connected_source_net_ids: ["net_vcc"],
    },
    {
      type: "pcb_port",
      pcb_port_id: "pp_1",
      source_port_id: "sp_1",
      subcircuit_id: "sub_0",
      x: -2,
      y: 0,
      layers: ["top"],
    },
    {
      type: "pcb_port",
      pcb_port_id: "pp_2",
      source_port_id: "sp_2",
      subcircuit_id: "sub_0",
      x: 2,
      y: 0,
      layers: ["top"],
    },
    {
      type: "pcb_smtpad",
      pcb_smtpad_id: "pad_1",
      pcb_port_id: "pp_1",
      subcircuit_id: "sub_0",
      shape: "rect",
      x: -2,
      y: 0,
      width: 1,
      height: 1,
      layer: "top",
    },
  ]

  const { normalizationTransform } =
    convertCircuitJsonToNormalizedAutoroutingJson(baseCircuit, {
      subcircuitId: "sub_0",
    })

  const routedCircuit: CircuitJson = [
    ...baseCircuit,
    {
      type: "pcb_trace",
      pcb_trace_id: "trace_shared_net",
      source_trace_id: "st_root_vcc",
      route: [
        { route_type: "wire", x: -2, y: 0, width: 0.15, layer: "top" },
        { route_type: "wire", x: 2, y: 0, width: 0.15, layer: "top" },
      ],
    },
    {
      type: "pcb_trace",
      pcb_trace_id: "trace_port_only",
      route: [
        {
          route_type: "wire",
          x: -2,
          y: 0,
          width: 0.15,
          layer: "top",
          start_pcb_port_id: "pp_1",
        },
        {
          route_type: "wire",
          x: 2,
          y: 0,
          width: 0.15,
          layer: "top",
          end_pcb_port_id: "pp_2",
        },
      ],
    },
    {
      type: "pcb_trace",
      pcb_trace_id: "trace_unrelated",
      route: [
        { route_type: "wire", x: -5, y: 5, width: 0.15, layer: "top" },
        { route_type: "wire", x: 5, y: 5, width: 0.15, layer: "top" },
      ],
    },
  ]

  const normalized = normalizePcbTraces({
    normalizationTransform,
    circuitJson: routedCircuit,
    pcbTraceIds: ["trace_shared_net", "trace_port_only", "trace_unrelated"],
  })

  expect(normalized).toHaveLength(2)
  expect(normalized[0]?.net).toBe(1)
  expect(normalized[1]?.net).toBe(1)

  const firstNormalized = normalized[0]
  expect(firstNormalized).toBeDefined()
  if (!firstNormalized) return

  const restored = denormalizeTraces({
    circuitJson: routedCircuit,
    normalizedTraces: [firstNormalized],
    normalizationTransform,
  })
  expect(restored).toHaveLength(1)
  expect(
    restored[0]?.route.map((pt) => ({
      x: "x" in pt ? pt.x : 0,
      y: "y" in pt ? pt.y : 0,
    })),
  ).toEqual([
    { x: -2, y: 0 },
    { x: 2, y: 0 },
  ])
})
