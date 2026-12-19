// 仕様: README.md#動き方
// 開発の共通の決まり（dev-guideline の review-input の出力）を受け取り、全文をファイルに置き、
// まとめ役の手順に入れる部分（INDEX.md と rules/approval.md）を標準出力に出す。
// 決まりを読めないまま OK が要らないと見なさないため、要る文書が欠けている、中身が空、大きすぎるときは、理由を出して 1 で終わる。
// 外の部品は使わない（Node の標準だけ）。
//   使い方: printf '%s' "$GUIDELINE" | node scripts/guideline.mjs 置くフォルダ
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// review-input が文書ごとに置く見出しの形。dev-guideline の review-input/action.yml と合わせる（README.md の版の決まり）
const MARKER = /^以下は dev-guideline の (.+) の全文$/;
// 必ずなければならない文書。手順に入れるものと、強さと上書きの意味を書いた README
export const REQUIRED = ["README.md", "INDEX.md", "rules/approval.md"];
// 手順に入れる文書。順に並べる
export const IN_PROMPT = ["INDEX.md", "rules/approval.md"];
// 全文の大きさの上限。全文は環境変数でこの action に渡り、1 つ 128KiB（131,072 バイト）までなので、手前で分かる理由で止める
export const MAX_GUIDELINE_BYTES = 110000;

export class GuidelineError extends Error {}

/**
 * 全文を、見出しごとの文書に分ける。文書の区切りの `---` と前後の空行は中身に入れない
 * @param {string} text review-input の出力
 * @returns {Map<string, string>} 文書の名前から中身へ
 */
export function splitGuideline(text) {
  const docs = new Map();
  let name = null;
  let lines = [];
  const flush = () => {
    if (name === null) return;
    // 次の文書の前に review-input が置く区切り（空行、---、空行）を落とす
    while (lines.length > 0 && /^(---)?\s*$/.test(lines.at(-1))) lines.pop();
    while (lines.length > 0 && lines[0].trim() === "") lines.shift();
    if (docs.has(name)) {
      throw new GuidelineError(`${name} の見出しが 2 回ある`);
    }
    docs.set(name, lines.join("\n"));
  };
  for (const line of text.split("\n")) {
    const hit = MARKER.exec(line);
    if (hit) {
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
  return IN_PROMPT.map(
    (name) => `---\n\n以下は dev-guideline の ${name} の全文\n\n${docs.get(name)}\n`,
  ).join("\n");
}

/**
 * コマンドの入り口
 * @param {string[]} args 置くフォルダ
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
  const [dir] = args;
  try {
    if (!dir) throw new GuidelineError("置くフォルダが渡されていない");
    const text = input ?? readFileSync(0, "utf8");
    const part = buildPromptPart(text);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "all.md"), text);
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
