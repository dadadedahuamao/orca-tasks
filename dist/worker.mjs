var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/worker/index.ts
import { mkdir as mkdir6, readFile as readFile7, writeFile as writeFile5 } from "node:fs/promises";
import path11 from "node:path";

// src/worker/agents.ts
import { access, constants } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
var KNOWN = [
  ["codex", "Codex", ["codex"]],
  ["claude", "Claude Code", ["claude"]],
  ["gemini", "Gemini", ["gemini"]],
  ["opencode", "OpenCode", ["opencode"]],
  ["cursor", "Cursor", ["cursor-agent"]],
  ["copilot", "Copilot", ["copilot"]],
  ["qwen-code", "Qwen Code", ["qwen"]],
  ["kimi", "Kimi", ["kimi"]],
  ["droid", "Droid", ["droid"]]
];
var ALWAYS = /* @__PURE__ */ new Set(["codex", "claude"]);
var RESUMABLE = new Set(KNOWN.map(([id]) => id));
var agentName = (id) => KNOWN.find((k) => k[0] === id)?.[1] ?? id;
function searchDirs(env) {
  const home = os.homedir();
  const raw = env.PATH ?? env.Path ?? "";
  const extra = process.platform === "win32" ? [path.join(env.APPDATA ?? "", "npm"), path.join(home, ".local", "bin"), path.join(home, ".bun", "bin")] : [path.join(home, ".local", "bin"), path.join(home, ".bun", "bin"), path.join(home, ".npm-global", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return [...new Set([...raw.split(path.delimiter).map((d) => d.replace(/^"|"$/g, "")), ...extra].filter((d) => path.isAbsolute(d)))];
}
async function detectAgents(ask, env = process.env) {
  const known = await ask?.().catch(() => null);
  if (known) {
    const has = new Set(known.agents.map((a) => a.id));
    const rest = known.agents.filter((a) => !KNOWN.some(([id]) => id === a.id));
    return order([...KNOWN.map(([id, name]) => ({ id, name, installed: has.has(id) })), ...rest.map((a) => ({ id: a.id, name: a.name, installed: true }))]);
  }
  const dirs = searchDirs(env);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ".ps1"] : [""];
  const found = async (bins) => {
    for (const d of dirs)
      for (const b of bins)
        for (const e of exts)
          try {
            await access(path.join(d, b + e), process.platform === "win32" ? constants.F_OK : constants.X_OK);
            return true;
          } catch {
          }
    return false;
  };
  const all = await Promise.all(KNOWN.map(async ([id, name, bins]) => ({ id, name, installed: await found(bins) })));
  return order(all);
}
var order = (all) => all.filter((a) => a.installed || ALWAYS.has(a.id)).sort((a, b) => Number(b.installed) - Number(a.installed));
function pickAgentForWorkspace(service2, workspace, defaults, requested = {}) {
  const envAgents = workspace.envId ? service2.envs.find((e) => e.id === workspace.envId)?.agents ?? service2.agents : service2.agents;
  const list = envAgents.length ? envAgents : service2.agents;
  const want = requested.agent?.trim().toLowerCase();
  const matched = want ? list.find((a) => a.id.toLowerCase() === want || a.name.toLowerCase() === want) : void 0;
  const defaultAgentId = defaults?.agent;
  const chosen = matched ?? (defaultAgentId ? list.find((a) => a.id === defaultAgentId && a.installed) : void 0) ?? list.find((a) => a.id === "codex" && a.installed) ?? list.find((a) => a.installed) ?? list[0];
  const agent = chosen?.id ?? want ?? "codex";
  const models = chosen?.models ?? [];
  const sameAsDefaultAgent = !defaultAgentId || defaultAgentId === agent;
  const reqModel = requested.model?.trim();
  const matchedReqModel = reqModel ? models.find((m) => m.id === reqModel || m.name.toLowerCase() === reqModel.toLowerCase())?.id : void 0;
  const model = matchedReqModel ?? (sameAsDefaultAgent && defaults?.model && models.some((m) => m.id === defaults.model) ? defaults.model : chosen?.badDefault ? models[0]?.id : void 0);
  const modelObj = model ? models.find((m) => m.id === model) : void 0;
  const reqEffort = requested.effort?.trim();
  const validEffort = (val) => !!val && (!modelObj?.efforts?.length || modelObj.efforts.some((e) => e.value === val));
  const effort = model ? validEffort(reqEffort) ? reqEffort : sameAsDefaultAgent && defaults?.model === model && validEffort(defaults?.effort) ? defaults.effort : void 0 : void 0;
  return { agent, model, effort };
}

// src/worker/bridge.ts
import { randomBytes } from "node:crypto";
import { mkdir as mkdir3, readFile as readFile5, rename, rm as rm2, writeFile as writeFile3 } from "node:fs/promises";
import http from "node:http";
import os6 from "node:os";
import path8 from "node:path";

// src/shared/util.ts
var DAY = 864e5;
var code = (t) => "ORC-" + String(t.no).padStart(3, "0");
var plain = (s) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^#+\s+/gm, "").replace(/\*\*|`/g, "");
var findProjects = (list, q) => {
  const k = q.trim().toLowerCase();
  const rank = (p) => {
    const i = p.name.toLowerCase().indexOf(k);
    return i === 0 ? 0 : i > 0 ? 1 : p.dir?.toLowerCase().includes(k) ? 2 : p.envName?.toLowerCase().includes(k) ? 3 : 4;
  };
  return [0, 1, 2, 3].flatMap((n) => list.filter((p) => rank(p) === n));
};

// src/worker/activity.ts
var KINDS = [
  ["read", ["read", "notebookread", "view_image", "read_file"]],
  ["search", ["grep", "glob", "ls", "search", "list_dir", "grep_files"]],
  ["edit", ["edit", "multiedit", "write", "notebookedit", "apply_patch", "str_replace", "write_file"]],
  ["run", ["bash", "powershell", "shell", "exec", "exec_command", "shell_command", "local_shell"]],
  ["web", ["webfetch", "websearch", "web_search"]],
  ["ask", ["askuserquestion", "exitplanmode", "request_user_input"]]
];
var KIND = new Map(KINDS.flatMap(([k, names]) => names.map((n) => [n, k])));
var VERB = { read: "读取", search: "搜索", edit: "修改", run: "运行", web: "查阅" };
var MERGED = { read: "个文件", search: "处内容", edit: "个文件" };
var MAX_FEED = 60;
var str = (v) => typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(" ") : "";
var cut = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
var oneLine = (s) => s.replace(/\s+/g, " ").trim();
function relative(file, root) {
  const f = file.replace(/\\/g, "/");
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  return f.toLowerCase().startsWith(r.toLowerCase()) ? f.slice(r.length) : f;
}
function editedFiles(tool, input, root) {
  if (kindOf(tool) !== "edit") return [];
  const o = input && typeof input === "object" ? input : {};
  const direct = str(o.file_path) || str(o.notebook_path) || str(o.path);
  if (direct) return [relative(direct, root)];
  const patch = typeof input === "string" ? input : str(o.command) || str(o.patch) || str(o.input);
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => relative(m[1].trim(), root));
}
var kindOf = (tool) => KIND.get(tool.toLowerCase()) ?? "other";
function describe(tool, input, root) {
  const kind = kindOf(tool);
  const o = input && typeof input === "object" ? input : {};
  let names = [];
  let target = "";
  if (kind === "read") target = relative(str(o.file_path) || str(o.path) || str(o.notebook_path), root);
  else if (kind === "search") target = str(o.pattern) || str(o.query) || relative(str(o.path), root);
  else if (kind === "edit") {
    names = editedFiles(tool, input, root);
    target = names.length > 1 ? `${names[0]} 等 ${names.length} 个文件` : names[0] ?? "";
  } else if (kind === "run") target = str(o.command) || str(o.cmd);
  else if (kind === "web") target = str(o.url) || str(o.query);
  target = cut(oneLine(target), 160);
  if (!names.length && target && MERGED[kind]) names = [target];
  const verb = VERB[kind];
  const now = kind === "ask" ? "等你确认" : verb ? `${verb} ${target || "文件"}` : `使用 ${cut(tool.replace(/^mcp__/, "").replace(/__/g, " "), 60)}`;
  return { kind, target, now, names };
}
function addActivity(run, a, at) {
  run.now = a.now;
  const minute = Math.floor(at / 6e4);
  const last = run.calls.at(-1);
  if (last && last[0] === minute) last[1]++;
  else run.calls.push([minute, 1]);
  run.calls = run.calls.filter(([m]) => m > minute - 12);
  if (a.kind === "ask") return;
  const top = run.feed[0];
  const unit = MERGED[a.kind];
  if (top && unit && top.kind === a.kind && at - top.at < 6e4) {
    top.names = [.../* @__PURE__ */ new Set([...top.names ?? [], ...a.names])].slice(-50);
    top.at = at;
    if (top.names.length > 1) {
      top.text = `${VERB[a.kind]} ${top.names.length} ${unit}`;
      const short = top.names.slice(-3).map((n) => n.split("/").at(-1));
      top.detail = cut(short.join("、"), 160);
    }
    return;
  }
  const text = a.kind === "run" ? "运行命令" : a.kind === "web" ? "查阅网页" : a.kind === "other" ? a.now : `${VERB[a.kind]}${a.kind === "search" ? "内容" : "文件"}`;
  pushFeed(run, { at, kind: a.kind, text, detail: a.target || void 0, names: a.names.length ? a.names : void 0 });
}
function pushFeed(run, item) {
  run.feed.unshift(item);
  run.feed.length = Math.min(run.feed.length, MAX_FEED);
}
function questionText(tool, input) {
  const o = input && typeof input === "object" ? input : {};
  if (tool.toLowerCase() === "exitplanmode") return cut(str(o.plan).trim(), 1200) || "Agent 已写好计划，等你确认后开始执行。";
  const qs = Array.isArray(o.questions) ? o.questions : [];
  const text = qs.map((q) => {
    const opts = Array.isArray(q.options) ? q.options.map((x) => str(x?.label)).filter(Boolean) : [];
    return str(q.question) + (opts.length ? `
可选：${opts.join("、")}` : "");
  }).filter(Boolean).join("\n\n");
  return cut(text, 1200) || "Agent 提出了问题，需要你在终端里回答。";
}
function permissionText(tool, input, root) {
  if (!tool) return "Agent 需要你在终端里处理一个请求。";
  return `Agent 想${describe(tool, input, root).now}，需要你在终端里决定是否允许。`;
}

// src/worker/cli.ts
import { execFile } from "node:child_process";
import path2 from "node:path";
function find() {
  const res = process.resourcesPath;
  return res ? path2.join(res, "bin", process.platform === "win32" ? "orca.exe" : "orca") : void 0;
}
var failure = (message, code2, data) => Object.assign(new Error(message), { code: code2, data });
var envArgs = (envId) => envId ? ["--environment", envId] : [];
async function orcaCli(args, { timeout = 15e3, cwd } = {}) {
  const bin = find();
  if (!bin) throw failure("找不到 Orca 命令行", "no_cli");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const out = await new Promise(
    (ok, fail) => execFile(bin, [...args, "--json"], { env, cwd, timeout, windowsHide: true, maxBuffer: 4 << 20 }, (e, stdout, stderr) => {
      if (e && !stdout.trim()) fail(failure(stderr.trim() || e.message, e.code === "ENOENT" ? "no_cli" : void 0));
      else ok(stdout);
    })
  );
  const r = JSON.parse(out);
  if (!r.ok) throw failure(r.error?.message ?? "命令执行失败", r.error?.code, r.error?.data);
  return r.result;
}

// src/worker/chat.ts
var NoChat = class extends Error {
};
var LIMIT = 100;
var ref = (id) => `orca_session_id:${id}`;
function normalizeOrcaSessionId(raw) {
  const text = raw.trim();
  if (!text) return "";
  const withoutRef = text.replace(/^orca_session_id:/i, "").trim();
  const structured = withoutRef.match(/^structured-agent-session-([^:\s]+)(?::.*)?$/i);
  if (structured?.[1]) return structured[1].trim();
  return withoutRef;
}
function chatApi(cli) {
  const common = (o) => [
    "--agent",
    o.agent,
    "--surface",
    "chat",
    ...o.model ? ["--model", o.model, ...o.effort ? ["--effort", o.effort] : []] : [],
    "--prompt",
    o.prompt
  ];
  const open = async (args, opt) => {
    try {
      return await cli(args, opt);
    } catch (e) {
      const code2 = e.code;
      if (code2 === "agent_launch_surface_unavailable" || code2 === "no_cli") throw new NoChat(e.message);
      throw e;
    }
  };
  const result = ({ outcome: o, prompt }) => ({
    ...o.kind === "structured" ? { chat: o.sessionId } : { terminalId: o.handle },
    ...prompt?.outcome ? { promptOutcome: prompt.outcome } : {}
  });
  return {
    start: async (o) => {
      const target = o.envId ? `id:${o.workspaceId}` : o.workspaceId;
      const args = ["agent", "launch", "--worktree", target, ...common(o), ...!o.envId && o.show ? ["--focus"] : [], ...envArgs(o.envId)];
      return result(await open(args, { timeout: 6e4 }));
    },
    create: async (o) => {
      const repoArgs = o.repoId ? ["--repo", `id:${o.repoId}`] : [];
      const args = [
        "worktree",
        "create",
        ...repoArgs,
        "--name",
        o.name,
        "--no-parent",
        ...o.base ? ["--base-branch", o.base] : [],
        ...common(o),
        ...!o.envId && o.show ? ["--activate"] : [],
        ...envArgs(o.envId)
      ];
      const r = await open(
        args,
        // 远程建工作树依赖 --repo id:<repoId>，不传本机 cwd
        { timeout: 6e5, ...o.envId ? {} : { cwd: o.cwd } }
      );
      return { ...result(r.launch), path: r.worktree.path, workspaceId: r.worktree.id };
    },
    read: async (id, envId) => (await cli(["agent", "read", ref(id), "--limit", String(LIMIT), ...envArgs(envId)])).entries,
    send: (id, text, now, envId) => cli(["agent", "send", ref(id), text, ...now ? ["--now"] : [], ...envArgs(envId)]),
    rename: (id, name, envId) => cli(["chat", "rename", "--session", id, "--name", name, ...envArgs(envId)]),
    closeTerminal: (id, envId) => cli(["terminal", "close", "--terminal", id, ...envArgs(envId)]),
    activate: (selector, envId) => cli(["worktree", "activate", "--worktree", selector, ...envArgs(envId)], { timeout: 1e4 }),
    openWindow: async (selector, envId) => {
      const r = await cli(["open", "--new-window", "--worktree", selector, ...envArgs(envId)], { timeout: 15e3 });
      if (r?.windowKey) await cli(["window", "focus", r.windowKey], { timeout: 5e3 }).catch(() => {
      });
      return r;
    },
    listAgents: async (envId) => {
      const r = await cli(["agent", "list", ...envArgs(envId)], { timeout: 5e3 });
      return r.agents ?? [];
    },
    showAgent: async (id, envId) => {
      try {
        const r = await cli(
          ["agent", "show", ref(id), ...envArgs(envId)],
          { timeout: 5e3 }
        );
        const place = Array.isArray(r.places) ? r.places.find((p) => p && typeof p === "object") : void 0;
        const picked = r.agent ?? place ?? (r.state ? r : null);
        if (!picked) return null;
        return {
          ...picked,
          orcaSessionId: picked.orcaSessionId ?? r.orcaSessionId ?? id,
          kind: picked.kind ?? r.kind
        };
      } catch {
        return null;
      }
    }
  };
}
var cut2 = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
var ends = (s) => s.length > 4e3 ? s.slice(0, 2500) + "\n\n…\n\n" + s.slice(-1400) : s;
var UNIT = { read: ["读取", "个文件"], search: ["搜索", "次"], edit: ["修改", "次文件"], run: ["运行", "条命令"], web: ["查阅", "个网页"] };
var steps = (kind, n) => UNIT[kind] ? `${UNIT[kind][0]} ${n} ${UNIT[kind][1]}` : `执行 ${n} 步操作`;
function toMessages(entries) {
  const out = [];
  let n = 0;
  for (const [i, e] of entries.entries()) {
    if (e.kind === "tool") {
      const kind = describe(e.name ?? "", {}, "").kind;
      const last = out.at(-1);
      if (last?.role === "tool" && last.kind === kind) last.text = steps(kind, ++n);
      else out.push({ role: "tool", kind, text: steps(kind, n = 1) });
    } else if (e.kind === "error" && e.text) out.push({ role: "error", text: cut2(e.text.trim(), 1e3) });
    else if (e.kind === "message" && e.text?.trim()) {
      if (i === 0 && e.role === "user" && entries.length < LIMIT) continue;
      out.push({ role: e.role === "user" ? "user" : "agent", text: e.role === "user" ? cut2(e.text.trim(), 4e3) : ends(e.text.trim()) });
    }
  }
  let size2 = 0;
  const from = out.findLastIndex((m) => (size2 += m.text.length) > 3e4);
  return out.slice(from + 1).slice(-40);
}
function turnOf(list) {
  const t = list.slice(list.findLastIndex((m) => m.role === "user") + 1);
  const said = t.findLast((m) => m.role === "agent")?.text ?? "";
  const at = t.findLastIndex((m) => m.role === "error");
  const error = at >= 0 && !t.slice(at + 1).some((m) => m.role === "agent") ? t[at].text : "";
  return { said, error };
}
var read = /* @__PURE__ */ new WeakMap();
function freshOf(run, entries) {
  const key = (e) => `${e.kind}|${e.role ?? e.name ?? ""}|${(e.text ?? "").slice(0, 24)}`;
  const cur = entries.map(key);
  const old = read.get(run);
  read.set(run, cur);
  const seen = run.seen ?? 0;
  run.seen = entries.length;
  if (entries.length < LIMIT) return entries.slice(seen);
  if (!old) return [];
  for (let s = 0; s < old.length; s++) if (old.slice(s).every((k, i) => k === cur[i])) return entries.slice(old.length - s);
  return entries;
}
function chatActivity(run, entries, at) {
  const fresh = freshOf(run, entries).filter((e) => e.kind === "tool");
  const last = entries.findLast((e) => e.kind === "tool" || e.kind === "message" && e.role === "assistant");
  if (last) run.now = last.kind === "tool" ? nowOf(last.name ?? "") : cut2(plain(last.text ?? "").split("\n")[0], 120);
  if (!fresh.length) return 0;
  const minute = Math.floor(at / 6e4);
  const slot = run.calls.at(-1);
  if (slot && slot[0] === minute) slot[1] += fresh.length;
  else run.calls.push([minute, fresh.length]);
  run.calls = run.calls.filter(([m]) => m > minute - 12);
  for (const e of fresh) {
    const kind = describe(e.name ?? "", {}, "").kind;
    const top = run.feed[0];
    if (top && top.kind === kind && top.n && at - top.at < 3 * 6e4) Object.assign(top, { at, n: top.n + 1, text: steps(kind, top.n + 1) });
    else pushFeed(run, { at, kind, n: 1, text: steps(kind, 1) });
  }
  return fresh.length;
}
var nowOf = (tool) => {
  const kind = describe(tool, {}, "").kind;
  return { read: "正在读取文件", search: "正在搜索内容", edit: "正在修改文件", run: "正在运行命令", web: "正在查阅网页" }[kind] ?? "正在处理";
};

// src/worker/service.ts
import { stat as stat3 } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// src/shared/prompt.ts
var FIXED_RULE = `按我的要求核对对象和数量，信息不足时只问缺口。
使用 Orca 任务看板的 create_task 逐项建单，按下方项目和默认状态执行，单项另有要求时以该项为准。
标题写对象和目标，描述用一句话写清交付物和必要约束。
建单时不查库、不搜代码、不预设结论，分析和方案留到任务执行时完成。`;
function normalizeDisplayPath(raw) {
  return raw ? raw.replace(/\\/g, "/").replace(/\/+$/, "") : "";
}
function buildPromptText(input) {
  const projectTarget = normalizeDisplayPath(input.projectPath) || input.projectName || "当前会话项目";
  const settings = [`项目：${projectTarget}`, `默认状态：${input.status}（${input.status === "执行中" ? "立即执行，run=true" : "仅保存，run=false"}）`];
  if (input.imageCount > 0) settings.push(`请先读取全部 ${input.imageCount} 张图片`);
  const request = input.request.trim() || (input.imageCount ? "请根据图片内容建单。" : "");
  return [FIXED_RULE, settings.join(" · "), "", `需求：${request}`].join("\n");
}

// src/worker/center.ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os2 from "node:os";
import path3 from "node:path";
var NAME = "任务中心";
var BOARD = "任务看板";
var CENTER_DIR = path3.join(os2.homedir(), ".orca", NAME);
var OURS = /^(任务中心|任务看板|(任务看板 · )?(\d+ 进行中|\d+ 待处理|\d+ 进行中 · \d+ 待处理))$/;
var wait = (ms) => new Promise((r) => setTimeout(r, ms));
var TEXT = "\0这个文件用于在 Orca 中打开任务看板，任务数据不保存在这里。\n";
async function placeBoard(dir) {
  const file = path3.join(dir, BOARD);
  if (await readFile(file, "utf8").catch(() => null) === TEXT) return;
  await mkdir(dir, { recursive: true });
  await writeFile(file, TEXT);
}
function samePath(a, b) {
  const n = (p) => {
    if (/^[a-z]:[\\/]/i.test(p)) return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const s = path3.resolve(p);
    return process.platform === "win32" ? s.toLowerCase() : s;
  };
  return n(a) === n(b);
}
function sameRemotePath(a, b) {
  const norm = (p) => {
    const s = p.replace(/\\/g, "/").replace(/\/+$/, "");
    return /^[a-z]:/i.test(s) ? s.toLowerCase() : s;
  };
  return norm(a) === norm(b);
}
var Center = class {
  id;
  d;
  dir;
  focused;
  pluginKey;
  /** 最近一次看到的终端，用来识别 Orca 自动新开的终端 */
  terms = /* @__PURE__ */ new Set();
  adding;
  constructor(d) {
    this.d = d;
    this.dir = d.dir ?? CENTER_DIR;
  }
  owns = (p) => samePath(p, this.dir);
  /** force 为用户主动打开时的行为：入口被移除后重新加回 */
  ensure(force = false) {
    return this.adding ??= this.find(force).finally(() => this.adding = void 0);
  }
  async row() {
    const { workspaces } = await this.d.host.call("workspace.list");
    return workspaces.find((w) => (!w.hostId || w.hostId === "local") && this.owns(w.path));
  }
  async find(force) {
    let row = await this.row();
    if (!row) {
      this.id = void 0;
      if (!force && await this.d.kv.get("center")) return void 0;
      await placeBoard(this.dir);
      await this.d.cli(["repo", "add", "--path", this.dir, "--kind", "folder"]);
      await this.d.kv.set("center", { added: true });
      for (let i = 0; i < 10 && !(row = await this.row()); i++) await wait(300 * (this.d.pace ?? 1));
      if (!row) throw new Error("任务中心没有出现在项目列表中");
      this.id = row.id;
      await this.show().catch((e) => this.d.log("预先打开看板失败：" + e.message));
    }
    this.id = row.id;
    await this.tidy(row);
    return row.id;
  }
  /** 每次新加入时从侧栏隐藏一次。用户之后自己让它显示出来，不再改回 */
  async tidy(row) {
    const saved = await this.d.kv.get("center");
    if (saved?.hidden || !row.projectId) return;
    try {
      await this.d.host.call("project.setHidden", { projectId: row.projectId, hidden: true });
      if (row.name !== BOARD && OURS.test(row.name)) await this.d.host.call("workspace.rename", { workspaceId: row.id, name: BOARD });
      await this.d.kv.set("center", { added: true, hidden: true });
    } catch (e) {
      this.d.log("隐藏任务中心失败：" + e.message);
    }
  }
  async show() {
    await placeBoard(this.dir);
    return this.d.host.call("editor.open", { workspaceId: this.id, path: BOARD });
  }
  async open() {
    const id = await this.ensure(true);
    if (!id) throw new Error("任务中心不可用");
    await this.d.host.call("workspace.open", { workspaceId: id });
    await this.show();
    if (!await this.waitFocused(id)) await this.openByCli();
  }
  async waitFocused(id) {
    if (this.focused === id) return true;
    for (let i = 0; i < 6; i++) {
      if (i > 0) await wait(60 * (this.d.pace ?? 1));
      if (this.focused === id) return true;
      const ctx = await this.d.host.call("workspace.readContext").catch(() => null);
      if (ctx?.workspaceId === id) {
        this.focused = id;
        return true;
      }
    }
    return false;
  }
  async resolvePluginKey() {
    if (this.pluginKey) return this.pluginKey;
    try {
      const { plugins } = await this.d.cli(["plugin", "list"]);
      const list = plugins ?? [];
      const hit = list.find((p) => p.pluginKey?.endsWith(".task-center") && p.status === "running") ?? list.find((p) => p.pluginKey?.endsWith(".task-center")) ?? list.find((p) => p.customEditors?.some((e) => e.id === "board") && p.status === "running");
      if (hit?.pluginKey) return this.pluginKey = hit.pluginKey;
    } catch {
    }
    return this.pluginKey = "local.task-center";
  }
  async openByCli() {
    try {
      const key = await this.resolvePluginKey();
      await this.d.cli(["plugin", "open", key, "--editor", path3.join(this.dir, BOARD)]);
    } catch (e) {
      this.pluginKey = void 0;
      this.d.log("通过命令行打开看板失败：" + e.message);
    }
  }
  /** 通过历史记录或快速切换回到任务中心时也显示看板 */
  async onFocus(ctx) {
    const entered = !!this.id && ctx?.workspaceId === this.id && this.focused !== this.id;
    this.focused = ctx?.workspaceId;
    if (ctx?.workspaceId !== this.id || !this.id) return;
    if (!entered) {
      this.terms = new Set(ctx?.terminals?.map((t) => t.id));
      return;
    }
    const before = this.terms;
    await this.show();
    await wait(1200 * (this.d.pace ?? 1));
    const { terminals } = await this.d.host.call("terminal.list", { workspaceId: this.id });
    this.terms = /* @__PURE__ */ new Set();
    for (const t of terminals) {
      if (before.has(t.id) || this.focused !== this.id) this.terms.add(t.id);
      else await this.d.host.call("terminal.close", { terminalId: t.id }).catch(() => this.terms.add(t.id));
    }
  }
  async init() {
    await this.ensure();
    if (!this.id) return;
    await placeBoard(this.dir);
    const { terminals } = await this.d.host.call("terminal.list", { workspaceId: this.id });
    this.terms = new Set(terminals.map((t) => t.id));
  }
};

