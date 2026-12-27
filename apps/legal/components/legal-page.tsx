import Link from "next/link";
import { DownloadButton } from "@/components/download-button";
import { VersionMenu } from "@/components/version-menu";
import { DOCUMENT_TITLES, type DocumentVersions, type Published } from "@/lib/published";
import { formatDay, renderText } from "@/lib/render";

export function LegalPage({ shown, versions }: { shown: Published; versions: DocumentVersions }) {
  const { html, headings } = renderText(shown.text);
  const { current, upcoming } = versions;
  const isUpcoming = upcoming.some((v) => v.id === shown.id);

  return (
    <div className="columns">
      <nav aria-label="Contents" className="contents">
        <ul>
          {headings.map((h) => (
            <li key={h.id}>
              <a href={`#${h.id}`}>{h.title}</a>
            </li>
          ))}
        </ul>
      </nav>
      <article>
        <h1>{DOCUMENT_TITLES[shown.document]}</h1>
        <p className="about">
          Version {shown.version}, from <time dateTime={shown.effectiveFrom}>{formatDay(shown.effectiveFrom)}</time>
        </p>
        <div className="actions">
          <DownloadButton />
          <VersionMenu shown={shown} versions={versions} />
        </div>
        {shown.id !== current?.id && (
          <p className="notice">
            {isUpcoming ? "This version isn't in force yet." : "This version was replaced."}{" "}
            {current && <Link href={`/${shown.document}`}>Read the current one</Link>}
          </p>
        )}
        {/* The converter escapes what is typed in the editor (lib/render.test.ts). */}
        <div className="text" dangerouslySetInnerHTML={{ __html: html }} />
      </article>
    </div>
  );
}
