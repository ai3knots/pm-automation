"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Pencil, PlugZap, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  type BrandItem,
  MAIL_PURPOSE_LABELS,
  type MailAccountItem,
  type MailAccountProvider,
  type MailAccountPurpose,
} from "@/components/settings/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

type MailboxFormState = {
  address: string;
  displayName: string;
  purpose: MailAccountPurpose;
  brandId: string;
  provider: MailAccountProvider;
  imapHost: string;
  imapPort: string;
  smtpHost: string;
  smtpPort: string;
  smtpSecure: boolean;
  trustedAuthHost: string;
  username: string;
  password: string;
  canSend: boolean;
  canSync: boolean;
  isDefault: boolean;
  isActive: boolean;
};

const EMPTY_FORM: MailboxFormState = {
  address: "",
  displayName: "",
  purpose: "brand_shared",
  brandId: "none",
  provider: "gmail_imap",
  imapHost: "imap.gmail.com",
  imapPort: "993",
  smtpHost: "smtp.gmail.com",
  smtpPort: "465",
  smtpSecure: true,
  trustedAuthHost: "mx.google.com",
  username: "",
  password: "",
  canSend: true,
  canSync: true,
  isDefault: false,
  isActive: true,
};

export function MailboxesTab({ timeZone }: { timeZone: string }) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MailAccountItem | null>(null);
  const [form, setForm] = useState<MailboxFormState>(EMPTY_FORM);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const { data: brands = [] } = useQuery<BrandItem[]>({
    queryKey: ["settings", "brands"],
    queryFn: () => api<BrandItem[]>("/brands?includeInactive=true"),
  });

  const { data, isLoading } = useQuery<{ accounts: MailAccountItem[] }>({
    queryKey: ["settings", "mailboxes"],
    queryFn: () => api<{ accounts: MailAccountItem[] }>("/mail-accounts"),
  });

  const accounts = data?.accounts ?? [];
  const brandMap = new Map(brands.map((b) => [b.id, b.name]));

  const saveMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      payload.id
        ? api<MailAccountItem>(`/mail-accounts/${payload.id}`, { method: "PATCH", body: payload.body })
        : api<MailAccountItem>("/mail-accounts", { method: "POST", body: payload.body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "mailboxes"] });
      toast.success(editing ? "Mailbox updated" : "Mailbox added");
      setDialogOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testMutation = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: boolean; error?: string; uidValidity?: number | null }>(`/mail-accounts/${id}/test`, {
        method: "POST",
        body: {},
      }),
    onMutate: (id) => setTestingId(id),
    onSettled: () => setTestingId(null),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "mailboxes"] });
      if (res.ok) {
        toast.success("IMAP connection succeeded");
      } else {
        toast.error(res.error ?? "Connection test failed");
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) =>
      api<{ fetched?: number; placed?: number; unmatched?: number }>(`/mail-accounts/${id}/sync`, {
        method: "POST",
        body: {},
      }),
    onMutate: (id) => setSyncingId(id),
    onSettled: () => setSyncingId(null),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "mailboxes"] });
      toast.success(`Synced mailbox (${res.fetched ?? 0} fetched)`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  };

  const openEdit = (acc: MailAccountItem) => {
    setEditing(acc);
    setForm({
      address: acc.address,
      displayName: acc.displayName,
      purpose: acc.purpose,
      brandId: acc.brandId ?? "none",
      provider: acc.provider,
      imapHost: acc.imapHost,
      imapPort: String(acc.imapPort),
      smtpHost: acc.smtpHost,
      smtpPort: String(acc.smtpPort),
      smtpSecure: acc.smtpSecure,
      trustedAuthHost: acc.trustedAuthHost,
      username: "",
      password: "",
      canSend: acc.canSend,
      canSync: acc.canSync,
      isDefault: acc.isDefault,
      isActive: acc.isActive,
    });
    setDialogOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const imapPort = Number.parseInt(form.imapPort, 10) || 993;
    const smtpPort = Number.parseInt(form.smtpPort, 10) || 465;

    if (editing) {
      const body: Record<string, unknown> = {
        displayName: form.displayName.trim(),
        purpose: form.purpose,
        brandId: form.brandId === "none" ? null : form.brandId,
        provider: form.provider,
        imapHost: form.imapHost.trim(),
        imapPort,
        smtpHost: form.smtpHost.trim(),
        smtpPort,
        smtpSecure: form.smtpSecure,
        trustedAuthHost: form.trustedAuthHost.trim(),
        canSend: form.canSend,
        canSync: form.canSync,
        isDefault: form.isDefault,
        isActive: form.isActive,
      };
      if (form.username.trim()) body.username = form.username.trim();
      if (form.password) body.password = form.password;
      saveMutation.mutate({ id: editing.id, body });
    } else {
      saveMutation.mutate({
        body: {
          address: form.address.trim().toLowerCase(),
          displayName: form.displayName.trim(),
          purpose: form.purpose,
          brandId: form.brandId === "none" ? null : form.brandId,
          provider: form.provider,
          imapHost: form.imapHost.trim(),
          imapPort,
          smtpHost: form.smtpHost.trim(),
          smtpPort,
          smtpSecure: form.smtpSecure,
          trustedAuthHost: form.trustedAuthHost.trim(),
          username: form.username.trim() || form.address.trim().toLowerCase(),
          password: form.password,
          canSend: form.canSend,
          canSync: form.canSync,
          isDefault: form.isDefault,
          isActive: form.isActive,
        },
      });
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle className="font-heading text-lg">Mailboxes (IMAP / SMTP)</CardTitle>
          <CardDescription>
            Credentials are sealed in the vault and never returned in plaintext. Test or sync any active mailbox.
          </CardDescription>
        </div>
        <Button type="button" onClick={openCreate}>
          <Plus data-icon="inline-start" aria-hidden="true" />
          <span>Add mailbox</span>
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-10">
            <Spinner />
          </div>
        ) : accounts.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Mail className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No mailboxes configured</EmptyTitle>
              <EmptyDescription>Connect a Gmail or generic IMAP/SMTP mailbox for two-way client email.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Mailbox</TableHead>
                <TableHead>Purpose &amp; Brand</TableHead>
                <TableHead>Credentials</TableHead>
                <TableHead>Sync Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((acc) => {
                const isTesting = testingId === acc.id;
                const isSyncing = syncingId === acc.id;
                return (
                  <TableRow key={acc.id}>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium">{acc.displayName}</span>
                          {acc.isDefault ? <Badge variant="secondary">Default</Badge> : null}
                          {!acc.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                        </div>
                        <span className="text-xs text-muted-foreground">{acc.address}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5 text-sm">
                        <span>{MAIL_PURPOSE_LABELS[acc.purpose]}</span>
                        <span className="text-xs text-muted-foreground">
                          {acc.brandId ? (brandMap.get(acc.brandId) ?? "Brand") : "No brand"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-xs">
                        •••••••• (sealed)
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {acc.lastError ? (
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              className="flex flex-col items-start gap-0.5 text-left"
                              aria-label={`View error details for ${acc.address}`}
                            >
                              <Badge variant="destructive" className="w-fit gap-1">
                                <ShieldAlert className="size-3" aria-hidden="true" />
                                <span>Error ({acc.consecutiveFailures})</span>
                              </Badge>
                              <span className="max-w-52 truncate text-xs text-destructive underline decoration-dotted">
                                {acc.lastError}
                              </span>
                            </button>
                          </PopoverTrigger>
                          <PopoverContent className="w-80 text-xs">
                            <p className="font-medium text-destructive">Last sync/connection error</p>
                            <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                              {acc.lastError}
                            </p>
                          </PopoverContent>
                        </Popover>
                      ) : acc.lastSyncedAt ? (
                        <div className="flex flex-col gap-0.5">
                          <Badge variant="secondary" className="w-fit">
                            Healthy
                          </Badge>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatDateTime(acc.lastSyncedAt, timeZone)}
                          </span>
                        </div>
                      ) : (
                        <Badge variant="outline">Never synced</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isTesting}
                          onClick={() => testMutation.mutate(acc.id)}
                        >
                          {isTesting ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <PlugZap data-icon="inline-start" aria-hidden="true" />
                          )}
                          <span>Test Connection</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isSyncing || !acc.canSync || !acc.isActive}
                          onClick={() => syncMutation.mutate(acc.id)}
                        >
                          {isSyncing ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <RefreshCw data-icon="inline-start" aria-hidden="true" />
                          )}
                          <span>Sync Now</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${acc.address}`}
                          onClick={() => openEdit(acc)}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.address}` : "Add mailbox"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Leave username and password blank to keep the existing sealed vault credentials."
                : "Credentials are encrypted before storage and never displayed again."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <FieldGroup>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="mb-address">Email address</FieldLabel>
                  <Input
                    id="mb-address"
                    type="email"
                    required
                    disabled={Boolean(editing)}
                    value={form.address}
                    onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
                    placeholder="desk@acmepublishing.com"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-display">Display name</FieldLabel>
                  <Input
                    id="mb-display"
                    required
                    value={form.displayName}
                    onChange={(e) => setForm((prev) => ({ ...prev, displayName: e.target.value }))}
                    placeholder="Acme Editorial Desk"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="mb-purpose">Purpose</FieldLabel>
                  <Select
                    value={form.purpose}
                    onValueChange={(v) => setForm((prev) => ({ ...prev, purpose: v as MailAccountPurpose }))}
                  >
                    <SelectTrigger id="mb-purpose">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {(Object.keys(MAIL_PURPOSE_LABELS) as MailAccountPurpose[]).map((p) => (
                          <SelectItem key={p} value={p}>
                            {MAIL_PURPOSE_LABELS[p]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-brand">Brand</FieldLabel>
                  <Select
                    value={form.brandId}
                    onValueChange={(v) => setForm((prev) => ({ ...prev, brandId: v }))}
                  >
                    <SelectTrigger id="mb-brand">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none">None</SelectItem>
                        {brands.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="mb-provider">Provider</FieldLabel>
                  <Select
                    value={form.provider}
                    onValueChange={(v) => {
                      const nextProvider = v as MailAccountProvider;
                      if (!editing) {
                        if (nextProvider === "gmail_imap") {
                          setForm((prev) => ({
                            ...prev,
                            provider: nextProvider,
                            imapHost: "imap.gmail.com",
                            imapPort: "993",
                            smtpHost: "smtp.gmail.com",
                            smtpPort: "465",
                            smtpSecure: true,
                            trustedAuthHost: "mx.google.com",
                          }));
                          return;
                        }
                        setForm((prev) => ({
                          ...prev,
                          provider: nextProvider,
                          imapHost: prev.imapHost === "imap.gmail.com" ? "" : prev.imapHost,
                          imapPort: "993",
                          smtpHost: prev.smtpHost === "smtp.gmail.com" ? "" : prev.smtpHost,
                          smtpPort: "465",
                          smtpSecure: true,
                          trustedAuthHost: prev.trustedAuthHost === "mx.google.com" ? "" : prev.trustedAuthHost,
                        }));
                        return;
                      }
                      setForm((prev) => ({ ...prev, provider: nextProvider }));
                    }}
                  >
                    <SelectTrigger id="mb-provider">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="gmail_imap">Gmail IMAP</SelectItem>
                        <SelectItem value="generic_imap">Generic IMAP</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-imap-host">IMAP host</FieldLabel>
                  <Input
                    id="mb-imap-host"
                    required
                    value={form.imapHost}
                    onChange={(e) => setForm((prev) => ({ ...prev, imapHost: e.target.value }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-imap-port">IMAP port</FieldLabel>
                  <Input
                    id="mb-imap-port"
                    type="number"
                    required
                    value={form.imapPort}
                    onChange={(e) => setForm((prev) => ({ ...prev, imapPort: e.target.value }))}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="mb-smtp-host">SMTP host</FieldLabel>
                  <Input
                    id="mb-smtp-host"
                    required
                    value={form.smtpHost}
                    onChange={(e) => setForm((prev) => ({ ...prev, smtpHost: e.target.value }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-smtp-port">SMTP port</FieldLabel>
                  <Input
                    id="mb-smtp-port"
                    type="number"
                    required
                    value={form.smtpPort}
                    onChange={(e) => setForm((prev) => ({ ...prev, smtpPort: e.target.value }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-auth-host">Trusted auth host</FieldLabel>
                  <Input
                    id="mb-auth-host"
                    required
                    value={form.trustedAuthHost}
                    onChange={(e) => setForm((prev) => ({ ...prev, trustedAuthHost: e.target.value }))}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="mb-username">Username</FieldLabel>
                  <Input
                    id="mb-username"
                    required={!editing}
                    value={form.username}
                    onChange={(e) => setForm((prev) => ({ ...prev, username: e.target.value }))}
                    placeholder={editing ? "Leave blank to keep existing" : "desk@acmepublishing.com"}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="mb-password">App password</FieldLabel>
                  <Input
                    id="mb-password"
                    type="password"
                    required={!editing}
                    value={form.password}
                    onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder={editing ? "•••••••• (leave blank to keep)" : "App password"}
                  />
                  <FieldDescription>Stored encrypted in the credential vault.</FieldDescription>
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <Field orientation="horizontal">
                  <Switch
                    id="mb-smtp-secure"
                    checked={form.smtpSecure}
                    onCheckedChange={(c) => setForm((prev) => ({ ...prev, smtpSecure: c }))}
                  />
                  <FieldLabel htmlFor="mb-smtp-secure">SMTP TLS</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <Switch
                    id="mb-can-send"
                    checked={form.canSend}
                    onCheckedChange={(c) => setForm((prev) => ({ ...prev, canSend: c }))}
                  />
                  <FieldLabel htmlFor="mb-can-send">Can send</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <Switch
                    id="mb-can-sync"
                    checked={form.canSync}
                    onCheckedChange={(c) => setForm((prev) => ({ ...prev, canSync: c }))}
                  />
                  <FieldLabel htmlFor="mb-can-sync">Can sync</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <Switch
                    id="mb-default"
                    checked={form.isDefault}
                    onCheckedChange={(c) => setForm((prev) => ({ ...prev, isDefault: c }))}
                  />
                  <FieldLabel htmlFor="mb-default">Default</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <Switch
                    id="mb-active"
                    checked={form.isActive}
                    onCheckedChange={(c) => setForm((prev) => ({ ...prev, isActive: c }))}
                  />
                  <FieldLabel htmlFor="mb-active">Active</FieldLabel>
                </Field>
              </div>
            </FieldGroup>

            <DialogFooter>
              {editing ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={testingId === editing.id}
                  onClick={() => testMutation.mutate(editing.id)}
                >
                  {testingId === editing.id ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <PlugZap data-icon="inline-start" aria-hidden="true" />
                  )}
                  <span>Test Connection</span>
                </Button>
              ) : null}
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <Spinner data-icon="inline-start" /> : null}
                <span>{editing ? "Save changes" : "Add mailbox"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
