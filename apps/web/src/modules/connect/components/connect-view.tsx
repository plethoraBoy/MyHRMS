"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAttachment2, RiInboxLine, RiLockLine, RiSendPlane2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { formatDate } from "@workspace/shared/format";
import { api, ApiError, type ConnectConversationRow } from "@workspace/api-client/client";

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

export function ConnectView() {
  const user = useAuth((state) => state.user);
  const myUserId = user?.userId ?? "";
  const queryClient = useQueryClient();
  const [device, setDevice] = useState<StoredDevice | null>(null);
  const [deviceChecked, setDeviceChecked] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  useEffect(() => {
    setDevice(storedDevice());
    setDeviceChecked(true);
  }, []);

  const conversations = useQuery({ queryKey: ["connect/conversations"], queryFn: () => api.connectConversations() });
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

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Connect"
        description="End-to-end encrypted mail and chat. The server stores ciphertext only — message content is encrypted on your device before sending."
      />

      {meeting.data && !meeting.data.data.available && (
        <p className="text-body-2-regular text-text-tertiary">
          Meetings are unavailable on this deployment: {meeting.data.data.reason}
        </p>
      )}

      {deviceChecked && !device && (
        <SectionCard
          title="Set up encryption on this device"
          description="Connect creates a device key pair in this browser. The private key never leaves the device; only the public key is registered with the server."
        >
          <div className="flex flex-col gap-3 p-5">
            <p className="text-body-2-regular text-text-secondary">
              Without a device key you cannot send or read encrypted messages. Clearing this
              browser&apos;s storage removes the private key and access to past messages on this
              device — there is no server-side recovery.
            </p>
            <div>
              <Button variant="primary" size="small" disabled={setup.isPending} onClick={() => setup.mutate()}>
                {setup.isPending ? "Setting up…" : "Set up this device"}
              </Button>
            </div>
          </div>
        </SectionCard>
      )}

      {device && (
        <p className="flex flex-wrap items-center gap-2 text-body-2-regular text-text-tertiary">
          <RiLockLine className="size-4" aria-hidden />
          <span>
            This device fingerprint{" "}
            <code className="text-text-secondary">{device.fingerprint.slice(0, 16)}…</code> — share it
            with contacts to verify you out-of-band.
          </span>
          <Button variant="ghost" size="xs" onClick={() => setConfirmRevoke(true)}>
            Revoke this device
          </Button>
        </p>
      )}

      <NewConversation deviceReady={device !== null} onCreated={(id) => {
        setSelectedId(id);
        void queryClient.invalidateQueries({ queryKey: ["connect/conversations"] });
      }} />

      <div className="grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        <SectionCard title="Conversations" description="Your encrypted conversations.">
          <div className="p-5 pb-3">
            <Input label="Search conversations" value={search} onChange={setSearch} placeholder="Name" />
          </div>
          {conversations.isError ? (
            <ErrorState
              title="Unable to load conversations"
              retry={<Button variant="secondary" size="small" onClick={() => void conversations.refetch()}>Retry</Button>}
            />
          ) : conversations.isPending ? (
            <div className="flex flex-col gap-3 p-5">
              <Skeleton shape="text" className="w-2/3" />
              <Skeleton shape="text" className="w-1/2" />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={RiInboxLine}
              title="No conversations yet"
              body={device ? "Start a direct conversation or create a group above." : "Set up encryption on this device first."}
            />
          ) : (
            <ul className="divide-y divide-separator-border">
              {filtered.map((conv) => (
                <li key={conv.id}>
                  <button
                    type="button"
                    aria-current={selected?.id === conv.id || undefined}
                    className="flex w-full flex-wrap items-center gap-2 px-5 py-3 text-start outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    onClick={() => setSelectedId(conv.id)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-2-medium text-text-primary">
                        {conversationTitle(conv, myUserId)}
                      </span>
                      <span className="block text-caption-1-regular text-text-tertiary">
                        {conv.kind === "group"
                          ? `${conv.members.length} members`
                          : "Direct conversation"}
                        {` · ${formatDate(conv.updated_at.slice(0, 10))}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        {selected ? (
          <Thread
            conversation={selected}
            myUserId={myUserId}
            device={device}
            onSent={() => void queryClient.invalidateQueries({ queryKey: ["connect/conversations"] })}
          />
        ) : (
          <SectionCard title="Messages" description="Select or start a conversation to read your encrypted messages.">
            <EmptyState icon={RiInboxLine} title="Nothing selected" body="Choose a conversation on the left." />
          </SectionCard>
        )}

        {selected ? (
          <Details conversation={selected} myUserId={myUserId} device={device} />
        ) : (
          <SectionCard title="Details" description="Members and shared encrypted files appear here.">
            <EmptyState icon={RiInboxLine} title="No conversation" body="Details will appear once a conversation is selected." />
          </SectionCard>
        )}
      </div>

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

function NewConversation({ deviceReady, onCreated }: { deviceReady: boolean; onCreated: (id: string) => void }) {
  const queryClient = useQueryClient();
  const directory = useQuery({ queryKey: ["connect/directory"], queryFn: () => api.connectDirectory() });
  const people = directory.data?.data ?? [];
  const [directId, setDirectId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState<string[]>([]);

  const create = useMutation({
    mutationFn: (body: Parameters<typeof api.createConnectConversation>[0]) =>
      api.createConnectConversation(body).then((r) => r.data),
    onSuccess: (conv) => {
      toast.success("Conversation created.");
      onCreated(conv.id);
      void queryClient.invalidateQueries({ queryKey: ["connect/conversations"] });
    },
    onError: (err) => fail(err, "Unable to create conversation"),
  });

  const directPerson = people.find((p) => p.user_id === directId) ?? null;

  const toggleMember = (userId: string) =>
    setGroupMembers((prev) => (prev.includes(userId) ? prev.filter((u) => u !== userId) : [...prev, userId]));

  return (
    <SectionCard title="New conversation" description="Direct chats are one-to-one; groups add several people at once.">
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Person"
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
            Start direct chat
          </Button>
          {directPerson && !directPerson.has_device && (
            <span className="text-body-2-regular text-text-tertiary">
              {directPerson.name} hasn&apos;t set up Connect yet, so messages can&apos;t be encrypted for them.
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Input label="Group name (optional)" value={groupName} onChange={setGroupName} placeholder="e.g. March release" />
          <div className="flex max-h-40 flex-wrap gap-3 overflow-auto" role="group" aria-label="Group members">
            {people.map((p) => (
              <label key={p.user_id} className="flex items-center gap-2 text-body-2-regular text-text-secondary">
                <input
                  type="checkbox"
                  checked={groupMembers.includes(p.user_id)}
                  onChange={() => toggleMember(p.user_id)}
                />
                {p.name}
                {!p.has_device && <span className="text-text-tertiary">(not set up)</span>}
              </label>
            ))}
          </div>
          <div>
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
        </div>
      </div>
    </SectionCard>
  );
}

function Thread({
  conversation,
  myUserId,
  device,
  onSent,
}: {
  conversation: ConnectConversationRow;
  myUserId: string;
  device: StoredDevice | null;
  onSent: () => void;
}) {
  const queryClient = useQueryClient();
  const title = conversationTitle(conversation, myUserId);
  const messages = useQuery({
    queryKey: ["connect/messages", conversation.id],
    queryFn: () => api.connectMessages(conversation.id),
  });
  const [plaintexts, setPlaintexts] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<"chat" | "mail">("chat");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const rows = messages.data?.data ?? [];

  useEffect(() => {
    let cancelled = false;
    if (!device) {
      setPlaintexts({});
      return;
    }
    void (async () => {
      const out: Record<string, string> = {};
      for (const msg of rows) {
        try {
          const parsed = parsePayload(await decryptText(msg.envelope, device));
          out[msg.id] = parsed.subject ? `${parsed.subject}\n${parsed.body}` : parsed.body;
        } catch {
          out[msg.id] = "";
        }
      }
      if (!cancelled) setPlaintexts(out);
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
      const payload = kind === "mail" ? JSON.stringify({ subject: subject.trim(), body: body.trim() }) : JSON.stringify({ body: body.trim() });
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
    <SectionCard
      title={title}
      description={
        conversation.kind === "group"
          ? `${conversation.members.length} members · end-to-end encrypted`
          : "Direct conversation · end-to-end encrypted"
      }
    >
      <div className="flex max-h-[28rem] flex-col gap-3 overflow-auto p-5">
        {messages.isError ? (
          <ErrorState
            title="Unable to load messages"
            retry={<Button variant="secondary" size="small" onClick={() => void messages.refetch()}>Retry</Button>}
          />
        ) : messages.isPending ? (
          <Skeleton shape="text" className="w-2/3" />
        ) : rows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No messages yet" body="Messages you send will appear here, encrypted at rest." />
        ) : (
          rows.map((msg) => {
            const mine = msg.sender_user_id === myUserId;
            const text = plaintexts[msg.id];
            return (
              <div key={msg.id} className={mine ? "flex flex-col items-end" : "flex flex-col items-start"}>
                <span className="text-caption-1-regular text-text-tertiary">
                  {mine ? "You" : (nameById.get(msg.sender_user_id) ?? "Team member")} · {formatDate(msg.created_at.slice(0, 10))}
                  {msg.kind === "mail" ? " · mail" : ""}
                </span>
                <p
                  className={
                    mine
                      ? "whitespace-pre-wrap rounded-lg bg-background-button-primary px-3 py-2 text-body-2-regular text-text-button-primary"
                      : "whitespace-pre-wrap rounded-lg bg-background-secondary px-3 py-2 text-body-2-regular text-text-primary"
                  }
                >
                  {!device
                    ? "Set up encryption on this device to read this message."
                    : text === undefined
                      ? "Decrypting…"
                      : text === ""
                        ? "Unable to decrypt on this device (not encrypted for this device key)."
                        : text}
                </p>
              </div>
            );
          })
        )}
      </div>
      <div className="flex flex-col gap-3 border-t border-separator-border p-5">
        <div className="flex gap-2" role="group" aria-label="Message type">
          <Button variant={kind === "chat" ? "primary" : "secondary"} size="xs" onClick={() => setKind("chat")}>
            Chat
          </Button>
          <Button variant={kind === "mail" ? "primary" : "secondary"} size="xs" onClick={() => setKind("mail")}>
            Mail
          </Button>
        </div>
        {kind === "mail" && (
          <Input label="Subject" value={subject} onChange={setSubject} placeholder="Subject (encrypted with the message)" />
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-52 flex-1 flex-col gap-1">
            <label htmlFor="connect-message-body" className="text-body-2-medium text-text-secondary">
              {kind === "mail" ? "Message" : `Message ${title}`}
            </label>
            <textarea
              id="connect-message-body"
              className="min-h-16 rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1 text-body-2-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write a message (encrypted before it leaves this device)…"
            />
          </div>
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
          <Button variant="secondary" size="small" leadingIcon={RiAttachment2} disabled={!device || attach.isPending} onClick={() => fileRef.current?.click()}>
            {attach.isPending ? "Encrypting…" : "Attach (encrypted)"}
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
    </SectionCard>
  );
}

function Details({
  conversation,
  device,
}: {
  conversation: ConnectConversationRow;
  myUserId: string;
  device: StoredDevice | null;
}) {
  const attachments = useQuery({
    queryKey: ["connect/attachments", conversation.id],
    queryFn: () => api.connectAttachments(conversation.id),
  });
  const [metas, setMetas] = useState<Record<string, { name: string; mime: string }>>({});
  const rows = attachments.data?.data ?? [];

  useEffect(() => {
    let cancelled = false;
    if (!device) {
      setMetas({});
      return;
    }
    void (async () => {
      const out: Record<string, { name: string; mime: string }> = {};
      for (const att of rows) {
        try {
          const parsed = JSON.parse(await decryptMeta(att.envelope, device)) as { name?: unknown; mime?: unknown };
          out[att.id] = {
            name: typeof parsed.name === "string" ? parsed.name : "Encrypted file",
            mime: typeof parsed.mime === "string" ? parsed.mime : "application/octet-stream",
          };
        } catch {
          out[att.id] = { name: "Encrypted file", mime: "application/octet-stream" };
        }
      }
      if (!cancelled) setMetas(out);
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
    <SectionCard title="Details" description="Members and shared encrypted files.">
      <div className="flex flex-col gap-4 p-5">
        <div>
          <h3 className="text-body-2-medium text-text-primary">Members</h3>
          <ul className="mt-2 flex flex-col gap-1">
            {conversation.members.map((m) => (
              <li key={m.user_id} className="flex items-center justify-between text-body-2-regular text-text-secondary">
                <span>{m.name}</span>
                <span className="text-caption-1-regular text-text-tertiary">{m.role}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-body-2-medium text-text-primary">Shared encrypted files</h3>
          {attachments.isPending ? (
            <Skeleton shape="text" className="w-2/3" />
          ) : attachments.isError ? (
            <p className="text-body-2-regular text-text-tertiary">Unable to load files.</p>
          ) : rows.length === 0 ? (
            <p className="text-body-2-regular text-text-tertiary">No encrypted attachments yet.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {rows.map((att) => (
                <li key={att.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate text-body-2-regular text-text-primary">
                      {metas[att.id]?.name ?? "Encrypted file"}
                    </span>
                    <span className="block text-caption-1-regular text-text-tertiary">
                      {formatDate(att.created_at.slice(0, 10))} · {(att.size_bytes / 1024).toFixed(1)} KiB
                    </span>
                  </span>
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={!device || download.isPending}
                    onClick={() => download.mutate(att.id)}
                  >
                    Download
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </SectionCard>
  );
}
