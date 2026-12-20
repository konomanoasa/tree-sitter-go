import data from "./properties.json" with { type: "json" };

const { Letter, Nd } = data.properties;
export const identifierStart = [...Letter, [0x5f, 0x5f]].sort(
  ([a], [b]) => a - b,
);
export const decimalDigits = Nd;
export const unicodeVersion = data.version;