// src/worker/codex.ts
import { execFile as execFile2 } from "node:child_process";
import { access as access2, readdir, realpath } from "node:fs/promises";
import os3 from "node:os";
import path4 from "node:path";
var NoCodex = class extends Error {
};
var THREAD = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function orcaDir(env, user) {
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH;
  if (process.platform === "win32") return path4.join(env.APPDATA || path4.join(user, "AppData", "Roaming"), "orca");
  if (process.platform === "darwin") return path4.join(user, "Library", "Application Support", "orca");
  return path4.join(env.XDG_CONFIG_HOME || path4.join(user, ".config"), "orca");
}
async function codexHomes(env = process.env, user = os3.homedir()) {
  const orca = orcaDir(env, user);
  const accounts = await readdir(path4.join(orca, "codex-accounts")).catch(() => []);
  const all = [
    env.CODEX_HOME,
    path4.join(user, ".codex"),
    path4.join(orca, "codex-runtime-home", "home"),
    ...accounts.map((id) => path4.join(orca, "codex-accounts", id, "home"))
  ];
  const real = await Promise.all(all.map((dir) => dir ? realpath(dir).catch(() => "") : ""));
  return [...new Set(real.filter(Boolean))];
}
async function holds(dir, threadId) {
  const files = await readdir(dir, { recursive: true }).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const id = threadId.toLowerCase();
  return files.some((f) => /\.jsonl(?:\.zst)?$/i.test(f) && f.toLowerCase().replace(/\.jsonl(?:\.zst)?$/, "").endsWith("-" + id));
}
async function findCodex(env) {
  const names = process.platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"];
  for (const dir of searchDirs(env))
    for (const name of names) {
      const file = path4.join(dir, name);
      if (await access2(file).then(() => true, () => false)) return file;
    }
  throw new NoCodex("找不到 Codex 命令行");
}
async function runCodex(home, args) {
  const bin = await findCodex(process.env);
  const env = { ...process.env, CODEX_HOME: home };
  delete env.ELECTRON_RUN_AS_NODE;
  const script = /\.cmd$/i.test(bin);
  const file = script ? process.env.ComSpec || "cmd.exe" : bin;
  const argv = script ? ["/d", "/s", "/c", `""${bin}" ${args.join(" ")}"`] : args;
  await new Promise(
    (ok, fail) => execFile2(file, argv, { env, timeout: 3e4, windowsHide: true, windowsVerbatimArguments: script }, (e, _out, stderr) => {
      if (!e) return ok();
      const reason = String(stderr).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("WARNING")).at(-1);
      fail(new Error(reason || e.message));
    })
  );
}
function codexApi(exec = runCodex, homes = codexHomes) {
  return {
    /** 在保存了该会话的每个主目录里切换归档状态 */
    async setArchived(threadId, archived) {
      if (!THREAD.test(threadId)) return "missing";
      let result = "missing";
      for (const home of await homes()) {
        const active = await holds(path4.join(home, "sessions"), threadId);
        const stored = await holds(path4.join(home, "archived_sessions"), threadId);
        if (archived ? active : stored) {
          await exec(home, [archived ? "archive" : "unarchive", threadId]);
          result = "changed";
        } else if ((active || stored) && result === "missing") result = "already";
      }
      return result;
    }
  };
}

// src/worker/git.ts
var git_exports = {};
__export(git_exports, {
  baselineOf: () => baselineOf,
  changes: () => changes,
  head: () => head,
  sinceBaseline: () => sinceBaseline
});
import { execFile as execFile3 } from "node:child_process";
import { readFile as readFile2, stat } from "node:fs/promises";
import path5 from "node:path";
var git = (cwd, ...args) => new Promise(
  (ok, no) => execFile3("git", ["-c", "core.quotepath=off", "--no-optional-locks", ...args], { cwd, windowsHide: true, timeout: 1e4, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (e, out) => e ? no(e) : ok(out))
);
var MAX = 200;
var isOurs = (p) => p.startsWith(".orca/tasks/");
async function lineCount(file) {
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size > 1 << 20) return 0;
    const t = await readFile2(file);
    if (t.includes(0)) return 0;
    let n = 0;
    for (const b of t) if (b === 10) n++;
    return t.length && t.at(-1) !== 10 ? n + 1 : n;
  } catch {
    return 0;
  }
}
async function changes(root, base) {
  try {
    const top = (await git(root, "rev-parse", "--show-toplevel")).trim();
    const [num, extra] = await Promise.all([
      base ? git(top, "diff", "--numstat", "-z", "--no-renames", base, "--") : Promise.resolve(""),
      git(top, "ls-files", "--others", "--exclude-standard", "-z")
    ]);
    const out = [];
    for (const rec of num.split("\0").filter(Boolean)) {
      const [add, del, ...rest] = rec.split("	");
      const p = rest.join("	");
      if (p && !isOurs(p)) out.push({ path: p, add: Number(add) || 0, del: Number(del) || 0 });
    }
    for (const p of extra.split("\0").filter((x) => x && !isOurs(x)).slice(0, MAX)) out.push({ path: p, add: await lineCount(path5.join(top, p)), del: 0 });
    return out;
  } catch {
    return null;
  }
}
async function head(root) {
  try {
    return (await git(root, "rev-parse", "--verify", "HEAD")).trim();
  } catch {
    return void 0;
  }
}
var sig = (f) => `${f.add}/${f.del}`;
var baselineOf = (list) => Object.fromEntries(list.slice(0, MAX).map((f) => [f.path, sig(f)]));
var sinceBaseline = (list, baseline = {}) => list.filter((f) => baseline[f.path] !== sig(f)).slice(0, MAX);

