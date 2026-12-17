"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RiAddLine,
  RiArrowLeftLine,
  RiAttachment2,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEditLine,
  RiFileTextLine,
  RiGroupLine,
  RiInboxLine,
  RiInformationLine,
  RiKey2Line,
  RiLockLine,
  RiLogoutBoxRLine,
  RiMailLine,
  RiMessage3Line,
  RiSendPlane2Line,
  RiShieldKeyholeLine,
  RiUserAddLine,
  RiUserLine,
} from "@/lib/icons";

import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Counter } from "@workspace/ui/components/base/badges/counter";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Drawer, DrawerBody } from "@workspace/ui/components/base/drawer/drawer";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { SegmentedControl, SegmentedControlItem } from "@workspace/ui/components/base/segmented-control/segmented-control";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { formatDate, initials } from "@workspace/shared/format";
import { api, ApiError, type ConnectConversationRow } from "@workspace/api-client/client";
import { cx } from "@workspace/ui/utils/cx";

import { useAuth } from "@/stores/auth-store";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  decryptBytes,
  decryptMeta,
  decryptText,
  encryptBytes,
  encryptText,
  setupDevice,
  storedDevice,
  type Recipient,
  type StoredDevice,
} from "../crypto";

const MAX_ATTACHMENT_BYTES = 512 * 1024;

const AVATAR_TINTS = ["blue", "lime", "pink", "neutral"] as const;
type AvatarTint = (typeof AVATAR_TINTS)[number];

