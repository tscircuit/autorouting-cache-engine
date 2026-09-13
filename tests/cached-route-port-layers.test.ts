import { expect, test } from "bun:test"
import { pcb_port, pcb_trace } from "circuit-json"
import type { LayerRef, PcbPort, PcbTraceRoutePoint } from "circuit-json"
import { findPcbPortForRoutePoint } from "../lib/addPcbPortIdsToTraces"
import { denormalizeTraces } from "../lib/denormalizeTraces"

const port = (id: string, layers: LayerRef[], x = 0, y = 0): PcbPort =>
  pcb_port.parse({
    type: "pcb_port",
    pcb_port_id: id,
    source_port_id: `source_${id}`,
    layers,
    x,
    y,
  })

const wire = (layer: LayerRef): PcbTraceRoutePoint => ({
  route_type: "wire",
  x: 0,
  y: 0,
  width: 0.2,
  layer,
})

test.each(["top", "bottom", "inner7"] as const)(
  "%s wire ignores a colocated port on another layer",
  (layer) => {
    const wrongLayer = layer === "top" ? "bottom" : "top"
    expect(
      findPcbPortForRoutePoint(
        [port("pcb_port_wrong", [wrongLayer]), port("pcb_port_right", [layer])],
        wire(layer),
      ),
    ).toBe("pcb_port_right")
  },
)

test("a nearby port on another layer does not match", () => {
  expect(
    findPcbPortForRoutePoint([port("pcb_port_top", ["top"])], wire("bottom")),
  ).toBeUndefined()
})

test("nearest compatible port still wins within the distance tolerance", () => {
  expect(
    findPcbPortForRoutePoint(
      [
        port("pcb_port_wrong", ["top"]),
        port("pcb_port_far", ["bottom"], 0.09),
        port("pcb_port_near", ["bottom"], 0.02),
      ],
      wire("bottom"),
    ),
  ).toBe("pcb_port_near")
  expect(
    findPcbPortForRoutePoint(
      [port("pcb_port_far", ["bottom"], 0.2)],
      wire("bottom"),
    ),
  ).toBeUndefined()
})

test("a multilayer port can match any of its copper layers", () => {
  const throughHolePort = port("pcb_port_through_hole", [
    "top",
    "inner1",
    "bottom",
  ])
  expect(findPcbPortForRoutePoint([throughHolePort], wire("inner1"))).toBe(
    throughHolePort.pcb_port_id,
  )
})

test("through-pad matching uses each endpoint's position and layer", () => {
  const ports = [
    port("pcb_port_wrong_start", ["top"]),
    port("pcb_port_start", ["inner7"]),
    port("pcb_port_wrong_end", ["top"], 1),
    port("pcb_port_end", ["inner8"], 1),
  ]
  const point: PcbTraceRoutePoint = {
    route_type: "through_pad",
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    width: 0.2,
    start_layer: "inner7",
    end_layer: "inner8",
  }
  expect(findPcbPortForRoutePoint(ports, point, "start")).toBe("pcb_port_start")
  expect(findPcbPortForRoutePoint(ports, point, "end")).toBe("pcb_port_end")
})

test("via matching follows the selected endpoint's layer", () => {
  const ports = [
    port("pcb_port_top", ["top"]),
    port("pcb_port_bottom", ["bottom"]),
  ]
  const point: PcbTraceRoutePoint = {
    route_type: "via",
    x: 0,
    y: 0,
    from_layer: "bottom",
    to_layer: "top",
  }
  expect(findPcbPortForRoutePoint(ports, point, "start")).toBe(
    "pcb_port_bottom",
  )
  expect(findPcbPortForRoutePoint(ports, point, "end")).toBe("pcb_port_top")
})

test("restoring a bottom-layer route attaches bottom-layer endpoint ports", () => {
  const ports = [
    port("pcb_port_top_start", ["top"], 10, 20),
    port("pcb_port_bottom_start", ["bottom"], 10, 20),
    port("pcb_port_top_end", ["top"], 12, 20),
    port("pcb_port_bottom_end", ["bottom"], 12, 20),
  ]
  const [result] = denormalizeTraces({
    circuitJson: ports,
    normalizationTransform: {
      offsetX: 10,
      offsetY: 20,
      netInfo: { 1: { sourceTraceIds: [], sourceNetIds: [] } },
    },
    normalizedTraces: [
      {
        net: 1,
        route: [0, 1, 2].map((x) => ({
          route_type: "wire" as const,
          x,
          y: 0,
          layer: 2,
          width: 0.2,
        })),
      },
    ],
  })
  const trace = pcb_trace.parse(result)
  expect(trace.route[0]).toMatchObject({
    x: 10,
    y: 20,
    layer: "bottom",
    start_pcb_port_id: "pcb_port_bottom_start",
  })
  expect(trace.route[2]).toMatchObject({
    x: 12,
    y: 20,
    layer: "bottom",
    end_pcb_port_id: "pcb_port_bottom_end",
  })
})
