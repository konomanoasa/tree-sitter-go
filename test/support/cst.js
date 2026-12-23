export function snapshot(node) {
  return [
    node.type,
    node.isNamed,
    node.isMissing,
    node.childCount === 0 ? node.text : null,
    node.startIndex,
    node.endIndex,
    node.startPosition,
    node.endPosition,
    ...node.children.map((child, index) => [
      node.fieldNameForChild(index),
      snapshot(child),
    ]),
  ];
}
