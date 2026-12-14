export const quotePolicy = Object.freeze({ min: 10, max: 500, visibility: 'public' });

export function normalizeQuote(text) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

// Offsets are UTF-16 positions in the text nodes of a reader block, with a
// newline for each explicit line break. Formatting tags consume no offsets.
export function quoteBlockText(node) {
  if (node.nodeType === 3 || node.type === 'text') return node.nodeValue ?? node.data ?? '';
  if ((node.tagName ?? node.name)?.toLowerCase() === 'br') return '\n';
  return Array.from(node.childNodes ?? node.children ?? [], quoteBlockText).join('');
}

export function quoteSelection(scope) {
  const selection = scope.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const locate = (node, offset) => {
    const element = node.nodeType === 1 ? node : node.parentElement;
    const block = element?.closest('[data-quote-block]');
    if (!block || !scope.contains(block)) return null;
    const before = scope.ownerDocument.createRange();
    before.selectNodeContents(block);
    before.setEnd(node, offset);
    return { block, point: { index: Number(block.dataset.quoteIndex), blockId: block.dataset.quoteBlock,
      paragraphId: block.dataset.quoteParagraph || undefined, offset: quoteBlockText(before.cloneContents()).length } };
  };
  const first = locate(range.startContainer, range.startOffset), last = locate(range.endContainer, range.endOffset);
  if (!first || !last) return null;
  const blocks = Array.from(scope.querySelectorAll('[data-quote-block]'));
  const start = blocks.indexOf(first.block), end = blocks.indexOf(last.block);
  const text = normalizeQuote(blocks.slice(start, end + 1).map((block, index) => {
    const raw = quoteBlockText(block);
    return raw.slice(index === 0 ? first.point.offset : 0, index === end - start ? last.point.offset : raw.length);
  }).join('\n'));
  return text ? { text, start: first.point, end: last.point } : null;
}
