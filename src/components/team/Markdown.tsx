'use client';

import React, { type ReactNode } from 'react';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';
import { openLink } from '@/lib/desktop/shell';

/** The desktop shell ignores links that leave the app, so there they are opened by hand. */
export function ExternalLink({ href, className, title, onClick, children }: { href: string; className?: string; title?: string; onClick?: () => void; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className={className}
      onClick={(event) => {
        onClick?.();
        if (!isNativeDesktop()) return;
        event.preventDefault();
        void openLink(href);
      }}
    >
      {children}
    </a>
  );
}

const INLINE = /`([^`\n]+)`|\*\*(.+?)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])|\[([^\]\n]+)\]\(\s*(https?:\/\/[^\s)]+)[^)\n]*\)|(https?:\/\/[^\s<>()\]]*[\w/#=&-])/g;

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const [whole, code, bold, italic, label, url, bare] = match;
    const key = match.index;
    if (code) nodes.push(<code key={key} className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[0.92em] text-stone-800">{code}</code>);
    else if (bold) nodes.push(<strong key={key} className="font-bold text-stone-900">{inline(bold)}</strong>);
    else if (italic) nodes.push(<em key={key}>{inline(italic)}</em>);
    else nodes.push(<ExternalLink key={key} href={url ?? bare} className="font-medium text-amber-800 underline decoration-amber-300 underline-offset-2 hover:decoration-amber-600">{label ?? bare}</ExternalLink>);
    last = match.index + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
const BULLET = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/;

/** Shows an answer written in Markdown. It builds elements, never HTML, so nothing in the text can run. */
export default function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    const key = at;
    if (!line.trim()) { at++; continue; }

    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      for (at++; at < lines.length && !/^\s*```/.test(lines[at]); at++) code.push(lines[at]);
      at++;
      blocks.push(<pre key={key} className="overflow-x-auto rounded-xl bg-stone-900 p-3 font-mono text-[11.5px] leading-relaxed text-stone-100">{code.join('\n')}</pre>);
      continue;
    }

    const heading = /^\s*(#{1,4})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      const big = heading[1].length < 3;
      blocks.push(React.createElement(big ? 'h3' : 'h4', { key, className: big ? 'pt-1 text-[15px] font-bold text-stone-900' : 'pt-0.5 text-[13px] font-bold text-stone-800' }, inline(heading[2])));
      at++;
      continue;
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { blocks.push(<hr key={key} className="border-stone-200" />); at++; continue; }

    if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[at + 1] ?? '')) {
      const head = cells(line);
      const rows: string[][] = [];
      for (at += 2; at < lines.length && lines[at].includes('|'); at++) rows.push(cells(lines[at]));
      blocks.push(
        <div key={key} className="overflow-x-auto rounded-xl border border-stone-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-stone-50 text-stone-600"><tr>{head.map((cell, index) => <th key={index} className="px-3 py-2 font-semibold">{inline(cell)}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => <tr key={index} className="border-t border-stone-100 align-top">{head.map((_, column) => <td key={column} className="px-3 py-2">{inline(row[column] ?? '')}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      const numbered = Boolean(bullet[1]);
      const items: Array<{ text: string; deep: boolean }> = [];
      const edge = line.search(/\S/);
      for (; at < lines.length; at++) {
        const next = BULLET.exec(lines[at]);
        if (next && (lines[at].search(/\S/) > edge + 1 || Boolean(next[1]) === numbered)) items.push({ text: next[2], deep: lines[at].search(/\S/) > edge + 1 });
        else if (!next && /^\s+\S/.test(lines[at]) && items.length) items[items.length - 1].text += ` ${lines[at].trim()}`;
        else break;
      }
      const List = numbered ? 'ol' : 'ul';
      blocks.push(
        <List key={key} start={numbered ? Number(bullet[1]) : undefined} className={`space-y-1 pl-5 ${numbered ? 'list-decimal' : 'list-disc'} marker:text-amber-600`}>
          {items.map((item, index) => <li key={index} className={item.deep ? 'ml-4 list-[circle]' : undefined}>{inline(item.text)}</li>)}
        </List>,
      );
      continue;
    }

    const quoted = /^\s*>/.test(line);
    const paragraph: string[] = [];
    do {
      paragraph.push(lines[at].replace(/^\s*>\s?/, '').trim());
      at++;
    } while (at < lines.length && lines[at].trim() && !/^\s*(?:```|#{1,4}\s)/.test(lines[at]) && !BULLET.test(lines[at]) && /^\s*>/.test(lines[at]) === quoted);
    blocks.push(quoted
      ? <blockquote key={key} className="border-l-4 border-amber-300 pl-3 text-stone-600">{inline(paragraph.join(' '))}</blockquote>
      : <p key={key}>{inline(paragraph.join(' '))}</p>);
  }
  return <div className="space-y-3 text-[13px] leading-relaxed text-stone-700 [overflow-wrap:anywhere]">{blocks}</div>;
}
