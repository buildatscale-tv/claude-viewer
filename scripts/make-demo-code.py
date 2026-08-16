#!/usr/bin/env python3
"""Builds a small synthetic ~/.claude tree for screenshots and manual checks.

Nothing here comes from a real archive. The record shapes match what Claude Code
writes, measured on 2026-08-15, so the viewer can be exercised without pointing
it at anyone's private sessions. Every screenshot in docs/ of the Claude Code
side comes from this tree.

    python3 scripts/make-demo-code.py [target]
    node server.mjs --claude-dir /tmp/claude-code-demo

Default target is /tmp/claude-code-demo. The output is byte reproducible: the
timestamps are fixed and every id is a uuid5 of its label, so a rerun changes
nothing and a screenshot can be retaken from the same tree.
"""

import json
import os
import shutil
import sys
import uuid
from datetime import datetime, timedelta, timezone

TARGET = sys.argv[1] if len(sys.argv) > 1 else "/tmp/claude-code-demo"
VERSION = "2.1.220"
MODEL = "claude-opus-4-7"

START = datetime(2026, 7, 14, 9, 12, 0, tzinfo=timezone.utc)


def iso(when):
    return when.isoformat().replace("+00:00", "Z")


NAMESPACE = uuid.UUID("6f9619ff-8b86-d011-b42d-00c04fc964ff")
_counter = [0]


def fixed_uuid(label):
    """A uuid derived only from its label, so it survives an edit to this file.

    Session ids use this. A counter would renumber every session the moment
    anyone inserts one above, and then every note that cites a session by id
    goes stale. That already cost one round trip with an agent.
    """
    return str(uuid.uuid5(NAMESPACE, label))


def stable_uuid(label):
    """A uuid for a record inside a session. Order dependent, which is fine.

    Nothing cites a single record by id, so a counter is enough here, and it
    keeps two records in the same session from colliding.
    """
    _counter[0] += 1
    return str(uuid.uuid5(NAMESPACE, f"{label}:{_counter[0]}"))