// src/worker/images.ts
import { mkdir as mkdir2, readdir as readdir2, readFile as readFile3, rm, stat as stat2, writeFile as writeFile2 } from "node:fs/promises";
import os4 from "node:os";
import path6 from "node:path";
var ROOT = path6.join(os4.homedir(), ".orca", "task-images");
var NAME2 = /^[a-z0-9]+-[a-z0-9]+\.(png|jpg|gif|webp)$/;
var TYPE = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
var THUMB = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/;
var MAX_PARTS = 80;
var PART = 36 * 1024;
var KEEP = 864e5;
var invalid = (m) => Object.assign(new Error(m), { code: "invalid_params" });
var Images = class _Images {
  uploads = /* @__PURE__ */ new Map();
  dir;
  /** scope 区分不同的 Orca 数据目录，清理时不会删掉别处的图片 */
  constructor(scope, root = ROOT) {
    this.dir = path6.join(root, scope);
  }
  static valid = (id) => typeof id === "string" && NAME2.test(id);
  file(id) {
    if (!_Images.valid(id)) throw invalid("图片编号不正确");
    return path6.join(this.dir, id);
  }
  /** 单条请求有大小上限，图片分段上传。收到最后一段时返回编号 */
  async put(p) {
    const now = Date.now();
    for (const [k, u2] of this.uploads) if (now - u2.at > 12e4) this.uploads.delete(k);
    const ext = Object.keys(TYPE).find((k) => TYPE[k] === p.type);
    if (!ext || !(p.n > 0 && p.n <= MAX_PARTS) || !(p.i >= 0 && p.i < p.n) || typeof p.data !== "string") throw invalid("不支持这种图片");
    const u = this.uploads.get(p.key) ?? { at: now, parts: [] };
    if (p.i !== u.parts.length) throw invalid("图片上传中断，请重新添加");
    u.at = now;
    u.parts.push(p.data);
    this.uploads.set(p.key, u);
    if (u.parts.length < p.n) return null;
    this.uploads.delete(p.key);
    const all = u.parts.join("");
    const at = all.indexOf("\n");
    const thumb = all.slice(0, Math.max(0, at));
    if (!THUMB.test(thumb)) throw invalid("不支持这种图片");
    const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10) || "0"}.${ext}`;
    await mkdir2(this.dir, { recursive: true });
    await writeFile2(this.file(id), Buffer.from(all.slice(at + 1), "base64"));
    await writeFile2(this.file(id) + ".thumb", thumb);
    return id;
  }
  /** 文件已经丢失时返回空 */
  thumb(id) {
    return readFile3(this.file(id) + ".thumb", "utf8").catch(() => null);
  }
  async read(id, i) {
    const b = await readFile3(this.file(id)).catch(() => null);
    if (!b) return null;
    return { n: Math.max(1, Math.ceil(b.length / PART)), type: TYPE[id.split(".")[1]], data: b.subarray(i * PART, (i + 1) * PART).toString("base64") };
  }
  /** 删除没有被引用的图片。only 只检查指定的几张，不看存放时间 */
  async clean(used, only) {
    const ids = only ?? (await readdir2(this.dir).catch(() => [])).filter(_Images.valid);
    for (const id of ids) {
      if (used.has(id)) continue;
      const f = this.file(id);
      if (!only) {
        const at = (await stat2(f).catch(() => null))?.mtimeMs;
        if (!at || Date.now() - at < KEEP) continue;
      }
      await rm(f, { force: true });
      await rm(f + ".thumb", { force: true });
    }
  }
};

// src/worker/models.ts
import { readFile as readFile4 } from "node:fs/promises";
import os5 from "node:os";
import path7 from "node:path";
var SUPPORTED = /* @__PURE__ */ new Set(["codex", "claude", "antigravity"]);
var ID = /^[\w.:/\-[\]]+$/;
var MAX2 = 16;
function codexDefault(toml) {
  const top = toml.split(/^\s*\[/m)[0];
  return /^\s*model\s*=\s*["']([^"']+)["']/m.exec(top)?.[1];
}
async function withModels(agents, ask, home = process.env.CODEX_HOME || path7.join(os5.homedir(), ".codex"), checkLocalConfig = true) {
  return Promise.all(
    agents.map(async (a) => {
      if (!a.installed || !SUPPORTED.has(a.id)) return a;
      const got = await ask(a.id).catch(() => null);
      const models = (got?.models ?? []).filter((m) => ID.test(m.id)).map((m) => {
        const efforts = (m.efforts ?? []).filter((e) => ID.test(e.value)).map((e) => ({ value: e.value, label: e.label ?? e.value }));
        const defaultEffort = m.defaultEffort && efforts.some((e) => e.value === m.defaultEffort) ? m.defaultEffort : void 0;
        return {
          id: m.id,
          name: m.label ?? m.name ?? m.id,
          ...efforts.length ? { efforts } : {},
          ...defaultEffort ? { defaultEffort } : {}
        };
      });
      if (!models.length) return a;
      const own = checkLocalConfig && a.id === "codex" ? codexDefault(await readFile4(path7.join(home, "config.toml"), "utf8").catch(() => "")) : void 0;
      return { ...a, models: models.slice(0, MAX2), ...own && !models.some((m) => m.id === own) ? { badDefault: own } : {} };
    })
  );
}
var withModelArg = (command, model) => ID.test(model) && !/\s(?:--model|-m)[\s=]/.test(command) ? `${command} --model ${/[[\]]/.test(model) ? `"${model}"` : model}` : command;

// src/worker/remote.ts
var PROBE_TIMEOUT = 4e3;
var FETCH_TIMEOUT = 6e3;
var REFRESH_TTL = 3e4;
var AGENTS_TTL = 5 * 6e4;
var OFFLINE_COOLDOWN = 6e4;
var remoteId = (envId, rawId) => `env:${envId}/${rawId}`;
var stripRef = (branch) => (branch ?? "").replace(/^refs\/heads\//, "");
var dirOf = (p) => p?.split(/[\\/]/).filter(Boolean).at(-1);
var isRemoteCenter = (p) => !!p && /[\\/]\.orca[\\/]任务中心(?:[\\/]|$)/.test(p);
var isLocalHost = (hostId) => !hostId || hostId === "local";
var RemoteDiscovery = class {
  cli;
  now;
  log;
  nodes = /* @__PURE__ */ new Map();
  envOrder = [];
  lastRefresh = 0;
  inflight;
  constructor(cli, opts = {}) {
    this.cli = cli;
    this.now = opts.now ?? Date.now;
    this.log = opts.log;
  }
  /** 读取当前内存中的远程快照（同步无阻塞，供看板首次打开立即可用） */
  cached() {
    const envs = [];
    const projects = [];
    const workspaces = [];
    for (const id of this.envOrder) {
      const node = this.nodes.get(id);
      if (!node) continue;
      envs.push({ id: node.id, name: node.name, online: node.online, agents: node.agents });
      if (node.online) {
        projects.push(...node.projects);
        workspaces.push(...node.workspaces);
      }
    }
    return { envs, projects, workspaces };
  }
  /** 判断常规刷新缓存是否已过期 */
  stale() {
    return !this.lastRefresh || this.now() - this.lastRefresh >= REFRESH_TTL;
  }
  /**
   * 发现并刷新所有已配对远程环境。
   * 单飞合并并发请求；离线节点进入 60s 冷却退避（force=true 时绕过冷却重新探测）。
   */
  refresh(force = false) {
    if (!force && !this.stale()) return Promise.resolve(this.cached());
    if (this.inflight) return this.inflight;
    this.inflight = this.runRefresh(force).finally(() => {
      this.inflight = void 0;
    });
    return this.inflight;
  }
  /** 刷新单个远程环境的仓库与工作区（用于远程新建独立工作树后快速回填） */
  async refreshEnv(envId) {
    const node = this.nodes.get(envId);
    if (!node) return this.refresh(true);
    await this.probeNode({ id: node.id, name: node.name }, true);
    return this.cached();
  }
  async runRefresh(force) {
    let list = [];
    try {
      const res = await this.cli(["environment", "list"], { timeout: PROBE_TIMEOUT });
      list = (res?.environments ?? []).filter((e) => e?.id && e?.name);
    } catch (e) {
      this.log?.("读取远程运行环境失败：" + String(e?.message ?? e));
      this.lastRefresh = this.now();
      return this.cached();
    }
    this.envOrder = list.map((e) => e.id);
    const activeIds = new Set(this.envOrder);
    for (const oldId of this.nodes.keys()) if (!activeIds.has(oldId)) this.nodes.delete(oldId);
    await Promise.allSettled(list.map((env) => this.probeNode(env, force)));
    this.lastRefresh = this.now();
    return this.cached();
  }
  async probeNode(env, force) {
    const now = this.now();
    const prev = this.nodes.get(env.id);
    if (!force && prev && !prev.online && now - prev.failedAt < OFFLINE_COOLDOWN) {
      prev.name = env.name;
      return;
    }
    const args = envArgs(env.id);
    let repos;
    try {
      const r = await this.cli(["repo", "list", ...args], { timeout: PROBE_TIMEOUT });
      repos = (r?.repos ?? []).filter((x) => x?.id && !x.hiddenAt && !x.hidden && !isRemoteCenter(x.path));
    } catch {
      this.nodes.set(env.id, {
        id: env.id,
        name: env.name,
        online: false,
        projects: [],
        workspaces: [],
        agents: prev?.agents ?? [],
        agentsAt: prev?.agentsAt ?? 0,
        failedAt: now
      });
      return;
    }
    const needAgents = force || !prev?.agentsAt || now - prev.agentsAt >= AGENTS_TTL || !prev.agents.length;
    const [wtRes, agentRes] = await Promise.allSettled([
      this.cli(["worktree", "list", ...args], { timeout: FETCH_TIMEOUT }),
      needAgents ? this.fetchAgents(env.id) : Promise.resolve(prev.agents)
    ]);
    const repoMap = new Map(repos.map((r) => [r.id, r]));
    const rawWts = wtRes.status === "fulfilled" ? wtRes.value?.worktrees ?? [] : [];
    const workspaces = rawWts.filter((w) => w?.id && w.repoId && repoMap.has(w.repoId) && !w.isArchived && isLocalHost(w.hostId) && !isRemoteCenter(w.path)).map((w) => {
      const branch = stripRef(w.branch);
      return {
        id: remoteId(env.id, w.id),
        rawId: w.id,
        envId: env.id,
        envName: env.name,
        projectId: remoteId(env.id, w.repoId),
        name: w.displayName || w.name || branch || dirOf(w.path) || w.id,
        branch,
        path: w.path ?? "",
        local: false
      };
    });
    const usedProjects = new Set(workspaces.map((w) => w.projectId));
    const projects = repos.filter((r) => usedProjects.has(remoteId(env.id, r.id))).map((r) => ({
      id: remoteId(env.id, r.id),
      rawId: r.id,
      envId: env.id,
      envName: env.name,
      name: r.displayName || r.name || dirOf(r.path) || r.id,
      git: r.kind === "git",
      local: false,
      dir: dirOf(r.path)
    }));
    const agents = agentRes.status === "fulfilled" ? agentRes.value : prev?.agents ?? [];
    this.nodes.set(env.id, {
      id: env.id,
      name: env.name,
      online: true,
      projects,
      workspaces,
      agents,
      agentsAt: agentRes.status === "fulfilled" ? now : prev?.agentsAt ?? 0,
      failedAt: 0
    });
  }
  async fetchAgents(envId) {
    const args = envArgs(envId);
    const detected = await detectAgents(() => this.cli(["agent", "installed", ...args], { timeout: FETCH_TIMEOUT }));
    return withModels(detected, (id) => this.cli(["agent", "models", "--agent", id, ...args], { timeout: FETCH_TIMEOUT }), void 0, false);
  }
};

// src/worker/screen.ts
var FRAME = /^[\s─━│┃╭╮╰╯┌┐└┘├┤═║╔╗╚╝▔▁>❯›]*$/;
var MARK = /^\s*[●⏺•◆]\s+/;
var TOOL = /^\s*[●⏺•◆]\s+(?:[A-Z][\w.]*(?:\s[\w.]+)?\(|(?:Ran|Read|Explored|Edited|Added|Updated|Deleted|Searched|Called)\b)/;
var LAUNCH = /(?:>|\$|%|#)\s*(?:&\s*)?['"]?(?:\S*[\\/])?(?:claude|codex|gemini|opencode|cursor-agent|copilot|qwen)(?:\.\w+)?['"]?\s+-/;
function cleanScreen(lines, max = 40) {
  let l = lines.map((x) => x.replace(/\s+$/, ""));
  const at = l.findLastIndex((x) => LAUNCH.test(x));
  if (at >= 0) {
    const width = l[at].length;
    let end = at;
    while (end < l.length - 1 && l[end].length >= width - 1) end++;
    l = l.slice(end + 1);
  }
  const out = [];
  for (const x of l) {
    const blank = FRAME.test(x);
    if (blank && (!out.length || !out.at(-1))) continue;
    out.push(blank ? "" : x);
  }
  while (out.length && !out.at(-1)) out.pop();
  return out.slice(-max).join("\n").slice(-8e3);
}
function lastMessage(lines, max = 600) {
  const text = lines.map((x) => x.replace(/\s+$/, ""));
  const start = text.findLastIndex((x) => MARK.test(x) && !TOOL.test(x));
  if (start < 0) return "";
  if (text.slice(start + 1).some((x) => TOOL.test(x))) return "";
  const out = [text[start].replace(MARK, "")];
  for (const x of text.slice(start + 1)) {
    if (/^\s*[>❯›]/.test(x) || /^[─━╭╰│]/.test(x.trim()) || /^\s*[✻✢✳✶·*]\s/.test(x)) break;
    out.push(x.trim());
  }
  const s = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return s.length > max ? "…" + s.slice(-max) : s;
}
var asksQuestion = (msg) => {
  const last = msg.replace(/```[\s\S]*?(```|$)/g, "").trim().split(/\n\s*\n/).at(-1);
  const s = last.replace(/`[^`]*`|\]\([^)]*\)|https?:\S+/g, "");
  return /[?？]/.test(s) || WAITING.test(s);
};
var WAITING = /(请|等待?|麻烦|需要)(你|您|先)?[^。！!；;\n]{0,24}(确认|拍板|批准|答复|回复)|(确认|拍板|同意|批准|答复|回复)(无误|通过|我)?[^。！!；;，,\n]{0,6}(后|即可)[，,\s]*(我|再|就|会|将|立刻|立即|马上|即可|开始|继续)|please (confirm|approve)|let me know|once you (confirm|approve)|waiting for your/i;
var DONE_MARK = "任务已完成";
var isMark = (s) => s.replace(/[\s*_`#>「」【】[\]。.!！✅]/g, "") === DONE_MARK;
function splitMark(s) {
  const lines = s.trimEnd().split("\n");
  const at = lines.findLastIndex(isMark);
  if (at < 0 || lines.slice(at + 1).filter((x) => x.trim()).length > 2) return { text: s, done: false };
  return { text: lines.filter((_, i) => i !== at).join("\n").trim(), done: true };
}
var commandMissing = (s) => /CommandNotFoundException|command not found|is not recognized as|不是内部或外部命令|无法将[“"'].+?[”"']项识别为|Unknown command:/.test(s.replace(/\n/g, ""));
function errorLine(lines) {
  const text = lines.map((x) => x.replace(/\s+$/, ""));
  const at = text.findLastIndex((x) => /^\s*■\s/.test(x));
  if (at < 0 || text.slice(at + 1).some((x) => MARK.test(x))) return "";
  const out = [text[at].replace(/^\s*■\s+/, "")];
  for (const x of text.slice(at + 1)) {
    if (!x.trim() || /^\s*[>❯›]/.test(x)) break;
    out.push(x.trim());
  }
  return out.join(" ").slice(0, 400);
}
var badModel = (s) => /model\b.*(?:not supported|not found|does not exist|no access|not have access)/i.test(s);

// src/worker/store.ts
var PRIORITIES = /* @__PURE__ */ new Set(["urgent", "high", "normal", "low"]);
function normalizeTaskDefaults(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const src = raw;
  const agent = typeof src.agent === "string" && src.agent.trim() ? src.agent.trim() : void 0;
  const model = typeof src.model === "string" && src.model.trim() ? src.model.trim() : void 0;
  const effort = model && typeof src.effort === "string" && src.effort.trim() ? src.effort.trim() : void 0;
  const rawPriority = typeof src.priority === "string" ? src.priority : void 0;
  const priority = rawPriority && PRIORITIES.has(rawPriority) ? rawPriority : void 0;
  if (!agent && !model && !effort && !priority) return void 0;
  return {
    ...agent ? { agent } : {},
    ...model ? { model } : {},
    ...effort ? { effort } : {},
    ...priority ? { priority } : {}
  };
}
var VERSION = 1;
var CHUNK = 150 * 1024;
var LAZY = 2e3;
var size = (v) => Buffer.byteLength(JSON.stringify(v));
var Store = class {
  tasks = /* @__PURE__ */ new Map();
  settings = { autoArchiveDays: 7, archiveChatWithTask: true };
  readOnly = false;
  /** 最近一次写入失败的原因 */
  lastError = "";
  /** 图片目录名，每份任务数据各用一个 */
  scope = "";
  nextNo = 1;
  chunks = /* @__PURE__ */ new Map();
  queue = Promise.resolve();
  timers = /* @__PURE__ */ new Map();
  /** 写入失败、等待重试的任务 */
  dirty = /* @__PURE__ */ new Set();
  kv;
  log;
  constructor(kv, log = () => {
  }) {
    this.kv = kv;
    this.log = log;
  }
  async load() {
    const meta = await this.kv.get("meta") ?? {};
    if ((meta.version ?? VERSION) > VERSION) this.readOnly = true;
    if (meta.settings) {
      const taskDefaults = normalizeTaskDefaults(meta.settings.taskDefaults);
      this.settings = {
        autoArchiveDays: typeof meta.settings.autoArchiveDays === "number" ? meta.settings.autoArchiveDays : this.settings.autoArchiveDays,
        archiveChatWithTask: typeof meta.settings.archiveChatWithTask === "boolean" ? meta.settings.archiveChatWithTask : true,
        ...taskDefaults ? { taskDefaults } : {}
      };
    }
    const keys = await this.kv.keys();
    const stale = [];
    for (const key of keys.filter((k) => k.startsWith("arc:"))) {
      const list = await this.kv.get(key) ?? [];
      this.chunks.set(key, list.map((t) => t.id));
      for (const t of list) this.tasks.set(t.id, t);
    }
    for (const key of keys.filter((k) => k.startsWith("task:"))) {
      const t = await this.kv.get(key);
      if (!t?.id) continue;
      const old = this.tasks.get(t.id);
      if (old && old.updatedAt > t.updatedAt) {
        stale.push(async () => void await this.kv.delete(key));
        continue;
      }
      if (old) stale.push(() => this.dropFromChunk(t.id));
      this.tasks.set(t.id, t);
    }
    this.nextNo = Math.max(meta.nextNo ?? 1, 1 + Math.max(0, ...[...this.tasks.values()].map((t) => t.no)));
    if (!this.readOnly) for (const fn of stale) this.enqueue(fn);
    this.scope = meta.scope ?? "";
    if (!this.scope) {
      this.scope = Math.random().toString(36).slice(2, 10);
      this.saveMeta();
    }
  }
  takeNo() {
    const n = this.nextNo++;
    this.saveMeta();
    return n;
  }
  saveMeta() {
    this.enqueue(() => this.kv.set("meta", { version: VERSION, nextNo: this.nextNo, settings: this.settings, scope: this.scope }));
  }
  /** lazy 用于动态等高频变化，合并后写入 */
  put(t, lazy = false) {
    this.tasks.set(t.id, t);
    if (lazy) {
      if (!this.timers.has(t.id)) {
        const timer = setTimeout(() => {
          this.timers.delete(t.id);
          this.write(t.id);
        }, LAZY);
        timer.unref?.();
        this.timers.set(t.id, timer);
      }
      return;
    }
    this.cancel(t.id);
    this.write(t.id);
  }
  remove(id) {
    this.cancel(id);
    this.tasks.delete(id);
    this.enqueue(async () => {
      await this.dropFromChunk(id);
      await this.kv.delete("task:" + id);
    });
  }
  /** 等全部写入完成。仍在合并等待中的先写出 */
  async flush() {
    for (const id of [...this.timers.keys()]) {
      this.cancel(id);
      this.write(id);
    }
    await this.queue;
  }
  cancel(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }
  /** 重试之前失败的写入 */
  retry() {
    if (this.lastError) for (const id of [...this.dirty]) this.write(id);
  }
  write(id) {
    this.dirty.add(id);
    this.enqueue(async () => {
      const t = this.tasks.get(id);
      if (!t) return void this.dirty.delete(id);
      if (t.archivedAt) {
        await this.putInChunk(t);
        await this.kv.delete("task:" + id);
      } else {
        await this.kv.set("task:" + id, t);
        await this.dropFromChunk(id);
      }
      this.dirty.delete(id);
    });
  }
  async putInChunk(t) {
    const own = [...this.chunks].find(([, ids]) => ids.includes(t.id))?.[0];
    if (own) {
      const list = this.listOf(own);
      return void await this.kv.set(own, list);
    }
    const extra = size(t);
    for (const [key, ids] of this.chunks) {
      const list = this.listOf(key);
      if (size(list) + extra > CHUNK) continue;
      await this.kv.set(key, [...list, t]);
      ids.push(t.id);
      return;
    }
    let n = 1;
    while (this.chunks.has("arc:" + n)) n++;
    await this.kv.set("arc:" + n, [t]);
    this.chunks.set("arc:" + n, [t.id]);
  }
  listOf(key) {
    return (this.chunks.get(key) ?? []).map((id) => this.tasks.get(id)).filter((t) => !!t);
  }
  async dropFromChunk(id) {
    for (const [key, ids] of this.chunks) {
      if (!ids.includes(id)) continue;
      const left = ids.filter((x) => x !== id);
      if (left.length) {
        await this.kv.set(key, left.map((x) => this.tasks.get(x)).filter(Boolean));
        this.chunks.set(key, left);
      } else {
        await this.kv.delete(key);
        this.chunks.delete(key);
      }
      return;
    }
  }
  enqueue(fn) {
    if (this.readOnly) return;
    this.queue = this.queue.then(fn).then(
      () => void (this.lastError = ""),
      (e) => {
        this.lastError = String(e?.message ?? e);
        this.log("保存失败：" + this.lastError);
      }
    );
  }
};

// src/worker/service.ts
var SPIN = "⣾⣽⣻⢿⡿⣟⣯⣷";
var SPIN_MS = 140;
var UserError = class extends Error {
  code;
  constructor(message, code2 = "action_failed") {
    super(message);
    this.code = code2;
  }
};
var START_WAIT = 45e3;
var SETUP_WAIT = 10 * 6e4;
var BOOT_WAIT = 2e4;
var UNDO_FOR = 3e4;
var ORPHAN_FOR = 1e4;
var HALT_WAIT = 9e4;
var ARCHIVE_RETRY = 5e3;
var ARCHIVE_RETRY_SLOW = 30 * 6e4;
var ARCHIVE_GIVE_UP = 7 * DAY;
var ARCHIVE_SYNC_WAIT = 1500;
var isLocal = (hostId) => !hostId || hostId === "local";
var textOf = (e) => String(e?.message ?? e);
var cut3 = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
var Service = class {
  projects = [];
  workspaces = [];
  agents = [];
  envs = [];
  images;
  /** 视图、筛选和未提交的表单。标签页切走后页面会销毁，由后台暂存 */
  ui = null;
  localProjects = [];
  localWorkspaces = [];
  d;
  now;
  git;
  pace;
  spinning;
  bootAt = 0;
  agentsAt = 0;
  busy = /* @__PURE__ */ new Set();
  missing = /* @__PURE__ */ new Map();
  /** 刚发出指令，等 Agent 反应期间不根据旧状态下结论 */
  grace = /* @__PURE__ */ new Map();
  worked = /* @__PURE__ */ new Map();
  /** 每个终端尚未结束的工具调用 */
  open = /* @__PURE__ */ new Map();
  orphans = [];
  waiters = /* @__PURE__ */ new Map();
  posting = /* @__PURE__ */ new Map();
  filing = /* @__PURE__ */ new Map();
  readAt = /* @__PURE__ */ new Map();
  reading = /* @__PURE__ */ new Map();
  edits = /* @__PURE__ */ new WeakMap();
  undos = /* @__PURE__ */ new Map();
  /** Codex 会话归档依次执行，避免归档和撤销交错 */
  codexJobs = Promise.resolve();
  /** 下次重试 Codex 会话归档的时间，排队或执行中为无穷大 */
  codexRetryAt = /* @__PURE__ */ new Map();
  bar = "";
  ticking = false;
  metaJson = "";
  lastFocus;
  /** 当前主窗口实际聚焦的工作区（包含隐藏的任务中心），用于切换结果校验 */
  activeWorkspaceId;
  /** 正在由看板启动、需要指定模型的会话。新建工作树时还不知道工作区 */
  launching = [];
  constructor(d) {
    this.d = d;
    this.now = d.now ?? Date.now;
    this.git = d.git ?? git_exports;
    this.pace = d.pace ?? 1;
  }
  get store() {
    return this.d.store;
  }
  call(method, params = {}) {
    return this.d.host.call(method, params);
  }
  log(m) {
    this.d.log?.(m);
  }
  sleep(ms) {
    return new Promise((r) => setTimeout(r, ms * this.pace));
  }
  async init() {
    this.bootAt = this.now();
    await this.store.load();
    this.images = new Images(this.store.scope, this.d.imageRoot);
    await this.refresh().catch((e) => this.log("读取项目失败：" + textOf(e)));
    this.sweep();
    await this.updateBar(true);
  }
  /* ---------- 项目、工作区与 Agent ---------- */
  async refresh(opts = {}) {
    const [p, w] = await Promise.all([this.call("project.list"), this.call("workspace.list")]);
    const hidden = new Set(p.projects.filter((x) => x.hidden).map((x) => x.id));
    this.localWorkspaces = w.workspaces.filter((x) => x.projectId && !hidden.has(x.projectId) && !(isLocal(x.hostId) && this.d.hides?.(x.path))).map((x) => ({ id: x.id, projectId: x.projectId, name: x.name, branch: x.branch ?? "", path: x.path, local: isLocal(x.hostId) }));
    const used = new Set(this.localWorkspaces.map((x) => x.projectId));
    const seen = /* @__PURE__ */ new Set();
    this.localProjects = p.projects.filter((x) => used.has(x.id) && !seen.has(x.id) && seen.add(x.id)).map((x) => ({ id: x.id, name: x.name, git: x.kind === "git", local: isLocal(x.hostId), dir: x.path?.split(/[\\/]/).filter(Boolean).at(-1) }));
    if (!this.agentsAt || this.now() - this.agentsAt > (this.agents.some((a) => a.installed) ? 5 * 6e4 : 15e3)) {
      this.agentsAt = this.now();
      this.agents = await (this.d.detect ?? detectAgents)();
    }
    this.mergeMeta();
    if (this.d.remote) {
      if (opts.waitRemote) {
        await this.d.remote.refresh(!!opts.forceRemote).catch((e) => this.log("刷新远程环境失败：" + textOf(e)));
        this.mergeMeta();
      } else if (opts.forceRemote || this.d.remote.stale()) {
        void this.d.remote.refresh(!!opts.forceRemote).then(() => this.mergeMeta(), (e) => this.log("刷新远程环境失败：" + textOf(e)));
      }
    }
  }
  mergeMeta() {
    const remote = this.d.remote?.cached();
    this.envs = remote?.envs ?? [];
    this.projects = [...this.localProjects, ...remote?.projects ?? []];
    this.workspaces = [...this.localWorkspaces, ...remote?.workspaces ?? []];
    const json = JSON.stringify([this.projects, this.workspaces, this.agents, this.envs]);
    if (json === this.metaJson) return;
    this.metaJson = json;
    this.d.post("meta", this.meta());
  }
  /** 记录当前焦点工作区，并记住看板之外最近使用的业务工作区供新建任务默认选中 */
  onFocus(workspaceId) {
    this.activeWorkspaceId = workspaceId;
    if (workspaceId && this.workspaces.some((w) => w.id === workspaceId)) this.lastFocus = workspaceId;
  }
  /** 任务新建的工作树换成它来源的工作区，新任务不应接着在别的任务里做 */
  origin(id) {
    const t = id && [...this.store.tasks.values()].find((t2) => t2.run?.workspaceId === id && t2.workspaceId !== id);
    return t && this.workspaces.some((w) => w.id === t.workspaceId) ? t.workspaceId : id;
  }
  meta() {
    return { projects: this.projects, workspaces: this.workspaces, agents: this.agents, envs: this.envs, settings: this.store.settings };
  }
  async snapshot() {
    await this.refresh();
    const ctx = await this.call("workspace.readContext").catch(() => null);
    const tasks = [...this.store.tasks.values()];
    const last = tasks.reduce((a, b) => a && a.no > b.no ? a : b, void 0);
    return {
      ...this.meta(),
      tasks: tasks.map((t) => this.view(t)),
      prefer: { workspaceId: [ctx?.workspaceId, this.lastFocus, last?.workspaceId].map((id) => this.origin(id)).find((id) => this.workspaces.some((w) => w.id === id)), agent: last?.agent, model: last?.model, effort: last?.effort },
      ui: this.ui,
      readOnly: this.store.readOnly
    };
  }
  /** 生成前端列表与看板使用的任务摘要 */
  view(t) {
    const { run: r, ...rest } = t;
    if (!r) return rest;
    const sessionKeys = this.sessionRefsOf(t).map((s) => s.key);
    const follow = this.followOf(t);
    return {
      ...rest,
      branch: r.branch,
      path: r.path,
      run: {
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        now: r.now,
        calls: r.calls,
        ask: r.ask,
        interactive: r.interactive,
        chat: !!r.chat,
        hasSession: !!r.chat || !!r.sessionId && RESUMABLE.has(t.agent),
        hasTerminal: !!r.terminalId,
        ...follow ? { follow } : {},
        ...sessionKeys.length ? { sessionKeys } : {},
        ...r.archiving ? { archiving: r.archiving } : {}
      }
    };
  }
  detail(id) {
    const r = this.need(id).run;
    return {
      id,
      feed: (r?.feed ?? []).map(({ names: _, ...f }) => f),
      files: r?.files ?? [],
      filesNote: r && !r.local ? "远程工作区暂不支持统计文件变更。" : void 0,
      term: r?.term ?? "",
      messages: r?.messages,
      result: r?.result
    };
  }
  need(id) {
    const t = this.store.tasks.get(id);
    if (!t) throw new UserError("任务已经不存在", "invalid_params");
    return t;
  }
  writable() {
    if (this.store.readOnly) throw new UserError("任务数据由更新版本的插件创建，请先升级插件", "conflict");
  }
  /* ---------- 保存与推送 ---------- */
  add(t) {
    this.store.tasks.set(t.id, t);
    return this.touch(t);
  }
  touch(t, lazy = false) {
    if (this.store.tasks.get(t.id) !== t) return t;
    if (!lazy) t.updatedAt = this.now();
    this.store.put(t, lazy);
    if (!this.posting.has(t.id))
      this.posting.set(
        t.id,
        setTimeout(() => {
          this.posting.delete(t.id);
          const cur = this.store.tasks.get(t.id);
          if (cur) this.d.post("task", this.view(cur));
        }, 250 * this.pace)
      );
    if (!lazy) void this.updateBar();
    return t;
  }
  async updateBar(force = false) {
    const live = [...this.store.tasks.values()].filter((t) => !t.archivedAt);
    const run = live.filter((t) => t.status === "running").length;
    const wait2 = live.filter((t) => t.status === "pending").length;
    const key = `${run}/${wait2}`;
    if (!force && key === this.bar) return;
    this.bar = key;
    try {
      this.spin(run);
      await this.call("statusBar.update", { id: "running", text: `${SPIN[0]} ${run} 进行中`, tooltip: `${run} 项任务正在执行，点击打开任务看板`, visible: run > 0 });
      await this.call("statusBar.update", { id: "attention", text: `${wait2} 待处理`, tooltip: `${wait2} 项任务等你处理，点击打开任务看板`, visible: wait2 > 0 });
    } catch (e) {
      this.log("状态栏更新失败：" + textOf(e));
    }
  }
  /** Orca 的状态栏没有动画选项，逐帧更换文字开头的图形，做出转动效果 */
  spin(run) {
    clearInterval(this.spinning);
    this.spinning = void 0;
    if (!run) return;
    let i = 0;
    let sending = false;
    this.spinning = setInterval(() => {
      if (sending) return;
      sending = true;
      this.call("statusBar.update", { id: "running", text: `${SPIN[++i % SPIN.length]} ${run} 进行中` }).then(() => sending = false, () => this.spin(0));
    }, SPIN_MS);
    this.spinning.unref();
  }
  dispose() {
    this.spin(0);
  }
  /* ---------- 编辑 ---------- */
  /** 整理界面传来的内容，只保留有效的图片编号 */
  pics(list, max) {
    const ids = Array.isArray(list) ? [...new Set(list.filter(Images.valid))].slice(0, max) : [];
    return ids.length ? ids : void 0;
  }
  checks(list) {
    return (list ?? []).map((a) => ({ text: String(a?.text ?? "").trim().slice(0, 300), done: !!a?.done, images: this.pics(a?.images, 4) })).filter((a) => a.text || a.images).slice(0, 30).map((a) => ({ ...a, text: a.text || "与图片一致" }));
  }
  /** 只读查询指定 Orca 聊天会话的当前状态，不发送消息也不打断会话执行 */
  async inspectSession(rawSessionId, envId) {
    const sessionId = normalizeOrcaSessionId(rawSessionId);
    if (!sessionId) throw new UserError("请提供有效的 Orca 会话编号", "invalid_params");
    let info = null;
    if (this.d.chat?.showAgent) {
      info = await this.d.chat.showAgent(sessionId, envId).catch(() => null);
    }
    if (!info && this.d.chat?.listAgents) {
      const list = await this.d.chat.listAgents(envId).catch(() => []);
      info = list.find((x) => x.orcaSessionId === sessionId || x.paneKey?.includes(sessionId)) ?? null;
    }
    return { sessionId, info };
  }
  /** 校验已有 Orca 聊天会话可被绑定，返回归一化编号与只读探查结果 */
  async prepareAttachSession(rawSessionId, w) {
    const { sessionId, info } = await this.inspectSession(rawSessionId, w.envId);
    const conflict = this.tracked().find((x) => x.run?.chat === sessionId);
    if (conflict) throw new UserError(`该会话已关联到任务 ${code(conflict)}`, "conflict");
    if (!info) {
      const readable = this.d.chat ? await this.d.chat.read(sessionId, w.envId).then(() => true, () => false) : false;
      if (!readable) throw new UserError("未找到指定的 Orca 会话，请确认会话编号和环境是否正确", "invalid_params");
    }
    return { sessionId, info };
  }
  /** 将新建任务直接绑定到已有 Orca 聊天会话，仅同步状态与消息，不发送新指令 */
  async attachExistingSession(t, w, sessionId, info) {
    const now = this.now();
    const name = agentName(t.agent);
    const run = {
      workspaceId: w.id,
      rawWorkspaceId: w.rawId,
      envId: w.envId,
      envName: w.envName,
      branch: w.branch,
      path: w.path,
      local: w.local,
      chat: sessionId,
      sessionId: info?.sessionId,
      terminalId: info?.terminalId,
      startedAt: now,
      seenWorking: true,
      marks: false,
      now: info?.state === "working" ? "正在执行" : "已关联已有会话",
      calls: [],
      feed: [],
      files: []
    };
    if (w.local) {
      run.base = await this.git.head(w.path);
    }
    pushFeed(run, {
      at: now,
      kind: "start",
      text: `关联已有 ${name} 会话`,
      detail: run.envName ? `${run.envName} · ${run.branch || run.path}` : run.branch || run.path
    });
    Object.assign(t, { status: "running", reason: void 0, doneAt: void 0, envId: w.envId, envName: w.envName, run });
    if (this.d.chat) {
      await this.readChat(t, info?.state === "done");
    }
    if (info?.state === "waiting" || info?.state === "blocked") {
      this.pend(t, "permission", `${name} 在等你确认一项请求，请到会话里处理。`, { kind: "ask", text: "等待确认" });
    } else if (info?.state === "done") {
      const { said, error } = turnOf(run.messages ?? []);
      const mark = splitMark(said);
      const msg = mark.text;
      run.result = msg || run.result;
      if (error) this.pend(t, "failed", error, { kind: "fail", text: "执行失败" });
      else if (!mark.done && asksQuestion(msg)) this.pend(t, "question", msg, { kind: "ask", text: "等你确认" });
      else this.pend(t, "review", msg || "本轮执行已结束，请检查结果。", { kind: "done", text: "本轮执行结束" });
      if (mark.done && !error) run.reported = true;
    } else {
      this.touch(t);
    }
    this.missing.delete(t.id);
    this.worked.delete(t.id);
    this.replay();
    void this.collectFiles(t);
    this.log(`已将任务 ${code(t)} 绑定到已有 Orca 会话：${sessionId}（状态：${t.status}${t.reason ? `/${t.reason}` : ""}）`);
    return this.view(t);
  }
  /** 在选定工作区启动独立建单会话，由会话核对需求后逐项建单，不为提示词本身创建任务 */
  async startPrompt(v) {
    this.writable();
    if (!this.d.chat) throw new UserError("当前环境不支持创建聊天会话");
    if (!Array.isArray(v.images) || !v.images.every(Images.valid)) throw new UserError("图片编号无效，请重新添加图片");
    if (typeof v.request !== "string" || !v.request.trim() && !v.images.length) throw new UserError("请填写需求或添加图片");
    if (v.status !== "执行中" && v.status !== "待执行") throw new UserError("请选择建单状态");
    await this.refresh();
    const w = this.workspaces.find((item) => item.id === v.workspaceId && item.projectId === v.projectId);
    if (!w) throw new UserError("项目或工作区已不可用，请重新选择项目");
    if (!w.local && v.images.length) throw new UserError("远程会话无法读取本机图片，请选择本机项目或移除图片");
    const files = v.images.map((id) => this.images.file(id));
    for (const file of files) {
      const info = await stat3(file).catch(() => null);
      if (!info?.isFile() || !info.size) throw new UserError("图片已失效，请重新添加");
    }
    const text = buildPromptText({ projectName: w.name, projectPath: w.path, status: v.status, request: v.request, imageCount: files.length });
    const parts = [text];
    if (files.length) parts.push(files.map((file, i) => `图片 ${i + 1}：${file}`).join("\n"));
    if (w.local && import.meta.url?.startsWith("file:")) {
      const mcp = fileURLToPath(new URL("./mcp.mjs", import.meta.url));
      if (await stat3(mcp).then((info) => info.isFile(), () => false)) {
        parts.push(`若尚未加载 create_task，可用 Node.js 启动随插件提供的 stdio MCP 服务（${mcp}），通过 tools/call 调用 create_task。请根据工具返回的任务编号汇报建单结果。`);
      }
    }
    const prompt = parts.join("\n\n");
    const chosen = pickAgentForWorkspace(this, w, this.store.settings.taskDefaults);
    this.log(`正在创建建单会话：项目 ${w.projectId}，Agent ${chosen.agent}，${v.status}，图片 ${files.length} 张`);
    try {
      const result = await this.d.chat.start({ ...chosen, workspaceId: w.rawId ?? w.id, envId: w.envId, show: !w.envId, prompt });
      const expected = result.chat ? "journaled" : "handed-to-terminal";
      if (!result.chat && !result.terminalId || result.promptOutcome && result.promptOutcome !== expected) {
        throw new UserError("未确认建单消息已送达，请先检查项目中的新会话，避免重复建单");
      }
      this.log(`建单会话已启动：${result.chat ?? result.terminalId}`);
      return result;
    } catch (e) {
      this.log(`建单会话启动异常：${e?.code ?? e?.name}`);
      if (e instanceof UserError) throw e;
      if (e instanceof NoChat) throw new UserError(e.message);
      throw new UserError("无法确认会话启动结果，请先检查所选项目的会话和默认 Agent，避免重复建单");
    }
  }
  /** 创建或更新任务；创建时传入 orcaSessionId 可直接绑定已有会话而不启动新会话 */
  async save(v) {
    this.writable();
    const title = String(v.title ?? "").trim().slice(0, 120);
    if (!title) throw new UserError("请填写任务名称", "invalid_params");
    const old = v.id ? this.need(v.id) : void 0;
    const common = { title, desc: String(v.desc ?? "").trim().slice(0, 2e4), images: this.pics(v.images, 9), accept: this.checks(v.accept), priority: v.priority, model: v.model || void 0, effort: v.model && v.effort ? v.effort : void 0, start: v.start || void 0, due: v.due || void 0 };
    if (old && old.status !== "todo") return { task: this.view(this.touch(Object.assign(old, common))) };
    if (!this.workspaces.some((w2) => w2.id === v.workspaceId)) {
      await this.refresh({ waitRemote: v.workspaceId.startsWith("env:") }).catch(() => {
      });
    }
    const w = this.workspaces.find((x) => x.id === v.workspaceId);
    if (!w && old?.workspaceId !== v.workspaceId) throw new UserError("请选择一个可用的工作区", "invalid_params");
    const place = w ? {
      projectId: w.projectId,
      projectName: this.projects.find((p) => p.id === w.projectId)?.name ?? w.name,
      workspaceId: w.id,
      envId: w.envId,
      envName: w.envName,
      branch: w.branch,
      path: w.path
    } : {};
    const extra = { ...common, ...place, agent: v.agent || "codex", worktree: !!v.worktree };
    if (old) return { task: this.view(this.touch(Object.assign(old, extra))) };
    const rawSessionId = typeof v.orcaSessionId === "string" ? v.orcaSessionId.trim() : "";
    const attached = rawSessionId ? await this.prepareAttachSession(rawSessionId, w) : void 0;
    const effectiveAgent = v.agent || attached?.info?.agent || "codex";
    const now = this.now();
    const no = this.store.takeNo();
    const t = { id: `t${no}-${now.toString(36)}`, no, status: "todo", createdAt: now, updatedAt: now, ...extra, agent: effectiveAgent };
    this.add(t);
    if (attached) {
      return { task: await this.attachExistingSession(t, w, attached.sessionId, attached.info) };
    }
    if (!v.run) return { task: this.view(t) };
    try {
      return { task: await this.run(t.id, t.worktree ? "new" : "here", false) };
    } catch (e) {
      return { task: this.view(t), error: textOf(e) };
    }
  }
  patch(id, p) {
    this.writable();
    const t = this.need(id);
    const at = t.updatedAt;
    if (p.priority) t.priority = p.priority;
    if (p.accept) t.accept = this.checks(p.accept);
    this.touch(t);
    t.updatedAt = at;
    return this.view(t);
  }
  /* ---------- 执行 ---------- */
  async exclusive(id, fn) {
    this.writable();
    if (this.busy.has(id)) throw new UserError("上一步操作还没有完成，请稍候", "conflict");
    this.busy.add(id);
    try {
      return await fn();
    } finally {
      this.busy.delete(id);
    }
  }
  /** 交给 Agent 的任务说明。图片写成文件路径，由 Agent 自己打开；远程工作区读不到本机文件，只说明数量 */
  brief(t, local = true) {
    const file = (id) => this.images.file(id);
    const total = (t.images?.length ?? 0) + t.accept.reduce((n, a) => n + (a.images?.length ?? 0), 0);
    const pics = !!total && local;
    const parts = [t.title];
    if (t.desc) parts.push(t.desc);
    if (pics && t.images?.length) parts.push("任务图片：\n" + t.images.map((id) => "- " + file(id)).join("\n"));
    if (t.accept.length) parts.push("验收标准：\n" + t.accept.map((a, i) => `${i + 1}. ${a.text}` + (pics ? (a.images ?? []).map((id) => "\n   - 图片：" + file(id)).join("") : "")).join("\n"));
    if (pics) parts.push("上面列出的图片是需求的一部分，动手前请先逐张打开查看。");
    else if (total) parts.push(`任务里还有 ${total} 张图片，但你所在的工作区无法读取。如果文字说明不够清楚，请先提问。`);
    parts.push("完成后请用几句话说明改了什么、怎么验证的。如果需要我做决定，请直接提问并等待我的回复。");
    parts.push(`只有全部要求都做完并验证过，才在回复的最后单独写一行「${DONE_MARK}」。只完成了其中一步，或者还要等我确认才能继续时，不要写这一行。`);
    return parts.join("\n\n");
  }
  /** 部分 Agent 的终端每遇换行就提交一次，合成一行才能保证是同一条消息 */
  prompt(t, local = true) {
    return this.brief(t, local).split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(" ⏎ ");
  }
  /** 启动前由钩子调用，为看板启动的会话加上选定的模型 */
  launchCommand(e) {
    this.launching = this.launching.filter((x) => this.now() - x.at < SETUP_WAIT);
    const i = this.launching.findIndex((x) => x.agent === e.agent && (x.workspaceId ? x.workspaceId === e.workspaceId : !this.workspaces.some((w) => w.id === e.workspaceId)));
    return i < 0 ? void 0 : withModelArg(e.command, this.launching.splice(i, 1)[0].model);
  }
  run(id, mode, focus) {
    return this.exclusive(id, async () => {
      const t = this.need(id);
      if (t.status === "running") throw new UserError("任务正在执行", "conflict");
      await this.refresh({ waitRemote: !!t.envId && !this.workspaces.some((x) => x.id === t.workspaceId) });
      const w = this.workspaces.find((x) => x.id === t.workspaceId);
      if (!w) throw new UserError(t.status === "todo" ? "工作区已经不存在，请编辑任务重新选择" : "工作区已经不存在，可以移回「未开始」后重新选择");
      if (mode === "new" && !this.projects.find((p) => p.id === w.projectId)?.git) throw new UserError("这个项目不是 Git 仓库，不能新建工作树");
      if (t.run?.terminalId) await this.closeTerminal(t.run.terminalId, t.run.envId).catch(() => {
      });
      const name = agentName(t.agent);
      const run = {
        workspaceId: w.id,
        rawWorkspaceId: w.rawId,
        envId: w.envId,
        envName: w.envName,
        branch: w.branch,
        path: w.path,
        local: w.local,
        startedAt: this.now(),
        seenWorking: false,
        turnBase: 0,
        marks: true,
        confirmBy: this.now() + START_WAIT,
        now: `正在启动 ${name}`,
        calls: [],
        feed: [],
        files: []
      };
      let launch;
      try {
        if (mode === "here") {
          if (w.local) {
            run.base = await this.git.head(w.path);
            run.baseline = this.git.baselineOf(await this.git.changes(w.path, run.base) ?? []);
          }
        }
        const chat = await this.openChat(t, w, mode, focus);
        if (!chat && w.envId) {
          throw new Error(`远程环境「${w.envName ?? w.envId}」暂不支持聊天会话方式执行 ${name}`);
        }
        if (!chat && t.model) this.launching.push(launch = { at: this.now(), agent: t.agent, model: t.model, workspaceId: mode === "here" ? w.id : void 0 });
        if (chat) {
          run.chat = chat.chat;
          run.terminalId = chat.terminalId;
          if (mode === "new" && (chat.workspaceId || chat.path)) {
            if (w.envId) {
              const targetId = chat.workspaceId ? remoteId(w.envId, chat.workspaceId) : void 0;
              await this.place(run, (x) => targetId ? x.id === targetId : x.envId === w.envId && !!chat.path && sameRemotePath(x.path, chat.path));
            } else if (chat.path) {
              await this.place(run, (x) => !x.envId && samePath(x.path, chat.path));
            }
          }
        } else if (mode === "here") {
          run.terminalId = (await this.call("agent.launch", { workspaceId: w.id, agent: t.agent, prompt: this.prompt(t, w.local) })).terminalId;
        } else {
          const made = await this.call("workspace.create", {
            projectId: w.projectId,
            name: code(t).toLowerCase(),
            agent: t.agent,
            prompt: this.prompt(t, w.local),
            ...w.branch ? { baseBranch: w.branch } : {}
          });
          run.workspaceId = made.workspaceId;
          run.terminalId = made.terminalId;
          if (!made.terminalId) run.confirmBy = this.now() + SETUP_WAIT;
          await this.place(run, (x) => x.id === made.workspaceId);
        }
      } catch (e) {
        this.launching = this.launching.filter((x) => x !== launch);
        throw new UserError(`${name} 启动失败：${textOf(e)}`);
      }
      run.startedAt = this.now();
      pushFeed(run, { at: run.startedAt, kind: "start", text: `启动 ${name}`, detail: run.envName ? `${run.envName} · ${run.branch || run.path}` : run.branch || run.path });
      Object.assign(t, { status: "running", reason: void 0, doneAt: void 0, envId: w.envId, envName: w.envName, run });
      this.missing.delete(id);
      this.worked.delete(id);
      this.touch(t);
      this.replay();
      if (run.chat) {
        const title = `${code(t)} ${t.title}`.slice(0, 80);
        void (run.envId ? this.d.chat.rename(run.chat, title, run.envId) : this.d.chat.rename(run.chat, title)).catch((e) => this.log("会话改名失败：" + textOf(e)));
      } else if (focus && run.terminalId && !run.envId) await this.call("terminal.focus", { terminalId: run.terminalId }).catch(() => {
      });
      return this.view(t);
    });
  }
  /** 优先用聊天会话执行。本机远程 SSH 工作区（无 envId）和不支持聊天的 Agent 返回空，改用终端；远程 Orca Server（有 envId）强制走远程 CLI chat */
  async openChat(t, w, mode, show) {
    if (!this.d.chat || !w.local && !w.envId) return void 0;
    const o = { agent: t.agent, model: t.model, effort: t.model ? t.effort : void 0, prompt: this.brief(t, w.local), show: w.envId ? false : show, envId: w.envId };
    const proj = this.projects.find((p) => p.id === w.projectId);
    try {
      return mode === "here" ? await this.d.chat.start({ ...o, workspaceId: w.rawId ?? w.id }) : await this.d.chat.create({
        ...o,
        ...w.envId ? { repoId: proj?.rawId ?? proj?.id } : { cwd: w.path },
        name: code(t).toLowerCase(),
        base: w.branch || void 0
      });
    } catch (e) {
      if (!(e instanceof NoChat)) throw e;
      this.log("改用终端执行：" + e.message);
      return void 0;
    }
  }
  /** 新建工作树后记录它的位置 */
  async place(run, is) {
    if (run.envId && this.d.remote) {
      await this.d.remote.refreshEnv(run.envId).catch(() => {
      });
      this.mergeMeta();
    } else {
      await this.refresh().catch(() => {
      });
    }
    const w = this.workspaces.find(is);
    if (!w) return;
    Object.assign(run, { workspaceId: w.id, rawWorkspaceId: w.rawId, envId: w.envId, envName: w.envName, branch: w.branch, path: w.path, local: w.local });
    if (w.local) run.base = await this.git.head(w.path);
  }
  stop(id) {
    return this.exclusive(id, async () => {
      const t = this.need(id);
      const r = t.run;
      if (!r || t.status !== "running" && t.status !== "pending") throw new UserError("任务没有在执行", "conflict");
      if (r.chat) {
        const live = t.status === "running";
        if (live)
          await (r.envId ? this.d.chat.send(r.chat, "立即停止，不要再执行任何操作，也不要继续这个任务。", true, r.envId) : this.d.chat.send(r.chat, "立即停止，不要再执行任何操作，也不要继续这个任务。", true)).catch((e) => {
            throw new UserError("停止失败：" + textOf(e));
          });
        if (live) r.halt = this.now() + HALT_WAIT;
        this.pend(t, "stopped", "已让 Agent 停下，会话仍然保留。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。", { kind: "stop", text: "你停止了执行" });
        void this.collectFiles(t);
        return this.view(t);
      }
      await this.tail(id);
      if (r.terminalId) {
        await this.closeTerminal(r.terminalId, r.envId).catch((e) => {
          if (!/no live terminal|no terminal/i.test(textOf(e))) throw new UserError("停止失败：" + textOf(e));
        });
        this.open.delete(r.terminalId);
        r.terminalId = void 0;
      }
      this.pend(t, "stopped", "执行已中断。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。", { kind: "stop", text: "你停止了执行" });
      void this.collectFiles(t);
      return this.view(t);
    });
  }
  async closeTerminal(terminalId, envId) {
    if (envId) {
      if (!this.d.chat) return;
      await this.d.chat.closeTerminal(terminalId, envId);
      return;
    }
    await this.call("terminal.close", { terminalId }).catch((e) => {
      if (!this.d.chat) throw e;
      return this.d.chat.closeTerminal(terminalId);
    });
  }
  async reply(id, text) {
    const msg = String(text ?? "").trim().slice(0, 1e4);
    if (!msg) throw new UserError("请填写内容", "invalid_params");
    return this.exclusive(id, async () => {
      const t = this.need(id);
      const r = t.run;
      const open = t.status === "pending" || !!r?.chat && t.status !== "todo" && !t.archivedAt;
      if (!r || !open) throw new UserError("任务当前不能回复", "conflict");
      if (r.interactive || t.reason === "permission") throw new UserError(`这一步需要在${r.chat ? "会话" : "终端"}里选择`);
      if (!r.chat && !await this.isLive(r)) await this.revive(t);
      const live = t.status === "running";
      if (r.chat && r.envId && !live && !r.messages) await this.readChat(t).catch(() => {
      });
      const prevUsers = (r.messages ?? []).filter((m) => m.role === "user").length;
      const now = this.now();
      const old = { status: t.status, reason: t.reason, doneAt: t.doneAt, run: structuredClone(r) };
      r.halt = void 0;
      if (r.chat) r.messages = [...r.messages ?? [], { role: "user", text: cut3(msg, 4e3) }];
      pushFeed(r, { at: now, kind: "reply", text: live ? "你补充了要求" : "你回复了 Agent", detail: cut3(msg, 160) });
      if (!live) {
        Object.assign(r, { endedAt: void 0, seenWorking: false, turnBase: prevUsers, confirmBy: now + START_WAIT, now: "正在处理你的回复", ask: void 0 });
        Object.assign(t, { status: "running", reason: void 0, doneAt: void 0 });
        this.grace.set(id, now + 8e3);
      }
      this.touch(t);
      try {
        await (r.chat ? r.envId ? this.d.chat.send(r.chat, msg, live, r.envId) : this.d.chat.send(r.chat, msg, live) : this.call("terminal.sendText", { terminalId: r.terminalId, text: msg, enter: true }));
      } catch (e) {
        if (t.run === r) {
          const { run, ...rest } = old;
          for (const k of Object.keys(r)) delete r[k];
          Object.assign(r, run);
          Object.assign(t, rest);
          this.touch(t);
        }
        throw new UserError("发送失败：" + textOf(e));
      }
      if (live) this.queueChat(t);
      return this.view(t);
    });
  }
  async isLive(r) {
    if (!r.terminalId) return false;
    const { agents } = await this.call("agents.list", { workspaceId: r.workspaceId });
    return agents.some((a) => a.terminalId === r.terminalId);
  }
  /** 在新终端里恢复原来的会话，等到 Agent 可以接收输入 */
  async revive(t) {
    const r = t.run;
    const sid = r.sessionId;
    if (!sid || !RESUMABLE.has(t.agent)) throw new UserError("原来的会话已经不在，请重新执行");
    const ready = new Promise((ok2) => {
      const timer = setTimeout(() => ok2(false), 25e3 * this.pace);
      this.waiters.set(sid, () => {
        clearTimeout(timer);
        ok2(true);
      });
    });
    try {
      const res = await this.call("agent.resume", { workspaceId: r.workspaceId, agent: t.agent, sessionId: sid });
      r.terminalId = res.terminalId;
      this.store.put(t);
      if (res.started === false) return;
    } catch (e) {
      this.waiters.get(sid)?.();
      this.waiters.delete(sid);
      throw new UserError("恢复会话失败：" + textOf(e));
    }
    const ok = await ready;
    this.waiters.delete(sid);
    if (!ok) throw new UserError(`${agentName(t.agent)} 恢复后没有响应，请打开终端查看`);
    await this.sleep(600);
  }
  /** 轮询确认当前主窗口是否已切到目标工作区 */
  async waitWorkspaceFocused(workspaceId) {
    if (!workspaceId) return false;
    if (this.activeWorkspaceId === workspaceId) return true;
    for (let i = 0; i < 4; i++) {
      if (i > 0) await this.sleep(50);
      if (this.activeWorkspaceId === workspaceId) return true;
      const ctx = await this.call("workspace.readContext").catch(() => null);
      if (ctx?.workspaceId) this.activeWorkspaceId = ctx.workspaceId;
      if (ctx?.workspaceId === workspaceId) {
        if (this.workspaces.some((w) => w.id === workspaceId)) this.lastFocus = workspaceId;
        return true;
      }
    }
    return false;
  }
  /** 打开任务关联的独立会话新窗口或聚焦对应终端 */
  async focus(id) {
    const t = this.need(id);
    const r = t.run;
    if (!r) throw new UserError("任务还没有执行过");
    if (r.envId) {
      this.log(`远程任务 ${code(t)} 返回会话定位信息（环境：${r.envName ?? r.envId}）`);
      return {
        remote: true,
        envName: r.envName ?? t.envName ?? r.envId,
        projectName: this.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName,
        branch: r.branch || t.branch,
        title: `${code(t)} ${t.title}`
      };
    }
    if (r.chat) {
      const hasPrefix = /^(?:identity|id|folder|path|name|branch):/;
      const selectors = [
        ...new Set(
          [
            r.workspaceId ? hasPrefix.test(r.workspaceId) ? r.workspaceId : `id:${r.workspaceId}` : "",
            r.path ? `path:${r.path}` : ""
          ].filter(Boolean)
        )
      ];
      if (this.d.chat?.openWindow) {
        for (const sel of selectors) {
          try {
            await this.d.chat.openWindow(sel);
            this.log(`已通过独立新窗口打开任务 ${code(t)} 会话（选择器：${sel}）`);
            return null;
          } catch (e) {
            this.log(`通过独立新窗口打开任务 ${code(t)} 失败（${sel}）：${textOf(e)}`);
          }
        }
      }
      await this.call("workspace.open", { workspaceId: r.workspaceId }).catch((e) => {
        this.log(`通过 workspace.open 切换工作区失败（${r.workspaceId}）：${textOf(e)}`);
      });
      let focused = await this.waitWorkspaceFocused(r.workspaceId);
      if (focused) {
        this.log(`已在当前窗口切换到任务 ${code(t)} 会话所在工作区（${r.workspaceId}）`);
        return null;
      }
      if (this.d.chat?.activate) {
        for (const sel of selectors) {
          try {
            await this.d.chat.activate(sel);
            focused = await this.waitWorkspaceFocused(r.workspaceId);
            if (focused) {
              this.log(`已通过命令行激活任务 ${code(t)} 工作区（选择器：${sel}）`);
              break;
            }
          } catch (e) {
            this.log(`通过命令行激活工作区失败（${sel}）：${textOf(e)}`);
          }
        }
      }
      if (!focused) {
        this.log(`任务 ${code(t)} 未能自动打开独立窗口或切换工作区，返回手动定位提示`);
        return {
          fallback: true,
          projectName: this.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName,
          branch: r.branch || t.branch,
          title: `${code(t)} ${t.title}`
        };
      }
      return null;
    }
    const show = () => this.call("terminal.focus", { terminalId: r.terminalId });
    if (r.terminalId)
      try {
        await show();
        return null;
      } catch {
      }
    return this.exclusive(id, async () => {
      if (!r.sessionId || !RESUMABLE.has(t.agent)) throw new UserError("终端已经关闭");
      if (t.archivedAt && this.usesCodex(t)) {
        r.archiving = void 0;
        await this.d.codex.setArchived(r.sessionId, false).catch((e) => this.log(`打开任务 ${code(t)} 前取消归档 Codex 会话失败：${textOf(e)}`));
      }
      const res = await this.call("agent.resume", { workspaceId: r.workspaceId, agent: t.agent, sessionId: r.sessionId }).catch((e) => {
        throw new UserError("恢复会话失败：" + textOf(e));
      });
      r.terminalId = res.terminalId;
      this.store.put(t);
      await show().catch(() => {
      });
      return null;
    });
  }
  /** 读取最新终端输出。终端已关闭时返回最后一次快照 */
  async tail(id) {
    const r = this.need(id).run;
    if (r?.chat) return (await this.readChat(this.need(id))).messages ?? [];
    if (!r?.terminalId) return r?.term ?? "";
    try {
      const { lines } = await this.call("terminal.read", { terminalId: r.terminalId, maxLines: 200 });
      r.term = cleanScreen(lines) || r.term;
    } catch {
    }
    return r.term ?? "";
  }
  /* ---------- 完成、归档与撤销 ---------- */
  undoable(id, patch) {
    this.writable();
    const t = this.need(id);
    const before = structuredClone(t);
    patch(t);
    this.touch(t);
    for (const [k, u] of this.undos) if (this.now() - u.at > UNDO_FOR) this.undos.delete(k);
    const token = `${id}:${this.now()}:${this.undos.size}`;
    this.undos.set(token, { at: this.now(), before });
    return { task: this.view(t), undo: token };
  }
  /** 撤销最近一次可撤销的任务状态变更，若撤销的是归档则按配置抵消待办或同步恢复会话 */
  undo(token) {
    const u = this.undos.get(token);
    this.undos.delete(token);
    if (!u || this.now() - u.at > UNDO_FOR) throw new UserError("已经超过可撤销的时间");
    const cur = this.store.tasks.get(u.before.id);
    const pendingArchive = cur?.run?.archiving;
    const unarchiving = !!cur?.archivedAt && !u.before.archivedAt;
    if (unarchiving && this.store.settings.archiveChatWithTask && u.before.run && !u.before.run.chat && cur?.run && !cur.run.terminalId) {
      u.before.run.terminalId = void 0;
    }
    if (unarchiving && u.before.run && pendingArchive?.to === true && this.codexRetryAt.get(u.before.id) !== Infinity) {
      u.before.run.archiving = pendingArchive;
    }
    const restored = this.add(u.before);
    if (unarchiving) {
      this.log(`撤销任务归档：${code(restored)}`);
      void this.syncSessionArchive(restored, false);
    }
    return { task: this.view(restored) };
  }
  accept(id) {
    if (this.need(id).status === "running") throw new UserError("任务正在执行，请先停止或等待结束", "conflict");
    return this.undoable(id, (t) => {
      const now = this.now();
      t.run ??= { workspaceId: t.workspaceId, branch: t.branch, path: t.path, local: true, startedAt: now, seenWorking: false, now: "", calls: [], feed: [], files: [] };
      t.run.endedAt ??= now;
      pushFeed(t.run, { at: now, kind: "done", text: t.run.chat || t.run.sessionId || t.run.terminalId ? "验收通过" : "手动标记完成" });
      Object.assign(t, { status: "done", reason: void 0, doneAt: now });
    });
  }
  reopen(id) {
    if (this.need(id).status === "running") throw new UserError("任务正在执行，请先停止", "conflict");
    return this.undoable(id, (t) => {
      Object.assign(t, { status: "todo", reason: void 0, doneAt: void 0, run: void 0 });
    });
  }
  /** 归档已完成任务，并在开启同步归档会话时联动处理对应会话 */
  archive(id) {
    if (this.need(id).status !== "done") throw new UserError("只有已完成的任务可以归档", "conflict");
    const res = this.undoable(id, (t2) => this.slim(t2));
    const t = this.store.tasks.get(id);
    if (t) {
      this.log(`手动归档任务：${code(t)}`);
      void this.syncSessionArchive(t, true);
    }
    return res;
  }
  /** 归档时精简记录，控制存储占用 */
  slim(t) {
    t.archivedAt = this.now();
    if (!t.run) return;
    t.run.term = void 0;
    t.run.messages = t.run.messages?.slice(-6).map((m) => ({ ...m, text: cut3(m.text, 800) }));
    t.run.baseline = void 0;
    t.run.feed = t.run.feed.slice(0, 12).map(({ names: _, ...f }) => f);
    t.run.files = t.run.files.slice(0, 50);
  }
  /** 恢复已归档任务到看板，并在开启同步归档会话时联动取消归档对应会话 */
  restore(id) {
    this.writable();
    const t = this.need(id);
    const days = this.store.settings.autoArchiveDays;
    t.archivedAt = void 0;
    if (days && t.doneAt && this.now() - t.doneAt > days * DAY) t.doneAt = this.now();
    this.log(`恢复归档任务：${code(t)}`);
    const view = this.view(this.touch(t));
    void this.syncSessionArchive(t, false);
    return { task: view };
  }
  /** 按同步归档会话开关联动归档或恢复任务关联会话，异常仅记录日志不阻断任务状态流转 */
  async syncSessionArchive(t, archived) {
    if (!this.store.settings.archiveChatWithTask) return;
    const r = t.run;
    if (!r) return;
    if (r.chat) {
      const fn = archived ? this.d.chat?.archive : this.d.chat?.unarchive;
      if (!fn && this.usesCodex(t)) return this.syncCodexArchive(t, archived);
      if (!fn) {
        this.log(`${archived ? "归档" : "恢复"}任务 ${code(t)} 时跳过同步${archived ? "归档" : "取消归档"}聊天会话：Orca 宿主暂未开放对应接口`);
        return;
      }
      try {
        await (r.envId ? fn(r.chat, r.envId) : fn(r.chat));
        this.log(`已随任务 ${code(t)} 同步${archived ? "归档" : "取消归档"}聊天会话：${r.chat}`);
      } catch (e) {
        this.log(`随任务 ${code(t)} 同步${archived ? "归档" : "取消归档"}聊天会话失败：${textOf(e)}`);
      }
      return;
    }
    if (archived) {
      if (!r.terminalId) return this.usesCodex(t) ? this.syncCodexArchive(t, true) : void 0;
      const tid = r.terminalId;
      this.open.delete(tid);
      r.terminalId = void 0;
      this.store.put(t);
      try {
        await this.closeTerminal(tid, r.envId);
        this.log(`已随任务 ${code(t)} 归档关闭对应终端会话：${tid}`);
      } catch (e) {
        this.log(`随任务 ${code(t)} 归档关闭终端失败：${textOf(e)}`);
      }
      if (this.usesCodex(t) && t.archivedAt && this.store.tasks.get(t.id) === t) await this.syncCodexArchive(t, true);
      return;
    }
    if (this.usesCodex(t)) {
      await this.syncCodexArchive(t, false);
      if (t.archivedAt || t.run !== r || this.store.tasks.get(t.id) !== t) return;
    }
    if (!r.sessionId || r.terminalId || r.envId || !RESUMABLE.has(t.agent)) return;
    try {
      const res = await this.call("agent.resume", { workspaceId: r.workspaceId, agent: t.agent, sessionId: r.sessionId });
      if (!t.archivedAt && t.run === r && res?.terminalId) {
        r.terminalId = res.terminalId;
        this.touch(t);
      }
      this.log(`已随任务 ${code(t)} 恢复重新打开会话：${r.sessionId}`);
    } catch (e) {
      this.log(`随任务 ${code(t)} 恢复重新打开会话失败：${textOf(e)}`);
    }
  }
  /** 判断归档任务时会话能否跟随，供界面如实提示，规则与 syncSessionArchive 保持一致 */
  followOf(t) {
    const r = t.run;
    if (!r) return void 0;
    const codex = this.usesCodex(t) && !!r.sessionId;
    if (r.chat) return this.d.chat?.archive || codex ? "archive" : "none";
    if (codex) return "archive";
    return r.terminalId || r.sessionId && !r.envId && RESUMABLE.has(t.agent) ? "close" : void 0;
  }
  /** 判断任务的会话是否由本机 Codex 保存，远程环境的会话无法在本机归档 */
  usesCodex(t) {
    return !!this.d.codex && t.agent === "codex" && !!t.run && !t.run.envId;
  }
  /** 记下要归档或取消归档的 Codex 会话并立即尝试一次，反向待办未执行时直接抵消 */
  async syncCodexArchive(t, archived) {
    const r = t.run;
    if (!r.sessionId) {
      this.log(`${archived ? "归档" : "恢复"}任务 ${code(t)} 时跳过同步 Codex 会话：没有记录到 Codex 会话编号`);
      return;
    }
    if (r.archiving && r.archiving.to !== archived && this.codexRetryAt.get(t.id) !== Infinity) {
      r.archiving = void 0;
      this.codexRetryAt.delete(t.id);
      this.store.put(t);
      this.d.post("task", this.view(t));
      this.log(`已抵消任务 ${code(t)} 尚未执行的 Codex 会话${archived ? "取消归档" : "归档"}待办`);
      return;
    }
    r.archiving = { to: archived, since: this.now() };
    this.store.put(t);
    this.d.post("task", this.view(t));
    await this.queueCodexArchive(t.id, true);
  }
  /** 等待当前首次 Codex 会话归档同步尝试完成或到达短超时，返回任务最新摘要视图 */
  async waitArchiveSync(id, timeoutMs = ARCHIVE_SYNC_WAIT) {
    await Promise.race([
      this.codexJobs.catch(() => {
      }),
      new Promise((resolve) => {
        const timer = setTimeout(resolve, Math.max(10, timeoutMs * this.pace));
        timer.unref?.();
      })
    ]);
    return this.view(this.need(id));
  }
  /** 将任务的 Codex 会话归档待办排入队列，first 表示首次尝试，失败时记录原因 */
  queueCodexArchive(id, first = false) {
    this.codexRetryAt.set(id, Infinity);
    this.codexJobs = this.codexJobs.then(() => this.applyCodexArchive(id, first)).catch((e) => this.log("同步 Codex 会话归档异常：" + textOf(e)));
    return this.codexJobs;
  }
  /** 执行任务当前的 Codex 会话归档待办，失败时保留待办等待重试，完成或放弃后清除并推送最新状态 */
  async applyCodexArchive(id, first) {
    const t = this.store.tasks.get(id);
    const r = t?.run;
    const want = r?.archiving;
    if (!t || !r?.sessionId || !want) return void this.codexRetryAt.delete(id);
    const what = `任务 ${code(t)} 的 Codex 会话 ${r.sessionId}`;
    const verb = want.to ? "归档" : "取消归档";
    let note;
    if (!this.store.settings.archiveChatWithTask) note = `「同步归档会话」已关闭，不再${verb}${what}`;
    else if (want.to && [...this.store.tasks.values()].some((o) => o.id !== id && !o.archivedAt && o.run?.sessionId === r.sessionId))
      note = `${what}仍被其他未归档任务使用，暂不归档`;
    else
      try {
        const result = await this.d.codex.setArchived(r.sessionId, want.to);
        note = result === "missing" ? `本机没有找到${what}，跳过${verb}` : result === "already" ? `${what}已经是${want.to ? "归档" : "未归档"}状态` : `已同步${verb}${what}`;
      } catch (e) {
        const waited = this.now() - want.since;
        if (!(e instanceof NoCodex) && waited < ARCHIVE_GIVE_UP) {
          if (first) this.log(`${what}暂时无法${verb}，可能仍在 Orca 中打开，稍后自动重试：${textOf(e)}`);
          this.codexRetryAt.set(id, this.now() + (waited < 36e5 ? ARCHIVE_RETRY : ARCHIVE_RETRY_SLOW));
          return;
        }
        note = `${verb}${what}失败：${textOf(e)}`;
      }
    this.log(note);
    const cur = this.store.tasks.get(id);
    if (cur?.run?.archiving !== want) return;
    cur.run.archiving = void 0;
    this.codexRetryAt.delete(id);
    this.store.put(cur);
    this.d.post("task", this.view(cur));
  }
  /** 重试到期的 Codex 会话归档待办，force 为真时忽略冷却时间立即抢占重试 */
  retryCodexArchive(force = false) {
    if (!this.d.codex || this.store.readOnly) return;
    const now = this.now();
    for (const t of this.store.tasks.values()) {
      if (!t.run?.archiving) continue;
      const retryAt = this.codexRetryAt.get(t.id) ?? 0;
      if (retryAt === Infinity) continue;
      if (force || retryAt <= now) void this.queueCodexArchive(t.id);
    }
  }
  /** 提取单个任务关联的本地与远程会话引用列表 */
  sessionRefsOf(t) {
    const r = t.run;
    if (!r) return [];
    const scope = r.envId || "local";
    const taskCode = code(t);
    const refs = [];
    if (r.chat) refs.push({ kind: "chat", id: r.chat, envId: r.envId, key: `chat:${scope}:${r.chat}`, taskCode });
    if (r.terminalId) refs.push({ kind: "terminal", id: r.terminalId, envId: r.envId, key: `term:${scope}:${r.terminalId}`, taskCode });
    return refs;
  }
  /** 清理单个被删任务关联的挂起定时器与临时运行态缓存 */
  clearTaskState(id) {
    clearTimeout(this.posting.get(id));
    this.posting.delete(id);
    clearTimeout(this.filing.get(id));
    this.filing.delete(id);
    clearTimeout(this.reading.get(id));
    this.reading.delete(id);
    this.missing.delete(id);
    this.grace.delete(id);
    this.codexRetryAt.delete(id);
    this.worked.delete(id);
    this.readAt.delete(id);
    for (const [token, entry] of this.undos) {
      if (entry.before.id === id) this.undos.delete(token);
    }
  }
  /** 同步清理单条独占关联会话（支持本地与远程聊天会话及终端会话） */
  async cleanupSessionRef(ref2) {
    const remote = !!ref2.envId;
    if (ref2.kind === "chat") {
      const del = this.d.chat?.delete;
      if (!del) {
        const message = "Orca 宿主暂未开放聊天会话删除接口，请在 Orca 侧栏手动删除";
        this.log(`删除任务 ${ref2.taskCode} 关联${remote ? "远程" : "本地"}聊天会话 ${ref2.id} 跳过：${message}`);
        return { deleted: false, failure: { sessionId: ref2.id, taskCode: ref2.taskCode, remote, message } };
      }
      try {
        await (ref2.envId ? del(ref2.id, ref2.envId) : del(ref2.id));
        this.log(`已随任务 ${ref2.taskCode} 同步删除${remote ? "远程" : "本地"}聊天会话：${ref2.id}`);
        return { deleted: true };
      } catch (e) {
        const msg = textOf(e);
        if (/not[_\s-]*found|no such|does not exist/i.test(msg)) {
          this.log(`任务 ${ref2.taskCode} 关联聊天会话 ${ref2.id} 已不存在，按已清理处理`);
          return { deleted: true };
        }
        this.log(`随任务 ${ref2.taskCode} 删除${remote ? "远程" : "本地"}聊天会话 ${ref2.id} 失败：${msg}`);
        return { deleted: false, failure: { sessionId: ref2.id, taskCode: ref2.taskCode, remote, message: msg } };
      }
    }
    this.open.delete(ref2.id);
    try {
      await this.closeTerminal(ref2.id, ref2.envId);
      this.log(`已随任务 ${ref2.taskCode} 同步关闭${remote ? "远程" : "本地"}终端会话：${ref2.id}`);
      return { deleted: true };
    } catch (e) {
      const msg = textOf(e);
      if (/no live terminal|no terminal|not[_\s-]*found/i.test(msg)) {
        this.log(`任务 ${ref2.taskCode} 关联终端 ${ref2.id} 已关闭，按已清理处理`);
        return { deleted: true };
      }
      this.log(`随任务 ${ref2.taskCode} 关闭${remote ? "远程" : "本地"}终端会话 ${ref2.id} 失败：${msg}`);
      return { deleted: false, failure: { sessionId: ref2.id, taskCode: ref2.taskCode, remote, message: msg } };
    }
  }
  /** 永久删除单个任务并按独占/共享规则同步清理关联会话，支持任意状态 */
  async delete(id) {
    this.writable();
    this.need(id);
    return this.deleteMany([id]);
  }
  /** 批量永久删除多个任务，支持所有状态并按独占/共享规则清理关联会话 */
  async deleteMany(ids) {
    this.writable();
    const uniqueIds = [...new Set((ids ?? []).map((x) => String(x ?? "").trim()).filter(Boolean))];
    if (!uniqueIds.length) throw new UserError("请选择要删除的任务", "invalid_params");
    const targets = [];
    const skipped = [];
    for (const id of uniqueIds) {
      const t = this.store.tasks.get(id);
      if (!t) continue;
      targets.push(t);
    }
    if (!targets.length) {
      throw new UserError("任务已经不存在", "invalid_params");
    }
    const deletingSet = new Set(targets.map((t) => t.id));
    const remainingKeys = /* @__PURE__ */ new Set();
    for (const task of this.store.tasks.values()) {
      if (deletingSet.has(task.id)) continue;
      for (const ref2 of this.sessionRefsOf(task)) remainingKeys.add(ref2.key);
    }
    const exclusiveRefs = /* @__PURE__ */ new Map();
    const retainedKeys = /* @__PURE__ */ new Set();
    for (const t of targets) {
      for (const ref2 of this.sessionRefsOf(t)) {
        if (remainingKeys.has(ref2.key)) {
          if (!retainedKeys.has(ref2.key)) {
            retainedKeys.add(ref2.key);
            this.log(`保留共享会话 ${ref2.id}（仍被其他任务关联），仅解除任务 ${ref2.taskCode} 的关联`);
          }
        } else if (!exclusiveRefs.has(ref2.key)) {
          exclusiveRefs.set(ref2.key, { kind: ref2.kind, id: ref2.id, envId: ref2.envId, taskCode: ref2.taskCode });
        }
      }
    }
    this.log(`开始删除 ${targets.length} 个任务：${targets.map((t) => code(t)).join("、")}（独占会话 ${exclusiveRefs.size} 个，共享保留 ${retainedKeys.size} 个）`);
    const allImages = [];
    const deletedIds = [];
    for (const t of targets) {
      this.clearTaskState(t.id);
      this.store.remove(t.id);
      allImages.push(...this.imagesOf(t));
      deletedIds.push(t.id);
      this.d.post("removed", { id: t.id });
    }
    if (allImages.length) void this.cleanImages(allImages);
    void this.updateBar();
    let deletedSessions = 0;
    const sessionFailures = [];
    for (const ref2 of exclusiveRefs.values()) {
      const outcome = await this.cleanupSessionRef(ref2);
      if (outcome.deleted) deletedSessions++;
      else if (outcome.failure) sessionFailures.push(outcome.failure);
    }
    this.log(`删除任务完成：已删任务 ${deletedIds.length} 个，跳过 ${skipped.length} 个，已清理会话 ${deletedSessions} 个，保留共享会话 ${retainedKeys.size} 个，会话清理异常 ${sessionFailures.length} 个`);
    return {
      deletedIds,
      skipped,
      deletedSessions,
      retainedSessions: retainedKeys.size,
      sessionFailures
    };
  }
  imagesOf(t) {
    return [...t.images ?? [], ...(t.accept ?? []).flatMap((a) => a?.images ?? [])];
  }
  /** 清理没有任务使用的图片。复制出来的任务、可撤销的旧内容和未提交的表单也算在用 */
  async cleanImages(only) {
    if (this.store.readOnly || only?.length === 0) return;
    const used = new Set([...this.store.tasks.values(), ...[...this.undos.values()].map((u) => u.before)].flatMap((t) => this.imagesOf(t)));
    const draft = this.ui?.modal?.init;
    if (draft) for (const id of this.imagesOf({ images: draft.images, accept: [...draft.accept ?? [], ...draft.line ? [draft.line] : []] })) used.add(id);
    await this.images.clean(used, only).catch((e) => this.log("清理图片失败：" + textOf(e)));
  }
  /** 保存看板设置，支持兼容单传自动归档天数或按字段增量更新归档与新建任务默认配置 */
  saveSettings(input) {
    this.writable();
    const patch = typeof input === "number" ? { autoArchiveDays: input } : input ?? {};
    const days = patch.autoArchiveDays ?? this.store.settings.autoArchiveDays;
    if (![0, 3, 7, 30].includes(days)) throw new UserError("不支持的天数", "invalid_params");
    const archiveChatWithTask = typeof patch.archiveChatWithTask === "boolean" ? patch.archiveChatWithTask : this.store.settings.archiveChatWithTask;
    const hasTaskDefaults = Object.hasOwn(patch, "taskDefaults");
    const taskDefaults = hasTaskDefaults ? patch.taskDefaults === null ? void 0 : normalizeTaskDefaults(patch.taskDefaults) : this.store.settings.taskDefaults;
    this.store.settings = {
      autoArchiveDays: days,
      archiveChatWithTask,
      ...taskDefaults ? { taskDefaults } : {}
    };
    this.store.saveMeta();
    this.log(
      `更新看板设置：autoArchiveDays=${days}，archiveChatWithTask=${archiveChatWithTask}，taskDefaults=${JSON.stringify(taskDefaults ?? null)}`
    );
    this.sweep();
    this.d.post("meta", this.meta());
    return this.store.settings;
  }
  /** 自动归档已到期的已完成任务，并按配置同步归档会话 */
  sweep() {
    const days = this.store.settings.autoArchiveDays;
    if (!days || this.store.readOnly) return;
    for (const t of this.store.tasks.values()) {
      if (t.status !== "done" || t.archivedAt || !t.doneAt || this.now() - t.doneAt <= days * DAY) continue;
      this.slim(t);
      this.touch(t);
      this.log(`到期自动归档任务：${code(t)}`);
      void this.syncSessionArchive(t, true);
    }
  }
  /* ---------- 会话信号 ---------- */
  tracked() {
    return [...this.store.tasks.values()].filter((t) => t.run && !t.archivedAt && (t.status === "running" || t.status === "pending"));
  }
  match(e) {
    const list = this.tracked();
    const t = list.find((x) => x.run.chat && e.paneKey?.includes(x.run.chat)) ?? list.find((x) => e.sessionId && x.run.sessionId === e.sessionId) ?? list.find((x) => e.terminalId && x.run.terminalId === e.terminalId) ?? list.find((x) => e.workspaceListId && !x.run.terminalId && !x.run.chat && x.run.confirmBy && x.run.workspaceId === e.workspaceListId && x.run.workspaceId !== x.workspaceId);
    if (!t) return e.state === "working" ? this.resumed(e) : void 0;
    const r = t.run;
    if (e.terminalId) r.terminalId = e.terminalId;
    if (e.sessionId && r.sessionId !== e.sessionId) {
      r.sessionId = e.sessionId;
      this.touch(t, true);
    }
    return t;
  }
  /** 验收以后又在原来的会话里继续：任务重新开始。终端可能已经挪作他用，所以只看聊天会话 */
  resumed(e) {
    return [...this.store.tasks.values()].find((x) => x.status === "done" && !x.archivedAt && x.run?.chat && e.paneKey?.includes(x.run.chat));
  }
  /** 启动请求返回前就可能收到信号，先暂存再补放 */
  park(apply) {
    const at = this.now();
    this.orphans = this.orphans.filter((o) => at - o.at < ORPHAN_FOR).slice(-100);
    this.orphans.push({ at, apply });
  }
  replay() {
    const at = this.now();
    const list = this.orphans.filter((o) => at - o.at < ORPHAN_FOR);
    this.orphans = list.filter((o) => !o.apply());
  }
  onStatus(e) {
    if (e.sessionId) this.waiters.get(e.sessionId)?.();
    const apply = () => {
      const t = this.match(e);
      if (t) this.apply(t, e.state, e.mainAgent?.outcome);
      return !!t;
    };
    if (!apply()) this.park(apply);
  }
  apply(t, state, outcome) {
    const r = t.run;
    this.missing.delete(t.id);
    if (state === "working") {
      if (r.halt && this.now() < r.halt) return;
      if (r.chat) this.queueChat(t);
      return this.onWorking(t, r);
    }
    if (state !== "done") return this.onWaiting(t, r);
    r.halt = void 0;
    if (r.terminalId) this.open.delete(r.terminalId);
    if (!r.seenWorking) {
      if (r.chat && t.status === "running") return void this.finish(t);
      if (t.status === "pending" && t.reason === "start") {
        Object.assign(t, { status: "running", reason: void 0 });
        Object.assign(r, { ask: void 0, endedAt: void 0, confirmBy: this.now() + START_WAIT, now: "Agent 已就绪，正在读取任务" });
        this.touch(t);
      } else if (t.status === "running" && r.now.startsWith("正在启动")) {
        r.now = "Agent 已就绪，正在读取任务";
        this.touch(t, true);
      }
      return;
    }
    if (t.status === "pending" && !r.interactive && t.reason !== "permission") {
      if (r.chat) this.queueChat(t);
      return;
    }
    void this.finish(t, outcome === "failure" ? "failed" : outcome === "interruption" || outcome === "cancellation" ? "stopped" : void 0);
  }
  onWorking(t, r) {
    const waited = !!r.confirmBy;
    this.worked.set(t.id, this.now());
    r.confirmBy = void 0;
    r.seenWorking = true;
    if (t.status === "pending" || t.status === "done") {
      const at = r.chat ? "会话" : "终端";
      const how = { permission: `你在${at}里处理了请求`, start: "Agent 已启动" };
      pushFeed(r, {
        at: this.now(),
        kind: t.reason === "start" ? "start" : "reply",
        text: r.interactive ? `你在${at}里回答了问题` : how[t.reason] ?? `你在${at}里继续了工作`
      });
      Object.assign(r, { endedAt: void 0, ask: void 0, interactive: void 0, now: "正在思考" });
      Object.assign(t, { status: "running", reason: void 0, doneAt: void 0 });
      this.touch(t);
    } else if (waited) {
      if (/^(正在启动|正在处理|Agent 已就绪)/.test(r.now)) r.now = "正在思考";
      this.touch(t, true);
    }
  }
  /** waiting 与 blocked 都表示需要人处理，出现哪一个取决于 Agent */
  onWaiting(t, r) {
    const calls = r.terminalId && this.open.get(r.terminalId) || [];
    const call = calls.findLast((c) => kindOf(c.tool) === "ask") ?? calls.at(-1);
    if (t.status === "pending" && t.reason !== "start" && !call) return;
    r.confirmBy = void 0;
    r.seenWorking = true;
    const asking = !!call && kindOf(call.tool) === "ask";
    const text = asking ? questionText(call.tool, call.input) : r.chat ? `${agentName(t.agent)} 在等你确认一项请求，请到会话里处理。` : permissionText(call?.tool, call?.input, r.path);
    if (t.status === "pending" && r.ask === text) return;
    r.interactive = asking || void 0;
    this.pend(t, asking ? "question" : "permission", text, {
      kind: "ask",
      text: asking ? "提出问题" : "请求授权",
      detail: call && !asking ? describe(call.tool, call.input, r.path).target || void 0 : void 0
    });
    void this.tail(t.id).then(() => this.touch(t, true), () => {
    });
  }
  pend(t, reason, ask, feed) {
    const r = t.run;
    const now = this.now();
    if (reason !== "question") r.interactive = void 0;
    Object.assign(r, { ask, endedAt: now, confirmBy: void 0 });
    pushFeed(r, { at: now, ...feed });
    Object.assign(t, { status: "pending", reason });
    this.touch(t);
  }
  /** 一轮结束：读取最后的回复，决定是等确认还是等验收 */
  async finish(t, forced) {
    const r = t.run;
    const at = this.now();
    this.grace.set(t.id, at + 5e3);
    await this.sleep(800);
    let msg = "";
    let error = "";
    if (r.chat) {
      const m = await this.readChat(t, true);
      ({ said: msg, error } = turnOf(m.messages ?? []));
      if (!r.seenWorking && !error) return;
    } else if (r.terminalId)
      try {
        const { lines } = await this.call("terminal.read", { terminalId: r.terminalId, maxLines: 400 });
        r.term = cleanScreen(lines) || r.term;
        msg = lastMessage(lines);
        error = errorLine(lines);
      } catch {
      }
    const waiting = t.status === "pending" && (r.interactive || t.reason === "permission");
    if (t.run !== r || t.status !== "running" && !waiting || (this.worked.get(t.id) ?? 0) > at) return;
    const mark = splitMark(msg);
    msg = mark.text;
    r.result = msg || r.result;
    r.interactive = void 0;
    if (error) {
      const how = badModel(error) || /selected model/i.test(error) ? `${t.model ?? "默认模型"} 不可用，请编辑任务换一个模型，再重新执行。` : "";
      this.pend(t, "failed", [how, error].filter(Boolean).join("\n"), { kind: "fail", text: "执行失败" });
    } else if (forced === "failed") this.pend(t, "failed", msg || `Agent 报告执行失败，请查看${r.chat ? "会话" : "终端输出"}。`, { kind: "fail", text: "执行失败" });
    else if (forced === "stopped") this.pend(t, "stopped", "执行被中断，会话仍然保留，可以继续。", { kind: "stop", text: "执行被中断" });
    else if (!mark.done && asksQuestion(msg)) this.pend(t, "question", msg, { kind: "ask", text: "等你确认" });
    else if (!mark.done && msg && r.marks && !r.reported) this.pend(t, "paused", msg, { kind: "ask", text: "Agent 停下了，没有报告任务完成" });
    else this.pend(t, "review", msg || "本轮执行已结束，请检查结果。", { kind: "done", text: "本轮执行结束" });
    if (mark.done && !error && !forced) r.reported = true;
    void this.collectFiles(t);
  }
  /* ---------- 聊天内容 ---------- */
  /** 执行期间的状态事件很密，间隔读取即可 */
  queueChat(t) {
    if (this.reading.has(t.id)) return;
    this.reading.set(
      t.id,
      setTimeout(() => {
        this.reading.delete(t.id);
        void this.readChat(t);
      }, 2500 * this.pace)
    );
  }
  async readChat(t, done = false) {
    const r = t.run;
    this.readAt.set(t.id, this.now());
    const entries = await (r.envId ? this.d.chat.read(r.chat, r.envId) : this.d.chat.read(r.chat)).catch(() => void 0);
    if (!entries || t.run !== r) return r;
    const before = JSON.stringify([r.messages, r.now]);
    const now = r.now;
    const n = chatActivity(r, entries, this.now());
    if (done || t.status !== "running") r.now = now;
    r.messages = toMessages(entries);
    if (n) this.queueFiles(t);
    if (JSON.stringify([r.messages, r.now]) !== before) this.touch(t, true);
    return r;
  }
  /** 远程 5 秒轮询下，若 Agent 在两次轮询间隙完成并回到 done，通过读取会话校验本轮确有新产出以打破快完成死锁 */
  async confirmRemoteFastDone(t, r) {
    const beforeTools = r.calls.reduce((sum, [, c]) => sum + c, 0);
    await this.readChat(t, true);
    if (t.run !== r || t.status !== "running") return false;
    const msgs = r.messages ?? [];
    const { said, error } = turnOf(msgs);
    const afterTools = r.calls.reduce((sum, [, c]) => sum + c, 0);
    const freshTools = afterTools - beforeTools;
    const replied = (r.turnBase ?? 0) > 0 || r.feed[0]?.kind === "reply";
    if (replied) {
      const users = msgs.filter((m) => m.role === "user").length;
      return users > (r.turnBase ?? 0) && !!(said || error);
    }
    return !!(said || error || freshTools > 0);
  }
  onTool(phase, e) {
    const id = e.terminalId;
    if (!id) return;
    const apply = () => {
      const t = this.tracked().find((x) => x.run.terminalId === id);
      if (!t) return false;
      const r = t.run;
      const list = this.open.get(id) ?? [];
      const kind = kindOf(e.tool);
      if (phase === "before") {
        this.worked.set(t.id, this.now());
        this.open.set(id, [...list, e].slice(-20));
        addActivity(r, describe(e.tool, e.input, r.path), this.now());
        this.touch(t, true);
        return true;
      }
      const i = list.findIndex((c) => e.callId && c.callId ? c.callId === e.callId : c.tool === e.tool);
      if (i >= 0) this.open.set(id, list.toSpliced(i, 1));
      if (kind === "edit") {
        const set = this.edits.get(r) ?? /* @__PURE__ */ new Set();
        for (const f of editedFiles(e.tool, e.input, r.path)) set.add(f);
        this.edits.set(r, set);
      }
      if (kind === "edit" || kind === "run") this.queueFiles(t);
      return true;
    };
    if (!apply()) this.park(apply);
  }
  /* ---------- 文件变更 ---------- */
  queueFiles(t) {
    if (this.filing.has(t.id)) return;
    const timer = setTimeout(() => {
      this.filing.delete(t.id);
      void this.collectFiles(t);
    }, 4e3 * this.pace);
    this.filing.set(t.id, timer);
  }
  async collectFiles(t) {
    const r = t.run;
    if (!r?.local) return;
    const all = await this.git.changes(r.path, r.base);
    const files = all ? this.git.sinceBaseline(all, r.baseline) : [...this.edits.get(r) ?? []].map((path12) => ({ path: path12, add: -1, del: -1 }));
    if (t.run !== r || t.archivedAt || JSON.stringify(files) === JSON.stringify(r.files)) return;
    r.files = files;
    this.touch(t, true);
  }
  /* ---------- 对账 ---------- */
  /** 每 5 秒一次。崩溃和关闭终端没有事件，只能主动核对 */
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.checkStart();
      await this.reconcile();
      for (const t of this.tracked())
        if (t.run.chat && t.status === "running" && this.now() - (this.readAt.get(t.id) ?? 0) > 1e4) await this.readChat(t);
      this.store.retry();
      this.retryCodexArchive();
    } catch (e) {
      this.log("对账失败：" + textOf(e));
    } finally {
      this.ticking = false;
    }
  }
  async checkStart() {
    for (const t of this.tracked()) {
      const r = t.run;
      if (t.status !== "running" || !r.confirmBy) continue;
      const late = this.now() >= r.confirmBy;
      if (!late && (this.busy.has(t.id) || this.now() - r.startedAt < 3e3 || !r.now.startsWith("正在启动"))) continue;
      await this.tail(t.id);
      if (!r.confirmBy || t.status !== "running") continue;
      if (r.chat && turnOf(r.messages ?? []).error) {
        void this.finish(t);
        continue;
      }
      if (commandMissing(r.term ?? "")) {
        this.pend(t, "failed", `这台电脑上没有 ${agentName(t.agent)} 的命令。请先安装并登录，再重新执行。`, { kind: "fail", text: "没有找到命令" });
        continue;
      }
      if (!late) continue;
      const replied = r.feed[0]?.kind === "reply";
      const text = `${replied ? "回复发出后" : "启动后"}没有收到 ${agentName(t.agent)} 的响应。可能还没有安装或登录，也可能需要在${r.chat ? "会话" : "终端"}里确认目录授权。`;
      this.pend(t, "start", text, { kind: "fail", text: "没有收到响应" });
    }
  }
  async reconcile() {
    const settled = ["stopped", "lost", "failed", "start"];
    const localGroups = /* @__PURE__ */ new Map();
    const remoteGroups = /* @__PURE__ */ new Map();
    for (const t of this.tracked()) {
      if (this.busy.has(t.id) || t.status === "pending" && (!t.run.terminalId && !t.run.chat || settled.includes(t.reason))) continue;
      const r = t.run;
      if (r.envId) {
        remoteGroups.set(r.envId, [...remoteGroups.get(r.envId) ?? [], t]);
      } else {
        localGroups.set(r.workspaceId, [...localGroups.get(r.workspaceId) ?? [], t]);
      }
    }
    for (const t of this.store.tasks.values()) {
      if (t.status !== "done" || t.archivedAt || !t.run?.chat || !t.run.envId || this.busy.has(t.id)) continue;
      remoteGroups.set(t.run.envId, [...remoteGroups.get(t.run.envId) ?? [], t]);
    }
    for (const [workspaceId, list] of localGroups) {
      let agents = [];
      try {
        agents = (await this.call("agents.list", { workspaceId })).agents;
      } catch (e) {
        if (["rate_limited", "unavailable", "timeout"].includes(e.code ?? "")) continue;
      }
      for (const t of list) {
        if (this.busy.has(t.id)) continue;
        const r = t.run;
        const a = agents.find((x) => r.chat && (x.orcaSessionId === r.chat || x.paneKey?.includes(r.chat))) ?? agents.find((x) => r.sessionId && x.sessionId === r.sessionId) ?? agents.find((x) => r.terminalId && x.terminalId === r.terminalId);
        if (a) this.sync(t, r, a);
        else await this.gone(t, r, workspaceId);
      }
    }
    for (const [envId, list] of remoteGroups) {
      if (!this.d.chat?.listAgents) continue;
      let agents;
      try {
        agents = await this.d.chat.listAgents(envId);
      } catch {
        continue;
      }
      for (const t of list) {
        if (this.busy.has(t.id)) continue;
        const r = t.run;
        const a = agents.find((x) => r.chat && (x.orcaSessionId === r.chat || x.paneKey?.includes(r.chat)) || r.sessionId && x.sessionId === r.sessionId);
        if (t.status === "done") {
          if (a?.state === "working") this.apply(t, "working");
          continue;
        }
        if (a) {
          if (t.status === "running" && a.state === "done" && !r.seenWorking) {
            this.missing.delete(t.id);
            if (await this.confirmRemoteFastDone(t, r)) {
              r.seenWorking = true;
              r.confirmBy = void 0;
              void this.finish(t);
            }
          } else {
            this.sync(t, r, a);
          }
        } else {
          await this.goneRemote(t, r);
        }
      }
    }
  }
  /** 远程会话暂未出现在 agent list 时，通过 showAgent / read 二次核实，不触碰本机 terminal.list */
  async goneRemote(t, r) {
    if (r.confirmBy && t.status === "running") return;
    const old = r.startedAt < this.bootAt;
    if (old && this.now() - this.bootAt < BOOT_WAIT) return;
    const n = (this.missing.get(t.id) ?? 0) + 1;
    this.missing.set(t.id, n);
    if (n < 2) return;
    this.missing.delete(t.id);
    if (r.chat && r.envId) {
      const shown = await this.d.chat?.showAgent?.(r.chat, r.envId).catch(() => null);
      if (shown) {
        this.sync(t, r, shown);
        return;
      }
      const readable = await this.d.chat?.read(r.chat, r.envId).then((e) => e.length > 0, () => false);
      if (readable) {
        if (t.status === "pending" && !r.interactive && t.reason !== "permission") return;
        if (t.status === "running" && (r.seenWorking || await this.confirmRemoteFastDone(t, r))) {
          r.seenWorking = true;
          r.confirmBy = void 0;
          void this.finish(t);
          return;
        }
      }
    }
    if (t.status === "pending" && !r.interactive && t.reason !== "permission") return;
    if (old) this.pend(t, "lost", "Orca 重启后没有找到原来的远程会话，已经写入的改动还在。可以继续会话，或者重新执行。", { kind: "stop", text: "会话已断开" });
    else this.pend(t, "stopped", "远程会话已经关闭，执行随之中断。已经写入的改动还在。", { kind: "stop", text: "会话已关闭" });
  }
  /** 会话还在：补上漏掉的状态变化 */
  sync(t, r, a) {
    this.missing.delete(t.id);
    if (a.terminalId) r.terminalId = a.terminalId;
    if (a.sessionId) r.sessionId = a.sessionId;
    if ((this.grace.get(t.id) ?? 0) > this.now()) return;
    const off = t.status === "running" ? a.state === "working" ? !!r.confirmBy : a.state !== "done" || r.seenWorking : a.state === "working";
    if (off) this.apply(t, a.state);
  }
  async gone(t, r, workspaceId) {
    if (r.confirmBy && t.status === "running") return;
    const old = r.startedAt < this.bootAt;
    if (old && this.now() - this.bootAt < BOOT_WAIT) return;
    const n = (this.missing.get(t.id) ?? 0) + 1;
    this.missing.set(t.id, n);
    if (n < 2) return;
    this.missing.delete(t.id);
    if (r.chat && this.d.chat) {
      const shown = await this.d.chat.showAgent?.(r.chat).catch(() => null);
      if (shown) {
        this.sync(t, r, shown);
        return;
      }
      const entries = await this.d.chat.read(r.chat).catch(() => void 0);
      if (entries && entries.length > 0) {
        if (t.status === "pending" && !r.interactive && t.reason !== "permission") return;
        const before = r.calls.reduce((sum, [, c]) => sum + c, 0);
        await this.readChat(t);
        const after = r.calls.reduce((sum, [, c]) => sum + c, 0);
        const tail = entries.at(-1);
        if (after > before || tail?.kind === "tool") return;
        if (t.status === "running" && r.seenWorking) {
          void this.finish(t);
          return;
        }
      }
    }
    const terminals = await this.call("terminal.list", { workspaceId }).then((x) => x.terminals, () => []);
    const exists2 = !!r.terminalId && terminals.some((x) => x.id === r.terminalId);
    if (t.status === "pending" && !r.interactive && t.reason !== "permission") {
      if (exists2 || r.chat) return;
      r.terminalId = void 0;
      this.touch(t, true);
      return;
    }
    if (exists2) {
      await this.tail(t.id);
      this.pend(t, "failed", `${agentName(t.agent)} 已经退出，任务没有正常结束。请查看终端输出。`, { kind: "fail", text: "Agent 意外退出" });
    } else {
      r.terminalId = void 0;
      if (old) this.pend(t, "lost", "Orca 重启后没有找到原来的会话，已经写入的改动还在。可以继续会话，或者重新执行。", { kind: "stop", text: "会话已断开" });
      else {
        const what = r.chat ? "会话" : "终端";
        this.pend(t, "stopped", `${what}已经关闭，执行随之中断。已经写入的改动还在。`, { kind: "stop", text: `${what}已关闭` });
      }
    }
    void this.collectFiles(t);
  }
};

// src/worker/bridge.ts
var MAX_BODY = 1024 * 1024;
var STATUS_LABEL = { todo: "未开始", running: "进行中", pending: "待处理", done: "已完成" };
var PRIORITIES2 = /* @__PURE__ */ new Set(["urgent", "high", "normal", "low"]);
function defaultBridgeDir() {
  return process.env.ORCA_TASKS_BRIDGE_DIR || path8.join(os6.homedir(), ".orca-tasks");
}
function normalizeMatchPath(raw) {
  const cleaned = raw.replace(/[\\/]+/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" || /^[a-z]:/i.test(cleaned) ? cleaned.toLowerCase() : cleaned;
}
function formatTaskSummary(task) {
  return {
    code: code(task),
    title: task.title,
    project: task.projectName,
    status: STATUS_LABEL[task.status],
    priority: task.priority,
    due: task.due,
    waiting_for: task.status === "pending" ? task.run?.ask?.slice(0, 300) : void 0
  };
}
function resolveWorkspace(service2, projectParam, preferWorkspaceId) {
  const want = projectParam.trim();
  const isCurrentPlaceholder = !want || want === "当前会话项目" || want.toLowerCase() === "current";
  if (isCurrentPlaceholder) {
    const preferred = preferWorkspaceId ? service2.workspaces.find((w) => w.id === preferWorkspaceId) : void 0;
    const fallback = preferred ?? service2.workspaces[0];
    if (fallback) return fallback;
    throw new UserError("还没有可用项目，请先在 Orca 中添加项目后再建单", "invalid_params");
  }
  const normalizedWant = normalizeMatchPath(want);
  const byPath = service2.workspaces.filter((w) => w.path && (normalizedWant + "/").startsWith(normalizeMatchPath(w.path) + "/")).sort((a, b) => b.path.length - a.path.length)[0];
  if (byPath) return byPath;
  const named = findProjects(service2.projects, want);
  const exact = named.filter((p) => p.name.toLowerCase() === want.toLowerCase());
  const pickedProject = exact.length === 1 ? exact[0] : named.length === 1 ? named[0] : void 0;
  if (pickedProject) {
    const ws = service2.workspaces.find((w) => w.projectId === pickedProject.id);
    if (ws) return ws;
  }
  const choices = (named.length ? named : service2.projects).slice(0, 30).map((p) => p.name).join("、");
  throw new UserError(`请指定项目。可选：${choices || "还没有项目，请先在 Orca 里添加"}`, "invalid_params");
}
async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY) throw new UserError("请求体过大", "too_large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UserError("请求体不是有效的 JSON", "invalid_params");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UserError("请求体必须是 JSON 对象", "invalid_params");
  }
  return parsed;
}
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body) });
  res.end(body);
}
var Bridge = class {
  deps;
  dir;
  file;
  token;
  server;
  port = 0;
  constructor(deps) {
    this.deps = deps;
    this.dir = deps.dir ?? defaultBridgeDir();
    this.file = path8.join(this.dir, "bridge.json");
    this.token = randomBytes(24).toString("hex");
  }
  /** 启动本机环回监听并原子写入桥接信息文件 */
  async start() {
    if (this.server) return { port: this.port, token: this.token, pid: process.pid, version: this.deps.version ?? "1.0.0" };
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      server.close();
      throw new Error("无法获取本机桥接监听端口");
    }
    this.server = server;
    this.port = addr.port;
    const info = {
      port: this.port,
      token: this.token,
      pid: process.pid,
      version: this.deps.version ?? "1.0.0"
    };
    await mkdir3(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile3(tmp, JSON.stringify(info, null, 2) + "\n", { encoding: "utf8", mode: 384 });
    await rename(tmp, this.file);
    this.deps.log?.(`本机建单桥接已启动：127.0.0.1:${this.port}`);
    return info;
  }
  /** 停止桥接服务并清理属于当前进程的桥接描述文件 */
  async close() {
    const server = this.server;
    this.server = void 0;
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    try {
      const text = await readFile5(this.file, "utf8");
      const data = JSON.parse(text);
      if (data.token === this.token && data.pid === process.pid) {
        await rm2(this.file, { force: true });
      }
    } catch {
    }
    this.deps.log?.("本机建单桥接已停止");
  }
  /** 校验请求来源与鉴权令牌并分发至具体工具方法 */
  async handleRequest(req, res) {
    if (req.method !== "POST" || req.url !== "/rpc") {
      sendJson(res, 404, { error: { code: "not_found", message: "未找到接口" } });
      return;
    }
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${this.token}`) {
      this.deps.log?.("本机建单桥接拒绝了未授权请求");
      sendJson(res, 401, { error: { code: "unauthorized", message: "未授权的桥接请求" } });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const method = typeof body.method === "string" ? body.method : "";
      const params = body.params && typeof body.params === "object" ? body.params : {};
      const result = await this.dispatch(method, params);
      sendJson(res, 200, { result });
    } catch (error) {
      const codeName = error instanceof UserError ? error.code : "action_failed";
      const message = error?.message ?? String(error);
      if (!(error instanceof UserError)) this.deps.log?.(`本机建单桥接执行失败：${message}`);
      sendJson(res, error instanceof UserError ? 400 : 500, { error: { code: codeName, message } });
    }
  }
  /** 按方法名执行建单、查单或打开看板逻辑 */
  async dispatch(method, params) {
    if (method === "tool.create") return this.createTask(params);
    if (method === "tool.list") return this.listTasks(params);
    if (method === "board.open") return this.openBoard();
    throw new UserError(`不支持的桥接方法 ${method}`, "invalid_params");
  }
  /** 供外部会话调用：在 Orca 看板中创建任务，支持按需立即启动或绑定已有 Orca 会话 */
  async createTask(params) {
    const service2 = this.deps.service;
    const title = String(params.title ?? "").trim();
    if (!title) throw new UserError("请填写任务标题", "invalid_params");
    const rawSessionInput = typeof params.orcaSessionId === "string" && params.orcaSessionId.trim() ? params.orcaSessionId.trim() : typeof params.orcaTabId === "string" && params.orcaTabId.trim() ? params.orcaTabId.trim() : "";
    const normalizedSessionId = rawSessionInput ? normalizeOrcaSessionId(rawSessionInput) : "";
    if (rawSessionInput && !normalizedSessionId) throw new UserError("请提供有效的 Orca 会话编号", "invalid_params");
    const snap = await service2.snapshot();
    const inspected = normalizedSessionId ? await service2.inspectSession(normalizedSessionId) : void 0;
    const projectInput = String(params.project ?? "").trim();
    const matchedBySession = !projectInput && inspected?.info?.worktreeId ? service2.workspaces.find((w) => w.id === inspected.info.worktreeId || w.rawId === inspected.info.worktreeId) : void 0;
    const workspace = matchedBySession ?? resolveWorkspace(service2, projectInput, snap.prefer.workspaceId);
    const defaults = snap.settings.taskDefaults;
    const explicitAgent = typeof params.agent === "string" && params.agent.trim() ? params.agent.trim() : void 0;
    const chosen = pickAgentForWorkspace(service2, workspace, defaults, {
      agent: explicitAgent ?? inspected?.info?.agent,
      model: typeof params.model === "string" ? params.model : void 0,
      effort: typeof params.effort === "string" ? params.effort : void 0
    });
    const boundAgent = normalizedSessionId && !explicitAgent && inspected?.info?.agent ? inspected.info.agent : chosen.agent;
    const rawPriority = typeof params.priority === "string" ? params.priority : void 0;
    const priority = rawPriority && PRIORITIES2.has(rawPriority) ? rawPriority : defaults?.priority ?? "normal";
    const accept = (Array.isArray(params.acceptance) ? params.acceptance : []).map((item) => ({ text: String(item ?? "").trim(), done: false })).filter((item) => item.text);
    const saved = await service2.save({
      title,
      desc: typeof params.description === "string" ? params.description : "",
      accept,
      projectId: workspace.projectId,
      workspaceId: workspace.id,
      agent: boundAgent,
      model: boundAgent === chosen.agent ? chosen.model : void 0,
      effort: boundAgent === chosen.agent ? chosen.effort : void 0,
      priority,
      worktree: !!params.worktree,
      start: typeof params.start === "string" ? params.start : void 0,
      due: typeof params.due === "string" ? params.due : void 0,
      run: normalizedSessionId ? false : !!params.run,
      ...normalizedSessionId ? { orcaSessionId: normalizedSessionId } : {}
    });
    const created = saved.task;
    this.deps.log?.(
      `本机建单桥接已创建任务：${code(created)} ${created.title}（${created.projectName}，agent=${created.agent}，model=${created.model ?? "default"}，effort=${created.effort ?? "default"}，priority=${created.priority}，run=${!normalizedSessionId && !!params.run}${normalizedSessionId ? `，orcaSessionId=${normalizedSessionId}` : ""}）`
    );
    return {
      code: code(created),
      title: created.title,
      project: created.projectName,
      status: STATUS_LABEL[created.status],
      priority: created.priority,
      due: created.due,
      ...normalizedSessionId ? { orcaSessionId: normalizedSessionId } : {},
      error: saved.error
    };
  }
  /** 供外部会话调用：按状态查询未归档任务列表 */
  async listTasks(params) {
    const service2 = this.deps.service;
    const snap = await service2.snapshot();
    const status = typeof params.status === "string" ? params.status : "";
    const all = snap.tasks.filter((t) => !t.archivedAt && (!status || t.status === status)).sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      total: all.length,
      tasks: all.slice(0, 50).map((t) => formatTaskSummary(t))
    };
  }
  /** 供外部会话调用：打开 Orca 任务看板并返回当前概况 */
  async openBoard() {
    const err = await this.deps.openBoard();
    if (err) throw new UserError(err, "action_failed");
    const data = await this.listTasks({});
    return { opened: true, ...data };
  }
};

