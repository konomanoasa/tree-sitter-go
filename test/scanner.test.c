#include <assert.h>
#include <stddef.h>

#include "../src/tree_sitter/parser.h"

typedef struct {
  TSLexer lexer;
  const wchar_t *cursor;
  const wchar_t *start;
  const wchar_t *end;
} Input;

static void mock_advance(TSLexer *lexer, bool skip) {
  Input *input = (Input *)lexer;
  assert(*input->cursor);
  input->cursor++;
  if (skip) input->start = input->end = input->cursor;
  lexer->lookahead = *input->cursor;
}
static void mock_mark_end(TSLexer *lexer) {
  Input *input = (Input *)lexer;
  input->end = input->cursor;
}
static bool mock_eof(const TSLexer *lexer) {
  return !lexer->lookahead;
}

static Input make_input(const wchar_t *source) {
  Input input = {
    .lexer =
      {.lookahead = *source,
        .advance = mock_advance,
        .mark_end = mock_mark_end,
        .eof = mock_eof},
    .cursor = source,
    .start = source,
    .end = source
  };
  return input;
}

#ifdef TREE_SITTER_REUSE_ALLOCATOR
#include <stdlib.h>
void *(*ts_current_calloc)(size_t, size_t) = calloc;
void (*ts_current_free)(void *) = free;
#endif

#include "../src/scanner.c"

static bool scan_once(Input *input, const bool *valid) {
  void *scanner = tree_sitter_go_external_scanner_create();
  assert(scanner);
  bool scanned =
    tree_sitter_go_external_scanner_scan(scanner, &input->lexer, valid);
  tree_sitter_go_external_scanner_destroy(scanner);
  return scanned;
}

static ptrdiff_t
check_token(const wchar_t *source, enum Token token, int length) {
  Input input = make_input(source);
  bool valid[TOKEN_COUNT] = {false};
  valid[token] = true;
  assert(scan_once(&input, valid));
  assert(input.lexer.result_symbol == token);
  assert(input.end - input.start == length);
  return input.cursor - source;
}

static void
reject_token(const wchar_t *source, enum Token token, ptrdiff_t read) {
  Input input = make_input(source);
  bool valid[TOKEN_COUNT] = {false};
  valid[token] = true;
  assert(!scan_once(&input, valid));
  assert(input.cursor - source == read);
}

static bool recover(const wchar_t *source, enum Token token, int length) {
  Input input = make_input(source);
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; i++) valid[i] = true;
  return scan_once(&input, valid) &&
    input.lexer.result_symbol == token &&
    input.end - input.start == length;
}

static void check_recovered_function_name(void) {
  void *scanner = tree_sitter_go_external_scanner_create();
  assert(scanner);
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; i++) valid[i] = true;
  const wchar_t *source = L"func /**/ // c\r\n\xd835\xdc9c()";
  Input input = make_input(source);
  assert(tree_sitter_go_external_scanner_scan(scanner, &input.lexer, valid));
  assert(input.lexer.result_symbol == KW_FUNC);
  assert(input.end == source + 4);
  assert(input.cursor == source + 18);
  unsigned length = tree_sitter_go_external_scanner_serialize(scanner, buffer);
  assert(length == 1);

  tree_sitter_go_external_scanner_deserialize(scanner, NULL, 0);
  const wchar_t *name = source + 16;
  input = make_input(name);
  assert(tree_sitter_go_external_scanner_scan(scanner, &input.lexer, valid));
  assert(input.lexer.result_symbol == IDENTIFIER);
  tree_sitter_go_external_scanner_deserialize(scanner, buffer, length);
  input = make_input(L"/**/");
  assert(tree_sitter_go_external_scanner_scan(scanner, &input.lexer, valid));
  assert(input.lexer.result_symbol == RECOVERY);
  input = make_input(name);
  const bool expression[TOKEN_COUNT] = {[IDENTIFIER] = true};
  assert(
    !tree_sitter_go_external_scanner_scan(scanner, &input.lexer, expression)
  );
  input = make_input(name);
  assert(tree_sitter_go_external_scanner_scan(scanner, &input.lexer, valid));
  assert(input.lexer.result_symbol == FUNC_NAME);
  assert(input.end == name + 2);
  assert(tree_sitter_go_external_scanner_serialize(scanner, buffer) == 0);
  tree_sitter_go_external_scanner_destroy(scanner);
}

static void check_failed_allocation(void) {
  char buffer[] = {1};
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; i++) valid[i] = true;
  tree_sitter_go_external_scanner_deserialize(NULL, buffer, sizeof(buffer));
  Input input = make_input(L"func F()");
  assert(tree_sitter_go_external_scanner_scan(NULL, &input.lexer, valid));
  assert(input.lexer.result_symbol == KW_FUNC);
  assert(tree_sitter_go_external_scanner_serialize(NULL, buffer) == 0);
  input = make_input(L"F()");
  assert(tree_sitter_go_external_scanner_scan(NULL, &input.lexer, valid));
  assert(input.lexer.result_symbol == IDENTIFIER);
  tree_sitter_go_external_scanner_destroy(NULL);
}

