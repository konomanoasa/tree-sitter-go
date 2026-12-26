#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"
#include "tokens.h"
#include <string.h>

void *tree_sitter_go_external_scanner_create(void) {
  return ts_calloc(1, sizeof(bool));
}
void tree_sitter_go_external_scanner_destroy(void *payload) {
  ts_free(payload);
}
unsigned
tree_sitter_go_external_scanner_serialize(void *payload, char *buffer) {
  if (!payload || !*(bool *)payload) return 0;
  buffer[0] = 1;
  return 1;
}
void tree_sitter_go_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  if (payload) *(bool *)payload = length && buffer[0];
}

static void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static bool source_char(int32_t c) {
  return c > 0 && c != 0xfeff && (c < 0xd800 || c > 0xdfff);
}

static void look_past_boundary(TSLexer *lexer) {
  if (lexer->lookahead > 127 || lexer->lookahead < 0) advance(lexer);
}

static int32_t take_source_char(TSLexer *lexer) {
  const int32_t c = lexer->lookahead;
  if (c >= 0xd800 && c <= 0xdbff) {
    advance(lexer);
    const int32_t low = lexer->lookahead;
    if (low < 0xdc00 || low > 0xdfff) return -1;
    advance(lexer);
    return 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
  }
  if (!source_char(c)) {
    look_past_boundary(lexer);
    return -1;
  }
  advance(lexer);
  return c;
}

static bool starts_identifier(int32_t c) {
  return set_contains(
    identifier_start,
    sizeof(identifier_start) / sizeof(*identifier_start),
    c
  );
}

static bool followed_by_name(TSLexer *lexer, int32_t c) {
  for (;;) {
    while (c == ' ' || c == '\t' || c == '\n' || c == '\r')
      c = take_source_char(lexer);
    if (c != '/') return starts_identifier(c);
    c = take_source_char(lexer);
    if (c == '/') {
      do c = take_source_char(lexer);
      while (c >= 0 && c != '\n');
    } else if (c == '*') {
      do {
        c = take_source_char(lexer);
        if (c < 0) return false;
      } while (c != '*' || lexer->lookahead != '/');
      advance(lexer);
      c = take_source_char(lexer);
    } else return false;
  }
}

static bool scan_word(TSLexer *lexer, const bool *valid, bool *expect_name) {
  const uint32_t digits = sizeof(decimal_digits) / sizeof(*decimal_digits);
  char word[sizeof(keywords[0].name)];
  size_t length = 0;
  int32_t c;
  for (;;) {
    lexer->mark_end(lexer);
    c = take_source_char(lexer);
    if (
      !starts_identifier(c) &&
      !(length && set_contains(decimal_digits, digits, c))
    )
      break;
    if (c > 127) length = sizeof(word);
    else if (length < sizeof(word)) word[length++] = (char)c;
  }
  if (!length) return false;
  lexer->result_symbol = IDENTIFIER;
  if (length < sizeof(word)) {
    word[length] = '\0';
    for (size_t i = 0; i < sizeof(keywords) / sizeof(*keywords); i++) {
      if (!strcmp(word, keywords[i].name)) {
        lexer->result_symbol = keywords[i].token;
        break;
      }
    }
  }
  bool named = false;
  if (lexer->result_symbol == KW_FUNC && valid[SIGNATURE_FUNC]) {
    named = followed_by_name(lexer, c);
    if (!valid[KW_FUNC] && !named) lexer->result_symbol = SIGNATURE_FUNC;
  } else if (lexer->result_symbol == IDENTIFIER) {
    if (
      (expect_name && *expect_name) || (valid[FUNC_NAME] && !valid[IDENTIFIER])
    )
      lexer->result_symbol = FUNC_NAME;
  }
  if (!valid[lexer->result_symbol]) return false;
  if (expect_name) *expect_name = named;
  return true;
}

static unsigned digit(int32_t c) {
  if (c >= '0' && c <= '9') return (unsigned)(c - '0');
  if (c >= 'a' && c <= 'f') return (unsigned)(c - 'a' + 10);
  if (c >= 'A' && c <= 'F') return (unsigned)(c - 'A' + 10);
  return 16;
}

static bool octal_head(TSLexer *lexer) {
  advance(lexer);
  if (lexer->lookahead != '_' && digit(lexer->lookahead) >= 10) return false;
  while (digit(lexer->lookahead) < 8) advance(lexer);
  lexer->mark_end(lexer);
  while (lexer->lookahead == '_' || digit(lexer->lookahead) < 10)
    advance(lexer);
  const int32_t next = lexer->lookahead;
  if (next == '.' || next == 'e' || next == 'E' || next == 'i') return false;
  lexer->result_symbol = OCTAL_HEAD;
  return true;
}