// src/worker/updater.ts
import { execFile as execFile5 } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { access as access3, cp, mkdir as mkdir5, readdir as readdir3, readFile as readFile6, rm as rm3 } from "node:fs/promises";
import os7 from "node:os";
import path10 from "node:path";

// src/shared/update.ts
var UPDATE_INTERVAL_MS = 2 * 60 * 60 * 1e3;
var UPDATE_RETRY_MS = 10 * 60 * 1e3;
var UPDATE_INITIAL_DELAY_MS = 10 * 1e3;
var UPDATE_POLL_TICK_MS = 5 * 60 * 1e3;
var TRUSTED_DOWNLOAD_HOSTS = /* @__PURE__ */ new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com"
]);
function normalizeVersion(raw) {
  const parts = parseVersion(raw);
  return parts ? `${parts[0]}.${parts[1]}.${parts[2]}` : "";
}
function parseVersion(raw) {
  const m = /^\s*v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(String(raw ?? ""));
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}
function isNewerVersion(remote, current) {
  return compareVersions(remote, current) > 0;
}
function isTrustedReleaseUrl(rawUrl, repo) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (!TRUSTED_DOWNLOAD_HOSTS.has(host)) return false;
    if (host === "github.com") {
      const prefix = `/${repo.toLowerCase()}/releases/`;
      return u.pathname.toLowerCase().startsWith(prefix);
    }
    return true;
  } catch {
    return false;
  }
}
function isValidSha256(value) {
  return /^[0-9a-f]{64}$/i.test(String(value ?? "").trim());
}
function parseSha256Sums(content, filename) {
  const target = filename.trim().toLowerCase();
  for (const line of String(content ?? "").split(/\r?\n/)) {
    const m = /^\s*([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (!m) continue;
    const name = m[2].split(/[\\/]/).pop()?.toLowerCase();
    if (name === target) return m[1].toLowerCase();
  }
  return "";
}
function summarizeReleaseNotes(notes, maxLines = 4, maxChars = 220) {
  const lines = String(notes ?? "").replace(/\r\n/g, "\n").split("\n").map((line) => line.replace(/^\s*#{1,6}\s*/, "").replace(/^\s*[-*•]\s*/, "").replace(/\*\*(.+?)\*\*/g, "$1").trim()).filter((line) => line && !/^v?\d+\.\d+\.\d+/.test(line) && !/^---+$/.test(line));
  const picked = lines.slice(0, maxLines).join("\n");
  if (!picked) return "包含最新功能改进与问题修复";
  return picked.length > maxChars ? `${picked.slice(0, maxChars - 1)}…` : picked;
}

// src/worker/http.ts
import { execFile as execFile4 } from "node:child_process";
import http2 from "node:http";
import https from "node:https";
import tls from "node:tls";
var PROXY_CACHE_TTL_MS = 3e4;
var MAX_REDIRECTS = 5;
var cachedSystemProxy;
function parseProxyUrl(raw, bypass = [], source = "env") {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (trimmed.includes("=") && !trimmed.includes("://")) {
    const map = /* @__PURE__ */ new Map();
    for (const part of trimmed.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      map.set(part.slice(0, idx).trim().toLowerCase(), part.slice(idx + 1).trim());
    }
    candidate = map.get("https") || map.get("http") || "";
    if (!candidate) return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) ? candidate : `http://${candidate}`;
  try {
    const parsed = new URL(withScheme);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    const host = parsed.hostname;
    const port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
    if (!host || !port) return null;
    const auth = parsed.username || parsed.password ? `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString("base64")}` : void 0;
    return { url: `${parsed.protocol}//${host}:${port}`, host, port, auth, bypass, source };
  } catch {
    return null;
  }
}
function shouldBypassProxy(hostname, bypass) {
  const host = hostname.toLowerCase();
  for (const item of bypass) {
    const rule = item.trim().toLowerCase();
    if (!rule) continue;
    if (rule === "*") return true;
    if (rule === "<local>" && !host.includes(".")) return true;
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1);
      if (host.endsWith(suffix) || host === suffix.slice(1)) return true;
      continue;
    }
    if (rule.startsWith(".")) {
      if (host.endsWith(rule) || host === rule.slice(1)) return true;
      continue;
    }
    if (host === rule || host.endsWith(`.${rule}`)) return true;
  }
  return false;
}
function readEnvProxy(env = process.env) {
  const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  if (!raw?.trim()) return null;
  const noProxy = (env.NO_PROXY || env.no_proxy || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  return parseProxyUrl(raw, noProxy, "env");
}
async function readWindowsSystemProxy() {
  return new Promise((resolve) => {
    execFile4(
      "reg",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
      { windowsHide: true, timeout: 3e3, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        const enabled = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(stdout)?.[1];
        if (!enabled || parseInt(enabled, 16) === 0) return resolve(null);
        const server = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim();
        if (!server) return resolve(null);
        const override = /ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim() ?? "";
        const bypass = override.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
        resolve(parseProxyUrl(server, bypass, "windows-system"));
      }
    );
  });
}
async function readMacSystemProxy() {
  return new Promise((resolve) => {
    execFile4("scutil", ["--proxy"], { timeout: 3e3, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const enabled = /HTTPSEnable\s*:\s*1/.test(stdout);
      if (!enabled) return resolve(null);
      const host = /HTTPSProxy\s*:\s*(\S+)/.exec(stdout)?.[1];
      const port = /HTTPSPort\s*:\s*(\d+)/.exec(stdout)?.[1];
      if (!host || !port) return resolve(null);
      resolve(parseProxyUrl(`http://${host}:${port}`, [], "macos-system"));
    });
  });
}
async function detectProxy(targetHostname) {
  const fromEnv = readEnvProxy();
  if (fromEnv) return shouldBypassProxy(targetHostname, fromEnv.bypass) ? null : fromEnv;
  const now = Date.now();
  if (!cachedSystemProxy || now - cachedSystemProxy.at > PROXY_CACHE_TTL_MS) {
    let found = null;
    if (process.platform === "win32") found = await readWindowsSystemProxy();
    else if (process.platform === "darwin") found = await readMacSystemProxy();
    cachedSystemProxy = { at: now, value: found };
  }
  const sys = cachedSystemProxy.value;
  if (!sys) return null;
  return shouldBypassProxy(targetHostname, sys.bypass) ? null : sys;
}
function buildResponse(status, headers, body, finalUrl) {
  const h = new Headers();
  for (const [k, v] of Object.entries(headers)) {
    if (v === void 0) continue;
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item);
    } else {
      h.set(k, v);
    }
  }
  const hasBody = status !== 204 && status !== 304 && status !== 205;
  const res = new Response(hasBody ? new Uint8Array(body) : null, { status, headers: h });
  Object.defineProperty(res, "url", { value: finalUrl, configurable: true });
  return res;
}
function openProxyTunnel(proxy, targetHost, targetPort, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error("请求已取消"), { name: "AbortError" }));
    let settled = false;
    let tlsSocket;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const headers = { Host: `${targetHost}:${targetPort}` };
    if (proxy.auth) headers["Proxy-Authorization"] = proxy.auth;
    const req = http2.request({
      host: proxy.host,
      port: proxy.port,
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      headers
    });
    const onAbort = () => {
      req.destroy();
      tlsSocket?.destroy();
      finish(() => reject(Object.assign(new Error("连接代理超时"), { name: "AbortError" })));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("connect", (res, socket, head2) => {
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        socket.destroy();
        return finish(() => reject(new Error(`代理隧道建立失败（HTTP ${res.statusCode}）`)));
      }
      if (head2?.length) socket.unshift(head2);
      tlsSocket = tls.connect({ socket, servername: targetHost });
      tlsSocket.once("error", (err) => {
        tlsSocket?.destroy();
        finish(() => reject(err));
      });
      tlsSocket.once("secureConnect", () => finish(() => resolve(tlsSocket)));
    });
    req.on("error", (err) => finish(() => reject(err)));
    req.end();
  });
}
async function sendOnce(target, headers, proxy, signal, openTunnel = openProxyTunnel) {
  const isHttps = target.protocol === "https:";
  const port = Number(target.port) || (isHttps ? 443 : 80);
  if (proxy && isHttps) {
    const tlsSocket = await openTunnel(proxy, target.hostname, port, signal);
    return new Promise((resolve, reject) => {
      const req = http2.request(
        {
          hostname: target.hostname,
          port,
          path: target.pathname + target.search,
          method: "GET",
          headers: { Host: target.host, ...headers, Connection: "close" },
          createConnection: () => tlsSocket
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            tlsSocket.destroy();
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
          });
          res.on("error", (err) => {
            tlsSocket.destroy();
            reject(err);
          });
        }
      );
      const onAbort = () => {
        req.destroy();
        tlsSocket.destroy();
        reject(Object.assign(new Error("请求超时"), { name: "AbortError" }));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      req.on("error", (err) => {
        signal?.removeEventListener("abort", onAbort);
        tlsSocket.destroy();
        reject(err);
      });
      req.on("close", () => signal?.removeEventListener("abort", onAbort));
      req.end();
    });
  }
  return new Promise((resolve, reject) => {
    const client = isHttps ? https : http2;
    const reqOpts = proxy ? {
      host: proxy.host,
      port: proxy.port,
      path: target.toString(),
      method: "GET",
      headers: { ...headers, Host: target.host, ...proxy.auth ? { "Proxy-Authorization": proxy.auth } : {} }
    } : {
      hostname: target.hostname,
      port,
      path: target.pathname + target.search,
      method: "GET",
      headers: { ...headers, Connection: "close" }
    };
    const req = client.request(reqOpts, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    const onAbort = () => {
      req.destroy();
      reject(Object.assign(new Error("请求超时"), { name: "AbortError" }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
    req.end();
  });
}
function createProxyAwareFetch(logOrOpts) {
  const opts = typeof logOrOpts === "function" ? { log: logOrOpts } : logOrOpts ?? {};
  const log = opts.log;
  const resolveProxy = opts.detectProxy ?? detectProxy;
  const openTunnel = opts.openTunnel ?? openProxyTunnel;
  return (async (input, init) => {
    const initialUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const signal = init?.signal ?? void 0;
    const baseHeaders = {};
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => {
        baseHeaders[k] = v;
      });
    }
    let currentUrl = new URL(initialUrl);
    let currentHeaders = { ...baseHeaders };
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const proxy = await resolveProxy(currentUrl.hostname);
      let raw;
      try {
        raw = await sendOnce(currentUrl, currentHeaders, proxy, signal, openTunnel);
      } catch (err) {
        if (proxy && err?.name !== "AbortError") {
          log?.(`通过代理（${proxy.source}: ${proxy.url}）请求 ${currentUrl.hostname} 失败（${err.message}），尝试直连回退`);
          raw = await sendOnce(currentUrl, currentHeaders, null, signal, openTunnel);
        } else {
          throw err;
        }
      }
      if ([301, 302, 303, 307, 308].includes(raw.status) && raw.headers.location) {
        if (hop === MAX_REDIRECTS) throw new Error("重定向次数过多");
        const nextUrl = new URL(raw.headers.location, currentUrl);
        if (nextUrl.origin !== currentUrl.origin) {
          const filtered = {};
          for (const [k, v] of Object.entries(currentHeaders)) {
            if (!["if-none-match", "if-modified-since", "authorization"].includes(k.toLowerCase())) filtered[k] = v;
          }
          currentHeaders = filtered;
        }
        currentUrl = nextUrl;
        continue;
      }
      return buildResponse(raw.status, raw.headers, raw.body, currentUrl.toString());
    }
    throw new Error("请求未返回有效响应");
  });
}