int main(void) {
  assert(!source_char(0));
  assert(source_char(0xd7ff));
  assert(!source_char(0xd800));
  assert(!source_char(0xdfff));
  assert(source_char(0xe000));
  assert(!source_char(0xfeff));
  assert(source_char(0x16ea0));
  check_token(L"+ +", PLUS, 1);
  check_token(L"-2", MINUS, 1);
  check_token(L"< -", LESS, 1);
  check_token(L"&x", AMPERSAND, 1);
  check_token(L"/ *", SLASH, 1);
  check_token(L"//", EMPTY_LINE, 2);
  assert(check_token(L" \t\r/*x*/", INLINE_OPEN, 2) == 7);
  assert(check_token(L" \t\rx", IDENTIFIER, 1) == 4);
  check_token(L"/*x*/", INLINE_OPEN, 2);
  check_token(L"075_5", OCTAL_HEAD, 3);
  check_token(L"ffz", HEX_DIGITS, 2);
  check_token(L"1234", OCTAL_ESCAPE, 3);
  check_token(L"0001f30a!", LONG_ESCAPE, 8);
  check_token(L"e", DECIMAL_EXPONENT, 1);
  check_token(L" ", NUMBER_END, 0);
  check_token(L"/*x\n*/", MULTILINE_OPEN, 2);
  check_token(L"x*/y", BLOCK_TEXT, 1);
  check_token(L"xx***/", BLOCK_TEXT, 4);
  assert(check_token(L"text\xd800", LINE_TEXT, 4) == 5);
  assert(check_token(L"text\xd800", BLOCK_TEXT, 4) == 5);
  check_token(L"a\xd83d\xde00z\n", LINE_TEXT, 4);
  check_token(L"a\xd83d\xde00z*/", BLOCK_TEXT, 4);
  check_token(L"/*a\xd83d\xde00\n*/", MULTILINE_OPEN, 2);
  assert(check_token(L"text\xd800!", LINE_TEXT, 4) == 5);
  assert(check_token(L"a\xd800*/", BLOCK_TEXT, 1) == 2);
  assert(check_token(L"a_1\xd800", IDENTIFIER, 3) == 4);
  assert(check_token(L"\x3042\x2603\x3044", IDENTIFIER, 1) == 2);
  check_token(L"return", KW_RETURN, 6);
  check_token(L"return\xd835\xdc9c", IDENTIFIER, 8);
  check_token(L"F()", FUNC_NAME, 1);
  check_token(L"func /*\n*/ (x int)", SIGNATURE_FUNC, 4);
  check_token(L"func /*", SIGNATURE_FUNC, 4);
  reject_token(L"func //x\n F()", SIGNATURE_FUNC, 11);
  reject_token(L"func\t/*x*/_()", SIGNATURE_FUNC, 11);
  reject_token(L"return", FUNC_NAME, 6);
  reject_token(L" 1", DECIMAL_DIGITS, 0);
  reject_token(L" f", BYTE_ESCAPE, 0);
  check_recovered_function_name();
  check_failed_allocation();
  reject_token(L"/*x", SLASH, 3);
  reject_token(L"return", IDENTIFIER, 6);
  reject_token(L"return\xd835\xdc9c", KW_RETURN, 8);
  reject_token(L"\xd835\xdfd9", IDENTIFIER, 2);
  assert(check_token(L"a\xd835\xdc9cx\xd83d\xde00", IDENTIFIER, 4) == 6);
  assert(recover(L"name+", IDENTIFIER, 4));
  assert(recover(L"func(", KW_FUNC, 4));
  assert(recover(L"-x", MINUS, 1));
  assert(recover(L"/x", SLASH, 1));
  assert(recover(L"//if\n", RECOVERY, 4));
  assert(recover(L"/*if\n*/x", RECOVERY, 7));
  assert(recover(L"/**/", RECOVERY, 4));
  assert(recover(L"/*if", RECOVERY, 4));
  assert(recover(L"//\xfeff if\n", RECOVERY, 6));
  assert(recover(L"/*\xd800 if\xfeff/ */x", RECOVERY, 11));
  assert(recover(L" \t\rx", IDENTIFIER, 1));
  assert(recover(L" \t\r/*x*/", RECOVERY, 5));
  assert(!recover(L"1", DECIMAL_DIGITS, 1));
  assert(!recover(L" 1", DECIMAL_DIGITS, 1));
  return 0;
}
