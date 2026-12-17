"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type { BrandItem, MailAccountItem } from "@/components/settings/types";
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
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";

const PRESET_COLORS = ["#2f4bc7", "#1b7046", "#5b35b0", "#8a2a6b", "#0f6466", "#7a4a21", "#3f4a5f"];

type BrandFormState = {
  name: string;
  slug: string;
  domain: string;
  color: string;
  defaultMailAccountId: string;
  emailSignature: string;
  isActive: boolean;
};

const EMPTY_FORM: BrandFormState = {
  name: "",
  slug: "",
  domain: "",
  color: "#2f4bc7",
  defaultMailAccountId: "none",
  emailSignature: "",
  isActive: true,
};

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function BrandsTab() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BrandItem | null>(null);
  const [form, setForm] = useState<BrandFormState>(EMPTY_FORM);
  const [pendingDeactivate, setPendingDeactivate] = useState<BrandItem | null>(null);

  const { data: brands = [], isLoading } = useQuery<BrandItem[]>({
    queryKey: ["settings", "brands"],
    queryFn: () => api<BrandItem[]>("/brands?includeInactive=true"),
  });

  const { data: mailboxesData } = useQuery<{ accounts: MailAccountItem[] }>({
    queryKey: ["settings", "mailboxes"],
    queryFn: () => api<{ accounts: MailAccountItem[] }>("/mail-accounts"),
  });

  const mailboxes = mailboxesData?.accounts ?? [];
  const mailboxMap = new Map(mailboxes.map((m) => [m.id, m.address]));

  const saveMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      payload.id
        ? api<BrandItem>(`/brands/${payload.id}`, { method: "PATCH", body: payload.body })
        : api<BrandItem>("/brands", { method: "POST", body: payload.body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "brands"] });
      toast.success(editing ? "Brand updated" : "Brand created");
      setDialogOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api<BrandItem>(`/brands/${id}`, { method: "PATCH", body: { isActive } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "brands"] });
      toast.success("Brand status updated");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  };

  const openEdit = (brand: BrandItem) => {
    setEditing(brand);
    setForm({
      name: brand.name,
      slug: brand.slug,
      domain: brand.domain ?? "",
      color: brand.color ?? "#2f4bc7",
      defaultMailAccountId: brand.defaultMailAccountId ?? "none",
      emailSignature: brand.emailSignature ?? "",
      isActive: brand.isActive,
    });
    setDialogOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      name: form.name.trim(),
      slug: (form.slug.trim() || slugify(form.name)).toLowerCase(),
      domain: form.domain.trim() || null,
      color: form.color.trim() || null,
      defaultMailAccountId: form.defaultMailAccountId === "none" ? null : form.defaultMailAccountId,
      emailSignature: form.emailSignature.trim() || null,
      isActive: form.isActive,
    };
    saveMutation.mutate({ id: editing?.id, body });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle className="font-heading text-lg">Brands &amp; Signatures</CardTitle>
          <CardDescription>
            Configure publishing imprints, brand colors, default outbound mailboxes, and email signatures.
          </CardDescription>
        </div>
        <Button type="button" onClick={openCreate}>
          <Plus data-icon="inline-start" aria-hidden="true" />
          <span>New brand</span>
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-10">
            <Spinner />
          </div>
        ) : brands.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Building2 className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No brands configured</EmptyTitle>
              <EmptyDescription>Add your first imprint to assign leads, deals, and default mailboxes.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Brand</TableHead>
                <TableHead>Domain</TableHead>
                <TableHead>Default Mailbox</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {brands.map((brand) => (
                <TableRow key={brand.id}>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <span
                        className="size-3.5 shrink-0 rounded-full border"
                        style={{ backgroundColor: brand.color ?? "#2f4bc7" }}
                        aria-hidden="true"
                      />
                      <div className="flex flex-col">
                        <span className="font-medium">{brand.name}</span>
                        <span className="text-xs text-muted-foreground">{brand.slug}</span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{brand.domain ?? "—"}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {brand.defaultMailAccountId ? (mailboxMap.get(brand.defaultMailAccountId) ?? "Assigned") : "—"}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={brand.isActive}
                        aria-label={`Toggle ${brand.name} active status`}
                        disabled={toggleMutation.isPending && toggleMutation.variables?.id === brand.id}
                        onCheckedChange={(checked) => {
                          if (!checked && brand.isActive) {
                            setPendingDeactivate(brand);
                          } else {
                            toggleMutation.mutate({ id: brand.id, isActive: checked });
                          }
                        }}
                      />
                      <Badge variant={brand.isActive ? "secondary" : "outline"}>
                        {brand.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${brand.name}`}
                      onClick={() => openEdit(brand)}
                    >
                      <Pencil className="size-4" aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "New brand"}</DialogTitle>
            <DialogDescription>
              Brands group deals, payment modes, email templates, and default outbound mailboxes.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <FieldGroup>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="brand-name">Brand name</FieldLabel>
                  <Input
                    id="brand-name"
                    required
                    value={form.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: nextName,
                        slug: editing ? prev.slug : slugify(nextName),
                      }));
                    }}
                    placeholder="Acme Publishing"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="brand-slug">Slug</FieldLabel>
                  <Input
                    id="brand-slug"
                    required
                    value={form.slug}
                    onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
                    placeholder="acme-publishing"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="brand-domain">Domain</FieldLabel>
                  <Input
                    id="brand-domain"
                    value={form.domain}
                    onChange={(e) => setForm((prev) => ({ ...prev, domain: e.target.value }))}
                    placeholder="acmepublishing.com"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="brand-color">Color swatch</FieldLabel>
                  <div className="flex items-center gap-2">
                    <Input
                      id="brand-color"
                      value={form.color}
                      onChange={(e) => setForm((prev) => ({ ...prev, color: e.target.value }))}
                      placeholder="#2f4bc7"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {PRESET_COLORS.map((swatch) => {
                        const active = form.color.toLowerCase() === swatch.toLowerCase();
                        return (
                          <button
                            key={swatch}
                            type="button"
                            aria-label={`Select color ${swatch}`}
                            aria-pressed={active}
                            onClick={() => setForm((prev) => ({ ...prev, color: swatch }))}
                            className={`size-6 shrink-0 rounded-full border transition-transform hover:scale-110 ${
                              active ? "ring-2 ring-primary ring-offset-2" : ""
                            }`}
                            style={{ backgroundColor: swatch }}
                          />
                        );
                      })}
                    </div>
                  </div>
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="brand-mailbox">Default mailbox</FieldLabel>
                <Select
                  value={form.defaultMailAccountId}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, defaultMailAccountId: v }))}
                >
                  <SelectTrigger id="brand-mailbox">
                    <SelectValue placeholder="Select a default mailbox" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="none">None</SelectItem>
                      {mailboxes.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.displayName} ({m.address})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="brand-signature">Email signature</FieldLabel>
                <Textarea
                  id="brand-signature"
                  rows={3}
                  value={form.emailSignature}
                  onChange={(e) => setForm((prev) => ({ ...prev, emailSignature: e.target.value }))}
                  placeholder={"Warm regards,\nAcme Publishing Editorial Desk"}
                />
                <FieldDescription>Appended to outbound emails sent under this brand.</FieldDescription>
              </Field>

              <Field orientation="horizontal">
                <Switch
                  id="brand-active"
                  checked={form.isActive}
                  onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isActive: checked }))}
                />
                <FieldLabel htmlFor="brand-active">Active</FieldLabel>
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <Spinner data-icon="inline-start" /> : null}
                <span>{editing ? "Save changes" : "Create brand"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(pendingDeactivate)}
        onOpenChange={(open) => !open && setPendingDeactivate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivate?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              Inactive brands are hidden from new lead, deal, and template selectors.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivate) {
                  toggleMutation.mutate({ id: pendingDeactivate.id, isActive: false });
                }
                setPendingDeactivate(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
