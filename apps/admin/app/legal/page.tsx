import Link from "next/link";
import { LEGAL_DOCUMENT_LABELS, LEGAL_DOCUMENTS, listVersions } from "@openbookings/legal";
import { listDrafts, listReleases, type Release } from "@openbookings/legal/admin";
import { effectiveMoment } from "@openbookings/legal/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { readPool } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { NewDraftButton } from "./new-draft-button";
import { ReleaseActions } from "./release-actions";

const STATUS: Record<Release["status"], string> = { upcoming: "Upcoming", started: "In force since", withdrawn: "Withdrawn" };
const namesOf = (release: Release) => release.versions.map((v) => `${LEGAL_DOCUMENT_LABELS[v.document]} ${v.version}`).join(", ");

/** A release starts at midnight in Amsterdam, so a day and a half later it is the next day everywhere that counts. */
const dayAfter = (midnight: Date) => new Date(midnight.getTime() + 36 * 3_600_000).toISOString().slice(0, 10);

/** The four legal texts: what is in force, what is announced, and what is being written. */
export default async function LegalPage() {
  await requireStaff();
  const db = readPool();
  const [drafts, releases, ...versions] = await Promise.all([listDrafts(db), listReleases(db), ...LEGAL_DOCUMENTS.map((document) => listVersions(db, document))]);

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">Legal</h1>
          {drafts.length > 0 && (
            <Button asChild>
              <Link href="/legal/announce">Announce</Link>
            </Button>
          )}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Text</TableHead>
              <TableHead>In force</TableHead>
              <TableHead>Upcoming</TableHead>
              <TableHead>Drafts</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {LEGAL_DOCUMENTS.map((document, i) => {
              const current = versions[i]!.find((v) => v.status === "in_force");
              const upcoming = versions[i]!.find((v) => v.status === "upcoming");
              return (
                <TableRow key={document}>
                  <TableCell className="font-medium">{LEGAL_DOCUMENT_LABELS[document]}</TableCell>
                  <TableCell>{current?.version ?? "Not imported"}</TableCell>
                  <TableCell>{upcoming ? `${upcoming.version}, ${effectiveMoment(upcoming.effectiveAt, "en")}` : "–"}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-3">
                      {drafts
                        .filter((draft) => draft.document === document)
                        .map((draft) => (
                          <Link key={draft.id} href={`/legal/drafts/${draft.id}`} className="underline">
                            {draft.version}
                          </Link>
                        ))}
                      {current && <NewDraftButton document={document} />}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </section>

      {releases.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-semibold">Releases</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Texts</TableHead>
                <TableHead>Change</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Emails</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {releases.map((release) => (
                <TableRow key={release.id} className="align-top">
                  <TableCell>{namesOf(release)}</TableCell>
                  <TableCell className="capitalize">{release.changeType}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{STATUS[release.status]}</Badge> {effectiveMoment(release.effectiveAt, "en")}
                  </TableCell>
                  <TableCell>
                    <Emails release={release} />
                  </TableCell>
                  <TableCell>{release.status === "upcoming" && <ReleaseActions releaseId={release.id} names={namesOf(release)} editorial={release.changeType === "editorial"} from={dayAfter(release.effectiveAt)} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </div>
  );
}

function Emails({ release: { notices, failed } }: { release: Release }) {
  const counts = (["queued", "sent", "delivered"] as const).filter((status) => notices[status]).map((status) => `${notices[status]} ${status}`);
  if (counts.length === 0 && !notices.failed) return <>–</>;
  return (
    <>
      {counts.join(", ")}
      {notices.failed ? (
        <details className="text-destructive">
          <summary className="cursor-pointer">{notices.failed} failed</summary>
          {failed.map((email) => (
            <div key={email}>{email}</div>
          ))}
        </details>
      ) : null}
    </>
  );
}
