// 仕様: README.md#担当と-ok-の一覧
// 担当と OK の一覧（.github/ai-review-rules.yml）を読むための、YAML の小さな一部だけを読む読み手。
// ワークフローの実行環境に外の部品を入れず、道具の版の違い（yq は作りが 2 種類ある）にも左右されないように、自分で読む。
// 読めるのは、空白での字下げのブロックの対応と並び、一行の [a, "b"] の並び、引用符あり・なしの文字列、true と false だけ。
// それ以外の書き方（別名、複数行の文字列、{} の対応など）は、読み違えないよう、どれもエラーにする。
// ここで読める書き方は、どれも YAML（1.1 と 1.2）としても同じ意味に読める。YAML で文字列にならない値に見えるもの
// （数、日付、yes や on など）は、引用符で囲まないとエラーにして、ほかの道具と型が食い違わないようにする。

export class YamlSubsetError extends Error {}

const KEY_LINE = /^([A-Za-z0-9_-]+):(?:[ ]+(.*))?$/;
// YAML で特別な意味を持つ文字で始まる、引用符なしの文字列は受け付けない（* は別名、& は名前付けなど）
const SPECIAL_START = /^[*&!|>%@`{}[\],'"?:#-]/;
// YAML で null になる語。ここでは使わないので、読み違えないようエラーにする
const NULL_WORDS = new Set(["null", "Null", "NULL", "~"]);
// JavaScript のオブジェクトで特別な意味を持つ名前。自分の項目にならず、知らない名前のチェックもすり抜けるのでエラーにする
const RESERVED_KEYS = new Set(["__proto__"]);
// 読む文の大きさ（UTF-8 のバイト）と、入れ子の深さの上限。守られていないブランチの一覧も読むので、大きすぎる文や深すぎる入れ子で
// 読み手が止まったりスタックがあふれたりせず、エラーで返すため。担当と OK の一覧はこの何分の一にも届かない
export const MAX_TEXT_BYTES = 64 * 1024;
const MAX_DEPTH = 16;

// YAML 1.1 で真偽値になる語。大文字と小文字を区別せずに見る（true と false は真偽値として読む）
const BOOLEAN_LIKE_WORDS = new Set(["y", "n", "yes", "no", "on", "off"]);
// YAML 1.1 か 1.2 で数（2 進、8 進、16 進、60 進、小数、.inf、.nan）か日付になる書き方。
// 「2. データベースの形」のように、数で始まっても数にならない文字列は通す
const NUMBER_LIKE = new RegExp(
  `^(?:${[
    "[-+]?0b[01_]+",
    "[-+]?0o[0-7_]+",
    "[-+]?0x[0-9a-f_]+",
    "[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])*(?:\\.[0-9_.]*)?(?:e[-+]?[0-9]+)?",
    "[-+]?\\.[0-9][0-9_.]*(?:e[-+]?[0-9]+)?",
    "[-+]?\\.(?:inf|nan)",
    "[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[t ].*)?",
  ].join("|")})$`,
  "i",
);

/**
 * YAML の一部を読み、ふつうの値（オブジェクト、配列、文字列、真偽値、null）にする。
 * @param {string} text
 * @returns {unknown}
 */
export function parseYamlSubset(text) {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_TEXT_BYTES) {
    throw new YamlSubsetError(
      `${MAX_TEXT_BYTES} バイトより大きい（${bytes} バイト）`,
    );
  }
  const lines = toLines(text);
  if (lines.length === 0) {
    return null;
  }
  if (lines[0].indent !== 0) {
    throw new YamlSubsetError(
      `${lines[0].number} 行目: 最初の行は字下げしない`,
    );
  }
  const [value, next] = parseBlock(lines, 0, 0, 1);
  if (next < lines.length) {
    throw new YamlSubsetError(
      `${lines[next].number} 行目: 字下げがそろっていない`,
    );
  }
  return value;
}

/** コメントと空行を除き、字下げの幅と中身に分ける */
function toLines(text) {
  const result = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const number = index + 1;
    const leading = /^[ \t]*/.exec(raw)[0];
    if (leading.includes("\t")) {
      throw new YamlSubsetError(`${number} 行目: 字下げにタブは使えない`);
    }
    const content = stripComment(raw.slice(leading.length), number).trimEnd();
    if (content === "") {
      return;
    }
    if (content === "---" || content === "...") {
      throw new YamlSubsetError(
        `${number} 行目: 文書の区切り（${content}）は使えない`,
      );
    }
    result.push({ number, indent: leading.length, text: content });
  });
  return result;
}

/** 引用符の外の、空白かタブのあとか行頭の # から後ろを消す（YAML と同じ） */
function stripComment(text, number) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '"') {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
    } else if (quote === "'") {
      if (ch === "'") {
        if (text[i + 1] === "'") {
          i += 1;
        } else {
          quote = null;
        }
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (
      ch === "#" &&
      (i === 0 || text[i - 1] === " " || text[i - 1] === "\t")
    ) {
      return text.slice(0, i);
    }
  }
  if (quote !== null) {
    throw new YamlSubsetError(`${number} 行目: 引用符が閉じていない`);
  }
  return text;
}

function isSequenceItem(line) {
  return line.text === "-" || line.text.startsWith("- ");
}

/** lines[start] から、字下げが indent のブロックを読む。[値, 次の行の位置] を返す */
function parseBlock(lines, start, indent, depth) {
  return isSequenceItem(lines[start])
    ? parseSequence(lines, start, indent, depth)
    : parseMapping(lines, start, indent, depth);
}

function parseSequence(lines, start, indent, depth) {
  checkDepth(depth, lines[start]);
  const items = [];
  let i = start;
  while (
    i < lines.length &&
    lines[i].indent === indent &&
    isSequenceItem(lines[i])
  ) {
    const line = lines[i];
    const rest = line.text.slice(1).replace(/^ +/, "");
    if (rest === "") {
      const [value, next] = parseChild(lines, i + 1, indent, depth);
      items.push(value);
      i = next;
    } else if (KEY_LINE.test(rest)) {
      // 「- key: 値」は、- の後ろの位置で始まる対応として読む
      const innerIndent = indent + (line.text.length - rest.length);
      const replaced = [
        { number: line.number, indent: innerIndent, text: rest },
        ...lines.slice(i + 1),
      ];
      const [value, consumed] = parseMapping(
        replaced,
        0,
        innerIndent,
        depth + 1,
      );
      items.push(value);
      i += consumed;
    } else {
      items.push(parseInlineValue(rest, line.number));
      i += 1;
    }
  }
  return [items, i];
}

function parseMapping(lines, start, indent, depth) {
  checkDepth(depth, lines[start]);
  const map = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent) {
    const line = lines[i];
    if (isSequenceItem(line)) {
      throw new YamlSubsetError(
        `${line.number} 行目: 対応の中に並びの項目がある`,
      );
    }
    const match = KEY_LINE.exec(line.text);
    if (!match) {
      throw new YamlSubsetError(
        `${line.number} 行目: 「名前: 値」の形になっていない`,
      );
    }
    const [, key, rest] = match;
    if (RESERVED_KEYS.has(key)) {
      throw new YamlSubsetError(`${line.number} 行目: ${key} は名前に使えない`);
    }
    if (Object.hasOwn(map, key)) {
      throw new YamlSubsetError(`${line.number} 行目: ${key} が 2 回ある`);
    }
    if (rest === undefined || rest === "") {
      // 値が次の行から始まる。並びは、名前と同じ字下げで書いてもよい（YAML と同じ）
      const next = lines[i + 1];
      if (next && next.indent === indent && isSequenceItem(next)) {
        const [value, after] = parseSequence(lines, i + 1, indent, depth + 1);
        map[key] = value;
        i = after;
      } else {
        const [value, after] = parseChild(lines, i + 1, indent, depth);
        map[key] = value;
        i = after;
      }
    } else {
      map[key] = parseInlineValue(rest, line.number);
      i += 1;
    }
  }
  if (i < lines.length && lines[i].indent > indent) {
    throw new YamlSubsetError(`${lines[i].number} 行目: 字下げが深すぎる`);
  }
  return [map, i];
}

/** 親より深く字下げした子のブロックを読む。子がなければ null（YAML でも空の値は null） */
function parseChild(lines, start, parentIndent, depth) {
  const next = lines[start];
  if (!next || next.indent <= parentIndent) {
    return [null, start];
  }
  return parseBlock(lines, start, next.indent, depth + 1);
}

function checkDepth(depth, line) {
  if (depth > MAX_DEPTH) {
    throw new YamlSubsetError(
      `${line.number} 行目: 入れ子が ${MAX_DEPTH} 段より深い`,
    );
  }
}

/** 1 行に収まる値（並び、文字列、真偽値）を読む */
function parseInlineValue(text, number) {
  if (text.startsWith("[")) {
    if (!text.endsWith("]")) {
      throw new YamlSubsetError(`${number} 行目: [ の並びは 1 行で閉じる`);
    }
    const inner = text.slice(1, -1).trim();
    if (inner === "") {
      return [];
    }
    return splitFlowItems(inner, number).map((item) => {
      if (item === "" || item.startsWith("[")) {
        throw new YamlSubsetError(`${number} 行目: [ の並びの中身が読めない`);
      }
      // [ ] の中の引用符なしの値に括弧があると、YAML では誤りか別の意味になる
      if (!/^["']/.test(item) && /[[\]{}]/.test(item)) {
        throw new YamlSubsetError(
          `${number} 行目: [ の並びの中の ${item} は引用符で囲む`,
        );
      }
      return parseScalar(item, number);
    });
  }
  return parseScalar(text, number);
}

/** [ ] の中を、引用符の外のカンマで分ける */
function splitFlowItems(text, number) {
  const items = [];
  let quote = null;
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '"' && ch === "\\") {
      current += ch + (text[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (quote === null && (ch === '"' || ch === "'")) {
      quote = ch;
    } else if (quote === ch) {
      quote = null;
    }
    if (quote === null && ch === ",") {
      items.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (quote !== null) {
    throw new YamlSubsetError(`${number} 行目: 引用符が閉じていない`);
  }
  items.push(current.trim());
  return items;
}

function parseScalar(text, number) {
  if (text.startsWith('"')) {
    return parseDoubleQuoted(text, number);
  }
  if (text.startsWith("'")) {
    if (text.length < 2 || !text.endsWith("'")) {
      throw new YamlSubsetError(`${number} 行目: 引用符の後ろに文字がある`);
    }
    const inner = text.slice(1, -1);
    if (inner.replaceAll("''", "").includes("'")) {
      throw new YamlSubsetError(`${number} 行目: 引用符の後ろに文字がある`);
    }
    return inner.replaceAll("''", "'");
  }
  if (text === "true") {
    return true;
  }
  if (text === "false") {
    return false;
  }
  if (NULL_WORDS.has(text)) {
    throw new YamlSubsetError(
      `${number} 行目: ${text} は使えない。文字列なら引用符で囲む`,
    );
  }
  if (
    BOOLEAN_LIKE_WORDS.has(text.toLowerCase()) ||
    /^(?:true|false)$/i.test(text) ||
    NUMBER_LIKE.test(text)
  ) {
    throw new YamlSubsetError(
      `${number} 行目: ${text} は YAML では文字列にならないことがある。文字列なら引用符で囲む`,
    );
  }
  if (SPECIAL_START.test(text) || text.includes(": ") || text.endsWith(":")) {
    throw new YamlSubsetError(`${number} 行目: ${text} は引用符で囲む`);
  }
  return text;
}

function parseDoubleQuoted(text, number) {
  let result = "";
  for (let i = 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      const escaped = text[i + 1];
      if (escaped !== '"' && escaped !== "\\") {
        throw new YamlSubsetError(
          `${number} 行目: 使えるエスケープは \\" と \\\\ だけ`,
        );
      }
      result += escaped;
      i += 1;
    } else if (ch === '"') {
      if (i !== text.length - 1) {
        throw new YamlSubsetError(`${number} 行目: 引用符の後ろに文字がある`);
      }
      return result;
    } else {
      result += ch;
    }
  }
  throw new YamlSubsetError(`${number} 行目: 引用符が閉じていない`);
}
