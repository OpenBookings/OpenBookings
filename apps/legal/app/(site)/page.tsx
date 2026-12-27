import { LEGAL_SLUGS } from "@openbookings/site-config/legal";
import Link from "next/link";
import { currentLegalFile, DOCUMENT_TITLES } from "@/lib/published";

export const dynamic = "force-dynamic";

export default async function Home() {
  const file = await currentLegalFile();
  return (
    <article>
      <h1>Legal</h1>
      <ul className="documents">
        {LEGAL_SLUGS.filter((slug) => file[slug]?.current).map((slug) => (
          <li key={slug}>
            <Link href={`/${slug}`}>{DOCUMENT_TITLES[slug]}</Link>
          </li>
        ))}
      </ul>
    </article>
  );
}
