use konomanoasa_tree_sitter_go as grammar;
use tree_sitter::{Parser, Query, QueryCursor, StreamingIterator};

#[test]
fn package_has_a_name_capture_and_source_file_metadata() {
  let source = "package sample //demo";
  let language = grammar::LANGUAGE.into();
  let mut parser = Parser::new();
  parser.set_language(&language).unwrap();
  assert_eq!(language.name(), Some("go"));
  let tree = parser.parse(source, None).unwrap();
  let root = tree.root_node();
  assert_eq!(root.kind(), "source_file");
  assert_eq!(root.byte_range(), 0..source.len());
  assert!(!root.has_error());
  assert!(grammar::NODE_TYPES.contains("\"type\": \"source_file\""));
  let query = Query::new(&language, grammar::HIGHLIGHTS_QUERY).unwrap();
  let mut cursor = QueryCursor::new();
  let mut captures = cursor.captures(&query, root, source.as_bytes());
  let mut highlights = Vec::new();
  while let Some((matched, index)) = captures.next() {
    let capture = matched.captures()[*index];
    let name = query.capture_names()[capture.index as usize];
    if matches!(name, "module" | "comment") {
      highlights
        .push((name, capture.node.utf8_text(source.as_bytes()).unwrap()));
    }
  }
  assert_eq!(
    highlights,
    [("module", "sample"), ("comment", "//"), ("comment", "demo")]
  );
}
