"use client";

import { useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
import { PageHeader } from "@/components/dashboard/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import Image from "next/image";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import posthog from "posthog-js";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArchiveIcon,
  BedDoubleIcon,
  GripVerticalIcon,
  ImageIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { isUnlinkedRoom, type ManagedRooms } from "@/lib/apps/managed-view";
import { archiveRoom, createRoom, reorderRooms, setRoomPublished } from "../_lib/actions";
import { roomSummary } from "../_lib/derive";
import type { RoomsIndexData } from "../_lib/query";
import type { RoomListItem } from "../_lib/types";
import { runAction } from "@/lib/run-action";

const roomHref = (id: string) => `/dashboard/listings/rooms/${id}`;

/**
 * The entry point to the room editor, and the one place room order is set:
 * the order here is the order of the carousel on the guest page.
 *
 * Reordering is drag and drop, with Move up / Move down in the row menu as
 * the keyboard route. Either way the new order is written on drop, and put
 * back if the write is refused.
 */
export function RoomsIndex({
  data,
  managed = null,
}: {
  data: RoomsIndexData;
  /** Set while SiteMinder runs the hotel's rates: a published room it hasn't linked is not on sale. */
  managed?: ManagedRooms | null;
}) {
  const router = useRouter();
  const [rooms, setRooms] = React.useState(data.rooms);
  const [creating, setCreating] = React.useState(false);
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [archiving, setArchiving] = React.useState<RoomListItem | null>(null);
  const { canEdit } = useEditAccess();

  // A refresh after any write hands down a new list; it wins over local order.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  React.useEffect(() => setRooms(data.rooms), [data.rooms]);

  async function addRoom() {
    setCreating(true);
    const outcome = await runAction(() => createRoom(data.property.id));
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      setCreating(false);
      toast.error("Could not add a room type", { description: result.error });
      return;
    }
    posthog.capture("room_created");
    router.push(roomHref(result.roomId));
  }

  async function persistOrder(next: RoomListItem[], previous: RoomListItem[]) {
    setRooms(next);
    const outcome = await runAction(() =>
      reorderRooms(
        data.property.id,
        next.map((r) => r.id),
      ),
    );
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      setRooms(previous);
      toast.error("Order not saved", { description: result.error });
      return;
    }
    posthog.capture("rooms_reordered");
    router.refresh();
  }

  function move(index: number, to: number) {
    if (to < 0 || to >= rooms.length || to === index) return;
    const next = [...rooms];
    const [item] = next.splice(index, 1);
    next.splice(to, 0, item);
    void persistOrder(next, rooms);
  }

  if (rooms.length === 0) {
    return (
      <div className="flex flex-1 flex-col gap-4 px-4 lg:px-6">
        <PageHeader title="Rooms" />
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BedDoubleIcon />
            </EmptyMedia>
            <EmptyTitle>No room types yet</EmptyTitle>
            <EmptyDescription>Add the rooms you sell, with their photos and rates.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <ViewOnlyHint>
              <Button size="sm" onClick={addRoom} disabled={creating || !canEdit}>
                {creating ? <Spinner /> : <PlusIcon />}
                Add room type
              </Button>
            </ViewOnlyHint>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 px-4 lg:px-6">
      <PageHeader
        title="Rooms"
        description={
          canEdit ? "Guests see your rooms in this order. Drag a row to move it." : "Guests see your rooms in this order."
        }
        actions={
          <ViewOnlyHint>
            <Button size="sm" onClick={addRoom} disabled={creating || !canEdit}>
              {creating ? <Spinner /> : <PlusIcon />}
              Add room type
            </Button>
          </ViewOnlyHint>
        }
      />

      <div className="overflow-hidden rounded-xl border">
        <Table>
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead className="w-8">
                <span className="sr-only">Order</span>
              </TableHead>
              <TableHead>Room type</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Active rates</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rooms.map((room, index) => (
              <TableRow
                key={room.id}
                draggable={canEdit}
                onDragStart={(e) => {
                  setDragId(room.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setDragId(null)}
                onDragOver={(e) => {
                  if (!dragId || dragId === room.id) return;
                  e.preventDefault();
                  // Reorder live while dragging, so the drop lands where it looks.
                  const from = rooms.findIndex((r) => r.id === dragId);
                  if (from === -1 || from === index) return;
                  const next = [...rooms];
                  const [item] = next.splice(from, 1);
                  next.splice(index, 0, item);
                  setRooms(next);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragId(null);
                  if (rooms.map((r) => r.id).join() !== data.rooms.map((r) => r.id).join()) {
                    void persistOrder(rooms, data.rooms);
                  }
                }}
                className={cn(dragId === room.id && "opacity-50")}
              >
                <TableCell className="text-muted-foreground">
                  {canEdit ? <GripVerticalIcon className="size-4 cursor-grab" aria-hidden /> : null}
                </TableCell>
                <TableCell>
                  <Link
                    href={roomHref(room.id)}
                    className="flex items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted">
                      {room.coverUrl ? (
                        <Image src={room.coverUrl} alt="" fill sizes="48px" className="object-cover" />
                      ) : (
                        <ImageIcon className="size-4 text-muted-foreground" aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{room.name}</span>
                      <span className="block truncate text-muted-foreground text-sm">
                        {roomSummary(room.sizeM2, room.beds, room.legacyBedLabel) || "Size and beds not set"}
                      </span>
                    </span>
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular-nums">{room.units}</TableCell>
                <TableCell className="text-right tabular-nums">{room.activeRates}</TableCell>
                <TableCell>
                  {room.status === "published" && isUnlinkedRoom(room.id, managed) ? (
                    <div className="flex flex-col gap-0.5">
                      <StatusBadge tone="attention">Not on sale</StatusBadge>
                      <span className="text-muted-foreground text-xs">Not linked in SiteMinder yet</span>
                    </div>
                  ) : (
                    <StatusBadge tone={room.status === "published" ? "positive" : "neutral"}>
                      {room.status === "published" ? "Published" : "Draft"}
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${room.name}`}>
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => router.push(roomHref(room.id))}>
                        <PencilIcon />
                        {canEdit ? "Edit" : "View"}
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={!canEdit || index === 0} onSelect={() => move(index, index - 1)}>
                        <ArrowUpIcon />
                        Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={!canEdit || index === rooms.length - 1}
                        onSelect={() => move(index, index + 1)}
                      >
                        <ArrowDownIcon />
                        Move down
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" disabled={!canEdit} onSelect={() => setArchiving(room)}>
                        <ArchiveIcon />
                        Archive
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ArchiveRoomDialog room={archiving} onClose={() => setArchiving(null)} />
    </div>
  );
}

/**
 * Archive is a soft delete, and it is refused while bookings still hold the
 * room. The refusal is not a dead end: the dialog turns into an offer to
 * unpublish, which stops new sales and leaves the booked guests alone.
 */
function ArchiveRoomDialog({
  room,
  onClose,
  onArchived,
}: {
  room: Pick<RoomListItem, "id" | "name" | "status"> | null;
  onClose: () => void;
  onArchived?: () => void;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [blocked, setBlocked] = React.useState<string | null>(null);

  React.useEffect(() => {
    // A fresh dialog for each room, never the last one's refusal.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (room) setBlocked(null);
  }, [room]);

  async function archive() {
    if (!room) return;
    setPending(true);
    const outcome = await runAction(() => archiveRoom(room.id), { onSettled: () => setPending(false) });
    const result = outcome.ok ? outcome.value : ({ ok: false, code: undefined, error: outcome.message } as const);
    if (!result.ok) {
      if (result.code === "future_bookings") setBlocked(result.error);
      else toast.error("Not archived", { description: result.error });
      return;
    }
    posthog.capture("room_archived");
    toast.success("Room type archived", { description: `${room.name} is no longer listed.` });
    onClose();
    onArchived?.();
    router.refresh();
  }

  async function unpublish() {
    if (!room) return;
    setPending(true);
    const outcome = await runAction(() => setRoomPublished(room.id, false), { onSettled: () => setPending(false) });
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      toast.error("Not unpublished", { description: result.error });
      return;
    }
    posthog.capture("room_unpublished");
    toast.success("Room type unpublished", { description: "Guests can no longer book it." });
    onClose();
    router.refresh();
  }

  return (
    <AlertDialog open={room !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {blocked ? "This room cannot be archived yet" : `Archive ${room?.name ?? "this room type"}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {blocked ??
              "Guests will no longer see it, and it leaves Rates & Availability. Past bookings keep it on record."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{blocked ? "Close" : "Cancel"}</AlertDialogCancel>
          {!blocked && (
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(e) => {
                // Stay open: the answer may be a refusal the host needs to read.
                e.preventDefault();
                void archive();
              }}
            >
              {pending && <Spinner />}
              Archive
            </AlertDialogAction>
          )}
          {blocked && room?.status === "published" && (
            <AlertDialogAction
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                void unpublish();
              }}
            >
              {pending && <Spinner />}
              Unpublish instead
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
