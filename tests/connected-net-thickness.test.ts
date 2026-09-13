import { expect, test } from "bun:test"
import type { CircuitJson, SourceTrace } from "circuit-json"
import { generateCacheKey } from "../lib"
import fixture from "./assets/testset1/circuit1.json"

const makeCircuit = (
  widths: [number | undefined, number | undefined],
  separateNets = false,
): CircuitJson => {
  const circuit = (structuredClone(fixture) as CircuitJson).filter(
    (element) => element.type !== "pcb_trace",
  )
  const originalTrace = circuit.find(
    (element) => element.type === "source_trace",
  )!
  const ports = originalTrace.connected_source_port_ids
  const withoutTraces = circuit.filter(
    (element) => element.type !== "source_trace",
  )
  const traces: SourceTrace[] = widths.map((width, index) => ({
    ...originalTrace,
    source_trace_id: `source_trace_${index}`,
    connected_source_port_ids: [ports[index]!],
    connected_source_net_ids: [`source_net_${separateNets ? index : 0}`],
    min_trace_thickness: width,
  }))
  for (let index = 0; index < (separateNets ? 2 : 1); index++) {
    withoutTraces.push({
      type: "source_net",
      source_net_id: `source_net_${index}`,
      name: `NET${index}`,
      member_source_group_ids: [],
    })
  }
  return [...withoutTraces, ...traces]
}

test("tightening a later trace minimum changes the public cache key", () => {
  const narrow = generateCacheKey(makeCircuit([0.15, 0.3]))
  const wide = generateCacheKey(makeCircuit([0.15, 0.6]))
  expect(wide.cacheKey).not.toBe(narrow.cacheKey)
  expect(
    narrow.normalizedAutoroutingJson.net_properties[1]?.trace_thickness,
  ).toBe("0.30")
  expect(
    wide.normalizedAutoroutingJson.net_properties[1]?.trace_thickness,
  ).toBe("0.60")
})

test.each([
  [0.15, 0.6],
  [undefined, 0.06],
  [0.6, undefined],
] as const)(
  "trace ordering preserves the cache key for %s and %s",
  (first, second) => {
    const circuit = makeCircuit([first, second])
    const reversed = [
      ...circuit.filter((element) => element.type !== "source_trace"),
      ...circuit.filter((element) => element.type === "source_trace").reverse(),
    ]
    expect(generateCacheKey(reversed).cacheKey).toBe(
      generateCacheKey(circuit).cacheKey,
    )
  },
)

test("an explicit minimum below the default overrides missing widths", () => {
  const { normalizedAutoroutingJson } = generateCacheKey(
    makeCircuit([undefined, 0.06]),
    { defaultTraceThickness: "0.45" },
  )
  expect(normalizedAutoroutingJson.net_properties[1]?.trace_thickness).toBe(
    "0.06",
  )
})

test("the default applies when no trace in a net has an explicit minimum", () => {
  const circuit = makeCircuit([undefined, undefined])
  expect(
    generateCacheKey(circuit).normalizedAutoroutingJson.net_properties[1]
      ?.trace_thickness,
  ).toBe("0.15")
  expect(
    generateCacheKey(circuit, { defaultTraceThickness: "0.45" })
      .normalizedAutoroutingJson.net_properties[1]?.trace_thickness,
  ).toBe("0.45")
})

test("independent nets retain separate minimum widths", () => {
  const circuit = makeCircuit([0.3, 0.6], true)
  const widths = Object.values(
    generateCacheKey(circuit).normalizedAutoroutingJson.net_properties,
  )
    .map((properties) => properties.trace_thickness)
    .sort()
  expect(widths).toEqual(["0.30", "0.60"])
})

test("a lower one-port named-net minimum leaves the governing width unchanged", () => {
  expect(generateCacheKey(makeCircuit([0.6, 0.15])).cacheKey).toBe(
    generateCacheKey(makeCircuit([0.6, 0.3])).cacheKey,
  )
})

