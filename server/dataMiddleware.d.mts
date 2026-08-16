import type { IncomingMessage, ServerResponse } from 'node:http'

export declare function dataMiddleware(options?: {
  root?: string
  claudeRoot?: string
  allowSetRoot?: boolean
}): (req: IncomingMessage, res: ServerResponse, next: () => void) => void