// src/worker/zip.ts
import { mkdir as mkdir4, writeFile as writeFile4 } from "node:fs/promises";
import path9 from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 4294967295;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function findEocd(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 101010256) return i;
  }
  throw new Error("安装包格式无效：未找到 ZIP 索引");
}
function safeEntryPath(destDir, entryName) {
  const normalized = entryName.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`安装包包含非法绝对路径：${entryName}`);
  }
  const resolvedRoot = path9.resolve(destDir);
  const resolvedTarget = path9.resolve(resolvedRoot, normalized);
  const rel = path9.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith("..") || path9.isAbsolute(rel)) {
    throw new Error(`安装包包含越界路径：${entryName}`);
  }
  return resolvedTarget;
}
function parseZip(archive) {
  const eocd = findEocd(archive);
  const totalEntries = archive.readUInt16LE(eocd + 10);
  const centralSize = archive.readUInt32LE(eocd + 12);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > eocd) throw new Error("安装包索引损坏");
  const entries = [];
  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 33639248) {
      throw new Error("安装包目录项损坏");
    }
    const method = archive.readUInt16LE(cursor + 10);
    const expectedCrc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLen = archive.readUInt16LE(cursor + 28);
    const extraLen = archive.readUInt16LE(cursor + 30);
    const commentLen = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 67324752) {
      throw new Error(`安装包文件头损坏：${name}`);
    }
    const localNameLen = archive.readUInt16LE(localOffset + 26);
    const localExtraLen = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > archive.length) throw new Error(`安装包文件截断：${name}`);
    const compressed = archive.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`不支持的压缩方式（${method}）：${name}`);
    if (data.length !== uncompressedSize) throw new Error(`安装包解压长度不匹配：${name}`);
    if (crc32(data) !== expectedCrc) throw new Error(`安装包校验失败（CRC32 不匹配）：${name}`);
    entries.push({ name: name.replace(/\\/g, "/"), data });
  }
  return entries;
}
async function extractZip(archive, destDir) {
  const entries = parseZip(archive);
  await mkdir4(destDir, { recursive: true });
  const extracted = [];
  for (const entry of entries) {
    const target = safeEntryPath(destDir, entry.name);
    await mkdir4(path9.dirname(target), { recursive: true });
    await writeFile4(target, entry.data);
    extracted.push(entry.name);
  }
  return extracted;
}

