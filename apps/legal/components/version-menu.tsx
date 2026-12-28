import Link from "next/link";
import type { DocumentVersions, Published } from "@/lib/published";
import { formatDay } from "@/lib/render";

/** Every published version of a document. Works without JavaScript. */
export function VersionMenu({ shown, versions }: { shown: Published; versions: DocumentVersions }) {
  if (versions.all.length < 2) return null;
  return (
    <details className="versions">
      <summary>Other versions</summary>
      <ul>
        {versions.all.map((v) => (
          <li key={v.id}>
            <Link
              href={v.id === versions.current?.id ? `/${v.document}` : `/${v.document}/v/${v.version}`}
              aria-current={v.id === shown.id ? "page" : undefined}
            >
              {v.version} <span>from {formatDay(v.effectiveFrom)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