static bool emit(TSLexer *lexer, enum Token token) {
  lexer->result_symbol = token;
  lexer->mark_end(lexer);
  return true;
}

static bool text(TSLexer *lexer, enum Token token, int32_t delimiter) {
  const bool escaped = token == STRING_CONTENT || token == RUNE_CONTENT;
  bool any = false;
  lexer->result_symbol = token;
  while (lexer->lookahead != delimiter) {
    const int32_t c = lexer->lookahead;
    if (escaped && (c == '\\' || c == '\n')) break;
    const bool star = token == BLOCK_TEXT && c == '*';
    if (star || !source_char(c)) lexer->mark_end(lexer);
    if (take_source_char(lexer) < 0 || (star && lexer->lookahead == '/'))
      return any;
    any = true;
    if (token == RUNE_CONTENT) break;
  }
  lexer->mark_end(lexer);
  look_past_boundary(lexer);
  return any;
}

static bool single(TSLexer *lexer, enum Token token) {
  advance(lexer);
  return emit(lexer, token);
}

static bool number_part(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  if (c == '_' && valid[DIGIT_SEPARATOR]) return single(lexer, DIGIT_SEPARATOR);
  if (c == '.' && valid[POINT]) return single(lexer, POINT);
  if (c == 'i' && valid[IMAGINARY_SUFFIX])
    return single(lexer, IMAGINARY_SUFFIX);
  if ((c == 'e' || c == 'E') && valid[DECIMAL_EXPONENT])
    return single(lexer, DECIMAL_EXPONENT);
  if ((c == 'p' || c == 'P') && valid[HEX_EXPONENT])
    return single(lexer, HEX_EXPONENT);
  enum Token token = valid[HEX_DIGITS] ? HEX_DIGITS
    : valid[OCTAL_DIGITS]              ? OCTAL_DIGITS
    : valid[BINARY_DIGITS]             ? BINARY_DIGITS
                                       : DECIMAL_DIGITS;
  unsigned base = token == HEX_DIGITS ? 16
    : token == OCTAL_DIGITS           ? 8
    : token == BINARY_DIGITS          ? 2
                                      : 10;
  if (valid[token] && digit(c) < base) {
    do advance(lexer);
    while (digit(lexer->lookahead) < base);
    if (base < 10 && lexer->lookahead == '.') return false;
    return emit(lexer, token);
  }
  return valid[NUMBER_END] && emit(lexer, NUMBER_END);
}

static bool escape_digits(TSLexer *lexer, enum Token token) {
  unsigned length = token == OCTAL_ESCAPE ? 3
    : token == BYTE_ESCAPE                ? 2
    : token == SHORT_ESCAPE               ? 4
                                          : 8;
  unsigned base = token == OCTAL_ESCAPE ? 8 : 16;
  unsigned value = 0;
  for (unsigned i = 0; i < length; i++) {
    unsigned d = digit(lexer->lookahead);
    if (d >= base) return false;
    value = value * base + d;
    advance(lexer);
  }
  if (
    value > 0x10ffff ||
    (value >= 0xd800 && value <= 0xdfff) ||
    (base == 8 && value > 255)
  )
    return false;
  return emit(lexer, token);
}

static bool escape(TSLexer *lexer, int32_t quote) {
  advance(lexer);
  int32_t c = lexer->lookahead;
  if (
    c == quote ||
    c == '\\' ||
    c == 'a' ||
    c == 'b' ||
    c == 'f' ||
    c == 'n' ||
    c == 'r' ||
    c == 't' ||
    c == 'v'
  )
    return single(lexer, ESCAPE);
  if (c == 'x') return single(lexer, BYTE_PREFIX);
  if (c == 'u') return single(lexer, SHORT_PREFIX);
  if (c == 'U') return single(lexer, LONG_PREFIX);
  return digit(c) < 8 && emit(lexer, OCTAL_PREFIX);
}

static bool quoted(TSLexer *lexer, const bool *valid) {
  bool raw = valid[RAW_CLOSE];
  bool rune = valid[RUNE_CONTENT] || valid[RUNE_CLOSE];
  int32_t quote = raw ? '`' : rune ? '\'' : '"';
  if (lexer->lookahead == quote) {
    enum Token end = raw ? RAW_CLOSE : rune ? RUNE_CLOSE : STRING_CLOSE;
    return valid[end] && single(lexer, end);
  }
  enum Token token = raw ? RAW_CONTENT : rune ? RUNE_CONTENT : STRING_CONTENT;
  if (!valid[token]) return false;
  if (!raw && lexer->lookahead == '\\') return escape(lexer, quote);
  return text(lexer, token, quote);
}

