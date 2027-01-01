// 仕様: README.md#判定を-main-の守りに伝える
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ToolError } from "../tools/lib/github.mjs";
import { AI_REVIEW_RUN, REVIEW_OUTCOME } from "../tools/lib/pr.mjs";
import { CONTEXT, DESCRIPTION, statusOf, syncVerdicts } from "./verdict.mjs";

const BOT = { login: "github-actions[bot]", type: "Bot" };
const OLD = "0000000aaaa";
const HEAD = "1111111aaaa";
const REPO = { full_name: "o/r", default_branch: "main" };
const review = (commit, verdict, extra = {}) => ({
  user: BOT,
  state: "COMMENTED",
  commit_id: commit,
  body: `## レビュー結果\n\n${verdict}\n\n対象: ${commit}\n`,
  ...extra,
});
const skipped = { body: "## AI レビューを省いた\n\n対象\n" };
const pull = (number, { sha = HEAD, ref = "feat/x" } = {}) => ({
  number,
  html_url: `https://example.invalid/pr/${number}`,
  head: { sha, ref, repo: REPO },
  base: { ref: "main", repo: REPO },
});
const stateOf = (reviews, options) => statusOf(pull(1, options), reviews).state;

describe("AI レビューの判定から印を決める", () => {
  it("最新のコミットが「マージ可」のときだけ合格", () => {
    assert.equal(stateOf([review(HEAD, "マージ可")]), "success");
  });

  it("「マージ不可」「レビューできなかった」、読めない結果は不合格", () => {
    for (const verdict of ["マージ不可", "レビューできなかった", "マージ可 ／ マージ不可", ""]) {
      assert.equal(stateOf([review(HEAD, verdict)]), "failure", verdict);
    }
  });

  it("レビューがない、古いコミットへのレビューしかない（Dependabot の作り直し）ときは待ち", () => {
    assert.equal(stateOf([]), "pending");
    assert.equal(stateOf([review(OLD, "マージ可")]), "pending");
  });

  it("同じコミットの再レビューでは、新しいほうで決める", () => {
    assert.equal(stateOf([review(HEAD, "マージ不可"), review(HEAD, "マージ可")]), "success");
    assert.equal(stateOf([review(HEAD, "マージ可"), review(HEAD, "マージ不可")]), "failure");
  });

  it("ほかの人が書いた、取り下げられた「マージ可」は数えない", () => {
    const person = { user: { login: "x", type: "User" } };
    assert.equal(stateOf([review(HEAD, "マージ可", person)]), "pending");
    assert.equal(stateOf([review(HEAD, "マージ可", { state: "DISMISSED" })]), "pending");
  });

  it("省いた知らせは、release から既定のブランチへの PR でだけ合格", () => {
    const notice = [review(HEAD, "", skipped)];
    assert.equal(stateOf(notice, { ref: "release/v2" }), "success");
    assert.equal(stateOf(notice), "failure");
  });

  it("どの状態にも、合否と、GitHub の上限（140 文字）に収まる説明がある", () => {
    assert.deepEqual(Object.keys(DESCRIPTION).sort(), Object.keys(REVIEW_OUTCOME).sort());
    for (const [state, text] of Object.entries(DESCRIPTION)) {
      assert.ok(text.length > 0 && text.length <= 140, state);
      assert.ok(["success", "failure", "pending"].includes(REVIEW_OUTCOME[state]), state);
    }
  });
});

/** GitHub の偽物。付けた印は、次に読むときに先頭に出る */
function fakeGitHub(pulls, { reviews = {}, statuses = {}, broken = [] } = {}) {
  const posts = [];
  const api = (method, path, body) => {
    const number = Number(/pulls\/(\d+)\/reviews/.exec(path)?.[1]);
    if (broken.includes(number)) {
      throw new ToolError("HTTP 502", { status: 502 });
    }
    if (number) return reviews[number] ?? [];
    if (path.startsWith("repos/o/r/pulls?state=open&")) return pulls;
    const sha = /(?:commits|statuses)\/(\w+)/.exec(path)[1];
    statuses[sha] ??= [];
    if (method === "GET") return statuses[sha];
    posts.push({ sha, ...body });
    statuses[sha].unshift({ ...body, creator: BOT });
  };
  return { api, posts, run: () => syncVerdicts("o/r", { api, write: () => {} }) };
}

