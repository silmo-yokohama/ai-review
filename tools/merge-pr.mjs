// 仕様: README.md#作業する-ai-の道具
// 共通のマージの条件（dev-guideline の FLOW-11）を確かめ、全部そろっていれば squash でマージする。
// OK が要る PR（本文の「SilMo さんの OK」か最新の AI レビューが「要る」）と、受け入れる警告がある PR は、
// --ok に SilMo さんの OK（言葉か、それがある場所）を渡さないとマージしない。渡した OK はマージのコミットに残す。
// 確かめた先頭のコミットを GitHub に渡すので、確かめたあとに push があればマージは断られる。
// main のコミットは、共通の PR の流れのとおり、題を「PR のタイトル (#番号)」、本文を PR のコミットの題の箇条書きにする。
// release への PR だけの引数が 2 つある（dev-guideline の FLOW-11、FLOW-14）。
// - --screen-later: 画面の OK（APV-01）だけが要る PR を、OK を main へ入れる PR でもらうことにして、先に release へ入れる
// - --merge-commit: main の取り込みでぶつかりを直した PR を、squash ではなくマージのコミットで入れる
// 使い方: node tools/merge-pr.mjs --pr 番号 [--ok "SilMo さんの OK"] [--screen-later] [--merge-commit] [--dry-run] [--repo owner/name]

import { parse, runIfMain } from "./lib/cli.mjs";
import { prNumber, resolveRepo, ToolError } from "./lib/github.mjs";
import {
  evaluate,
  formatConditions,
  intoRelease,
  MANUAL_CONDITIONS,
} from "./lib/pr.mjs";

const USAGE =
  'node tools/merge-pr.mjs --pr 番号 [--ok "SilMo さんの OK"] [--screen-later] [--merge-commit] [--dry-run] [--repo owner/name]';
// 条件がそろわずマージしなかったとき
export const EXIT_NOT_READY = 2;

export function main(argv, deps) {
  const args = parse(
    argv,
    {
      repo: { type: "string" },
      pr: { type: "string" },
      ok: { type: "string" },
      "screen-later": { type: "boolean", default: false },
      "merge-commit": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
    USAGE,
  );
  const repo = resolveRepo(args.repo, deps.readOrigin);
  const number = prNumber(args.pr);
  const result = evaluate(deps.api, repo, number, {
    ok: args.ok,
    screenLater: args["screen-later"],
  });
  if (args["merge-commit"] && !intoRelease(result.pr)) {
    throw new ToolError(
      "--merge-commit は、release のブランチへの PR にだけ使える（main へは squash で入れる）",
    );
  }
  const method = args["merge-commit"] ? "merge" : "squash";
  deps.write(`${formatConditions(result.conditions)}\n`);
  if (result.conditions.some((condition) => !condition.met)) {
    deps.write("条件がそろっていないので、マージしない\n");
    return EXIT_NOT_READY;
  }
  if (args["dry-run"]) {
    deps.write("条件はそろっている（--dry-run なのでマージしない）\n");
    return 0;
  }
  let merged;
  try {
    merged = deps.api("PUT", `repos/${repo}/pulls/${number}/merge`, {
      merge_method: method,
      sha: result.head,
      commit_title: `${result.pr.title} (#${number})`,
      commit_message: commitMessage(result.commits, result.ok),
    });
  } catch (error) {
    throw new ToolError(
      `マージできなかった: ${error.message}${error.status === 409 ? "（確かめたあとに push があった。もう一度確かめる）" : ""}`,
    );
  }
  if (merged?.merged !== true) {
    throw new ToolError(
      `マージできなかった: ${merged?.message ?? "理由が返らない"}`,
    );
  }
  deps.write(
    `#${number} を${method === "merge" ? "マージのコミット" : " squash "}でマージした: ${merged.sha}\n（人が見る条件として、${MANUAL_CONDITIONS.join("、")}ことを確かめてから流す決まり）\n`,
  );
  return 0;
}

/**
 * main のコミットの本文。PR のコミットの題を箇条書きにする。base を取り込んだマージのコミットは並べない。
 * コミットを読みきれなかったときは、そのことを書く（黙って切らない）。OK が要った PR は、SilMo さんの OK を最後に残す。
 * @param {{list: object[] | null, complete: boolean, total: number | null}} commits evaluate が読んだ PR のコミット
 * @param {string | null} ok
 */
export function commitMessage(commits, ok) {
  const lines = (commits.list ?? [])
    .filter((commit) => (commit.parents ?? []).length <= 1)
    .map(
      (commit) => `- ${String(commit.commit?.message ?? "").split("\n")[0]}`,
    );
  if (commits.list === null) {
    lines.push("- （PR のコミットの一覧を読めなかった）");
  } else if (typeof commits.total !== "number") {
    lines.push(
      "- （PR のコミットの数が分からず、全部を読めたか確かめられなかった）",
    );
  } else if (!commits.complete) {
    lines.push(
      `- ほか ${commits.total - commits.list.length} 件（GitHub が返すのは 250 件までで、読みきれなかった）`,
    );
  }
  if (ok) {
    lines.push("", `SilMo さんの OK: ${ok}`);
  }
  return lines.join("\n");
}

runIfMain(import.meta.url, main);
