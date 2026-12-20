#include "../src/scanner.c"
#include <assert.h>
#include <stddef.h>

typedef struct {
  TSLexer lexer;
  const wchar_t *cursor;
  const wchar_t *end;
} Input;

static void mock_advance(TSLexer *lexer, bool skip) {
  Input *input = (Input *)lexer;
  assert(*input->cursor);
  input->cursor++;
  if (skip) input->end = input->cursor;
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
    .end = source
  };
  return input;
}

static ptrdiff_t
check_token(const wchar_t *source, enum Token token, int length) {
  Input input = make_input(source);
  bool valid[TOKEN_COUNT] = {false};
  valid[token] = true;
  assert(tree_sitter_go_external_scanner_scan(NULL, &input.lexer, valid));
  assert(input.lexer.result_symbol == token);
  assert(input.end - source == length);
  return input.cursor - source;
}

static void
reject_word(const wchar_t *source, enum Token token, ptrdiff_t read) {
  Input input = make_input(source);
  bool valid[TOKEN_COUNT] = {false};
  valid[token] = true;
  assert(!tree_sitter_go_external_scanner_scan(NULL, &input.lexer, valid));
  assert(input.cursor - source == read);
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
  check_token(L"//", EMPTY_LINE, 2);
  check_token(L"  /*x*/", SPACE, 2);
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
  reject_word(L"return", IDENTIFIER, 6);
  reject_word(L"return\xd835\xdc9c", KW_RETURN, 8);
  reject_word(L"\xd835\xdfd9", IDENTIFIER, 2);
  assert(check_token(L"a\xd835\xdc9cx\xd83d\xde00", IDENTIFIER, 4) == 6);
  return 0;
}