// src/worker/updater.ts
var STORAGE_KEY = "update-state";
var REQUEST_TIMEOUT_MS = 15e3;
var DOWNLOAD_TIMEOUT_MS = 9e4;
var REQUIRED_FILES = ["orca-plugin.json", "dist/worker.mjs", "dist/editor/index.html"];
async function defaultCheckDirtyRepo(dir) {
  if (!dir || !existsSync(path10.join(dir, ".git"))) return false;
  return new Promise((resolve) => {
    execFile5(
      "git",
      ["--no-optional-locks", "status", "--porcelain"],
      { cwd: dir, windowsHide: true, timeout: 5e3, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (err, stdout) => {
        if (err) return resolve(false);
        resolve(stdout.trim().length > 0);
      }
    );
  });
}
async function exists(file) {
  try {
    await access3(file);
    return true;
  } catch {
    return false;
  }
}
function describeErrorDetail(err) {
  const e = err;
  const parts = [e?.code, e?.message, e?.cause?.code, e?.cause?.message].filter((v) => typeof v === "string" && v.trim().length > 0);
  return [...new Set(parts)].join(" | ") || String(err);
}
function classifyError(err, fallbackTitle) {
  const e = err;
  const msg = describeErrorDetail(err);
  if (e?.code === "git_auth_failed" || /git_auth_failed/i.test(msg)) {
    return { title: "Git 访问仓库失败", message: "无法读取 Git 仓库，请检查本机 Git 登录凭据或网络代理后重试。" };
  }
  if (e?.name === "AbortError" || /timeout|timed out|ETIMEDOUT/i.test(msg)) {
    return { title: "连接 GitHub 超时", message: "请检查网络或代理设置后重试。" };
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EAI_AGAIN|fetch failed|network|socket hang up/i.test(msg)) {
    return { title: "无法连接 GitHub", message: "当前网络无法访问 GitHub Releases，请检查网络或代理后重试。" };
  }
  return { title: fallbackTitle, message: String(e?.message ?? err ?? "").trim() || "请稍后重试。" };
}
function isApprovalError(err) {
  const code2 = String(err?.code ?? "");
  return code2 === "approval_required" || code2 === "approval_stale" || /approval_required|approval_stale|--approve/i.test(String(err?.message ?? ""));
}
function resolveApprovalReason(err, mode) {
  const action = String(err?.data?.action ?? "").toLowerCase();
  if (action === "install") return "install";
  if (action === "update") return "permissions";
  return mode === "install" ? "install" : "permissions";
}
function extractApprovalCommand(err, installTarget, pluginKey) {
  const e = err;
  const data = e?.data ?? {};
  if (typeof data.approveCommand === "string" && data.approveCommand.trim()) return data.approveCommand.trim();
  if (typeof data.command === "string" && data.command.trim()) return data.command.trim();
  const fp = typeof data.approvalFingerprint === "string" ? data.approvalFingerprint.trim() : typeof data.fingerprint === "string" ? data.fingerprint.trim() : typeof data.consentFingerprint === "string" ? data.consentFingerprint.trim() : "";
  const msg = String(e?.message ?? "");
  const matchedCmd = /(orca\s+plugin\s+(?:install|update)\s+[^\r\n]+--approve\s+\S+)/i.exec(msg);
  if (matchedCmd?.[1]) return matchedCmd[1].trim();
  const matchedFp = /--approve\s+([^\s"'`]+)/i.exec(msg);
  const token = fp || matchedFp?.[1] || "<确认码>";
  if (installTarget) {
    const quoted = /\s/.test(installTarget) || installTarget.includes("\\") || installTarget.includes("/") ? `"${installTarget}"` : installTarget;
    return `orca plugin install ${quoted} --approve ${token}`;
  }
  return `orca plugin update ${pluginKey || "local.task-center"} --approve ${token}`;
}
function isRemotePluginSource(kind) {
  const normalized = String(kind ?? "").trim().toLowerCase();
  return normalized === "git" || normalized === "catalog" || normalized === "marketplace";
}
function isLocalDirectorySource(kind) {
  const normalized = String(kind ?? "").trim().toLowerCase();
  return normalized === "local-path" || normalized === "local" || normalized === "folder";
}
function formatSourceKindLabel(kind) {
  const normalized = String(kind ?? "").trim().toLowerCase();
  if (normalized === "marketplace") return "插件市场";
  if (normalized === "catalog") return "插件目录";
  if (normalized === "git") return "Git 仓库";
  return kind || "未知来源";
}
function isSubPath(parentDir, targetPath) {
  const parent = path10.resolve(parentDir);
  const target = path10.resolve(targetPath);
  const normParent = process.platform === "win32" ? parent.toLowerCase() : parent;
  const normTarget = process.platform === "win32" ? target.toLowerCase() : target;
  const rel = path10.relative(normParent, normTarget);
  return rel !== "" && !rel.startsWith("..") && !path10.isAbsolute(rel);
}
function extractGitHubRepo(urlOrRef) {
  if (!urlOrRef) return "";
  const text = urlOrRef.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  const httpsMatch = /^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(text);
  if (httpsMatch?.[1]) return httpsMatch[1].toLowerCase();
  const sshMatch = /^git@github\.com:([^/\s]+\/[^/\s]+)$/i.exec(text);
  if (sshMatch?.[1]) return sshMatch[1].toLowerCase();
  const shortMatch = /^([^/\s:]+\/[^/\s:@]+)(?:@.+)?$/.exec(text);
  if (shortMatch?.[1]) return shortMatch[1].toLowerCase();
  return "";
}
async function isLikelySourceWorkspace(dir, updatesDir) {
  if (!dir) return false;
  if (isSubPath(updatesDir, dir)) return false;
  const markers = [".git", "src", "package.json", "node_modules"];
  for (const name of markers) {
    if (await exists(path10.join(dir, name))) return true;
  }
  let cur = path10.resolve(dir);
  for (let i = 0; i < 3; i++) {
    const parent = path10.dirname(cur);
    if (parent === cur) break;
    cur = parent;
    if (await exists(path10.join(cur, ".git"))) return true;
  }
  return false;
}
async function listRelativeFiles(rootDir, base = "") {
  const full = base ? path10.join(rootDir, base) : rootDir;
  if (!await exists(full)) return [];
  const items = await readdir3(full, { withFileTypes: true });
  const out = [];
  for (const item of items) {
    const rel = base ? path10.posix.join(base, item.name) : item.name;
    if (item.isDirectory()) out.push(...await listRelativeFiles(rootDir, rel));
    else if (item.isFile()) out.push(rel);
  }
  return out;
}
async function removeEmptyDirs(rootDir, isRoot = true) {
  if (!await exists(rootDir)) return;
  const items = await readdir3(rootDir, { withFileTypes: true });
  for (const item of items) {
    if (item.isDirectory()) {
      await removeEmptyDirs(path10.join(rootDir, item.name), false);
    }
  }
  if (!isRoot) {
    const remain = await readdir3(rootDir);
    if (remain.length === 0) await rm3(rootDir, { recursive: true, force: true });
  }
}
async function syncDirectory(sourceDir, targetDir) {
  await mkdir5(targetDir, { recursive: true });
  const nextFiles = await listRelativeFiles(sourceDir);
  const keepSet = new Set(nextFiles);
  const existingFiles = await listRelativeFiles(targetDir);
  for (const rel of existingFiles) {
    if (!keepSet.has(rel)) {
      await rm3(path10.join(targetDir, rel), { force: true });
    }
  }
  for (const rel of nextFiles) {
    const src = path10.join(sourceDir, rel);
    const dest = path10.join(targetDir, rel);
    await mkdir5(path10.dirname(dest), { recursive: true });
    await cp(src, dest, { force: true });
  }
  await removeEmptyDirs(targetDir);
}
var Updater = class {
  deps;
  now;
  fetchImpl;
  updatesDir;
  checkDirtyRepo;
  cache = {};
  state;
  checkingTask;
  installingTask;
  loaded = false;
  /** 初始化更新管理器默认状态 */
  constructor(deps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.fetchImpl = deps.fetchImpl ?? createProxyAwareFetch(deps.log);
    this.updatesDir = deps.updatesDir ?? path10.join(os7.homedir(), ".orca", "task-center-updates");
    this.checkDirtyRepo = deps.checkDirtyRepo ?? defaultCheckDirtyRepo;
    this.state = {
      phase: "idle",
      currentVersion: normalizeVersion(deps.currentVersion) || deps.currentVersion,
      available: false
    };
  }
  /** 读取持久化更新缓存并在发现未安装新版时立即恢复提醒状态 */
  async init() {
    if (this.loaded) return this.status();
    this.loaded = true;
    try {
      const saved = await this.deps.kv.get(STORAGE_KEY);
      if (saved && typeof saved === "object") {
        this.cache = {
          lastCheckedAt: typeof saved.lastCheckedAt === "number" ? saved.lastCheckedAt : void 0,
          lastAttemptAt: typeof saved.lastAttemptAt === "number" ? saved.lastAttemptAt : void 0,
          etag: typeof saved.etag === "string" ? saved.etag : void 0,
          latest: this.sanitizeRelease(saved.latest),
          dismissedVersion: typeof saved.dismissedVersion === "string" ? normalizeVersion(saved.dismissedVersion) || void 0 : void 0
        };
      }
      if (this.cache.latest && isNewerVersion(this.cache.latest.version, this.state.currentVersion)) {
        this.setState({
          phase: "available",
          available: true,
          latest: this.cache.latest,
          lastCheckedAt: this.cache.lastCheckedAt,
          dismissedVersion: this.cache.dismissedVersion
        });
        this.deps.log(`已从本地缓存恢复新版提醒：v${this.cache.latest.version}`);
      } else {
        this.state.lastCheckedAt = this.cache.lastCheckedAt;
        this.state.dismissedVersion = this.cache.dismissedVersion;
      }
    } catch (err) {
      this.deps.log(`读取更新缓存失败：${err.message}`);
    }
    return this.status();
  }
  /** 获取当前更新状态快照并附带实时运行任务数 */
  status() {
    return {
      ...this.state,
      runningCount: Math.max(0, this.deps.runningCount())
    };
  }
  /** 记录用户忽略的更新版本号，使右下角浮卡不再主动弹出同一版本 */
  async dismiss(version) {
    await this.init();
    const target = normalizeVersion(version ?? this.state.latest?.version ?? this.cache.latest?.version ?? "");
    if (!target) return this.status();
    this.cache.dismissedVersion = target;
    await this.persistCache();
    this.deps.log(`用户已忽略版本更新浮卡提醒：v${target}`);
    this.setState({ dismissedVersion: target });
    return this.status();
  }
  /** 判断当前是否到达下一次后台自动检测时间 */
  shouldAutoCheck() {
    if (this.state.phase === "updating" || this.state.phase === "checking") return false;
    const now = this.now();
    const lastSuccess = this.cache.lastCheckedAt ?? 0;
    const lastAttempt = this.cache.lastAttemptAt ?? 0;
    if (lastAttempt > lastSuccess) {
      return now - lastAttempt >= UPDATE_RETRY_MS;
    }
    if (!lastSuccess) return true;
    return now - lastSuccess >= UPDATE_INTERVAL_MS;
  }
  /** 按周期触发后台静默检测，未到间隔时直接返回缓存状态 */
  async maybeAutoCheck() {
    await this.init();
    if (!this.shouldAutoCheck()) return this.status();
    return this.check({ force: false, silent: true });
  }
  /** 执行版本更新检测，支持手动强制检测与后台静默检测 */
  async check(opts = {}) {
    await this.init();
    const force = !!opts.force;
    const silent = !!opts.silent;
    if (this.state.phase === "updating") return this.status();
    if (!force && !this.shouldAutoCheck()) return this.status();
    if (this.checkingTask) return this.checkingTask;
    const task = this.runCheck(silent).finally(() => {
      if (this.checkingTask === task) this.checkingTask = void 0;
    });
    this.checkingTask = task;
    return task;
  }
  /** 内部执行远端清单拉取、条件缓存判断与版本比较 */
  async runCheck(silent) {
    const prevPhase = this.state.phase;
    const prevAvailable = this.state.available;
    const prevLatest = this.state.latest;
    this.deps.log(`开始检查插件更新（模式：${silent ? "后台静默" : "手动触发"}，当前版本：v${this.state.currentVersion}）`);
    if (!silent) {
      this.setState({
        phase: "checking",
        errorTitle: void 0,
        errorMessage: void 0,
        approvalCommand: void 0,
        approvalReason: void 0
      });
    }
    const attemptAt = this.now();
    this.cache.lastAttemptAt = attemptAt;
    try {
      const fetched = await this.fetchLatestRelease();
      const checkedAt = this.now();
      this.cache.lastCheckedAt = checkedAt;
      this.cache.lastAttemptAt = checkedAt;
      if (fetched.etag) this.cache.etag = fetched.etag;
      if (fetched.release) this.cache.latest = fetched.release;
      await this.persistCache();
      const release = fetched.release ?? this.cache.latest;
      const baseVersion = this.state.installedVersion ?? this.state.currentVersion;
      if (release && isNewerVersion(release.version, baseVersion)) {
        this.deps.log(`检测到可用新版本：v${release.version}（当前 v${baseVersion}）`);
        this.setState({
          phase: "available",
          available: true,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: void 0,
          errorMessage: void 0,
          approvalCommand: void 0,
          approvalReason: void 0
        });
      } else {
        this.deps.log(`当前已是最新版本：v${baseVersion}`);
        this.setState({
          phase: silent && prevPhase === "idle" ? "idle" : "latest",
          available: false,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: void 0,
          errorMessage: void 0,
          approvalCommand: void 0,
          approvalReason: void 0
        });
      }
    } catch (err) {
      await this.persistCache();
      const classified = classifyError(err, "检查更新失败");
      this.deps.log(`检查插件更新失败（${silent ? "静默跳过" : "展示错误"}）：${classified.title} - ${describeErrorDetail(err)}`);
      if (silent) {
        this.setState({
          phase: prevAvailable && prevLatest ? "available" : prevPhase === "checking" ? "idle" : prevPhase,
          available: prevAvailable,
          latest: prevLatest
        });
      } else {
        this.setState({
          phase: "error",
          available: prevAvailable,
          latest: prevLatest,
          errorTitle: classified.title,
          errorMessage: classified.message
        });
      }
    }
    return this.status();
  }
  /** 下载、校验并安装最新版本发行包，保留全部任务数据与配置 */
  async install(opts = {}) {
    await this.init();
    if (this.installingTask) return this.installingTask;
    const task = this.runInstall(!!opts.forceStandalone).finally(() => {
      if (this.installingTask === task) this.installingTask = void 0;
    });
    this.installingTask = task;
    return task;
  }
  /** 内部按插件安装来源分流执行同源免审批更新或独立发行包安装流程 */
  async runInstall(forceStandalone) {
    let release = this.state.latest ?? this.cache.latest;
    if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
      await this.check({ force: true, silent: false });
      release = this.state.latest;
      if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
        return this.status();
      }
    }
    if (!isTrustedReleaseUrl(release.downloadUrl, this.deps.repo)) {
      this.deps.log(`拒绝不受信任的安装包下载地址：${release.downloadUrl}`);
      this.setState({
        phase: "error",
        errorTitle: "安装包地址不受信任",
        errorMessage: "仅允许从官方 GitHub Releases 下载更新。"
      });
      return this.status();
    }
    const pluginInfo = await this.inspectCurrentPlugin();
    const sourceKind = pluginInfo?.source?.kind;
    const sourceRef = pluginInfo?.source?.reference || pluginInfo?.source?.path || "";
    const pluginKey = pluginInfo?.pluginKey || "local.task-center";
    this.deps.log(
      `准备更新插件至 v${release.version}（当前插件：${pluginInfo?.pluginKey ?? "未识别"}，来源：${sourceKind ?? "未知"}，开发模式：${pluginInfo?.isDev ? "是" : "否"}，强制独立安装：${forceStandalone ? "是" : "否"}）`
    );
    if (!forceStandalone && pluginInfo && !pluginInfo.isDev && pluginInfo.pluginKey && isRemotePluginSource(sourceKind)) {
      return this.updateFromRemoteSource(pluginInfo, release);
    }
    if (!isValidSha256(release.sha256)) {
      this.deps.log(`发行清单缺少有效的 SHA-256 校验值：v${release.version}`);
      this.setState({
        phase: "error",
        errorTitle: "缺少完整性校验信息",
        errorMessage: "该版本的发布清单缺少 SHA-256 校验值，已取消安装。"
      });
      return this.status();
    }
    const isSourceWorkspace = sourceRef ? await isLikelySourceWorkspace(sourceRef, this.updatesDir) : false;
    if (!forceStandalone && sourceRef && (pluginInfo?.isDev || isSourceWorkspace)) {
      const dirty = await this.checkDirtyRepo(sourceRef);
      if (dirty) {
        this.deps.log(`检测到本地开发源码存在未提交改动，已跳过自动更新：${sourceRef}`);
        this.setState({
          phase: "dirty",
          available: true,
          latest: release,
          errorTitle: void 0,
          errorMessage: void 0
        });
        return this.status();
      }
    }
    const workDir = path10.join(this.updatesDir, `tmp-${release.version}-${this.now()}`);
    const currentDir = path10.join(this.updatesDir, "current");
    const canInPlaceLocalUpdate = !forceStandalone && !!pluginInfo && !pluginInfo.isDev && !!pluginInfo.pluginKey && isLocalDirectorySource(sourceKind) && !!sourceRef && !isSourceWorkspace && (isSubPath(this.updatesDir, sourceRef) || await exists(sourceRef));
    let backupDir;
    this.deps.log(`开始下载并安装插件更新：v${release.version}`);
    this.reportProgress("downloading", 5, release);
    try {
      const archive = await this.downloadArchive(release, (pct) => this.reportProgress("downloading", pct, release));
      this.reportProgress("verifying", 70, release);
      const actualSha = createHash("sha256").update(archive).digest("hex");
      if (actualSha.toLowerCase() !== release.sha256.toLowerCase()) {
        throw new Error(`安装包 SHA-256 校验失败（预期 ${release.sha256.slice(0, 12)}，实际 ${actualSha.slice(0, 12)}）`);
      }
      this.reportProgress("verifying", 80, release);
      this.reportProgress("installing", 85, release);
      await rm3(workDir, { recursive: true, force: true });
      await extractZip(archive, workDir);
      await this.validateExtractedPlugin(workDir, release.version);
      if (canInPlaceLocalUpdate) {
        if (await exists(sourceRef)) {
          backupDir = path10.join(this.updatesDir, `backup-${release.version}-${this.now()}`);
          await syncDirectory(sourceRef, backupDir);
        }
        await syncDirectory(workDir, sourceRef);
        await rm3(workDir, { recursive: true, force: true });
        this.reportProgress("installing", 92, release);
        this.deps.log(`已将 v${release.version} 同步至原安装目录 ${sourceRef}，调用 orca plugin update ${pluginKey}`);
        try {
          const res = await this.deps.cli(["plugin", "update", pluginKey], { timeout: 6e4 });
          const installedVer = normalizeVersion(res?.version ?? "") || release.version;
          if (backupDir) await rm3(backupDir, { recursive: true, force: true }).catch(() => {
          });
          this.deps.log(`本地来源原地更新成功：${pluginKey} -> v${installedVer}（approval=${res?.approval ?? "kept"}）`);
          return this.markDone(release, installedVer);
        } catch (err) {
          if (isApprovalError(err)) {
            if (backupDir) await rm3(backupDir, { recursive: true, force: true }).catch(() => {
            });
            return this.markApproval(err, release, "", pluginKey, "update");
          }
          if (backupDir && await exists(backupDir)) {
            await syncDirectory(backupDir, sourceRef).catch(() => {
            });
            await rm3(backupDir, { recursive: true, force: true }).catch(() => {
            });
          }
          throw err;
        }
      }
      await syncDirectory(workDir, currentDir);
      await rm3(workDir, { recursive: true, force: true });
      this.reportProgress("installing", 92, release);
      this.deps.log(`已将 v${release.version} 写入固定独立目录 ${currentDir}，调用 orca plugin install`);
      try {
        await this.deps.cli(["plugin", "install", currentDir], { timeout: 6e4 });
      } catch (err) {
        if (isApprovalError(err)) {
          return this.markApproval(err, release, currentDir, pluginKey, "install");
        }
        throw err;
      }
      return this.markDone(release, release.version);
    } catch (err) {
      await rm3(workDir, { recursive: true, force: true }).catch(() => {
      });
      if (backupDir) await rm3(backupDir, { recursive: true, force: true }).catch(() => {
      });
      const classified = classifyError(err, "更新安装失败");
      this.deps.log(`安装更新 v${release.version} 失败（已保留原版本）：${classified.message}`);
      this.setState({
        phase: "error",
        available: true,
        latest: release,
        stage: void 0,
        progress: void 0,
        errorTitle: classified.title,
        errorMessage: `${classified.message} 原版本已保留，可重试安装。`
      });
      return this.status();
    }
  }
  /** 通过 Orca 原生 plugin update 命令对 Git、插件目录或插件市场来源执行同源免审批升级 */
  async updateFromRemoteSource(pluginInfo, release) {
    const pluginKey = pluginInfo.pluginKey;
    const sourceKind = pluginInfo.source?.kind ?? "git";
    this.deps.log(`使用 Orca 原生同源更新：orca plugin update ${pluginKey}（来源：${sourceKind}）`);
    this.reportProgress("installing", 25, release);
    try {
      const res = await this.deps.cli(["plugin", "update", pluginKey], { timeout: 12e4 });
      const reportedVer = normalizeVersion(res?.version ?? "");
      if (res?.status === "updated" || reportedVer && compareVersions(reportedVer, release.version) >= 0) {
        const finalVer = reportedVer || release.version;
        this.deps.log(`同源更新完成：${pluginKey} -> v${finalVer}（status=${res?.status ?? "updated"}，approval=${res?.approval ?? "kept"}）`);
        return this.markDone(release, finalVer);
      }
      const sourceRepo = extractGitHubRepo(pluginInfo.source?.url || pluginInfo.source?.reference);
      if (sourceKind === "git" && sourceRepo && sourceRepo === this.deps.repo.toLowerCase()) {
        const tagSpec = `${this.deps.repo}@v${release.version}`;
        this.deps.log(`orca plugin update 停留在旧版本（v${reportedVer || this.state.currentVersion}），尝试按官方标签更新：${tagSpec}`);
        this.reportProgress("installing", 65, release);
        try {
          await this.deps.cli(["plugin", "install", tagSpec], { timeout: 12e4 });
          return this.markDone(release, release.version);
        } catch (err) {
          if (isApprovalError(err)) {
            return this.markApproval(err, release, tagSpec, pluginKey, "install");
          }
          throw err;
        }
      }
      const sourceLabel = formatSourceKindLabel(sourceKind);
      throw new Error(`当前插件来源（${sourceLabel}）尚未同步 v${release.version}（当前 ${reportedVer ? `v${reportedVer}` : "版本未变更"}），请稍后重试。`);
    } catch (err) {
      if (isApprovalError(err)) {
        return this.markApproval(err, release, "", pluginKey, "update");
      }
      const classified = classifyError(err, "更新安装失败");
      this.deps.log(`同源更新 ${pluginKey} 至 v${release.version} 失败（已保留原版本）：${describeErrorDetail(err)}`);
      this.setState({
        phase: "error",
        available: true,
        latest: release,
        stage: void 0,
        progress: void 0,
        errorTitle: classified.title,
        errorMessage: `${classified.message} 原版本已保留，可重试安装。`
      });
      return this.status();
    }
  }
  /** 将更新状态切入已完成并记录运行任务延后生效标记 */
  markDone(release, installedVersion) {
    const running = this.deps.runningCount();
    this.deps.log(`插件已成功更新至 v${installedVersion}（当前运行任务数：${running}）`);
    this.setState({
      phase: "done",
      available: false,
      installedVersion,
      latest: release,
      deferred: running > 0,
      stage: void 0,
      progress: 100,
      approvalCommand: void 0,
      approvalReason: void 0,
      errorTitle: void 0,
      errorMessage: void 0
    });
    return this.status();
  }
  /** 将更新状态切入等待终端确认并记录可执行命令与原因 */
  markApproval(err, release, installTarget, pluginKey, mode) {
    const cmd = extractApprovalCommand(err, installTarget, pluginKey);
    const reason = resolveApprovalReason(err, mode);
    this.deps.log(`更新 v${release.version} 需要终端确认（原因：${reason}）：${cmd}`);
    this.setState({
      phase: "approval",
      available: true,
      latest: release,
      approvalCommand: cmd,
      approvalReason: reason,
      stage: void 0,
      progress: void 0,
      errorTitle: void 0,
      errorMessage: void 0
    });
    return this.status();
  }
  /** 推送安装子阶段与进度百分比 */
  reportProgress(stage, progress, latest) {
    this.setState({
      phase: "updating",
      available: true,
      latest,
      stage,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      errorTitle: void 0,
      errorMessage: void 0,
      approvalCommand: void 0,
      approvalReason: void 0
    });
  }
  /** 查询 Orca 宿主中当前正在运行的任务看板插件安装信息 */
  async inspectCurrentPlugin() {
    try {
      const res = await this.deps.cli(["plugin", "list"], { timeout: 1e4 });
      const list = Array.isArray(res?.plugins) ? res.plugins : [];
      const matches = list.filter((p) => p.pluginKey?.endsWith(".task-center") || p.id === "task-center");
      if (matches.length <= 1) return matches[0];
      const currentVer = this.state.currentVersion;
      return matches.find((p) => p.status === "running" && normalizeVersion(p.version ?? "") === currentVer) ?? matches.find((p) => p.status === "running") ?? matches.find((p) => normalizeVersion(p.version ?? "") === currentVer) ?? matches[0];
    } catch (err) {
      this.deps.log(`查询 Orca 插件安装形态失败：${err.message}`);
      return void 0;
    }
  }
  /** 验证解压后的插件目录包含必需运行文件且版本号与目标版本一致 */
  async validateExtractedPlugin(dir, expectedVersion) {
    for (const rel of REQUIRED_FILES) {
      if (!await exists(path10.join(dir, rel))) {
        throw new Error(`安装包内容不完整，缺少 ${rel}`);
      }
    }
    const manifest = JSON.parse(await readFile6(path10.join(dir, "orca-plugin.json"), "utf8"));
    if (manifest.id !== "task-center") throw new Error("安装包插件标识不匹配");
    if (normalizeVersion(manifest.version ?? "") !== normalizeVersion(expectedVersion)) {
      throw new Error(`安装包内版本号（${manifest.version ?? "未知"}）与目标版本（${expectedVersion}）不一致`);
    }
  }
  /** 优先通过 GitHub Latest Download 获取 update.json，不存在时降级解析 Releases API */
  async fetchLatestRelease() {
    const manifestUrl = `https://github.com/${this.deps.repo}/releases/latest/download/update.json`;
    const headers = { Accept: "application/json", "User-Agent": `orca-tasks/${this.state.currentVersion}` };
    if (this.cache.etag) headers["If-None-Match"] = this.cache.etag;
    const res = await this.fetchWithTimeout(manifestUrl, { headers, redirect: "follow" }, REQUEST_TIMEOUT_MS);
    if (res.status === 304) {
      this.deps.log("更新清单未变化（HTTP 304），复用本地缓存");
      return { etag: res.headers.get("etag") ?? this.cache.etag };
    }
    if (res.ok) {
      const json = await res.json();
      const release = this.sanitizeRelease(json);
      if (!release) throw new Error("更新清单格式无效，缺少版本号或校验值");
      return { release, etag: res.headers.get("etag") ?? void 0 };
    }
    if (res.status !== 404) {
      throw new Error(`获取更新清单失败（HTTP ${res.status}）`);
    }
    return this.fetchFromReleasesApi();
  }
  /** 降级从 GitHub Releases API 解析最新版本与 SHA256SUMS 附件 */
  async fetchFromReleasesApi() {
    const apiUrl = `https://api.github.com/repos/${this.deps.repo}/releases/latest`;
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": `orca-tasks/${this.state.currentVersion}`
    };
    const res = await this.fetchWithTimeout(apiUrl, { headers, redirect: "follow" }, REQUEST_TIMEOUT_MS);
    if (res.status === 404) {
      return { release: void 0 };
    }
    if (!res.ok) throw new Error(`请求 GitHub Releases 失败（HTTP ${res.status}）`);
    const data = await res.json();
    const version = normalizeVersion(data.tag_name ?? "");
    if (!version) return { release: void 0 };
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const zipAsset = assets.find((a) => a.name.toLowerCase().endsWith(".zip"));
    if (!zipAsset) return { release: void 0 };
    const sumAsset = assets.find((a) => a.name === "SHA256SUMS");
    let sha256 = "";
    if (sumAsset && isTrustedReleaseUrl(sumAsset.browser_download_url, this.deps.repo)) {
      const sumRes = await this.fetchWithTimeout(sumAsset.browser_download_url, { redirect: "follow" }, REQUEST_TIMEOUT_MS);
      if (sumRes.ok) sha256 = parseSha256Sums(await sumRes.text(), zipAsset.name);
    }
    const release = this.sanitizeRelease({
      version,
      assetName: zipAsset.name,
      downloadUrl: zipAsset.browser_download_url,
      sha256,
      size: zipAsset.size,
      releaseUrl: data.html_url || `https://github.com/${this.deps.repo}/releases/tag/v${version}`,
      notes: data.body ?? "",
      publishedAt: data.published_at
    });
    return { release, etag: res.headers.get("etag") ?? void 0 };
  }
  /** 流式下载安装包并按进度回报百分比（5% 到 65%） */
  async downloadArchive(release, onProgress) {
    const res = await this.fetchWithTimeout(
      release.downloadUrl,
      { headers: { "User-Agent": `orca-tasks/${this.state.currentVersion}` }, redirect: "follow" },
      DOWNLOAD_TIMEOUT_MS
    );
    if (!res.ok) throw new Error(`下载安装包失败（HTTP ${res.status}）`);
    if (res.url && !isTrustedReleaseUrl(res.url, this.deps.repo)) {
      throw new Error("下载跳转到了不受信任的域名");
    }
    const total = Number(res.headers.get("content-length")) || release.size || 0;
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      onProgress(65);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    let lastPct = 5;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      received += value.byteLength;
      if (total > 0) {
        const pct = Math.min(64, 5 + Math.floor(received / total * 60));
        if (pct >= lastPct + 3) {
          lastPct = pct;
          onProgress(pct);
        }
      }
    }
    onProgress(65);
    return Buffer.concat(chunks);
  }
  /** 带超时控制的 HTTP 请求封装 */
  async fetchWithTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  /** 校验并归一化远端版本清单字段 */
  sanitizeRelease(raw) {
    if (!raw || typeof raw !== "object") return void 0;
    const r = raw;
    const version = normalizeVersion(String(r.version ?? ""));
    const downloadUrl = String(r.downloadUrl ?? "").trim();
    if (!version || !downloadUrl || !isTrustedReleaseUrl(downloadUrl, this.deps.repo)) return void 0;
    const assetName = String(r.assetName ?? "").trim() || `orca-tasks-v${version}.zip`;
    const sha256 = String(r.sha256 ?? "").trim().toLowerCase();
    const size2 = Number(r.size) || 0;
    const releaseUrl = String(r.releaseUrl ?? "").trim() || `https://github.com/${this.deps.repo}/releases/tag/v${version}`;
    const notes = summarizeReleaseNotes(String(r.notes ?? ""));
    return {
      version,
      assetName,
      downloadUrl,
      sha256,
      size: size2,
      releaseUrl,
      notes,
      ...typeof r.publishedAt === "string" ? { publishedAt: r.publishedAt } : {},
      ...typeof r.minHostVersion === "string" ? { minHostVersion: r.minHostVersion } : {}
    };
  }
  /** 将更新状态缓存写入持久化存储 */
  async persistCache() {
    try {
      await this.deps.kv.set(STORAGE_KEY, this.cache);
    } catch (err) {
      this.deps.log(`保存更新缓存失败：${err.message}`);
    }
  }
  /** 合并状态字段并实时向前端广播最新状态 */
  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.deps.post("update", this.status());
  }
};

