/**
 * Atlassian Document Format helpers: building Ripple's alert comments and
 * flattening ADF (comment bodies, descriptions) to plain text.
 */

import type { AlertType, CommentDetail } from './types';

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

const BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'blockquote',
  'codeBlock',
  'panel',
  'tableRow',
  'rule',
]);

/** Flattens ADF (or a plain string) to text. Unknown shapes yield ''. */
export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (node === null || typeof node !== 'object') return '';
  const n = node as AdfNode;
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') return String(n.attrs?.text ?? '');
  if (n.type === 'inlineCard') return String(n.attrs?.url ?? '');
  const inner = (n.content ?? []).map(adfToText).join('');
  return BLOCK_TYPES.has(n.type) ? `${inner}\n` : inner;
}

const TYPE_LABEL: Record<AlertType, string> = {
  blocked: 'is blocked',
  slip: 'has a schedule change that affects this item',
  stale: 'has gone quiet',
  notScheduled: 'is not scheduled yet',
  delivered: 'is done',
  recovered: 'is back on track',
  impact: 'changed in a way that may affect this item',
  possibleImpact: 'may have changed something this item needs',
};

export interface AlertCommentInput {
  ownerAccountId: string;
  upstreamKey: string | null;
  type: AlertType;
  summary: string;
  detail: CommentDetail;
}

/**
 * The comment posted on a downstream issue. In 'minimal' mode it reveals only
 * the upstream key and the kind of change (NFR1); details live in the panel,
 * which checks the viewer's permissions.
 */
export function alertCommentAdf(input: AlertCommentInput): AdfDoc {
  const subject = input.upstreamKey ?? 'Upstream work';
  const body =
    input.detail === 'full'
      ? ` Ripple: ${input.summary}`
      : ` Ripple: ${subject} ${TYPE_LABEL[input.type]}.`;
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { id: input.ownerAccountId } },
          { type: 'text', text: body },
          { type: 'text', text: ' See the Ripple panel on this work item for details.' },
        ],
      },
    ],
  };
}

export function textToAdf(text: string): AdfDoc {
  return {
    type: 'doc',
    version: 1,
    content: text.split(/\n{2,}/).map((para) => ({
      type: 'paragraph',
      content: para ? [{ type: 'text', text: para }] : [],
    })),
  };
}
