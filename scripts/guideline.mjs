// 仕様: README.md#動き方
// 開発の共通の決まり（dev-guideline の review-input の出力）を受け取り、全文を渡されたファイルに置き、
// まとめ役の手順に入れる部分（INDEX.md と rules/approval.md）を標準出力に出す。
// 決まりを読めないまま OK が要らないと見なさないため、要る文書が欠けている、中身が空、大きすぎるときは、理由を出して 1 で終わる。
// 外の部品は使わない（Node の標準だけ）。
//   使い方: printf '%s' "$GUIDELINE" | node scripts/guideline.mjs 置くファイル
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

// review-input が文書ごとに置く見出しの形。dev-guideline の review-input/action.yml と合わせる（README.md の版の決まり）
const MARKER = /^以下は dev-guideline の (.+) の全文$/;
// 見出しとして扱う名前の形。review-input が出すのは README.md、INDEX.md、rules/ の文書だけ。
// dev-guideline の review-input/action.yml と合わせる（README.md の版の決まり）
const NAME = /^(README\.md|INDEX\.md|rules\/[a-z0-9-]+\.md)$/;
// review-input が見出しの前に置く区切り（空行、---、空行）。この直後の行だけを見出しとして扱う。
// dev-guideline の review-input/action.yml と合わせる（README.md の版の決まり）
const SEPARATOR = ["", "---", ""];
// INDEX.md の分野の見出し（例: `## [APV …](rules/approval.md)`）。ここに載る rules/ の文書だけを本物と見なす。
// dev-guideline の scripts/check.mjs が作る INDEX.md の形と合わせる（README.md の版の決まり）
const INDEX_DOC = /^## \[.+\]\((rules\/[a-z0-9-]+\.md)\)$/;
// 必ずなければならない文書。手順に入れるものと、強さと上書きの意味を書いた README
export const REQUIRED = ["README.md", "INDEX.md", "rules/approval.md"];
// 手順に入れる文書。順に並べる
export const IN_PROMPT = ["INDEX.md", "rules/approval.md"];
// 全文の大きさの上限。全文は環境変数でこの action に渡り、1 つ 128KiB（131,072 バイト）までなので、手前で分かる理由で止める
export const MAX_GUIDELINE_BYTES = 110000;

export class GuidelineError extends Error {}

/**
 * 全文を、見出しごとの文書に分ける。
 * 見出しとして扱うのは、区切り（空行、---、空行）の直後にある見出しの形の行だけ。
 * 文書の本文の中に見出しの形の行があっても、区切りの直後でなければ本文として残す（文書が黙って切れないように）。
 * 区切りの直後の見出しの名前が README.md、INDEX.md、rules/*.md の形でなければエラーにする。
 * 文書の区切りと前後の空行は中身に入れない
 * @param {string} text review-input の出力
 * @returns {Map<string, string>} 文書の名前から中身へ
 */
export function splitGuideline(text) {
  const docs = new Map();
  let name = null;
  let lines = [];
  const flush = () => {
    if (name === null) return;
    while (lines.length > 0 && lines.at(-1).trim() === "") lines.pop();
    while (lines.length > 0 && lines[0].trim() === "") lines.shift();
    if (docs.has(name)) {
      throw new GuidelineError(`${name} の見出しが 2 回ある`);
    }
    docs.set(name, lines.join("\n"));
  };
  const all = text.split("\n");
  for (let i = 0; i < all.length; i += 1) {
    const line = all[i];
    const hit = MARKER.exec(line);
    // 直前の 3 行が区切りかどうか。最初の文書の前も、review-input は同じ区切りを置く
    const afterSeparator =
      i >= SEPARATOR.length &&
      SEPARATOR.every((sep, k) => all[i - SEPARATOR.length + k].trim() === sep);
    if (hit && afterSeparator) {
      if (!NAME.test(hit[1])) {
        throw new GuidelineError(`見出しの名前「${hit[1]}」が README.md、INDEX.md、rules/*.md の形でない`);
      }
      // 見出しの前に置かれた区切りは、前の文書の中身に入れない
      lines.splice(lines.length - SEPARATOR.length, SEPARATOR.length);
      flush();
      name = hit[1];
      lines = [];
    } else if (name !== null) {
      lines.push(line);
    }
  }
  flush();
  return docs;
}

/**
 * 文書の顔ぶれを INDEX.md の一覧と突き合わせる。
 * ある文書の本文の途中に、区切りと見出しの形の行がそろっていると、その文書がそこで切れ、残りが別の名前の文書になる。
 * INDEX.md に載っていない名前ならここで止まり、載っている名前なら本物と 2 回目になって splitGuideline で止まる。
 * どちらでも、文書が黙って切れたまま進まない
 * @param {Map<string, string>} docs 文書の名前から中身へ
 */
export function checkDocList(docs) {
  const listed = new Set(
    docs
      .get("INDEX.md")
      .split("\n")
      .map((line) => INDEX_DOC.exec(line)?.[1])
      .filter(Boolean),
  );
  if (!listed.has("rules/approval.md")) {
    throw new GuidelineError("INDEX.md の文書の一覧に rules/approval.md がない");
  }
  for (const name of docs.keys()) {
    if (name.startsWith("rules/") && !listed.has(name)) {
      throw new GuidelineError(`${name} が INDEX.md の文書の一覧に載っていない`);
    }
  }
  for (const name of listed) {
    if (!docs.has(name)) {
      throw new GuidelineError(`INDEX.md に載っている ${name} がない`);
    }
  }
}

/**
 * 全文を確かめ、手順に入れる部分を作る
 * @param {string} text review-input の出力
 */
export function buildPromptPart(text) {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_GUIDELINE_BYTES) {
    throw new GuidelineError(
      `決まりの全文が ${bytes} バイトで、上限の ${MAX_GUIDELINE_BYTES} バイトを超えた（README.md の版の決まり）`,
    );
  }
  const docs = splitGuideline(text);
  for (const name of REQUIRED) {
    if (!docs.has(name)) {
      throw new GuidelineError(`${name} がない`);
    }
    if (docs.get(name).trim() === "") {
      throw new GuidelineError(`${name} の中身が空`);
    }
  }
  checkDocList(docs);
  return IN_PROMPT.map(
    (name) => `---\n\n以下は dev-guideline の ${name} の全文\n\n${docs.get(name)}\n`,
  ).join("\n");
}

/**
 * コマンドの入り口
 * @param {string[]} args 全文を置くファイル
 * @param {{input?: string, write?: (text: string) => void, error?: (text: string) => void}} [deps] テストで差し替える口
 * @returns {number} 終わりのコード
 */
export function main(
  args,
  {
    input,
    write = (text) => process.stdout.write(text),
    error = (text) => process.stderr.write(text),
  } = {},
) {
  const [file] = args;
  try {
    if (!file) throw new GuidelineError("全文を置くファイルが渡されていない");
    const text = input ?? readFileSync(0, "utf8");
    const part = buildPromptPart(text);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    write(part);
    return 0;
  } catch (e) {
    const reason = e instanceof GuidelineError ? e.message : `思わぬエラー: ${e?.message ?? e}`;
    error(`開発の共通の決まり（dev-guideline）を読めなかった: ${reason}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
