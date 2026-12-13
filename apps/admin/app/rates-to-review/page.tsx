import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { readPool } from "@/lib/db";
import { loadRatesToReview } from "@/lib/rates-to-review";
import { requireStaff } from "@/lib/staff";

/**
 * Active rates whose host-written inclusion names a tourist service (Host
 * Agreement Annex B B.4.7): a spa treatment, an excursion, tickets, transport.
 * Sold with the room, those can make the booking a package holiday. Read
 * only: staff ask the host to take it out of the rate and sell it at the
 * hotel instead. A match can be a false alarm, so read the words.
 */
export default async function RatesToReviewPage() {
  await requireStaff();
  const rates = await loadRatesToReview(readPool());

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">Rates to review</h1>
        <p className="text-sm text-muted-foreground">
          Active rates whose own words mention a treatment, tour, ticket or transport. Rates may include meals, drinks
          and the hotel&apos;s own facilities, nothing else (Host Agreement, Annex B). If it really is a tourist
          service, ask the host to sell it at the hotel instead. {rates.length} to look at.
        </p>
      </div>

      {rates.length === 0 ? (
        <p className="text-muted-foreground">Nothing to review.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Property</TableHead>
              <TableHead>Room</TableHead>
              <TableHead>Rate</TableHead>
              <TableHead>What the rate includes</TableHead>
              <TableHead>Matched</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rates.map((r) => (
              <TableRow key={r.ratePlanId} className="align-top">
                <TableCell>{r.propertyName}</TableCell>
                <TableCell>{r.roomName}</TableCell>
                <TableCell>{r.rateName}</TableCell>
                <TableCell className="max-w-md whitespace-normal">{r.text}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {r.words.map((w) => (
                      <Badge key={w} variant="secondary">
                        {w}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
