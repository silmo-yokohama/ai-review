// 仕様: README.md#動き方
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildPromptPart,
  GuidelineError,
  main,
  MAX_GUIDELINE_BYTES,
  splitGuideline,
} from "./guideline.mjs";

// review-input と同じ形で全文を作る
const make = (docs) =>
  Object.entries(docs)
    .map(([name, body]) => `\n---\n\n以下は dev-guideline の ${name} の全文\n\n${body}\n`)
    .join("");
const full = {
  "README.md": "# dev-guideline\n強さの意味",
  "INDEX.md": "# ルールの一覧\n| APV-01 | 必須 |",
  "rules/approval.md": "# APV\n### APV-01 仕様と画面",
  "rules/roles.md": "# ROLE",
};

describe("splitGuideline", () => {
  it("見出しごとに分け、区切りの --- と前後の空行を落とす", () => {
    const docs = splitGuideline(make(full));
    assert.equal(docs.get("INDEX.md"), "# ルールの一覧\n| APV-01 | 必須 |");
    assert.equal(docs.get("rules/approval.md"), "# APV\n### APV-01 仕様と画面");
    assert.equal(docs.size, 4);
  });
  it("文書の中の --- は残す", () => {
    const docs = splitGuideline(make({ "README.md": "a\n\n---\n\nb" }));
    assert.equal(docs.get("README.md"), "a\n\n---\n\nb");
  });
  it("同じ見出しが 2 回あればエラー", () => {
    assert.throws(() => splitGuideline(make(full) + make({ "INDEX.md": "x" })), GuidelineError);
  });
});

describe("buildPromptPart", () => {
  it("INDEX と approval だけを順に入れる", () => {
    const part = buildPromptPart(make(full));
    assert.match(part, /以下は dev-guideline の INDEX\.md の全文[\s\S]*以下は dev-guideline の rules\/approval\.md の全文/);
    assert.doesNotMatch(part, /rules\/roles\.md|# dev-guideline/);
  });
  for (const name of ["README.md", "INDEX.md", "rules/approval.md"]) {
    it(`${name} がなければエラー`, () => {
      const docs = { ...full };
      delete docs[name];
      assert.throws(() => buildPromptPart(make(docs)), /がない/);
    });
    it(`${name} の中身が空ならエラー`, () => {
      assert.throws(() => buildPromptPart(make({ ...full, [name]: "  " })), /中身が空/);
    });
  }
  it("見出しのすぐあとに次の見出しが来ても、空としてエラー", () => {
    const text = make(full).replace("# APV\n### APV-01 仕様と画面", "");
    assert.throws(() => buildPromptPart(text), /rules\/approval\.md の中身が空/);
  });
  it("上限を超えたらエラー（日本語はバイトで数える）", () => {
    const big = "あ".repeat(Math.ceil(MAX_GUIDELINE_BYTES / 3) + 1);
    assert.throws(() => buildPromptPart(make({ ...full, "rules/roles.md": big })), /上限/);
  });
});

describe("main", () => {
  it("全文をファイルに置き、手順の部分を出して 0 で終わる", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "guideline-")), "dev-guideline");
    let out = "";
    const code = main([dir], { input: make(full), write: (t) => { out += t; }, error: () => {} });
    assert.equal(code, 0);
    assert.equal(readFileSync(join(dir, "all.md"), "utf8"), make(full));
    assert.match(out, /rules\/approval\.md の全文/);
  });
  it("読めないときは理由を出して 1 で終わり、何も出さない", () => {
    let out = "";
    let err = "";
    const code = main(["/tmp/x"], { input: "", write: (t) => { out += t; }, error: (t) => { err += t; } });
    assert.equal(code, 1);
    assert.equal(out, "");
    assert.match(err, /dev-guideline）を読めなかった: README\.md がない/);
  });
});