function avatarTint(name: string): AvatarTint {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 9973;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

function fail(err: unknown, fallback: string) {
  toast.error(err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback);
}

function conversationTitle(conv: ConnectConversationRow, myUserId: string): string {
  if (conv.kind === "group") return conv.name?.trim() || "Group conversation";
  const other = conv.members.find((m) => m.user_id !== myUserId);
  return other?.name ?? "Direct conversation";
}

function parsePayload(text: string): { subject?: string; body: string } {
  try {
    const parsed = JSON.parse(text) as { subject?: unknown; body?: unknown };
    if (typeof parsed.body === "string") {
      return { subject: typeof parsed.subject === "string" ? parsed.subject : undefined, body: parsed.body };
    }
  } catch {
    // Plain-text payload from another client version: show as-is.
  }
  return { body: text };
}

function dayKey(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toDateString();
}

function messageTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function ConversationAvatar({
  conversation,
  myUserId,
  size = "md",
}: {
  conversation: ConnectConversationRow;
  myUserId: string;
  size?: "md" | "lg";
}) {
  const title = conversationTitle(conversation, myUserId);
  if (conversation.kind === "group") {
    return (
      <span
        aria-hidden
        className={cx(
          "flex shrink-0 items-center justify-center rounded-full bg-avatar-neutral-background text-text-secondary",
          size === "lg" ? "size-9" : "size-8",
        )}
      >
        <RiGroupLine className="size-4" aria-hidden />
      </span>
    );
  }
  return <Avatar size={size} color={avatarTint(title)} initials={initials(title)} />;
}

export function ConnectView() {
  const user = useAuth((state) => state.user);
  const myUserId = user?.userId ?? "";
  const queryClient = useQueryClient();
  const [device, setDevice] = useState<StoredDevice | null>(null);
  const [deviceChecked, setDeviceChecked] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [newConversationOpen, setNewConversationOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const conversationFade = useScrollFade();

  useEffect(() => {
    setDevice(storedDevice());
    setDeviceChecked(true);
  }, []);

  // Live inbox: poll while the tab is visible so incoming messages and
  // conversations appear without a manual reload (refetchIntervalInBackground
  // stays off, so a hidden tab stops polling).
  const conversations = useQuery({
    queryKey: ["connect/conversations"],
    queryFn: () => api.connectConversations(),
    refetchInterval: 15_000,
  });
  const meeting = useQuery({ queryKey: ["connect/meeting"], queryFn: () => api.connectMeetingStatus() });

  const rows = conversations.data?.data ?? [];
  const selected = rows.find((r) => r.id === selectedId) ?? null;
  const filtered = useMemo(
    () =>
      rows.filter((r) =>
        conversationTitle(r, myUserId).toLowerCase().includes(search.trim().toLowerCase()),
      ),
    [rows, search, myUserId],
  );

  const setup = useMutation({
    mutationFn: () => setupDevice((body) => api.registerConnectDevice(body).then((r) => r.data)),
    onSuccess: (stored) => {
      setDevice(stored);
      toast.success("Encryption set up on this device.");
    },
    onError: (err) => fail(err, "Unable to set up encryption on this device"),
  });

  const revoke = useMutation({
    mutationFn: () => api.revokeConnectDevice(device?.deviceId ?? ""),
    onSuccess: () => {
      localStorage.removeItem("myhrms-connect-device-v1");
      setDevice(null);
      void queryClient.invalidateQueries({ queryKey: ["connect"] });
      toast.success("Device revoked. It will not receive new encrypted messages.");
    },
    onError: (err) => fail(err, "Unable to revoke device"),
  });

  const openNewConversation = () => setNewConversationOpen(true);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        eyebrow="Encrypted workspace"
        title="Connect"
        description="End-to-end encrypted mail and chat. The server stores ciphertext only — content is encrypted on your device before sending."
        actions={
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openNewConversation}>
            New conversation
          </Button>
        }
      />

      {deviceChecked && !device && (
        <SectionCard>
          <div className="flex flex-wrap items-center gap-4 p-5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-background-secondary-default text-foreground-icon-secondary">
              <RiShieldKeyholeLine className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-title-3-semibold text-text-primary">Set up encryption on this device</h2>
              <p className="mt-0.5 max-w-2xl text-body-2-regular text-text-secondary">
                Connect creates a device key pair in this browser. The private key never leaves the
                device; only the public key is registered with the server. Clearing this
                browser&apos;s storage removes access to past messages on this device — there is no
                server-side recovery.
              </p>
            </div>
            <Button variant="primary" size="small" disabled={setup.isPending} onClick={() => setup.mutate()}>
              {setup.isPending ? "Setting up…" : "Set up this device"}
            </Button>
          </div>
        </SectionCard>
      )}

      {device && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border-button-default bg-background-primary-default px-4 py-3 shadow-card">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-background-secondary-default text-foreground-icon-secondary">
            <RiLockLine className="size-4" aria-hidden />
          </span>
          <p className="min-w-0 flex-1 text-body-2-regular text-text-secondary">
            <span className="text-body-2-medium text-text-primary">End-to-end encrypted.</span>{" "}
            The server stores ciphertext only.
          </p>
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-background-secondary-default px-2.5 py-1 text-caption-1-regular text-text-secondary">
            <RiKey2Line className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate font-mono">{device.fingerprint.slice(0, 16)}…</span>
          </span>
          <Button variant="ghost" size="xs" onClick={() => setConfirmRevoke(true)}>
            Revoke device
          </Button>
        </div>
      )}

      {meeting.data && !meeting.data.data.available && (
        <p className="flex items-start gap-2 text-caption-1-regular text-text-tertiary">
          <RiInformationLine className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>Meetings are unavailable on this deployment: {meeting.data.data.reason}</span>
        </p>
      )}

      <div className="grid h-[calc(100dvh-17rem)] min-h-[24rem] min-w-0 overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default shadow-card lg:h-[calc(100dvh-18rem)] lg:min-h-[32rem] lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        {/* Conversation rail. On phones it and the thread share the card, so
            opening a conversation swaps the list out instead of stacking. */}
        <aside
          className={cx(
            "flex min-h-0 flex-col border-b border-separator-border lg:border-b-0 lg:border-e",
            selected ? "hidden lg:flex" : "flex",
          )}
        >
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-title-3-semibold text-text-primary">Conversations</h2>
              {rows.length > 0 && <Counter>{rows.length}</Counter>}
            </div>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiAddLine}
              aria-label="New conversation"
              onClick={openNewConversation}
            />
          </div>
          <div className="px-4 pb-3">
            <SearchField
              aria-label="Search conversations"
              placeholder="Search conversations"
              value={search}
              onChange={setSearch}
              size="small"
              shape="rounded"
            />
          </div>
          <div className="relative min-h-0 flex-1">
            <div onScroll={conversationFade.onScroll} className="h-full overflow-y-auto overscroll-contain">
              {conversations.isError ? (
                <ErrorState
                  title="Unable to load conversations"
                  retry={
                    <Button variant="secondary" size="small" onClick={() => void conversations.refetch()}>
                      Retry
                    </Button>
                  }
                />
              ) : conversations.isPending ? (
                <div className="flex flex-col gap-3 p-4">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3">
                      <Skeleton className="size-8 shrink-0 rounded-full" />
                      <div className="flex flex-1 flex-col gap-1.5">
                        <Skeleton shape="text" className="w-2/3" />
                        <Skeleton shape="text" className="w-1/3" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <EmptyState
                  className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center"
                  icon={RiInboxLine}
                  title={rows.length === 0 ? "No conversations yet" : "No matches"}
                  body={
                    rows.length === 0
                      ? device
                        ? "Start a direct conversation or create a group."
                        : "Set up encryption on this device first."
                      : "Try a different name."
                  }
                />
              ) : (
                <ul className="flex flex-col gap-0.5 p-2">
                  {filtered.map((conv) => {
                    const active = selected?.id === conv.id;
                    return (
                      <li key={conv.id}>
                        <button
                          type="button"
                          aria-current={active || undefined}
                          className={cx(
                            "relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-start outline-none transition-colors",
                            active ? "bg-background-secondary-default" : "hover:bg-background-secondary-hover",
                            "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                          )}
                          onClick={() => setSelectedId(conv.id)}
                        >
                          {active && (
                            <span aria-hidden className="absolute inset-y-2.5 start-0 w-0.5 rounded-full bg-accent-500" />
                          )}
                          <ConversationAvatar conversation={conv} myUserId={myUserId} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body-2-medium text-text-primary">
                              {conversationTitle(conv, myUserId)}
                            </span>
                            <span className="block truncate text-caption-1-regular text-text-tertiary">
                              {conv.kind === "group" ? `${conv.members.length} members` : "Direct chat"}
                              {` · ${formatDate(conv.updated_at)}`}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <ScrollFade progress={conversationFade.progress} />
          </div>
        </aside>

        {/* Thread */}
        {selected ? (
          <Thread
            conversation={selected}
            myUserId={myUserId}
            device={device}
            onBack={() => setSelectedId(null)}
            onShowDetails={() => setDetailsOpen(true)}
            onSent={() => void queryClient.invalidateQueries({ queryKey: ["connect/conversations"] })}
          />
        ) : (
          <section className="hidden min-h-0 flex-col lg:flex">
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-14 text-center">
              <span className="flex size-14 items-center justify-center rounded-2xl bg-background-secondary-default">
                <RiLockLine className="size-6 text-foreground-icon-tertiary" aria-hidden />
              </span>
              <div>
                <p className="text-title-3-semibold text-text-primary">Your secure inbox</p>
                <p className="mt-1 max-w-sm text-body-2-regular text-text-secondary">
                  Choose a conversation to read encrypted messages, or start a new one.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openNewConversation}>
                  New conversation
                </Button>
                {deviceChecked && !device && (
                  <Button variant="secondary" size="small" disabled={setup.isPending} onClick={() => setup.mutate()}>
                    {setup.isPending ? "Setting up…" : "Set up this device"}
                  </Button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Details */}
        {selected ? (
          <Details conversation={selected} myUserId={myUserId} device={device} />
        ) : (
          <aside className="hidden min-h-0 flex-col border-separator-border xl:flex xl:border-s">
            <div className="border-b border-separator-border px-4 py-3">
              <h2 className="text-title-3-semibold text-text-primary">Details</h2>
              <p className="text-caption-1-regular text-text-tertiary">Members and shared files.</p>
            </div>
            <div className="flex flex-1 flex-col justify-center">
              <EmptyState
                icon={RiLockLine}
                title="No conversation selected"
                body="Pick a conversation to see its members and shared encrypted files."
              />
            </div>
          </aside>
        )}
      </div>

      {/* Phones and tablets have no third column: details open as a sheet. */}
      <Drawer
        placement="bottom"
        isOpen={detailsOpen}
        onOpenChange={setDetailsOpen}
        aria-label="Conversation details"
      >
        <DrawerBody>
          {selected && (
            <Details conversation={selected} myUserId={myUserId} device={device} sheet />
          )}
        </DrawerBody>
      </Drawer>

      <Modal isOpen={newConversationOpen} onOpenChange={setNewConversationOpen} size="lg">
        <ModalHeader
          icon={RiMessage3Line}
          title="New conversation"
          description="Start a direct chat, or bring several people into one encrypted group."
        />
        <NewConversation
          deviceReady={device !== null}
          onCreated={(id) => {
            setSelectedId(id);
            setNewConversationOpen(false);
            void queryClient.invalidateQueries({ queryKey: ["connect/conversations"] });
          }}
        />
      </Modal>

      <ConfirmDialog
        open={confirmRevoke}
        title="Revoke this device?"
        description="This device will no longer receive new encrypted messages or attachment keys. Existing messages already wrapped for it stay readable only on this browser profile."
        confirmLabel="Revoke device"
        onConfirm={() => {
          revoke.mutate();
          setConfirmRevoke(false);
        }}
        onCancel={() => setConfirmRevoke(false)}
      />
    </div>
  );
}

async function recipientsFor(conversation: ConnectConversationRow, device: StoredDevice | null): Promise<Recipient[]> {
  const perMember = await Promise.all(
    conversation.members.map(async (m) => {
      const res = await api.connectUserDevices(m.user_id);
      return { member: m, devices: res.data };
    }),
  );
  const missing = perMember.find((p) => p.devices.length === 0);
  if (missing) {
    throw new Error(`${missing.member.name} hasn't set up Connect on any active device yet.`);
  }
  if (!device) throw new Error("Set up encryption on this device first.");
  const mine = perMember.find((p) => p.devices.some((d) => d.id === device.deviceId));
  if (!mine) {
    throw new Error("This device is not registered (it may have been revoked). Set up this device again to send.");
  }
  return perMember.flatMap((p) =>
    p.devices.map((d) => ({ user_id: d.user_id, device_id: d.id, public_key_jwk: d.public_key_jwk })),
  );
}

function NewConversation({
  deviceReady,
  onCreated,
}: {
  deviceReady: boolean;
  onCreated: (id: string) => void;
}) {
  const directory = useQuery({ queryKey: ["connect/directory"], queryFn: () => api.connectDirectory() });
  const people = directory.data?.data ?? [];
  const [directId, setDirectId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState<string[]>([]);
  const memberFade = useScrollFade();

  const create = useMutation({
    mutationFn: (body: Parameters<typeof api.createConnectConversation>[0]) =>
      api.createConnectConversation(body).then((r) => r.data),
    onSuccess: (conv) => {
      toast.success("Conversation created.");
      onCreated(conv.id);
    },
    onError: (err) => fail(err, "Unable to create conversation"),
  });

  const directPerson = people.find((p) => p.user_id === directId) ?? null;

  const toggleMember = (userId: string) =>
    setGroupMembers((prev) => (prev.includes(userId) ? prev.filter((u) => u !== userId) : [...prev, userId]));

  return (
    <ModalBody className="flex flex-col gap-4">
      {!deviceReady && (
        <p className="rounded-xl bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary">
          Set up encryption on this device before starting a conversation.
        </p>
      )}

      <section className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4">
        <div className="flex items-start gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background-secondary-default text-foreground-icon-secondary">
            <RiUserLine className="size-4" aria-hidden />
          </span>
          <div>
            <h3 className="text-body-medium text-text-primary">Direct chat</h3>
            <p className="text-caption-1-regular text-text-tertiary">
              One-to-one, encrypted for both of your devices.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            className="min-w-48 flex-1"
            aria-label="Person"
            placeholder="Choose a person"
            selectedKey={directId ?? undefined}
            onSelectionChange={(key) => setDirectId(key ? String(key) : null)}
          >
            {people.map((p) => (
              <SelectItem key={p.user_id} id={p.user_id}>
                {p.has_device ? p.name : `${p.name} (not set up)`}
              </SelectItem>
            ))}
          </Select>
          <Button
            variant="primary"
            size="small"
            disabled={!deviceReady || !directPerson || create.isPending}
            onClick={() => directPerson && create.mutate({ kind: "direct", other_user_id: directPerson.user_id })}
          >
            Start chat
          </Button>
        </div>
        {directPerson && !directPerson.has_device && (
          <p className="text-caption-1-regular text-text-tertiary">
            {directPerson.name} hasn&apos;t set up Connect yet, so messages can&apos;t be encrypted for
            them.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4">
        <div className="flex items-start gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background-secondary-default text-foreground-icon-secondary">
            <RiGroupLine className="size-4" aria-hidden />
          </span>
          <div>
            <h3 className="text-body-medium text-text-primary">Group conversation</h3>
            <p className="text-caption-1-regular text-text-tertiary">
              One thread for several people; every member needs a device.
            </p>
          </div>
        </div>
        <Input
          label="Group name (optional)"
          value={groupName}
          onChange={setGroupName}
          placeholder="e.g. March release"
        />
        <div className="flex flex-col gap-2">
          <p className="text-body-2-medium text-text-secondary">Members</p>
          {directory.isPending ? (
            <Skeleton shape="text" className="w-2/3" />
          ) : people.length === 0 ? (
            <p className="text-caption-1-regular text-text-tertiary">No people to add yet.</p>
          ) : (
            <div className="relative overflow-hidden rounded-xl border border-separator-border">
              <div onScroll={memberFade.onScroll} className="flex max-h-44 flex-col overflow-y-auto overscroll-contain p-1">
                {people.map((p) => (
                  <Checkbox
                    key={p.user_id}
                    isSelected={groupMembers.includes(p.user_id)}
                    onChange={() => toggleMember(p.user_id)}
                    className="w-full rounded-lg px-2 py-1.5 hover:bg-background-secondary-hover"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Avatar size="sm" color={avatarTint(p.name)} initials={initials(p.name)} />
                      <span className="truncate">{p.name}</span>
                      {!p.has_device && (
                        <Chip variant="caption" color="neutral">
                          Not set up
                        </Chip>
                      )}
                    </span>
                  </Checkbox>
                ))}
              </div>
              <ScrollFade progress={memberFade.progress} />
            </div>
          )}
          {groupMembers.length > 0 && (
            <p className="text-caption-1-regular text-text-tertiary">
              {groupMembers.length} selected
            </p>
          )}
        </div>
        {directory.isError && (
          <p className="text-caption-1-regular text-text-error-primary">Unable to load the people directory.</p>
        )}
        <div className="flex justify-end">
          <Button
            variant="secondary"
            size="small"
            disabled={!deviceReady || groupMembers.length === 0 || create.isPending}
            onClick={() =>
              create.mutate({ kind: "group", member_user_ids: groupMembers, name: groupName.trim() || null })
            }
          >
            Create group
          </Button>
        </div>
      </section>
    </ModalBody>
  );
}

type DecryptedPayload = { subject?: string; body: string } | null;

function Thread({
  conversation,
  myUserId,
  device,
  onBack,
  onShowDetails,
  onSent,
}: {
  conversation: ConnectConversationRow;
  myUserId: string;
  device: StoredDevice | null;
  onBack: () => void;
  onShowDetails: () => void;
  onSent: () => void;
}) {
  const queryClient = useQueryClient();
  const title = conversationTitle(conversation, myUserId);
  const messages = useQuery({
    queryKey: ["connect/messages", conversation.id],
    queryFn: () => api.connectMessages(conversation.id),
    // New messages arrive from other devices: poll the open thread so the
    // conversation stays live without pressing reload.
    refetchInterval: 10_000,
  });
  const [decrypted, setDecrypted] = useState<Record<string, DecryptedPayload>>({});
  // Cache of already decrypted messages: polling refetches the thread every
  // few seconds, and re-decrypting every message each time would be wasteful.
  const decryptedRef = useRef<Record<string, DecryptedPayload>>({});
  const decryptedDeviceRef = useRef<string | null>(null);
  const [kind, setKind] = useState<"chat" | "mail">("chat");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const messageViewportRef = useRef<HTMLDivElement>(null);
  const messageFade = useScrollFade();

  // Stable identity: a fresh [] fallback each render would re-run the
  // decrypt effect (which sets state) forever while the query is pending.
  const rows = useMemo(() => messages.data?.data ?? [], [messages.data]);

  // Open a conversation at its latest message, and follow a freshly sent one.
  useEffect(() => {
    const viewport = messageViewportRef.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [rows.length, conversation.id]);

  useEffect(() => {
    let cancelled = false;
    if (!device) {
      decryptedRef.current = {};
      decryptedDeviceRef.current = null;
      setDecrypted({});
      return;
    }
    // A different device key means every cached plaintext is re-derived.
    if (decryptedDeviceRef.current !== device.deviceId) {
      decryptedDeviceRef.current = device.deviceId;
      decryptedRef.current = {};
    }
    void (async () => {
      const pending = rows.filter((msg) => !(msg.id in decryptedRef.current));
      if (pending.length === 0) return;
      const entries = await Promise.all(
        pending.map(async (msg) => {
          try {
            return [msg.id, parsePayload(await decryptText(msg.envelope, device))] as const;
          } catch {
            return [msg.id, null] as const;
          }
        }),
      );
      if (cancelled) return;
      decryptedRef.current = { ...decryptedRef.current, ...Object.fromEntries(entries) };
      setDecrypted(decryptedRef.current);
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, device]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["connect/messages", conversation.id] });
    void queryClient.invalidateQueries({ queryKey: ["connect/attachments", conversation.id] });
    onSent();
  };

  const send = useMutation({
    mutationFn: async () => {
      const recipients = await recipientsFor(conversation, device);
      const payload =
        kind === "mail"
          ? JSON.stringify({ subject: subject.trim(), body: body.trim() })
          : JSON.stringify({ body: body.trim() });
      const envelope = await encryptText(payload, recipients);
      return api.sendConnectMessage(conversation.id, { kind, envelope });
    },
    onSuccess: () => {
      setBody("");
      setSubject("");
      toast.success("Message sent.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to send message"),
  });

  const attach = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        throw new Error(`“${file.name}” is larger than the 512 KiB v1 attachment limit.`);
      }
      const recipients = await recipientsFor(conversation, device);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const meta = JSON.stringify({ name: file.name, mime: file.type || "application/octet-stream" });
      const envelope = await encryptBytes(bytes, meta, recipients);
      return api.sendConnectAttachment(conversation.id, { envelope, size_bytes: file.size });
    },
    onSuccess: () => {
      toast.success("Encrypted attachment sent.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to send attachment"),
  });

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of conversation.members) map.set(m.user_id, m.name);
    return map;
  }, [conversation]);

  return (
    <section className="flex min-h-0 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b border-separator-border px-4 py-3">
        <Button
          variant="ghost"
          size="xs"
          iconOnly
          leadingIcon={RiArrowLeftLine}
          aria-label="Back to conversations"
          className="lg:hidden"
          onClick={onBack}
        />
        <ConversationAvatar conversation={conversation} myUserId={myUserId} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-title-3-semibold text-text-primary">{title}</h2>
          <p className="truncate text-caption-1-regular text-text-tertiary">
            {conversation.kind === "group"
              ? `${conversation.members.length} members`
              : "Direct conversation"}{" "}
            · End-to-end encrypted
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-background-secondary-default px-2 py-1 text-caption-1-medium text-text-secondary">
          <RiLockLine className="size-3.5" aria-hidden />
          Encrypted
        </span>
        <Button
          variant="ghost"
          size="xs"
          iconOnly
          leadingIcon={RiInformationLine}
          aria-label="Conversation details"
          className="xl:hidden"
          onClick={onShowDetails}
        />
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={messageViewportRef}
          onScroll={messageFade.onScroll}
          className="flex h-full flex-col gap-4 overflow-y-auto overscroll-contain p-4"
        >
          {messages.isError ? (
            <ErrorState
              title="Unable to load messages"
              retry={
                <Button variant="secondary" size="small" onClick={() => void messages.refetch()}>
                  Retry
                </Button>
              }
            />
          ) : messages.isPending ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-12 w-2/3 rounded-2xl" />
              <Skeleton className="ms-auto h-12 w-1/2 rounded-2xl" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center"
              icon={RiInboxLine}
              title="No messages yet"
              body="Say hello — everything you send is encrypted before it leaves this device."
            />
          ) : (
            rows.map((msg, index) => {
              const mine = msg.sender_user_id === myUserId;
              const entry = decrypted[msg.id];
              const previous = rows[index - 1];
              const newDay = !previous || dayKey(previous.created_at) !== dayKey(msg.created_at);
              const sender = mine ? "You" : (nameById.get(msg.sender_user_id) ?? "Team member");
              return (
                <div key={msg.id} className="flex flex-col gap-3">
                  {newDay && (
                    <div className="flex items-center gap-3">
                      <span className="h-px flex-1 bg-separator-border" />
                      <span className="rounded-full bg-background-secondary-default px-2.5 py-0.5 text-caption-1-medium text-text-tertiary">
                        {formatDate(msg.created_at)}
                      </span>
                      <span className="h-px flex-1 bg-separator-border" />
                    </div>
                  )}
                  <div className={mine ? "flex flex-col items-end gap-1" : "flex flex-col items-start gap-1"}>
                    <span className="flex items-center gap-1.5 text-caption-1-regular text-text-tertiary">
                      <span className="text-text-secondary">{sender}</span>
                      <span aria-hidden>·</span>
                      <span>{messageTime(msg.created_at)}</span>
                    </span>
                    <div
                      className={cx(
                        "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-body-2-regular",
                        mine
                          ? "rounded-ee-md bg-button-primary text-text-white"
                          : "rounded-es-md bg-background-secondary-default text-text-primary",
                      )}
                    >
                      {msg.kind === "mail" && (
                        <p className="mb-1 flex items-center gap-1 text-caption-1-semibold opacity-80">
                          <RiMailLine className="size-3.5" aria-hidden />
                          {entry?.subject || "Mail"}
                        </p>
                      )}
                      <p className="whitespace-pre-wrap break-words">
                        {!device
                          ? "Set up encryption on this device to read this message."
                          : entry === undefined
                            ? "Decrypting…"
                            : entry === null
                              ? "Unable to decrypt on this device (not encrypted for this device key)."
                              : entry.body}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <ScrollFade progress={messageFade.progress} />
      </div>

      <div className="flex flex-col gap-2 border-t border-separator-border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            aria-label="Message type"
            selectedKeys={[kind]}
            onSelectionChange={(keys) => setKind(String([...keys][0]) === "mail" ? "mail" : "chat")}
          >
            <SegmentedControlItem id="chat">Chat</SegmentedControlItem>
            <SegmentedControlItem id="mail">Mail</SegmentedControlItem>
          </SegmentedControl>
          {kind === "mail" && (
            <Input
              className="min-w-40 flex-1"
              aria-label="Subject"
              placeholder="Subject (encrypted too)"
              value={subject}
              onChange={setSubject}
            />
          )}
        </div>
        <Textarea
          aria-label="Message"
          value={body}
          onChange={setBody}
          rows={2}
          autoResize
          maxRows={6}
          placeholder="Write a message — it is encrypted before it leaves this device."
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            aria-label="Attach an encrypted file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) attach.mutate(file);
              e.target.value = "";
            }}
          />
          <Button
            variant="ghost"
            size="small"
            leadingIcon={RiAttachment2}
            disabled={!device || attach.isPending}
            onClick={() => fileRef.current?.click()}
          >
            {attach.isPending ? "Encrypting…" : "Attach file"}
          </Button>
          <Button
            variant="primary"
            size="small"
            leadingIcon={RiSendPlane2Line}
            disabled={!device || body.trim() === "" || (kind === "mail" && subject.trim() === "") || send.isPending}
            onClick={() => send.mutate()}
          >
            {send.isPending ? "Encrypting…" : "Send"}
          </Button>
        </div>
      </div>
    </section>
  );
}

function Details({
  conversation,
  myUserId,
  device,
  sheet = false,
}: {
  conversation: ConnectConversationRow;
  myUserId: string;
  device: StoredDevice | null;
  /** Rendered inside the mobile drawer instead of the xl side column. */
  sheet?: boolean;
}) {
  const attachments = useQuery({
    queryKey: ["connect/attachments", conversation.id],
    queryFn: () => api.connectAttachments(conversation.id),
    // Shared files arrive from other members: keep the panel live too.
    refetchInterval: 15_000,
  });
  const [metas, setMetas] = useState<Record<string, { name: string; mime: string }>>({});
  // See the messages effect: keep the fallback array stable across renders.
  const rows = useMemo(() => attachments.data?.data ?? [], [attachments.data]);
  const detailsFade = useScrollFade();

  // Group administration: only group admins (owner role) can rename the
  // group, add members or hand out the admin role.
  const queryClient = useQueryClient();
  const myRole = conversation.members.find((m) => m.user_id === myUserId)?.role;
  const canManage = conversation.kind === "group" && myRole === "owner";
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addSelection, setAddSelection] = useState<string[]>([]);
  const directory = useQuery({
    queryKey: ["connect/directory"],
    queryFn: () => api.connectDirectory(),
    enabled: addOpen,
  });
  const memberIds = useMemo(
    () => new Set(conversation.members.map((m) => m.user_id)),
    [conversation.members],
  );
  const candidates = (directory.data?.data ?? []).filter((p) => !memberIds.has(p.user_id));
  const refreshConversations = () => {
    void queryClient.invalidateQueries({ queryKey: ["connect/conversations"] });
  };
  const rename = useMutation({
    mutationFn: (name: string) => api.connectUpdateConversation(conversation.id, { name }),
    onSuccess: () => {
      toast.success("Group name updated.");
      setRenameOpen(false);
      refreshConversations();
    },
    onError: (err) => fail(err, "Unable to update the group name"),
  });
  const addMembers = useMutation({
    mutationFn: (userIds: string[]) => api.connectAddMembers(conversation.id, { user_ids: userIds }),
    onSuccess: () => {
      toast.success("Members added.");
      setAddOpen(false);
      setAddSelection([]);
      refreshConversations();
    },
    onError: (err) => fail(err, "Unable to add members"),
  });
  const setRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: "owner" | "member" }) =>
      api.connectSetMemberRole(conversation.id, userId, { role }),
    onSuccess: () => {
      toast.success("Member role updated.");
      refreshConversations();
    },
    onError: (err) => fail(err, "Unable to update the member role"),
  });
  const [removeTarget, setRemoveTarget] = useState<{ userId: string; name: string } | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const removeMember = useMutation({
    mutationFn: (userId: string) => api.connectRemoveMember(conversation.id, userId),
    onSuccess: (res) => {
      toast.success(res.data.conversation_deleted ? "Group deleted." : "Member removed.");
      setRemoveTarget(null);
      setLeaveOpen(false);
      refreshConversations();
    },
    onError: (err) => fail(err, "Unable to remove the member"),
  });

  useEffect(() => {
    let cancelled = false;
    if (!device) {
      setMetas({});
      return;
    }
    void (async () => {
      const entries = await Promise.all(
        rows.map(async (att) => {
          try {
            const parsed = JSON.parse(await decryptMeta(att.envelope, device)) as { name?: unknown; mime?: unknown };
            return [
              att.id,
              {
                name: typeof parsed.name === "string" ? parsed.name : "Encrypted file",
                mime: typeof parsed.mime === "string" ? parsed.mime : "application/octet-stream",
              },
            ] as const;
          } catch {
            return [att.id, { name: "Encrypted file", mime: "application/octet-stream" }] as const;
          }
        }),
      );
      if (!cancelled) setMetas(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, device]);

  const download = useMutation({
    mutationFn: async (id: string) => {
      if (!device) throw new Error("Set up encryption on this device first.");
      const res = await api.connectAttachmentContent(id);
      const { bytes, meta } = await decryptBytes(res.data.envelope, device);
      const parsed = JSON.parse(meta || "{}") as { name?: unknown; mime?: unknown };
      const name = typeof parsed.name === "string" ? parsed.name : "encrypted-file";
      const mime = typeof parsed.mime === "string" ? parsed.mime : "application/octet-stream";
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: mime }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (err) => fail(err, "Unable to download attachment"),
  });

  return (
    <>
    <aside
      className={
        sheet
          ? "flex min-h-0 flex-col"
          : "hidden min-h-0 flex-col border-separator-border xl:flex xl:border-s"
      }
    >
      <header className="border-b border-separator-border px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-title-3-semibold text-text-primary">Details</h2>
          <Chip variant="caption" color="neutral">
            {conversation.kind === "group" ? "Group" : "Direct"}
          </Chip>
        </div>
        <p className="text-caption-1-regular text-text-tertiary">Members and shared encrypted files.</p>
      </header>
      <div className="relative min-h-0 flex-1">
        <div onScroll={detailsFade.onScroll} className="flex h-full flex-col gap-5 overflow-y-auto overscroll-contain p-4">
          <section>
            <h3 className="text-caption-1-semibold tracking-wide text-text-tertiary uppercase">About</h3>
            <dl className="mt-2 flex flex-col gap-2">
              {conversation.kind === "group" && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-caption-1-regular text-text-tertiary">Name</dt>
                  <dd className="flex min-w-0 items-center gap-1">
                    <span className="truncate text-body-2-medium text-text-primary">
                      {conversation.name?.trim() || "Untitled group"}
                    </span>
                    {canManage && (
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={RiEditLine}
                        aria-label="Edit group name"
                        onClick={() => {
                          setRenameValue(conversation.name ?? "");
                          setRenameOpen(true);
                        }}
                      />
                    )}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <dt className="text-caption-1-regular text-text-tertiary">Created</dt>
                <dd className="text-body-2-medium text-text-primary">{formatDate(conversation.created_at)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-caption-1-regular text-text-tertiary">Last activity</dt>
                <dd className="text-body-2-medium text-text-primary">{formatDate(conversation.updated_at)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-caption-1-regular text-text-tertiary">Members</dt>
                <dd className="text-body-2-medium text-text-primary">{conversation.members.length}</dd>
              </div>
            </dl>
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-caption-1-semibold tracking-wide text-text-tertiary uppercase">Members</h3>
              {canManage && (
                <Button
                  variant="ghost"
                  size="xs"
                  leadingIcon={RiUserAddLine}
                  onClick={() => {
                    setAddSelection([]);
                    setAddOpen(true);
                  }}
                >
                  Add
                </Button>
              )}
            </div>
            <ul className="mt-2 flex flex-col gap-2">
              {conversation.members.map((m) => (
                <li key={m.user_id} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2.5">
                    <Avatar size="sm" color={avatarTint(m.name)} initials={initials(m.name)} />
                    <span className="min-w-0 flex-1 truncate text-body-2-regular text-text-primary">
                      {m.name}
                      {m.user_id === myUserId ? " (you)" : ""}
                    </span>
                    {m.role === "owner" ? (
                      <Chip variant="caption" color="neutral">
                        Group admin
                      </Chip>
                    ) : (
                      <span className="text-caption-1-regular text-text-tertiary">member</span>
                    )}
                  </div>
                  {canManage && m.user_id !== myUserId && (
                    <div className="flex gap-1 ps-8">
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={setRole.isPending}
                        onClick={() =>
                          setRole.mutate({
                            userId: m.user_id,
                            role: m.role === "owner" ? "member" : "owner",
                          })
                        }
                      >
                        {m.role === "owner" ? "Remove admin" : "Make admin"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={removeMember.isPending}
                        onClick={() => setRemoveTarget({ userId: m.user_id, name: m.name })}
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {conversation.kind === "group" && (
              <Button
                variant="ghost"
                size="xs"
                leadingIcon={RiLogoutBoxRLine}
                className="mt-2"
                onClick={() => setLeaveOpen(true)}
              >
                Leave group
              </Button>
            )}
          </section>

          <section>
            <h3 className="text-caption-1-semibold tracking-wide text-text-tertiary uppercase">
              Shared encrypted files
            </h3>
            {attachments.isPending ? (
              <Skeleton shape="text" className="mt-2 w-2/3" />
            ) : attachments.isError ? (
              <p className="mt-2 text-caption-1-regular text-text-tertiary">Unable to load files.</p>
            ) : rows.length === 0 ? (
              <p className="mt-2 text-caption-1-regular text-text-tertiary">No encrypted attachments yet.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {rows.map((att) => {
                  const name = metas[att.id]?.name ?? "Encrypted file";
                  return (
                    <li
                      key={att.id}
                      className="flex items-center gap-2.5 rounded-xl border border-separator-border px-2.5 py-2"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background-secondary-default text-foreground-icon-secondary">
                        <RiFileTextLine className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body-2-medium text-text-primary">{name}</span>
                        <span className="block text-caption-1-regular text-text-tertiary">
                          {formatDate(att.created_at)} · {(att.size_bytes / 1024).toFixed(1)} KiB
                        </span>
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={RiDownloadLine}
                        aria-label={`Download ${name}`}
                        disabled={!device || download.isPending}
                        onClick={() => download.mutate(att.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
        <ScrollFade progress={detailsFade.progress} />
      </div>
    </aside>

      <Modal isOpen={renameOpen} onOpenChange={setRenameOpen}>
        <ModalHeader
          title="Rename group"
          description="Only group admins can rename a group."
        />
        <ModalBody className="flex flex-col gap-4">
          <Input
            label="Group name"
            value={renameValue}
            onChange={setRenameValue}
            placeholder="e.g. March release"
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setRenameOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={renameValue.trim() === "" || rename.isPending}
            onClick={() => rename.mutate(renameValue.trim())}
          >
            {rename.isPending ? "Saving…" : "Save"}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={addOpen} onOpenChange={setAddOpen}>
        <ModalHeader
          title="Add members"
          description="New members can read messages sent after they set up their device."
        />
        <ModalBody className="flex flex-col gap-3">
          {directory.isPending ? (
            <Skeleton shape="text" className="w-2/3" />
          ) : candidates.length === 0 ? (
            <p className="text-caption-1-regular text-text-tertiary">No one left to add.</p>
          ) : (
            <div className="flex max-h-64 flex-col overflow-y-auto rounded-xl border border-separator-border p-1">
              {candidates.map((p) => (
                <Checkbox
                  key={p.user_id}
                  isSelected={addSelection.includes(p.user_id)}
                  onChange={() =>
                    setAddSelection((prev) =>
                      prev.includes(p.user_id)
                        ? prev.filter((id) => id !== p.user_id)
                        : [...prev, p.user_id],
                    )
                  }
                  className="w-full rounded-lg px-2 py-1.5 hover:bg-background-secondary-hover"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar size="sm" color={avatarTint(p.name)} initials={initials(p.name)} />
                    <span className="truncate">{p.name}</span>
                    {!p.has_device && (
                      <Chip variant="caption" color="neutral">
                        Not set up
                      </Chip>
                    )}
                  </span>
                </Checkbox>
              ))}
            </div>
          )}
          {directory.isError && (
            <p className="text-caption-1-regular text-text-error-primary">
              Unable to load the people directory.
            </p>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setAddOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={addSelection.length === 0 || addMembers.isPending}
            onClick={() => addMembers.mutate(addSelection)}
          >
            {addMembers.isPending ? "Adding…" : "Add members"}
          </Button>
        </ModalFooter>
      </Modal>

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove member?"
        description={
          removeTarget
            ? `${removeTarget.name} will lose access to new messages in this group.`
            : undefined
        }
        confirmLabel="Remove"
        onConfirm={() => {
          if (removeTarget) removeMember.mutate(removeTarget.userId);
        }}
        onCancel={() => setRemoveTarget(null)}
      />

      <ConfirmDialog
        open={leaveOpen}
        title="Leave group?"
        description="You will stop receiving messages from this group."
        confirmLabel="Leave group"
        onConfirm={() => removeMember.mutate(myUserId)}
        onCancel={() => setLeaveOpen(false)}
      />
    </>
  );
}