const makeDirectCircuit = (
  widths: [number | undefined, number | undefined],
): CircuitJson => [
  ...(structuredClone(fixture) as CircuitJson).filter(
    (element) =>
      element.type !== "source_trace" &&
      element.type !== "source_net" &&
      element.type !== "pcb_trace",
  ),
  ...widths.map(
    (width, index): SourceTrace => ({
      type: "source_trace",
      source_trace_id: `source_trace_${index}`,
      connected_source_port_ids: [
        `source_port_${index}`,
        `source_port_${index + 1}`,
      ],
      connected_source_net_ids: [],
      min_trace_thickness: width,
    }),
  ),
]

test("tightening a direct branch below the net maximum changes the cache key", () => {
  expect(generateCacheKey(makeDirectCircuit([0.15, 0.6])).cacheKey).not.toBe(
    generateCacheKey(makeDirectCircuit([0.3, 0.6])).cacheKey,
  )
})

test("swapping widths between direct branches changes the cache key", () => {
  expect(generateCacheKey(makeDirectCircuit([0.15, 0.6])).cacheKey).not.toBe(
    generateCacheKey(makeDirectCircuit([0.6, 0.15])).cacheKey,
  )
})

test("the widest direct branch retains its endpoint association", () => {
  const circuit = makeDirectCircuit([0.15, 0.6])
  const changed = structuredClone(circuit)
  const wideTrace = changed.find(
    (element) =>
      element.type === "source_trace" && element.min_trace_thickness === 0.6,
  )! as SourceTrace
  wideTrace.connected_source_port_ids = ["source_port_0", "source_port_2"]
  expect(generateCacheKey(changed).cacheKey).not.toBe(
    generateCacheKey(circuit).cacheKey,
  )
})

test("direct branches use their own default, including in a named net", () => {
  const circuit = makeDirectCircuit([undefined, 0.06])
  circuit.push({
    type: "source_net",
    source_net_id: "source_net_0",
    name: "SIGNAL",
    member_source_group_ids: [],
  })
  for (const element of circuit) {
    if (element.type === "source_trace") {
      element.connected_source_net_ids = ["source_net_0"]
    }
  }
  const { normalizedAutoroutingJson } = generateCacheKey(circuit, {
    defaultTraceThickness: "0.45",
  })
  expect(normalizedAutoroutingJson.net_properties[1]?.trace_thickness).toBe(
    "0.06",
  )
  expect(
    normalizedAutoroutingJson.direct_connections
      ?.map((connection) => connection.trace_thickness)
      .sort(),
  ).toEqual(["0.06", "0.45"])
  expect(generateCacheKey(circuit).cacheKey).not.toBe(
    generateCacheKey(circuit, { defaultTraceThickness: "0.45" }).cacheKey,
  )
})

test("direct width constraints preserve normalized position, ID and ordering invariance", () => {
  const circuit = makeDirectCircuit([0.15, 0.6])
  for (const element of circuit) {
    if (element.type === "pcb_port") element.layers = ["top", "bottom"]
  }
  const original = structuredClone(circuit)
  const transformed = structuredClone(circuit).reverse()
  for (const element of transformed) {
    if (
      (element.type === "pcb_port" || element.type === "pcb_smtpad") &&
      "x" in element
    ) {
      element.x += 10
      element.y -= 20
    }
    if (element.type === "pcb_port") element.layers.reverse()
    if (element.type === "source_trace") {
      element.connected_source_port_ids.reverse()
    }
  }
  // Rename both identifiers and references without changing the geometry.
  const renamed = JSON.parse(
    JSON.stringify(transformed).replaceAll(
      /(?:source|pcb)_(?:port|component|trace)_\d+/g,
      (id) => `${id}_renamed`,
    ),
  ) as CircuitJson
  expect(generateCacheKey(renamed).cacheKey).toBe(
    generateCacheKey(circuit).cacheKey,
  )
  expect(circuit).toEqual(original)
})

test("changing a direct branch's available layers changes the cache key", () => {
  const circuit = makeDirectCircuit([0.15, 0.6])
  const changed = structuredClone(circuit)
  const port = changed.find(
    (element) =>
      element.type === "pcb_port" && element.source_port_id === "source_port_0",
  )!
  if (port.type === "pcb_port") port.layers = ["bottom"]
  expect(generateCacheKey(changed).cacheKey).not.toBe(
    generateCacheKey(circuit).cacheKey,
  )
})
