import data from "./properties.json" with { type: "json" };

export const identifierStart = [...data.properties.Letter, [0x5f, 0x5f]].sort(
  ([a], [b]) => a - b,
);
export const decimalDigits = data.properties.Decimal_Number;
export const unicodeVersion = data.version;
