import { useState } from 'react'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { jqCommandOf, referenceLineOf, type AnyReference } from '@/lib/codeReference'
import { cn } from '@/lib/utils'

async function writeClipboard(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    // Clipboard access can be refused. Fall back to a hidden selection.
    const field = document.createElement('textarea')
    field.value = value
    field.style.position = 'fixed'
    field.style.opacity = '0'
    document.body.append(field)
    field.select()
    const copied = document.execCommand('copy')
    field.remove()
    return copied
  }
}

type Props = {
  /**
   * A JSON Pointer into the claude.ai export, or a line in a Claude Code
   * session file. The two archives address a node differently and the menu is
   * the same for both, so the format is chosen inside the two helpers.
   */
  reference: AnyReference
  /** Raw node behind the reference, offered as "JSON". */
  json?: () => unknown
  /**
   * The node as markdown. Where this is given it is the default action of the
   * button, because reading the words back is the common want.
   */
  text?: () => string
  label?: string
  className?: string
  size?: 'sm' | 'xs'
}

export function CopyReference({ reference, json, text, label, className, size = 'sm' }: Props) {
  const [copied, setCopied] = useState(false)

  // Nodes with no words of their own, such as a sign in record, fall back to
  // the reference for the button.
  const primary = text
    ? { value: text, what: 'Markdown', name: 'Copy markdown' }
    : { value: () => referenceLineOf(reference), what: 'Reference', name: 'Copy reference' }

  async function copy(value: string, what: string) {
    const ok = await writeClipboard(value)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
      toast.success(`${what} copied`, { description: value.slice(0, 120) })
    } else {
      // Leave the text on screen long enough to select by hand.
      toast.error('The clipboard refused the copy', { description: value, duration: 20000 })
    }
  }

  return (
    <div className={cn('inline-flex items-center', className)}>
      <Button
        variant="outline"
        size={size}
        className="rounded-r-none border-r-0"
        onClick={() => copy(primary.value(), primary.what)}
        title={`${primary.name}: ${reference.label}`}
      >
        {copied ? <Check className="text-emerald-500" /> : <Copy />}
        {label ?? primary.name}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size={size === 'xs' ? 'icon-xs' : 'icon-sm'}
            className="rounded-l-none"
            aria-label="Other reference formats"
          >
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {text && (
            <DropdownMenuItem onSelect={() => copy(text(), 'Markdown')}>Markdown</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => copy(referenceLineOf(reference), 'Reference')}>
            Agent reference
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(jqCommandOf(reference), 'jq command')}>
            jq command
          </DropdownMenuItem>
          {json && (
            <DropdownMenuItem onSelect={() => copy(JSON.stringify(json(), null, 2), 'JSON')}>
              JSON
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
