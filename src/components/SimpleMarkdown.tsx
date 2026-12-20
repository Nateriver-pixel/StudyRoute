import type { ReactNode } from "react";

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={i} className="font-black text-slate-900 dark:text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[11px]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{tok}</span>;
  });
}

export function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      nodes.push(
        <pre
          key={`code_${i}`}
          className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto my-2"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (/^###\s+/.test(line)) {
      nodes.push(
        <h4
          key={`h3_${i}`}
          className="text-xs font-black text-indigo-600 dark:text-indigo-400 mt-3 mb-1"
        >
          {renderInlineMarkdown(line.replace(/^###\s+/, ""))}
        </h4>,
      );
      i += 1;
      continue;
    }
    if (/^##\s+/.test(line)) {
      nodes.push(
        <h3
          key={`h2_${i}`}
          className="text-xs font-black text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-700 pb-0.5 mt-3 mb-1.5"
        >
          {renderInlineMarkdown(line.replace(/^##\s+/, ""))}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (/^#\s+/.test(line)) {
      nodes.push(
        <h2
          key={`h1_${i}`}
          className="text-sm font-black text-slate-900 dark:text-white mt-2 mb-1.5"
        >
          {renderInlineMarkdown(line.replace(/^#\s+/, ""))}
        </h2>,
      );
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      nodes.push(
        <ul key={`ul_${i}`} className="list-disc pl-4 space-y-0.5 my-1">
          {items.map((item, idx) => (
            <li key={idx} className="text-xs leading-relaxed">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      nodes.push(
        <ol key={`ol_${i}`} className="list-decimal pl-4 space-y-0.5 my-1">
          {items.map((item, idx) => (
            <li key={idx} className="text-xs leading-relaxed">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    if (line.trim() === "") {
      nodes.push(<div key={`sp_${i}`} className="h-1.5" />);
      i += 1;
      continue;
    }

    nodes.push(
      <p key={`p_${i}`} className="text-xs leading-relaxed">
        {renderInlineMarkdown(line)}
      </p>,
    );
    i += 1;
  }

  return (
    <div className="space-y-0.5 text-slate-700 dark:text-slate-200">
      {nodes}
    </div>
  );
}
