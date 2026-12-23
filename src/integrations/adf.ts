export interface AdfNode {
  type: string;
  version?: number;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
}

export interface AdfDocument {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

export interface AdfSection {
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
  code?: string;
}

/** Build an Atlassian Document Format document for Jira Cloud v3 fields. */
export function buildAdf(sections: AdfSection[]): AdfDocument {
  const content: AdfNode[] = [];

  for (const section of sections) {
    if (section.heading) {
      content.push({
        type: 'heading',
        attrs: { level: 3 },
        content: [{ type: 'text', text: cleanText(section.heading) }],
      });
    }
    for (const paragraph of section.paragraphs ?? []) {
      const text = cleanText(paragraph);
      if (text) content.push({ type: 'paragraph', content: [{ type: 'text', text }] });
    }
    if (section.code) {
      content.push({
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: [{ type: 'text', text: section.code }],
      });
    }
    if (section.bullets && section.bullets.length > 0) {
      const items = section.bullets.map((bullet) => cleanText(bullet)).filter((bullet) => bullet.length > 0);
      if (items.length > 0) {
        content.push({
          type: 'bulletList',
          content: items.map((item) => ({
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: item }] }],
          })),
        });
      }
    }
  }

  if (content.length === 0) {
    content.push({ type: 'paragraph', content: [{ type: 'text', text: 'No details were recorded.' }] });
  }
  return { type: 'doc', version: 1, content };
}

export function adfToText(document: AdfDocument): string {
  const lines: string[] = [];
  const visit = (node: AdfNode): void => {
    if (node.text) {
      lines.push(node.text);
      return;
    }
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock' || node.type === 'listItem') {
      const parts: string[] = [];
      collectText(node, parts);
      if (parts.length > 0) lines.push(parts.join(''));
      return;
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(document as unknown as AdfNode);
  return lines.join('\n');
}

function collectText(node: AdfNode, parts: string[]): void {
  if (node.text) {
    parts.push(node.text);
    return;
  }
  for (const child of node.content ?? []) collectText(child, parts);
}

function cleanText(value: string): string {
  return value.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').replace(/\n+/g, ' ').trim();
}
