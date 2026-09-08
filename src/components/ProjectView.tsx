import { useEffect, useState } from 'react'
import { CalendarDays, FileText, Hash, Lock, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { CopyReference } from '@/components/CopyReference'
import { Markdown } from '@/components/Markdown'
import { formatCount, formatDateTime } from '@/lib/format'
import { loadProject, memoryPointerTokens } from '@/lib/exportData'
import { jqOf, pointerOf } from '@/lib/reference'
import type { ExportFileInfo, Project } from '@/lib/types'
import { cn } from '@/lib/utils'

type Props = {
  file: ExportFileInfo
  memory?: string
  memoryPath?: string
  /** True when memories.json is a one-element array, the older export spelling. */
  memoryWrapped?: boolean
  onSearchConversations: (query: string) => void
}

export function ProjectView({
  file,
  memory,
  memoryPath,
  memoryWrapped = true,
  onSearchConversations,
}: Props) {
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setProject(null)
    setError(null)
    loadProject(file.name).then(
      (loaded) => !cancelled && setProject(loaded),
      (loadError) => !cancelled && setError(String(loadError)),
    )
    return () => {
      cancelled = true
    }
  }, [file.name])

  if (error) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </p>
      </div>
    )
  }

  if (!project) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-4 md:px-6 md:py-6">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-6">
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{project.name}</h1>
          <CopyReference
            reference={{
              path: file.path,
              pointer: '',
              jq: '.',
              label: `project "${project.name}"; uuid ${project.uuid}`,
            }}
            json={() => project}
          />
        </div>

        {project.description ? (
          <p className="mt-2 text-sm text-muted-foreground">{project.description}</p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3.5" />
            {formatDateTime(project.created_at)}
          </span>
          <span className="inline-flex items-center gap-1 font-mono">
            <Hash className="size-3.5" />
            {project.uuid}
          </span>
          {project.is_private ? (
            <Badge variant="ghost" className="gap-1">
              <Lock className="size-3" /> private
            </Badge>
          ) : null}
          <Badge variant="ghost">{formatCount(project.docs?.length ?? 0, 'document')}</Badge>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => onSearchConversations(project.name)}
        >
          <Search /> Find conversations mentioning "{project.name}"
        </Button>
      </header>

      <Separator className="mb-6" />

      {project.prompt_template ? (
        <section className="mb-8">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold tracking-tight">Custom instructions</h2>
            <CopyReference
              size="xs"
              label="Copy"
              reference={{
                path: file.path,
                pointer: pointerOf('prompt_template'),
                jq: jqOf('prompt_template'),
                label: `custom instructions of project "${project.name}"`,
              }}
              text={() => project.prompt_template ?? ''}
            />
          </div>
          <div className="rounded-xl border bg-card p-4">
            <Markdown>{project.prompt_template}</Markdown>
          </div>
        </section>
      ) : null}

      {memory ? (
        <section className="mb-8">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold tracking-tight">Project memory</h2>
            {memoryPath ? (
              <CopyReference
                size="xs"
                label="Copy"
                reference={{
                  path: memoryPath,
                  pointer: pointerOf(...memoryPointerTokens(memoryWrapped, 'project_memories', project.uuid)),
                  jq: jqOf(...memoryPointerTokens(memoryWrapped, 'project_memories', project.uuid)),
                  label: `memory of project "${project.name}"`,
                }}
                text={() => memory}
              />
            ) : null}
          </div>
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
            <Markdown>{memory}</Markdown>
          </div>
        </section>
      ) : null}

      {project.docs?.length ? (
        <section>
          <h2 className="mb-2 text-sm font-semibold tracking-tight">
            {formatCount(project.docs.length, 'document')}
          </h2>
          <div className="space-y-2">
            {project.docs.map((doc, docIndex) => (
              <ProjectDocRow
                key={doc.uuid ?? docIndex}
                filePath={file.path}
                projectName={project.name}
                doc={doc}
                docIndex={docIndex}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}

function ProjectDocRow({
  filePath,
  projectName,
  doc,
  docIndex,
}: {
  filePath: string
  projectName: string
  doc: Project['docs'][number]
  docIndex: number
}) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border bg-card">
      <div className="flex items-center gap-2 px-3 py-2">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm">
          <FileText className={cn('size-4 shrink-0 text-muted-foreground', open && 'text-primary')} />
          <span className="truncate">{doc.filename}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {doc.content?.length.toLocaleString()} chars
          </span>
        </CollapsibleTrigger>
        <CopyReference
          size="xs"
          label="Copy"
          reference={{
            path: filePath,
            pointer: pointerOf('docs', docIndex),
            jq: jqOf('docs', docIndex),
            label: `document "${doc.filename}" of project "${projectName}"`,
          }}
          json={() => doc}
          text={() => doc.content ?? ''}
        />
      </div>
      <CollapsibleContent>
        <div className="border-t p-4">
          <Markdown>{doc.content ?? ''}</Markdown>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