class Session:
    """Accumulates records and keeps the parentUuid chain honest."""

    def __init__(self, folder, cwd, branch, when, title=None, summary=None, slug=None,
                 escape_unicode=False):
        self.folder = folder
        self.cwd = cwd
        self.branch = branch
        self.id = fixed_uuid(f"session:{slug}")
        self.when = when
        self.title = title
        self.summary = summary
        self.rows = []
        self.parent = None
        self.tool_results = {}
        # Real archives hold both spellings of a non-ASCII character. A session
        # written with escapes proves the search handles \uXXXX, one written raw
        # proves it handles the bytes. Only testing one hides half the defect.
        self.escape_unicode = escape_unicode
        self.subagents = {}

    def cwd_sidecar(self):
        """Where a sidecar lands, as an absolute path, the way a record spells it."""
        return os.path.join(os.path.abspath(TARGET), "projects", self.folder, self.id, "tool-results")

    def tick(self, seconds=7):
        self.when += timedelta(seconds=seconds)
        return iso(self.when)

    def base(self, **extra):
        row = {
            "parentUuid": self.parent,
            "isSidechain": False,
            "userType": "external",
            "entrypoint": "cli",
            "cwd": self.cwd,
            "sessionId": self.id,
            "version": VERSION,
            "gitBranch": self.branch,
        }
        row.update(extra)
        return row

    def add(self, row):
        self.rows.append(row)
        if "uuid" in row:
            self.parent = row["uuid"]
        return row

    def prompt(self, text):
        node = stable_uuid("node")
        return self.add(
            self.base(
                type="user",
                promptId=stable_uuid("prompt"),
                uuid=node,
                timestamp=self.tick(3),
                permissionMode="default",
                message={"role": "user", "content": [{"type": "text", "text": text}]},
            )
        )

    def reply(self, blocks, out_tokens=420):
        node = stable_uuid("node")
        return self.add(
            self.base(
                type="assistant",
                requestId=f"req_{stable_uuid('req').replace('-','')[:16]}",
                uuid=node,
                timestamp=self.tick(11),
                message={
                    "id": f"msg_{stable_uuid('msg').replace('-','')[:20]}",
                    "type": "message",
                    "role": "assistant",
                    "model": MODEL,
                    "content": blocks,
                    "stop_reason": "end_turn",
                    "stop_sequence": None,
                    "usage": {
                        "input_tokens": 3,
                        "cache_creation_input_tokens": 2140,
                        "cache_read_input_tokens": 48210,
                        "output_tokens": out_tokens,
                        "service_tier": "standard",
                    },
                },
            )
        )

    def tool(self, name, tool_input, result, is_error=False, overflow=None, overflow_name=None):
        """One tool call: the assistant block, then the user record holding the result.

        `overflow` writes a sidecar under <uuid>/tool-results/ and points the
        result at it the way Claude Code does. The sidecar name is not the tool
        id. Real archives hold `toolu_…`, a short id, and an MCP tool name with
        a timestamp, so the caller can choose one.
        """
        call_id = f"toolu_{stable_uuid('tool').replace('-','')[:22]}"
        self.reply(
            [{"type": "tool_use", "id": call_id, "name": name, "input": tool_input}],
            out_tokens=95,
        )
        if overflow:
            sidecar = overflow_name or call_id
            self.tool_results[sidecar] = overflow
            target = os.path.join(self.cwd_sidecar(), f"{sidecar}.txt")
            if isinstance(result, dict):
                result = dict(result)
                result["persistedOutputPath"] = target
                result["persistedOutputSize"] = len(overflow)
            else:
                result = (
                    f"Error: result ({len(overflow):,} characters) exceeds maximum allowed tokens. "
                    f"Output has been saved to {target}.\nFormat: Plain text\n"
                )
        node = stable_uuid("node")
        self.add(
            self.base(
                type="user",
                promptId=stable_uuid("prompt"),
                uuid=node,
                timestamp=self.tick(4),
                sourceToolUseID=call_id,
                toolUseResult=result,
                message={
                    "role": "user",
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": call_id,
                            "is_error": is_error,
                            "content": result if isinstance(result, str) else json.dumps(result, separators=(",", ":"))[:4000],
                        }
                    ],
                },
            )
        )
        return call_id

    def task(self, prompt, agent_id, turns):
        """A Task call and, when agent_id is set, the transcript it spawned.

        Measured over 146 real transcripts: the only link is
        `toolUseResult.agentId` on the record carrying the Task result, and it
        names 103 of them. Pass agent_id=None for the 21 of 87 Task calls that
        carry no agentId, which must not draw an expander leading nowhere.
        """
        result = {"content": [{"type": "text", "text": turns[-1][1][:200]}], "totalDurationMs": 84210}
        if agent_id:
            result["agentId"] = agent_id
            self.subagents[agent_id] = turns
        return self.tool("Task", {"subagent_type": "general-purpose", "prompt": prompt}, result)

    def orphan_transcript(self, agent_id, turns):
        """A transcript no record in the parent names. 37 of 146 look like this."""
        self.subagents[agent_id] = turns

    def system(self, subtype, **extra):
        return self.add(
            self.base(
                type="system",
                subtype=subtype,
                uuid=stable_uuid("node"),
                timestamp=self.tick(1),
                isMeta=True,
                **extra,
            )
        )

    def attachment(self, kind, payload):
        return self.add(
            self.base(
                type="attachment",
                uuid=stable_uuid("node"),
                timestamp=self.tick(1),
                attachment={"type": kind, **payload},
            )
        )

    def write(self, root):
        folder = os.path.join(root, "projects", self.folder)
        os.makedirs(folder, exist_ok=True)

        head = [
            {"type": "permission-mode", "permissionMode": "default", "sessionId": self.id},
            {"type": "mode", "mode": "normal", "sessionId": self.id},
        ]
        tail = []
        if self.title:
            tail.append({"type": "ai-title", "aiTitle": self.title, "sessionId": self.id})
        if self.summary:
            tail.append(
                {
                    "type": "summary",
                    "summary": self.summary,
                    "leafUuid": self.rows[-1].get("uuid", stable_uuid("leaf")),
                }
            )
        tail.append({"type": "last-prompt", "lastPrompt": "…", "leafUuid": self.parent, "sessionId": self.id})

        path = os.path.join(folder, f"{self.id}.jsonl")
        with open(path, "w", encoding="utf-8") as handle:
            for row in head + self.rows + tail:
                line = json.dumps(row, ensure_ascii=self.escape_unicode, separators=(",", ":"))
                handle.write(line + "\n")

        for agent_id, turns in self.subagents.items():
            out = os.path.join(folder, self.id, "subagents")
            os.makedirs(out, exist_ok=True)
            when = self.when
            parent = None
            rows = []
            for role, text in turns:
                when += timedelta(seconds=9)
                node = stable_uuid(f"sub:{agent_id}")
                row = {
                    "parentUuid": parent,
                    # Every record of every real transcript carries these two.
                    "isSidechain": True,
                    "agentId": agent_id,
                    "userType": "external",
                    "entrypoint": "cli",
                    "cwd": self.cwd,
                    "sessionId": self.id,
                    "version": VERSION,
                    "gitBranch": self.branch,
                    "type": role,
                    "uuid": node,
                    "timestamp": iso(when),
                    "message": (
                        {"role": "user", "content": [{"type": "text", "text": text}]}
                        if role == "user"
                        else {
                            "id": f"msg_{stable_uuid('submsg').replace('-','')[:20]}",
                            "type": "message",
                            "role": "assistant",
                            "model": MODEL,
                            "content": [{"type": "text", "text": text}],
                            "stop_reason": "end_turn",
                            "usage": {"input_tokens": 2, "output_tokens": 310,
                                      "cache_read_input_tokens": 20140,
                                      "cache_creation_input_tokens": 880,
                                      "service_tier": "standard"},
                        }
                    ),
                }
                parent = node
                rows.append(row)
            path_sub = os.path.join(out, f"agent-{agent_id}.jsonl")
            with open(path_sub, "w", encoding="utf-8") as handle:
                for row in rows:
                    handle.write(json.dumps(row, ensure_ascii=self.escape_unicode,
                                            separators=(",", ":")) + "\n")

        for call_id, body in self.tool_results.items():
            out = os.path.join(folder, self.id, "tool-results")
            os.makedirs(out, exist_ok=True)
            with open(os.path.join(out, f"{call_id}.txt"), "w", encoding="utf-8") as handle:
                handle.write(body)
        return path