static bool space(TSLexer *lexer) {
  while (
    lexer->lookahead == ' ' ||
    lexer->lookahead == '\t' ||
    lexer->lookahead == '\r'
  )
    advance(lexer);
  return emit(lexer, SPACE);
}

static bool short_operator(TSLexer *lexer, enum Token token) {
  int32_t first = lexer->lookahead;
  advance(lexer);
  int32_t next = lexer->lookahead;
  if (next == first || next == '=') return false;
  if (first == '<' && next == '-') return false;
  if (first == '&' && next == '^') return false;
  return emit(lexer, token);
}

static bool skip_comment(TSLexer *lexer) {
  const bool block = lexer->lookahead == '*';
  int32_t previous = 0;
  advance(lexer);
  while (!lexer->eof(lexer)) {
    const int32_t c = lexer->lookahead;
    if (!block && c == '\n') break;
    advance(lexer);
    if (block && previous == '*' && c == '/') break;
    previous = c;
  }
  return emit(lexer, RECOVERY);
}

static bool slash(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (valid[RECOVERY] && (lexer->lookahead == '/' || lexer->lookahead == '*'))
    return skip_comment(lexer);
  if (lexer->lookahead == '/') {
    advance(lexer);
    enum Token token =
      lexer->eof(lexer) || lexer->lookahead == '\n' ? EMPTY_LINE : LINE_OPEN;
    return valid[token] && emit(lexer, token);
  }
  if (lexer->lookahead != '*')
    return valid[SLASH] && lexer->lookahead != '=' && emit(lexer, SLASH);
  advance(lexer);
  lexer->mark_end(lexer);
  while (lexer->lookahead != '\n') {
    int32_t c = lexer->lookahead;
    if (take_source_char(lexer) < 0 || (c == '*' && lexer->lookahead == '/'))
      break;
  }
  lexer->result_symbol =
    lexer->lookahead == '\n' ? MULTILINE_OPEN : INLINE_OPEN;
  look_past_boundary(lexer);
  return valid[lexer->result_symbol];
}

bool tree_sitter_go_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  const bool recovering = valid[RECOVERY];
  if (!recovering) {
    if (valid[BLOCK_TEXT]) return text(lexer, BLOCK_TEXT, 0);
    if (valid[LINE_TEXT]) return text(lexer, LINE_TEXT, '\n');
    if (
      valid[NUMBER_END] ||
      valid[DECIMAL_DIGITS] ||
      valid[BINARY_DIGITS] ||
      valid[OCTAL_DIGITS] ||
      valid[HEX_DIGITS] ||
      valid[DIGIT_SEPARATOR] ||
      valid[DECIMAL_EXPONENT] ||
      valid[HEX_EXPONENT]
    )
      return number_part(lexer, valid);
    if (
      valid[RAW_CLOSE] ||
      valid[RUNE_CLOSE] ||
      valid[RUNE_CONTENT] ||
      valid[STRING_CLOSE]
    )
      return quoted(lexer, valid);
    if (valid[BYTE_ESCAPE]) return escape_digits(lexer, BYTE_ESCAPE);
    if (valid[SHORT_ESCAPE]) return escape_digits(lexer, SHORT_ESCAPE);
    if (valid[LONG_ESCAPE]) return escape_digits(lexer, LONG_ESCAPE);
    if (valid[OCTAL_ESCAPE]) return escape_digits(lexer, OCTAL_ESCAPE);
  }
  switch (lexer->lookahead) {
    case ' ':
    case '\t':
    case '\r':
      // Recovery would admit spaces inside literals.
      return !recovering && valid[SPACE] && space(lexer);
    case '0':
      return !recovering && valid[OCTAL_HEAD] && octal_head(lexer);
    case '+':
      return valid[PLUS] && short_operator(lexer, PLUS);
    case '-':
      return valid[MINUS] && short_operator(lexer, MINUS);
    case '<':
      return valid[LESS] && short_operator(lexer, LESS);
    case '&':
      return valid[AMPERSAND] && short_operator(lexer, AMPERSAND);
    case '/':
      return slash(lexer, valid);
    default:
      return scan_word(lexer, valid, payload);
  }
}