describe("開いている PR に印を付ける", () => {
  it("全部の PR の最新のコミットに、必須の検査の名前で付ける。変わらなければ付け直さない", () => {
    const github = fakeGitHub([pull(1), pull(2, { sha: OLD })], {
      reviews: { 1: [review(HEAD, "マージ不可")] },
    });
    github.run();
    assert.deepEqual(
      github.posts.map(({ sha, state, context }) => ({ sha, state, context })),
      [
        { sha: HEAD, state: "failure", context: CONTEXT },
        { sha: OLD, state: "pending", context: CONTEXT },
      ],
    );
    github.run();
    assert.equal(github.posts.length, 2);
  });

  it("手で流した再レビューで判定が変われば、付け直す", () => {
    const reviews = { 1: [review(HEAD, "マージ不可")] };
    const github = fakeGitHub([pull(1)], { reviews });
    github.run();
    reviews[1].push(review(HEAD, "マージ可"));
    github.run();
    assert.deepEqual(github.posts.map(({ state }) => state), ["failure", "success"]);
  });

  it("ほかの人が同じ名前で付けた印は、正しい印と見なさない", () => {
    const fake = { context: CONTEXT, ...statusOf(pull(1), [review(HEAD, "マージ可")]), creator: { login: "x" } };
    const github = fakeGitHub([pull(1)], {
      reviews: { 1: [review(HEAD, "マージ可")] },
      statuses: { [HEAD]: [fake] },
    });
    github.run();
    assert.equal(github.posts.length, 1);
  });

  it("同じコミットを先頭にする PR が何本かあれば、いちばん止まる側の判定を 1 回だけ付ける", () => {
    for (const [first, second, expected] of [
      ["マージ可", "マージ不可", "failure"],
      ["マージ不可", "マージ可", "failure"],
      ["マージ可", null, "pending"],
      [null, "マージ不可", "failure"],
      ["マージ可", "マージ可", "success"],
    ]) {
      const reviewsOf = (verdict) => (verdict ? [review(HEAD, verdict)] : []);
      const github = fakeGitHub([pull(2), pull(1)], {
        reviews: { 2: reviewsOf(first), 1: reviewsOf(second) },
      });
      assert.deepEqual(github.run().set, [{ numbers: [2, 1], state: expected }]);
      github.run();
      assert.equal(github.posts.length, 1, `${first} と ${second}`);
    }
  });

  it("同じコミットの PR のうち 1 本でも判定を読めなければ、ほかの PR の合格を付けない", () => {
    const github = fakeGitHub([pull(2), pull(1)], {
      broken: [1],
      reviews: { 2: [review(HEAD, "マージ可")] },
    });
    assert.deepEqual(github.run(), { failed: [2, 1], set: [] });
  });

  it("1 つの PR で失敗しても残りを続け、失敗を返す", () => {
    const github = fakeGitHub([pull(1), pull(2, { sha: OLD })], {
      broken: [1],
      reviews: { 2: [review(OLD, "マージ可")] },
    });
    assert.deepEqual(github.run(), { failed: [1], set: [{ numbers: [2], state: "success" }] });
  });
});

describe("印の名前とひな形のつなぎ", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("印の名前は、ひな形の呼び出し口のジョブと、review.yml のジョブの名前から決まる", () => {
    const [caller, called] = CONTEXT.split(" / ");
    assert.match(read("../templates/ai-review.yml"), new RegExp(`^ {2}${caller}:$`, "m"));
    assert.match(read("../.github/workflows/review.yml"), new RegExp(`^ {2}${called}:$`, "m"));
    assert.match(CONTEXT, AI_REVIEW_RUN);
  });

  it("ひな形のきっかけは、呼び出し口のワークフローの名前と同じ", () => {
    const name = /^name: (.+)$/m.exec(read("../templates/ai-review.yml"))[1];
    assert.ok(read("../templates/ai-review-verdict.yml").includes(`workflows: [${name}]`));
  });
});
