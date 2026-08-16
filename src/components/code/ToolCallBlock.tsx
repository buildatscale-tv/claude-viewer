// One collapsed row per tool call, expanding to the input and the result.
//
// Collapsed by default because a working session is mostly tool calls, and the
// reader came for the conversation. The row states the tool and a one line
// summary of what it was asked to do, so the run can be followed without
// opening anything.
//
// Every tool renders through this one component. The per tool knowledge lives
// in ToolSummary, and an unknown tool falls through to a generic pair rather
// than throwing, because an MCP server names its own tools.
//
// Two tools have more than a result. An Agent or a Task call starts a subagent
// whose run is written to a file of its own, and that run draws inside the
// call. Only a call that really started one gets a control, and the file is
// read only when the control is opened.

import { Badge } from '@/components/ui/badge'
import { Fold, Labelled } from '@/components/code/ToolOutput'
import { useSubagentNest } from '@/components/code/SubagentNest'
import { ToolIcon, ToolInputBody, ToolResultBody } from '@/components/code/ToolSummary'
import { toolLabel, toolSummary } from '@/components/code/ToolText'
import { subagentNameOf, type CodeToolCall } from '@/lib/codeData'
import { formatBytes } from '@/lib/format'

type Props = {
  call: CodeToolCall
  /** The project folder and the session id, for loading an overflowed result. */
  dir: string
  id: string
}

/**
 * The transcript this call started, drawn inside the call.
 *
 * Three cases, all measured rather than assumed. A call that names an agent id
 * and whose transcript sits beside the session gets the expander. A call that
 * names one whose file is gone says so, which is 15 of 171 in a 220 session
 * sample here. A call that names none draws nothing at all: 21 of the 87 Task
 * calls measured in this archive spawned no transcript, and an expander that
 * leads nowhere is worse than no expander.
 *
 * The tool name is never tested. Over 300 sessions the tool behind an agent id
 * is `Agent` 155 times and `Task` 109 times, so `call.subagentId` is the only
 * sound test.
 *
 * The renderer arrives through a context because TurnCard sits between this
 * component and the session view, and it belongs to another chunk.
 */
function Subagent({ call }: { call: CodeToolCall }) {
  const nest = useSubagentNest()
  if (!call.subagentId) return null

  const agent = nest.find(call.subagentId)
  if (agent && nest.render) return <>{nest.render(agent)}</>

  const file = `subagents/${subagentNameOf(call.subagentId) || `agent-${call.subagentId}`}.jsonl`
  return (
    <p className="rounded-lg border border-dashed px-3 py-2 text-[11px] text-muted-foreground">
      {nest.ready && !agent
        ? 'This call ran a subagent, but no transcript of it sits beside the session. '
        : 'This call ran a subagent. Its transcript is beside the session. '}
      <span className="font-mono break-all">{file}</span>
    </p>
  )
}

export function ToolCallBlock({ call, dir, id }: Props) {
  const failed = call.result?.isError === true
  const missing = !call.result
  const persisted = call.result?.persisted ?? null
  const summary = toolSummary(call.name, call.input)

  const aside = failed ? (
    <span className="text-destructive">error</span>
  ) : missing ? (
    <span className="text-muted-foreground">no result</span>
  ) : persisted ? (
    <span className="text-muted-foreground">
      {persisted.size !== null
        ? formatBytes(persisted.size)
        : persisted.characters !== null
          ? `${persisted.characters.toLocaleString()} chars`
          : 'sidecar'}
    </span>
  ) : null

  return (
    <Fold
      icon={<ToolIcon name={call.name} />}
      title={
        <>
          <span className="font-mono">{toolLabel(call.name)}</span>
          {summary ? <span className="text-muted-foreground"> {summary}</span> : null}
        </>
      }
      aside={aside}
      tone={
        failed
          ? 'border-destructive/40 bg-destructive/5'
          : 'border-amber-500/25 bg-amber-500/5'
      }
    >
      <Labelled label="input">
        <ToolInputBody name={call.name} input={call.input} />
      </Labelled>

      <Labelled label="result">
        <ToolResultBody name={call.name} call={call} dir={dir} id={id} />
      </Labelled>

      <Subagent call={call} />

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <Badge variant="outline" className="font-mono text-[10px]">
          {call.id || 'no id'}
        </Badge>
        <span>line {call.line + 1}</span>
      </div>
    </Fold>
  )
}