// src/worker/index.ts
var UPDATE_REPO = "dadadedahuamao/orca-tasks";
var service;
var bridge;
var timers = [];
var initTimer;
var store;
async function activate(orca) {
  const host = { call: (method, params = {}) => orca.host.call(method, params) };
  const kv = {
    get: async (key) => (await host.call("storage.get", { key })).value,
    // 去掉 undefined，宿主只接受标准 JSON
    set: (key, value) => host.call("storage.set", { key, value: JSON.parse(JSON.stringify(value)) }),
    delete: (key) => host.call("storage.delete", { key }),
    keys: async () => (await host.call("storage.keys")).keys
  };
  const log = (m) => orca.log(m);
  const post = (event, payload) => {
    try {
      orca.panels.post(event, JSON.parse(JSON.stringify(payload)));
    } catch (e) {
      log(`推送失败：${e.message}`);
    }
  };
  store = new Store(kv, (m) => {
    log(m);
    post("notice", m);
  });
  const center = new Center({ host, kv, log, cli: orcaCli });
  const remote = new RemoteDiscovery(orcaCli, { log });
  const s = service = new Service({
    host,
    store,
    log,
    post,
    chat: chatApi(orcaCli),
    codex: codexApi(),
    remote,
    detect: async () => withModels(await detectAgents(() => orcaCli(["agent", "installed"])), (id) => orcaCli(["agent", "models", "--agent", id])),
    hides: center.owns
  });
  const updater = new Updater({
    currentVersion: true ? "1.6.4" : "1.1.0",
    repo: UPDATE_REPO,
    kv,
    cli: orcaCli,
    runningCount: () => [...store.tasks.values()].filter((t) => !t.archivedAt && t.status === "running").length,
    post,
    log
  });
  const ready = center.init().catch((e) => log("添加任务中心失败：" + e.message)).then(() => s.init()).then(() => {
    s.retryCodexArchive(true);
    return updater.init();
  });
  ready.catch((e) => log("启动失败：" + e.message));
  const on = (name, fn) => orca.panels.handle(name, async (input) => {
    await ready;
    try {
      return JSON.parse(JSON.stringify(await fn(input) ?? null));
    } catch (e) {
      if (!(e instanceof UserError)) log(`${name} 失败：${e?.stack ?? e}`);
      throw e;
    }
  });
  on("snapshot", () => s.snapshot());
  on("meta.refresh", async () => {
    await s.refresh({ waitRemote: true, forceRemote: true });
    return s.meta();
  });
  on("detail", (v) => s.detail(v.id));
  on("tail", (v) => s.tail(v.id));
  on("prompt.start", (v) => s.startPrompt(v));
  on("task.save", (v) => s.save(v));
  on("task.patch", (v) => s.patch(v.id, v));
  on("task.run", (v) => s.run(v.id, v.mode === "new" ? "new" : "here", !!v.focus));
  on("task.stop", (v) => s.stop(v.id));
  on("task.reply", (v) => s.reply(v.id, v.text));
  on("task.focus", (v) => s.focus(v.id));
  on("task.accept", (v) => s.accept(v.id));
  on("task.reopen", (v) => s.reopen(v.id));
  on("task.archive", async (v) => {
    const res = s.archive(v.id);
    return { ...res, task: await s.waitArchiveSync(v.id) };
  });
  on("task.restore", async (v) => {
    s.restore(v.id);
    return { task: await s.waitArchiveSync(v.id) };
  });
  on("task.delete", (v) => s.delete(v.id));
  on("task.deleteMany", (v) => s.deleteMany(v.ids));
  on("task.undo", async (v) => {
    const res = s.undo(v.token);
    return { task: await s.waitArchiveSync(res.task.id) };
  });
  on("settings.save", (v) => s.saveSettings(v));
  on("image.put", (v) => s.images.put(v));
  on("image.thumb", (v) => s.images.thumb(v.id));
  on("image.read", (v) => s.images.read(v.id, v.i));
  on("ui.save", (v) => {
    s.ui = v;
  });
  on("update.status", () => updater.status());
  on("update.check", (v) => updater.check({ force: !!v?.force, silent: !!v?.silent }));
  on("update.install", (v) => updater.install({ forceStandalone: !!v?.forceStandalone }));
  on("update.dismiss", (v) => updater.dismiss(v?.version));
  orca.events.on("agent.status.changed", (e) => void ready.then(() => s.onStatus(e)).catch((err) => log("处理状态失败：" + err.message)));
  const changed = () => void ready.then(() => s.refresh()).catch(() => {
  });
  orca.events.on("workspace.created", changed);
  orca.events.on("workspace.removed", changed);
  orca.events.on(
    "workspace.changed",
    ({ context }) => void ready.then(() => {
      s.onFocus(context?.workspaceId);
      return center.onFocus(context);
    }).catch((e) => log("打开看板失败：" + e.message))
  );
  orca.hooks.on("agent.tool.before", (e, next) => {
    void ready.then(() => s.onTool("before", e)).catch(() => {
    });
    return next(e);
  });
  orca.hooks.on("agent.tool.after", (e, next) => {
    void ready.then(() => s.onTool("after", e)).catch(() => {
    });
    return next(e);
  });
  orca.hooks.on("agent.launch.before", (e, next) => {
    const command = s.launchCommand(e);
    return next(command ? { ...e, command } : e);
  });
  orca.commands.register("open", () => openBoard());
  async function openBoard() {
    try {
      await center.open();
      void s.updateBar(true);
      return void 0;
    } catch (e) {
      log("任务中心打开失败，改为在当前工作区打开：" + e.message);
      return openHere();
    }
  }
  async function openHere() {
    const ctx = await orca.host.call("workspace.readContext", {}).catch(() => null);
    const { workspaces } = await orca.host.call("workspace.list", {});
    const local = workspaces.filter((w) => !w.hostId || w.hostId === "local");
    const cur = local.find((w) => w.id === ctx?.workspaceId);
    const order2 = [...cur ? [cur] : [], ...local.filter((w) => w !== cur)];
    if (!order2.length) return "请先在 Orca 中添加一个本机项目，再打开任务看板";
    let error = "";
    for (const w of order2.slice(0, 5)) {
      try {
        const dir = path11.join(w.path, ".orca", "tasks");
        await mkdir6(dir, { recursive: true });
        await keep(path11.join(dir, ".gitignore"), "*\n");
        await placeBoard(dir);
        if (w !== cur) await orca.host.call("workspace.open", { workspaceId: w.id });
        await orca.host.call("editor.open", { workspaceId: w.id, path: `.orca/tasks/${BOARD}` });
        return void 0;
      } catch (e) {
        error = e.message;
      }
    }
    return "任务看板打开失败：" + error;
  }
  await ready;
  bridge = new Bridge({ service: s, openBoard, log });
  void bridge.start().catch((e) => log("启动本机建单桥接失败：" + e.message));
  timers = [
    setInterval(() => void s.tick(), 5e3),
    setInterval(() => {
      s.sweep();
      void s.cleanImages();
    }, 36e5),
    setInterval(() => void updater.maybeAutoCheck().catch((e) => log("定时检测更新异常：" + e.message)), UPDATE_POLL_TICK_MS)
  ];
  initTimer = setTimeout(() => void updater.maybeAutoCheck().catch((e) => log("首次检测更新异常：" + e.message)), UPDATE_INITIAL_DELAY_MS);
  initTimer.unref?.();
}
async function keep(file, text) {
  const old = await readFile7(file, "utf8").catch(() => null);
  if (old !== text) await writeFile5(file, text);
}
async function deactivate() {
  clearTimeout(initTimer);
  initTimer = void 0;
  timers.forEach(clearInterval);
  await bridge?.close().catch(() => {
  });
  bridge = void 0;
  service?.dispose();
  await store?.flush();
}
export {
  deactivate,
  activate as default
};