def build():
    if os.path.exists(TARGET):
        shutil.rmtree(TARGET)
    os.makedirs(os.path.join(TARGET, "projects"), exist_ok=True)

    api = "-Users-alex-Development-orbit-api"
    web = "-Users-alex-Development-orbit-web"
    api_cwd = "/Users/alex/Development/orbit-api"
    web_cwd = "/Users/alex/Development/orbit-web"
    sessions = []

    # A full session: thinking, a Bash call, an Edit, a Read, a todo list, an
    # api error, an attachment, and a compact boundary.
    s = Session(api, api_cwd, "main", START, title="Fix connection pool exhaustion under load",
                slug="pool")
    s.prompt(
        "The API starts refusing connections at about 200 concurrent requests. "
        "Pool size is 20. Work out whether that is the ceiling and fix it."
    )
    s.reply(
        [
            {
                "type": "thinking",
                "thinking": (
                    "Twenty connections against 200 concurrent requests means every request past "
                    "the twentieth waits. The question is whether the pool is the ceiling or "
                    "whether something holds a connection longer than it should. Check the pool "
                    "config first, then look for a long running query."
                ),
                "signature": "demo",
            },
            {
                "type": "text",
                "text": "Let me look at the pool configuration and then at how long a checkout lasts.",
            },
        ]
    )
    s.tool(
        "Bash",
        {"command": "grep -rn 'pool' config/database.yml", "description": "Find pool settings"},
        {
            "stdout": "config/database.yml:8:  pool: 20\nconfig/database.yml:24:  pool: 20\n",
            "stderr": "",
            "interrupted": False,
            "isImage": False,
        },
    )
    s.tool(
        "Read",
        {"file_path": f"{api_cwd}/config/database.yml", "offset": 1, "limit": 30},
        {"type": "text", "file": {"filePath": f"{api_cwd}/config/database.yml", "numLines": 30}},
    )
    s.reply(
        [
            {
                "type": "text",
                "text": (
                    "The pool is 20 per process and Puma runs 5 threads across 4 workers, so 20 "
                    "threads compete for 20 connections. That is exactly at the ceiling, with no "
                    "headroom for a slow query. The pool\u2019s ceiling is the problem, not the "
                    "query plan. The caf\u00e9 load tests confirm it.\n\n"
                    "Raising the pool to match the thread count plus a margin fixes the refusals."
                ),
            }
        ]
    )
    s.tool(
        "Edit",
        {
            "file_path": f"{api_cwd}/config/database.yml",
            "old_string": "  pool: 20",
            "new_string": "  pool: <%= ENV.fetch('RAILS_MAX_THREADS', 5).to_i + 3 %>",
        },
        {"type": "update", "filePath": f"{api_cwd}/config/database.yml"},
    )
    s.tool(
        "TodoWrite",
        {
            "todos": [
                {"content": "Raise the pool to the thread count", "status": "completed", "activeForm": "Raising the pool"},
                {"content": "Add a checkout timeout", "status": "in_progress", "activeForm": "Adding a checkout timeout"},
                {"content": "Load test at 200 concurrent", "status": "pending", "activeForm": "Load testing"},
            ]
        },
        "Todos have been modified successfully.",
    )
    s.system("api_error", durationMs=1210, messageCount=9)
    s.attachment("hook_success", {"hookName": "PostToolUse", "output": "rubocop: no offenses"})
    s.tool(
        "Bash",
        {"command": "bundle exec rspec spec/requests --format documentation", "description": "Run the request specs"},
        {
            "stdout": "…\n\nFinished in 41.2 seconds\n182 examples, 0 failures\n",
            "stderr": "",
            "interrupted": False,
            "isImage": False,
        },
        overflow="\n".join(f"  example {n} passes" for n in range(1, 900)),
    )
    # A Task call that spawned a transcript, linked by toolUseResult.agentId.
    s.task(
        "Audit every checkout site for a query held open across a network call.",
        "a76148f",
        [
            ("user", "Audit every checkout site for a query held open across a network call."),
            ("assistant", "Found 3 sites. `app/services/billing_sync.rb:42` holds a connection "
                          "across an HTTP call to the payment provider, which is the worst of them."),
            ("user", "Which one costs the most under load?"),
            ("assistant", "`billing_sync.rb:42`. The provider call has a 5 second timeout, so one "
                          "slow response holds a pool connection for 5 seconds."),
        ],
    )
    # A Task call carrying no agentId. 21 of 87 real calls look like this, and
    # the view must not draw an expander that leads nowhere.
    s.task(
        "Summarise the Puma configuration.",
        None,
        [("assistant", "4 workers, 5 threads.")],
    )
    # A transcript nothing in the parent names. 37 of 146 look like this, which
    # is why listing transcripts on the session is required, not a fallback.
    s.orphan_transcript(
        "b920e41",
        [
            ("user", "Check the staging database for the same setting."),
            ("assistant", "Staging runs pool 20 as well, and 2 workers, so it never hit the ceiling."),
        ],
    )
    s.system("compact_boundary", messageCount=14)
    s.prompt(
        "Now add the checkout timeout and prove it under load. "
        "Use the client\u2019s staging box, not mine. It has the right data."
    )
    s.reply(
        [
            {
                "type": "text",
                "text": (
                    "Added `checkout_timeout: 5`. At 200 concurrent the pool holds and the p99 "
                    "sits at 340 ms, against refusals before the change."
                ),
            }
        ]
    )
    s.system("turn_duration", durationMs=98210)
    sessions.append(s)

    # A session with no title record at all, so the title falls back to the
    # first prompt. Fifty six percent of real sessions look like this.
    s = Session(api, api_cwd, "staging", START + timedelta(days=2, hours=3), slug="tempfile")
    s.prompt("Why does the nightly export job leave a temp file behind when it fails?")
    s.reply(
        [
            {
                "type": "text",
                "text": (
                    "The writer opens the temp file before the `begin` block, so a failure in the "
                    "first query skips the `ensure` that would remove it."
                ),
            }
        ]
    )
    s.tool(
        "Grep",
        {"pattern": "Tempfile", "path": "app/jobs", "output_mode": "content"},
        {"mode": "content", "numLines": 4, "filenames": ["app/jobs/nightly_export_job.rb"]},
    )
    sessions.append(s)

    # A short session on the other project, titled by a summary record only.
    s = Session(web, web_cwd, "main", START + timedelta(days=4, hours=1),
                summary="Sidebar keyboard navigation", slug="keyboard",
                escape_unicode=True)
    s.prompt(
        "Arrow keys should walk the sidebar list and open each row as they land on it. "
        "Don\u2019t break the filter. Caf\u00e9 rows must still match."
    )
    s.reply(
        [
            {
                "type": "text",
                "text": (
                    "Wired the arrow keys to the same row list the sidebar draws, so the two "
                    "cannot disagree about what comes next."
                ),
            }
        ]
    )
    s.tool(
        "Glob",
        {"pattern": "src/components/*.tsx"},
        "src/components/Sidebar.tsx\nsrc/components/SearchView.tsx",
    )
    # The second overflow shape. A scalar result carrying the path in prose, and
    # a sidecar named after an MCP tool rather than after the tool id.
    s.tool(
        "mcp__trello__get_cards_by_list_id",
        {"listId": "60f1a2b3c4d5e6f708192a3b"},
        "placeholder, replaced by the overflow branch",
        overflow="\n".join(f"card {n}: sidebar keyboard navigation" for n in range(1, 2600)),
        overflow_name="mcp-trello-get_cards_by_list_id-1785870189932",
    )
    sessions.append(s)

    s = Session(web, web_cwd, "fix-drawer-focus", START + timedelta(days=5, hours=6),
                title="Stop the closed drawer taking a tab stop", slug="drawer")
    s.prompt("On a phone the closed drawer still takes tab stops. Fix it.")
    s.reply(
        [
            {
                "type": "thinking",
                "thinking": "Off screen is not the same as hidden. The inert attribute is the fix.",
                "signature": "demo",
            },
            {"type": "text", "text": "Set `inert` on the aside while the drawer is closed on a phone."},
        ]
    )
    s.tool(
        "WebSearch",
        {"query": "inert attribute browser support 2026"},
        {"query": "inert attribute browser support 2026", "results": ["…"], "durationSeconds": 2.1},
    )
    sessions.append(s)

    for session in sessions:
        session.write(TARGET)

    # A project folder holding no session at the top level. Eleven of the real
    # 106 look like this and they must not break the catalog.
    os.makedirs(os.path.join(TARGET, "projects", "-Users-alex-Development-scratch", "orphan"), exist_ok=True)

    # An orphaned tool-results folder: a session subfolder with no .jsonl beside
    # it. 20 of 200 real subfolders look like this. A bare subfolder is not a
    # session and the catalog must not invent one.
    orphan = os.path.join(
        TARGET, "projects", api, "d4c81f27-0b6e-4a19-9f30-2c7a5e8b1d44", "tool-results"
    )
    os.makedirs(orphan, exist_ok=True)
    with open(os.path.join(orphan, "toolu_orphaned01234567890abc.txt"), "w", encoding="utf-8") as handle:
        handle.write("output whose session file is gone\n")

    # The prompt history, which carries no session id, only a project path.
    history = os.path.join(TARGET, "history.jsonl")
    stamp = START
    with open(history, "w", encoding="utf-8") as handle:
        for text, project in [
            ("The API starts refusing connections at about 200 concurrent requests.", api_cwd),
            ("Now add the checkout timeout and prove it under load.", api_cwd),
            ("Why does the nightly export job leave a temp file behind when it fails?", api_cwd),
            ("Arrow keys should walk the sidebar list and open each row.", web_cwd),
            ("On a phone the closed drawer still takes tab stops. Fix it.", web_cwd),
        ]:
            stamp += timedelta(hours=5)
            handle.write(
                json.dumps(
                    {
                        "display": text,
                        "pastedContents": {},
                        "timestamp": int(stamp.timestamp() * 1000),
                        "project": project,
                    },
                    separators=(",", ":"),
                )
                + "\n"
            )

    # Files the viewer must never serve. Present so the allowlist is tested
    # against something real rather than against nothing.
    with open(os.path.join(TARGET, "settings.json"), "w", encoding="utf-8") as handle:
        json.dump({"note": "the viewer must never serve this"}, handle)
    os.makedirs(os.path.join(TARGET, "shell-snapshots"), exist_ok=True)
    with open(os.path.join(TARGET, "shell-snapshots", "snapshot.sh"), "w", encoding="utf-8") as handle:
        handle.write("# the viewer must never serve this\n")

    total = sum(
        os.path.getsize(os.path.join(base, name))
        for base, _, names in os.walk(TARGET)
        for name in names
    )
    print(f"wrote {TARGET}")
    print(f"  {len(sessions)} sessions across 3 project folders, {total:,} bytes")


if __name__ == "__main__":
    build()
