import { DomUtils, parseDocument } from 'htmlparser2';

type Payload = { shareType: string; value?: string };

export function sharedNoteText(payloads: readonly Payload[]) {
  return [...new Set(payloads.flatMap(item => {
    if ((item.shareType !== 'text' && item.shareType !== 'url') || typeof item.value !== 'string') return [];
    const value = item.value.trim();
    return value ? [value] : [];
  }))].join('\n\n');
}

export function noteHtmlFromText(text: string) {
  return `<p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/\r\n?/g, '\n').replaceAll('\n', '<br>')}</p>`;
}

export function noteText(html: string) {
  type Node = ReturnType<typeof parseDocument>['children'][number];
  function visit(node: Node): string {
    if (DomUtils.isText(node)) return node.data;
    const name = DomUtils.isTag(node) ? node.name : '';
    if (name === 'br') return '\n';
    return (DomUtils.hasChildren(node) ? node.children.map(visit).join('') : '') +
      (['p', 'div', 'li', 'blockquote', 'h1', 'h2', 'h3'].includes(name) ? '\n' : '');
  }
  return parseDocument(html).children.map(visit).join('').trim();
}
